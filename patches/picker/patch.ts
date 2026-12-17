import { fail } from '../../src/engine/errors.js';
import { locate, within, type Located } from '../../src/engine/locate.js';
import { RENDERER_JS_ENTRY } from '../../src/engine/session.js';
import {
  RENDERER_CSS,
  RENDERER_JS,
  type PatchContext,
  type PatchUnit,
  type SettingDef,
} from '../../src/engine/unit.js';
import pickerCss from './styles.css.js';
import { readSkillUsage, type UsageCounts } from './usage.js';

export type UsageReader = () => UsageCounts;

const SETTINGS: SettingDef[] = [
  {
    key: 'picker.horizontalCards',
    kind: 'toggle',
    label: { zh: '横向卡片', en: 'Horizontal cards' },
    description: {
      zh: '把 / $ @ # 提示弹层改成横向卡片轨道；关闭后恢复官方的纵向列表。',
      en: 'Turn the suggestion panel into a horizontal card rail. Off restores the official vertical list.',
    },
    default: true,
  },
  {
    key: 'picker.boardBar',
    kind: 'toggle',
    label: { zh: '板块栏', en: 'Board bar' },
    description: {
      zh: '在 / 面板顶部显示「技能 / 会话 / 文件 / 子智能体 / 命令」板块栏，并把会话与文件聚合到 / 内。',
      en: 'Show a Skills / Sessions / Files / Subagents / Commands board bar in the / panel and fold sessions and files into /.',
    },
    default: true,
  },
  {
    key: 'picker.frequency',
    kind: 'toggle',
    label: { zh: '按使用频率排序', en: 'Sort by usage' },
    description: {
      zh: '构建时只读统计本机会话库里的技能与命令调用次数，技能与命令按次数降序；统计不到时保持原顺序。',
      en: 'Read-only build-time counts of skill and command calls in the local session database; sorts both by count, or keeps the original order when unavailable.',
    },
    default: true,
  },
  {
    key: 'picker.multiSelect',
    kind: 'toggle',
    label: { zh: '多选', en: 'Multi-select' },
    description: {
      zh: '按住 Cmd/Ctrl 点击条目可多选且不关闭弹层，按 Enter 一次把已选项全部插入输入框；普通点击保持单选插入。',
      en: 'Cmd/Ctrl+click toggles items without closing the panel; Enter inserts every picked item at once. A plain click keeps the single-select behavior.',
    },
    default: true,
  },
  {
    key: 'picker.cardWidth',
    kind: 'number',
    label: { zh: '卡片宽度（像素）', en: 'Card width (px)' },
    description: {
      zh: '横向轨道里每张卡片的宽度；可见卡片数随弹层宽度自适应。',
      en: 'Width of one card in the horizontal rail; the number of visible cards follows the panel width.',
    },
    default: 300,
    min: 160,
    max: 480,
  },
  {
    key: 'picker.railHeight',
    kind: 'number',
    label: { zh: '卡片轨道高度（像素）', en: 'Rail height (px)' },
    description: { zh: '横向卡片轨道的高度。', en: 'Height of the horizontal card rail.' },
    default: 200,
    min: 120,
    max: 400,
  },
  {
    key: 'picker.descriptionLines',
    kind: 'number',
    label: { zh: '卡片描述行数', en: 'Card description lines' },
    description: { zh: '卡片描述最多显示几行。', en: 'Maximum number of description lines per card.' },
    default: 6,
    min: 1,
    max: 12,
  },
  {
    key: 'picker.boardBarHeight',
    kind: 'number',
    label: { zh: '板块栏高度（像素）', en: 'Board bar height (px)' },
    description: { zh: '板块栏按钮的高度。', en: 'Height of the board bar buttons.' },
    default: 28,
    min: 20,
    max: 48,
  },
];

const PANEL_SIGNATURE = /trigger:(?<trigger>[\w$]+)\}\)\{let (?<ref>[\w$]+)=\(0,[\w$]+\.useRef\)\(null\)/;
const VIRTUALIZER =
  /(?<virtualizer>[\w$]+)=(?<hook>[\w$]+)\(\{getItemKey:(?<key>[\w$]+),count:(?<rows>[\w$]+)\.length,getScrollElement:\(\)=>(?<ref>[\w$]+)\.current,estimateSize:(?<estimate>[\w$]+=>[^,]+),overscan:8\}\)/;
const SIZER = /style:\{height:`\$\{(?<total>[\w$]+)\}px`,width:`100%`,position:`relative`\}/;
const ROW =
  /style:\{position:`absolute`,top:0,left:0,width:`100%`,height:`\$\{(?<item>[\w$]+)\.size\}px`,transform:`translateY\(\$\{(?<start>[\w$]+)\.start\}px\)`\}/;
const PANEL_CLASS = /className:`mb-1 overflow-hidden rounded-2xl border border-border bg-menu shadow-xs`/;
const LIST_STYLE = /style:\{\.\.\.(?<mask>[\w$]+),\.\.\.(?<limit>[\w$]+)\?\{maxHeight:\k<limit>\}:\{\}\}/;
const BOARD_SLOT = /"data-trigger":(?<trigger>[\w$]+),children:\[/;
const COMPONENT_SIGNATURE =
  /function (?<name>[\w$]+)\(\{workspacePath:(?<workspace>[\w$]+),workspaceIdentity:(?<identity>[\w$]+),sessionId:(?<session>[\w$]+),provider:(?<provider>[\w$]+),container:(?<container>[\w$]+),disabled:(?<disabled>[\w$]+)=!1,excludedCommandNames:(?<excluded>[\w$]+),appCommands:(?<app>[\w$]+)\}\)/;
const INTL = /\{intl:(?<intl>[\w$]+),locale:(?<locale>[\w$]+)\}=J\(\)/;
const TRIGGER_STATE = /\[(?<trigger>[\w$]+),(?<setTrigger>[\w$]+)\]=\(0,[\w$]+\.useState\)\(null\)/;
const BOARD_STATE =
  /\[(?<index>[\w$]+),(?<setIndex>[\w$]+)\]=\(0,[\w$]+\.useState\)\(0\),(?<tail>[\w$]+)=\(0,[\w$]+\.useRef\)\(null\),/;
const FLAT_SUGGESTIONS =
  /(?<flat>[\w$]+)=\(0,[\w$]+\.useMemo\)\(\(\)=>\[\.\.\.(?<commands>[\w$]+),\.\.\.(?<skills>[\w$]+),\.\.\.(?<agents>[\w$]+)\],\[\k<commands>,\k<skills>,\k<agents>\]\),/;
const DEFAULT_SELECTION =
  /(?<set>[\w$]+)\((?<filter>[\w$]+)\((?<list>[\w$]+),(?<query>[\w$]+)\?\.query\?\?null\)\)\},\[(?<scope>[\w$]+),(?<query2>[\w$]+)\?\.query,(?<list2>[\w$]+)\]\)/;
const SELECTION_CLAMP =
  /(?<set>[\w$]+)\((?<updater>[\w$]+)=>(?<list>[\w$]+)\.length===0\?0:Math\.min\(\k<updater>,\k<list>\.length-1\)\)\},\[\k<list>\.length\]\)/;
const SELECT_CALLBACK =
  /(?<select>[\w$]+)=\(0,[\w$]+\.useCallback\)\((?<index>[\w$]+)=>\{let (?<item>[\w$]+)=(?<list>[\w$]+)\[\k<index>\];return \k<item>\?\((?<apply>[\w$]+)\(\k<item>\),!0\):!1\},\[(?<dep>[\w$]+),(?<list2>[\w$]+)\]\)/;
const KEYBOARD_COMMAND =
  /(?<editor>[\w$]+)\.registerCommand\((?<command>[\w$]+),e=>(?<list>[\w$]+)\.length===0\?!1:/;
const ARROW_DOWN = /(?<set>[\w$]+)\(e=>Math\.min\(e\+1,(?<list>[\w$]+)\.length-1\)\)/;
const KEYBOARD_DEPS =
  /\[(?<editor>[\w$]+),(?<list>[\w$]+)\.length,(?<open>[\w$]+),(?<select>[\w$]+),(?<index>[\w$]+)\]/;
const PANEL_PROPS =
  /\{title:(?<title>[\w$]+),description:(?<description>[\w$]+),trigger:`\/`,sections:(?<sections>[\w$]+),emptyText:``,selectedIndex:(?<selected>[\w$]+),selectionScope:(?<scope>[\w$]+),hasActiveQuery:(?<query>[\w$]+),onSelect:(?<select>[\w$]+)\}/;
const COMMAND_MEMO =
  /(?<commands>[\w$]+)=\(0,[\w$]+\.useMemo\)\(\(\)=>\{let e=new Set\(\((?<excluded>[\w$]+)\?\?\[\]\)\.map\([\w$]+\)\),[\w$]+=new Set\((?<app>[\w$]+)\?\.filter\(e=>e\.recovery\)\.map\(e=>e\.value\)\)/;
const SKILL_MAP =
  /function (?<fn>[\w$]+)\((?<skills>[\w$]+),(?<locale>[\w$]+)\)\{let (?<map>[\w$]+)=new Map,(?<priority>[\w$]+)=\{workspace:0,plugin:1,user:2\};[\s\S]{0,600}?return\[\.\.\.\k<map>\.values\(\)\]\.map\((?<item>[\w$]+)=>/;
const MENTION_PAYLOAD =
  /function (?<fn>[\w$]+)\((?<item>[\w$]+)\)\{if\(\k<item>\.id\.startsWith\(`skill:`\)\)return/;
const APPLY_HEAD =
  /(?<apply>[\w$]+)=\(0,[\w$]+\.useCallback\)\((?<arg>[\w$]+)=>\{let (?<appFlag>[\w$]+)=(?<isApp>[\w$]+)\(\k<arg>\);if\((?<editor>[\w$]+)\.update\(/;
const APPLY_TAIL =
  /(?<tail>[\w$]+)\((?<trig>[\w$]+),(?<after>[\w$]+)\.textAfterCursor,(?<arg>[\w$]+)\.value\)/;
const APPLY_NODES =
  /let (?<node>[\w$]+)=(?<makeNode>[\w$]+)\((?<toPayload>[\w$]+)\((?<arg>[\w$]+)\)\),(?<space>[\w$]+)=(?<makeSpace>[\w$]+)\(` `\);(?<sel>[\w$]+)\.selection\.insertNodes\(\[\k<node>,\k<space>\]\),\k<space>\.selectEnd\(\)/;
const OPTION_RENDER =
  /\(0,(?<jsx>[\w$]+)\.jsx\)\((?<optRow>[\w$]+),\{row:(?<row>[\w$]+),isSelected:\k<row>\.flatOptionIndex===(?<sel>[\w$]+),isHovered:\k<row>\.flatOptionIndex===(?<hov>[\w$]+),onSelect:(?<onSel>[\w$]+),onHover:(?<onHov>[\w$]+)\}\)/;
const ROW_BUILD =
  /(?<rows>[\w$]+)=\(0,[\w$]+\.useMemo\)\(\(\)=>(?<builder>[\w$]+)\((?<sections>[\w$]+)\),\[\k<sections>\]\),(?<key>[\w$]+)=\(0,[\w$]+\.useCallback\)\(e=>\{let (?<row>[\w$]+)=\k<rows>\[e\];return \k<row>\?\k<row>\.kind===`option`\?JSON\.stringify/;
const SELECTED_ROW =
  /(?<selected>[\w$]+)=\(0,[\w$]+\.useMemo\)\(\(\)=>(?<rows>[\w$]+)\.findIndex\(e=>e\.kind===`option`&&e\.flatOptionIndex===(?<index>[\w$]+)\),\[\k<rows>,\k<index>\]\)/;
const OPTION_SIG =
  /function (?<fn>[\w$]+)\(\{row:(?<row>[\w$]+),isSelected:(?<sel>[\w$]+),isHovered:(?<hov>[\w$]+),onSelect:(?<onSel>[\w$]+),onHover:(?<onHov>[\w$]+)\}\)\{let\{option:(?<opt>[\w$]+),flatOptionIndex:(?<flat>[\w$]+)\}=\k<row>,/;
const OPTION_DATA =
  /"data-selected":(?<sel>[\w$]+)\?`true`:`false`,"data-disabled":(?<dis>[\w$]+)\?`true`:`false`/;
const OPTION_MOUSE =
  /onMouseDown:(?<ev>[\w$]+)=>\{\k<ev>\.preventDefault\(\),!(?<dis>[\w$]+)&&(?<onSel>[\w$]+)\((?<flat>[\w$]+)\)\}/;
const CONFIRM_COMMAND =
  /registerCommand\((?<command>[\w$]+),e=>(?<select>[\w$]+)\((?<index>[\w$]+)\)\?\(e\?\.preventDefault\(\),e\?\.stopPropagation\(\),!0\):!1/;
const TRIGGER_PARSER =
  /function (?<fn>[\w$]+)\((?<text>[\w$]+)\)\{let (?<match>[\w$]+)=(?<at>[\w$]+)\.exec\(\k<text>\)\?\?(?<base>[\w$]+)\.exec\(\k<text>\);return!\k<match>\|\|(?<han>[\w$]+)\.test\(\k<match>\[1\]\?\?``\)&&(?<dot>[\w$]+)\.test\(\k<match>\[3\]\?\?``\)\?null:\{trigger:(?<map>[\w$]+)\(\k<match>\[2\]\?\?``\),query:\k<match>\[3\]\?\?``\}\}/;

/** Keep only identifier-to-count pairs; a damaged reader can never smuggle message text into the build. */
export function sanitizeUsage(raw: unknown): UsageCounts {
  if (typeof raw !== 'object' || raw === null) return {};
  const counts: UsageCounts = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!/^(?:skill|command):[\w:.-]{1,120}$/.test(key)) continue;
    const count = Number(value);
    if (Number.isFinite(count) && count > 0) counts[key] = Math.trunc(count);
  }
  return counts;
}

/**
 * The picker unit folds three former patches into one: horizontal suggestion
 * cards, the board bar on the `/` panel, and usage-frequency ordering. Each
 * part has its own runtime setting; the unit switch turns all three off.
 */
export function createPickerUnit(readUsage: UsageReader = readSkillUsage): PatchUnit {
  return {
    id: 'picker',
    title: { zh: '选择弹层卡片与板块', en: 'Picker cards and boards' },
    description: {
      zh: '把提示弹层改成横向卡片，在 / 面板加板块栏，并按本机使用频率排序技能与命令。三块各有独立开关。',
      en: 'Turns the suggestion panel into horizontal cards, adds a board bar to the / panel, and orders skills and commands by local usage. Each part has its own switch.',
    },
    targets: [RENDERER_JS, RENDERER_CSS],
    defaultEnabled: true,
    requires: ['runtime'],
    compat: ['4.2.0', '4.2.1'],
    settings: SETTINGS,
    apply(ctx: PatchContext): void {
      const entry = ctx.findEntry(RENDERER_JS_ENTRY);
      const text = ctx.text(entry);
      const symbols = ctx.symbols(entry);
      let usage: UsageCounts = {};
      try {
        usage = sanitizeUsage(readUsage());
      } catch {
        usage = {};
      }
      ctx.appendPayload(entry, 'runtime', { data: { usage } });
      ctx.appendCss(pickerCss);

      const react = symbols.moduleAlias('useState');
      const jsx = symbols.moduleAlias('jsx');
      const inlineFlag = ctx.flag();
      const config = `(${inlineFlag})?(globalThis.__zcodePicker?.config?.()??{}):{}`;

      const one = (pattern: RegExp, label: string, expected = 1): Located => {
        const found = locate(text, pattern, label, 'one-or-more');
        if (found.length !== expected) {
          return fail('anchor-count', `anchor ${label} matched ${found.length} times, expected ${expected}`, {
            label,
            count: found.length,
            expected,
          });
        }
        return found[0]!;
      };

      const component = one(COMPONENT_SIGNATURE, 'picker component signature');
      const triggerParser = one(TRIGGER_PARSER, 'picker trigger parser');
      const triggerFn = triggerParser.groups.fn!;
      const triggerText = triggerParser.groups.text!;
      const triggerMatch = triggerParser.groups.match!;
      const triggerMap = triggerParser.groups.map!;
      ctx.replace(
        entry,
        triggerParser,
        `function ${triggerFn}(${triggerText}){` +
          `let ${triggerMatch}=/(^|[^/@$#¥￥])([/@$#¥￥])([^\\s/@$#¥￥]*)$/.exec(${triggerText});` +
          `if(!${triggerMatch})return null;` +
          `let zcPrev=${triggerMatch}[1]??\`\`,zcTrigger=${triggerMatch}[2]??\`\`,zcQuery=${triggerMatch}[3]??\`\`;` +
          `if(/\\p{Script=Han}/u.test(zcPrev)&&/\\S\\.\\S/.test(zcQuery))return null;` +
          `if(zcTrigger===\`@\`&&/[A-Za-z0-9._%+-]/.test(zcPrev))return null;` +
          `if(zcTrigger===\`/\`){let zcHead=${triggerText}.slice(0,${triggerMatch}.index+(${triggerMatch}[1]??\`\`).length),` +
          `zcToken=zcHead.split(/\\s+/).pop()??\`\`;` +
          `if(zcToken.indexOf(\`/\`)>=0||zcToken.indexOf(\`\\\\\`)>=0||zcToken.charAt(0)===\`.\`||zcToken.indexOf(\`:\`)>=0)return null}` +
          `return{trigger:${triggerMap}(zcTrigger),query:zcQuery}}`,
        'picker trigger parser',
      );
      const hint = text.indexOf('chat.slash.searchHint', component.start);
      const window = within(text, component.start, hint > 0 ? hint : text.length);
      const inComponent = (pattern: RegExp, label: string, expected = 1): Located[] => {
        const found = locate(window.text, pattern, label, 'one-or-more');
        if (found.length !== expected) {
          return fail('anchor-count', `anchor ${label} matched ${found.length} times, expected ${expected}`, {
            label,
            count: found.length,
            expected,
          });
        }
        return found.map((hit) => ({
          ...hit,
          start: hit.start + window.offset,
          end: hit.end + window.offset,
        }));
      };
      const inComponentOne = (pattern: RegExp, label: string): Located => inComponent(pattern, label, 1)[0]!;

      // --- apply: let one call insert a list of mentions ---------------------
      const applyHead = inComponentOne(APPLY_HEAD, 'picker apply callback');
      const applyPrefix = `let ${applyHead.groups.appFlag}=${applyHead.groups.isApp}(${applyHead.groups.arg})`;
      ctx.replace(
        entry,
        applyHead,
        applyHead.text.replace(
          applyPrefix,
          `let ${applyHead.groups.appFlag}=!Array.isArray(${applyHead.groups.arg})&&${applyHead.groups.isApp}(${applyHead.groups.arg})`,
        ),
        'picker apply callback predicate',
      );

      const applyTail = inComponentOne(APPLY_TAIL, 'picker apply token end');
      ctx.replace(
        entry,
        applyTail,
        applyTail.text.replace(
          `${applyTail.groups.arg}.value`,
          `(Array.isArray(${applyTail.groups.arg})?${applyTail.groups.arg}[${applyTail.groups.arg}.length-1]:${applyTail.groups.arg}).value`,
        ),
        'picker apply token end',
      );

      const applyNodes = inComponentOne(APPLY_NODES, 'picker apply nodes');
      ctx.replace(
        entry,
        applyNodes,
        `let zcItems=Array.isArray(${applyNodes.groups.arg})?${applyNodes.groups.arg}:[${applyNodes.groups.arg}],zcNodes=[];` +
          `for(let zcItem of zcItems)zcNodes.push(${applyNodes.groups.makeNode}(${applyNodes.groups.toPayload}(zcItem)),${applyNodes.groups.makeSpace}(\` \`));` +
          `${applyNodes.groups.sel}.selection.insertNodes(zcNodes),zcNodes[zcNodes.length-1].selectEnd()`,
        'picker apply nodes',
      );

      // --- horizontal cards -------------------------------------------------
      const panel = one(PANEL_SIGNATURE, 'picker panel signature');
      ctx.replace(
        entry,
        panel,
        `trigger:${panel.groups.trigger}}){let zcCfg=${config},zcSelIds=arguments[0].zcSelIds??[],zcOnToggle=arguments[0].zcOnToggle,zcCompact=arguments[0].zcCompact|0,${panel.groups.ref}=(0,${react}.useRef)(null)`,
        'picker panel config',
      );

      const virtualizer = one(VIRTUALIZER, 'picker virtualizer');
      const estimate = virtualizer.groups.estimate!;
      const arrow = estimate.indexOf('=>');
      const parameter = estimate.slice(0, arrow);
      const originalEstimate = estimate.slice(arrow + 2);
      const rows = virtualizer.groups.rows;
      const sizedRow = `${rows}[${parameter}]`;
      const cardSize =
        `${sizedRow}?.kind===\`option\`||${sizedRow}?.kind===\`zc_stack\`?zcCfg.cardWidth:` +
        `${sizedRow}?.kind===\`section_header\`?zcCfg.headerWidth:` +
        `${sizedRow}?.kind===\`status\`&&${sizedRow}.content===\`loading\`?zcCfg.statusWidth:zcCfg.statusWidth`;
      ctx.replace(
        entry,
        virtualizer,
        `${virtualizer.groups.virtualizer}=${virtualizer.groups.hook}({getItemKey:${virtualizer.groups.key},count:${rows}.length,getScrollElement:()=>${virtualizer.groups.ref}.current,horizontal:zcCfg.cards,estimateSize:${parameter}=>zcCfg.cards?(${cardSize}):(${originalEstimate}),overscan:8})`,
        'picker virtualizer',
      );

      const sizer = one(SIZER, 'picker sizer');
      const total = sizer.groups.total;
      ctx.replace(
        entry,
        sizer,
        `style:zcCfg.cards?{height:\`100%\`,width:\`\${${total}}px\`,position:\`relative\`}:{height:\`\${${total}}px\`,width:\`100%\`,position:\`relative\`}`,
        'picker sizer',
      );

      const row = one(ROW, 'picker row');
      const item = row.groups.item;
      const start = row.groups.start;
      ctx.replace(
        entry,
        row,
        `style:zcCfg.cards?{position:\`absolute\`,top:0,left:0,height:\`100%\`,width:\`\${${item}.size}px\`,transform:\`translateX(\${${start}.start}px)\`}:{position:\`absolute\`,top:0,left:0,width:\`100%\`,height:\`\${${item}.size}px\`,transform:\`translateY(\${${start}.start}px)\`}`,
        'picker row',
      );

      const panelClass = one(PANEL_CLASS, 'picker panel class');
      ctx.replace(
        entry,
        panelClass,
        'className:`mb-1 overflow-hidden rounded-2xl border border-border bg-menu shadow-xs' +
          '${zcCfg.cards?` zc-picker-cards`:``}${zcCfg.boards?` zc-picker-boards-on`:``}${zcCfg.multi?` zc-picker-multi`:``}${zcCompact?` zc-picker-compact`:``}`',
        'picker panel class',
      );

      const listStyle = one(LIST_STYLE, 'picker list style');
      ctx.replace(
        entry,
        listStyle,
        `style:{...${listStyle.groups.mask},...${listStyle.groups.limit}?{maxHeight:${listStyle.groups.limit}}:{},...(zcCfg.cards?{height:\`\${zcCfg.railHeight}px\`,maxHeight:\`\${zcCfg.railHeight}px\`}:{})}`,
        'picker list style',
      );

      // --- option rows: picked state, Cmd/Ctrl+click toggle, compact stacks ---
      const rowBuild = one(ROW_BUILD, 'picker row build');
      ctx.replace(
        entry,
        rowBuild,
        `${rowBuild.groups.rows}=(0,${react}.useMemo)(()=>{` +
          `let zcRows=${rowBuild.groups.builder}(${rowBuild.groups.sections});` +
          `if(!zcCompact)return zcRows;` +
          `let zcOut=[],zcCur=null;` +
          `for(let zcRow of zcRows){` +
          `if(zcRow.kind===\`option\`){` +
          `if(!zcCur||zcCur.items.length>=zcCompact){zcCur={kind:\`zc_stack\`,sectionId:zcRow.sectionId+\`#\`+zcOut.length,items:[]};zcOut.push(zcCur)}` +
          `zcCur.items.push(zcRow)` +
          `}else{zcCur=null;zcOut.push(zcRow)}` +
          `}` +
          `return zcOut` +
          `},[${rowBuild.groups.sections},zcCompact]),` +
          `${rowBuild.groups.key}=(0,${react}.useCallback)(e=>{let ${rowBuild.groups.row}=${rowBuild.groups.rows}[e];` +
          `return ${rowBuild.groups.row}?${rowBuild.groups.row}.kind===\`option\`?JSON.stringify`,
        'picker row build',
      );

      const selectedRow = one(SELECTED_ROW, 'picker selected row');
      ctx.replace(
        entry,
        selectedRow,
        `${selectedRow.groups.selected}=(0,${react}.useMemo)(()=>${selectedRow.groups.rows}.findIndex(e=>` +
          `e.kind===\`option\`&&e.flatOptionIndex===${selectedRow.groups.index}||` +
          `e.kind===\`zc_stack\`&&e.items.some(z=>z.flatOptionIndex===${selectedRow.groups.index})),` +
          `[${selectedRow.groups.rows},${selectedRow.groups.index}])`,
        'picker selected row',
      );

      const optionRender = one(OPTION_RENDER, 'picker option render');
      const render = optionRender.groups;
      ctx.replace(
        entry,
        optionRender,
        `${render.row}.kind===\`zc_stack\`?(0,${render.jsx}.jsx)(\`div\`,{className:\`zc-picker-stack\`,children:${render.row}.items.map(zcChild=>(0,${render.jsx}.jsx)(${render.optRow},` +
          `{row:zcChild,zcPicked:zcSelIds.indexOf(zcChild.option.id)>=0,zcOnToggle:zcCfg.multi?zcOnToggle:void 0,` +
          `isSelected:zcChild.flatOptionIndex===${render.sel},isHovered:zcChild.flatOptionIndex===${render.hov},onSelect:${render.onSel},onHover:${render.onHov}},zcChild.option.id))}):` +
          `(0,${render.jsx}.jsx)(${render.optRow},{row:${render.row},zcPicked:zcSelIds.indexOf(${render.row}.option.id)>=0,` +
          `zcOnToggle:zcCfg.multi?zcOnToggle:void 0,isSelected:${render.row}.flatOptionIndex===${render.sel},` +
          `isHovered:${render.row}.flatOptionIndex===${render.hov},onSelect:${render.onSel},onHover:${render.onHov}})`,
        'picker option render',
      );

      const optionSig = one(OPTION_SIG, 'picker option signature');
      ctx.replace(
        entry,
        optionSig,
        `function ${optionSig.groups.fn}({row:${optionSig.groups.row},isSelected:${optionSig.groups.sel},` +
          `isHovered:${optionSig.groups.hov},onSelect:${optionSig.groups.onSel},onHover:${optionSig.groups.onHov},` +
          `zcPicked:zcP,zcOnToggle:zcT}){let{option:${optionSig.groups.opt},flatOptionIndex:${optionSig.groups.flat}}=${optionSig.groups.row},`,
        'picker option signature',
      );

      const optionData = one(OPTION_DATA, 'picker option data attributes');
      ctx.replace(
        entry,
        optionData,
        `"data-selected":${optionData.groups.sel}?\`true\`:\`false\`,` +
          `"data-zc-picked":zcP?\`true\`:\`false\`,` +
          `"data-disabled":${optionData.groups.dis}?\`true\`:\`false\``,
        'picker option data attributes',
      );

      const optionMouse = one(OPTION_MOUSE, 'picker option mouse handler');
      const pointer = optionMouse.groups.ev!;
      ctx.replace(
        entry,
        optionMouse,
        `onMouseDown:${pointer}=>{${pointer}.preventDefault(),!${optionMouse.groups.dis}&&(` +
          `(${pointer}.metaKey||${pointer}.ctrlKey)&&zcT?zcT(${optionSig.groups.opt}.id):${optionSig.groups.onSel}(${optionSig.groups.flat}))}`,
        'picker option mouse handler',
      );

      // --- board bar --------------------------------------------------------
      const slot = one(BOARD_SLOT, 'picker board slot');
      const boardBar =
        `arguments[0].boards?.length?(0,${jsx}.jsx)(\`div\`,{className:\`zc-picker-boards\`,` +
        `children:[...arguments[0].boards.map(q=>(0,${jsx}.jsx)(\`button\`,{type:\`button\`,` +
        `className:\`zc-picker-board\`,"data-active":q.id===arguments[0].activeBoard?\`true\`:\`false\`,` +
        `onMouseDown:e=>{e.preventDefault(),arguments[0].onBoardSelect(q.id)},children:q.label},q.id)),` +
        `arguments[0].zcSelIds?.length?(0,${jsx}.jsx)(\`span\`,{className:\`zc-picker-multi-count\`,children:\`✓ \${arguments[0].zcSelIds.length}\`},\`zc-multi-count\`):null]}):null,`;
      ctx.replace(
        entry,
        slot,
        `"data-trigger":${slot.groups.trigger},children:[${boardBar}`,
        'picker board bar',
      );

      const board = inComponentOne(BOARD_STATE, 'picker board state');
      const intl = inComponentOne(INTL, 'picker intl').groups.intl!;
      const triggerState = inComponentOne(TRIGGER_STATE, 'picker trigger state');
      const trigger = triggerState.groups.trigger!;
      const signature = component.groups;
      const stateMarker = 'useState)(0),';
      const headEnd = board.text.indexOf(stateMarker);
      if (headEnd < 0) return fail('anchor-missing', 'picker board state has an unexpected shape');
      const head = board.text.slice(0, headEnd + stateMarker.length);
      const tail = board.text.slice(head.length);
      const providers =
        `zcOn=${inlineFlag},zcCfg=zcOn?(globalThis.__zcodePicker?.config?.()??{}):{},` +
        `[zcBoard,zcSetBoard]=(0,${react}.useState)(\`skills\`),` +
        `[zcSel,zcSetSel]=(0,${react}.useState)([]),` +
        `zcSessions=${one(SESSION_PROVIDER, 'picker session provider').groups.fn}` +
        `(${signature.provider},${signature.workspace},${signature.identity},${trigger}?.query??\`\`,` +
        `!${signature.disabled}&&${trigger}?.trigger===\`/\`&&zcCfg.boards&&zcBoard===\`sessions\`,` +
        `\`same-authority-workspaces\`,` +
        `${intl}.formatMessage({id:\`chat.mention.sessions.empty\`}),` +
        `${intl}.formatMessage({id:\`chat.mention.sessions.title\`}),` +
        `${intl}.formatMessage({id:\`project.tasks\`})),` +
        `zcFiles=${one(FILE_PROVIDER, 'picker file provider').groups.fn}` +
        `(${signature.workspace},${signature.identity},${trigger}?.query??\`\`,` +
        `!${signature.disabled}&&${trigger}?.trigger===\`/\`&&zcCfg.boards&&zcBoard===\`files\`,` +
        `${intl}.formatMessage({id:\`chat.mention.files.empty\`}),` +
        `${intl}.formatMessage({id:\`chat.mention.files.title\`}),` +
        `(${trigger}?.query??\`\`).trim()?30:10,{sessionId:${signature.session}??null,projectId:void 0}),`;
      ctx.replace(entry, board, `${head}${providers}${tail}`, 'picker board providers');

      const flat = inComponentOne(FLAT_SUGGESTIONS, 'picker flat suggestions');
      const suggestionMap =
        `e=>({id:e.id,trigger:\`/\`,value:e.value,label:e.label,description:e.description,` +
        `keywords:e.keywords,markdown:e.markdown,data:e.data})`;
      const boardSuggestions =
        `zcSessionKey=zcSessions.items.map(e=>e.id+\`|\`+e.description).join(\`||\`),` +
        `zcSessionSuggestions=(0,${react}.useMemo)(()=>zcSessions.items.map(${suggestionMap}),[zcSessionKey]),` +
        `zcFileKey=zcFiles.items.map(e=>e.id+\`|\`+e.description).join(\`||\`),` +
        `zcFileSuggestions=(0,${react}.useMemo)(()=>zcFiles.items.map(${suggestionMap}),[zcFileKey]),` +
        `zcFlat=zcCfg.boards&&zcBoard===\`commands\`?${flat.groups.commands}:` +
        `zcCfg.boards&&zcBoard===\`skills\`?${flat.groups.skills}:` +
        `zcCfg.boards&&zcBoard===\`subagents\`?${flat.groups.agents}:` +
        `zcCfg.boards&&zcBoard===\`sessions\`?zcSessionSuggestions:` +
        `zcCfg.boards&&zcBoard===\`files\`?zcFileSuggestions:${flat.groups.flat},` +
        `zcToggle=(0,${react}.useCallback)(e=>{zcSetSel(t=>{` +
        `let n=t.findIndex(x=>x.id===e);if(n>=0)return t.filter(x=>x.id!==e);` +
        `let r=zcFlat.find(x=>x.id===e);` +
        `return r&&!${applyHead.groups.isApp}(r)?[...t,r]:t})},[zcFlat]),`;
      ctx.replace(entry, flat, `${flat.text}${boardSuggestions}`, 'picker board suggestions');

      const selection = inComponentOne(DEFAULT_SELECTION, 'picker default selection');
      ctx.replace(
        entry,
        selection,
        `${selection.groups.set}(${selection.groups.filter}(zcFlat,${selection.groups.query}?.query??null))},[${selection.groups.scope},${selection.groups.query}?.query,zcFlat])`,
        'picker default selection',
      );

      const clamp = inComponentOne(SELECTION_CLAMP, 'picker selection clamp');
      ctx.replace(
        entry,
        clamp,
        `${clamp.groups.set}(${clamp.groups.updater}=>zcFlat.length===0?0:Math.min(${clamp.groups.updater},zcFlat.length-1))},[zcFlat.length])`,
        'picker selection clamp',
      );

      const select = inComponentOne(SELECT_CALLBACK, 'picker select callback');
      const keyboardDeps = inComponentOne(KEYBOARD_DEPS, 'picker keyboard deps');
      const boardEntries = [
        ['skills', 'chat.slash.skills.title'],
        ['sessions', 'chat.mention.sessions.title'],
        ['files', 'chat.mention.files.title'],
        ['subagents', 'chat.slash.subagents.title'],
        ['commands', 'chat.slash.commands.title'],
      ]
        .map(([id, key]) => `{id:\`${id}\`,label:${intl}.formatMessage({id:\`${key}\`})}`)
        .join(',');
      const boardActions =
        `,zcBoards=[${boardEntries}],` +
        `zcOnBoard=(0,${react}.useCallback)(e=>{zcSetBoard(e),${board.groups.setIndex}(0)},[])`;
      const multiActions =
        `,zcConfirm=(0,${react}.useCallback)(e=>{` +
        `if(zcSel.length)return ${select.groups.apply}(zcSel),zcSetSel([]),!0;` +
        `return ${select.groups.select}(e)},[zcSel,${select.groups.apply},${select.groups.select}]);` +
        `(0,${react}.useEffect)(()=>{${keyboardDeps.groups.open}||zcSetSel(e=>e.length?[]:e)},[${keyboardDeps.groups.open}])`;
      ctx.replace(
        entry,
        select,
        `${select.groups.select}=(0,${react}.useCallback)(${select.groups.index}=>{let ${select.groups.item}=zcFlat[${select.groups.index}];return ${select.groups.item}?(${select.groups.apply}(${select.groups.item}),zcSetSel([]),!0):!1},[${select.groups.dep},zcFlat])${boardActions}${multiActions}`,
        'picker select callback',
      );

      for (const hit of inComponent(KEYBOARD_COMMAND, 'picker keyboard command', 2)) {
        ctx.replace(
          entry,
          hit,
          `${hit.groups.editor}.registerCommand(${hit.groups.command},e=>zcFlat.length===0?!1:`,
          'picker keyboard command',
        );
      }
      // The host registers Enter before Tab; both share the same shape, so rewrite only the first.
      const confirm = inComponent(CONFIRM_COMMAND, 'picker confirm commands', 2);
      const enterCommand = confirm[0]!;
      ctx.replace(
        entry,
        enterCommand,
        enterCommand.text.replace(
          `${enterCommand.groups.select}(${enterCommand.groups.index})`,
          `zcConfirm(${enterCommand.groups.index})`,
        ),
        'picker enter confirm',
      );
      const arrowDown = inComponentOne(ARROW_DOWN, 'picker arrow down');
      ctx.replace(
        entry,
        arrowDown,
        `${arrowDown.groups.set}(e=>Math.min(e+1,zcFlat.length-1))`,
        'picker arrow down',
      );
      ctx.replace(
        entry,
        keyboardDeps,
        `[${keyboardDeps.groups.editor},zcFlat.length,${keyboardDeps.groups.open},${keyboardDeps.groups.select},${keyboardDeps.groups.index},zcConfirm]`,
        'picker keyboard deps',
      );

      const section = (
        id: string,
        title: string,
        suggestions: string,
        result: string,
        empty: string,
      ): string =>
        `{id:\`${id}\`,title:${intl}.formatMessage({id:\`${title}\`}),` +
        `options:${suggestions}.map(e=>({id:e.id,label:e.label,description:e.description})),` +
        `loading:${result}.loading,loadingText:${intl}.formatMessage({id:\`chat.mention.category.loading\`}),` +
        `emptyText:${intl}.formatMessage({id:\`${empty}\`}),errorText:${result}.error?.message??null}`;
      const extraSections =
        section(
          'sessions',
          'chat.mention.sessions.title',
          'zcSessionSuggestions',
          'zcSessions',
          'chat.mention.sessions.empty',
        ) +
        ',' +
        section(
          'files',
          'chat.mention.files.title',
          'zcFileSuggestions',
          'zcFiles',
          'chat.mention.files.empty',
        );
      const props = one(PANEL_PROPS, 'picker panel props');
      ctx.replace(
        entry,
        props,
        `{title:${props.groups.title},description:${props.groups.description},trigger:\`/\`,` +
          `sections:zcCfg.boards?[...${props.groups.sections},${extraSections}].filter(e=>e.id===zcBoard):${props.groups.sections},` +
          `emptyText:\`\`,selectedIndex:${props.groups.selected},selectionScope:${props.groups.scope},` +
          `hasActiveQuery:${props.groups.query},onSelect:${props.groups.select},` +
          `boards:zcCfg.boards?zcBoards:void 0,activeBoard:zcBoard,onBoardSelect:zcOnBoard,` +
          `zcSelIds:zcSel.map(e=>e.id),zcOnToggle:zcToggle,` +
          `zcCompact:(zcCfg.cards&&zcCfg.boards&&zcBoard!==\`skills\`)?Math.max(1,Math.floor((zcCfg.railHeight-16+6)/58)):0}`,
        'picker panel props',
      );

      // --- mention payload for folded sessions and files --------------------
      const mention = one(MENTION_PAYLOAD, 'picker mention payload');
      const suggestion = mention.groups.item;
      ctx.replace(
        entry,
        mention,
        `function ${mention.groups.fn}(${suggestion}){` +
          `if(${suggestion}.id.startsWith(\`session:\`)||${suggestion}.id.startsWith(\`file:\`))` +
          `return{id:${suggestion}.id,category:${suggestion}.id.startsWith(\`session:\`)?\`sessions\`:\`files\`,` +
          `label:${suggestion}.label??${suggestion}.value,value:${suggestion}.value,` +
          `markdown:${suggestion}.markdown??${suggestion}.value,description:${suggestion}.description,data:${suggestion}.data};` +
          `if(${suggestion}.id.startsWith(\`skill:\`))return`,
        'picker mention payload',
      );

      // --- usage frequency --------------------------------------------------
      const skillMap = one(SKILL_MAP, 'picker skill map');
      const map = skillMap.groups.map;
      const skillItem = skillMap.groups.item;
      const skillHead = skillMap.text.slice(0, skillMap.text.lastIndexOf('return'));
      const ranked =
        skillHead +
        `let zcUsage=${inlineFlag}&&globalThis.__zcodePicker?.config?.().frequency?` +
        `globalThis.__zcodePicker?.usage:null;` +
        `return(zcUsage?[...${map}.values()].sort((u,v)=>{` +
        `let a=zcUsage[\`skill:\`+(v.name||\`\`).split(\`:\`).pop().trim().toLowerCase()]||0,` +
        `b=zcUsage[\`skill:\`+(u.name||\`\`).split(\`:\`).pop().trim().toLowerCase()]||0;` +
        `return a-b}):[...${map}.values()]).map(${skillItem}=>`;
      ctx.replace(entry, skillMap, ranked, 'picker skill map');

      const commandMemo = inComponentOne(COMMAND_MEMO, 'picker command memo');
      const commands = commandMemo.groups.commands!;
      const filteredCommand = inComponentOne(
        new RegExp(
          `(?<filtered>[\\w$]+)=\\(0,[\\w$]+\\.useMemo\\)\\(\\(\\)=>(?<filter>[\\w$]+)\\(${escapeRegExp(commands)},(?<query>[\\w$]+)\\?\\.query\\?\\?null\\),\\[${escapeRegExp(commands)},(?<query2>[\\w$]+)\\?\\.query\\]\\)`,
        ),
        'picker filtered commands',
      );
      ctx.replace(
        entry,
        filteredCommand,
        `${filteredCommand.groups.filtered}=(0,${react}.useMemo)(()=>{` +
          `let zcList=${filteredCommand.groups.filter}(${commands},${filteredCommand.groups.query}?.query??null),` +
          `zcUsage=${inlineFlag}&&globalThis.__zcodePicker?.config?.().frequency?globalThis.__zcodePicker?.usage:null;` +
          `return zcUsage?[...zcList].sort((a,b)=>(zcUsage[\`command:\`+(b.value||\`\`).toLowerCase()]||0)-` +
          `(zcUsage[\`command:\`+(a.value||\`\`).toLowerCase()]||0)):zcList},[${commands},${filteredCommand.groups.query}?.query])`,
        'picker filtered commands',
      );
    },
  };
}

const SESSION_PROVIDER =
  /function (?<fn>[\w$]+)\([^)]*\)\{let\{services:[\w$]+\}=[\w$]+\([^)]*\),\[[\w$]+,[\w$]+\]=\(0,[\w$]+\.useState\)\(null\);/;
const FILE_PROVIDER =
  /function (?<fn>[\w$]+)\([^)]*\)\{let\{services:[\w$]+\}=[\w$]+\([^)]*\),\{fileService:/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const picker = createPickerUnit();
