# v1.2.0 商店更新说明（Chrome / Edge）

> 提交到开发者后台「**What's new / 版本说明**」字段。
> 前置版本：**v1.1.0 已上架**（设置面板 / 标签 chips / 标题链接回填 / 提交反馈 + 诊断日志），
> 因此本说明**只写 1.2.0 的新增内容**，不重复 1.1.0 已有功能。
> 包路径：`dist/flomo-memo-v1.2.0.zip`；SHA-256 见文末核对表。

## 中文（商店主语言）

```
【本次更新】视频字幕 AI 总结
· 在 B站 / YouTube 视频页，「✍️ 原文摘要」旁新增来源胶囊，可在「视频 / 文章」之间切换
  - 默认按视频字幕总结，得到「主题 / 要点 / 结论」，不再是页面上的标题、简介和评论
  - 非视频页不出现这个胶囊，行为与上一版完全一致
· 要点里的 [mm:ss] 可以点击跳转
  - 当前页就是这个视频：直接在播放器里跳过去，不刷新、不新开页面
  - 不在该视频页：才新开标签页
· 长视频自动分片归并：1 小时内单次完成，更长的自动切分并显示「总结中… (2/9)」进度
· 关闭侧边栏不再中断总结：后台继续跑，重新打开能看到进度和结果
  - 想停止时，总结中再点一次「AI总结」按钮即可取消（悬停有提示）
· 摘要上方会标注内容来源：「据字幕总结 / 据页面文字总结 / 据粘贴内容总结」
· 没有字幕轨的视频会明确说明原因；也可以把字幕粘贴到摘要框，再点一次 AI总结
· 修复：YouTube 等启用 Trusted Types 的站点上，侧边栏打不开的问题
· 本次未新增任何权限

【使用提示】
· 视频字幕来自平台已提供的字幕轨，需要你已登录 B站 / YouTube
· 画面里烧录的字幕（属于视频画面本身）无法读取，可手动粘贴字幕
· YouTube 能否取到字幕取决于你的网络环境；取不到时会明确提示，不会给出错误摘要
· 更新后请刷新一下已打开的网页再使用（扩展更新后，已打开页面里跑的还是旧代码）
```

## English（商店英文 listing 对应）

```
What's new in v1.2.0 - AI summary for video captions
· On Bilibili / YouTube video pages, a new source toggle next to the excerpt field lets you
  switch between "Video" and "Article"
  - "Video" (the default) summarizes the video's caption track into topic / key points /
    conclusion, instead of the page's title, description and comments
  - The toggle only appears on supported video pages; everywhere else the behaviour is unchanged
· [mm:ss] timecodes in the result are clickable
  - If the current tab is already on that video, the player jumps to that position in place
  - Otherwise the link opens in a new tab
· Long videos are chunked automatically: under an hour runs in a single request, longer ones
  split with visible progress such as "总结中… (2/9)"
· Closing the side panel no longer cancels a running summary - reopen it to see progress and the
  result. To stop it, click the "AI summary" button again while it runs (hover shows a hint)
· The summary is labelled with its source: from captions / from page text / from pasted text
· Videos without a caption track get a clear explanation; you can paste captions into the excerpt
  field and summarize again
· Fixed: the side panel failed to open on Trusted Types sites such as YouTube
· No new permissions

Notes
· Captions come from the track the site already provides; you need to be logged in to
  Bilibili / YouTube
· Captions burned into the video image cannot be read; paste them manually if you need them
· Whether YouTube captions can be fetched depends on your network; when it fails you get a clear
  message instead of a wrong summary
· Please refresh already-open tabs after updating
```

## 提交时逐项核对

| 后台位置 | 操作 |
|---|---|
| Packages | 上传 `dist/flomo-memo-v1.2.0.zip`（SHA-256 见下） |
| Store listing → What's new | 粘贴上面的中文段 |
| 权限 | 本次**未新增任何权限**；不应出现新的权限确认弹窗，若出现说明传错了包 |
| Privacy | 数据申报不新增类别：字幕仍归 Website content，只发给用户自己配置的 AI 服务商 |
| Screenshots | 已随 v1.3.0 新 UI 全套重拍 4 张（见 `docs/store/README.md` 素材表），Localized 与 Global 两处都要传 |
| Test instructions | 用 `review-notes.md` 第 5.1 节（498 字符，已含视频字幕说明） |
| Submit for review | 提交后不要再改字段，改任何字段都会重新排队 |

### 包校验

| 项 | 值 |
|---|---|
| 文件 | `dist/flomo-memo-v1.2.0.zip` |
| 文件数 | 13 个运行时文件（`manifest.json` 在根目录） |
| 版本 | `1.2.0` |
| SHA-256 | `0ca0f65b1bdead1d60ff0a50cbb4ec5493b4c601aad0b456f1682bd2e615b14b` |
| 包内容抽查 | 含 `scripts/transcript.js` 与 `scripts/note-format.js`；无 `tests/`、`docs/`、`memory/`、`.DS_Store`、`__MACOSX` |
| 权限 | 与 v1.1.0 完全一致：`activeTab`、`scripting`、`tabs`、`storage` + `<all_urls>` |
| 远程代码 | 无 `eval` / `new Function` / 远程脚本；全部随包分发 |

## v1.1.0 功能基线（确认已包含，本文不重复描述）

v1.2.0 是在 v1.1.0 之上叠加，以下功能仍在，无需在 What's new 里重复：

- 覆盖式设置面板（flomo 连接 / 标签 / AI 模型 / 支持与反馈）
- 标签 chips：默认标签（每次自动带上）+ 候选标签（预填，回车才加）
- 标题 / 链接清空后一键回填
- flomo API 地址密文显示 + 一键前往获取
- 提交反馈（唤起邮件 / 复制邮箱）+ 可选附带本地诊断日志
- 修复：粘贴被部分网站拦截；视频站点上输入触发页面快捷键

> 历史文案 `update-notes-v1.1.0.md` 是当时给 v1.1.0 用的，已随 1.1.0 上架生效，保留作记录。