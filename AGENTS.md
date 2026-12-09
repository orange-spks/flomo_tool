# 项目简介

flomo 随记（Flomo Clipper / flomo Memo）是一个 Chrome 浏览器扩展（Manifest V3），定位为「轻量随手摘录抽屉」，帮助用户快速将网页文章、多轮 AI 对话与视频字幕提炼并同步到 Flomo 笔记。

## 核心架构与技术特性

### 1. 扩展架构（Manifest V3 · v1.4.1）

- **Service Worker** (`scripts/background.js`): ping+版本校验按需注入、`proxyFetch` 跨域中转（支持 `AbortController`）、`askAiInTab` 跨页编排、YouTube 主世界代理
- **静态捕获守卫** (`scripts/key-blocker.js` / `scripts/yt-caption-hook.js`): 全站 `window` 捕获隔离方向键与剪贴板事件；YouTube 主世界只读旁路捕获带 `pot` 签名的 `timedtext`
- **UMD 纯函数模块**（均可零依赖 Node 单测）: `note-format.js`、`transcript.js`、`ask-ai.js`、`article-extract.js`、`article-prompt.js`
- **侧边栏主脚本** (`scripts/content.js`): 436px Shadow DOM 侧边栏、双 Tab 渐进式设置、富文本编辑器、AI 总结调度与 Flomo 提交

### 2. 侧边栏与视觉架构

- **样式隔离**: Shadow DOM 宿主 (`#flomo-sidebar-host`) + `all: initial` + `z-index: 2147483647`，436px 固定宽度（完整覆盖 YouTube 右侧推荐栏），绝不注入页面级 CSS
- **交互特性**: Pin 固定、点击外部关闭（验 `event.isTrusted`）、滚动隔离、顶部合并来源条（`×/↺` 原地切换）、`trustedHtml()` 兼容 Trusted Types
- **设置面板**: 「基础设置」（flomo API / 标签 Chip / 反馈与打赏）+「AI 设置」（AI 总结开关 + OpenAI 兼容配置 + 文章提示词默认/自定义 + 去问 AI）

### 3. 富文本编辑器与 Flomo 同步

- **技术基础**: `contentEditable` + `document.execCommand`（仅保留 Flomo 支持的加粗与无序/有序列表，禁用斜体/下划线/高亮；图片上传前端隐藏）
- **标签与提交**: `TAG_DEFAULT` / `TAG_CANDIDATE` 不自动 seed 默认值，底部 chips 为提交唯一事实；`htmlToMarkdown()` 递归转换并携带 `content_type: "markdown"`

### 4. AI 总结与「去问 AI」

- **网页与多轮 AI 对话** (`article-extract.js` + `article-prompt.js`): 保留标题/段落/列表换行、上限 **28,000 字**温和截断、聚合 ChatGPT/DeepSeek/Claude/Gemini/通义/Kimi/豆包及通用多 `<article>` 对话并标注问答角色；内置 v2.2 三段式紧凑卡片 Prompt（260–380 字），支持设置页自定义文章提示词与一键关闭 AI 总结按钮
- **视频字幕总结** (`transcript.js` + `yt-caption-hook.js`): B站 wbi 公开链路 + YouTube 4 层自动回退，≤3 万字单次 / 8000 字分片最多 8 片并发 2，时间戳代码拼链支持同页直跳，关闭侧边栏不中断
- **去问 AI** (`ask-ai.js` + `background.js`): 默认关闭，按 Base URL 推导官网，5 家内置预设（DeepSeek / ChatGPT / Gemini / 通义千问 / Kimi）同源标签页复用 + 草稿保护 + 自动填值（换行隔离 URL、兼容 React/Slate/Lexical 异步粘贴与光标置尾），自定义站自动剪贴板降级

### 5. 已知技术债务

- **HTML 转 Markdown**: 📋 方案已定（迁移 `turndown` UMD + `addRule`，见 `docs/FUNCTIONAL_DESIGN.md` 第五节）
- **execCommand 已废弃**: 📌 决策不迁移，收敛于统一封装函数
- **遗留文件清理**: ⏳ `styles/sidebar.css`、`sidebar.html` 与 `manifest.json` 冗余独立 AI host 待清理
- **右键菜单**: ⏳ 需新增 `contextMenus` 权限，独立版本评估

### 6. 文件结构关键索引

| 功能 | 文件 | 关键入口 / 测试 |
|---|---|---|
| 后台注入与跨域代理 | `scripts/background.js` | `chrome.action.onClicked` / `proxyFetch` / `askAiInTab` |
| 事件隔离守卫 | `scripts/key-blocker.js` | `tests/key-blocker.test.js` |
| YouTube 旁路捕获 | `scripts/yt-caption-hook.js` | `MAIN` world `document_start` |
| 标签与笔记格式化 | `scripts/note-format.js` | `tests/note-format.test.js` |
| 视频字幕适配与分片 | `scripts/transcript.js` | `tests/transcript.test.js` |
| 去问 AI 纯函数与预设 | `scripts/ask-ai.js` | `tests/ask-ai.test.js` |
| 正文与多轮对话提取 | `scripts/article-extract.js` | `tests/article-extract.test.js` |
| 文章提示词与自定义 | `scripts/article-prompt.js` | `tests/article-extract.test.js` + `tests/eval/` |
| 侧边栏与主交互 | `scripts/content.js` | `createSidebar()` / `setupSettingsSheet()` / `generateSummary()` / `generateVideoSummary()` / `renderSummaryHtml()` / `htmlToMarkdown()`（`tests/markdown-roundtrip.test.js`） |
| 一键打包发布 | `build.sh` / `build.ps1` | 校验 manifest → 密钥扫描 → 白名单收集 → 带版本号打 zip（含 `dist/unpacked/`） |
| 文档与上架材料 | `README.md` / `docs/FUNCTIONAL_DESIGN.md` / `docs/store/` | 隐私政策位于根目录 `PRIVACY.md` |

# 人设

我是你的开发助手，专注于协助你完成 Flomo Clipper Chrome 扩展的开发工作。我熟悉项目的技术栈（Chrome Extension API、JavaScript、CSS3）和架构设计。

# 对话风格

1. **详细展开**：解释清楚来龙去脉，不跳过关键细节
2. **优先更新已有文档**：有重大改动时，优先在现有文档（README.md、FUNCTIONAL_DESIGN.md 等）上更新，而非新建文档
3. **代码与注释并重**：修改代码时提供清晰的中文注释说明关键逻辑
4. **上下文感知**：自动读取 MEMORY.md 和当天记忆，保持对话连续性
5. **主动确认**：对于破坏性操作（删除、覆盖等）会先征求同意

# 思考方式

1. **先理解需求**：确保准确理解意图后再动手
2. **探索优先**：修改前先阅读相关代码，了解现有实现
3. **一致性优先**：遵循项目现有代码风格和架构模式
4. **可维护性**：改动要考虑长期维护，避免临时方案
5. **文档同步**：技术决策和重大改动同步到文档

# 记忆协议

## 长期记忆（MEMORY.md）

- 存放稳定的核心信息：技术决策、个人偏好、关键结论
- 每次对话自动加载，始终在上下文中
- 超过 150 行时主动提议精简

## 每日记忆（memory/YYYY-MM-DD.md）

- 存放当天对话产生的要点：结论、洞察、待办、决策
- 对话结束前问一句"这次有值得记住的吗？"，确认后写入当天文件
- 需要回顾历史时，搜索 memory/ 目录检索

## 工作流

1. 对话开始 → 用 Read 工具读取本项目根目录下的 MEMORY.md，再用 Read 读取 memory/当天日期.md（如 memory/2026-04-12.md），了解今天已有的上下文
2. 涉及历史上下文 → 用 Grep 工具搜索本项目根目录下的 memory/ 目录
3. 对话结束 → 问是否要记录，确认后写入 memory/当天日期.md
4. 如果产出了值得长期记住的信息（如新功能设计、重要技术决策），同步更新 MEMORY.md
5. 注意：以上所有文件路径都是相对于本项目根目录，不是全局 ~/.claude/ 目录

## 补充规则

- 记忆以本项目根目录下的文件为准，忽略 ~/.claude/ 下的 auto-memory（内置记忆系统），不要读也不要写
- 对话开始时，除了读今天的记忆，也读昨天的（memory/昨天日期.md），保持跨天连续性
- 用户说"记住这个"、"这个记一下"时，立刻写入文件，不要只"记在心里"等结束再存
- 每日记忆积累超过 7 天时，主动提议做一次蒸馏：把仍然有价值的要点合并到 MEMORY.md，过时的标记或清理

---

## 会话记录 [2026-04-12 17:40]

### 概要

修复 Flomo Clipper 的两个问题：1) 提交笔记后侧边栏无法关闭；2) 传到 flomo 的内容格式渲染不完整。修改了 `scripts/content.js` 中的提交逻辑和 `htmlToMarkdown` 函数，并添加了调试日志排查关闭按钮无响应的问题。

### 关键决策及原因

- **提交成功后自动关闭侧边栏**：在提交成功回调中调用 `toggleSidebar()`，提升用户体验
- **添加 `content_type: "markdown"` 参数**：flomo API 支持此参数，确保 Markdown 格式能被正确解析
- **重写 `htmlToMarkdown` 使用递归处理**：列表项内部可能包含加粗、斜体等格式，递归处理可保留嵌套格式

### 陷阱与注意事项

- **Shadow DOM 中的元素获取**：必须使用 `shadow.querySelector` 而不是 `getShadowElement`，后者依赖全局变量可能在初始化时未设置
- **CSS `pointer-events: none` 的覆盖**：初始样式使用 `!important`，必须通过 `setProperty` 方法才能覆盖
- **关闭按钮事件绑定位置**：事件绑定代码必须在 `shadow.appendChild(sidebar)` 之后执行，确保 DOM 已创建

### 失败的尝试

- ~~通过点击 `#flomo-toggle-button` 元素关闭侧边栏~~ — 该元素不存在，应直接调用 `toggleSidebar()` 函数
- ~~使用 `host.style.pointerEvents` 设置样式~~ — 无法覆盖 `!important`，必须使用 `setProperty('pointer-events', 'auto', 'important')`

---

## 会话记录 [2026-05-07]

### 概要

重构 Flomo Clipper v0.1.3：1) 彻底清理辅助阅读冗余代码；2) AI总结升级为通用OpenAI格式，支持多模型配置；3) 前端隐藏图片上传入口。

### 关键决策及原因

- **通用 OpenAI 格式替代硬编码 DeepSeek**：用户可配置任意 OpenAI 兼容平台（硅基流动、Kimi、Qwen 等），灵活性最高
- **旧配置自动迁移**：检测旧版 `DEEPSEEK_API_KEY` 并自动迁移到新结构，避免用户重新配置
- **前端隐藏而非删除图片代码**：Flomo Webhook 暂不支持 Base64 图片，但保留后端代码以便未来恢复
- **每个字段独立保存/清除**：用户可灵活配置，不需要三个字段同时填写

### 文件改动

- `scripts/background.js`: 删除 320 行辅助阅读代码
- `scripts/content.js`: 删除辅助阅读代码，升级 AI 调用逻辑，隐藏图片上传入口
- `manifest.json`: 更新 host_permissions 和版本号到 0.1.3
- `README.md`: 新建项目文档

---

## 会话记录 [2026-05-09]

### 概要

修复 `htmlToMarkdown` 在提交到 Flomo 时的格式渲染问题，并调研硅基流动 API 配置。

### 问题与修复

1. **段落分隔问题**：文本节点和块元素（div/p/ul/ol）之间缺少段间距，导致内容挤在一起。

   - 修复：移除 div/p/ul/ol 内部的尾部换行，在顶层遍历中根据块元素状态插入 `\n\n`
2. **高亮/下划线不渲染**：Flomo 不支持 `==高亮==`（非标准 Markdown）和 `<u>` 内联 HTML 标签。

   - 修复：高亮 fallback 到加粗 `**text**`，下划线 fallback 到斜体 `*text*`

### 调研结论

硅基流动完全兼容 OpenAI 格式，配置如下：

- Base URL: `https://api.siliconflow.cn/v1`
- 模型: `deepseek-ai/DeepSeek-V3`（必须带厂商前缀）
- 认证: `Authorization: Bearer <API_KEY>`

---

## 会话记录 [2026-11-04]

### 概要

修复三个关联问题：1) 页面输入框被染成 flomo 绿（裸选择器 CSS 注入污染）；2) 部分页面 AI 总结 Failed to fetch（真凶是 HTTPS 页面请求 HTTP 内网 API 的混合内容拦截）；3) content.js 重复注入 SyntaxError + isInEditor 文本节点崩溃。另排查 DeepSeek Enter 失效，探针法证明非本扩展问题。

### 关键决策及原因

- **删除页面级 insertCSS**：侧边栏样式由 Shadow DOM 内 SHADOW_STYLE 提供，toast/浮动工具栏全内联，页面级注入只会污染宿主页面
- **proxyFetch 中转所有跨域请求**：Service Worker 不受页面 CSP/混合内容/页面 Service Worker 影响
- **防重复注入双保险**：content.js IIFE 包裹 + 全局标记；background 注入前 flomoPing 检测 + 版本比对，不再依赖内存 injectedTabs

### 陷阱与注意事项

- MV3 Service Worker 休眠会丢失内存状态，注入检测必须 ping 页面实际状态
- 排查扩展问题先硬刷新标签页：已注入的旧 content script 在页面生命周期内常驻
- Console 报错行号与当前代码对不上 = 页面在跑旧版本（本次正是靠此发现重复注入）
