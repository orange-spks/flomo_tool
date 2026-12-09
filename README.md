# flomo 随记（flomo Memo）

一键将网页文章、多轮 AI 对话与视频字幕快速提炼并同步到 Flomo 的 Chrome 浏览器扩展（Manifest V3）。本扩展为第三方工具，与 flomo 官方无关。

## 功能特性

- 🚀 **轻量抽屉侧边栏**：点击扩展图标在右侧滑出 436px Shadow DOM 侧边栏（样式完全隔离，完整覆盖 YouTube 右侧栏），支持 Pin 固定与一键回填来源标题/链接
- 📝 **聚焦记录体验**：顶部合并来源条弱化元信息，核心视野留给「原文摘要」与「个人感想」；支持加粗、无序/有序列表与底部标签 chips（回车添加、退格删除）
- 🤖 **高密度 AI 总结（文章 / 多轮 AI 对话 / 视频字幕）**：
  - 支持 DeepSeek、硅基流动、Kimi、Qwen 等任意 OpenAI 兼容平台
  - **网页与多轮 AI 对话**：结构化提取正文（上限 2.8 万字），自动聚合 ChatGPT / DeepSeek / Claude / Gemini / 通义 / Kimi / 豆包等多轮对话并标注问答角色；内置「核心观点 + 逻辑与事实 + 结论 / 启发」三段式紧凑卡片提示词，并支持在设置页自定义文章提示词
  - **视频字幕总结**：支持 B站与 YouTube（4 层自动回退 + 旁路捕获），要点附可点击 `[mm:ss]` 时间戳同页直跳播放进度；超长字幕自动分片归并，关闭侧边栏不中断任务
  - **可按需关闭**：在「AI 设置」可一键开关「AI 总结」按钮，追求纯手写记录零干扰
- 💬 **去问 AI（可选）**：开启后一键携带当前网页提示词跳转至 DeepSeek / ChatGPT / Gemini / 通义千问 / Kimi 等官网继续追问，自动复用同站标签页、保护未发草稿，自定义站点自动剪贴板兜底
- 🛡️ **宿主页事件隔离**：独立捕获守卫（`key-blocker.js`）避免在 B站/YouTube 编辑时方向键误触快进快退，以及飞书等无复制权限文档误拦插件内复制粘贴
- 🔒 **渐进式双 Tab 设置 & 纯本地存储**：初次使用只需在「基础设置」填好 flomo Webhook 即可开用；所有配置与 API Key 仅存浏览器本地 `chrome.storage.local`，不经过任何第三方中转服务器

## 安装方法

1. 从 Chrome Web Store 搜索 **「flomo 随记」** 安装，或下载本项目代码本地加载
2. 本地加载：打开 `chrome://extensions/` → 开启右上角「开发者模式」→ 点击「加载已解压的扩展程序」→ 选择本项目根目录（或打包后的 `dist/unpacked/`）

## 配置说明

### 1. 基础设置（初次使用必填仅此 1 项）

- **flomo API**：前往 Flomo 网页版 → 设置 → API 与第三方应用 → 复制 Incoming Webhook 地址粘贴保存
- **标签偏好（可选）**：支持配置「默认标签」（每次必带）与「候选标签」（预填在输入框，按回车才添加），不预设默认值

### 2. AI 设置（按需探索）

| 配置项 | 说明 | 示例 |
|--------|------|------|
| AI 总结开关 | 默认开启；关闭后隐藏侧边栏 AI 总结按钮并收起下方配置 | 开 / 关 |
| Base URL | 大模型 API 基础地址（OpenAI 兼容） | `https://api.deepseek.com` / `https://api.siliconflow.cn/v1` |
| 模型名称 | 要调用的模型 ID | `deepseek-chat` / `deepseek-ai/DeepSeek-V3` |
| API Key | 你的 API 密钥（仅本地存储） | `sk-xxxxxxxx` |
| 文章总结提示词 | `默认`（内置 v2.2 三段式卡片）或 `自定义`（支持一键填入默认模板；留空保存自动回退默认，仅作用于文章） | 可选 |
| 去问 AI（默认关闭） | 开启后选择或填写模型官网地址，侧边栏出现「去问AI ↗」按钮 | `https://chat.deepseek.com/` |

**常见平台配置示例**：

| 平台 | Base URL | 模型示例 |
|------|----------|----------|
| DeepSeek | `https://api.deepseek.com` | `deepseek-chat` |
| 硅基流动 | `https://api.siliconflow.cn/v1` | `deepseek-ai/DeepSeek-V3` |
| Kimi (Moonshot) | `https://api.moonshot.cn/v1` | `moonshot-v1-8k` |
| Qwen (DashScope) | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-turbo` |

> 注意：硅基流动的模型 ID 必须带厂商前缀（如 `deepseek-ai/DeepSeek-V3`）。

## 开发者说明

### 架构与核心模块

```
scripts/
├── background.js      # MV3 Service Worker：按需注入（ping+版本校验）、proxyFetch 跨域中转、去问 AI 标签页编排、YouTube 主世界代理
├── key-blocker.js     # document_start 事件捕获守卫：隔离视频方向键与飞书等站点复制拦截
├── yt-caption-hook.js # 仅注入 YouTube（MAIN world）：只读旁路捕获合法 timedtext 响应
├── note-format.js     # UMD 纯函数：标签解析校验与笔记 Markdown 组装
├── transcript.js      # UMD 纯函数 + 适配器：B站 wbi / YouTube 4 层字幕抓取、分片、时间戳链接化
├── ask-ai.js          # UMD 纯函数：去问 AI 提示词、官网推导、预设匹配与 URL 校验
├── article-extract.js # UMD 纯函数：保结构正文提取（2.8 万字上限）与多轮 AI 对话聚合
├── article-prompt.js  # UMD 纯函数：文章总结内置提示词（v2.2）与自定义提示词解析
└── content.js         # Shadow DOM 侧边栏 UI、富文本编辑器、设置面板、AI 总结调度与 Flomo 提交
```

详细架构与设计说明见 [`docs/FUNCTIONAL_DESIGN.md`](docs/FUNCTIONAL_DESIGN.md)。

### 运行测试与离线评测

```bash
# 全量单元测试（零外部依赖，直接 Node 运行）
node tests/note-format.test.js
node tests/transcript.test.js
node tests/key-blocker.test.js
node tests/ask-ai.test.js
node tests/article-extract.test.js
node tests/markdown-roundtrip.test.js

# 文章总结新旧对照离线评测（读取根目录 .env，生成支持盲测的 HTML 报告）
node tests/eval/run-article-eval.js
```

> 扩展运行时只读 `chrome.storage.local`，**不会读取 `.env`**；`.env` 仅用于本地 Node 评测脚本。

### 打包与上架

```bash
bash build.sh                                        # macOS / Linux
powershell -ExecutionPolicy Bypass -File build.ps1   # Windows
```

产物位于 `dist/flomo-memo-v1.4.1.zip`（商店上传包）与 `dist/unpacked/`（真机解压验收目录）。打包脚本依次校验 `manifest.json`、扫描硬编码密钥、白名单收集运行时文件（`manifest.json` / `scripts` / `images` / `_locales`）并压缩。上架材料统一存放在 [`docs/store/`](docs/store/README.md)。

## 版本历史

### v1.4.1
- **「去问 AI」体验与兼容性修复**：
  - 提示词改为换行分隔（`阅读这篇文章 {url}\n回答我的几个问题：`），避免 Gemini / ChatGPT 等富文本输入框的自动超链接吞掉后续中文并干扰中文输入法
  - 升级跨页自动填充（优先合成 `ClipboardEvent('paste')` 并兼容 React 18 / Slate / Lexical 异步提交，补齐 `_valueTracker` 与多阶段光标末尾定位），彻底修复通义千问（兼容 `qianwen.com` / `tongyi.com` 新域名）光标跳回开头与发送按钮不亮的问题
  - 内置预设新增 **Kimi**（`www.kimi.com` / `kimi.com` / `kimi.moonshot.cn`），现支持 DeepSeek / ChatGPT / Gemini / 通义千问 / Kimi 共 5 家
- 不新增任何扩展权限

### v1.4.0
- **文章 AI 总结大幅升级**：
  - 独立正文提取模块 `scripts/article-extract.js`：保留标题/段落/列表换行结构，单次上限从 4,000 字提升至 **28,000 字**（超长温和截断并提示），彻底解决长文后半段论据与结论丢失
  - 修复多轮 AI 对话网站（ChatGPT / DeepSeek / Claude / Gemini / 通义 / Kimi / 豆包及通用多 `<article>` 站点）此前只读取第一轮的问题，自动聚合完整轮次并标注【用户】/【AI】
  - 升级内置文章提示词 `scripts/article-prompt.js`（v2.2）：「核心观点 + 逻辑与事实 + 结论 / 启发」三段式高密度卡片（260–380 字，禁用目录式套话，纯 flomo 兼容格式），侧边栏摘要区同步支持加粗渲染
- **AI 总结开关与自定义文章提示词**：
  - 「AI 设置」中「AI 总结」卡片新增顶部开关（默认开启，关闭后隐藏侧边栏 Split Pill 并收起配置区，不影响「去问 AI」）
  - 新增「文章总结提示词」`默认` / `自定义` 分段切换，支持一键「填入默认模板」，保存为空自动回退内置默认（视频字幕仍保持内置时间戳模板）
- **富文本排版、粘贴清格式与 Flomo 提交优化**：
  - 摘要区渲染支持真实圆点/数字列表、`<strong>` 加粗及视频 `## 标题` 统一转加粗
  - 富文本编辑器粘贴统一清除外部网页格式按纯文本插入（与 `key-blocker.js` 捕获阶段协同，兼顾飞书防拦截与清除高亮/异色背景）；禁用 `Ctrl/Cmd+I` 斜体快捷键，斜体粘贴退化为纯文本
  - 修复 Chrome `contentEditable` 无序/有序列表嵌套时提交到 Flomo 粘在同一行的问题；多行摘要/感想提交时自动在冒号后换行，列表末尾自动补空行防止后续「原文/链接」被 Flomo 缩进
- **文档与单测**：新增 `tests/article-extract.test.js`、`tests/markdown-roundtrip.test.js`（6 套单测共 217 项全通过）与真实文章对照评测工具；全量刷新 `README.md`、`docs/FUNCTIONAL_DESIGN.md` 与 `docs/optimization-roadmap.md`
- 不新增任何扩展权限

### v1.3.0
- **UI 全面重构**：侧边栏加宽至 436px（完整覆盖 YouTube 右侧推荐栏），顶部合并来源条支持原地 `× / ↺` 切换；AI 总结 Split Pill 降噪为淡绿浅雾风格；设置页拆分为「基础设置 / AI 设置」双 Tab，标签升级为回车 Chip，反馈支持 GitHub Issue/PR 与邮件轻量日志勾选项
- **新增「去问 AI」**：默认关闭，按总结 Base URL 自动推导官网，支持 DeepSeek / ChatGPT / Gemini / 通义千问 4 家同源标签页复用 + 草稿保护 + 自动填值，自定义站点自动剪贴板降级
- **事件隔离修复**：`key-blocker.js` 升级至 `window` 捕获阶段并配合侧边栏冒泡封口，彻底修复视频网站编辑时左右键误触快进/快退，以及无复制权限飞书文档拦截插件内复制粘贴的问题
- **体验优化**：Pin 固定模式下提交不再自动关侧边栏；SPA 切换视频后自动同步最新标题链接；AI 接口错误（含风控 400）转译为可读中文提示
- 不新增任何扩展权限

### v1.2.1
- 修复：YouTube 部分视频画面已有字幕，但点「AI总结」偶发获取不到字幕（`api/timedtext` 因缺少动态 `pot` 参数返回 200 空包）的问题
  - 新增仅作用于 YouTube 域名的轻量主世界旁路监听（`scripts/yt-caption-hook.js`），只读复用原生播放器自己合法拉取的字幕响应
  - 升级 YouTube 字幕 4 层自动回退与 `json3` / `XML (srv3 & srv1)` / `WebVTT` 多格式解析，并修复未开 CC 轻触发时合成点击误关侧边栏的问题
- 不新增任何扩展权限

### v1.2.0
- 新增视频字幕 AI 总结：B站（登录态公开链路，支持多分 P）与 YouTube 字幕自动总结，来源胶囊支持视频/文章切换
- 视频要点带 `[mm:ss]` 时间戳，当前页为同一视频时直接拨播放器进度；长字幕超过 3 万字自动按 8000 字分片归并（最多 8 片、并发 2）
- 关闭侧边栏不中断总结任务，重开恢复进度与结果；开始 0.8 秒后再次点击按钮可主动取消
- 兼容 YouTube 等 Trusted Types 站点（`trustedHtml()` 统一封装）与任意长度粘贴字幕兜底

### v1.1.0
- 设置改为覆盖式面板；新增可配置「默认标签」与「候选标签」（不再内置硬编码默认值）
- 侧边栏新增标签 chips、flomo API 密文切换与获取入口、标题/链接一键回填与邮件反馈诊断日志

### v1.0.0
- 上架 Chrome Web Store 首个正式版，定名「flomo 随记」（flomo Memo），支持 `_locales` 中英文名称；全仓库密钥安全自查与白名单打包脚本

### v0.1.x
- v0.1.4：禁用 Flomo 不支持的下划线与高亮入口，fallback 统一至加粗
- v0.1.3：彻底移除辅助阅读冗余代码；AI 总结升级为通用 OpenAI 兼容格式；隐藏图片上传入口；修复 `htmlToMarkdown` 段落分隔
- v0.1.2：新增 AI 总结与富文本编辑；修复侧边栏提交后自动关闭与 Markdown 渲染
