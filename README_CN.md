# zcode-patches

[![CI](https://github.com/climashscape/zcode-patches/actions/workflows/ci.yml/badge.svg)](https://github.com/climashscape/zcode-patches/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/zcode-patches)](https://www.npmjs.com/package/zcode-patches)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

ZCode 桌面端（Linux）的补丁队列。从官方 `app.asar` 构建打过补丁的归档、构建后自校验、一条命令安装，并把官方归档原样留在旁边，随时完整回滚。

每个补丁是独立单元，有自己的运行期开关和设置项。开关与设置都在应用自带设置页新增的「补丁」分区里，不需要手改任何配置文件。

> 状态：实验性。默认启用单元支持 ZCode `4.2.4`；逐单元兼容矩阵见 `zcode-patches list --json`。客户端升级后通常要更新锚点才能重新构建成功。

源码：<https://github.com/climashscape/zcode-patches>

软件包：<https://www.npmjs.com/package/zcode-patches>

## 环境要求

- 已安装 ZCode 的 Linux 桌面（工具自动查找安装目录的 `resources`，也可用 `--resources <dir>` 指定）。
- Node.js 22 或更新版本。

## 快速开始

```bash
# 安装 CLI。从仓库使用时改为先构建：npm ci && npm run build
npm install -g zcode-patches

# 查看队列内容
zcode-patches list

# 构建并安装；--defer 在终端里等待 ZCode 退出后再装
zcode-patches install --defer

# 重启 ZCode。设置 → 补丁 里有每个单元的开关。
```

从仓库构建时，把下面的 `zcode-patches` 换成 `node dist/src/cli.js`。

应用升级后，先让官方升级完成，再运行一次 `zcode-patches install`。要替换本工具当前的补丁构建（非官方升级），运行 `zcode-patches reinstall --defer`。如果官方升级留下了旧版 `app.asar.orig`，`reinstall` 会接管新的 live 官方包而不是降级，并把旧副本归档为 `app.asar.orig.pre-upgrade-<版本>-<时间>`。想回到官方版本：

```bash
zcode-patches rollback
```

## 命令

| 命令                               | 作用                                                                                             |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ |
| `list`                             | 列出全部单元的默认状态、目标与依赖。                                                             |
| `inspect targets / entries / show` | 只读查看已安装归档：目标条目、文件列表、某段模式附近的代码。                                     |
| `build`                            | 把选中的单元应用到官方归档，校验后留在缓存。                                                     |
| `verify`                           | 按构建记录检查归档：结构、哈希、语法、标记、变更条目。                                           |
| `install`                          | 构建后安装。`--defer` 等应用退出；`--only` / `--skip` 选择单元。                                 |
| `reinstall`                        | 先恢复本工具的官方副本，再安装当前队列；官方升级后会接管新的 live 官方包。`--defer` 等应用退出。 |
| `rollback`                         | 用 `app.asar.orig` 恢复官方归档。                                                                |
| `doctor`                           | 报告客户端、官方副本、已装构建与权限状态。                                                       |
| `config`                           | 读写与设置页同一份设置文件；机密从标准输入读入。                                                 |
| `notify`                           | 外部程序改过会话库后，通知运行中的客户端重读一次。                                               |

所有命令支持 `--json`，`--help` 给出该命令的选项。

`install`、`reinstall` 与 `rollback` 共用单实例锁：一个 `--defer` 等待期间，其他写入安装的操作直接报 `install-busy`，避免并发写 live 归档与安装记录。

## 队列内容

| 单元                    | 作用                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime`               | 各单元开关、设置存储，以及设置页与各进程之间的通道。                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `patch-settings`        | 官方设置页里的「补丁」分区。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `open-with`             | 「用其他应用打开」，应用清单按本机 XDG 桌面项运行期探测。                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `db-watch`              | 外部程序写库后几十毫秒内重读会话列表。                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `session-curator`       | 在应用内监听闲置会话，生成中文标题并归入已有分组，再刷新侧栏；只使用补丁设置里由用户明确填写的模型供应商、模型与可选推理档位；未填写时不调用模型。默认关，实验性。                                                                                                                                                                                                                                                                                                                                              |
| `startup-cache`         | 每进程首次的工作区呈现与客户端场景走本地副本。                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `open-probe`            | 会话打开先于账号配置屏障，并记录各阶段耗时。                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `sidebar-appearance`    | 侧栏对齐与间距，像素偏移做成设置项。                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `usage`                 | 各渠道用量面板；Start Plan 与本机用量自动读取本地凭据，OpenCode Go 与 CommandCode 在设置页填写。                                                                                                                                                                                                                                                                                                                                                                                                                |
| `longshot`              | 把会话导出为一张长截图，存文件或写剪贴板。                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `tool-groups-expanded`  | 连续工具调用默认展开。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `file-nav-collapsed`    | 仅在从未保存偏好时默认收起文件树；已保存的展开/收起状态跨挂载与重启保持。                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `file-nav-workbench`    | 文件导航工作台：WAI-ARIA 目录树与键盘语义、fuzzy 过滤快捷键、Quick Open、临时/固定文件标签、可点击面包屑、一键折叠全部目录、预览状态栏与按工作区持久化（不含目录展开状态）；目录树保持自身像素宽度，不随侧栏拖拽缩放；默认关，实验性。                                                                                                                                                                                                                                                                          |
| `pinned-first`          | 置顶会话单独成组排最前。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `links-in-app`          | 左键链接在应用内打开，不走系统浏览器。                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `idle-particles`        | 窗口隐藏时暂停粒子动画。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `picker`                | `@` / `/` / `#` 等选择弹层的卡片轨道、板块栏、多选、频率排序与任意输入位置触发。                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `markdown-obsidian`     | Markdown 渲染里的 Obsidian 嵌入与媒体增强：`![[…]]`、raw `<img>`、内联徽章、本地媒体与笔记相对链接。                                                                                                                                                                                                                                                                                                                                                                                                            |
| `icon-fill`             | 构建期从官方图标生成满格窗口与托盘图标。                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `conversation-window`   | 把本地项目的普通对话从任务列表拖出（或用行菜单「在独立窗口打开」）放进独立顶层小窗；主窗口保留任务列表与「对话已摘出」全视图占位，可收回或关闭后恢复原布局。                                                                                                                                                                                                                                                                                                                                                    |
| `custom-css`            | 设置页里写一小段 CSS，实时生效；默认关，实验性。                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `dialog-layer`          | 模态对话框打开时把底部状态胶囊的 Git 状态浮层压到遮罩之下，避免 Git 图谱等弹窗被浮层盖住；默认关，实验性。                                                                                                                                                                                                                                                                                                                                                                                                      |
| `git-session-scope`     | 非仓库容器工作区按会话绑定当前 Git 仓库：嵌套仓库发现、草稿/会话选仓、按原生工具操作自动跟随与手动锁定、git 请求路径适配、文件树按聚焦仓库定根、分叉菜单可选携带未提交改动、新建 worktree 选择器列出已有 worktree，并把会话绑定的仓库同步给 host，让远程/移动端远控显示同一会话的 Git 状态；默认关，实验性。                                                                                                                                                                                                    |
| `git-workbench`         | 审查侧栏扩展为「更改 \| 历史」双模式：来源改为按钮行（未暂存｜已暂存｜上一轮更改｜全部分支更改，默认未暂存）、逐文件与批量暂存/取消暂存、已跟踪文件丢弃确认、提交详情与文件 diff、历史搜索与分支筛选、从提交创建分支与复制 SHA，分支菜单与 Quick Pick 直达历史；默认关，实验性。                                                                                                                                                                                                                                |
| `worktree-nested-repo`  | worktree 创建、fork 到 worktree 与分支候选列表读取渲染层传入的嵌套仓库 `repoRoot`，缺省保持项目主根回退；支持在所选已有 worktree 中直接启动新任务，以及 fork 时可选是否携带未提交改动；默认关，实验性。                                                                                                                                                                                                                                                                                                         |
| `worktree-context`      | CLI 补丁单元：worktree 会话只加载全局与 home 顶层 AGENTS.md，并在环境上下文追加只改当前 worktree 副本的提醒；默认关，实验性。                                                                                                                                                                                                                                                                                                                                                                                   |
| `worktree-file-tree`    | 受管 worktree 会话里，文件预览左侧的目录树跟随任务 cwd（worktree），不再落回项目主目录；普通会话聚焦仓库时也以该仓库为根；默认关，实验性。                                                                                                                                                                                                                                                                                                                                                                      |
| `worktree-start-commit` | 新建工作树会话时，起始引用选择器在分支之外列出来源仓库最近提交（短哈希 + 标题），选中后 worktree 从该提交创建；分支选择与默认 HEAD 行为不变；默认关，实验性。                                                                                                                                                                                                                                                                                                                                                   |
| `cli-prompt`            | CLI 补丁单元：消除内置系统提示词与请求边界注入的冲突，清除内置提示模板中的品牌字样并统一语言口径；开关关闭或回滚时保持官方原文；默认关，实验性。                                                                                                                                                                                                                                                                                                                                                                |
| `study-memory`          | 原文锚定的研读记忆：带原文选区的提问结束后，把问题、回答与来源／章节／引文锚点写入用户目录的 Markdown 账本；再次选中或读到同一来源时旧问答与学习进度自动回到上下文，追问继续归入同书；“继续上次”可从新会话恢复最近研读来源，预览顶部直接显示旧问答与未解决疑问；苏格拉底模式收束时关闭旧问题；默认关，实验性。                                                                                                                                                                                                  |
| `steer-rewind-cut`      | CLI 补丁单元：编辑运行中轮内的一条引导（steer）用户消息时，实时对话投影从被编辑消息所在行起截断，不再从整轮首行截断，同一轮里更早的用户提问、问答与工具过程继续可见；默认关，实验性。                                                                                                                                                                                                                                                                                                                           |
| `linux-cua`             | Linux 电脑控制：在 X11 桌面上启用 ZCode 官方 Computer Use，提供 AT-SPI 无障碍树、私有 XInput2 输入 seat 与 Linux 界面放行，并把 node_repl 插件宿主路由到补丁副本；关闭后回到官方不支持状态；默认关，实验性。                                                                                                                                                                                                                                                                                                    |
| `env-kernel`            | 环境内核：以独立 utilityProcess 运行，在 `~/.zcode/env`（或 `ZCODE_DATA_DIR` 下）提供 Unix socket、本地令牌，以及应用实例/文档/能力/绑定/审计核心；默认关，实验性。                                                                                                                                                                                                                                                                                                                                             |
| `env-browser`           | ZCode Browser：在独立 BrowserWindow 中提供标签页、账号配置（每套配置独立登录状态；默认配置仍与 ZCode 内置浏览器共用登录，其他配置只在独立浏览器中使用）、书签与历史、本地下载管理与能力下载接管、本地加密密码库（含 Firefox 导入适配）、按配置分开的独立 Cookie 管理页（单条增删改、文件导入导出与修改前自动备份）、页面能力管理与注入、基于所选模型的选区与整页翻译（跟随动态内容，粒子散开与合拢还原），带明暗模式的网站跟随浏览器主题切换，深色样式不可读时回退浅色显示；依赖 `env-kernel`；默认关，实验性。 |
| `env-session`           | CLI 补丁单元：为会话注册 `env_kernel` 内置 MCP stdio server，把环境内核的应用、文档、能力、绑定与审计操作暴露为工具；默认关，实验性。                                                                                                                                                                                                                                                                                                                                                                           |
| `browser-float`         | 内置浏览器浮窗：把官方内置浏览器从右侧面板迁为会话区右上角固定浮窗，可拖边缘与四角调整大小、拖标题栏移动，并记住位置与尺寸；browser/browser-use 标签、站点权限页、标签切换/新建/关闭，以及设置页「浏览器」分区的全部功能（启用浏览器控制、默认浏览器、HTML 文件打开方式、忽略证书校验、导入 Chrome 登录状态、清除缓存与清除全部数据）都在浮窗内，按当前会话的浏览器标签显示，关闭时保持官方行为；默认关，实验性。                                                                                               |
| `event-tasks`           | 自动化页「定时任务」旁的「事件任务」：事件源不预设类型，每个任务自带事件源模块（内联 ESM 脚本或本地模块路径）定义什么算一件事发生；触发后按设定的内容、工作区、模型与权限开新对话处理，记住已看事件不重复触发，支持防抖、忙时合并/排队/丢弃与每小时上限，记录运行历史与次数，并提供 `event_tasks` MCP 工具与事件源模块契约指南在对话中创建与修改任务；默认关，实验性。                                                                                                                                          |
| `queue-send-now-steer`  | CLI 补丁单元：点击队列项的「立即」时，把文本项（含带图片等附件的消息）原地变成当前轮的引导（steer）输入并保留附件引用，在下一轮工具调用后生效，不再强停当前轮；goal/compact、加速项与无运行中轮时保持官方提升路径；默认关，实验性。                                                                                                                                                                                                                                                                             |
| `composer-suggestion`   | 4.2.4 输入框下一句建议：输入框为空且本地会话空闲、最后一条为 assistant 消息（或新任务草稿）时，用基于有界会话上下文与可编辑习惯 prompt 生成的简短下一句替换官方 placeholder；Tab 或点击填入为可编辑草稿文本，不自动发送；失败、超时、校验丢弃或空结果都回退原 placeholder。默认关，实验性；模型请求在主进程用当前会话 provider 发起，不进入会话 timeline。                                                                                                                                                      |
| `ui-polish`             | 4.2.4 界面细节：输入栏状态胶囊的待办清单预览由默认 9rem（约四行）抬高到最高 min(60dvh,32rem)；插件 Hook 未记录作用域时回退到用户作用域，不再显示「作用域未知」。默认关，实验性。                                                                                                                                                                                                                                                                                                                                |

示例能力源包 `save-single-html` 与 `long-screenshot` 位于 `patches/env-browser/capabilities/`，不随补丁构建打包；启用 `env-kernel` 与 `env-browser` 后，用 `env_install_capability` 工具按其绝对目录安装（`appId: "browser"`）。

`zcode-patches list` 从已安装版本给出同样信息，并列出每个单元的目标与依赖。

## 工作原理

- **从官方归档构建。** 工具优先用 `app.asar.orig`（本工具装过时的原样副本），否则用 `app.asar`；已带补丁的归档会被拒绝，队列在内存里应用。
- **按形状定位，不依赖偏移。** 每个单元用代码形状匹配并捕获需要的压缩标识符；匹配次数与声明不符即中止构建。
- **先校验再落盘。** 构建检查被改条目能解析、没有引入未定义全局、标记次数正确、与官方归档的差异恰好是队列声明的条目。任一检查失败，不留下任何产物。
- **一次文件替换。** 安装把校验过的归档复制到 `app.asar` 旁再原子替换；官方归档保留为 `app.asar.orig`。回滚再换回来。
- **运行期开关。** 各进程里的单元从 `globalThis.__zcodePatches` 读开关；设置分区写主进程正在监听的那份存储。
- **凭据不出本机。** OpenCode Go 与 CommandCode 的机密设置在设置页输入，存放在用户数据目录、仅本人可读，只有应用主进程会读回；Start Plan 与本机用量的凭据由主进程直接从本机已有配置读取。

## 版本与兼容

- 工具版本遵循 SemVer，发布 tag 为 `main` 上的 `vX.Y.Z`。`package.json` 是唯一版本源，构建把版本注入 CLI 与载荷数据。
- 每个补丁单元声明自己验证过的 ZCode 精确版本。构建生成随 npm 包分发的 `dist/compat.json`：默认启用单元及其依赖全部支持的客户端进入包级支持列表，可选实验单元按客户端单列；`zcode-patches list --json` 给出同一矩阵。
- 工具或 ZCode 客户端升级后运行 `zcode-patches reinstall --defer`。`zcode-patches doctor` 对比安装记录的 `toolVersion`、客户端版本与 schema 版本，把不一致列为失败项并给出修复命令；`doctor` 自身只读。
- `settings.json`、`secrets.json`、构建清单与安装记录都带 `schemaVersion`。读取旧版本时在内存迁移，首次写入前备份一次为 `<file>.v<旧版本>.bak`（权限 `0600`）；遇到比当前工具更新的 schema 明确报错并拒绝写入。
- 打 tag 的发布在 Node 22/24 上跑校验，创建带 tarball 与 SHA-256 的 GitHub Release 草稿，并在人工发布该 Release 后通过 npm Trusted Publishing（GitHub Actions OIDC）把包发布到 npm。不设预发布渠道。

## 仓库结构

```text
src/engine/      归档读写、锚点、编辑、流水线与校验
src/payload-kit/ 会被打进注入代码的小工具
src/commands/    CLI 命令
patches/<id>/    单个补丁单元：patch.ts、payload/*、测试、真实客户端测试
patches/queue.ts 队列：次序与依赖
```

## 开发

```bash
npm ci
npm run check        # 类型、规范、测试
npm run build        # dist/、dist/compat.json 与编译后的载荷表
npm run smoke:pack   # 在临时目录打包、安装并冒烟检查 npm tarball
node scripts/release-check.mjs --tag vX.Y.Z   # 校验发布提交与 tag
```

测试跑在合成归档上。`*.real.test.ts` 对已安装的客户端构建，未设置 `ZCODE_PATCHES_REAL=1` 时自动跳过。

## 许可

Apache-2.0。
