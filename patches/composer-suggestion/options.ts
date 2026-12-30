export const COMPOSER_SUGGESTION_ID = 'composer-suggestion';

export const KEYS = {
  enabled: 'composer-suggestion.enabled',
  habitPrompt: 'composer-suggestion.habitPrompt',
  maxChars: 'composer-suggestion.maxChars',
  timeoutMs: 'composer-suggestion.timeoutMs',
  debounceMs: 'composer-suggestion.debounceMs',
} as const;

export const HABIT_PROMPT = `读当前会话上下文，输出一条我接下来最可能发送的消息。按触发条目执行：

- 最后一条是你的完成汇报：给验收或推进句。
- 最后一条是你的提问、确认或选择请求：给短回答。
- 最后一条报告失败或异常：给追问或现状复述。
- 我刚刚重启、安装或改动过：给状态汇报。
- 上下文有界面截图或产物：给视觉反馈。
- 你声称完成且没有验证记录：给核验句。
- 上下文有未完成项或停点：给推进或抉择句。
- 上下文显示我纠正你的判断：给纠正句。

输出判据：
- 简体中文口语，一句话，6–24 字，句末不加标点；可省略主语，用「这个」「那个」「它」「刚才那个」「红框处」指代上下文对象。
- 保留英文原词：ZCode、skill、hook、agentmd、MCP、GPU、UI、bug、commit、push、PR、fork、token、build。
- 只引用上下文出现过的对象与事实；上下文不足以确定时只输出 NONE。
- 输出即我按回车可发送的单行纯文本：不加引号、编号、前缀、解释或 Markdown。

复用我的说法（同类表达只在此列）：继续、看下结果、跑一下、提交并推送、重启了、收尾吧、沉淀了吗、还有什么没做的、测了吗、我看看、真实测一下、提交了吗、什么情况、为什么、怎么回事、还是不行、看下日志、你确定？、没变化、好了、可以了、出现新问题了、没对齐、太丑了、再往右一点、字号再大点、完美、不是、不对、我的意思是、你理解错了、等等、现在呢、这是啥、啥意思、怎么样了、沉淀一下、迭代 skill、用 ask 工具让我选、要、不用、都做、按第一个。`;

export const DEFAULTS = {
  enabled: true,
  habitPrompt: HABIT_PROMPT,
  maxChars: 24,
  timeoutMs: 4000,
  debounceMs: 600,
} as const;

export const LIMITS = {
  maxChars: { min: 6, max: 48 },
  timeoutMs: { min: 500, max: 30000 },
  debounceMs: { min: 100, max: 5000 },
} as const;
