# flomo 随记（flomo Memo）

一键将网页内容同步到 Flomo 的 Chrome 浏览器扩展。本扩展为第三方工具，与 flomo 官方无关。

## 功能特性

- 🚀 **一键唤起侧边栏**：点击扩展图标，在当前页面右侧弹出编辑面板
- 📝 **自动获取页面信息**：自动提取当前页面标题和链接
- ✨ **富文本编辑**：支持加粗、无序/有序列表（下划线、高亮因 Flomo 不支持已禁用）
- 🤖 **AI 自动总结**：支持 DeepSeek、硅基流动、Kimi、Qwen 等任意 OpenAI 兼容格式平台
- 🖼️ **图片处理**：编辑器支持图片展示（粘贴上传入口当前隐藏，等待 Flomo 支持）
- 🔒 **配置本地存储**：Webhook 地址和 API Key 均保存在浏览器本地，不上传服务器

## 安装方法

1. 下载本项目代码
2. 打开 Chrome 扩展管理页面（`chrome://extensions/`）
3. 开启右上角"开发者模式"
4. 点击"加载已解压的扩展程序"，选择本项目根目录

## 配置说明

### 1. Flomo Webhook 地址

1. 打开 Flomo 网页版 → 设置 → API 与第三方应用
2. 复制 "Incoming Webhook" 地址
3. 在扩展侧边栏的「设置」中粘贴并保存

### 2. AI 模型配置（用于 AI 总结功能）

在扩展侧边栏的「设置」中配置：

| 配置项 | 说明 | 示例 |
|--------|------|------|
| API Base URL | 大模型 API 的基础地址 | `https://api.deepseek.com` 或 `https://api.siliconflow.cn/v1` |
| 模型名称 | 要调用的模型 ID | `deepseek-chat` / `deepseek-ai/DeepSeek-V3` |
| API Key | 你的 API 密钥 | `sk-xxxxxxxx` |

**各平台配置示例**：

| 平台 | Base URL | 模型示例 |
|------|----------|----------|
| DeepSeek | `https://api.deepseek.com` | `deepseek-chat` |
| 硅基流动 | `https://api.siliconflow.cn/v1` | `deepseek-ai/DeepSeek-V3` |
| Kimi (Moonshot) | `https://api.moonshot.cn` | `moonshot-v1-8k` |
| Qwen (DashScope) | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-turbo` |

> 注意：硅基流动的模型 ID 必须带厂商前缀，如 `deepseek-ai/DeepSeek-V3`，不能简写为 `DeepSeek-V3`。

若使用其他平台，需在 `chrome://extensions` → 扩展详情 → 站点访问权限中手动添加对应域名。

## 打包与上架

```bash
bash build.sh          # macOS / Linux
powershell -ExecutionPolicy Bypass -File build.ps1   # Windows
```

产物：

| 路径 | 用途 |
|------|------|
| `dist/flomo-memo-v1.2.1.zip` | 直接上传 Chrome Web Store / Edge Add-ons |
| `dist/unpacked/` | 在 `chrome://extensions` 里「加载已解压的扩展程序」做验收 |

打包脚本会依次做：manifest 校验（含引用文件、`_locales`、`web_accessible_resources` 是否存在）→ 硬编码密钥扫描 → 白名单收集（`manifest.json` / `scripts` / `images` / `_locales`）→ 压缩。

上架相关的全部材料在 [`docs/store/`](docs/store/README.md)：商店文案（中英）、截图与宣传图、权限说明、审核备注、逐步提交指南。

## 开发者说明

### 配置存放在哪里

扩展的 Webhook 与 AI 配置保存在 `chrome.storage.local`，**不会读取项目目录下的 `.env` 文件**。
Chrome 扩展运行在浏览器沙箱中，没有文件系统访问权限——`.env` 只对 Node 测试脚本有效。
修改配置请在扩展侧边栏的「⚙️ 设置」面板中进行。

## 版本历史

### v1.2.1
- 修复：YouTube 部分视频画面已有字幕，但点「AI总结」偶发获取不到字幕（`api/timedtext` 因缺少动态 `pot` 参数返回 200 空包）的问题
  - 新增仅作用于 YouTube 域名的轻量主世界旁路监听（`scripts/yt-caption-hook.js`），只读复用原生播放器自己合法拉取的字幕响应，不修改请求、不影响 B站 与其它网站
  - 升级 YouTube 字幕 4 层自动回退：旁路缓存直出 → `baseUrl` 直连 → 未开 CC 时按需轻触发播放器加载并立即还原状态 → 已打开转录面板 DOM 兜底
  - 新增 `json3` / `XML (srv3 & srv1)` / `WebVTT` 多格式解析，并修复 SPA 切视频 `videoId` 未校对、签名 query 重编码及 `music.youtube.com` 域名遗漏问题
- 不新增任何扩展权限

### v1.2.0
- 新增视频字幕 AI 总结：B站 视频页自动按字幕总结（多分 P 只总结当前 P），YouTube 为 best-effort
  > B站 字幕需要登录态；拿不到字幕时会明确提示原因，不会拿页面上的标题/评论凑一段错误摘要。
  > 只支持平台提供的**文本字幕轨**；画面里烧录的字幕（视频像素）无法读取，本版不做 OCR/语音转写。
  > YouTube 为 best-effort：能否取到字幕取决于**网络环境**（timedtext 签名与出口 IP 绑定），
  > 实测存在「可用」与「200 + 空 body」两种环境；取不到时明确提示，不做重试、不假装成功。
- 视频页「✍️ 原文摘要」旁新增来源胶囊：显示当前按「视频」还是「文章」总结，点击切换（非视频页不出现）
- 视频要点带 `[mm:ss]` 时间戳，点击可跳转：**当前页就是这个视频时直接拨播放器进度**（不刷新、不新开），
  不在该视频页时才新开标签页；摘要上方标注「据字幕总结 / 据页面文字总结 / 据粘贴内容总结」
- 长字幕自动分片归并：单次 3 万字以内直接总结，超出按 8000 字分片、最多 8 片，并显示 `总结中… (2/5)` 进度
- 关闭侧边栏**不中断**进行中的总结：后台继续跑，重开侧边栏能看到 `总结中… (2/9)` 进度和最终摘要；
  想停止时再点一次「AI总结」按钮即可主动取消（此时它是取消入口，鼠标悬停有提示；开始后 0.8 秒内的连点会被忽略，避免双击误取消）
- 抓不到字幕但摘要框里已粘贴字幕时，会用粘贴内容继续总结（手动兜底）
- 修复：YouTube 等启用 Trusted Types 的站点上侧边栏打不开的问题（`innerHTML` 统一走 TrustedHTML 策略）
- 修复：抓不到字幕时，粘贴进摘要框的**任意长度**内容都能触发兜底总结（旧版误设了 500 字门槛，导致提示让用户粘贴、粘贴后又拒绝）；来源标记改为「据粘贴内容总结」
- 不新增任何扩展权限

### v1.1.0
- 设置改为覆盖式面板：不再挤压写笔记的区域，flomo 连接 / 标签 / AI 模型 / 支持与反馈四组一屏看全
- 新增可配置标签：`默认标签`（每次都会自动带上）与 `候选标签`（预填在标签输入框里，按回车才加上）
  > **升级提示**：标签不再内置默认值。旧版本自动附加的 `#书摘文摘/网页摘录` `#00-input` 会停止自动附加，
  > 需要的话请到设置面板里自行填写（想保持旧行为：两个都填进「默认标签」）。
- 侧边栏新增标签 chips：按配置自动回显，可当场删减、回车追加（带中文输入法守卫）
- flomo API 地址默认密文显示，可点「显示」查看；新增「前往 flomo 获取 API」快捷链接
- 标题/链接被清空后可一键回填（基于打开侧边栏时的页面快照）
- 设置面板新增「提交反馈」（唤起邮件客户端，可复制邮箱兜底）
- 修复：设置里清空某个配置后，下次升级会被默认值重新写回的问题
- 修复：AI 总结 / 提交时若配置缺失，现在会直接打开设置面板并定位到对应字段

### v1.0.0
- 上架商店首个正式版：扩展定名「flomo 随记」（英文：flomo Memo），通过 `_locales` 支持中英文名称
  （商店标题直接取 manifest 的 `name`，改 `_locales/*/messages.json` 的 `appName` 后需重新打包）
- 新增设置面板打赏区（微信/支付宝收款码，图片缺失时自动隐藏）
- 安全自查：全仓库无硬编码 API Key / Webhook Token，商店 zip 仅含运行时文件

### v0.1.4
- 调整：禁用富文本编辑器中的「下划线」和「高亮」按钮（Flomo Webhook 不支持这些格式）
- 调整：下划线 fallback 从斜体改为加粗，确保至少保留强调语义
- 文档：更新 README 和 FUNCTIONAL_DESIGN.md，反映当前富文本格式支持范围

### v0.1.3
- 重构：彻底清理辅助阅读冗余代码
- 升级：AI 总结支持通用 OpenAI 格式多模型配置
- 调整：前端隐藏图片上传入口（Flomo Webhook 暂不支持 Base64 图片）
- 修复：`htmlToMarkdown` 段落分隔问题，确保文本与块元素正确换行
- 修复：高亮/下划线 fallback 到标准 Markdown（Flomo 不支持 `==高亮==` 和 `<u>` 标签）

### v0.1.2
- 修复提交后侧边栏无法关闭的问题
- 修复 Flomo 内容格式渲染不完整的问题
- 添加 `content_type: "markdown"` 参数确保格式正确解析
