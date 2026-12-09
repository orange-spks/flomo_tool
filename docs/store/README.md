# 上架材料索引（docs/store）

这个目录放的**全是给商店后台用的东西**，不参与打包（`build.sh` 白名单里没有 `docs/`）。

## 素材清单

| 文件 | 用途 | 商店字段 |
|------|------|----------|
| `submit-guide.md` | 逐步提交指南（先 Edge 后 Chrome） | 先读这个 |
| `chrome-submit.md` | **Chrome 专用**：逐字段照抄清单 + 与 Edge 的 5 处差异 + 驳回对照表 | 提交 Chrome 时对着填 |
| `listing-zh.md` | 中文名称/简介/详细说明/关键词 | Store listing → 中文行 |
| `listing-en.md` | 英文名称/简介/详细说明/关键词 | Store listing → English 行 |
| `review-notes.md` | 单一用途、逐条权限说明、远程代码、数据申报、审核备注 | Privacy + Notes for certification |
| `update-notes-v1.2.0.md` | **本次更新说明**（只写 1.2.0 新增；1.1.0 已上架） | What's new / 版本说明 |
| `assets/logo-300x300.png` | 商店 Logo（1:1） | Extension logo（Edge 必填） |
| `assets/store-icon-128x128.png` | **Chrome 的 Store icon**（128×128，已压平 alpha） | Store icon（Chrome 必填） |
| `assets/promo-440x280.png` | 小宣传图 | Small promotional tile |
| `assets/promo-1400x560.png` | 大宣传图 | Large promotional tile / Marquee |
| `assets/screenshots/01-sidebar-1280x800.png` | **首图 · 全功能一屏**：视频页（AI总结 + 视频胶囊 + 去问AI + 时间戳要点 + 标签） | Screenshots 第 1 张 |
| `assets/screenshots/02-article-ai-1280x800.png` | 文章页 AI 总结（关键词 + 总结 + 个人感想） | Screenshots |
| `assets/screenshots/03-settings-ai-1280x800.png` | AI 设置 Tab（Base URL / 模型 / Key + 启用去问 AI 与 4 家预设） | Screenshots |
| `assets/screenshots/04-settings-basic-1280x800.png` | 基础设置 Tab（flomo API / 标签偏好 Chip / 反馈与打赏） | Screenshots |

## 素材是怎么来的

截图不是 P 的，也不是画的示意图：用真实 Chrome 加载真实的 `scripts/content.js`
和它自带的 `SHADOW_STYLE`（Shadow DOM 样式）渲染出侧边栏，再在 1280×800 视口下实拍。
演示用的文章页是本地构造的，正文和感想是示例文案。

> 局限：本机 Chrome 157 已禁用 `--load-extension` 参数，无法用自动化把扩展**真的安装**进去，
> 所以截图里没有浏览器工具栏上的扩展图标。上架前请按 `submit-guide.md` 第 6 节做一次真机验收。

## 重新生成截图（需要时）

生成脚本没有进仓库（它依赖 `playwright-core`，属于一次性工具）。要重做时让 AI 助手重新跑一遍即可，
思路是：`playwright-core` + 本机 Chrome（`channel`/`executablePath`）→ 用桩对象替换 `chrome.*` API
→ 注入 `content.js` → 触发 `toggleSidebar` 消息 → 填示例内容 → `page.screenshot()`。

> 2026-12-04 重做说明（v1.3.0 新 UI）：取 2 倍图后 `sips -z 800 1280` 压回 1280×800。
> B站 链路（`view` → `nav` wbi → `player/wbi/v2` → 字幕 CDN）用本地桩数据喂给 **真实**
> `scripts/transcript.js`，所以时间戳链接、`字幕总结` 来源注、Split Pill 胶囊都是真代码渲染的；
> 「去问 AI」按钮由 `ASK_AI_ENABLED` 配置显现，未做任何 DOM 硬改。

## 当前状态（2026-12-04）

- [x] **v1.0.0 已上架**：Item ID `caikfmblgokfolkofgeokpjfllcppj`，发行商 `orange-spks`
- [x] **v1.1.0 已上架**：设置面板 / 标签 chips / 标题链接回填 / 提交反馈 + 诊断日志；v1.2.0 在其之上叠加
- [x] **v1.2.0 发布包已生成**：`dist/flomo-memo-v1.2.0.zip`，版本 `1.2.0`，13 个运行时文件
- [x] 单元测试：`node tests/transcript.test.js` 72/72、`node tests/note-format.test.js` 48/48
- [x] **4 张截图全部按 v1.3.0 新 UI 重拍**（436px 侧边栏 + Split Pill + 去问AI + 双 Tab 设置），旧图已删除
- [x] 真机验收：B站 / YouTube 视频字幕、时间戳跳转、关闭恢复、粘贴兜底、普通网页与提交均通过
- [x] 包结构：`manifest.json` 在根，含 `scripts/transcript.js`；无 `tests/` / `docs/` / `memory/` / `.DS_Store`
- [x] 权限未变化（`activeTab` / `scripting` / `tabs` / `storage` + `<all_urls>`）
- [x] 商店文案已补视频字幕功能；`PRIVACY.md` 已补字幕说明
- [x] 审核备注已补视频字幕与数据申报
- [ ] **需要你本人**：后台上传 `dist/flomo-memo-v1.3.0.zip` → 粘贴对应 What's new → 提交审核
- [ ] **需要你本人**：Localized 与 Global 两个截图区都要传这 4 张（是两个独立必填区）
- [ ] **需要你本人**：Edge 仍在 Partner Center 账号验证阶段，验证通过后上传同一个 zip
