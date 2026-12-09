# Chrome Web Store 提交清单（v1.0.0）

> **版本提醒（2026-11-30）**：当前提交版本为 **v1.2.0**。本文的字段与流程仍适用；
> 把 `dist/flomo-memo-v1.0.0.zip` 替换为 `dist/flomo-memo-v1.2.0.zip`，
> 「What's new」粘贴 `update-notes-v1.2.0.md`，权限与隐私部分的视频字幕补充见 `review-notes.md`。
> 这份是**对着后台逐字段照抄**用的，比 `submit-guide.md` 第 4 节更细。
> 文案正文在 `listing-zh.md` / `listing-en.md`，权限说明在 `review-notes.md`，本文只写「Chrome 特有的坑 + 每个框填什么」。
> 后台地址：<https://chrome.google.com/webstore/devconsole>

---

## 0. 先看结论

包没问题，剩下的阻力全在**账号和表单**这一层：

- 安装包已用 Chrome 157 自带的打包器（`--pack-extension`）验过，退出码 0，无 manifest 报错 → 上传不会被「包结构」卡住
- 但 Chrome 有三件事和 Edge 完全不同：**名字不能后台改**、**账号必须开两步验证**、**多一步 Trader 身份申报**
- 所以顺序建议：先花 10 分钟把账号那三道门过了（注册费 / 2FA / Trader），再传包。反过来做会卡在最后一步重新排队

---

## 注册开发者账号（第 0 步，$5 一次性，必须你先做）

> 没有这一步，后台连「Add new item」都不会给你。整个过程 5–10 分钟，卡点通常只有一个：**付不了款**。

### 准备 4 样东西

| 东西 | 说明 |
|------|------|
| Google 账号 | 建议**单独注册一个**给扩展用，别用主账号。理由：这个账号就是「发行商身份」，被风控会连带扩展下架，而且 $5 是绑账号的，换账号要重交 |
| 两步验证 | 必须开，否则最后一步 Submit 点不动。需要你的手机 |
| 能付美元的卡 | Visa / Mastercard 双币卡、或银联+visa 双标卡。单标银联卡 / Google Play 余额**不行** |
| 公开联系邮箱 | 会显示在商店页，介意就用一个专用邮箱（可以和 Google 账号同域，也可以是别的） |

### 8 步操作

1. 打开 <https://chrome.google.com/webstore/devconsole>，用那个 Google 账号登录
2. 首次进入会提示要注册开发者 → 点 **Register**（或 "Pay registration fee"）
3. 同意 **Developer Agreement**（开发者协议），勾选后继续
4. 填 **Publisher name（发行商名称）**——会公开显示在商店页，建议和扩展品牌一致，
   比如 `flomo 随记` 或 `orange-spks`。❌ 别填「flomo 官方」「flomo 团队」这类会被判冒用
5. 填 **联系邮箱** → 去邮箱点验证链接（一般 1 分钟内到，翻一下垃圾箱）
6. 付款页填卡号、有效期、CVV、**账单地址**（要和卡登记的地址一致，否则容易失败）
7. 支付成功 → 自动回到后台，能看到 Item 列表（此时是空的）
8. 若提示还需要两步验证 → 跳 <https://myaccount.google.com/security> 开启，回来再继续

### 付款失败怎么办（国内最常见）

| 现象 | 原因 | 处理 |
|------|------|------|
| `Your transaction was declined` | 卡不支持境外支付 / 未开 3D 验证 | 换一张双币卡；打电话给发卡行开「境外线上支付」 |
| `Billing address does not match` | 账单地址和卡登记地址不一致 | 按卡的账单地址逐字填（英文/拼音都行，但要一致） |
| 页面转圈后回到原页 | 网络中断，请求没发出去 | 换网络重试；**确认卡里没被重复扣款再重试** |
| 提示账号不符合条件 | 用的是 Google Workspace 账号（管理员受限） | 换个人 Gmail |

> $5 是**一次性、不可退**，同一个账号以后发版、上第 2 个扩展都不再收费。
> 一个开发者账号的扩展数量有上限（约 20 个），本项目远远用不到。

### 注册完你会看到什么

后台左侧是 **Items**（空列表）、**Account**（账号信息、可改发行商名称）、
右侧是 **"New item"** 按钮 —— 到这一步就可以按第 3 节往下走了。

### ⚠️ 注册后先改 2 处，再动 Trader 声明

第一次进 **Settings**，有三块内容都在同一页，顺序错了要来回滚：

| 位置 | 默认值 | 必须做什么 |
|------|--------|------------|
| Profile → **Publisher display name** | 你的 Gmail 地址 | **改成 `flomo 随记` 或 `orange-spks`**。右侧灰字写明「may be shown on your public store listing」——不改的话商店页上你叫一串邮箱 |
| Profile → **Add contact email** | 空 | 加一个邮箱并**点邮件里的验证链接**，否则后面提交可能被拦 |
| **Trader declaration** | 未选，进页面会弹窗强制选 | 见 2.4，个人开发者选 `This is a non-trader account` → Save |

建议顺序：改显示名 → 加邮箱验证 → 最后选 Trader 并 Save（保存后布局会重排，先做别的更顺）。

选完 non-trader 后，页面下方的 **Address** 区块通常不再强制必填 —— 它不是必需的就不填，
因为这一栏是**会公开印在商品详情页上**的。若它仍强制要求，填城市级地址即可。

---

## 1. 我这边已经跑完的硬校验（2026-11-04 23:03 改名后复验）

| 检查项 | 方法 | 结果 |
|--------|------|------|
| manifest 能否被 Chrome 接受 | `chrome --pack-extension=dist/unpacked` | ✅ 退出码 0，生成 crx |
| zip 是不是「旧包」 | 逐文件 sha256 对比源码 | ✅ manifest / background / content / key-blocker / 两个 messages.json 全一致 |
| 商店标题解析结果 | 读 zip 内 `_locales/zh_CN/messages.json` | ✅ `flomo 随记`（8 字符 ≤ 45） |
| 有没有远程代码 | 扫 `eval(` / `new Function` / `importScripts` | ✅ 一个都没有（所以 Remote code 敢填 No） |
| 网络出口 | 扫全部 `fetch(` 和 http 地址 | ✅ 只有 background 的 `proxyFetch` 一处；地址仅 flomo / 4 家 AI 域名 |
| 读历史 / Cookie / 其他标签页 | 扫 `chrome.history` / `cookies` / `webRequest` | ✅ 无 |
| zip 根目录结构 | `unzip -l` | ✅ `manifest.json` 在根，无 `__MACOSX`、`.DS_Store`、`._*` |
| 图标尺寸 | `sips` | ✅ 16/48/128 全对 |
| 商店 Logo | `sips` | ✅ 300×300 |
| 小宣传图 | `sips` | ✅ 440×280 |
| 大宣传图 | `sips` | ✅ 1400×560 |
| 截图 | `sips` | ✅ 4 张，均 1280×800（Chrome 接受 1280×800 或 640×400） |
| 隐私政策链接 | `curl -L` | ✅ HTTP 200 |
| 中文短说明长度 | 计数 | ✅ 58 / 132 |
| 中文详细说明长度 | 计数 | ✅ 1376 字符（Chrome 上限 16000） |
| 英文短说明长度 | 计数 | ✅ 79 / 132 |
| 英文详细说明长度 | 计数 | ✅ 2324 字符 |
| 包体积 | `ls -lh` | 178 KB（上限 2 GB，无压力） |

一句话：**包可以原样往上传，不用再改。**

---

## 2. Chrome 和 Edge 不一样的 5 件事（看完能少被拒一轮）

### 2.1 商店里显示的名字来自 manifest（已定案：`flomo 随记`）

Chrome Web Store **没有**让你单独填「商品名」的地方。商店页标题 = `manifest.json` 的 `name`，
而本包用的是 `__MSG_appName__`，最终值来自 `_locales/zh_CN/messages.json`：

```
flomo 随记        ← 2026-11-04 已从「flomo_随记」改成这个，包已重打（sha256 已核对）
```

要点：

- 之前是 `flomo_随记`，那个下划线在商店页上看着像没填完的占位符，已去掉
- 想在商店里改标题，**只能**改 `appName` → `bash build.sh` → 重新上传 zip；
  后台的文案（Short/Long description）怎么改都不影响标题
- 英文区同理：`_locales/en/messages.json` 的 `appName` = `flomo Memo`
- 长名「flomo 随记 · 网页剪藏助手」在 Chrome 无处可填，不用再维护

> ⚠️ 「后台没有可编辑的商品名框」这条本机网络打不开 `developer.chrome.com` 无法直接引用官方文档，
> 是凭经验写的。你打开后台时可以顺手确认：Store listing 页顶部那个产品名如果是灰色的只读状态，
> 就说明标题确实只由 manifest 决定。

### 2.2 账号必须先开两步验证

Chrome 要求开发者账号开启 2FA，否则「Submit for review」点了没反应或直接驳回。
入口：<https://myaccount.google.com/security> → 「两步验证」。需要你的手机号。

### 2.3 5 美元是一次性的，绑在 Google 账号上

- 只交一次，之后发版不再收费；用户下载永久免费
- 需要外币卡（Visa / Mastercard；部分银联可用）
- 同一个账号再上第二个扩展不需要再交
- 不交钱**连草稿都存不了**，所以这一步必须在传包之前

### 2.4 Trader / Non-trader（欧盟 DSA）——Chrome 比 Edge 多出来的一步

在 **Distribution** 标签页，Chrome 会问你在欧盟《数字服务法》下的身份：

| 选项 | 后果 | 适合谁 |
|------|------|--------|
| **Non-trader（非交易者）** | 扩展**在欧盟区不可见**，但你不用提交身份/地址验证，立刻能发布 | 个人开发者、只做中文圈分发 → **建议选这个** |
| **Trader（交易者）** | 全球可见（含欧盟），但需要填写真实姓名/地址并接受 Chrome 的商户验证，验证可能要几天 | 想覆盖欧洲用户、有正式主体 |

这套东西是为了合规，不影响功能。**选完不能随便来回切**，切了要重新验证，所以第一次就选对。

> 收到打赏算不算「交易者」？Chrome 的口径是「以商业目的向欧盟消费者提供商品/服务」。
> 扩展免费 + 自愿打赏，个人开发者申报 Non-trader 是常见做法；若你想彻底稳妥，也可以选 Trader 并填地址。

### 2.5 权限说明是按 manifest 逐条列的，审核员会对着代码看

`Build → Privacy` 页会**自动列出**你 manifest 里的每一条权限，每条一个必填输入框。
本包会问到 5 项：`activeTab`、`scripting`、`tabs`、`storage`、`<all_urls>` 主机权限，
外加 `content_scripts` 的 `<all_urls>`（就是 `key-blocker.js`）。

对应英文原文已按条目写在 `review-notes.md` 第 2 节，**一条一条对号入座**，别整段粘到某一个框里。

`tabs` 那条要特别说明：审核员会看代码确认「你是不是真的只用它读当前标签页 URL」。
本包 `background.js` 里确实只在 `chrome.tabs.onUpdated` 和 `chrome.tabs.get` 里读了 `tab.url`，
没有列历史、没有遍历标签页 → 说明和代码是对得上的，照粘即可。

---

## 3. 操作顺序（10 步，约 20 分钟 + 等审核）

1. 打开 <https://chrome.google.com/webstore/devconsole>，用 Google 账号登录
2. 首次进入：注册开发者 → 填开发者名称 + 联系邮箱 + **公开联系地址**（会公开展示，介意就填办公地址/城市级即可）
3. 支付 5 美元注册费
4. 确认两步验证已开（2.2）
5. 回后台 → **Add new item**（或 "New item"）→ 上传 `dist/flomo-memo-v1.0.0.zip`
   - ⚠️ 只建**一个 item**。重复点 Add new item 会生成两条独立记录，两条都会进审核，商店里会出现两个一样的扩展
6. 左侧 **Build → Store listing**：填文案与图片（第 4.1 节）
   - 这一页最容易被漏掉的是 **Global screenshots**：它和 Localized screenshots 是两个独立的必填区，同一组图要传两遍
7. 左侧 **Build → Privacy**：单一用途 + 每条权限说明 + 数据申报（第 4.2 节）
8. 左侧 **Build → Distribution**：可见性、地区、Trader 身份（第 4.3 节）
9. 左侧 **Access → Test instructions**：审核备注（第 4.4 节，新 UI 里备注落在这一页，不再是提交弹窗）
10. 右上 **Submit for review**（四个必填区没填全时它是灰的，鼠标悬停会提示还差什么）
11. 状态变 `Pending review` / `In review`，等 1–3 天（`<all_urls>` 大概率领人工复核，拖到 1–2 周也正常）

---

## 4. 后台逐字段对照（Build / Access 两组）

> 新版后台的左侧导航分三组：**Build**（Status / Package / Store listing / Privacy / Distribution）、
> **Access**（Test instructions）、**Analytics**。带 `*` 的是必填，缺一个 Submit 就是灰的。

### 4.1 Build → Store listing

按页面从上到下的顺序：

| 位置 | 字段 | 填什么 | 备注 |
|------|------|--------|------|
| 顶部 | Current editing language | `Chinese (China) – zh-CN (default)` | 保持默认，不要切 |
| Product details | Title from package | `flomo 随记` | **只读**，来自 manifest。切到英文界面会显示 `flomo Memo`，那是 en 语言包，正常 |
| Product details | Summary from package | `一键摘录网页内容，AI 自动总结，同步到 flomo 笔记`（29 字符） | **只读**，取 manifest 的 `description`，想改只能改 manifest 重新打包 |
| Product details | **Description \*** | `listing-zh.md` 第 3 节（1376 字符） | 预填的就是上面那句 29 字符的简介，**必须整段替换**。上限 16,000 |
| Product details | **Category \*** | `Productivity`（生产力） | 实测默认给的是 `Tools`，如果有 Productivity 就改过去；没有就留 Tools |
| Graphic assets | **Store icon \*** | `docs/store/assets/store-icon-128x128.png` | 128×128，已压成 24-bit 无 alpha（原 `images/icon128.png` 带 alpha） |
| Localized assets | Localized promo video | 留空 | 可选，要 YouTube 链接 |
| Localized assets | **Localized screenshots \*** | `01` / `02` / `03` / `04` 四张 | 至少 1 张，上限 5；1280×800 已确认无 alpha |
| Global assets | Global promo video | 留空 | 可选 |
| Global assets | **Global screenshots \*** | **同一组 4 张，再传一次** | ⚠️ 和上面是两个独立必填区，漏传 Submit 点不动 |
| Global assets | Small promo tile（440×280 Canvas） | `promo-440x280.png` | 无 `*`，可选，有就传 |
| Global assets | Marquee promo tile（1400×560 Canvas） | `promo-1400x560.png` | 无 `*`，可选 |
| Additional fields | Official URL | `None` | 我们没有做过 Google Search Console 验证，留空 |
| Additional fields | Homepage URL | `https://github.com/orange-spks/flomo_tool` | 上限 2048 字符，够 |
| Additional fields | Support URL | `https://github.com/orange-spks/flomo_tool/issues` | — |
| Additional fields | Mature content | **关**（默认） | 不要打开，开了会在部分地区被隐藏 |
| 底部 | Item support → Visibility | 见 4.3 | 这里的链接只是跳去 Distribution 改可见性 |

> **Localized 和 Global 的区别**：Localized = 只给当前编辑语言（zh-CN）用；Global = 其它所有语言的兜底。
> 因为包里带了 `_locales/en`，后台会出现英文语言行，那几行可以留空不管，**不影响审核**——
> 但 Global assets 是兜底，两个都带 `*`，所以图得传两遍。

> 关于「短说明从哪来」：后台**没有**单独的短说明输入框，商店标题下那句小字就是
> `Summary from package`，取 manifest 的 `description`。`Description` 那个大框是详细说明，两者不是一回事。

### 4.2 Build → Privacy（最容易填错的一页）

| 区块 | 字段（按页面顺序） | 填什么 |
|------|--------------------|--------|
| Single purpose | Single purpose description `*` | `review-notes.md` 第 1 节（523 字符，已含 key-blocker 那句） |
| Permission justification | activeTab justification `*` | 第 2.1 节 |
| Permission justification | scripting justification `*` | 第 2.2 节 |
| Permission justification | tabs justification `*` | 第 2.3 节 |
| Permission justification | storage justification `*` | 第 2.4 节 |
| Permission justification | Host permission justification `*` | 第 **2.5 节合并版**（731 字符，已含 content script 用途） |
| Remote code | Are you using remote code? | **必须改选 `No, I am not using remote code`** ⚠️ 默认勾的是 `Yes`，勾 `Yes` 还会逼你多填一段 Justification |
| Data usage | 勾选项 | Website content ✅ / Authentication information ✅ / Web history ✅，其余全不勾 |
| Data usage | 三条 certification | 三条全勾（不勾不让提交） |
| Privacy policy | Privacy policy URL `*` | `https://github.com/orange-spks/flomo_tool/blob/main/PRIVACY.md` |

> ⚠️ 这一页只有 **5 个** justification 框，**没有**给 content script 单独留位置。所以
> `key-blocker.js` 的说明已经拆成两处：一句进 Single purpose，`<all_urls>` 用途并进 Host permission。
> `review-notes.md` 第 2.6 节那段完整版**留作备查**（审核员回信追问时再发）。

> 为什么 `Web history` 要勾：扩展会读当前标签页 URL 来填笔记里的原文链接。
> 审核员对照代码看得到 `tab.url` 的读取，漏勾反而算「申报不实」。

> ⚠️ **最常见的卡点：三条 certification 没勾。** 症状是点 Submit 弹出
> 「Unable to publish — To publish your item, you must certify that your data usage complies with
> our Developer Program Policies. You can certify this on the Privacy practices tab」。
> 上面那些说明框、数据勾选、隐私政策 URL 全填了也没用——**必须把 Data usage 最下面那三条
> "I certify that the following disclosures are true" 全部勾上，再点右上 Save draft**，
> Submit 才会变蓝。

### 4.3 Build → Distribution

| 字段 | 填什么 |
|------|--------|
| Payments | `Free of charge`（默认已选，**别选 Contains in-app purchases**——打赏收款码不是应用内购买） |
| Visibility | `Public` |
| Visibility 下面那个 `None` 下拉 | 它是 `Private` 模式的受测者 Google Group，选 Public 时无效，忽略 |
| Distribution（地区列表） | `All regions` 已勾，保持；下面国家列表会跟着全勾，不用逐个点 |
| Trader status | **不在这页**，已经在你账号的 Settings 里声明过（Non-trader），见 2.4 |

### 4.4 Access → Test instructions（审核备注的新位置）

新版后台把审核备注从「提交弹窗」挪到了 **Access → Test instructions**，这一页只有两个区：

| 字段 | 填什么 |
|------|--------|
| Credentials → Username / Password | **留空**（本扩展没有账号体系，也不用登录） |
| Additional instructions | **上限 500 字符**，粘 `review-notes.md` 第 **5.1 节短版**（479 字符） |

这段是**降低人工复核成本的关键**：写明「AI 和提交都需要用户自己的密钥，这是设计如此」，
否则审核员试不出效果，容易以「功能不可用」驳回。

> `review-notes.md` 第 5.2 节的长版（HOW TO TEST 那一大段）不要往这里粘——500 字符塞不下。
> 长版留着：Edge 的 Notes for certification 没有这么严的限制，或者以后 Chrome 回信追问时用。
> 填完记得点 **Save changes**，不保存直接去点 Submit 会丢。

### 4.5 点 Submit 后弹的「Publishing will be delayed」= 正常，直接继续

提交时会弹一个 **Broad Host Permissions** 警告，大意是「你的扩展可能进深度审核，发布可能延迟」，
并建议改用 `activeTab` 或把 host 收窄到具体站点。这不是错误、不是拒绝，**点右下 `Submit for review` 直接过**。

不处理它的理由：

- 摘录必须能在任意网页进行，`activeTab` 覆盖不了 `content_scripts` 里那个常驻的 `key-blocker.js`
- AI 端点由用户自己填（DeepSeek / 硅基流动 / Kimi / Qwen / 自建网关），没办法写成固定白名单
- `manifest.json` 里其实**已经带 `activeTab`**，警告是通用模板，不是针对漏配

什么时候才值得回头改：

| 触发条件 | 收敛方案 |
|----------|----------|
| 审核拖过 2 周仍无结论 | 把 AI 域名改成 `optional_host_permissions`，用户填 Base URL 时申请该域名 |
| 被明确点名 Broad Host Permissions 驳回 | 把 `key-blocker.js` 改成点击图标后随 `content.js` 一起注入，去掉静态 content script 的 `<all_urls>` |

两种都要重新打包 + 真机重测，是「被卡之后的牌」，不是提交前该主动做的。

---

## 5. 提交之后会发生什么

| 状态 | 含义 | 该做什么 |
|------|------|----------|
| Pending review | 排队中 | 等，别重复提交 |
| In review | 人工在看 | 等；新增提交会重排队 |
| Published / In the Store | 上线 | 拿商店链接（`chromewebstore.google.com/detail/<id>`） |
| Rejected | 写明违反的政策条款 + 申诉入口 | 按第 6 节改，重新提交**不额外收费** |
| Removed | 已上线后被下架 | 同上，先看清具体条款 |

被拒≠封号。Chrome 的驳回信息通常带政策编号（如「Purple Potassium」「Red Potassium」这类代号），
点「Appeal」可以申诉，也可以在改完后重新提交。

---

## 6. 被拒的话，对照这张表改

| 可能的驳回理由 | 真实原因 | 改法 | 要不要重新打包 |
|----------------|----------|------|----------------|
| 名称含他人商标（`flomo`） | 政策里的「冒用 / 商标」 | 把 `appName` 改成 `随记 · 网页剪藏助手`，描述里保留「兼容 flomo」 | **要**（改名只能改 manifest） |
| `<all_urls>` 权限过宽 / 用途不明 | 权限说明太笼统 | 换成第 2.5 节原文，明确写「点击后才注入」+「用户自己配的 AI 端点」 | 不要 |
| 功能无法验证 / 看起来不可用 | 审核员没有 key，点「AI总结」只看到报错 | 用第 5 节备注说明「需要用户自己的密钥」；必要时补一段 GIF | 不要 |
| 远程代码 | 误判 | 指出包内无 eval/new Function，可提供源码包 | 不要 |
| key-blocker 像键盘记录 | 静态 content script 命中「全站键盘监听」特征 | 用第 2.6 节原文；仍被卡就改成「点击图标后才注入」（需改代码） | **要** |
| 隐私政策链接打不开 | GitHub 页面被墙 / 审核在境外访问正常 | 换 GitHub Pages：`https://orange-spks.github.io/flomo_tool/` | 不要 |
| 单一用途不清 | 描述里塞了太多卖点 | 只保留「摘录→发到 flomo」一条主线 | 不要 |

---

## 7. 其他可选优化（改名已完成，剩 2 项）

都不做也能交，做了能降低人工复核的摩擦。**每一项都要重新 `bash build.sh` 换包**，所以要么现在一起改，要么等上架后再改。

1. ~~改名字~~ —— **已完成（2026-11-04）**：`flomo_随记` → `flomo 随记`，包已重打、sha256 已核对、Chrome 打包器复验通过
2. **清掉 manifest 里冗余的 host_permissions**：`<all_urls>` 已经覆盖了后面 4 个 AI 域名，
   留着不算违规，但审核员可能顺手提一句「权限写得不够干净」
3. **英文区文案**：现在不填也能过；想覆盖海外用户再补 `listing-en.md`

> 版本号说明：v1.0.0 目前**还没在任何商店上线**，所以改了包不用 bump 版本号，两个商店都还能收 1.0.0。
> 一旦线上有了已发布版本，之后再改包就必须先改 `manifest.json` 的 `version`（如 1.0.1），
> 否则商店会拒收「版本号不高于线上」的包。

---

## 8. 自检命令（以后每次发版都跑一遍）

```bash
bash build.sh                                    # 出包 + 密钥扫描
unzip -l dist/flomo-memo-v1.0.0.zip | head -20    # 根目录有 manifest.json 就对了
unzip -l dist/flomo-memo-v1.0.0.zip | grep -E "__MACOSX|\.DS_Store"   # 应该没输出
sips -g pixelWidth -g pixelHeight images/icon128.png                  # 128 128
```
