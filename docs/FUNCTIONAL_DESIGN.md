# Flomo Clipper - 功能设计文档

> 本文档用于梳理项目功能目标与特性设计，作为后续技术重构的参考依据，确保不遗漏重要功能。

---

## 一、项目概述

**Flomo Clipper** 是一个 Chrome 浏览器扩展，核心目标是帮助用户快速将网页内容（包括标题、链接、摘要、感想、图片）一键同步到 Flomo 笔记服务。

### 1.1 核心定位
- **产品类型**: Chrome Extension (Manifest V3)
- **目标用户**: 经常使用 Flomo 记录网页内容的用户
- **核心价值**: 降低从网页到笔记的 friction，支持富文本编辑和 AI 辅助

### 1.2 版本信息
- 当前版本: `1.2.1`
- Manifest 版本: V3

---

## 二、功能目标

### 2.1 主要功能

| 优先级 | 功能 | 描述 | 状态 |
|--------|------|------|------|
| P0 | 侧边栏唤起 | 点击扩展图标，在页面右侧弹出侧边栏 | ✅ 已实现 |
| P0 | 自动填充 | 自动获取当前页面标题和链接 | ✅ 已实现 |
| P0 | 富文本编辑 | 支持加粗、列表等格式（下划线/高亮因 Flomo 不支持已禁用） | ✅ 已实现 |
| P0 | 图片上传 | 支持粘贴上传和点击上传，Base64 存储 | ✅ 已实现 |
| P0 | Flomo 同步 | 通过 Webhook 将内容提交到 Flomo | ✅ 已实现 |
| P1 | AI 总结 | 调用 DeepSeek API 自动生成网页摘要 | ✅ 已实现 |
| P2 | 辅助阅读 | 逐段分析文章，标注句子类型（已移除） | ❌ 已移除 |
| P2 | 多模型支持 | AI 总结支持 DeepSeek/硅基流动/Kimi/Qwen 等 OpenAI 兼容平台 | ✅ 已实现 |

### 2.2 功能边界

**支持场景**:
- 普通网页内容采集
- 富文本格式编辑
- 图片 Base64 嵌入

**不支持场景**:
- Chrome 内置页面（chrome://, edge://）
- Flomo 编辑页面（flomoapp.com/mine, /edit）
- 新标签页/空白页
- iframe 内部内容

---

## 三、特性设计详解

### 3.1 侧边栏系统

#### 3.1.1 架构设计
```
页面注入
  ↓
创建 Shadow DOM 宿主 (#flomo-sidebar-host)
  ↓
注入样式 (SHADOW_STYLE) + 侧边栏 DOM
  ↓
初始化功能模块
```

#### 3.1.2 技术特性
| 特性 | 实现方式 | 说明 |
|------|----------|------|
| 样式隔离 | Shadow DOM + `all: initial` | 防止页面样式污染 |
| 最高层级 | `z-index: 2147483647` | 确保在最上层显示 |
| 滚动隔离 | `wheel`/`touchmove` 事件拦截 | 侧边栏滚动不影响页面 |
| 点击外部关闭 | `document.addEventListener('click')` | 点击非侧边栏区域自动收起 |
| 平滑动画 | CSS transition | 高度调整、按钮交互有平滑过渡 |

#### 3.1.3 布局结构
```
.flomo-sidebar (固定 400px 宽度，100vh 高度)
├── .flomo-link-btn (打开 flomo 网站，位于最右侧按钮左侧)
├── .pin-btn (固定侧边栏按钮)
├── .close-btn (关闭按钮，X 图标)
└── .sidebar-container
    ├── .input-sections (可滚动区域)
    │   ├── 标题输入框
    │   ├── 链接显示框 (只读)
    │   ├── 标签 chips (按配置回显，可增删)
    │   ├── 原文摘要编辑器 (富文本 + AI总结按钮)
    │   ├── 个人感想编辑器 (富文本)
    │   └── 设置面板 (覆盖式 sheet，含 flomo 连接 / 标签 / AI 模型 / 支持与反馈四组)
    └── .button-section (固定底部)
        ├── 提交按钮
        └── 消息提示区
```

---

### 3.2 富文本编辑器

#### 3.2.1 支持的格式
| 格式 | 快捷键 | 工具栏 | HTML 标签 | Markdown 转换（Flomo 兼容） | Flomo 支持 |
|------|--------|--------|-----------|---------------------------|------------|
| 加粗 | Ctrl+B | B | `<b>`/`<strong>` | `**text**` | ✅ |
| 下划线 | - | U（已禁用） | `<u>` / `<span style="text-decoration: underline">` | - | ❌ Flomo 不支持 |
| 高亮 | - | H（已禁用） | `<mark>` / `<span style="background-color">` | - | ❌ Flomo 不支持 |
| 无序列表 | - | ≡ | `<ul>`/`<li>` | `- item` | ✅ |
| 有序列表 | - | 1. | `<ol>`/`<li>` | `1. item` | ✅ |
| 斜体 | Ctrl+I | - | `<i>`/`<em>` | `*text*` | ❌ Flomo 不支持 |

#### 3.2.2 工具栏设计
- **固定工具栏**: 位于每个编辑器底部，始终可见
- **浮动工具栏**: 选中文本时在选中区域上方/下方弹出
- **智能位置**: 根据选中区域位置自动调整显示位置（上方空间不足时显示在下方）

#### 3.2.3 格式延续控制
- Enter 键自动清除当前段落格式（防止格式延续到新段落）
- 使用 `setTimeout` 在浏览器处理完 Enter 后执行格式清除

---

### 3.3 图片上传系统

#### 3.3.1 上传方式
| 方式 | 触发方式 | 实现 |
|------|----------|------|
| 粘贴上传 | Ctrl+V 在编辑器内 | `paste` 事件监听 |
| 点击上传 | 工具栏 + 按钮 | 隐藏 `<input type="file">` 触发 |

#### 3.3.2 图片处理流程
```
用户粘贴/选择图片
  ↓
FileReader 读取为 Base64 Data URL
  ↓
插入到编辑器光标位置
  ↓
自动调整编辑器高度
```

#### 3.3.3 图片限制
- 格式: 通过 `accept="image/*"` 限制
- 大小: 无明确限制（依赖 Flomo Webhook 接受能力）
- 存储: Base64 内嵌，随 Markdown 一起提交

---

### 3.4 AI 总结功能

#### 3.4.1 实现架构
```
用户点击 "AI总结" 按钮
  ↓
提取页面正文 (extractArticleByDensity)
  ↓
调用 DeepSeek API (deepseek-chat 模型)
  ↓
解析返回内容
  ↓
填充到摘要编辑器
```

#### 3.4.2 正文提取算法
| 策略 | 优先级 | 说明 |
|------|--------|------|
| 语义化标签 | 1 | `article`, `main`, `[role="main"]` 等 |
| 类名匹配 | 2 | `.post-content`, `.article-content`, `.entry-content` 等 |
| 文本密度算法 | 3 | 遍历 `<p>`, `<div>`, `<section>`，计算文本长度 - 链接长度×2 |
| TreeWalker | 4 | 遍历所有文本节点，过滤噪声元素 |

#### 3.4.3 AI Prompt 设计
- **角色设定**: 专业网页内容总结助手
- **分类技能**: 通用/科技/商业/新闻/教程/产品介绍/首页 7 类文章类型
- **输出限制**: 总结不超过 200 字，关键词不超过 8 个
- **输出格式**: 关键词 + 总结

#### 3.4.4 视频字幕总结（v1.2.0）

视频页的主体是播放器，文本密度算法只能抓到标题、UP 主简介、评论区与推荐位，
直接按正文总结会得到「这个页面上写了什么」而不是「这个视频讲了什么」。
因此视频页改为以**字幕**为内容源，默认按字幕总结，用户可用来源胶囊切回页面文字。

| 环节 | 实现 |
|------|------|
| 站点识别 | `scripts/transcript.js` 适配器注册表按 `match(url)` 顺序匹配，首个命中生效；非视频页不出现任何额外控件 |
| B站 | 只靠 URL 与公开接口：`x/web-interface/view`（aid / 当前 P 的 cid / 时长）→ `nav`（wbi 密钥）→ wbi 签名请求 `x/player/wbi/v2` 拿 `subtitle_url` → 字幕 JSON。**不读页面全局变量**（content script 在隔离世界）；**URL 只能补 `https:` 前缀**，`auth_key` 一个字都不能改 |
| YouTube | v1.2.1 升级为 4 层自动回退（零新增权限）：① 仅在 YouTube 注入 `scripts/yt-caption-hook.js`（`world: 'MAIN'`、`document_start`）只读旁路捕获播放器自带 `pot` 签名的 `/api/timedtext` 响应；② 保留 `baseUrl` 直连快路径（字符串安全追加 `fmt=json3`，校验 `videoId` 防 SPA 错位，放行 `music.youtube.com`、兼容 `#shorts-player`）；③ 直连被 `pot` 拦成 200 空包且用户未开 CC 时，按需轻触发原生播放器加载字幕并在 `finally` 立即还原原 CC 状态；④ 若页面已展开转录面板，零侵入读取 DOM 兜底。解析器兼容 `json3` / `XML (srv3 & srv1)` / `WebVTT` |
| 多分 P | 使用当前播放分集的 `cid`，仅总结当前 P，链接带 `?p=` |
| 长字幕 | ≤ 3 万字单次调用；超出按 8000 字分片、最多 8 片、并发 2，map-reduce 归并；按钮显示 `总结中… (2/5)` |
| 时间戳 | Prompt 只允许逐行复制 `[mm:ss]`；链接由代码按视频 id + 秒数拼；超出视频总时长的视为模型幻觉丢弃。点击时判断「当前页是否同一视频」：同页直接设 `video.currentTime`（不刷新/不新开），同页但 seek 失败则在当前标签页导航，不同视频才新开标签页 |
| 取消 | **关闭侧边栏不中断**总结：侧边栏只是 `display:none`，DOM 与后台请求都还在，重开时按 `progressText` 恢复进度、补弹结束提示。用户想停止时**再点一次「AI总结」按钮**主动取消，此时 `AbortSignal` + 后台 `requestId → AbortController` 才真正中断；开始后 0.8 秒内的再次点击忽略，避免双击误取消 |
| 失败态 | 未登录/无字幕给明确提示；YouTube 提示网络环境；抓取失败但摘要框已有文字时，用粘贴内容兜底 |

失败原因统一收敛为 `not-logged-in | no-caption | unsupported | network | parse | aborted`，
任一适配器失效只影响视频总结，不影响普通网页的文章总结。

> **兼容性**：YouTube 强制 Trusted Types，直接给 `innerHTML` 赋字符串会抛
> `This document requires 'TrustedHTML' assignment`，侧边栏根本打不开。
> 侧边栏模板、摘要渲染等所有动态 HTML 统一走 `trustedHtml()`（透传策略），
> 既满足站点约束，也不改变「内容先转义再拼 DOM」的安全前提。

**不做**：语音转写（成本与合规不可控）、OCR 读取画面里烧录的字幕、字幕下载/导出、
为 YouTube 引入第三方中转（与隐私承诺冲突）。

#### 3.4.5 B站 字幕覆盖率实测（2026-11-29）

判断口径：登录态 `x/player/wbi/v2` 返回的 `subtitles` 中**有非空 `subtitle_url`** 才算
「本扩展能总结」。`view.subtitle.list` 只能作参考（匿名请求会返回空，登录态下与实际可用数只差 1）。

| 样本 | 数量 | 有字幕轨 | 其中含中文 `ai-zh` |
|------|------|----------|--------------------|
| 热门视频 + 全站排行榜 | 100 | **68%** | 66% |
| 刚发布的新投稿（播放量≈0） | 60 | **36.7%** | — |

- 样本来自公开接口，全部 `code=0`、无请求错误；均为登录态、wbi 签名请求
- **两组都有字幕的视频 100% 是 `ai-*` 前缀的 AI 字幕**，没有一条人工上传字幕
- 常见轨道数：1 条（41%）、8 条多语言（18%）；字幕语言以 `ai-zh` 为主，另有 `ai-ja`/`ai-en` 等 AI 翻译轨
- 按热门样本时长分层：`<5 分钟` 57.9%、`5–20 分钟` 79.5%、`20–60 分钟` 66.7%、`>60 分钟` 62.5%
- **偏差说明**：热门/排行榜是平台优先生成 AI 字幕的高曝光内容；新投稿样本多为刚发布、
  异步转写任务可能尚未跑完。全站真实覆盖率应介于两者之间，**没有官方公开统计**

结论：本扩展只吃「平台已经生成好的字幕轨」，所以覆盖率天然受限于 B站 的 AI 字幕覆盖率；
商业化平台靠 ASR 自行转写音频，因此不受这个限制（也正是「不做 ASR」的代价）。
`ai_type` 不等于「人工/自动」（`ai-zh` 常为 0、`ai-ja` 常为 1），选轨与 `trackKind`
一律按 `ai-` 语言码前缀判断。

---

### 3.5 Flomo 同步系统

#### 3.5.1 数据格式

```markdown
#书摘文摘/网页摘录 #00-input
💭感想：[用户输入的感想]
✍️摘要：[用户输入的摘要]
📝原文：[页面标题]
🔗链接：[页面URL]
```

> 当标题和链接都为空时，视为临时记录，不添加 `#书摘文摘/网页摘录` 标签，仅保留 `#00-input`。

标签行由两个可配置项推导（v1.1.0 起）：

- **默认标签**：每次提交都会加，默认 `00-input`
- **摘录网页时再加**：仅当标题或链接非空（摘录状态）时加，默认 `书摘文摘/网页摘录`
- 两者均在侧边栏设置面板的「标签」分组里配置；上述默认值由 background 的 `onInstalled` 一次性 seed 到 `chrome.storage.local`（`TAG_ALWAYS` / `TAG_EXCERPT`）
- 侧边栏的标签 chips 是提交时的唯一事实：用户当场删掉的标签，本次就不会发送（规则标签也不会自动复活，除非摘录状态发生翻转）

#### 3.5.2 Webhook 配置
- **存储位置**: `chrome.storage.local`
- **Key**: `FLOMO_WEBHOOK_URL`
- **安全性**: 密钥仅存于本地，不写入代码
- **验证**: 必须以 `https://flomoapp.com/iwh/` 开头

#### 3.5.3 错误处理
| 场景 | 处理方式 |
|------|----------|
| 未配置 Webhook | 打开设置面板并聚焦 Webhook 输入框，提示用户填写 |
| 网络错误 | Toast 提示 "保存失败：error message" |
| HTTP 错误 | Toast 提示 "保存失败：statusText" |
| 成功 | Toast 提示 "笔记已保存到 Flomo"，清空输入框 |

---

### 3.6 辅助阅读功能（已移除）

> ⚠️ 该功能已在 v0.1.3 中彻底移除，相关代码不再保留。本节仅作为历史设计参考。

#### 3.6.1 设计目标
对长文章进行逐段分析，标注句子类型（观点/事实/建议/疑问/其他），并给出段落总结。

#### 3.6.2 技术架构
```
抓取正文 → 分片（按 2000 字符或段落）→ 并发请求（最多 3 个）→
合并结果 → 注入样式 → 渲染结构化视图
```

#### 3.6.3 多模型支持
| 提供商 | 模型 | 配置 Key |
|--------|------|----------|
| 火山引擎 Ark | ep-20260201233119-8vf6f | `ARK_API_KEY` |
| DeepSeek | deepseek-chat | `DEEPSEEK_API_KEY` |
| 智谱 GLM | glm-4-flash | `ZHIPU_API_KEY` |

#### 3.6.4 并发控制
- 使用 `ConcurrencyLimiter` 类控制并发数（默认 3）
- 支持流式进度反馈（`helpReadProgress` 消息）
- 超时 30 秒，最大重试 2 次

---

### 3.7 后台脚本 (Background Script)

#### 3.7.1 职责
| 功能 | 说明 |
|------|------|
| 标签页状态跟踪 | 记录已注入 content script 的标签页 |
| 页面加载检测 | 监听 `onUpdated`，检查 `status === 'loading'` 重置状态 |
| 脚本注入 | 动态注入 `content.js`（样式由 Shadow DOM 内联提供，不再向页面注入 `sidebar.css`，避免裸选择器污染宿主页面） |
| 消息转发 | 接收 `toggleSidebar` 消息并转发给 content script |
| 网络请求中转 | `proxyFetch`：代发 AI 总结、Flomo Webhook 等跨域请求（content script 的 fetch 会被页面 CSP/Service Worker 拦截，Service Worker 不受页面环境约束） |
| 图标状态 | 在特殊页面显示警告徽章 |

#### 3.7.2 注入状态管理
```javascript
// 使用 injectedTabs 对象跟踪
let injectedTabs = {};

// 页面加载时重置
tabs.onUpdated → status === 'loading' → delete injectedTabs[tabId]

// 成功注入后标记
injectedTabs[tabId] = true;

// 标签页关闭清理
tabs.onRemoved → delete injectedTabs[tabId]
```

---

## 四、安全与隐私设计

### 4.1 API Key 管理
所有配置一律存于 `chrome.storage.local`，扩展**不读取**项目目录下的 `.env`
（Content Script 运行在浏览器沙箱中，没有文件系统访问权限；`.env` 只对 Node 测试脚本有效）。

| Key | 存储位置 | 说明 |
|-----|----------|------|
| `AI_API_BASE_URL` / `AI_MODEL` / `AI_API_KEY` | Chrome Storage | 通用 OpenAI 兼容配置，用户自填；旧版 `DEEPSEEK_API_KEY` 会自动迁移 |
| `FLOMO_WEBHOOK_URL` | Chrome Storage | flomo incoming webhook，等同写入密钥 |
| `TAG_DEFAULT` / `TAG_CANDIDATE` | Chrome Storage | 默认标签 / 候选标签；**不写入默认值**，由用户在设置面板自行配置 |

### 4.2 权限设计
```json
{
  "permissions": [
    "activeTab",      // 访问当前标签页
    "scripting",      // 执行脚本
    "tabs",           // 管理标签页
    "notifications",  // 显示通知
    "storage"         // 本地存储
  ],
  "host_permissions": [
    "https://*.flomoapp.com/*",
    "https://flomoapp.com/*",
    "https://api.deepseek.com/*",
    "https://ark.cn-beijing.volces.com/*",
    "https://open.bigmodel.cn/*"
  ]
}
```

### 4.3 数据流
```
页面内容 → 本地提取 → 本地编辑器 → Flomo Webhook
                    ↓
              DeepSeek API (仅用于 AI 总结)
```
- 用户输入内容仅发送到 Flomo 官方服务
- 网页内容仅在本地处理，AI 总结时发送到 DeepSeek

---

## 五、UI/UX 设计规范

### 5.1 视觉风格
| 元素 | 规范 |
|------|------|
| 主色调 | `rgb(48, 207, 121)` (Flomo 绿) |
| 字体 | 系统字体栈 `-apple-system, BlinkMacSystemFont, ...` |
| 圆角 | 6px 为主，按钮/输入框统一 |
| 阴影 | 侧边栏 `-2px 0 8px rgba(0,0,0,0.15)` |
| 过渡动画 | `0.2s ease` 统一 |

### 5.2 交互规范
| 操作 | 反馈 |
|------|------|
| 点击扩展图标 | 侧边栏滑入/滑出 |
| 点击关闭按钮 | 侧边栏收起 |
| 点击外部区域 | 侧边栏收起 |
| 提交成功 | Toast 提示 + 清空输入 |
| 提交失败 | 错误提示（侧边栏内或 Toast）|
| Webhook 保存成功 | 绿色提示 "Webhook 地址已保存" |

### 5.3 响应式设计
- 侧边栏固定宽度 400px
- 高度自适应 100vh / 100dvh
- 内部区域 `flex: 1` 自动填充剩余空间
- 输入区域超出时显示滚动条

---

## 六、待改进点

### 6.1 技术债务
| 问题 | 影响 | 建议方案 |
|------|------|----------|
| ~~DeepSeek API Key 硬编码~~ | ~~安全风险~~ | ✅ 已改为用户配置存储在 Chrome Storage；打包脚本内置密钥扫描兜底（`build.ps1`，2026-11-04） |
| ~~辅助阅读功能完全注释~~ | ~~代码臃肿~~ | ✅ 已在 v0.1.3 彻底移除 |
| ~~手工打包发布~~ | ~~易漏打包/发旧版~~ | ✅ 已脚本化（`build.ps1`：校验 manifest → 密钥扫描 → 白名单收集 → 带版本号打 zip，2026-11-04） |
| HTML 转 Markdown 逻辑复杂 | 维护困难，嵌套格式组合反复出 bug（2026-04、2026-05 两度返修） | 📋 方案已定型（2026-11-04）：迁移 `turndown`——下载 UMD 单文件随扩展打包（无需引入打包工具），manifest content_scripts 按序加载；flomo 特有规则（`<mark>`→加粗、`<u>`→斜体）用 `turndownService.addRule()` 实现，自研转换器数百行可缩至数十行；配套建 `tests/cases.html` 手工回归页覆盖格式组合（嵌套列表、加粗套高亮、空段落等） |
| 富文本编辑依赖 `document.execCommand`（已废弃 API） | 理论上存在被浏览器移除的长期风险 | 📌 决策：不迁移（2026-11-04）。该 API 废弃多年但各浏览器实为"冻结但可用"（删除会让大量存量网站崩溃）；项目所需命令（加粗/斜体/下划线/列表）恰是其最稳定子集，自行操作 Range/Selection API 代码量翻数倍且引入跨浏览器选区兼容问题，维护成本不匹配。做法：所有调用收敛到统一封装函数 `execFormat()`，真被移除时只改一处 |
| Shadow DOM 样式全部 `!important` | 难以覆盖 | 优化 CSS 架构 |

### 6.2 功能增强建议
| 功能 | 价值 | 优先级 |
|------|------|--------|
| 历史记录 | 防止误关闭丢失内容 | P1 |
| 模板系统 | 支持自定义输出格式 | P2 |
| 标签选择 | 支持 Flomo 标签 | ✅ 已完成（v1.1.0） |
| 多账户切换 | 支持多个 Flomo 账户 | P3 |

---

## 七、文件结构

```
flomo_tool/
├── manifest.json          # 扩展配置
├── README.md              # 用户文档
├── FUNCTIONAL_DESIGN.md   # 本文档
├── .env                   # 环境变量（Git 忽略）
├── scripts/
│   ├── background.js      # Service Worker
│   ├── note-format.js     # 标签与笔记正文纯函数（UMD，可 Node 单测）
│   ├── transcript.js      # 视频字幕适配器与解析纯函数（UMD，可 Node 单测）
│   └── content.js         # 内容脚本（主要逻辑）
├── styles/
│   └── sidebar.css        # 遗留文件，仅被未使用的 sidebar.html 引用（运行时样式在 Shadow DOM 内）
├── sidebar.html           # 侧边栏 HTML（备用，实际使用 Shadow DOM 动态创建）
└── images/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

---

## 八、关键代码模块索引

| 功能 | 文件 | 函数/位置 |
|------|------|-----------|
| 侧边栏创建 | content.js | `createSidebar()` |
| 富文本初始化 | content.js | `initializeRichEditors()` |
| HTML 转 Markdown | content.js | `htmlToMarkdown()` |
| 正文提取 | content.js | `extractArticleByDensity()` |
| AI 总结调用（文章） | content.js | `generateSummary()` |
| AI 总结调用（视频） | content.js | `generateVideoSummary()` |
| 字幕适配器 | transcript.js | `getProvider()` / `fetch()` / `chunkSegments()` |
| Flomo 提交 | content.js | `submitBtn.addEventListener()` |
| 后台脚本注入 | background.js | `chrome.action.onClicked` |

---

*文档生成时间: 2026-08-01（2026-12-02 补充 v1.2.1 YouTube 字幕旁路捕获与 4 层回退）*
*版本: 基于 Flomo Clipper 1.2.1*
