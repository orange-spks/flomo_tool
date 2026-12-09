# flomo 随记（Flomo Clipper）— 功能与架构设计文档

> 本文档记录「flomo 随记」Chrome MV3 扩展的产品定位、模块架构、核心设计决策与技术边界，随迭代持续同步。

---

## 一、项目概述

**flomo 随记（flomo Memo）** 是一个 Chrome 浏览器扩展（Manifest V3），定位为**「轻量随手摘录抽屉」**，帮助用户在阅读网页、与 AI 多轮对话或观看视频时，以最低阻力将内容提炼并同步到 Flomo 笔记。

### 1.1 设计原则
1. **渐进式配置**：初次使用仅需填 1 个 flomo Webhook 即可跑通主流程；AI 总结、自定义提示词、去问 AI 等进阶能力收纳在二级 Tab / 分段控件中，不制造初次配置压力。
2. **UI 呼吸感**：主界面聚焦「原文摘要 + 个人感想」，标题、链接与标签弱化为紧凑辅助区；全页仅底部「提交到 flomo」使用高饱和实心主色，其余控件全部降噪。
3. **为主目标服务**：唤起 → 记录/总结 → 提交的主链路零打断；通过 Shadow DOM 与 `window` 捕获守卫保证与宿主页面互不干扰。

### 1.2 版本与运行基线
- **当前版本**：`1.4.1`（Manifest V3）
- **核心架构**：Shadow DOM 抽屉（不迁 Side Panel / iframe）+ 独立 UMD 纯函数模块 + MV3 Service Worker 代理中转
- **权限集合**（零冗余）：`activeTab`、`scripting`、`tabs`、`storage`

---

## 二、整体架构与模块职责

### 2.1 脚本分层与注入链路

```
页面启动（document_start，静态声明于 manifest.json）
├── scripts/key-blocker.js      （ISOLATED world，全站）→ 拦截方向键与剪贴板事件，隔离宿主页干扰
└── scripts/yt-caption-hook.js  （MAIN world，仅 YouTube）→ 只读旁路捕获播放器带 pot 签名的 timedtext

用户点击扩展图标（按需动态注入，由 scripts/background.js 编排）
├── flomoPing 探测页面已注入状态与 CONTENT_SCRIPT_VERSION（绝不依赖 SW 内存表）
└── 按顺序注入 6 个脚本：
    1. scripts/note-format.js      → 标签校验解析、笔记 Markdown 模板组装（UMD）
    2. scripts/transcript.js       → B站/YouTube 字幕抓取、解析、分片与时间戳链接化（UMD）
    3. scripts/ask-ai.js           → 去问 AI 提示词、官网推导、5 家预设匹配与 URL 校验（UMD）
    4. scripts/article-extract.js  → 网页结构化正文提取与多轮 AI 对话聚合（UMD）
    5. scripts/article-prompt.js   → 文章总结内置提示词（v2.2）与自定义提示词解析（UMD）
    6. scripts/content.js          → Shadow DOM 侧边栏 UI、编辑器、双 Tab 设置、AI 调度与提交
```

### 2.2 关键代码模块索引

| 模块 | 文件 | 核心职责 | 配套单测 |
|---|---|---|---|
| 后台编排 | `scripts/background.js` | ping+版本校验按需注入、`proxyFetch` 跨域中转与 `AbortController` 中止、`askAiInTab` 跨页编排、YouTube 主世界代理、`openMailto` | — |
| 事件守卫 | `scripts/key-blocker.js` | `window` 捕获阶段按 `composedPath()` 拦截方向键、单字符快捷键与 `copy/cut/paste/Cmd+C/X/V/A/Z/Y`（绝不 `preventDefault`） | `tests/key-blocker.test.js` |
| YouTube 旁路 | `scripts/yt-caption-hook.js` | 只读克隆观测 `fetch`/`XHR` 的 `/api/timedtext` 响应缓存至 `window.__flomoYtCaptionStore` | — |
| 笔记格式化 | `scripts/note-format.js` | 标签解析校验（单标签 ≤30 字）、空字段省略、Markdown 笔记组装 | `tests/note-format.test.js` |
| 视频字幕 | `scripts/transcript.js` | B站 `view→nav(wbi)→player/wbi/v2→CDN` 链路、YouTube 4 层回退、`json3/xml/vtt` 解析、分片与 `[mm:ss]` 链接化 | `tests/transcript.test.js` |
| 去问 AI | `scripts/ask-ai.js` | 模板拼装、按 Base URL 推导官网、DeepSeek/ChatGPT/Gemini/通义/Kimi 预设识别、同站判定与协议安全校验 | `tests/ask-ai.test.js` |
| 正文与对话提取 | `scripts/article-extract.js` | 保留标题/段落/列表换行、28,000 字温和截断、多 `<article>` 区分主文与串帖、7 家主流 AI 站 + 通用多轮对话聚合 | `tests/article-extract.test.js` |
| 文章提示词 | `scripts/article-prompt.js` | 内置 v2.2 三段式高密度卡片 Prompt 与 `resolveArticleSystemPrompt()`（空值回退默认） | `tests/article-extract.test.js` |
| 侧边栏主逻辑 | `scripts/content.js` | Shadow DOM（436px）、来源条、富文本编辑器（纯文本粘贴清格式 + 块感知 `htmlToMarkdown`）、双 Tab 设置面板、AI 总结调度、诊断日志、Flomo 提交 | `tests/markdown-roundtrip.test.js` + `tests/integration/` |

---

## 三、核心特性设计

### 3.1 侧边栏与视觉架构（v1.3.0 / v1.4.0）

- **宿主与隔离**：动态挂载 `#flomo-sidebar-host`（`z-index: 2147483647`），Open Shadow DOM + `:host { all: initial !important; }`；所有样式内联于 `SHADOW_STYLE`，绝不向宿主页面 `insertCSS`。
- **尺寸与布局**：固定宽度 **436px**（`max-width: 100vw`，完整覆盖 YouTube 右侧 426px 推荐栏）。
  ```
  .flomo-sidebar (436px × 100vh)
  ├── 顶栏：品牌标识 + 快捷入口（打开 flomo / Pin 固定 / 设置 / 关闭）
  ├── 顶部合并来源条（折叠预览标题+链接，支持展开编辑与 ×/↺ 原地清空回填）
  ├── 主角 1：原文摘要
  │   ├── 标题行：原文摘要 + [✦ AI总结 | 视频/文章胶囊] (可开关隐藏) + [去问AI ↗] (可选)
  │   └── 富文本编辑框 + 底部微工具栏（B / 无序 / 有序 + 视频来源注）
  ├── 主角 2：个人感想（富文本编辑框 + 微工具栏）
  └── 固定底栏：标签 chips 行 + 实心绿「提交到 flomo」主按钮 + 状态提示
  ```
- **交互细节**：
  - 点击外部自动关闭前必验 `event.isTrusted`（防止程序化点击误关）；Pin 固定下提交不自动关闭；
  - SPA 站点（B站 / YouTube）切换视频后，重开侧边栏或点击回填自动刷新最新标题与 URL；
  - 所有 `innerHTML` 赋值（含空串）统一走 `trustedHtml()` 兼容 YouTube / Gemini 的 Trusted Types 策略。

### 3.2 事件隔离机制（v1.3.0）

为同时解决「视频站编辑按左右键快进/快退」与「无复制权限飞书文档拦截插件内复制」两类冲突，采用**捕获 + 冒泡双层分工**：
1. **捕获阶段（`scripts/key-blocker.js`，挂在 `window`）**：
   - 检测 `event.composedPath()` 是否穿过 `#flomo-sidebar-host` 且焦点在可编辑区；
   - 仅对 `content.js` 自身不监听的按键/事件调用 `stopImmediatePropagation()`（方向键、单字符热键、`copy`/`cut`/`paste`、`Cmd/Ctrl + C/X/V/A/Z/Y`），且**绝不调用 `preventDefault()`**，确保浏览器原生光标移动与剪贴板照常生效；
   - 对 `paste` 事件，在 `stopImmediatePropagation()` 阻断宿主页后，同步回调同 `ISOLATED` 世界中由 `content.js` 注册的 `window.__flomoHandleRichPaste(event, target)`，让 `.rich-editor` 接管纯文本清格式粘贴，普通 `<input>`/`<textarea>` 则走原生纯文本粘贴。
2. **冒泡阶段（`content.js` 侧边栏根节点）**：
   - `Enter` / `Escape` / `Backspace` / `Ctrl+B` 在捕获阶段放行给 `content.js` 内部编辑器，离开侧边栏前统一 `stopPropagation()` 封口，避免冒泡回宿主页面。

### 3.3 富文本编辑器与 Flomo Markdown 兼容

- **技术选型**：继续基于 `contentEditable` + `document.execCommand`（收敛封装，浏览器冻结可用子集，维护成本最低）。
- **Flomo 格式边界（实测为准）**：仅支持 `**加粗**`、无序/有序列表、链接、`#tag`；不支持 `*斜体*`、`<u>`、`==高亮==`、表格，已移除/禁用对应工具栏入口与 `Ctrl/Cmd+I` 快捷键，斜体退化为纯文本。
- **粘贴清格式（v1.4.0）**：在 `.rich-editor` 内粘贴外部网页文本时统一执行 `preventDefault()` 并按 `text/plain` 走 `execCommand('insertText')` 插入（保留换行与 `Cmd+Z` 撤销栈），彻底杜绝外部高亮、暗黑背景、异常字号与脏嵌套 HTML。
- **渲染与提交闭环（v1.4.0）**：
  - `renderSummaryHtml()` 先转义 HTML，再将 Markdown 标题（`## `）、`**加粗**`、无序/有序列表与安全视频时间戳链接渲染为真实 `<strong>` / `<ul>` / `<ol>` / `<a>`；
  - `htmlToMarkdown()` 改为任意层级块级感知拼接（`serializeChildren` + `serializeList` + `wrapBold`），兼容 Chrome `contentEditable` 把 `<ol>` 嵌套进 `<li>`/`<ul>`/`<div>` 的非标准 DOM、支持 `span font-weight`、防吞空格与防跨行加粗破坏；
  - `buildNoteContent()` 对多行或结构化开头的 `💭感想` / `✍️摘要` 自动在冒号后换行，并在多行块/列表末尾自动补空行（`\n\n`），避免后续 `📝原文` / `🔗链接` 被 Flomo Markdown 解析器误判为列表续行而缩进。
- **图片上传**：Flomo Webhook 暂不支持 Base64 图片，前端入口通过 `ENABLE_IMAGE_UPLOAD = false` 隐藏，压缩与插入代码保留备用。

### 3.4 AI 总结系统

#### 3.4.1 模型调用与容错
- **通用 OpenAI 兼容**：支持任意配置 `Base URL + 模型名称 + API Key`，全部请求走 `background.js` 的 `proxyFetch`（绕开宿主页面 CSP / 混合内容 / 页面 SW 干扰），支持 `requestId` 级 `AbortController` 真实中止。
- **可读错误转译**：将 400 风控、401 鉴权、402 余额不足、429 限流、404 模型不存在转译为清晰中文提示。
- **开关与渐进式配置（v1.4.0）**：
  - 「AI 总结」卡片顶部支持一键开关（存储 Key `AI_SUMMARY_ENABLED`，未设置默认开启，关闭写 `false`）；关闭后隐藏主面板整个 `#summarySplitPill` 并收起配置区（不删除已存凭据）。

#### 3.4.2 网页与多轮 AI 对话提取 + 提示词（v1.4.0）
- **提取模块（`scripts/article-extract.js`）**：
  1. **多轮 AI 对话优先识别**：按域名适配 ChatGPT（多 `<article>`）、DeepSeek（`.ds-message`/`.ds-markdown`）、Claude、Gemini（`user-query`/`model-response`）、通义千问、Kimi、豆包，以及通用 `[data-message-author-role]` 属性，聚合全部轮次并标注 `【用户】` / `【AI】`。
  2. **结构保真正文提取**：优先命中 `.rich_media_content`（公众号）、`.Post-RichText`（知乎）、`.markdown-body`、`<article>`（支持区分「1 主文 + 推荐卡片」与「多并列长 `<article>` 聚合」）、`main` 与密度算法；跳过导航、评论、脚本及扩展自身 `#flomo-sidebar-host`；保留标题、段落换行与列表项结构。
  3. **长文容量**：单次上限 **28,000 字**（较旧版 4,000 字提升 7 倍），超长时在换行/句号边界温和截断并在摘要末尾标注「正文过长，仅总结前 2.8 万字」。
- **内置提示词与自定义（`scripts/article-prompt.js`）**：
  - 内置 `article-v2.2` 采用「`**核心观点**` + `**逻辑与事实**` + `**结论 / 启发**`」三段式高密度卡片（260–380 字，短文 120–180 字，禁用目录式报幕套话与关键词堆砌，信息不足严禁脑补）。
  - 设置页提供 `默认` / `自定义` 分段切换与「填入默认模板」按钮；存储 Key 为 `AI_ARTICLE_PROMPT`，选 `默认` 或保存为空即删除该 Key 回退内置默认，且仅作用于文章总结（不影响视频时间戳协议）。

#### 3.4.3 视频字幕总结（v1.2.0 / v1.2.1）
- **站点适配器（`scripts/transcript.js`）**：
  - **B站**：URL → `x/web-interface/view`（aid / 当前 P cid / 时长）→ `nav`（wbi 密钥）→ wbi 签名请求 `x/player/wbi/v2` → 字幕 CDN JSON。带 `auth_key` 签名 URL 严禁重排/改写，只允许补 `https:`；按 `ai-` 前缀而非 `ai_type` 判自动字幕。
  - **YouTube（4 层回退）**：① `yt-caption-hook.js` 旁路缓存直出 → ② `baseUrl` 字符串安全追加 `fmt=json3` 直连 → ③ 主世界按需轻触发播放器加载字幕并立即还原原 CC 状态 → ④ 已展开转录面板 DOM 兜底；支持 `json3` / `XML (srv3 & srv1)` / `WebVTT`。
- **分片与上限**：单条字幕不做截断；总长 ≤ 30,000 字单次直出，超出按 8,000 字分片、最多 8 片（64,000 字）、并发 2 做 map-reduce 归并（超 8 片末尾标注「字幕过长，仅总结前 8 段」）。
- **时间戳与后台任务**：代码按视频 ID + 秒数拼 `[mm:ss]` 链接，同页点击直接 `video.currentTime` 跳转；关闭侧边栏不中断总结，开始 0.8 秒后再点按钮主动取消；抓字幕失败但摘要框有用户粘贴内容时走手动兜底。
- **B站覆盖率实测（2026-11-29）**：热门/排行 100 条有字幕轨 68%（中文 66%），新投稿 60 条 36.7%，均为平台 `ai-*` 字幕；不做语音转写 ASR 与画面 OCR。

### 3.5 「去问 AI」跨标签页追问（v1.3.0 / v1.4.1）

- **配置**：默认关闭（`ASK_AI_ENABLED` / `ASK_AI_URL`）；首次打开且网址为空时按总结 `Base URL` 自动推导对应官网 Chat。
- **交互编排（`background.js` `askAiInTab`）**：
  1. 同窗口优先复用最近活跃的同源 AI 标签页（跨别名如 `chat.openai.com` ↔ `chatgpt.com`、`tongyi.aliyun.com` ↔ `qianwen.com`、`kimi.moonshot.cn` ↔ `www.kimi.com` 视为同站）；
  2. 注入探测脚本检查输入框是否存在未发草稿——有草稿时安全新开标签页，避免覆盖用户正在写的问题；
  3. 对 DeepSeek / ChatGPT / Gemini / 通义千问 / Kimi 5 家内置预设轮询注入提示词 `阅读这篇文章 {url}\n回答我的几个问题：`（用换行隔离 URL 边界避免富文本自动链接吞字；`contenteditable` 优先合成 `ClipboardEvent('paste')` 并等待 React 18 / Slate / Lexical 异步提交，配合多阶段光标末尾定位且遇用户输入即停止）；自定义站点或超时自动降级剪贴板并在目标页弹出轻量 `createElement` toast 提示粘贴。

### 3.6 设置面板、标签与诊断反馈

- **双 Tab 结构**：
  - **基础设置**：`flomo API`（密文 + 已连接/必填徽标 + 获取链接）、`标签偏好`（默认标签 / 候选标签，回车添加 Chip，保存自动收尾未回车文本，绝不写入默认值）、`反馈与支持`（GitHub Issue/PR + 邮件反馈 + 仅存在最近一次 AI 总结记录时出现的「下载 AI 日志」勾选 + 微信/支付宝打赏码）。
  - **AI 设置**：`AI 总结`（开关 + Base URL / 模型 / API Key + 文章提示词 `默认 / 自定义`）与 `去问 AI`（开关 + 官网地址 + 5 家预设）。
- **诊断日志隐私边界**：只存内存、只留最近一次、用 `<a download>` 零权限导出，对 URL 凭证参数做脱敏，绝不包含 API Key / Webhook / Cookie。

---

## 四、存储与安全设计

### 4.1 `chrome.storage.local` 完整 Key 清单

| Key | 类型 | 默认行为 | 原则 |
|---|---|---|---|
| `FLOMO_WEBHOOK_URL` | `string` | 空（必填） | 清空即 `remove`；校验 `https://flomoapp.com/iwh/` 前缀 |
| `AI_API_BASE_URL` / `AI_MODEL` / `AI_API_KEY` | `string` | 空 | 清空即 `remove`；旧 `DEEPSEEK_API_KEY` 自动迁移 |
| `AI_SUMMARY_ENABLED` | `boolean` | 未存 = `true`（开启） | 关闭写 `false`，重新开启即 `remove` |
| `AI_ARTICLE_PROMPT` | `string` | 空（内置 v2.2） | 选「默认」或清空即 `remove`，绝不用 `\|\| 默认值` 写回 |
| `ASK_AI_ENABLED` / `ASK_AI_URL` | `boolean` / `string` | 未存 = `false`（关闭） | 关闭即 `remove`；URL 仅放行 `http(s):` |
| `TAG_DEFAULT` / `TAG_CANDIDATE` | `string` | 空 | 空格分隔无 `#` 字符串；不自动 seed 默认值 |

### 4.2 权限清单（`manifest.json`）

- `permissions`：`activeTab`、`scripting`、`tabs`、`storage`（无 `downloads`、`notifications`、`contextMenus`）
- `host_permissions`：`<all_urls>`（供 `proxyFetch` 中转任意用户自配 OpenAI 兼容端点及「去问 AI」跨页自动填值）及 Flomo / 常见 AI 域名

---

## 五、技术债务与已知边界

| 项 | 状态 / 决策 |
|---|---|
| `htmlToMarkdown` 迁移 `turndown` | ⏳ 方案已定（UMD 单文件打包 + `addRule`），排期中 |
| `document.execCommand` | 📌 决策不迁移，收敛于 `execFormat` 封装 |
| 遗留文件清理 | ⏳ `styles/sidebar.css`、`sidebar.html` 与 `manifest.json` 冗余独立 AI host（`<all_urls>` 已覆盖）待清理 |
| 右键菜单快捷摘录 | ⏳ 需新增 `contextMenus` 权限，独立版本评估 |
| YouTube 分片直播回放字幕 | ℹ️ 普通点播为完整单包响应；少数带 `sq=` 滚动分片的直播回放暂未做分片拼接，遇到真实样本再按需支持 |

---

*最后更新：2026-12-09（同步至 v1.4.1）*
