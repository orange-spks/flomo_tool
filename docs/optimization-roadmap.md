# flomo 随记（Flomo Clipper）优化路线图与技术债清单

> 2026-12-06 基于 v1.4.0 代码现状刷新（原 2026-07-07 清单中已完成项已归档标记）。

---

## 一、已完成的核心演进（v0.x → v1.4.0）

- ✅ **样式彻底隔离**（v1.0.0）：删除页面级 `insertCSS`，全部 UI 收敛进 Shadow DOM（436px），消除宿主页污染
- ✅ **跨域请求与中止控制**（v1.0.0 / v1.2.0）：统一经 Service Worker `proxyFetch` 中转，支持 `requestId` 级 `AbortController` 真实中止
- ✅ **纯函数模块化拆分**（v1.1.0 → v1.4.0）：核心逻辑已从 `content.js` 拆出 6 个独立模块并建立 5 套零依赖 Node 单测：
  - `note-format.js` / `transcript.js` / `ask-ai.js` / `key-blocker.js` / `article-extract.js` / `article-prompt.js`
- ✅ **正文提取与多轮 AI 对话增强**（v1.4.0）：保留标题/段落/列表结构、上限提至 2.8 万字、聚合主流 AI 对话多轮并标注问答角色
- ✅ **视频字幕总结与 YouTube 4 层回退**（v1.2.0 / v1.2.1）：B站公开 wbi 链路 + YouTube `yt-caption-hook.js` 旁路捕获
- ✅ **事件隔离修复**（v1.3.0）：`key-blocker.js` 捕获守卫 + 侧边栏冒泡封口，解决视频方向键误触与飞书无复制权限文档拦截
- ✅ **渐进式 UI 与自定义提示词**（v1.3.0 / v1.4.0）：双 Tab 设置、AI 总结开关、文章提示词默认/自定义、去问 AI

---

## 二、待处理技术债（按优先级）

### 高优先级
1. **清理遗留无用文件与配置**
   - 删除运行时已无引用的 `styles/sidebar.css` 与 `sidebar.html`；
   - 精简 `manifest.json` 中已被 `<all_urls>` 覆盖的独立 AI 域名条目。
2. **HTML 转 Markdown 迁移 `turndown`**（方案已定）
   - 引入 UMD 单文件随扩展打包 + `addRule()` 保留 flomo 兼容规则，替代 `content.js` 中手写 DOM 递归转换器，并配套 `tests/cases.html` 回归用例。

### 中优先级
3. **继续瘦身 `scripts/content.js`**
   - 当前 `content.js` 约 5500 行，主要仍包含 `SHADOW_STYLE`（~1300 行）、设置面板交互与富文本编辑器；后续可将富文本编辑器与设置表单逐步模块化，并收敛 `window.flomo*` 全局引用为闭包状态对象。
4. **浮动工具栏迁入 Shadow DOM**
   - 目前选中文本弹出的浮动工具栏仍挂在 `document.body` 上（全内联样式），迁入 `#flomo-sidebar-host` Shadow DOM 可彻底消除与宿主页面的 z-index/点击冲突。
5. **AI 请求显式超时控制**
   - 为 `proxyFetch` 增加可配置超时（如单次 60s），避免模型接口长时间挂起无反馈。

### 明确不做的项（避免过度设计）
- 📌 **`document.execCommand` 不迁移**：浏览器实为冻结可用，所需子集（加粗/列表）极稳定，保持统一封装即可。
- 📌 **不做语音转写 ASR / 画面 OCR / 第三方字幕中转**：维护成本与隐私承诺不匹配。
- 📌 **不迁 Chrome Side Panel / iframe**：保持「轻量随手摘录抽屉」定位与跨网页直连 DOM 能力。

---

## 三、待评估的功能方向

| 方向 | 价值 | 前置约束 |
|---|---|---|
| 本地草稿防丢失（误关闭恢复） | 避免未提交的长感想丢失 | 按 URL 轻量暂存 `storage.session`，提交即清 |
| 右键菜单快捷摘录选中文本 | 补齐划词摘录入口 | 需新增 `contextMenus` 权限，需单独评估商店审核说明 |
| 视频字幕按需扩展长播客分片上限 | 若收到真实 3+ 小时播客截断反馈时放宽 `maxChunks` | 先以真实反馈与诊断日志复现为准 |
| Edge Add-ons 同步上架 | 覆盖 Edge 用户 | 待 Partner Center 账号审核通过 |
