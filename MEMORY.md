# 记忆

## 关于我
- 角色：开发者，独立维护「flomo 随记」（Flomo Clipper）Chrome MV3 扩展
- 代码索引：`scripts/content.js`（侧边栏 / 富文本 / 提交 / 设置面板）、`scripts/background.js`（注入 + `proxyFetch` + `askAiInTab`）、`scripts/key-blocker.js`（事件守卫 + 富文本粘贴转发）、`scripts/note-format.js`（标签与正文纯函数）、`scripts/transcript.js`（视频字幕适配器）、`scripts/yt-caption-hook.js`（YouTube 主世界旁路捕获）、`scripts/ask-ai.js`（去问 AI 纯函数与预设）、`scripts/article-extract.js`（正文与多轮 AI 对话提取）、`scripts/article-prompt.js`（文章提示词 v2.2 与自定义解析）
- 文档：`README.md`、`docs/FUNCTIONAL_DESIGN.md`、`docs/store/`（上架材料）、`docs/superpowers/specs/`（版本设计 Spec）

## 工作习惯与偏好
- 对话：讲清来龙去脉；涉及 UI 改动先出可交互多方案 HTML 原型确认再落代码；文案极简克制
- 文档：重大改动优先更新已有文档；代码附中文注释；改动前先读现有实现
- 记忆：每日记忆超 7 天做蒸馏并归档至 `memory/archive/`；只维护项目根目录文件，不碰 `~/.claude` auto-memory；`MEMORY.md` 控制在 150 行内

## 重要决策（时间线）
- **2026-04~08（v0.x）**：API Key 改存 `chrome.storage.local`；`htmlToMarkdown` 改 DOM 递归；空值保存 = 删除配置；空字段省略字段名；Pin 固定侧边栏；Flomo 不支持 `*斜体*`/`<u>`/`==高亮==`，禁用对应入口
- **2026-11-04（v1.0.0）**：删页面级 `insertCSS`；跨域请求全走 `proxyFetch`；`content.js` 加 IIFE 防重复注入；更名「flomo 随记」上架 Chrome Web Store（Item ID `caikfmblgokfolkofgeokpjfllcppj`，发行商 `orange-spks`）
- **2026-11-29（v1.1.0 & v1.2.0）**：侧边栏内设置 Sheet + 标签两字段（默认/候选，不自动 seed）+ chips 为提交唯一事实；视频字幕总结（B站/YouTube）、8 分片 map-reduce、时间戳同页 seek、总结任务跨侧边栏开关不中断 + 800ms 防双击误取消
- **2026-12-02（v1.2.1）**：YouTube 字幕旁路捕获 `yt-caption-hook.js`（`MAIN` world）+ 4 层回退 + 多格式解析；`flomoClickOutsideHandler` 加 `event.isTrusted` 校验防合成点击误关侧边栏
- **2026-12-03~04（v1.3.0）**：
  - **架构定调**：定位保持「轻量随手摘录抽屉」，继续留 Shadow DOM（不迁 Side Panel / iframe）；
  - **事件隔离**：`key-blocker.js` 升至 `window` 捕获阶段，统一拦截方向键（修视频左右键误触）与 `copy`/`cut`/`paste`/`Cmd+C/X/V/A/Z/Y`（修飞书无复制权限文档拦截），侧边栏容器补冒泡封口；
  - **UI 重构**：记录面板 A（436px 宽完整盖住 YouTube 右侧栏 + 顶部合并来源条 `×/↺` 原地切换 + 淡绿浅雾 Split Pill + 去禁用 `U/H` + 底部标签）+ 设置页双 Tab B（基础/AI + 标签回车添加 Chip 且保存时自动收尾 + 反馈平铺 GitHub Issue/PR 与邮件轻量圆点日志选项）；
  - **去问 AI**：默认关闭，按总结 Base URL 自动推导官网，固定模板 `阅读这篇文章 {url}，回答我的几个问题：`，内置 DeepSeek/ChatGPT/Gemini/通义千问 4 家自动填值 + 草稿检测防覆盖 + 自定义站/失败自动剪贴板降级；
  - **体验补丁**：Pin 固定下提交不自动关侧边栏；SPA 切换视频后回填/重开自动拉最新标题链接；AI API 报错人话转译（含风控 400）+ toast 换行防溢出
- **2026-12-06（v1.4.0）**：
  - **文章提取与提示词升级**：拆出 `article-extract.js`（保结构换行、上限 2.8 万字温和截断、聚合 7 家主流 AI 对话站与多 `<article>` 解决只读第 1 轮）+ `article-prompt.js`（v2.2 三段式紧凑卡片 260–380 字，真实长文覆盖率 56%→100%、平均 394 字）；
  - **AI 总结开关与配置化 UI（方案 C）**：AI 总结卡片顶部开关默认开（关写 `false` 隐藏 Split Pill 并折叠配置）；文章提示词用 `默认 / 自定义` 分段胶囊 + 单按钮「填入默认模板」，留空删 key 回退默认，视频保持内置保护时间戳协议；
  - **富文本粘贴清格式与 Markdown 加固**：`.rich-editor` 粘贴统一按纯文本插入（与 `key-blocker.js` 捕获转发协同）；禁用 `Ctrl+I`；`renderSummaryHtml` 渲染列表与标题；`htmlToMarkdown` 升级为任意层级块级感知拼接；`buildNoteContent` 多行字段冒号换行、列表末尾自动补空行防 Flomo 缩进；
  - **文档刷新与视频排查**：核实视频单条字幕无截断（仅 6.4 万字/8 片上限）；全量刷新 `README.md`、`docs/FUNCTIONAL_DESIGN.md`、`optimization-roadmap.md`、`AGENTS/CLAUDE.md`，删除旧 `docs/README.md`。
- **2026-12-09（v1.4.1）**：
  - **去问 AI 换行防粘连**：模板改为 `阅读这篇文章 {url}\n回答我的几个问题：`，根治 Gemini / ChatGPT 富文本自动超链接吞掉后续中文并干扰输入法的问题；
  - **异步粘贴与光标置尾**：`fillPromptInAiTab` 针对 `contenteditable` 优先合成 `ClipboardEvent('paste')`，若框架 `defaultPrevented` 则等待 120ms 异步渲染后再校验（杜绝 React 18 / Slate 同步回退 `execCommand` 残留不可删除的幽灵行），并配多阶段光标末尾稳固（遇用户输入即停），修通通义千问（补 `qianwen.com`/`tongyi.com`）发送按钮不亮与光标回跳开头；
  - **新增 Kimi 预设**：内置预设扩至 5 家（DeepSeek / ChatGPT / Gemini / 通义千问 / Kimi，兼容 `www.kimi.com`/`kimi.com`/`kimi.moonshot.cn`）。

## 血泪教训（别再犯）
1. **`!important` 动态覆盖**：必须用 `el.style.setProperty(prop, val, 'important')`，普通赋值或把 `!important` 写进值里都会静默失败。
2. **保存空值 = 删除配置**：清空后必须 `chrome.storage.local.remove(KEY)`，读取侧绝不用 `|| 默认值` 兜底。
3. **扩展读不到 `.env`**：浏览器沙箱无文件系统，一切运行配置走 `chrome.storage.local`。
4. **Flomo Markdown 支持边界**：仅支持 `**加粗**`、列表、`#tag`、链接；不支持斜体/下划线/高亮/`<u>`。一切 fallback 必须以目标平台实测为准。
5. **硅基流动配置**：Base URL 带 `/v1`，模型 ID 带厂商前缀（如 `deepseek-ai/DeepSeek-V3`）。
6. **密钥防泄露**：删代码清不掉 git 历史（需先轮换 key 再 `git-filter-repo` 强推）；**提交前绝不 `git add -A`**，先扫 `sk-`。
7. **绝不注入裸选择器 CSS**：所有扩展 UI 样式只走 Shadow DOM 或全内联，防止污染宿主页（如把全网 textarea 染绿）。
8. **跨域请求统一走 SW 中转**：`proxyFetch` 不受宿主页 CSP / 混合内容 / 页面 SW 干扰。
9. **MV3 SW 休眠丢内存**：绝不用内存表记注入状态；注入前 `flomoPing` 检页面实际状态与版本号，`content.js` 用 IIFE + 全局标记防重复注入。
10. **排查先硬刷新 + 认准加载目录**：`chrome://extensions` 重载不影响已注入页面，确认加载根目录 vs `dist/unpacked/` 后 `Cmd+Shift+R`。
11. **Chrome 商店上架陷阱**：商店标题只读 manifest `name`（改 `_locales`）；`Store icon` 须手动传 24-bit 无 alpha；`Localized` 与 `Global` 截图都要传；`Remote code` 改选 `No`；Data usage 三条 certification 必勾并 `Save draft`；`Test instructions` 限 500 字符；审核中改字段会重新排队。
12. **带签名 URL 严禁改写**：B站 `auth_key`、YouTube `timedtext` 签名串只允许补协议或字符串级安全追加，禁止截断/重排 query。
13. **Content Script 隔离世界**：读不到页面 JS 全局（`__INITIAL_STATE__` / `ytInitialPlayerResponse`）；需读页面对象时由 background `executeScript({ world: 'MAIN' })` 代取，验收必须在真机扩展里跑。
14. **Trusted Types（YouTube / Gemini）**：所有 `innerHTML`（含空串）必须走 `trustedHtml()`；跨页注入脚本（如去问 AI 降级 toast）只用 `createElement` + `textContent`。
15. **事件捕获与冒泡分工**：`window` 捕获阶段 `stopImmediatePropagation()` 会拦在 `content.js` 之前——只拦 `content.js` 不监听的键（方向键、`copy`/`cut`/`Cmd+C/X/V/A/Z/Y`、单字符），且绝不 `preventDefault()`；`Enter`/`Escape`/`Backspace`/`Ctrl+B/I` 捕获放行、侧边栏冒泡封口；Text 节点调 `.closest()` 前先转 `parentElement`。
16. **点击外部关闭必验 `event.isTrusted`**：否则程序化 `.click()`（如触发 CC 按钮）会误关未 Pin 侧边栏。
17. **B站 `ai_type` 与字幕覆盖**：B站字幕多为 `ai-*` 前缀，按前缀而非 `ai_type` 判语言优先级；失败提示的粘贴兜底不设隐含字数门槛（与上一轮摘要文本比对即可）。
18. **YouTube `timedtext` 200 空包根因**：缺动态 `pot`（PO Token），不是 IP 问题；用 `yt-caption-hook.js` 只读旁路捕获合法响应 + `loadModule('captions')`/`setOption` 优先触发绕开片头广告期 CC 按钮不可用窗口。
19. **捕获拦截 `paste` 会挡住 Shadow DOM 编辑器**：`key-blocker.js` 在 `window` 捕获阶段 `stopImmediatePropagation()` 阻断宿主页后，必须同步回调同隔离世界的 `window.__flomoHandleRichPaste` 才能执行纯文本清格式粘贴；另 Flomo Markdown 列表末尾紧跟下一行会被当成续行缩进，列表后必须补 `\n\n` 空行。

## 关键架构要点
- **视频字幕**：`scripts/transcript.js`（UMD）+ B站公开链路（`view` → `nav` wbi → `player/wbi/v2`）+ YouTube 4 层回退（旁路缓存 → `baseUrl` → `setOption`/CC 轻触发 → 转录 DOM）；3 万字单次 / 8000 字分片 / 最多 8 片 / 并发 2；时间戳仅代码拼链接。
- **去问 AI**：`scripts/ask-ai.js`（UMD 纯函数）+ `background.js` `askAiInTab`（同窗口最近活跃同源标签页复用 → `executeScript` 检草稿，有未发草稿安全新开 tab → 5 家预设轮询填值，兼容异步 paste 与光标置尾 → 超时/自定义站自动剪贴板兜底 + 目标页轻 toast）。
- **HTML 转 Markdown**：任意层级块感知递归（`serializeChildren` + `serializeList` + `wrapBold`），兼容 Chrome `contentEditable` 嵌套列表；粘贴统一纯文本清格式。

## 技术债（精简）
- ⏳ HTML 转 Markdown 迁移 `turndown`（方案已定，见 `FUNCTIONAL_DESIGN.md` 6.1）
- ⏳ `execCommand` 决策不迁移，已收敛到 `execFormat()`
- ⏳ 清理遗留文件 `styles/sidebar.css`、`sidebar.html` 与 `manifest.json` 冗余 AI 域名
- ⏳ 右键菜单（需新增 `contextMenus` 权限，独立版本排期）

## 当前状态（2026-12-09）
- 线上基线：v1.4.0 已通过 Chrome Web Store 审核上架；Edge 侧待 Partner Center 账号验证。
- **v1.4.1 已真机验收通过并打包待传商店**：
  - 全量 6 套单测 **217/217 通过**（`note-format` 50 + `transcript` 72 + `key-blocker` 53 + `ask-ai` 16 + `article-extract` 13 + `markdown-roundtrip` 13）；
  - 发布包：`dist/flomo-memo-v1.4.1.zip`（264 KB，17 个运行时文件），零新增权限，内容脚本版本 `2026-12-09-v23`。
