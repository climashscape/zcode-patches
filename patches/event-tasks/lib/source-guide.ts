/**
 * Documentation text for the event source module contract. The runtime has no
 * preset event kinds; this guide and its examples exist only to help users and
 * the agent author a task's own source module.
 */

export const SOURCE_MODULE_GUIDE = `# 事件任务事件源模块契约

事件源没有预设类型。每个任务自带一个 ESM 模块（source.code 内联脚本，或 source.module 指向本地绝对路径），运行时加载并调用默认导出函数，由模块自己决定“什么算一件事发生”。下面的示例全部是写法参考，不是内置类型，可以任意改写、组合或替换成别的机制（IMAP、Webhook、数据库轮询、串口、任意脚本都可以）。

## 模块形态

\`\`\`js
export default function createSource(ctx) {
  // 初始化逻辑（通常在这里读取 ctx.config、注册监听或启动轮询）
  return {
    start() { /* 可选：启动 */ },
    stop() { /* 必须：清理定时器、监听、子进程 */ },
  };
}
\`\`\`

默认导出函数在任务每次启用、更新事件源或清除已看事件时调用一次；返回对象可选提供 start/stop。模块内可以直接使用 Node ESM（import 'node:fs'、node:net、node:child_process、fs/promises、fetch 等），也支持更早版本的 CommonJS module.exports 函数。模块运行在主进程里，不要做阻塞主线程的重计算；异步回调里的异常自行 try/catch 并用 ctx.reportError 上报。

内联脚本会写入事件任务数据目录，不能使用相对路径 import 别的文件；多文件逻辑请改用 source.module 指向本地模块。本地模块修改后会自动重启；启动失败会记入任务错误并每 30 秒重试。

## ctx 上下文

- \`ctx.config\`：任务 source.config 的 JSON 副本，原样作为参数传入。
- \`ctx.task\`：\`{ id, title, prompt, workspacePath, workspaceIdentity? }\` 的实时视图；任务标题/指令/工作区更新后读到的都是新值。
- \`ctx.emit({ id, summary, at?, data? })\`：上报一个事件。**id 必须稳定且唯一**（最多 512 字符；相同 id 不会重复触发）；重复事件由运行时按 id 去重。summary 是给会话看的简短描述。data 需是可序列化 JSON 对象，序列化后超过 16KB 或不可序列化时会被丢弃（事件仍会触发）。
- \`ctx.getState() / ctx.setState(obj)\`：读写跨重启持久化的模块私有状态。读写都会做 JSON 深拷贝；state 必须是可序列化 JSON 对象且序列化后不超过 128KB，否则 setState 抛错。
- \`ctx.isSeen(id) / ctx.markSeen(id)\`：查看或预先登记“已看过”的事件 id（最多记忆最近 2000 个）。
- \`ctx.onExternalEvent(listener)\`：接收外部通过控制 socket / \`event_task_emit\` 发给该任务的事件；返回取消订阅函数。listener 收到 \`{ id?, summary?, at?, data? }\`，由模块决定是否转成 \`ctx.emit(...)\`。若模块未注册 listener，外部事件会直接作为事件进入任务。
- \`ctx.reportError(message?)\`：上报/清除任务错误信息（显示在任务卡片上）。
- \`ctx.log(message)\`：写入事件任务日志。
- \`ctx.now()\`：当前毫秒时间戳。

## 调度语义

每个事件先按 id 去重并记住；防抖窗口内的多个事件合并成一批。任务空闲时立即为这批事件新建会话并执行 prompt；任务忙时按 busyPolicy 处理：merge 把事件攒到当前运行结束后合并成一次运行，queue 按批排队（上限 maxQueue），drop 直接记一条跳过记录。每小时上限 maxPerHour 只统计事件触发的运行（0 表示不限），手动运行不受上限约束。重启后未完成的运行标记为失败，已看事件和模块状态保留。

## 示例（不是预设，仅写法参考）

### 文件变化

\`\`\`js
import fs from 'node:fs';
import path from 'node:path';

export default function (ctx) {
  const root = ctx.config.path;
  const watcher = fs.watch(root, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    const full = path.join(root, String(filename));
    let stat;
    try { stat = fs.statSync(full); } catch { return; }
    if (!stat.isFile()) return;
    const id = 'file:' + full + ':' + stat.mtimeMs + ':' + stat.size;
    ctx.emit({ id, summary: '文件变化：' + full, data: { path: full } });
  });
  return { stop() { watcher.close(); } };
}
\`\`\`

### 隔一会儿查一次（HTTP 轮询）

\`\`\`js
import { createHash } from 'node:crypto';

export default function (ctx) {
  const url = ctx.config.url;
  const intervalMs = Number(ctx.config.intervalMs ?? 60000);
  let last = ctx.getState().last;
  let timer;
  async function poll() {
    try {
      const res = await fetch(url, { headers: ctx.config.headers ?? {} });
      if (!res.ok) return;
      const text = await res.text();
      const hash = createHash('sha256').update(text).digest('hex').slice(0, 16);
      if (last === undefined) { last = hash; ctx.setState({ last }); return; }
      if (hash !== last) {
        last = hash;
        ctx.setState({ last });
        ctx.emit({ id: 'poll:' + hash + ':' + ctx.now(), summary: '查询结果变化：' + url, data: { preview: text.slice(0, 1000) } });
      }
    } catch (error) {
      ctx.reportError(String(error));
    }
  }
  return { start() { void poll(); timer = setInterval(() => void poll(), intervalMs); }, stop() { clearInterval(timer); } };
}
\`\`\`

### 收到邮件（Maildir）

\`\`\`js
import fs from 'node:fs';
import path from 'node:path';

export default function (ctx) {
  const dir = ctx.config.path.endsWith('/new') ? ctx.config.path : path.join(ctx.config.path, 'new');
  const seen = new Set(ctx.getState().seen ?? []);
  let timer;
  function scan() {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    let changed = false;
    for (const name of names) {
      if (seen.has(name)) continue;
      let raw = '';
      try { raw = fs.readFileSync(path.join(dir, name), 'utf8'); } catch { continue; }
      seen.add(name);
      changed = true;
      const subject = (/^Subject:\\s*(.*)$/mi.exec(raw)?.[1] ?? '').trim();
      const from = (/^From:\\s*(.*)$/mi.exec(raw)?.[1] ?? '').trim();
      if (ctx.config.fromRegex && !new RegExp(ctx.config.fromRegex, 'i').test(from)) continue;
      if (ctx.config.subjectRegex && !new RegExp(ctx.config.subjectRegex, 'i').test(subject)) continue;
      ctx.emit({ id: 'maildir:' + name, summary: '收到邮件：' + (subject || '(无主题)') + ' — ' + from, data: { from, subject } });
    }
    if (changed) ctx.setState({ seen: [...seen].slice(-2000) });
  }
  return { start() { scan(); timer = setInterval(scan, Number(ctx.config.intervalMs ?? 2000)); }, stop() { clearInterval(timer); } };
}
\`\`\`

### 系统通知 / 微信消息

\`\`\`js
import { spawn } from 'node:child_process';

export default function (ctx) {
  const appRegex = ctx.config.appRegex ? new RegExp(ctx.config.appRegex, 'i') : null;
  const titleRegex = ctx.config.titleRegex ? new RegExp(ctx.config.titleRegex, 'i') : null;
  const child = spawn('dbus-monitor', ['--session', "type='method_call',interface='org.freedesktop.Notifications',member='Notify'"], { stdio: ['ignore', 'pipe', 'pipe'] });
  let block = null;
  let flushTimer;
  function flush() {
    clearTimeout(flushTimer);
    const b = block; block = null;
    if (!b || b.length < 4) return;
    const [app, , title, body] = b;
    if (appRegex && !appRegex.test(app)) return;
    if (titleRegex && !titleRegex.test(title)) return;
    const key = app + '|' + title + '|' + body;
    const id = 'notify:' + key + ':' + Math.floor(ctx.now() / 2000);
    ctx.emit({ id, summary: (app === 'WeChat' || /wechat|微信/i.test(app) ? '微信消息：' : '系统通知：') + title + ' — ' + body, data: { app, title, body } });
  }
  child.stdout.setEncoding('utf8');
  let buf = '';
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line.includes('member=Notify')) { flush(); block = []; continue; }
      if (!block) continue;
      const m = /^string "(.*)"$/.exec(line);
      if (m) { block.push(m[1].replace(/\\\\"/g, '"')); clearTimeout(flushTimer); flushTimer = setTimeout(flush, 120); }
    }
  });
  child.on('error', (err) => ctx.reportError(String(err)));
  return { stop() { clearTimeout(flushTimer); child.kill(); } };
}
\`\`\`

### 外部程序发信号

\`\`\`js
export default function (ctx) {
  let seq = 0;
  const off = ctx.onExternalEvent((event) => {
    // 外部程序经控制 socket 的 emit 操作或 event_task_emit 工具发来事件；
    // 也可以在此按 event.data 自行过滤。
    ctx.emit({
      id: event.id ?? ('external:' + Date.now() + ':' + (++seq)),
      summary: event.summary ?? '外部事件',
      data: event.data,
    });
  });
  return { stop() { off(); } };
}
\`\`\`

外部程序也可以连接 \`<事件任务数据目录>/control.sock\`（实际路径见同目录 \`control.json\`，默认在 \`~/.zcode/zcode-patches/event-tasks/\`）或调用 \`event_task_emit\`：\`{"op":"emit","taskId":"<任务ID>","id":"deploy-42","summary":"部署完成"}\`。
`;
