# 商店截图生成工具（一次性，不参与打包）

`build.sh` / `build.ps1` 的白名单里没有 `docs/`，所以这个目录**不会进发布包**，纯粹是留档用的重做入口。

## 为什么截图能当真

截图不是 P 的、也不是画的示意图。流程是：真实 Chrome 打开一个本地构造的演示页 →
按 `background.js` 的真实注入顺序注入 `note-format.js` → `transcript.js` → `ask-ai.js` → `content.js`
→ 通过 `content.js` 自己的 `runtime.onMessage` 通道触发 `toggleSidebar` → 2 倍图实拍。

**只替换两处**：

1. `chrome.*` 扩展运行时（`storage.local` 读写 + `proxyFetch` 返回一个 OpenAI 兼容的 `chat/completions` 响应）；
2. B站 网络接口（`view` → `nav` wbi → `player/wbi/v2` → 字幕 CDN）用 `fixtures.js` 里的本地桩数据。

其余全部走线上代码：Shadow DOM 结构、`SHADOW_STYLE` 配色、字幕分段解析、`linkifyTimestamps`
拼出的可点时间戳、`字幕总结` 来源注、Split Pill 胶囊、「去问 AI」按钮的显隐。

## 跑法

```bash
# 需要本机装 Chrome（脚本用 channel:'chrome' 直接调系统 Chrome）
node docs/store/tools/capture-screenshots.js
```

`playwright-core` 不在项目依赖里。脚本会依次尝试：`PLAYWRIGHT_CORE` 环境变量 → 全局
`playwright-core` → `~/.npm/_npx/*/node_modules/playwright-core`。都没有就先跑一次
`npx -y playwright-core --version` 生成缓存。

输出直接覆盖 `docs/store/assets/screenshots/` 下的 4 张 1280×800 PNG；中间 2 倍图落在
`.raw-2x/`（可随时删）。

## 四张图分别是什么

| 文件 | 内容 | 讲清楚什么 |
|---|---|---|
| `01-sidebar-1280x800.png` | 视频页 | **首图**：AI 总结（带可点时间戳的要点）+ 视频胶囊 + 去问 AI + 标签，一屏看全 |
| `02-article-ai-1280x800.png` | 文章页 | 普通网页的关键词 + 总结，证明不只支持视频 |
| `03-settings-ai-1280x800.png` | AI 设置 Tab | OpenAI 兼容配置 + 启用「去问 AI」与 4 家预设 |
| `04-settings-basic-1280x800.png` | 基础设置 Tab | flomo API（已连接）/ 标签偏好 Chip / 反馈与打赏 |

## 改内容时注意（都是踩过的坑）

- **摘要框 `max-height` 是 260px**。桩数据行数一多，最后一行会被裁一半。`shoot()` 里有
  `scrollHeight <= clientHeight` 的断言，溢出会打 `⚠️ 内容溢出` 警告——看到就别忽略。
- **「AI总结完成！」toast 是插到宿主页 `body` 的 fixed 卡片**，会压住顶栏图标，必须等它自然消失再截。
- **标签输入框会预填候选标签**（`书摘文摘/网页摘录`），直接输入会拼成怪 chip，先 `Cmd/Ctrl+A` 清空。
- **基础设置页天然有 48px 滚动余量**。滚下去会切掉 `flomo API` 的卡片标题行，所以保持 `scrollTop = 0`。
- 商店图有 **Localized screenshots 和 Global screenshots 两个独立必填区**，同一组 4 张要传两遍。

## 每次发版的顺序

1. 改完 UI 先跑本脚本重拍（否则商店图会和实际界面不符）；
2. 人工过一眼 4 张图（尺寸 1280×800、无 alpha、无裁切/滚动条）；
3. 再去后台传 `dist/flomo-memo-v<版本>.zip` + 这组截图。
