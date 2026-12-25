const shot = await cap.page.capture({ fullPage: true });
if (!shot || typeof shot.base64 !== 'string' || !shot.base64) throw new Error('长截图数据为空');

function fileNamePart(text) {
  let filtered = '';
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const forbidden = character.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(character);
    filtered += forbidden ? ' ' : character;
  }
  return filtered.replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 80);
}

let name = fileNamePart(document.title || '');
if (!name) {
  try {
    name = fileNamePart(location.hostname) || 'page';
  } catch {
    name = 'page';
  }
}
const saved = await cap.downloads.save({
  filename: `${name}.png`,
  mime: 'image/png',
  base64: shot.base64,
});
if (saved && saved.canceled) return { canceled: true };
const size = shot.width && shot.height ? `（${shot.width}×${shot.height}）` : '';
return {
  message: `已导出长截图${size}${shot.truncated ? '，页面过长已截取上部' : ''}`,
};
