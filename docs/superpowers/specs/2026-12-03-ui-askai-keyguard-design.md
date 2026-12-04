# flomo 随记 下一版本（事件隔离 + UI 重构 + 去问 AI）设计 Spec

- **日期**：2026-12-03
- **状态**：待确认后进入开发
- **关联文档**：
  - 原始需求与 bug：[优化点-261202.md](../../优化点-261202.md)
  - UI 视觉与文案定稿：[ui-redesign-final.html](../../prototypes/ui-redesign-final.html)
  - 上一轮参考设计：[2026-11-29-settings-tags-refill-design.md](./2026-11-29-settings-tags-refill-design.md)、[2026-11-29-video-transcript-design.md](./2026-11-29-video-transcript-design.md)

---

## 0. 背景、架构共识与明确不做

### 0.1 架构共识（2026-12-02 `/grill-me` 拍板）
- **产品定位保持「轻量、不挤网页的随手摘录抽屉」**：继续留在 **Shadow DOM** 架构，**不迁移 Chrome 原生 Side Panel 或独立 iframe**（避免挤压窄屏页面排版、跨 Tab 状态归属复杂化以及高额重构成本）。
- 宿主页面的按键/剪贴板事件冲突统一通过升级 `scripts/key-blocker.js` 在 `window` 捕获阶段隔离。
- **权限红线**：本轮**不新增任何 `manifest.json` 权限**（复用现有 `activeTab`、`scripting`、`tabs`、`storage` 与 `<all_urls>`），保证老用户静默无感升级。

### 0.2 本轮明确不做
- 不做 Chrome Side Panel / iframe 架构迁移；
- 不做「去问 AI」自定义提示词模板输入框（v1 保持设置页克制，后续有强需求再开）；
- 不做「去问 AI」自动点击发送（只填值 + 光标落末尾，交由用户补充问题再发）；
- 不做右键菜单（仍保留给下一独立版本，避免引入 `contextMenus` 权限）；
- 不恢复图片 Base64 上传入口（Flomo webhook 仍不支持）。

---

## 1. 范围与实施顺序

本轮全部合并至下一版本（`manifest.json` 升级至 `1.3.0`，`CONTENT_SCRIPT_VERSION` 同步 bump）一次发布，开发按依赖分三步推进：

1. **Step 1（P0）· 事件隔离升级**：修 `scripts/key-blocker.js`（+ `#flomo-sidebar-host` 冒泡封口），一次根治 **Bug #3（视频左右键误触）** 与 **Bug #5（飞书无复制权限文档内禁止在插件里复制）**。
2. **Step 2（P2-A）· UI 重构与交互升级**：严格按定稿原型 `ui-redesign-final.html` 重构侧边栏与设置页（记录面板 A + 设置页双 Tab B + 全量精简文案 + **设置页标签「回车添加 Chip」** + 反馈诊断卡片去噪）。
3. **Step 3（P2-B）· 「去问 AI」功能**：新增纯函数/适配器模块 `scripts/ask-ai.js` + `background.js` 跨标签页调度，落地 4 家预设站自动填值与全站剪贴板无缝降级。

---

## 2. P0：事件隔离升级（`scripts/key-blocker.js`）

### 2.1 根因复盘
- **Bug #3（视频网页左右键误触）**：`key-blocker.js` 将 `ArrowLeft`/`ArrowRight` 等方向键放进了 `FUNCTION_KEYS` 放行白名单，且仅挂在 `document` 而非最外层 `window`，方向键直接穿透至 B 站 / YouTube 播放器快捷键监听。
- **Bug #5（飞书文档禁止复制）**：`key-blocker.js` 未监听 `copy`/`cut`，且放行了所有带 `ctrlKey`/`metaKey` 的组合键，导致侧边栏内 `Cmd/Ctrl+C` 和 `copy` 事件穿透至飞书文档的防复制监听并被 `preventDefault()` + 弹「禁止复制」。

### 2.2 核心原理与约束
- `window` 捕获阶段早于所有页面脚本（`document_start` 注入）；在此调用 `event.stopImmediatePropagation()`（**不调用 `preventDefault()`**）会阻止事件继续传递到宿主脚本，但**浏览器原生默认行为（光标移动、系统复制/剪切/全选/撤销、IME 选词）全部照常执行**。
- **关键陷阱**：捕获阶段 `stopImmediatePropagation()` 也会阻止事件抵达我们 Shadow DOM 内部 `content.js` 自己注册的监听器。因此，凡 `content.js` 内部需要监听的事件必须**在捕获阶段放行、在 `#flomo-sidebar-host` 冒泡阶段封口**（防止冒泡回宿主页）。

### 2.3 精确事件处理矩阵（仅当 `composedPath()[0]` 位于 `#flomo-sidebar-host` Shadow DOM 内时生效）

| 事件类型 | 目标范围 | `window` 捕获阶段动作 | `#flomo-sidebar-host` 冒泡阶段动作 | 原因说明 |
| :--- | :--- | :--- | :--- | :--- |
| `copy` / `cut` | 侧边栏内**任意元素** | **拦截**（`stopImmediatePropagation`） | — | `content.js` 无 copy/cut 监听；拦截后浏览器原生复制/剪切照常生效，飞书完全感知不到 |
| `paste` | 普通 `INPUT`/`TEXTAREA` | **拦截** | — | 同现有逻辑，防止页面阻止粘贴 |
| `paste` | `.rich-editor` / `contentEditable` | 放行（或确认无图片上传时改为监听 `input` 后也可直接拦截） | **封口**（`stopPropagation`） | `content.js` 仅需 `handlePaste` 触发 `autoResizeEditor`（实际上 `input` 事件同样会触发高度调整；若移除 `handlePaste` 对 `paste` 的依赖，也可对 `.rich-editor` 一并捕获拦截，彻底免疫宿主页在捕获阶段拦 `paste`！） |
| `keydown` / `keyup`：普通字符键（含空格、`k/j/l/f/m/0-9` 等） | 侧边栏内可编辑元素 | **拦截** | — | 屏蔽视频/阅读站单键快捷键 |
| `keydown` / `keyup`：方向与导航键（`ArrowLeft/Right/Up/Down`, `Home`, `End`, `PageUp`, `PageDown`） | 侧边栏内可编辑元素 | **拦截** | — | **修复 Bug #3**；`content.js` 不监听方向键，原生光标移动不受影响 |
| `keydown` / `keyup`：`Cmd/Ctrl + C / X / A / Z / Y`（及 `Shift+Z`） | 侧边栏内可编辑元素（`C` 扩至侧边栏内任意元素） | **拦截** | — | **修复 Bug #5**；阻止飞书在 `keydown` 阶段拦截 `Cmd/Ctrl+C` |
| `keydown` / `keyup`：`Enter`, `Escape`, `Backspace`, `Delete`, `Tab`, `Cmd/Ctrl + B / I` | 侧边栏内元素 | **放行**（交给 `content.js` 处理） | **封口**（`stopPropagation`） | 保障富文本 `Ctrl+B/I`、Enter 清格式、标签框回车/退格、设置页 Esc 关闭全部正常，且不外泄给宿主页面 |
| `keydown` / `keyup`：单独修饰键 / `F1-F12` / 浏览器级快捷键（`Cmd/Ctrl+W/T/R/L` 等） | 侧边栏内元素 | **放行** | 不拦截 | 保留浏览器原生快捷键体验 |

> **实现要点（`paste` 额外加固）**：检查 `scripts/content.js:4426` 可知，当前 `ENABLE_IMAGE_UPLOAD === false` 时，`handlePaste` 只做了 `setTimeout(() => autoResizeEditor(this), 0)`，且 `editor` 已有 `input` 监听会调 `autoResizeEditor`。因此可将富文本编辑器的 `paste` 也纳入 `key-blocker.js` 的 `window` 捕获拦截（避免某些严格站点在 `document` 捕获阶段禁粘贴），未来恢复图片上传时再按需放开。
> **中文输入法兼容**：`key-blocker.js` 绝不调用 `preventDefault()`；真机需在 B 站/YouTube 实测中文拼音输入过程中按左右键移动候选/拼音光标时，输入法正常且视频不快进快退。

---

## 3. P2-A：UI 重构、文案精简与设置页标签 Chip

所有视觉样式、间距、配色（主色 `#30CF79`，侧边栏宽 `400px`）与精简文案**严格以 [ui-redesign-final.html](../../prototypes/ui-redesign-final.html) 为唯一事实来源**。

### 3.1 记录面板（方案 A · 轻墨画布）
1. **顶栏**：左 `● flomo 随记`，右 4 枚统一无底色轻图标按钮（设置 / 打开 flomo / Pin 固定 / 关闭）。
2. **合并来源条（替代原「📝标题 + 🔗链接」两大边框块）**：
   - 默认收起态：浅灰圆角条（`#F7F8F7`），左侧链接图标 + 中间单行截断标题 & 域名小字 + 右侧单按钮（有内容时为 `×` 清空；清空后原地变为 `↺` 一键回填当前页）。
   - **清空态文案**：仅显示单行浅灰 **`无来源`**，隐藏 URL 行（不展示啰嗦说明）。
   - 点击来源条空白/文字区域展开编辑态：仅显示 `标题`、`链接` 两个轻量白底输入框，**无底部啰嗦说明行与额外回填文字按钮**。
   - **保留原逻辑**：标题自动包《》或按原 `window.flomoPageMeta` 逻辑填充；手动编辑/清空/回填同步更新 `title` / `link` 字段；提交时为空仍省略字段名。
3. **原文摘要区 + AI 操作组**：
   - 标题行左 `原文摘要`，右并列两枚胶囊：
     - **Split Pill（主动作）**：左侧 `✦ AI总结`（总结中变为 `● 总结中 3/8…`，800ms 防双击误取消逻辑完整保留）；右侧**仅在视频页出现**带分割线的轻切段 `视频 ▾` / `文章 ▾`，点击在视频字幕与页面文字间切换。
     - **Hover 提示（走现有自绘 `.flomo-tooltip`）**：
       - 当前视频模式：`当前总结视频，点击切换为文章`
       - 当前文章模式：`当前总结文章，点击切换为视频`
     - **「去问 AI」按钮（次动作）**：轻描边浅绿胶囊 `去问AI ↗`，**仅在设置开启「启用去问 AI 按钮」时显示**（默认隐藏）。
   - 编辑框：浅灰底无硬边框，聚焦显轻绿边与柔光；移除已禁用的 `U`/`H` 灰按钮，仅保留 `B`、`•`、`1.` 三个内嵌微按钮在编辑框底栏右侧；底栏左侧在生成后显示极简来源注 `字幕总结` / `页面总结`。
   - 占位符：`输入或粘贴摘要…`。
4. **个人感想区**：同风格无硬边框编辑框 + 内嵌 `B`、`•`、`1.` 微按钮；占位符 `写点想法…`。
5. **底部标签行 + 主提交按钮**：
   - 标签区沉底至提交按钮正上方（`#chip ×` + `#` + 行内输入框，占位符默认显示候选标签或 `添加标签`）。
   - 保留原 `tagChips` 为提交唯一事实、候选标签预填与回车添加、中文 IME `isComposing` 守卫。
   - 主按钮：`提交到 flomo`。

### 3.2 设置页（方案 B · 柔和模块 + 双 Tab）
- **形态**：覆盖整个侧边栏的 Sheet（沿用现有 `inert` 焦点隔离、Esc 关闭、关闭不弹未保存确认拦截）。
- **顶部双 Tab**：`基础设置` | `AI 设置`（每次打开默认落回 `基础设置` 并滚回顶部；若有未填 flomo API 的新手态，一眼只见基础页）。
- **Tab 1 · 基础设置**：
  1. **flomo API 卡片**：标题 `flomo API`，右上角状态徽标（空态显示橙色 `必填`，已填显示绿色 `已连接`）；密码输入框（占位 `粘贴 Webhook 地址`）+ 右侧 `显示/隐藏` 眼按钮（每次重开 Sheet 恢复密码掩码）；下方仅留 `获取 API ↗`（删除 `仅存于本地。`）。
  2. **标签偏好卡片**（⚠️ **新增交互：回车添加 Chip**）：
     - 标题 `标签偏好`（无多余 `可选` 徽标）；
     - 字段 1：`默认标签（每次必带）` → Chip 输入框，空态占位 `如 00-input，输入后回车添加`，已有 chip 时占位 `回车继续添加`；
     - 字段 2：`候选标签（预填）` → Chip 输入框，空态占位 `如 书摘文摘/网页摘录，回车添加`，已有 chip 时占位 `回车继续添加`；
     - **交互与存储兼容契约（重点）**：
       - **打开回填**：读取 `chrome.storage.local` 的 `TAG_DEFAULT` / `TAG_CANDIDATE` 字符串，统一经 `FlomoNoteFormat.parseTagInput()` 拆成 tag 列表渲染为 chips（完美兼容 v1.1.0/v1.2.0 存量字符串，零迁移成本）。
       - **回车添加**：按 `Enter`（遵守中文输入法 `isComposing` 守卫）走 `parseTagInput()` 校验并去重追加（同时兼容用户一次粘贴逗号/空格分隔的多个标签后按回车批量转 chip）；校验失败弹 error toast 并保留输入让用户修正。
       - **删除**：点击 chip 上的 `×`，或输入框为空时按 `Backspace` 删除最后一个 chip。
       - **防忘按回车（保存兜底）**：点击底部「保存」时，若任一标签输入框内仍有未按回车的残留文本，**自动先按 `parseTagInput()` 校验并合并进 chip 列表**；非法则阻断保存并提示错误，合法则一并保存。
       - **写回存储**：将 chip 列表去掉前导 `#` 后用单个空格拼接存入 `TAG_DEFAULT` / `TAG_CANDIDATE`（如 `'00-input 阅读'`）；列表为空则按现有「空值 = 删除配置」规则 `remove` 该 key。
       - **候选标签多值行为**：记录页底部 `#tagInput` 预填时直接填入 `tagConfig.cand`（空格分隔的候选标签），用户按一次回车即可批量转为 chips（与 `parseTagInput` 完全一致）。
  3. **反馈与支持卡片**：
     - 标题 `反馈与支持`（不放 `含本次日志` 徽标）；
     - 操作行：`提交反馈` 按钮 + `yhxdev@gmail.com` 可点击复制链接；
     - **点击「提交反馈」行为**：无 `lastDiagnostics` 时直接唤起邮件客户端；有 `lastDiagnostics` 时展开清爽圆角白底卡片（标题 `附带本次 AI 日志？` + 说明 `日志将下载到本地，写邮件时拖入附件即可。` + 按钮 `下载并写邮件` / `仅写邮件` / `取消`；**不展示只读灰色日志摘要框**，实际摘要仍写入 mailto 正文与下载的 `.txt` 文件）；
     - 打赏区：小标题 `请作者喝杯咖啡` + 微信/支付宝双码卡片（码下仅留 `微信` / `支付宝`）。
- **Tab 2 · AI 设置**：
  1. **AI 总结卡片**：标题 `AI 总结` + 轻徽标 `OpenAI 兼容`；字段 `Base URL`、`模型名称`、`API Key`（带 `显示/隐藏` 眼按钮）。
  2. **去问 AI 卡片**：
     - 顶部行：`启用「去问 AI」按钮` + 右侧 Switch 开关（默认关闭，删除副标题说明）；
     - 开启后展开配置区：字段 **`模型官网地址`** + 4 枚一键预设芯片：`DeepSeek`、`ChatGPT`、`Gemini`、`通义千问`（点击即填入对应官网地址，也可自由手填任意 `http(s)` 网址）。
- **底部栏**：`取消` | `保存`（两字简洁版）。

---

## 4. P2-B：「去问 AI」功能设计

### 4.1 架构划分（可测纯函数 + 后台调度）
- **新增 `scripts/ask-ai.js`（UMD 模块，与 `note-format.js` / `transcript.js` 同范式）**：
  - 暴露 `window.FlomoAskAi`（浏览器）与 `module.exports`（Node 单测）；
  - 放入 `background.js` 的 `executeScript` 注入列表（位于 `content.js` 之前）。
  - 负责所有纯逻辑：
    1. `buildAskAiPrompt(url)` → 固定返回 `阅读这篇文章 ${url}，回答我的几个问题：`
    2. `deriveAskAiUrlFromBaseUrl(baseUrl)` → 根据用户已配的「AI 总结 Base URL」自动推导默认官网地址：
       - 包含 `deepseek.com` → `https://chat.deepseek.com/`
       - 包含 `openai.com` → `https://chatgpt.com/`
       - 包含 `generativelanguage.googleapis.com` 或 `gemini` → `https://gemini.google.com/`
       - 包含 `dashscope.aliyuncs.com` 或 `qwen` → `https://tongyi.aliyun.com/`
       - 包含 `moonshot.cn` → `https://www.kimi.com/`
       - 包含 `anthropic.com` → `https://claude.ai/`
       - 硅基流动（`siliconflow.cn`）或其它未知中转站 → 返回 `''`（UI 保持为空并提示选预设或手填）
    3. `matchAskAiPreset(url)` → 判断目标 URL 属于 4 家内置适配器中的哪一家（`deepseek` / `chatgpt` / `gemini` / `qwen`），未命中返回 `null`（自定义站走纯剪贴板兜底）。
    4. `isSameAiOrigin(tabUrl, targetUrl)` → 复用标签页时的同站匹配规则（处理如 `tongyi.aliyun.com` / `chat.qwen.ai`、`chat.openai.com` / `chatgpt.com` 等常见域名映射）。
    5. `validateAskAiUrl(raw)` → 仅允许 `https://` 与 `http://`（拦截 `javascript:` / `chrome:` / `file:` 等危险协议）。

### 4.2 首批 4 家内置适配器规格
| 预设名 | 默认官网 URL | 匹配域名 | 新建会话策略 | 输入框定位策略（优先级顺序） |
| :--- | :--- | :--- | :--- | :--- |
| **DeepSeek** | `https://chat.deepseek.com/` | `chat.deepseek.com` | 若当前已在根路径且无消息直接复用，否则点击「开启新对话」或导航至 `https://chat.deepseek.com/` | `textarea#chat-input`, `textarea[placeholder*="DeepSeek"]`, `textarea` |
| **ChatGPT** | `https://chatgpt.com/` | `chatgpt.com`, `chat.openai.com` | 优先支持 `?q=` 直填或导航至 `https://chatgpt.com/`（复用标签页若在旧对话则跳 `/`） | `#prompt-textarea`, `div[contenteditable="true"][id*="prompt"]`, `textarea` |
| **Gemini** | `https://gemini.google.com/` | `gemini.google.com` | 导航至 `https://gemini.google.com/app` | `div.ql-editor[contenteditable="true"]`, `rich-textarea [contenteditable="true"]`, `[role="textbox"][contenteditable="true"]` |
| **通义千问 / Qwen** | `https://tongyi.aliyun.com/` | `tongyi.aliyun.com`, `qianwen.aliyun.com`, `chat.qwen.ai` | 同域名根路径（`tongyi.aliyun.com/qianwen/` 或 `chat.qwen.ai/`） | `textarea[placeholder*="问"]`, `textarea`, `div[contenteditable="true"][role="textbox"]` |

> **受控输入框赋值规范**：
> - 对 `<textarea>`：使用 `Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set` 赋值 + 派发 `new Event('input', { bubbles: true })`，绕过 React/Vue 拦截，再聚焦并将光标移至末尾。
> - 对 `contenteditable`（如 ChatGPT ProseMirror / Gemini Quill）：先 `focus()`，清空后通过 `document.execCommand('insertText', false, prompt)`（fallback `textContent` + `InputEvent`）写入，再把 Selection 折叠到末尾。

### 4.3 跨标签页复用、防覆盖草稿与降级状态机（`background.js` `action: 'askAiInTab'`）
1. **入参安全校验**：仅允许 `http(s)://` 的 `targetUrl` 与非空 `prompt`。
2. **剪贴板预兜底（可选或在降级时）**：在 `content.js` 发起请求前，拿当前页面 URL（优先用侧边栏 `#link` 输入框的值；若用户清空了 `#link` 则回退 `window.location.href`）拼出 `prompt`。
3. **查找可复用标签页**：
   - 在**当前窗口**（`currentWindow: true`）查询所有标签页，筛选 `isSameAiOrigin(tab.url, targetUrl)` 的标签页；优先选当前窗口中最近活跃的一个。
4. **草稿安全检测（命中已打开标签页时）**：
   - 若命中预设站点且标签页已加载完毕，通过 `chrome.scripting.executeScript` 检测该页主输入框内是否有非空未发送文字（`value.trim().length > 0` 或 `innerText.trim().length > 0`）。
   - **有未发送草稿** → 绝不覆盖！直接走「**新建标签页**」（`chrome.tabs.create({ url: newChatUrl, active: true })`）。
   - **无草稿** → 激活该标签页（`chrome.tabs.update(tab.id, { active: true })`）；若已在空白新会话页则直接填充，否则导航/切至新会话 URL 等待加载完成再填充。
5. **自动填充 + 超时降级**：
   - 目标标签页 `status === 'complete'` 后（最长等待 **8 秒**），注入轻量填值脚本，轮询输入框出现（最长 **4 秒**，每 200ms 一次）。
   - **填充成功**：输入框聚焦、光标落在提示词末尾，返回 `{ ok: true, mode: 'filled', reusedTab }`。
   - **任一环节失败（自定义站点 / 未登录跳转到登录页 / 官网改版找不到输入框 / 超时）**：
     - 不报错阻塞！确保目标标签页已被打开并激活；
     - 回传 `{ ok: true, mode: 'clipboard-fallback' }`（或直接在目标/来源端写入剪贴板），侧边栏（或目标页极简内联 toast）提示：**「已复制提示词，直接 Cmd+V / Ctrl+V 粘贴提问」**。
   - 注：因为跳转到目标页后原标签页切到后台，**剪贴板写入应在跳转前由用户点击手势的 `content.js` 同步尝试写入（或在失败时由目标页/原页写入）**——更稳妥的做法是：对于**自定义站点**直接在点击时先写剪贴板再跳转并提示；对于**预设站点**若自动填充失败，在目标已激活标签页内直接用内联 toast 提示「未能自动填入，已复制提示词，请粘贴」并写入剪贴板（必要时在点击前先拿到剪贴板降级或用 `execCommand('copy')` 兜底，注意避免无故污染用户剪贴板：仅在需要降级时写，或在聚焦目标页时写）。

### 4.4 开启「去问 AI」时的自动推导体验
- 用户在设置页将「启用去问 AI 按钮」从关切到开时：
  - 若「模型官网地址」输入框当前为空，自动调用 `deriveAskAiUrlFromBaseUrl(当前 Base URL 输入框的值)` 填入；
  - 若推导成功，自动高亮对应预设芯片；若推导为空（如硅基流动），输入框保持空白并聚焦，提示选择下方预设或输入网址。
- 保存校验：开启「去问 AI」但「模型官网地址」为空或非 `http(s)` 时，阻止保存并提示「请填写有效的模型官网地址」；关闭开关时无需校验该地址。

---

## 5. 数据存储与向后兼容矩阵

| Storage Key | 类型 | 新增/已有 | 默认值 | 空值语义 |
| :--- | :--- | :--- | :--- | :--- |
| `FLOMO_WEBHOOK_URL` | string | 已有 | 无 | 空值 = 删除 key |
| `TAG_DEFAULT` | string（空格分隔） | 已有（不变） | 无 | 空值 = 删除 key |
| `TAG_CANDIDATE` | string（空格分隔） | 已有（不变） | 无 | 空值 = 删除 key |
| `AI_API_BASE_URL` | string | 已有 | 无 | 空值 = 删除 key |
| `AI_MODEL` | string | 已有 | 无 | 空值 = 删除 key |
| `AI_API_KEY` | string | 已有 | 无 | 空值 = 删除 key |
| `ASK_AI_ENABLED` | boolean | **新增** | `false`（缺省即关闭） | `false` 时删除或存 `false` |
| `ASK_AI_URL` | string | **新增** | `''` | 空值 = 删除 key |

> 存量用户从 v1.1.0 / v1.2.0 升级后：原有 6 个配置 100% 保留；`ASK_AI_ENABLED` 缺省为关闭，不会突然冒出多余按钮。

---

## 6. 自动化单测清单（Node 直接执行）

1. **回归已有测试（必须保持 100% 通过）**：
   - `node tests/note-format.test.js`（48/48）
   - `node tests/transcript.test.js`（67/67）
2. **新增 `tests/ask-ai.test.js`**：
   - `buildAskAiPrompt` 格式化（含普通 URL、带参数 URL、空值）；
   - `deriveAskAiUrlFromBaseUrl`（DeepSeek / OpenAI / Gemini / DashScope / Moonshot / Anthropic / 硅基流动 / 自定义中转站 / 大小写与尾斜杠）；
   - `matchAskAiPreset` 与 `isSameAiOrigin`（4 家预设 + `chat.openai.com` 兼容 + `chat.qwen.ai` 兼容 + 自定义域名）；
   - `validateAskAiUrl`（放行 `http/https`，拒绝 `javascript:`、`file:`、`chrome:`、空串）。
3. **新增 `tests/key-blocker.test.js`**（抽纯判定函数 `decideKeyAction` / `shouldBlockClipboard` 或加载模块做 DOM stub 测试）：
   - 侧边栏内方向键 `ArrowLeft`/`ArrowRight`/`ArrowUp`/`ArrowDown` → 命中捕获拦截；
   - 侧边栏内 `copy`/`cut`（含非输入框选中文本）与 `Cmd/Ctrl+C/X` → 命中捕获拦截；
   - 侧边栏内 `Cmd/Ctrl+B/I`、`Enter`、`Escape`、`Backspace` → 捕获阶段放行（确保不打断 `content.js` 内部逻辑）；
   - 宿主页面内（Shadow DOM 之外）所有按键与复制事件 → 完全不拦截（零副作用）。

---

## 7. 真机验收清单（Chrome 实测）

1. **Bug #3（视频左右键）**：
   - 在 B 站 & YouTube 播放视频，打开侧边栏在摘要框、感想框、来源编辑框里按 `←`/`→`/`↑`/`↓` 移动光标 → 光标正常移动，视频**不快进/快退**；
   - 中文输入法打字并按左右键调整拼音位置 → 输入法正常，视频不误触；
   - 关掉/点击页面播放器聚焦后按 `←`/`→` → 视频快捷键完全正常。
2. **Bug #5（飞书禁止复制）**：
   - 打开一篇「无复制权限」的飞书文档，在插件侧边栏内选中文字按 `Cmd/Ctrl+C` 和右键复制 → 成功复制到剪贴板，**不弹出飞书「禁止复制」提示**；
   - 在飞书文档正文区域按 `Cmd/Ctrl+C` → 飞书原有权限管控不受影响。
3. **UI 重构 + 设置页标签 Chip**：
   - 对照 `ui-redesign-final.html` 核对所有文案精简项（图 1–7 + 最终两处微调）；
   - 来源条：展开编辑、点击 `×` 变「无来源 + `↺`」、点击 `↺` 一键回填；
   - Split Pill：文章页只显示 `✦ AI总结`；B 站视频页显示 `✦ AI总结 | 视频▾`，hover 提示随模式动态切换为「当前总结视频，点击切换为文章」/「当前总结文章，点击切换为视频」；总结中 `● 总结中 3/8…` 不换行；
   - 设置页双 Tab：默认落「基础设置」，新手空 API 态右上角显示「必填」；默认标签/候选标签支持输入回车变 chip、`×`/退格删除、**未按回车直接点保存自动合并保存**、刷新后与记录页底部同步；
   - 提交反馈：无日志直接唤起邮件；有日志展开极简白底卡片（无只读灰框），下载日志与写邮件正常。
4. **「去问 AI」**：
   - 默认关闭（记录页不显示「去问 AI」按钮）；
   - 开启时自动从 DeepSeek/千问 Base URL 推导官网地址；
   - 已打开 DeepSeek/ChatGPT/Gemini/通义千问旧会话页且输入框为空 → 切回该标签页并开启新会话、自动填入提示词且光标在末尾、复用登录态；
   - 已打开页面输入框有未发送文字 → 安全新开标签页，不覆盖旧草稿；
   - 自定义 AI 网址（如 Kimi/豆包/自建站）→ 自动复制提示词并提示粘贴。
5. **打包校验**：执行 `bash build.sh`，确认密钥扫描通过、白名单完整无垃圾文件。
