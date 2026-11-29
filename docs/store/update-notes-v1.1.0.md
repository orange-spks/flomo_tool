# v1.1.0 商店更新说明（待填）

> 提交到 Chrome Web Store 开发者后台时，粘到「**What's new / 版本说明**」字段。
> 该字段只对已安装用户可见（更新日志），也用于审核人员快速了解本次改动。

## 中文（商店主语言）

```
【本次更新】
· 设置改为覆盖式面板：不再挤压写笔记的区域，四组设置一屏看全
· 标签可自行配置：默认标签（每次自动带上）+ 候选标签（预填在输入框，按回车才加）
· 标签输入更轻量：跟在已有标签后面的一条下划线，# 前缀，回车即加
· 标题/链接清空后可一键回填
· flomo API 地址默认密文，可点「显示」查看；新增「前往 flomo 获取 API」快捷链接
· 新增「提交反馈」：可唤起邮件，并可选附带诊断日志（本地生成，需你自行附加）
· 修复：设置里配置项保存失败的场景不再误报"已保存"
· 修复：部分网站会拦截输入框粘贴的问题
· 修复：视频站点上在侧边栏输入时可能触发页面快捷键的问题

【升级必读】
· 标签不再内置默认值。此前自动附加的 #书摘文摘/网页摘录 与 #00-input 会停止自动附加，
  如需要请打开右上角「⚙️ 设置」→「2. 标签」自行填写。
· 更新后请刷新一下已打开的网页再使用（扩展更新后，已打开页面里跑的还是旧代码）。
```

## English（商店英文 listing 对应）

```
What's new in v1.1.0
· Redesigned settings panel: no longer squeezes the note editor
· Configurable tags: "default" tags are always attached; "candidate" tags are pre-filled
  in the tag input and added only when you press Enter
· Lighter tag input: an inline underline that follows existing tags, "#" prefix, Enter to add
· One-click restore for cleared title/URL
· The flomo API address is masked by default (eye toggle), plus a shortcut to fetch it
· New "Send feedback": opens your mail client, with an optional local diagnostics log
· Fixed: settings save failures no longer report success incorrectly
· Fixed: paste being blocked by some websites
· Fixed: keystrokes in the sidebar triggering page shortcuts on video sites

Upgrade notes
· Tags no longer have built-in defaults. The previously auto-attached tags
  (#书摘文摘/网页摘录, #00-input) are no longer added automatically — set them yourself under
  ⚙️ Settings → 2. Tags if you still want them.
· Please refresh any already-open tabs after updating.
```

## 提交时逐项核对

| 后台位置 | 操作 |
|---|---|
| Packages | 上传 `dist/flomo-memo-v1.1.0.zip`（SHA-256 `33a946832c930cd49aa6b6f547347b1735655abb4ca437c6d80a94719ac2c894`） |
| Store listing → What's new | 粘贴上面的中文段 |
| 权限 | 本次**未新增任何权限**，不该出现权限确认弹窗；若出现说明传错了包 |
| Privacy | 隐私政策无实质变化（新增诊断日志已写入 `PRIVACY.md`），如后台要求重新确认，勾选保持不变 |
| Screenshots | 可选更新：设置面板与标签区外观已变，建议换 1–2 张新截图；不换也能提交 |
| Submit for review | 提交后不可再改字段，改任何字段都会重新排队 |
