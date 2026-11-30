# v1.2.0 商店更新说明（Chrome / Edge）

> 提交到开发者后台「**What's new / 版本说明**」字段。当前商店线上是 **v1.0.0**，
> **v1.1.0 没有单独发布**，因此这次 v1.2.0 要一次覆盖 1.1.0 + 1.2.0 的全部变化。
> 包路径：`dist/flomo-memo-v1.2.0.zip`；SHA-256 见文末核对表。

## 中文（商店主语言）

```
【本次更新】
· 设置改为覆盖式面板：不再挤压写笔记的区域，flomo 连接 / 标签 / AI 模型 / 支持与反馈四组一屏看全
· 标签可自行配置：默认标签（每次自动带上）+ 候选标签（预填在输入框，按回车才加）
· 标签输入更轻量：跟在已有标签后面的一条下划线，# 前缀，回车即加
· 标题/链接清空后可一键回填
· flomo API 地址默认密文，可点「显示」查看；新增「前往 flomo 获取 API」快捷链接
· 新增「提交反馈」：可唤起邮件，并可选附带诊断日志（本地生成，需你自行附加）
· 新增视频字幕总结：在 B站 / YouTube 视频页可切换「视频」来源，按平台字幕生成带时间戳的主题 / 要点 / 结论
  - 要点里的 [mm:ss] 可点击：当前页就是这个视频时直接跳转，不在该视频页时才新开标签页
  - 长字幕自动分片归并，进度可见；关闭侧边栏后总结继续跑，重开可看到进度和结果
  - 没有字幕轨的视频会明确提示；可把字幕粘到摘要框，再点一次 AI总结
· 修复：设置里配置项保存失败的场景不再误报"已保存"
· 修复：部分网站会拦截输入框粘贴的问题
· 修复：视频站点上在侧边栏输入时可能触发页面快捷键的问题
· 修复：YouTube 等启用 Trusted Types 的站点上侧边栏打不开的问题

【升级必读】
· 标签不再内置默认值。此前自动附加的 #书摘文摘/网页摘录 与 #00-input 会停止自动附加，
  如需要请打开右上角「⚙️ 设置」→「2. 标签」自行填写。
· 视频总结只读取平台已经提供的字幕轨（需要你已登录 B站 / YouTube）；画面里烧录的字幕读不到，
  可手动粘贴字幕。
· 更新后请刷新一下已打开的网页再使用（扩展更新后，已打开页面里跑的还是旧代码）。
```

## English（商店英文 listing 对应）

```
What's new in v1.2.0
· Redesigned settings panel: no longer squeezes the note editor; connection, tags, AI and feedback in one sheet
· Configurable tags: "default" tags are always attached; "candidate" tags are pre-filled and added on Enter
· Lighter tag input: inline underline, "#" prefix, Enter to add
· One-click restore for cleared title/URL
· flomo API address is masked by default (eye toggle), plus a shortcut to fetch it
· New "Send feedback": opens your mail client, with an optional local diagnostics log
· New video caption summary: on Bilibili / YouTube pages, switch the source to Video to build a
  timestamped outline from the platform's caption track
  - [mm:ss] links are clickable: they seek the current player when you are already on that video,
    and open a new tab only when you are not
  - Long captions are chunked automatically with visible progress; closing the panel no longer
    cancels the run - reopen it to see progress and the result
  - Videos without a caption track get a clear message; paste captions into the excerpt box and
    summarize again if you have them
· Fixed: settings save failures no longer report success incorrectly
· Fixed: paste being blocked by some websites
· Fixed: keystrokes in the sidebar triggering page shortcuts on video sites
· Fixed: the panel failing to open on Trusted Types sites such as YouTube

Upgrade notes
· Tags no longer have built-in defaults. The previously auto-attached tags
  (#书摘文摘/网页摘录, #00-input) are no longer added automatically - set them yourself under
  ⚙️ Settings → 2. Tags if you still want them.
· Video summary only reads caption tracks the site already provides (Bilibili / YouTube login
  required). Captions burned into the video image are not read; paste them manually if needed.
· Please refresh already-open tabs after updating.
```

## 提交时逐项核对

| 后台位置 | 操作 |
|---|---|
| Packages | 上传 `dist/flomo-memo-v1.2.0.zip`（SHA-256 见下） |
| Store listing → What's new | 粘贴上面的中文段 |
| 权限 | 本次**未新增任何权限**；不应出现新的权限确认弹窗，若出现说明传错了包 |
| Privacy | 数据申报补上「视频字幕」：仍属于 Website content，只发给用户自己配置的 AI 服务商；`PRIVACY.md` 已同步 |
| Screenshots | 现有 3 张（侧边栏 / 设置 / 浮动工具栏）仍有效；视频总结为新功能，建议补 1 张（可选） |
| Test instructions | 用 `review-notes.md` 第 5.1 节（498 字符，已含视频字幕说明） |
| Submit for review | 提交后不要再改字段，改任何字段都会重新排队 |

### 包校验

| 项 | 值 |
|---|---|
| 文件 | `dist/flomo-memo-v1.2.0.zip` |
| 文件数 | 13 个运行时文件（`manifest.json` 在根目录） |
| 版本 | `1.2.0` |
| SHA-256 | `0ca0f65b1bdead1d60ff0a50cbb4ec5493b4c601aad0b456f1682bd2e615b14b` |
| 包内容抽查 | 含 `scripts/transcript.js`；无 `tests/`、`docs/`、`memory/`、`.DS_Store`、`__MACOSX` |
| 权限 | 与 v1.0.0 完全一致：`activeTab`、`scripting`、`tabs`、`storage` + `<all_urls>` |
| 远程代码 | 无 `eval` / `new Function` / 远程脚本；全部随包分发 |

## 与 v1.1.0 更新说明的关系

`update-notes-v1.1.0.md` 是当时准备但**未发布**的文案，内容已并入本文件；保留它仅作历史记录。
以本文件为准提交。