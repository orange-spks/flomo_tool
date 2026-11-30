# 记忆

## 关于我
- 角色：开发者，独立维护 Flomo Clipper
- 项目：Chrome MV3 扩展，把网页内容摘录成 Markdown 同步到 flomo 笔记，可选 AI 总结
- 代码索引：`scripts/content.js`（侧边栏 / 富文本 / 正文提取 / 提交模板）、`scripts/background.js`（点击注入 + `proxyFetch` 中转）、`scripts/key-blocker.js`（键盘守卫）
- 文档：`README.md`（用法 + 打包）、`FUNCTIONAL_DESIGN.md`（设计）、`docs/store/`（上架材料，含 `chrome-submit.md`）

## 工作习惯与偏好
- 对话：详细展开，讲清来龙去脉，不跳过关键细节
- 文档：重大改动优先更新已有文档，不新建
- 代码：改动附中文注释说明关键逻辑；动手前先读现有实现，遵循现有风格
- 记忆：每日记忆超 7 天做一次蒸馏；只写本项目根目录，不碰 `~/.claude` 的 auto-memory

## 重要决策（时间线）
- 2026-04-12 初始化记忆系统；API Key 从硬编码改为 `chrome.storage.local` 用户配置
- 2026-04-12 `htmlToMarkdown` 从正则改 DOM 递归解析（正则处理嵌套标签会漏出 `$1` 占位符）
- 2026-04-19 提示统一为右上角 2s 浮层；提交成功延迟 2s 关抽屉；保存空值 = 删除配置
- 2026-05-09 段落分隔修复；高亮/下划线 fallback 到加粗（Flomo 不支持 `==高亮==`、`<u>`、`*斜体*`）
- 2026-07-01 Pin 固定侧边栏（关闭时重置状态）；标题/链接一键清空
- 2026-07-02~03 键盘守卫独立成 `key-blocker.js`（`document_start` + capture 阶段 + 白名单放行）；空字段一律省略字段名
- 2026-07-06 标签按内容来源切换：有标题或链接 → `#书摘文摘/网页摘录 #00-input`，都没有 → 仅 `#00-input`
- 2026-08-01 禁用下划线/高亮按钮（Flomo 端渲染不了，留着入口只会误导）
- 2026-11-04 删页面级 `insertCSS`；跨域请求统一走 `proxyFetch`；content.js 加防重复注入
- 2026-11-04 更名「flomo 随记」并提交 Chrome 审核——**商店标题只认 manifest 的 `name`**
- 2026-11-29 v1.1.0 设计定稿：不做 options 页、设置改侧边栏内 sheet、标签两字段（seed 一次 + `TAGS_SEEDED` 标记）、chips 即提交唯一事实；AI 总结定为「一个按钮 + 视频页可切换来源胶囊」；右键收敛为单项「摘录 flomo」
- 2026-11-29 v1.2.0 实现：视频字幕总结落地（B站 主场景 / YouTube best-effort）；来源胶囊、8 分片 map-reduce、时间戳由代码拼链接
- 2026-11-29 **总结任务跨侧边栏开关**：关闭侧边栏不再 abort（用户明确要求"关了再开还能看到进度"）。`activeSummaryTask` 保存 progressText，重开 `restoreSummaryUi()` 恢复按钮 + 补弹隐藏期间的 toast；总结中再点按钮 = 主动取消。原设计「关闭即取消」已废弃

## 血泪教训（别再犯）

### 1. `!important` 只能用 `setProperty(property, value, 'important')` 覆盖
普通赋值 `el.style.x = value` 会静默失败；更糟的是 `el.style.x = 'v !important'`——浏览器把 `!important` 当值的一部分直接丢弃。
这个坑踩过两次（关闭按钮、toast 动画），改任何动态样式前先确认目标 CSS 有没有 `!important`。

### 2. 保存按钮的空值校验 = 删除配置
用户清空输入框再保存，旧逻辑只弹「请填写」，storage 里的旧值仍在默默生效。正确做法是 `chrome.storage.local.remove(KEY)` + 提示「已清除」。

### 3. Chrome 扩展永远读不到 `.env`
Content Script 在浏览器沙箱里，没有文件系统。`.env` 只对 Node 测试脚本有效，扩展配置必须走 `chrome.storage.local`，并且要在 UI 上写清楚，避免用户以为改 `.env` 就生效。

### 4. Flomo webhook 的 Markdown 支持范围（2026-08-01 实测）
- ✅ `**加粗**`、列表、`#tag`、链接
- ❌ `*斜体*`、`__下划线__`、`==高亮==`、`<u>` 内联 HTML

所以高亮/下划线在 `htmlToMarkdown` 里 fallback 到加粗，前端对应按钮直接禁用。**任何 fallback 必须以目标平台实测为准，不能假设标准 Markdown 全支持**；格式保不住就禁用入口，而不是留个无效按钮。

### 5. 硅基流动配置要点
Base URL 必须带 `/v1`（`https://api.siliconflow.cn/v1`），模型 ID 必须带厂商前缀（`deepseek-ai/DeepSeek-V3`），认证都是 `Authorization: Bearer <key>`。

### 6. 泄露的 API Key：删代码没用，必须清历史
2026-07-26 仓库转 public 后 GitHub secret scanning 告警——key 还留在 git 历史里。标准流程：
1. **先撤销/轮换 key**（最有效的止损），再清理历史
2. `pip3 install git-filter-repo` → `echo 'sk-xxx==>REDACTED' > /tmp/r.txt` → `git filter-repo --force --replace-text /tmp/r.txt`
3. `git push --force origin --all`（历史重写后所有 commit hash 都变了）
4. 回 GitHub Security 确认告警消除

公开仓库前先自查：`git log --all --full-history -p | grep -iE 'sk-[a-z0-9]{10,}'`。提交前永远不要 `git add -A`。

### 7. 绝不向页面注入含裸选择器的 CSS
`insertCSS(styles/sidebar.css)` 里带 `textarea`、`.close-btn` 这类裸选择器，结果全网输入框被染成 flomo 绿（DeepSeek 输入框变绿就是这么来的）。扩展 UI 样式只走 Shadow DOM 或全内联。

### 8. 所有跨域请求走 Service Worker 中转
Content script 的 fetch 会受页面 CSP、页面 Service Worker、混合内容（HTTPS 页请求 HTTP 内网 API）三重干扰，表现为 `Failed to fetch`。一律 `chrome.runtime.sendMessage` → background 代发，SW 不受这些限制。

### 9. MV3 Service Worker 休眠 = 内存状态不可信
`injectedTabs` 存内存，SW 一睡就丢，导致重复注入 content.js，顶层 `const` 重复声明直接 SyntaxError，页面里一直跑旧代码（表现为「改了不生效」）。
对策：content.js 用 IIFE + `window.__flomoContentScriptLoaded` 标记；background 注入前 `flomoPing` 检测实际状态和版本号，版本不符提示刷新而不是硬注入。

### 10. 排查扩展问题先硬刷新，并认准实际加载的目录
注入的 content script 在页面生命周期内常驻，重载扩展不影响已注入的旧代码。验证前：`chrome://extensions` 重载 + 确认加载的是哪个目录（根目录 vs `dist/unpacked`）+ 标签页 Ctrl+Shift+R。
Console 报错行号对不上当前代码 = 页面在跑旧版本。
**探针法**：怀疑键盘/事件被拦截时，在目标元素挂 capture 监听打印事件与 `defaultPrevented`，一次区分「被拦截」vs「页面自身逻辑失效」。

### 11. 商店上架：标题只认 manifest，后台藏着必填陷阱
1. 商店标题**只读** `manifest.json` 的 `name`，后台没有输入框可覆盖 → 改名只能改 `_locales/*/messages.json` 的 `appName` 后重新打包
2. `Store icon` 是必填拖拽区，**不会**自动从包里带出；包内图标带 alpha 要先压平成 24-bit 无 alpha
3. `Localized screenshots` 与 `Global screenshots` 是**两个独立必填区**，同一组图要传两遍
4. `Remote code` 默认勾的是 `Yes`，要手动改选 `No`
5. Data usage 最下面**三条 certification 必须勾**，勾完还要 `Save draft`；不勾时只弹一句含糊的 "you must certify that your data usage complies..."
6. `Test instructions` 备注只有 **500 字符**上限，长版说明塞不下，要备短版
7. Privacy 页只有 5 个 justification 框，**没有** content script 的位置（Host permission 已覆盖 `content_scripts`）
8. 提交时弹的 `Publishing will be delayed`（Broad Host Permissions）是**正常提示**，不是错误
审核期间改任何字段都会重新排队。卡住时先点 `Why can't I submit?`，它比人眼准。

### 12. 带签名的 URL 一个字都不能改
B站 字幕地址形如 `//aisubtitle.hdslb.com/...json?auth_key=1795935997-xxxx-0-yyyy`，查询串本身就是签名。
为了"看一眼结构"截断成 80 字符去请求 → 直接 403 `denied by req auth: no url arg auth_key`。
同类风险在 YouTube 的 `timedtext?...&signature=...&expire=...&sparams=ip,...` 上也一样。
**规则**：拿到的签名 URL 只允许补协议前缀，禁止截断、重排 query、增删参数。

### 13. Content script 是隔离世界，读不到页面 JS 全局
`window.__INITIAL_STATE__`、`window.ytInitialPlayerResponse`、播放器实例上的 `getPlayerResponse()`
在 content script 里**一律不可见**（DOM 共享，JS 上下文不共享）。改脚本时如果本地测试用
`page.evaluate` / 直接 `eval` 整份脚本，那是**主世界**，会假通过。
对策：B站 全走公开接口（view/nav）；必须读页面对象时由 background
`chrome.scripting.executeScript({ world: 'MAIN' })` 代取。
**验收必须在真机扩展环境里点一次，不能只信整页脚本的集成测试。**

### 14. Trusted Types 会让 `innerHTML` 直接抛错
YouTube 页面带 `require-trusted-types-for 'script'`，content script 里的 `sidebar.innerHTML = 模板`
同样被拦（`This document requires 'TrustedHTML' assignment`），表现是**侧边栏完全打不开**。
对策：统一 `trustedHtml()`（`trustedTypes.createPolicy(...).createHTML` 透传），所有动态
`innerHTML` 都走它；空字符串也不例外，别假设空赋值被豁免。

### 15. 提示语不能有隐含门槛
失败态写了「可手动把字幕粘贴到摘要框再点 AI总结」，代码却要求 ≥500 字或 ≥3 行时间戳才算
「像字幕」——用户按提示粘一小段仍被拒，提示与实际行为自相矛盾（真机踩过）。
正确做法：用「上一轮 AI 摘要的 innerText」作基准，只要摘要框内容 ≠ 它且非空，就按粘贴内容总结。

### 16. B站 `ai_type` 不是「人工/自动」
2026-11-29 采样 100 个热门/排行榜视频：有字幕轨的 **68%**，其中含中文 `ai-zh` 的 66%；
刚发布的新投稿（播放量≈0）只有 **36.7%**。有字幕的视频 **100% 是 `ai-*` 前缀的 AI 字幕**，
没有一条人工上传。且 `ai-zh` 常为 `ai_type=0`、`ai-ja` 常为 `1`，所以按 ai_type 分组是错的；
语言优先级要允许 `ai-` 前缀（`/^(?:ai-)?zh/i`），`trackKind` 也按前缀判断。
**含义**：我们只吃平台已生成的字幕轨，覆盖率受限于 B站 AI 字幕覆盖率；商业化平台靠 ASR
自行转写音频，因此不受限。详见 `docs/FUNCTIONAL_DESIGN.md` 3.4.5。

### 17. 「HTTP 200 + 空 body」是最难诊断的失败形态
YouTube 对 timedtext **签名校验失败**的响应是 200 + 0 字节，和"该视频没字幕"的表现完全一样。
登录、换字幕语言、换格式（json3/vtt/裸请求）全部无区别。判断依据只能来自侧面：播放器 CC 按钮 `aria-label` 说「无法显示字幕」、
官方转录面板打开也是 0 条片段 —— 说明**不是我们代码的问题，是环境（代理导致出口 IP 与签名绑定 IP 不符）**。
**以后遇到 200 空 body，先怀疑签名/环境，别急着改解析逻辑。**

---

## 关键技术方案
- **Shadow DOM 隔离**：宿主 `#flomo-sidebar-host` 用 `setProperty('pointer-events', ...)` 控制交互，侧边栏内部元素显式 `pointer-events: auto !important`
- **键盘守卫**：YouTube 在 `document` **capture 阶段**早期注册 keydown，`stopPropagation` 拦不住，且 `stopImmediatePropagation` 只能干掉同元素上**后注册**的监听器 → 必须在 `document_start` 注入（`key-blocker.js`），且只在目标位于本扩展 Shadow DOM 内 + 可编辑元素时拦截，放行修饰键/平台组合键/功能键
- **HTML 转 Markdown**：DOM 递归（`processNode`），非正则；块级元素在顶层插 `\n\n`，块内不插尾换行
- **注入检测**：点击时 `flomoPing` 页面确认状态（见教训 9），不依赖内存
- **B站 字幕获取**（2026-11-29 实测可用）：① **content script 在隔离世界，页面 `__INITIAL_STATE__` / 播放器实例都读不到**，适配器必须只靠 URL + 公开接口；② 取数链路：`x/web-interface/view?bvid=`（aid / 当前 P 的 cid / 时长 / 标题）→ `x/web-interface/nav`（wbi 密钥，未登录也返回 `wbi_img`）→ wbi 签名的 `x/player/wbi/v2`；③ 返回的 `subtitle_url` 带 `auth_key` 签名，**只能补 `https:` 前缀，截断或重组查询串必 403**；④ 字幕 JSON `{body:[{from,to,content}]}`，时间戳是浮点秒
- **视频字幕架构**：`scripts/transcript.js`（UMD）适配器注册表 + 纯函数（MD5/wbi、json3/body 解析、选轨、分片、时间戳链接）；wbi 的 MD5 自实现，官方文档示例 `w_rid=8f6f2b5b...` 可当回归基线；长字幕 3 万字单次 / 8000 字分片 / 最多 8 片 / 并发 2；时间戳只由代码转链接，模型禁止输出 URL

## 技术债
- ⏳ **YouTube 字幕是「环境相关」的 best-effort，不是功能开关**（2026-11-29 修正结论）。测试浏览器环境里
  `api/timedtext` 至今仍是 **200 + 0 字节**（`youtubei/v1/get_transcript` 400、转录面板 0 条片段），
  但**用户的 Chrome 环境实测能正常取到字幕并完成总结**。成因仍指向「timedtext 签名绑定的 IP 与出口 IP
  不一致」，只是不同网络环境下结果不同。
  **含义**：代码从来没禁用 YouTube，只实现 timedtext 单路径；能取到就总结，取不到明确提示。
  不要再把「本环境实测失败」写成「YouTube 不可用 / 本版不承诺支持」。
  跟进方向：直连环境对照、不依赖 timedtext 签名的路径（读取已渲染 caption），见设计文档 §8。
  跟进方向：不依赖 timedtext 签名的路径（例如用户手动开启字幕后由 content script 读取已渲染的 caption 文本），但前提是「字幕能正常显示」，本机环境连显示都不行，无法验证。详见 `docs/superpowers/specs/2026-11-29-video-transcript-design.md` §2.2
- ⏳ HTML 转 Markdown 维护成本高 → 方案已定：迁移 `turndown`（UMD 单文件 + `addRule` 实现 flomo 特有 fallback），见 `FUNCTIONAL_DESIGN.md` 6.1
- ⏳ `execCommand` 已废弃 → **决策不迁移**：所需命令是它最稳定的子集，所有调用已收敛到 `execFormat()`，真被移除只改一处
- ⏳ 图片 Base64 传递 → Flomo webhook 不支持，前端入口已隐藏，后端代码保留
- ⏳ 遗留文件 `styles/sidebar.css`、`sidebar.html` 待清理（运行时无人引用）
- ⏳ `manifest.json` 的 `host_permissions` 同时列了 `<all_urls>` 和 4 个 AI 域名，后者冗余，可清理

## 当前状态（2026-11-30）
- v1.0.0（`flomo 随记` / `flomo Memo`）**已通过审核上架**，Item ID `caikfmblgokfolkofgeokpjfllcppj`，发行商 `orange-spks`（Non-trader）。上架时约 6 名用户
- **v1.1.0 已上架**：弹窗式设置（侧边栏内 sheet）+ 标签透明化 + 标题/链接回填 + 提交反馈 + 诊断日志。设计见 `docs/superpowers/specs/2026-11-29-settings-tags-refill-design.md`
  > 版本基线（用户 2026-11-30 确认）：**v1.0.0 → v1.1.0 均已上架**，v1.2.0 是在 v1.1.0 之上叠加。
  > 写商店 What's new 时**只写 1.2.0 新增**，不要把 1.1.0 的功能重复列一遍。
- **v1.2.0 已打包待提交（分支 `feature/v1.2.0-video-transcript`）**：B站 字幕全链路、YouTube best-effort、来源胶囊、长字幕分片归并、时间戳同页跳转、关闭不中断、粘贴兜底；
  真机验收已通过；`tests/transcript.test.js` 67/67 + `note-format` 48/48；`dist/flomo-memo-v1.2.0.zip`（SHA-256 `0ca0f65b…`）已过 Chrome `--pack-extension`，商店文案与第 4 张截图已备好
- v1.3.0（右键菜单，需 `contextMenus` 权限）已出设计，等 v1.2.0 发布后再排期
- Edge 侧仍卡 Partner Center 账号验证（与包无关），验证后上传同一个 zip
- 未完成：Chrome 后台提交 v1.2.0（需本人操作）；5 分钟真机验收清单见对话记录
