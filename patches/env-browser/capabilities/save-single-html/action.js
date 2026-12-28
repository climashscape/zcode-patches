const MAX_RESOURCES = 400;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_CSS_DEPTH = 4;
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const urls = {};
const stylesheets = {};

function absolute(value) {
  try {
    return new URL(String(value), document.baseURI).href;
  } catch {
    return '';
  }
}

function addUrl(value, isCss) {
  if (value === null || value === undefined) return;
  const raw = String(value).trim();
  if (!raw || raw.charAt(0) === '#' || /^(data|blob|javascript|about|mailto|tel):/i.test(raw)) return;
  const abs = absolute(raw);
  if (!/^(https?:|file:)/i.test(abs)) return;
  urls[abs] = true;
  if (isCss) stylesheets[abs] = true;
}

function parseSrcset(value) {
  const text = String(value || '');
  const candidates = [];
  let index = 0;
  while (index < text.length) {
    while (index < text.length && (/\s/.test(text[index]) || text[index] === ',')) index += 1;
    if (index >= text.length) break;
    const urlStart = index;
    while (index < text.length && !/\s/.test(text[index])) index += 1;
    let url = text.slice(urlStart, index);
    let trailingCommas = 0;
    while (url.endsWith(',')) {
      url = url.slice(0, -1);
      trailingCommas += 1;
    }
    while (index < text.length && /\s/.test(text[index])) index += 1;
    let descriptor = '';
    if (trailingCommas === 0) {
      const descriptorStart = index;
      let depth = 0;
      while (index < text.length) {
        const character = text[index];
        if (character === '(') depth += 1;
        else if (character === ')' && depth > 0) depth -= 1;
        if (character === ',' && depth === 0) break;
        index += 1;
      }
      descriptor = text.slice(descriptorStart, index).trim();
    }
    if (url) candidates.push({ url, descriptor });
    while (index < text.length && text[index] === ',') index += 1;
  }
  return candidates;
}

function addSrcset(value) {
  if (!value) return;
  for (const candidate of parseSrcset(value)) addUrl(candidate.url);
}

function collectCssUrls(text, base) {
  if (!text) return;
  const re = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
  for (const match of text.matchAll(re)) {
    const raw = (match[2] || '').trim();
    if (!raw || /^(data|blob|#|about:)/i.test(raw)) continue;
    let resolved = '';
    try {
      resolved = new URL(raw, base || document.baseURI).href;
    } catch {
      resolved = '';
    }
    if (/^(https?:|file:)/i.test(resolved)) urls[resolved] = true;
  }
  const importRe = /@import\s+(?:url\(\s*)?['"]?([^'")\s]+)['"]?\s*\)?/gi;
  for (const match of text.matchAll(importRe)) addUrl(match[1], true);
}

function collectSnapshot() {
  for (const link of document.querySelectorAll('link[href]')) {
    const rel = (link.getAttribute('rel') || '').toLowerCase();
    const relTokens = rel.split(/\s+/);
    if (relTokens.includes('stylesheet')) {
      if (!relTokens.includes('alternate')) addUrl(link.getAttribute('href'), true);
    } else if (rel.indexOf('icon') >= 0) addUrl(link.getAttribute('href'));
  }
  const nodes = document.querySelectorAll(
    'img[src], img[srcset], picture source[src], source[srcset], video[poster], input[type="image"][src], image[href], use[href]',
  );
  for (const node of nodes) {
    if (node.hasAttribute('src')) addUrl(node.getAttribute('src'));
    if (node.hasAttribute('srcset')) addSrcset(node.getAttribute('srcset'));
    if (node.hasAttribute('poster')) addUrl(node.getAttribute('poster'));
    if (node.hasAttribute('href') && node.tagName.toLowerCase() !== 'link') addUrl(node.getAttribute('href'));
  }
  for (const node of document.querySelectorAll('image, use')) {
    if (typeof node.getAttributeNS !== 'function') continue;
    const xlink = node.getAttributeNS(XLINK_NS, 'href');
    if (xlink) addUrl(xlink);
  }
  for (const style of document.querySelectorAll('style')) {
    collectCssUrls(style.textContent || '', document.baseURI);
  }
  for (const styled of document.querySelectorAll('[style]')) {
    collectCssUrls(styled.getAttribute('style') || '', document.baseURI);
  }
  return {
    title: document.title || '',
    url: document.URL || document.baseURI,
    html: document.documentElement ? document.documentElement.outerHTML : '',
    resources: Object.keys(urls),
  };
}

function decodeBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function estimateBytes(base64) {
  return Math.floor((base64.length * 3) / 4);
}

const budget = { bytes: 0, skipped: 0 };
const dataCache = new Map();
const cssCache = new Map();
const pendingCss = new Set();

function normalizeUrl(raw, base) {
  try {
    return new URL(raw, base).href;
  } catch {
    return '';
  }
}

async function fetchResource(url) {
  try {
    const response = await cap.page.fetch(url);
    if (!response || typeof response.base64 !== 'string' || !response.base64) return null;
    return {
      base64: response.base64,
      contentType:
        typeof response.contentType === 'string' ? response.contentType : 'application/octet-stream',
    };
  } catch {
    return null;
  }
}

async function fetchDataUrl(url) {
  if (dataCache.has(url)) return dataCache.get(url);
  const resource = await fetchResource(url);
  let value = null;
  if (resource) {
    const size = estimateBytes(resource.base64);
    if (budget.bytes + size <= MAX_TOTAL_BYTES) {
      budget.bytes += size;
      value = `data:${resource.contentType};base64,${resource.base64}`;
    } else {
      budget.skipped += 1;
    }
  } else {
    budget.skipped += 1;
  }
  dataCache.set(url, value);
  return value;
}

async function fetchCss(url, depth) {
  if (cssCache.has(url)) return cssCache.get(url);
  if (pendingCss.has(url)) return null;
  pendingCss.add(url);
  let result = null;
  try {
    const resource = await fetchResource(url);
    if (resource) {
      const text = new TextDecoder().decode(decodeBase64(resource.base64));
      result = await embedCss(text, url, depth);
    } else {
      budget.skipped += 1;
    }
  } finally {
    pendingCss.delete(url);
  }
  cssCache.set(url, result);
  return result;
}

function importConditions(matchText) {
  const match = String(matchText || '')
    .trim()
    .match(/^@import\s+(?:url\(\s*)?['"]?[^'")\s;]+['"]?\s*\)?\s*([^;]*);?$/i);
  return match ? match[1].trim() : '';
}

function wrapImportedCss(css, conditions) {
  const condition = (conditions || '').trim();
  if (!condition) return css;
  if (/\b(?:layer|supports)\b/i.test(condition)) return css;
  return `@media ${condition} { ${css} }`;
}

async function embedCss(cssText, baseUrl, depth) {
  const re = /(@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\2\s*\)?[^;]*;)|url\(\s*(['"]?)([^'")]+)\4\s*\)/gi;
  let out = '';
  let last = 0;
  for (const match of cssText.matchAll(re)) {
    const index = match.index || 0;
    out += cssText.slice(last, index);
    last = index + match[0].length;
    if (match[1]) {
      const raw = (match[3] || '').trim();
      if (!raw || /^(data:|blob:|#)/i.test(raw)) {
        out += match[0];
        continue;
      }
      const abs = normalizeUrl(raw, baseUrl) || raw;
      let nested = null;
      if (depth < MAX_CSS_DEPTH && /^https?:|^file:/i.test(abs)) nested = await fetchCss(abs, depth + 1);
      out +=
        nested !== null
          ? wrapImportedCss(nested, importConditions(match[0]))
          : `@import url("${abs.replace(/"/g, '%22')}");`;
    } else {
      const raw = (match[5] || '').trim();
      if (!raw || /^(data:|blob:|#)/i.test(raw)) {
        out += match[0];
        continue;
      }
      const abs = normalizeUrl(raw, baseUrl) || raw;
      const data = /^https?:|^file:/i.test(abs) ? await fetchDataUrl(abs) : null;
      out += data ? `url("${data}")` : `url("${abs.replace(/"/g, '%22')}")`;
    }
  }
  return out + cssText.slice(last);
}

function rewriteCss(css) {
  if (!css) return '';
  const re = /(@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\2\s*\)?[^;]*;)|url\(\s*(['"]?)([^'")]+)\4\s*\)/gi;
  let out = '';
  let last = 0;
  for (const match of css.matchAll(re)) {
    const index = match.index || 0;
    out += css.slice(last, index);
    last = index + match[0].length;
    if (match[1]) {
      const raw = (match[3] || '').trim();
      const entry = raw && !/^(data:|blob:|#)/i.test(raw) ? lookup(raw) : null;
      if (entry && entry.kind === 'css') out += wrapImportedCss(entry.value, importConditions(match[0]));
      else if (raw && !/^(data:|blob:|#)/i.test(raw)) {
        out += `@import url("${(absolute(raw) || raw).replace(/"/g, '%22')}");`;
      } else out += match[0];
    } else {
      const raw = (match[5] || '').trim();
      if (!raw || /^(data:|blob:|#)/i.test(raw)) {
        out += match[0];
        continue;
      }
      const entry = lookup(raw);
      if (entry && entry.kind === 'data') out += `url("${entry.value}")`;
      else out += `url("${(absolute(raw) || raw).replace(/"/g, '%22')}")`;
    }
  }
  return out + css.slice(last);
}

function lookup(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw || /^(data:|blob:|#)/i.test(raw)) return null;
  const abs = absolute(raw);
  return abs && Object.prototype.hasOwnProperty.call(resources, abs) ? resources[abs] : null;
}

const snapshot = collectSnapshot();
if (!snapshot.html) throw new Error('页面内容为空');
const baseUrl = /^(https?:|file:)/i.test(snapshot.url) ? snapshot.url : document.URL || '';
const resources = {};
const targets = snapshot.resources.slice(0, MAX_RESOURCES);
budget.skipped += Math.max(0, snapshot.resources.length - targets.length);
const cssTargets = targets.filter((url) => stylesheets[url]);
const dataTargets = targets.filter((url) => !stylesheets[url]);
for (const url of cssTargets) {
  const css = await fetchCss(url, 0);
  if (css !== null) resources[url] = { kind: 'css', value: css };
}
let dataIndex = 0;
async function dataWorker() {
  while (dataIndex < dataTargets.length) {
    const url = dataTargets[dataIndex];
    dataIndex += 1;
    const data = await fetchDataUrl(url);
    if (data !== null) resources[url] = { kind: 'data', value: data };
  }
}
await Promise.all(Array.from({ length: Math.min(4, dataTargets.length) }, () => dataWorker()));

const doc = new DOMParser().parseFromString(snapshot.html, 'text/html');
const base = doc.querySelector('base');
if (base && base.parentNode) base.parentNode.removeChild(base);
for (const node of doc.querySelectorAll('script, noscript, [data-zcode-autofill]')) {
  if (node.parentNode) node.parentNode.removeChild(node);
}
for (const node of doc.querySelectorAll('iframe[srcdoc], frame[srcdoc]')) {
  node.removeAttribute('srcdoc');
}
for (const meta of doc.querySelectorAll('meta[http-equiv]')) {
  const equiv = String(meta.getAttribute('http-equiv') || '').toLowerCase();
  if (equiv === 'content-security-policy' || equiv === 'content-type' || equiv === 'refresh') {
    if (meta.parentNode) meta.parentNode.removeChild(meta);
  }
}
for (const meta of doc.querySelectorAll('meta[charset]')) {
  if (meta.parentNode) meta.parentNode.removeChild(meta);
}
for (const link of [...doc.querySelectorAll('link[href]')]) {
  const relTokens = String(link.getAttribute('rel') || '')
    .toLowerCase()
    .split(/\s+/);
  const href = link.getAttribute('href') || '';
  const entry = lookup(href);
  if (relTokens.includes('stylesheet')) {
    if (!relTokens.includes('alternate') && entry && entry.kind === 'css') {
      const style = doc.createElement('style');
      if (link.hasAttribute('media')) style.setAttribute('media', link.getAttribute('media'));
      style.textContent = entry.value;
      if (link.parentNode) link.parentNode.replaceChild(style, link);
      continue;
    }
    link.setAttribute('href', absolute(href) || href);
    link.removeAttribute('integrity');
    link.removeAttribute('crossorigin');
  } else if (relTokens.some((token) => token.indexOf('icon') >= 0) && entry && entry.kind === 'data') {
    link.setAttribute('href', entry.value);
  }
}
for (const style of doc.querySelectorAll('style')) style.textContent = rewriteCss(style.textContent || '');
for (const styled of doc.querySelectorAll('[style]')) {
  styled.setAttribute('style', rewriteCss(styled.getAttribute('style') || ''));
}
function replaceAttr(el, attr, value) {
  if (!value) return;
  const entry = lookup(value);
  if (entry && entry.kind === 'data') el.setAttribute(attr, entry.value);
  else el.setAttribute(attr, absolute(value) || value);
}
function replaceSrcset(el, attr) {
  const value = el.getAttribute(attr);
  if (!value) return;
  const out = [];
  for (const candidate of parseSrcset(value)) {
    const entry = lookup(candidate.url);
    const nextUrl = entry && entry.kind === 'data' ? entry.value : absolute(candidate.url) || candidate.url;
    out.push(candidate.descriptor ? `${nextUrl} ${candidate.descriptor}` : nextUrl);
  }
  el.setAttribute(attr, out.join(', '));
}
for (const el of doc.querySelectorAll(
  'img[src], source[src], audio[src], video[src], input[type="image"][src]',
)) {
  replaceAttr(el, 'src', el.getAttribute('src'));
}
for (const el of doc.querySelectorAll('video[poster]')) replaceAttr(el, 'poster', el.getAttribute('poster'));
for (const el of doc.querySelectorAll('img[srcset], source[srcset]')) replaceSrcset(el, 'srcset');
for (const el of doc.querySelectorAll('image, use')) {
  const refs = [];
  if (el.hasAttribute('href')) refs.push({ namespaced: false, value: el.getAttribute('href') || '' });
  if (el.hasAttributeNS(XLINK_NS, 'href')) {
    refs.push({ namespaced: true, value: el.getAttributeNS(XLINK_NS, 'href') || '' });
  }
  for (const ref of refs) {
    const href = ref.value;
    if (!href || /^(#|data:|blob:)/i.test(href)) continue;
    const entry = lookup(href);
    const nextValue = entry && entry.kind === 'data' ? entry.value : absolute(href) || href;
    if (ref.namespaced) el.setAttributeNS(XLINK_NS, 'xlink:href', nextValue);
    else el.setAttribute('href', nextValue);
  }
}
for (const node of doc.querySelectorAll(
  'a[href], area[href], iframe[src], frame[src], form[action], object[data], embed[src]',
)) {
  const attr = node.hasAttribute('href')
    ? 'href'
    : node.hasAttribute('src')
      ? 'src'
      : node.hasAttribute('data')
        ? 'data'
        : 'action';
  const raw = node.getAttribute(attr) || '';
  if (!raw || /^(#|javascript:|mailto:|tel:|data:|blob:)/i.test(raw)) continue;
  node.setAttribute(attr, absolute(raw) || raw);
}
for (const el of doc.querySelectorAll('*')) {
  if (!el.attributes) continue;
  for (const attr of ['href', 'src', 'action', 'formaction', 'data', 'poster']) {
    if (!el.hasAttribute(attr)) continue;
    const value = String(el.getAttribute(attr) || '').trim();
    if (/^(?:javascript|vbscript):/i.test(value)) el.removeAttribute(attr);
  }
}
for (const el of doc.querySelectorAll('*')) {
  if (!el.attributes) continue;
  for (let index = el.attributes.length - 1; index >= 0; index -= 1) {
    if (/^on/i.test(el.attributes[index].name)) el.removeAttribute(el.attributes[index].name);
  }
}
const head = doc.head || doc.documentElement;
if (head) {
  const charset = doc.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  head.insertBefore(charset, head.firstChild);
}
const safeBase = baseUrl.replace(/--/g, '- -');
const finalHtml =
  '<!DOCTYPE html>\n<!-- Saved by ZCode Browser capability save-single-html from ' +
  safeBase +
  ' -->\n' +
  doc.documentElement.outerHTML;

function fileNamePart(text) {
  let filtered = '';
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const forbidden = character.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(character);
    filtered += forbidden ? ' ' : character;
  }
  return filtered.replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 80);
}

let name = fileNamePart(snapshot.title || '');
if (!name) {
  try {
    name = fileNamePart(new URL(snapshot.url).hostname) || 'page';
  } catch {
    name = 'page';
  }
}
const saved = await cap.downloads.save({
  filename: `${name}.html`,
  mime: 'text/html',
  text: finalHtml,
});
if (saved && saved.canceled) return { canceled: true };
const detail = [
  saved && saved.bytes ? `${saved.bytes} 字节` : '',
  budget.skipped > 0 ? `跳过 ${budget.skipped} 个资源` : '',
]
  .filter(Boolean)
  .join('，');
return {
  message: detail ? `已保存为单个 HTML（${detail}）` : '已保存为单个 HTML',
};
