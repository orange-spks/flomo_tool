# flomo 随记 v1.1.0 设计：弹窗式设置 · 标签透明化 · 标题/链接回填

> 状态：**已确认**（2026-11-29，D1/D2/D3 已决）　｜　日期：2026-11-29　｜　对应需求：`docs/优化点-261129.md`（第 1 / 2 / 2.1 / 3 / 5 / 5.1 条 + 新增 1.2）
> 实施计划：`docs/superpowers/plans/2026-11-29-v1.1.0-plan.md`

---

## 0. 背景与约束

| 事实 | 影响 |
|---|---|
| v1.0.0 已通过审核并上架（本文档写作时 6 名用户） | 存量用户的**标签行为与配置必须零变化**；本版为 `v1.1.0` |
| 全程在侧边栏 Shadow DOM 内实现，**不新增 options 页** | 不引入跨页面通信、不新增权限、不触发额外审核风险 |
| 侧边栏固定 400px | 参考图 2 的设置卡片实测仅约 347px 宽，400px 足够承载 |
| 现有 `SHADOW_STYLE` 已约 670 行、`content.js` 约 2526 行 | 本轮改动集中在此，新增样式须分组注释，避免继续无序膨胀 |

### 本轮明确不做

- 独立完整设置页（options.html）——等设置项复杂度上升再做
- 标签联想下拉（图 3）—— 依赖本地历史，放 v1.1.1
- 视频字幕 AI 总结（需求第 4 条）—— 独立版本 v1.2.0
- 右键菜单（需求第 6 条）—— 需 `contextMenus` 权限，独立版本 v1.3.0
- UI 国际化（`_locales` 现有仅 appName/appDescription，UI 中文硬编码为既有状态）

---

## 1. 功能范围

| 编号 | 功能 | 优先级 |
|---|---|---|
| F1 | 设置面板改为弹窗式（侧边栏内全高覆盖层），分组重排 + 统一保存 | P0 |
| F2 | flomo API 地址：快捷获取链接 + 密文显示 + 眼睛切换 | P0 |
| F3 | 标签配置：两字段（每次都会加 / 只有网页摘录才加）+ 实时示例 | P0 |
| F4 | 侧边栏标签 chips：按规则回显、可删除、可回车追加、格式校验 | P0 |
| F5 | 标题 / 链接被清空后，可一键回填页面快照值 | P0 |
| F6 | 提交反馈（`mailto:` 唤起邮件客户端） | P0 |
| F6.1 | 反馈可附带「诊断日志」：自动生成本地 txt（含 AI 输入/原始返回），用户手动附加到邮件 | P0 |
| F7 | 打赏区迁入设置面板「支持与反馈」分组 | P0 |
| F8 | `chrome.storage.onChanged` 监听，保证配置变更后 UI 即时同步 | P0（F1 的依赖） |

---

## 2. F1 设置面板

### 2.1 形态选择

**采用：侧边栏内全高覆盖层（sheet）**

```
#flomo-sidebar-host (shadow)
└── .flomo-sidebar (400px 固定宽, position: fixed)
    ├── .flomo-link-btn / .pin-btn / .close-btn      ← 现有顶部按钮
    ├── .sidebar-container
    │   ├── .input-sections   ← 笔记编辑区（标题/链接/标签/摘要/感想）
    │   └── .button-section   ← 提交按钮
    └── .settings-sheet       ← 新增：绝对定位覆盖整个 .flomo-sidebar
        ├── .settings-sheet-header   (sticky)  `设置` + ×
        ├── .settings-sheet-body     (scroll)  四个分组
        └── .settings-sheet-footer   (sticky)  [取消] [保存设置]
```

**为什么不是页面居中 modal**：居中 modal 需要另做半透明遮罩、焦点陷阱，并与现有 `window.flomoClickOutsideHandler`（document 级点击外部关闭侧边栏）纠缠，还要处理宿主 `pointer-events: none !important` 的覆盖。sheet 方案复用侧边栏自身定位，零新增风险，且 400px 已比参考卡片更宽。

**为什么不是保留内联折叠面板**："不占用写笔记页面"指不要把编辑器挤扁；覆盖层在视觉上替换编辑器区域，退出即恢复，编辑器布局完全不动。

### 2.2 分组与内容

| # | 分组 | 字段 | 说明 |
|---|---|---|---|
| 1 | **flomo 连接** | `flomo API 地址`（password + 👁） | 下方一行小字：`地址只保存在这台浏览器中。前往 flomo 获取 API ↗` |
| 2 | **标签** | `默认标签`、`摘录网页时再加` | 两个输入框 + 两行实时示例（见 §4.5） |
| 3 | **AI 模型** | `API Base URL`、`模型名称`、`API Key`（password + 👁） | 保留"部分填写也允许保存"的现状 |
| 4 | **支持与反馈** | 打赏二维码 ×2、`💬 提交反馈` 按钮 | 打赏沿用现有 `images/donate-*.jpg` 与 `onerror` 自动隐藏 |

「在 flomo 获取 API」链接指向 `https://v.flomoapp.com/mine?source=incoming_webhook`（已实测 HTTP 200）。

### 2.3 保存语义

现面板有两个独立保存按钮（`#saveWebhookBtn`、`#saveAiConfigBtn`），统一改为**一次保存全部字段**：

- **保存**：写入全部字段 → 空值的字段执行 `chrome.storage.local.remove`（沿用"MEMORY 教训 2：空值=删除配置"）→ **关闭 sheet** → toast `设置已保存`
  > 已决策（D2）：保存后自动关闭面板。面板关闭后才能立刻看到 chips 与编辑区的实际效果，形成「改配置 → 看结果」的闭环；同时避免"改完忘了点保存"。
- **取消 / ×**：丢弃输入，重新从 storage 载入 → 关闭 sheet
- **脏检查**：任一字段与 storage 现值不同 → 关闭时 sheet 底部出现内联确认条 `有未保存的更改　[放弃] [继续编辑]`，**不用** `window.confirm`（Shadow DOM 内原生 confirm 会阻塞并丢失焦点，体验差）
- **校验失败**：停留在 sheet 内，聚焦到出错字段，toast 具体原因（校验失败不关闭面板）

### 2.4 眼睛按钮

- 两个敏感字段（webhook、API Key）默认 `type="password"`
- 点击切换 `password` / `text`
- **注意**：切换 `input.type` 会清空光标位置，且部分浏览器会把值视为空 → 切换后需重新赋 `value` 并把光标移到末尾，否则用户以为内容丢了
- 文案上不承诺"加密"：值在 `chrome.storage.local` 内仍是明文，眼睛按钮只防肩窥（`PRIVACY.md` 已声明明文存储）

### 2.5 入口

保留现有底部 `⚙️ 设置` 按钮作为唯一入口。**不改**顶部按钮行（`flomo 跳转 / 固定 / 关闭` 三个按钮的 `right` 偏移已相互咬合，插第四个按钮会牵动三个 CSS 规则，收益不匹配）。

---

## 3. F8 配置同步

新增 `chrome.storage.onChanged` 监听（**当前代码中不存在**）。触发后：

- 若 sheet 未打开 → 仅刷新 label/chips 依赖的配置缓存
- 若 sheet 打开且本地无脏数据 → 用新值刷新输入框
- 若 sheet 打开且本地有脏数据 → 不覆盖用户正在编辑的内容

---

## 4. F3 + F4 标签系统

> ⚠️ **2026-11-29 二次调整**：标签模型已从「默认标签 + 摘录网页时再加（条件自动添加）」
> 改为「**默认标签 + 候选标签**」。候选标签不再自动提交，而是预填到标签输入框，
> 用户按一次回车才变成 chip。因此「标题/链接是否为空」的条件逻辑已整体移除。

### 4.1 存储模型

| Key | 含义 | 初始值 |
|---|---|---|
| `TAG_DEFAULT` | 默认标签：每次记笔记都会带上 | **不写入**（空 = 不带标签） |
| `TAG_CANDIDATE` | 候选标签：预填到输入框，用户回车才加 | **不写入** |

> **不再写入任何默认标签**（2026-11-29 决定）。原因：v1.0.0 的标签是硬编码在 `content.js` 里的，
> 从未进过 `chrome.storage`，所以存量用户升级上来时这些 key 本来就是空的；与其替他们决定标签，
> 不如留空让用户自己配——标签现在直接展示在记笔记面板上，可发现性足够。
> 同时 `00-input` 这类流水线约定是作者个人习惯，不该强加给所有用户。
>
> 唯一会写入数据的情形：开发期用过 `TAG_ALWAYS` / `TAG_EXCERPT` 的机器，
> `background.js` 的 `migrateLegacyTagConfig()` 会一次性迁移到新 key 并删除旧 key。
> 历史上的 `TAGS_SEEDED` 标记已废弃，迁移时顺带清除。

**初始化（seed）**：`chrome.runtime.onInstalled` 中，仅当 `TAGS_SEEDED` **不存在**时，写入两个标签的初始值并置 `TAGS_SEEDED = true`。

> **为什么需要 `TAGS_SEEDED` 标记**：如果只用"对应 key 不存在就 seed"作为条件，会出现一个隐蔽 bug——用户把「每次都会加」清空（key 被 remove），之后扩展升级再次触发 `onInstalled(reason='update')`，seed 条件重新成立，默认标签被悄悄写回去，用户的显式选择被覆盖。
> 用一个只写一次的标记把"是否已初始化"和"当前值是什么"彻底分开，才能同时保证：① 存量用户升级后行为零变化；② 用户清空后永久生效。

> **关键语义**：seed 只在首次安装/升级那一刻发生一次。此后 storage 中的值即唯一事实——用户把字段清空，表示"不要这个标签"，**不得**在代码里用 `|| '00-input'` 之类的兜底悄悄回填（同时与"MEMORY 教训 2：空值=删除配置"保持一致）。

### 4.2 提交流程

**chips 即唯一事实。** 提交时直接使用 chips 里的标签，不再二次推导规则标签：

```
tags = chips.map(t => t)          // chips 内已带 #、已去重
```

这样用户删掉某个规则标签 chip 就能真的不发它（对应"每次记录时仍可增删"）。

规则标签只在两个时机进入 chips：

```
① 打开侧边栏 / chips 初始化：
   deriveRuleTags({ tagAlways, tagExcerpt, isExcerpt })
     = parseTagInput(tagExcerpt).tags（仅 isExcerpt 时）+ parseTagInput(tagAlways).tags

② 标题/链接在「都空 ↔ 至少一个有内容」之间切换：
   只对 ② 中"仅摘录时加"那部分做增删 diff，用户手动追加的标签不受影响
```

- `parseTagInput` 负责把一个输入框的内容（可能含空格/逗号分隔的多个标签）拆成数组（见 §4.3）
- `isExcerpt` 判定保持现状：标题或链接任一非空
- **输出顺序必须与 v1.0.0 逐字节一致**：现版本是 `#书摘文摘/网页摘录 #00-input`（条件标签在前）。因此 `deriveRuleTags` 的输出顺序固定为 **摘录标签 → 默认标签**，不要反过来
- 某字段为空字符串或归一化后为空数组 → 该部分不产生标签

### 4.3 归一化与校验

```
parseTagInput(raw):
  0. 先吸收紧邻 / 的空白（"书摘 / 网页摘录" → "书摘/网页摘录"），
     否则会被空白切分拆成 '书摘'、'/'、'网页摘录'、'/'，孤立的 '/' 归一化后为空，
     整行报"请输入标签内容"——对用户毫无指向性
  1. 按 空格 / 半角逗号 / 全角逗号 / 顿号 切分
  2. 逐个走 normalizeTag；任一项非法 → 整行失败并返回首个非法片段

normalizeTag(raw):
  1. trim
  2. 去掉开头的全部 '#'（展示时统一补回单个 '#'）
  3. 按 / 分段，逐段 trim，丢弃空段
  4. 若段内仍含 '#'、或整串含空白 → 判定非法
  5. 长度 > 30 字（不含 #）→ 非法
```

一行输入框可填多个标签：按**空格或逗号**分割后逐个归一化（与面板提示文案一致）。

层级标签的 `/` 两侧允许有空格（`书摘 / 网页摘录`）：解析时会先吸收紧邻 `/` 的空白，使它被识别为**一个**标签而不是两个。因此 `a/b c` 仍是两个标签（`#a/b` 与 `#c`），`/` 只吸收紧邻的空白，不会跨过其他词。

校验失败提示（针对性，不用笼统的"格式错误"）：

| 情况 | 文案 |
|---|---|
| 含空格 | `标签不能包含空格` |
| 含 `#` | `标签里不要再写 #，会自动加` |
| 含零宽/不可见字符 | `标签里包含不可见字符` |
| 归一化后为空 | `请输入标签内容` |
| 超长 | `标签最长 {MAX_TAG_LENGTH} 个字符（不含 #）` ← 数字从模块常量插值，不要在文案里写死 |
| 重复 | `这个标签已经有了` |

> **超长的口径**：`MAX_TAG_LENGTH` 计的是去掉 `#` 之后的 body 长度，按 UTF-16 码元计。所以 16 个 emoji 会被判超长（32 码元），文案写"个字符"而非"个字"以避免误导。

> **非法配置的降级行为**：`deriveRuleTags` 遇到非法配置是**整行静默丢弃**（一个坏 token 会让同一行的合法标签也消失，包括 `#00-input`）。因此读取配置时必须主动校验并告警一次，不能只依赖"保存时校验"——storage 被手改、或 seed 值异常都不会经过保存流程。

> 保守原则：只拦确定非法的输入。真正的权威校验在 flomo 服务端，扩展侧拿不到（见 §11），宁可放过不可误杀。

### 4.4 侧边栏 chips 区

布局位置：**`链接` 与 `原文摘要` 之间**。

```
标签                                  可增删
[#00-input ×] [#书摘文摘/网页摘录 ×] [#todo ×]
┌──────────────────────────────────┐
│ 输入标签后按回车                    │
└──────────────────────────────────┘
```

交互规则：

| 行为 | 结果 |
|---|---|
| 打开侧边栏 | chips 初始化为 `TAG_ALWAYS` + （标题/链接有内容时）`TAG_EXCERPT` |
| 标题/链接在「都空 ↔ 至少一个有内容」之间切换 | 自动增删 `TAG_EXCERPT`（不覆盖用户手动追加的标签） |
| 删除 chip | 仅本次不发送，**不回写**配置 |
| 输入后回车 | 归一化 → 校验 → 追加到 chips 末尾 |
| 输入框为空时按回车 | 无动作 |

**输入法守卫（必做）**：`compositionstart` 时置 `isComposing = true`，`compositionend` 置 false；`keydown` 处理回车时若 `isComposing` 或 `event.isComposing` 为真则忽略。中文输入法下按回车是选词，不加守卫会凭空多出标签。

### 4.5 面板内的文案（F3）

**设计原则：只呈现结果，不解释规则。** 用户需要记住的只有"平时打什么 / 摘录网页时多打什么"；"URL 或标题是否为空"由系统判断，不该要求用户记忆。

```
标签
┌──────────────────────────────────────────┐
│ 默认标签        [ 00-input             ] │
│ 摘录网页时再加   [ 书摘文摘/网页摘录     ] │
│                                            │
│ 摘录网页   #书摘文摘/网页摘录 #00-input    │
│ 随手记     #00-input                       │
└──────────────────────────────────────────┘
```

要素与规则：

| 要素 | 规则 |
|---|---|
| `默认标签` | placeholder `例如 00-input`；留空 = 不加 |
| `摘录网页时再加` | placeholder `例如 书摘文摘/网页摘录`；留空 = 不加 |
| 示例行（2 行） | **实时计算**，随两个输入框的值变化；某侧无标签时显示 `（无）` |
| 示例行首列 | 固定为 `摘录网页` / `随手记`，不加 emoji（避免与正文里的 📝/✍️ 混淆） |

**为什么保留示例行而删掉说明文字**：示例行是"可验证的结果"，说明文字是"需要理解的概念"。前者降低心智负担，后者增加。示例行同时承担了需求第 2 条要求的"规则透明化"——用户不必读文档，看这两行就知道自己配置的后果。

**同步删除**：原面板里的技术提示「配置保存在浏览器本地，扩展不会自动读取项目目录下的 .env 文件」对商店用户是噪音（他们没有 `.env`），移到 `README.md` 的开发者章节，面板内不保留。

---

## 5. F5 标题/链接回填

### 5.1 交互

复用现有"一个按钮位、两态切换"的模式：

| 字段状态 | 按钮 | tooltip |
|---|---|---|
| 有内容 | `×` 清空 | `清空标题` / `清空链接` |
| 空 | `↺` 回填 | `回填网页标题` / `回填网页链接` |

两个按钮叠在同一坐标（`right: 6px; top: 50%`），用 CSS 按 `textarea:placeholder-shown` 纯样式切换显隐——现有 `.clear-input-btn` 已经是这套 `opacity: 0` + 选择器激活的写法，回填按钮反向复用即可，**不引入 JS 状态机**。

### 5.2 值来源

`createSidebar()` 时把 `{ title: document.title, url: location.href, capturedAt }` 存为模块级快照 `pageMeta`，回填使用快照。

**不能用点击时实时读取**：YouTube / B站 等 SPA 页面在侧边栏打开期间标题会随视频切换变化，实时读取会回填出用户清空前从未见过的值。

### 5.3 边界

- 页面无标题 → 回填值退化为 URL，并提示 `该页面没有标题，已回填链接`
- 回填后格式与初始化一致：标题包 `《》`
- 快照不随页面导航更新（用户可关闭重开侧边栏获取新快照）

---

## 6. F6 提交反馈

- 按钮位于设置面板「支持与反馈」分组
- 行为：`chrome.runtime.sendMessage({ action: 'openMailto', url })` → background 用 `chrome.tabs.create({ url })` 打开。**不在 content script 里直接改 `location.href`**：页面 CSP / 第三方对协议处理的拦截会静默失败，后台代发与现有 `proxyFetch` 思路一致
- 收件人：`yhxdev@gmail.com`（已确认为 gmail.com）
- 预填主题：`[flomo 随记 反馈] v1.1.0`
- 预填正文模板（保持精简，`mailto` 总长约 2000 字符上限）：

  ```
  问题描述：

  复现步骤：
  1.
  2.

  ---
  扩展版本：1.1.0
  浏览器：<navigator.userAgent>
  页面：（可选）
  ```

- **兜底**：`mailto` 在无邮件客户端时会静默无反应 → 按钮旁提供 `复制邮箱地址` 小链接，复制成功 toast 提示
- 不采集、不上传任何数据；正文由用户自行编辑发送

### 6.1 反馈诊断日志（解决"AI 总结不对"无法排查的问题）

**动机**：AI 总结出现偏差时，排查链路极长——是正文提取抓错了？字幕解析错了？Prompt 不适用？还是模型自己胡编？没有当时的输入和原始返回，只能靠用户口述，几乎无法定位。

**硬约束**：`mailto:` 协议（RFC 6068）**不支持附件**。因此不能"自动挂附件"，只能自动**生成本地文件**，由用户手动附加。

#### 6.1.1 流程

```
点「提交反馈」
   ↓
有本轮诊断包？ —— 无 ——→ 提示「本次还没有 AI 总结记录」，仍可发送空白模板
   ↓ 有
显示内联确认区（不用 window.confirm）：
  「将附带本次 AI 总结的诊断日志（含字幕/正文全文与模型原始返回）。
    文件会下载到你的下载目录，请把它拖进邮件附件。」
  [下载并写邮件]  [仅写邮件]
   ↓
生成 txt → 触发下载 → 打开 mailto（正文含「诊断摘要」+ 附件提示）
```

#### 6.1.2 日志内容（`DiagnosticBundle`）

文件形式：`flomo-diagnostics-YYYYMMDD-HHmmss.txt`（纯文本分段，用户附加前能自己打开看一眼，透明）

| 段 | 内容 |
|---|---|
| `[概要]` | 采集时间、扩展版本、UA、页面 URL 与标题、内容源（video/article）、适配器 id |
| `[视频元信息]` | 字幕语言、轨道类型（manual/asr）、字幕字符数、分片数、是否截断 |
| `[AI 调用]` | 模型名、Base URL **host**（不含路径与 key）、Prompt 版本标识、输入字符数 |
| `[AI 输入]` | 实际发给模型的完整文本（字幕全文 / 正文全文） |
| `[AI 原始返回]` | 模型返回的未经加工内容 —— **排查"总结不对"最关键的一段** |
| `[最终摘要]` | 写入摘要框的内容（用户可能已编辑） |
| `[错误]` | 若有失败：阶段 + 原因码（如 `not-logged-in` / `parse` / `network`） |

#### 6.1.3 脱敏红线（必须实现，逐条验收）

| 绝不写入 | 原因 |
|---|---|
| `FLOMO_WEBHOOK_URL` 全值 | 等同写入密钥 |
| `AI_API_KEY` | 同上 |
| Base URL 的路径与查询串 | 只需 host 就能复现，全量没必要 |
| 带 `auth_key` 的字幕 URL（B站） | 是带签名的临时凭证，等同泄露 |
| 用户手写的「个人感想」 | 与排查 AI 总结无关，属最小化采集 |
| 完整 Cookie / `document.cookie` | 与问题无关 |

页面 URL 保留（复现必需），但 query 中的 `token` / `key` / `sig` / `auth` / `pwd` 等键值替换为 `***`。

#### 6.1.4 存储与生命周期

- **只存在内存**（content script 的模块级变量），**不写 `chrome.storage`**
- 只保留**最近一次**：新一次总结覆盖上一次
- 页面刷新 / 侧边栏销毁即丢失（这是隐私上的有意取舍：网页内容不该被持久化在浏览器里）
- 单包上限 2 MB；超限则截断 `[AI 输入]` 并在文件头标注 `已截断`

#### 6.1.5 邮件正文里的「诊断摘要」

mailto 正文长度有限（约 2000 字符），只放能**快速判断问题类型**的短信息：

```
问题描述：

复现步骤：
1.
2.

---
扩展版本：1.1.0
浏览器：<UA>
页面：<URL>
本次 AI 总结：视频 · B站 · 字幕 18,432 字 · 单次调用 · 模型 deepseek-chat
完整日志见附件：flomo-diagnostics-20261129-153012.txt
```

#### 6.1.6 实现要点

- 下载用 `Blob` + `URL.createObjectURL` + `<a download>`，**不申请 `downloads` 权限**（该权限会向用户显示「管理你的下载」警告，为一个辅助功能付这个代价不划算）
- 必须在用户点击的同一个手势内触发下载，否则会被浏览器拦截
- 若下载失败（极少数环境），降级为：`复制诊断摘要到剪贴板` + 提示"日志生成失败，请描述现象"
- **不新增任何权限**

#### 6.1.7 隐私政策同步

`PRIVACY.md` 补一条：

> 当你提交反馈并选择附带诊断日志时，当前页面内容/视频字幕以及模型的原始返回会被写入**你本机的**日志文件，由你自行决定是否发送。开发者不会自动收到任何数据，也不会上传或存储这些内容。

---

## 7. F7 打赏

- 从原设置面板位置平移到 `支持与反馈` 分组，位于反馈按钮**下方**
- 沿用现有 `chrome.runtime.getURL('images/donate-*.jpg')` + `onerror` 隐藏逻辑，`manifest.json` 的 `web_accessible_resources` **不变**（图片仍由 Shadow DOM 引用）
- 保留原有文案与 1×2 边框布局样式

---

## 8. 数据与迁移矩阵

| 场景 | storage 状态 | 结果 |
|---|---|---|
| 存量用户升级 | 无 `TAGS_SEEDED` | seed 为 `00-input` / `书摘文摘/网页摘录`，置 `TAGS_SEEDED` → 与旧版行为逐字一致 |
| 新装用户 | 同上 | seed 同值（保持一致性，不为新老用户维护两套默认） |
| 用户清空「每次都会加」并保存 | `TAG_ALWAYS` 被 remove，`TAGS_SEEDED` 仍在 | 笔记不带该标签；后续升级**不会**被 seed 回填 |
| 用户清空「只有网页摘录才加」 | `TAG_EXCERPT` 被 remove，`TAGS_SEEDED` 仍在 | 摘录笔记不带条件标签 |
| 用户手动改回默认值 | 值等于初始值 | 正常生效，无需特殊处理 |
| 已存在旧 Key（`FLOMO_WEBHOOK_URL` / `AI_*`） | 不变 | 读取逻辑不变，无需迁移 |

---

## 9. 关键函数（供单测）

现有提交拼接逻辑埋在 `submitBtn` 的 click 闭包内，不可测。本轮抽出为纯函数，与 DOM 无关：

```js
// 标签归一化 / 校验
normalizeTag(raw) -> { ok: true, tag: '书摘文摘/网页摘录' } | { ok: false, reason: 'space'|'hash'|'empty'|'too-long' }
parseTagInput(raw) -> { ok: true, tags: [...] } | { ok: false, reason }
deriveRuleTags({ tagAlways, tagExcerpt, isExcerpt }) -> string[]   // 顺序：摘录标签在前、默认标签在后

// 笔记正文拼装
buildNoteContent({ tags, title, link, summary, thoughts }) -> string
```

- 输出与现版本**逐字节兼容**（字段顺序：标签 → 💭感想 → ✍️摘要 → 📝原文 → 🔗链接；空字段连字段名一起省略）

### 9.1 放置位置（已决策 D1）

新建 **`scripts/note-format.js`**，UMD 风格双出口：

```js
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();  // Node 测试
  else root.FlomoNoteFormat = factory();                                        // 浏览器
})(typeof self !== 'undefined' ? self : this, function () { /* ... */ });
```

- `background.js` 注入顺序改为 `['scripts/note-format.js', 'scripts/content.js']`（`executeScript` 的 `files` 数组保序执行）
- `content.js` 通过 `window.FlomoNoteFormat.buildNoteContent(...)` 调用
- **版本号联动**：`CONTENT_SCRIPT_VERSION` 需在两文件任一变更时同步 bump，否则已注入页面仍跑旧逻辑（见 MEMORY 教训 9）
- 新增 `test_note_format.js`（与现有 `test_html_to_markdown.js` 同风格），跑 `node test_note_format.js` 即可验证

**为什么值得多引入一个文件**：标签拼接是本轮风险最集中的地方（迁移、去重、空值语义、条件标签），而它现在是不可测的黑盒。可单测带来的收益远大于多维护一个注入项的成本。

---

## 10. 验收清单

**设置面板**
- [ ] ⚙️ 打开面板，笔记编辑器布局不位移；关闭后编辑内容原样保留
- [ ] 四个分组的字段均可读写；空值保存 = 删除配置
- [ ] 修改任一字段后直接 ×，出现"有未保存的更改"确认条
- [ ] 保存后 toast 提示，面板关闭，重开值正确
- [ ] 眼睛按钮切换后值不丢、光标在末尾
- [ ] 「在 flomo 获取 API」可打开 flomo 对应页面

**标签**
- [ ] 老配置（无新 Key）升级后提交结果与 v1.0.0 完全一致
- [ ] 清空「每次都会加」后提交笔记不含该标签
- [ ] 清空后再模拟一次扩展更新（`onInstalled(reason='update')`）→ 默认标签**不被**重新写回
- [ ] 标题与链接都清空 → chips 中条件标签自动移除；重新填入 → 自动加回
- [ ] 中文输入法输入"网页阅读"按回车选词 → **不产生标签**
- [ ] 输入 `foo bar` 回车 → 提示"标签不能包含空格"，输入内容保留
- [ ] 输入 `#todo` 与 `todo` → 去重，只留一个
- [ ] 删除 chip 后提交，该标签不出现在 flomo

**回填**
- [ ] 清空标题 → 出现 ↺，hover 提示"回填网页标题"，点击恢复 `《原标题》`
- [ ] 清空链接 → 同上，恢复原 URL
- [ ] 在有内容的字段上按钮为 ×，行为与旧版一致
- [ ] SPA 页面（YouTube 切视频）回填出的是侧边栏打开那一刻的标题

**反馈**
- [ ] 有邮件客户端：唤起新邮件窗口，主题/正文已预填
- [ ] 无邮件客户端：无报错，"复制邮箱地址"可用
- [ ] 做过 AI 总结后点反馈 → 出现诊断确认区，摘要显示来源/字数/分片/模型
- [ ] 「下载并写邮件」→ 本地生成 `flomo-diagnostics-*.txt`，邮件正文含附件文件名
- [ ] 诊断 txt 内含 [AI 输入] 与 [AI 原始返回] 两段，内容与本次总结一致
- [ ] **诊断 txt 全文搜不到** webhook 地址、API Key、`auth_key`
- [ ] 页面 URL 带 `token`/`signature` 等参数时，日志中显示为 `***`
- [ ] 刷新页面后再点反馈 → 提示无记录（诊断包不持久化）
- [ ] 「仅写邮件」/「取消」→ 不下载、确认区关闭

**回归**
- [ ] 提交成功后 2s 自动关闭、清空输入（现有行为）
- [ ] Pin、点击外部关闭、键盘守卫（YouTube 空格）均不回归
- [ ] AI 总结、htmlToMarkdown 格式转换无变化

---

## 11. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| seed 逻辑写成 `\|\| 默认值` 兜底 | 用户永远关不掉默认标签 | 只在 `onInstalled` 且 `TAGS_SEEDED` 缺失时 seed 一次；代码内不做回落（有专门验收项） |
| 用"key 不存在"代替 `TAGS_SEEDED` 判断 | 用户清空后，下次升级被 seed 回填 | 引入一次性标记 `TAGS_SEEDED`，把"是否初始化过"与"当前值"分开（有专门验收项） |
| 输入法回车误触发 | 中文标签凭空多出 | `compositionstart/end` + `event.isComposing` 双守卫 |
| 统一保存改造漏字段 | 用户配置丢失 | 保存前对四个分组做一次全量 diff 校验；验收覆盖"空值=删除" |
| 未保存提示用 `window.confirm` | 焦点丢失、动画卡死 | 用 sheet 内联确认条 |
| sheet 覆盖层未盖住顶部按钮 | 视觉破窗 | sheet 的 `z-index` 高于 `.close-btn` 的 10000 |
| 标签格式校验误杀 | 用户合法标签被拦 | 只拦确定非法项；权威校验在服务端，扩展侧无接口 |
| `content.js` 继续膨胀 | 维护成本 | 新增样式分区注释；纯函数尽量独立（见 D1） |

---

## 12. 已决事项（2026-11-29 确认）

| ID | 决策 | 结论 |
|---|---|---|
| D1 | 纯函数放哪里 | **新建 `scripts/note-format.js`**，UMD 双出口，注入顺序在 `content.js` 之前（详见 §9.1） |
| D2 | 保存后是否关闭面板 | **保存后自动关闭面板 + toast** |
| D3 | 版本号 | **`1.1.0`**，`manifest.json` 同步 |

---

## 13. 现有代码改动锚点（v1.0.0 基线）

> 行号为 v1.0.0 基线（`content.js` 2526 行 / `background.js` 148 行），实施时以函数名为准。

| # | 文件 | 位置 | 类型 | 内容 |
|---|---|---|---|---|
| 1 | `content.js` | `SHADOW_STYLE`（L18–693） | 新增 | `.settings-sheet` / `-header` / `-body` / `-footer`、`.tag-chips` / `.tag-chip` / `.tag-input`、`.fill-input-btn`、`.settings-example` 样式；沿用现有 `!important` 写法；**分区注释**标明归属功能 |
| 2 | `content.js` | `SHADOW_STYLE` | **删除** | `.settings-toggle` / `.settings-arrow` / `.settings-panel` / `.settings-hint` 全部样式（被 sheet 取代） |
| 3 | `content.js` | `createSidebar()`（L694） | 新增 | ① 标签 chips 区 HTML（**链接与原文摘要之间**）② `.fill-input-btn` ×2（叠在现有 `.clear-input-btn` 同坐标）③ `.settings-sheet` 骨架 |
| 4 | `content.js` | `createSidebar()` | **删除** | `#settingsToggle` + `#settingsPanel` 的 HTML 与 `⚙️ 设置` 折叠入口改造为 sheet 打开按钮 |
| 5 | `content.js` | `createSidebar()` | 新增 | 记录 `pageMeta = { title, url, capturedAt }` 快照（供 F5 回填） |
| 6 | `content.js` | `initializeSidebar()`（L1059） | 重构 | 拆出 `loadConfig()`；移除 `#saveWebhookBtn` / `#saveAiConfigBtn` 的独立保存绑定；改为 `setupSettingsSheet()` / `setupTagChips()` / `setupRefillButtons()` |
| 7 | `content.js` | `initializeSidebar()` AI 失败分支（L1214–1227） | 修改 | "AI 未配置 → 自动打开设置并聚焦 API Key" 改为**打开 sheet 并滚动到「AI 模型」分组** |
| 8 | `content.js` | `submitBtn` 回调（L1236–1256） | 重构 | 内联标签拼装替换为 `FlomoNoteFormat.buildNoteContent()`；提交成功后 `resetTagChips()` |
| 9 | `content.js` | `toggleSidebar()`（L1400） | 修改 | 打开时 `refreshTagChips()`（重算条件标签）；关闭时强制关闭 sheet 并清空脏状态 |
| 10 | `content.js` | 模块顶部 | 新增 | `chrome.storage.onChanged` 监听（当前**不存在**），驱动 sheet/chips 同步 |
| 11 | `content.js` | 模块顶部 | 新增 | 常量 `TAG_ALWAYS_KEY` / `TAG_EXCERPT_KEY` / `TAGS_SEEDED_KEY` |
| 12 | `content.js` | — | 新增文件引用 | 通过 `window.FlomoNoteFormat` 调用纯函数 |
| 13 | `background.js` | `onInstalled`（L7–9） | 新增 | `TAG_ALWAYS` / `TAG_EXCERPT` seed + `TAGS_SEEDED` 一次性标记 |
| 14 | `background.js` | `onMessage`（L122–147） | 新增 | `action: 'openMailto'` 分支 → `chrome.tabs.create({ url })` |
| 15 | `background.js` | `executeScript`（L90–93） | 修改 | 注入数组改为 `['scripts/note-format.js', 'scripts/content.js']` |
| 16 | `background.js` | `CONTENT_SCRIPT_VERSION`（L4） | 修改 | bump 版本，且**两文件任一变更都需 bump** |
| 17 | `scripts/note-format.js` | 新文件 | 新增 | §9 的纯函数，UMD 双出口 |
| 18 | `test_note_format.js` | 新文件 | 新增 | 纯函数单测，风格对齐 `test_html_to_markdown.js` |
| 19 | `manifest.json` | `version` | 修改 | `1.0.0` → `1.1.0` |
| 20 | `README.md` | — | 新增 | 接收从面板移出的 `.env` 技术提示（开发者章节） |

### 13.1 sheet 与既有交互的约定

| 既有机制 | sheet 打开时 | 说明 |
|---|---|---|
| Pin（`window.flomoSidebarPinned`） | **不改变** | Pin 只管侧边栏本身，与 sheet 无关 |
| 点击外部关闭（`flomoClickOutsideHandler`） | **不触发** | sheet 是宿主的 shadow 子节点，`event.target.closest('#flomo-sidebar-host')` 命中，天然不会被判为"外部"；无需改现有逻辑 |
| 滚轮隔离（`setupScrollIsolation`） | **需覆盖 sheet body** | 新增的 `.settings-sheet-body` 必须加入现有 `preventWheelPropagation` 的绑定列表，否则滚设置面板时页面跟着滚 |
| `toggleSidebar()` 关闭 | **先关 sheet** | 关闭侧边栏时 sheet 不得残留，脏状态清空（不弹确认） |
| `key-blocker.js` | **无需修改** | 其判定基于"目标在 shadow 内 + 是输入元素"，sheet 内的 `input` 自动命中 |
| 浮动工具栏 | **互不影响** | 工具栏挂在 body，sheet 打开时编辑区被覆盖，不会同时出现 |

### 13.2 实施顺序依赖

```
note-format.js（纯函数 + 单测）
      ↓
settings-sheet（面板骨架 + 统一保存 + 眼睛 + 快捷链接 + 打赏）
      ↓
tags（配置字段 + chips + storage 同步）  ← 依赖面板骨架
      ↓
refill（纯 CSS + pageMeta 快照，可与 tags 并行）
      ↓
feedback（mailto 链路，最小改动）
```

---

## 14. 分支与发布

```
main (v1.0.0 已上线)
 └─ release/1.1.0                      集成分支，只做合并与联调
     ├─ feature/settings-sheet         F1 弹窗式设置 + F2 眼睛/快捷链接 + F7 打赏
     ├─ feature/tags                   F3 标签配置 + F4 chips + F8 storage 同步
     ├─ feature/refill                 F5 回填
     └─ feature/feedback               F6 提交反馈
```

- 四个特性分支互不依赖，可并行、可单独回滚
- `feature/tags` 依赖 `release/1.1.0` 上的面板骨架，需在 `feature/settings-sheet` 合入后再开
- 发布流程：`build.sh` → 校验 manifest 版本 → 打包 → 商店提交更新

---

## 15. 后续版本（不在本轮）

| 版本 | 内容 | 前置依赖 |
|---|---|---|
| v1.1.1 | 标签联想下拉（本地历史 + 前缀匹配，复刻需求图 3 交互） | 本轮 chips 落地后积累 `TAG_HISTORY` |
| v1.2.0 | 视频字幕 AI 总结（YouTube 优先，B站 次之） | 站点适配器；未登录态仅提示 |
| v1.3.0 | 右键菜单唤起 | `contextMenus` 权限 |
| 待定 | 完整设置页（options.html） | 设置项复杂度上升后 |