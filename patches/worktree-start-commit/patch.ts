import { fail } from '../../src/engine/errors.js';
import { locateOne, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { HOST, RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

const ID = 'worktree-start-commit';

/**
 * The git worktree repository's `listStartRefs` returns the current HEAD and
 * the branch lists. Capture the git runner and repository variable from the
 * function head so the recent-commit lookup below runs against the same
 * checkout, then append the parsed commit list to the returned object.
 */
const LIST_START =
  /async function (?<fn>[\w$]+)\((?<params>[\w$]+)\)\{let (?<repo>[\w$]+)=await [\w$]+\(\k<params>\.sourcePath\);if\(!\k<repo>\)return null;let\[[\w$]+,[\w$]+,[\w$]+\]=await Promise\.all\(\[(?<run>[\w$]+)\(\k<repo>\.checkoutRoot,\["rev-parse","--verify","--quiet","HEAD"\]\),/;

const LIST_RETURN =
  /return\{head:(?<head>[\w$]+\?\{sha:[\w$]+,branchName:[\w$]+\.exitCode===0&&[\w$]+\.stdout\.trim\(\)\|\|null\}:null),localBranches:(?<local>[\w$]+),remoteBranches:(?<remote>[\w$]+)\}\}/;

/**
 * The worktree start-ref picker in the renderer bundle. Each anchor captures
 * the bundler's local names so the replacements do not hard-code minified
 * identifiers beyond the stable JSX runtime alias.
 */
const PICKER_STATE =
  /let\{intl:(?<intl>[\w$]+)\}=J\(\),(?<service>[\w$]+)=[\w$]+\(\)\?\.managedWorktreeService,\[(?<open>[\w$]+),(?<setOpen>[\w$]+)\]=\(0,Q\.useState\)\(!1\),\[(?<data>[\w$]+),(?<setData>[\w$]+)\]=\(0,Q\.useState\)\(null\)/;

/** The props list; the trailing `className` keeps this substring intact when another unit adds `repoRoot`. */
const PICKER_PROPS =
  /selectedRef:(?<selected>[\w$]+),currentBranchLabel:(?<branch>[\w$]+),onSelect:(?<onSelect>[\w$]+),className:/;

const PICKER_LABEL =
  /,(?<label>[\w$]+)=(?<selected>[\w$]+)\?\?(?<branch>[\w$]+);return\(0,\$\.jsx\)\(`div`,\{className:Z\(`flex items-center px-1 pt-2`,/;

const PICKER_HEADING =
  /\(0,\$\.jsx\)\((?<heading>[\w$]+),\{className:`text-ui-sm text-foreground-subtle`,children:(?<intl>[\w$]+)\.formatMessage\(\{id:`git\.managedWorktree\.ref\.title`\}\)\}\)/;

const PICKER_REMOTE =
  /\(0,\$\.jsx\)\((?<branches>[\w$]+),\{label:(?<intl>[\w$]+)\.formatMessage\(\{id:`git\.managedWorktree\.ref\.remoteBranches`\}\),refs:(?<data>[\w$]+)\?\.remoteBranches\?\?\[\],selectedRef:(?<selected>[\w$]+),onSelect:(?<onSelect>[\w$]+)\}\)/;

/** The compact list-row component shared by the branch entries: `({label,selected,onSelect,mono})`. */
const BRANCH_ITEM =
  /function (?<item>[\w$]+)\(\{label:(?<label>[\w$]+),selected:(?<selected>[\w$]+),onSelect:(?<onSelect>[\w$]+),mono:(?<mono>[\w$]+)\}\)\{return\(0,\$\.jsxs\)\((?<option>[\w$]+),\{onSelect:\k<onSelect>,className:`justify-between gap-2`,children:\[\(0,\$\.jsx\)\(`span`,/;

const SEPARATOR_AFTER = /^,\(0,\$\.jsx\)\((?<sep>[\w$]+),\{\}\)/;

function same(left: string | undefined, right: string | undefined, what: string): void {
  if (!left || !right || left !== right) {
    fail('anchor-mismatch', `${ID}: ${what} does not line up with its neighbour`, {
      left: left ?? null,
      right: right ?? null,
    });
  }
}

function patchHost(ctx: PatchContext, host: string): void {
  const text = ctx.text(host);
  const start = locateOne(text, LIST_START, `${ID} listStartRefs head`);
  const ret: Located = locateOne(text, LIST_RETURN, `${ID} listStartRefs return`);
  if (ret.start < start.end || text.slice(start.end, ret.start).includes('async function')) {
    fail('anchor-mismatch', `${ID}: the listStartRefs return does not belong to its head`);
  }

  const repo = start.groups.repo!;
  const run = start.groups.run!;
  const logArgs =
    '["log","HEAD","--branches","--tags","--remotes","--date-order","--topo-order","--max-count=30","--format=%H%x09%h%x09%an%x09%at%x09%s"]';
  const commits =
    `let __zpCommits=[];if(${ctx.flag()}){try{let __zpLog=await ${run}(${repo}.checkoutRoot,${logArgs});` +
    'if(__zpLog&&__zpLog.exitCode===0&&typeof __zpLog.stdout==="string"){' +
    'for(let __zpLine of __zpLog.stdout.split(/\\r?\\n/)){if(!__zpLine)continue;' +
    'let __zpParts=__zpLine.split("\\t"),__zpSha=__zpParts[0]||"";if(!__zpSha)continue;' +
    '__zpCommits.push({sha:__zpSha,shortSha:__zpParts[1]||__zpSha.slice(0,7),authorName:__zpParts[2]||"",' +
    'authoredAtMs:(Number(__zpParts[3])||0)*1000,subject:__zpParts.slice(4).join("\\t")});' +
    'if(__zpCommits.length>=30)break}}}catch(__zpError){}}';
  ctx.insertBefore(host, ret, commits, `${ID} listStartRefs recent commits`);
  ctx.replace(
    host,
    ret,
    `return{head:${ret.groups.head},localBranches:${ret.groups.local},remoteBranches:${ret.groups.remote},commits:__zpCommits}}`,
    `${ID} listStartRefs commits field`,
  );
}

function patchRenderer(ctx: PatchContext, renderer: string): void {
  const text = ctx.text(renderer);
  const state = locateOne(text, PICKER_STATE, `${ID} picker state`);
  const props = locateOne(text, PICKER_PROPS, `${ID} picker props`);
  const label = locateOne(text, PICKER_LABEL, `${ID} picker selected label`);
  const heading = locateOne(text, PICKER_HEADING, `${ID} picker heading`);
  const remote = locateOne(text, PICKER_REMOTE, `${ID} picker remote branches`);
  const item = locateOne(text, BRANCH_ITEM, `${ID} picker branch row`);
  const after = text.slice(remote.end, remote.end + 64);
  const sepMatch = after.match(SEPARATOR_AFTER);
  const sep = sepMatch?.groups?.sep;
  if (!sep) fail('anchor-missing', `${ID}: the separator after the remote-branch list was not found`);

  same(state.groups.intl, heading.groups.intl, 'the picker heading intl');
  same(state.groups.intl, remote.groups.intl, 'the remote-branch section intl');
  same(state.groups.data, remote.groups.data, 'the start-ref data state');
  same(props.groups.selected, label.groups.selected, 'the selected ref prop');
  same(props.groups.selected, remote.groups.selected, 'the remote-branch selected ref');
  same(props.groups.onSelect, remote.groups.onSelect, 'the select callback');
  same(props.groups.branch, label.groups.branch, 'the current branch label');

  const intl = state.groups.intl!;
  const data = state.groups.data!;
  const selected = props.groups.selected!;
  const onSelect = props.groups.onSelect!;
  const headingBlock = heading.groups.heading!;
  const itemRow = item.groups.item!;

  const nextState = state.text.replace(`let{intl:${intl}}=J(),`, `let{intl:${intl},locale:__zpLocale}=J(),`);
  if (nextState === state.text) fail('anchor-mismatch', `${ID}: the picker intl destructure did not change`);
  ctx.replace(renderer, state, nextState, `${ID} picker locale`);

  const nextLabel =
    `,${label.groups.label}=${selected}==null?${label.groups.branch}:/^[0-9a-f]{40,64}$/i.test(${selected})?` +
    `${selected}.slice(0,7):${selected};` +
    'return(0,$.jsx)(`div`,{className:Z(`flex items-center px-1 pt-2`,';
  ctx.replace(renderer, label, nextLabel, `${ID} picker commit label`);

  const headingText = '(__zpLocale||"").toLowerCase().startsWith("zh")?`最近提交`:`Recent commits`';
  const rowLabel = '`${__zpC.shortSha||(__zpC.sha||"").slice(0,7)} ${__zpC.subject||""}`';
  const commits =
    `,...(${data}?.commits?.length?[` +
    `(0,$.jsx)(${sep},{}),` +
    `(0,$.jsx)(${headingBlock},{className:\`text-ui-sm text-foreground-subtle\`,children:${headingText}}),` +
    `...${data}.commits.slice(0,30).map(__zpC=>(0,$.jsx)(${itemRow},{label:${rowLabel},mono:!0,` +
    `selected:${selected}===__zpC.sha,onSelect:()=>${onSelect}(__zpC.sha)},__zpC.sha))` +
    `]:[])`;
  ctx.replace(renderer, remote, `${remote.text}${commits}`, `${ID} picker recent commits`);
}

export const worktreeStartCommit: PatchUnit = {
  id: ID,
  title: { zh: '工作树从提交创建', en: 'Worktree start commit' },
  description: {
    zh: '新建工作树会话时，起始引用选择器在分支之外列出来源仓库最近提交（短哈希 + 标题），选中后 worktree 从该提交创建；现有分支选择与默认 HEAD 行为不变。',
    en: 'When starting a worktree session, the start-ref picker lists recent commits of the source repository (short hash + subject) beside the branches; picking one creates the worktree at that commit while branch selection and the default HEAD behaviour stay unchanged.',
  },
  targets: [HOST, RENDERER_JS],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.4'],
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const host = targets[HOST];
    const renderer = targets[RENDERER_JS];
    if (!host) return fail('target-missing', `${ID} needs the host bundle`);
    if (!renderer) return fail('target-missing', `${ID} needs the renderer bundle`);
    patchHost(ctx, host);
    patchRenderer(ctx, renderer);
  },
};
