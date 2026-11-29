# v1.2.0 设计：视频字幕 AI 总结

> 状态：待评审　｜　日期：2026-11-29　｜　对应需求：`docs/优化点-261129.md` 第 4 条
> 前置版本：v1.1.0（设置面板 / 标签 / 回填）　｜　本设计独立成版，不依赖 v1.1.0 的 UI 改造

---

## 0. 第一性原理：这条需求真正要解决什么

需求原文是"AI 总结区分文字和视频，点视频时去拿字幕再总结"。但把它还原到问题本身：

**现在的 AI 总结不是"效果不够好"，而是"结果是错的"。**

在 B站/YouTube 视频页上，`extractArticleByDensity()` 拿不到正文（页面主体是播放器），会退化成抓全页文本 —— 于是喂给模型的是**视频标题 + UP 主简介 + 评论区 + 推荐位标题**。总结出来的是"这个页面上写了什么"，不是"这个视频讲了什么"。用户看到的是一段似是而非的文字，且**没有任何提示告诉他这是错的**。

所以这条需求的本质是两件事：

1. **内容源选择**：视频页必须换一个内容源（字幕），否则总结没有意义
2. **可信度标记**：用户要知道这段总结基于什么内容得出的

"区分文字和视频"只是实现手段，不是目的。据此得出两个设计约束：

- **默认要正确**：在视频页不点任何额外东西，也不能拿页面杂讯去总结 —— 宁可提示"拿不到字幕"，也不要给一段错的总结
- **不要为"区分"而加交互**：用户不需要理解"模型有几种模式"，只需要"总结这个视频"

---

## 1. 范围

| 编号 | 功能 | 优先级 |
|---|---|---|
| V1 | 站点适配器：识别 YouTube / B站 视频页，获取字幕文本 | P0 |
| V2 | 内容源自动判定 + 可手动覆盖（文章 / 视频） | P0 |
| V3 | 视频专用 Prompt（主题 / 要点 / 结论，不编造引用） | P0 |
| V4 | 长字幕处理（单次调用 → 超限分片归并） | P0 |
| V5 | 失败态提示（未登录 / 无字幕 / 站点不支持）+ 手动粘贴兜底 | P0 |
| V6 | 摘要区标注内容来源（基于字幕 / 基于正文） | P1 |

**不做**：语音转写（把音频送去 ASR —— 成本与合规都不可控）、字幕下载/导出、时间戳对齐、其他站点（爱奇艺/腾讯/播客等）。

---

## 2. 可行性（已实测，2026-11-29）

| 站点 | 能力 | 实测结果 |
|---|---|---|
| YouTube | 取字幕轨道列表 | ✅ `#movie_player`.getPlayerResponse().captions.playerCaptionsTracklistRenderer.captionTracks，实测拿到 **31 条**轨道（含 `kind: 'asr'` 自动生成、含 zh/zh-CN/zh-TW/en） |
| YouTube | 取字幕正文 | ⚠️ `api/timedtext?...&fmt=json3` 在**未登录**会话下返回 **HTTP 200 + 0 字节**（json3/srv1/plain 三种格式均如此） |
| B站 | 取字幕轨道元数据 | ✅ `window.__INITIAL_STATE__.videoData.subtitle.list`，实测 12 条语言 |
| B站 | 取字幕地址 | ⚠️ 未登录时全部 `subtitle_url: ""` |
| B站 | wbi 签名调用 | ✅ 用页面暴露的 `__INITIAL_STATE__.defaultWbiKey` 完成 wbi 签名，`x/player/wbi/v2` 返回 `code: 0`（但未登录时 `subtitles: []`） |

**结论**：轨道元数据容易拿，**字幕正文强依赖登录态**。按已确认的方向：不做未登录兼容，只给明确提示。

> 待办验证项（实施前必须做）：用真实登录态各跑一次 YouTube / B站，确认字幕正文可取。这是本设计唯一的高风险未验证点。

---

## 3. 技术设计

### 3.1 适配器接口

新建 `scripts/transcript.js`，与 `note-format.js` 同风格（UMD 双出口，便于 Node 侧对**解析函数**做单测）：

```js
TranscriptProvider = {
  id: 'youtube' | 'bilibili',
  match(url) -> boolean,
  getMeta() -> { title, durationSec?, partCount? },
  async fetch(signal) -> 
      { ok: true, text, lang, trackKind: 'manual'|'asr'|'unknown' }
    | { ok: false, reason: 'not-logged-in'|'no-caption'|'unsupported'|'network'|'parse' }
}
```

- 注册表按 `match()` 顺序匹配，**首个命中生效**
- 适配器之间不共享代码，各自独立失败；新增站点只加一个对象，不动主干

### 3.2 YouTube 适配器

```
1. const player = document.getElementById('movie_player')
   若不存在 → reason: 'unsupported'
2. const resp = player.getPlayerResponse()
   const tracks = resp?.captions?.playerCaptionsTracklistRenderer?.captionTracks
   若为空 → reason: 'no-caption'
3. 选轨优先级（命中即停）：
   a. 人工字幕 + zh-CN  →  b. 人工 + zh  →  c. 人工 + en
   d. 自动字幕(asr) + zh-CN  →  e. asr + zh  →  f. asr + en
   g. 任意第一条
   （区分人工/自动：track.kind === 'asr' 为自动）
4. fetch(track.baseUrl + '&fmt=json3', { credentials: 'include', signal })
5. 若 status !== 200 → reason: 'network'
   若响应体为空字符串 → reason: 'not-logged-in'    ← 实测正是这个特征
6. JSON.parse → events[].segs[].utf8 拼接
   解析失败 → reason: 'parse'
```

**不采用 DOM 抓取（点开"显示转录文本"再读 `ytd-transcript-segment-renderer`）**：需要模拟点击打开面板，会干扰用户当前页面状态，且 YouTube 该面板结构改版频繁。仅作为后续可选兜底，不进本期。

### 3.3 B站适配器

```
1. const st = window.__INITIAL_STATE__
   若无 st?.videoData → reason: 'unsupported'
2. tracks = st.videoData.subtitle?.list || []
3. 先尝试直接可用的字幕地址：
   从 tracks 里按 §3.2 同样的语言优先级选一条，
   若 track.subtitle_url 非空 → 直接 fetch('https:' + url)，解析 { body: [{ from, to, content }] } → 拼接 content
4. 若全部 subtitle_url 为空：
   用 st.defaultWbiKey 做 wbi 签名，请求
   https://api.bilibili.com/x/player/wbi/v2?aid=<st.aid>&cid=<st.cid>&wts=<ts>&w_rid=<sig>
   （签名算法：mixinKey = 用固定置换表重排 wbiImgKey+wbiSubKey；w_rid = md5(排序后的 query + mixinKey)）
   - 返回 code 0 且 subtitles 非空 → 用其中的 subtitle_url 继续
   - 返回 code 0 但 subtitles 为空 → reason: 'not-logged-in'
   - 返回 code -101 → reason: 'not-logged-in'
5. 多分 P 视频：使用当前播放分集的 cid（`st.cid`），只取当前 P，不合并全集
```

**为什么优先走 `__INITIAL_STATE__` 而不是一律 wbi**：页面已把数据送到前端，直接读零延迟、零失败面；wbi 签名只是补 AI 字幕那部分缺口。

**wbi 签名要防改版**：置换表写常量但集中在单独函数里，签名失败统一归为 `reason: 'network'`，不让它把整个功能打死。

### 3.4 内容源判定与覆盖

```
isVideoPage = TranscriptProvider.match(location.href) !== null
source = isVideoPage ? 'video' : 'article'      // 默认值
```

- **UI 只在视频页出现**：非视频页完全不显示切换控件（零噪音）
- 视频页在「✍️ 原文摘要」标签行加一个分段控件 `[ 文章 | 视频 ]`，默认选中「视频」
- 切到「文章」= 走现有 `getMainContent()`，用于"我想总结这个页面的文字（简介/评论）"
- 切换状态是 **per-sidebar 临时状态**，不落 storage（下次打开按页面重新判定）

### 3.5 长字幕处理（这是本需求真正的复杂度）

现状 `getMainContent()` 硬性 `.slice(0, 4000)`。字幕长度差距很大：

| 视频时长 | 字幕字符数（中文，经验值） |
|---|---|
| 5 分钟 | ~1,500 |
| 30 分钟 | ~9,000 |
| 1 小时 | ~18,000 |
| 3 小时（播客/课程） | ~54,000 |

策略：

```
MAX_INPUT_CHARS = 30000       // 单次调用上限（约 1.2–1.5 万 token，DeepSeek 64k 上下文完全够）
CHUNK_CHARS     = 8000        // 分片大小
```

1. `len <= 30000` → **单次调用**（覆盖 1 小时视频，绝大多数场景）
2. `len > 30000` → **map-reduce**：
   - 按段落/句号切分为 ~8000 字的分片（不切断句子）
   - 每片生成 3–5 条要点（并发上限 2，避免触发限流）
   - 汇总所有要点后再做一次最终总结
   - 全程显示进度：`总结中… (2/5)`
3. 分片数上限 8；超过则截断并在结果里提示 `字幕过长，仅总结前 8 段`

**成本参考**：3 万字输入约 1.2 万 token；按常见国产模型价格约 1–2 分钱/次。属可接受范围，但仍需在文档里说明，避免用户误以为免费。

### 3.6 视频专用 Prompt

文章 Prompt 的 7 类分类（新闻/科技/教程…）对字幕不适用，直接复用会导致模型硬套"新闻 5W1H"。新增 `VIDEO_SYSTEM_PROMPT`：

```
# 角色
你是视频内容总结助手。用户提供的是一段视频的**字幕稿**（可能含口语赘词、识别错误、无标点）。

# 任务
基于字幕稿，输出：
## 主题
一句话说明这个视频在讲什么（不超过 40 字）。
## 要点
3–6 条，每条一行，说清"讲了什么"而不是"提到了什么"。
## 结论
作者的核心观点或结论（若视频没有明确结论，写"无明确结论"，不要编造）。

# 限制
- 只依据字幕内容，不得引入外部知识补充
- 不要输出时间戳、不要假装引用原话
- 忽略口语赘词、口头禅、重复内容
- 全文不超过 250 字
- 字幕若明显是识别错误导致语义不通，摘要里不要试图猜测原意
```

**为什么强调"不编造引用"**：字幕是语音识别结果，模型很自然会"润色"成通顺引语，用户会误以为是原话。

### 3.7 UI 与状态

| 状态 | AI总结按钮 | 附加提示 |
|---|---|---|
| 空闲（视频页） | `AI总结` | 分段控件显示 `视频` |
| 获取字幕中 | `获取字幕…` 禁用 | — |
| 总结中（单片） | `总结中…` 禁用 | — |
| 总结中（分片） | `总结中… (2/5)` 禁用 | — |
| 成功 | 恢复 | 摘要上方出现 `据字幕总结` 小字标记 |
| 无字幕 / 未登录 | 恢复 | toast：`未获取到字幕（未登录或该视频无字幕）。可手动把字幕粘贴到摘要框再点 AI总结` |
| 站点不支持 | 恢复 | toast：`暂不支持总结该视频网站，已改为总结页面文字` 并自动切到文章模式 |

**取消**：关闭侧边栏时 `AbortController.abort()`，避免后台继续消耗 token。

---

## 4. 隐私与合规

- 字幕文本与网页正文走**同一条链路**（`proxyFetch` → 用户自己配置的 AI 服务商），不经过任何第三方
- `PRIVACY.md` 需补一条：视频字幕会随 AI 总结发往你配置的 AI 服务商
- 字幕来自用户浏览器已加载的页面数据，不绕过任何访问控制；**未登录就明确提示，不做任何绕过**（已确认方向）
- 商店「单一用途说明」无需变更（仍是"摘录内容到 flomo"）

---

## 5. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 登录态下字幕正文仍取不到（**未验证项**） | 功能落地即失败 | 实施前先做 30 分钟验证；若失败，退化为"仅提示 + 手动粘贴"，并把 V1 降级为 P1 |
| 站点改版（`__INITIAL_STATE__` 结构/接口变化） | 适配器失效 | 独立 `transcript.js`，失败只影响视频总结，不拖垮文章总结；错误统一进 `reason` |
| 字幕长度导致成本超预期 | 用户账单 | 分片上限 8、单次上限 3 万字；文档标注成本量级 |
| 模型把口语字幕"润色"成假引语 | 内容失真 | Prompt 明令禁止引用；摘要标注"据字幕总结" |
| 自动字幕（ASR）质量差 | 总结质量差 | 人工字幕优先；asr 兜底；纯错误内容不猜 |
| 长任务期间用户关闭侧边栏 | 浪费 token | `AbortController` + 关闭即取消 |
| 400px 宽度放不下分段控件 | 布局挤压 | 控件仅在视频页出现；用紧凑两段式（各 2 字） |

---

## 6. 验收清单

- [ ] YouTube 视频页（登录态）：点 AI总结 → 摘要为视频内容要点，非页面杂讯
- [ ] B站 视频页（登录态，含多分 P）：仅总结当前 P
- [ ] 未登录：给出明确提示，不产生错误摘要
- [ ] 无字幕视频：提示 + 手动粘贴路径可用
- [ ] 非视频页：无分段控件，行为与 v1.1.0 完全一致（无回归）
- [ ] 视频页切到「文章」：结果等于 v1.1.0 的页面文字总结
- [ ] 1 小时视频：单次调用完成，耗时与成本可接受
- [ ] 3 小时视频：分片归并，进度可见，结果完整
- [ ] 总结中关闭侧边栏：请求被取消（Network 面板确认无后续请求）
- [ ] 摘要区来源标记正确显示
- [ ] `node tests/transcript.test.js` 全绿（解析函数单测，用固定样本 JSON 做 fixture）

---

## 7. 版本与改动面

**v1.2.0**

| 文件 | 动作 |
|---|---|
| `scripts/transcript.js` | 新建：适配器 + 解析纯函数 |
| `tests/transcript.test.js` | 新建：解析函数单测（用实测抓到的样本 JSON 做 fixture；放 `tests/` 因 `.gitignore` 含 `test_*.js`） |
| `scripts/content.js` | 新增视频模式分支、分段控件、长文本分片、来源标记 |
| `scripts/background.js` | 注入列表追加 `transcript.js`；`CONTENT_SCRIPT_VERSION` bump |
| `PRIVACY.md` | 补字幕说明 |
| `docs/FUNCTIONAL_DESIGN.md` | §3.4 AI 总结补充视频路径 |

**不新增任何权限**（`<all_urls>` 已覆盖；请求仍由 Service Worker 代发）。