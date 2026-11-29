# v1.3.0 设计：右键菜单唤起

> 状态：待评审　｜　日期：2026-11-29　｜　对应需求：`docs/优化点-261129.md` 第 6 条（含"不要图 6 那种划词气泡"的明确排除）

---

## 0. 第一性原理

需求表面是"加个右键菜单"，实际问题只有一句：**扩展图标离手指太远**。

用户在网页上读到一段话想记下来，当前路径是「眼睛离开文字 → 鼠标移到浏览器右上角 → 点图标 → 侧边栏出现 → 自己把文字复制粘贴进摘要框」。其中"移动鼠标到工具栏"和"自己复制粘贴"是两次不必要的注意力切换。

右键菜单的价值就是**在鼠标已经所在的位置给出入口，并顺手把选中的文字带进去**。

据此得出三条设计原则：

1. **入口就在鼠标处**：只在右键菜单里加项，不做任何全局浮层
2. **带着上下文进来**：选中文字/链接/图片时，打开侧边栏并预填对应字段 —— 否则右键和点图标的差别就只剩"位置"
3. **绝不做划词气泡**（需求明确排除）：那会在**每一次**选中文字时打断阅读，而右键是用户主动发起的 —— 一个是被动打扰，一个是主动召唤，性质完全不同

---

## 1. 范围

| 编号 | 功能 | 优先级 |
|---|---|---|
| C1 | **唯一菜单项「摘录 flomo」**：页面空白处 / 选中文字 / 链接上均出现 | P0 |
| C2 | 选中文字时：打开侧边栏并把选中的文字填入摘要框 | P0 |
| C3 | 链接上（未选中文字）时：预填链接字段 | P1 |
| C4 | 在 `chrome://` / 商店页等不可注入页面的降级提示 | P0 |

> **只做一个菜单项**（已确认）：菜单里三项会让右键菜单变长、选择成本上升，而用户心智里只有"我要摘录这条"。具体摘录什么由上下文决定，不由用户再选一次。

**不做**：图片右键（图片上传因 Flomo webhook 不支持 Base64 已隐藏）、划词悬浮气泡、快捷键（`commands` 需要单独权限与冲突处理，另议）。

---

## 2. 技术设计

### 2.1 权限

`manifest.json` 的 `permissions` 追加 `"contextMenus"`。

- 该权限**不触发用户可见的权限警告**（安装/更新提示里不会多一行）
- 但仍然是一次 manifest 变更 → 会触发商店重新审核
- 因此**单独发版**（v1.3.0），不与 v1.1.0 / v1.2.0 混在一起，避免审核问题牵连其他功能

### 2.2 菜单创建

在 `background.js` 的 `onInstalled` 中创建（**必须**先 `removeAll`，否则更新时会因 id 重复报错；MV3 Service Worker 休眠后菜单本身会持久化，不需要每次启动重建）：

```js
chrome.runtime.onInstalled.addListener(async () => {
    // ...现有标签 seed 逻辑...

    await chrome.contextMenus.removeAll();
    // 只建一项：在页面空白处、选中文字、链接上都会出现。
    // 摘录什么由上下文决定（有选中就用选中的），不需要让用户再选一次。
    chrome.contextMenus.create({
        id: 'flomo-clip',
        title: '摘录 flomo',
        contexts: ['page', 'selection', 'link']
    }, () => {
        if (chrome.runtime.lastError) {
            console.error('[Flomo BG] 右键菜单创建失败:', chrome.runtime.lastError.message);
        }
    });
});
```

### 2.3 点击处理

复用现有的"注入 + ping 检测"链路，但**必须先把这段抽成函数** —— 现在它内联写在 `chrome.action.onClicked` 里，右键菜单再抄一份就会出现两套注入逻辑（正是 MEMORY 教训 9 踩过的形态）。

```js
// 从 chrome.action.onClicked 中抽出：确保目标标签页已注入正确版本的 content script
async function ensureInjected(tabId) -> { ok: true } | { ok: false, reason }
```

`onClicked` 处理（只处理一个 id，按上下文决定预填内容）：

```js
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (!tab || !tab.id) return;
    if (info.menuItemId !== 'flomo-clip') return;

    const injected = await ensureInjected(tab.id);
    if (!injected.ok) {
        showAlert(injected.reason);   // 复用现有角标提示
        return;
    }

    // 上下文优先级：选中文字 > 链接 > 仅打开
    const payload = { kind: 'page' };
    if (info.selectionText) {
        payload.kind = 'selection';
        payload.text = info.selectionText;
    } else if (info.linkUrl) {
        payload.kind = 'link';
        payload.url = info.linkUrl;
    }

    await chrome.tabs.sendMessage(tab.id, { action: 'openSidebarWith', payload });
});
```

### 2.4 content script 侧

在现有 `onMessage` 监听器中新增分支：

```js
if (request.action === 'openSidebarWith') {
    handleOpenSidebarWith(request.payload);
    return;
}
```

`handleOpenSidebarWith` 语义：

```
1. 若侧边栏未创建 → createSidebar()（会初始化配置、chips、快照）
2. 若当前隐藏 → 显示（等价 toggleSidebar 的展开分支，但不做"再点即关闭"）
3. 按 kind 预填：
   - page:      不做事（标题/链接已在创建时自动填好）
   - selection: 把 text 写入「原文摘要」编辑器（纯文本，转义后 insertHTML）
                标题/链接保持页面值
   - link:      把 url 写入「链接」字段（覆盖页面 URL）
                标题保持页面值（不猜链接标题，避免误导）
4. 预填后触发 input 事件，让自动高度与标签 chips 联动
5. 聚焦到「个人感想」编辑器（用户的下一步通常是写想法，而不是改摘要）
```

预填约束：

| 约束 | 值 | 理由 |
|---|---|---|
| 选中文本上限 | 5000 字符 | 超出部分截断，并提示 `选中内容过长，已截取前 5000 字` |
| 多行选中 | 保留换行（`\n` → `<div>`） | 与现有 `summaryTextarea.innerHTML` 的填充方式一致 |
| 预填位置 | **覆盖**摘要框，不追加 | 追加会与侧边栏里已有内容混在一起，语义不清 |
| 已有未提交内容时 | 直接覆盖前先看是否为空；非空则提示 `摘要已有内容，已覆盖` | 不做弹窗确认（打断感太强） |

### 2.5 不可注入页面的降级

| 页面 | 结果 |
|---|---|
| `chrome://*` / `edge://*` / `about:` | 角标 `!` + title `Chrome 内置页面不支持使用此插件`（复用现有 `showAlert`） |
| Chrome 应用商店 | 同上（Chrome 禁止扩展注入商店页） |
| 页面未加载完成 | 角标 `!` + `请等待页面加载完成后再试`（复用现有判断） |
| 页面里是旧版 content script | 角标 `!` + `页面中是旧版插件代码，请刷新页面后再使用`（复用现有版本比对） |

所有降级文案复用现有 `showAlert` / `resetIcon`，不新增 UI。

---

## 3. 与现有机制的交互

| 机制 | 影响 | 说明 |
|---|---|---|
| `chrome.action.onClicked` | **重构** | 抽出 `ensureInjected()` 后两处共用；行为不变（仍是"点一下开、再点关"） |
| `toggleSidebar` 语义 | **新增旁路** | 右键走"确保打开"，不做 toggle —— 用户从右键进来时侧边栏一定是关的，但若已打开则不应被关掉 |
| Pin 状态 | 不变 | 右键打开不改变 Pin |
| 键盘守卫 `key-blocker.js` | 不变 | 与右键无关 |
| 标签 chips | **联动** | 预填摘要后需触发 chips 的条件标签刷新（`selection` 不改标题/链接，故不触发；`link` 改链接，需触发） |

---

## 4. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 新增 `contextMenus` 权限触发重新审核 | 发版周期变长 | 单独版本，不与功能版本捆绑 |
| 两套注入逻辑并存 | 版本漂移、重复注入 SyntaxError | 强制抽取 `ensureInjected()`，`action.onClicked` 与 `contextMenus.onClicked` 共用 |
| `removeAll` + `create` 竞态 | 菜单偶发缺失 | `onInstalled` 内 `await removeAll()` 后再逐个 create，并在每个 create 里判断 `chrome.runtime.lastError` |
| 选中文本含 HTML/脚本 | XSS 风险（注入到自己 shadow DOM） | 一律走 `textContent` / 转义后再拼 `<div>`，**不做** `innerHTML` 直塞 |
| 选中内容过长 | 撑爆摘要框 | 5000 字硬截断 + 提示 |
| 用户以为右键会"静默保存" | 误以为已存 | 右键只**打开并预填**，提交仍需点「提交到 Flomo」（文案上写"记录"，不写"保存"） |

---

## 5. 验收清单

- [ ] 页面空白处右键 → 菜单里有「摘录 flomo」，且**只有这一项**（不是三项）
- [ ] 点击后：侧边栏从隐藏变为打开；若已打开则保持打开（不被切换成关闭）
- [ ] 选中文字右键 → 同一项「摘录 flomo」；点击后摘要框出现选中的那句话，光标在「个人感想」
- [ ] 选中文字的同时鼠标压在链接上 → 优先把**文字**填入摘要（不是链接）
- [ ] 选中文字含换行 → 摘要框保留分段
- [ ] 选中 6000 字 → 截断为 5000 并提示
- [ ] 选中文字含 `<script>alert(1)</script>` → 作为纯文本显示，不执行
- [ ] 未选中文字、在链接上右键 → 预填链接字段；提交后正文链接为该 URL
- [ ] Chrome 应用商店页右键点击 → 角标提示，不报错
- [ ] `chrome://extensions` 页右键点击 → 角标提示
- [ ] 扩展更新后菜单仍存在（`onInstalled` 重建成功），Console 无 `Cannot create item with duplicate id`
- [ ] 点工具栏图标的行为与 v1.1.0 完全一致（无回归）

---

## 6. 版本与改动面

**v1.3.0**

| 文件 | 动作 |
|---|---|
| `manifest.json` | `permissions` 加 `contextMenus`；version → `1.3.0` |
| `scripts/background.js` | 抽 `ensureInjected()`；`onInstalled` 建菜单；`contextMenus.onClicked` |
| `scripts/content.js` | `onMessage` 加 `openSidebarWith` 分支；`handleOpenSidebarWith()` |

**改动量评估**：约 150 行，是本轮四条需求里最小的一条；风险全部集中在权限与审核，不在代码。