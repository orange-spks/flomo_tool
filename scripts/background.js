// 内容脚本版本号：content.js 更新时需同步 bump，
// 与 content.js 中 window.__flomoContentScriptVersion 保持一致。
// 注入状态不再用内存记录（Service Worker 休眠即丢失），改为点击时 ping 检测。
const CONTENT_SCRIPT_VERSION = '2026-11-29-v2';

// ========== 标签默认值的初始化 ==========
// 关键：用 TAGS_SEEDED 标记"是否已初始化"，而不是用"key 是否存在"来判断。
// 否则用户清空默认标签（key 被 remove）后，下次扩展升级会再次命中 seed 条件，
// 把默认标签悄悄写回去，覆盖用户的显式选择。
// 这样存量用户升级后拿到的就是旧版硬编码值，行为零变化。
//
// 这三个 storage key 的字符串值必须与 content.js 中的定义逐字一致。
// background 是 module、content 是注入脚本，两者无法共享模块，只能靠约定。
// 另外：读取侧必须把"key 缺失"当成空值（stored[key] || ''），
// 绝对不能用 "|| 默认值" 兜底——否则用户清空标签后默认值会被重新显示，TAGS_SEEDED 就白设了。
const TAG_DEFAULT_STORAGE_KEY = 'TAG_DEFAULT';        // 默认标签：每次都会带上
const TAG_CANDIDATE_STORAGE_KEY = 'TAG_CANDIDATE';    // 候选标签：预填到输入框，回车才加
const TAGS_SEEDED_STORAGE_KEY = 'TAGS_SEEDED';
const TAG_DEFAULTS = {
    [TAG_DEFAULT_STORAGE_KEY]: '00-input',
    [TAG_CANDIDATE_STORAGE_KEY]: '书摘文摘/网页摘录'
};

// v1.1.0 开发期曾用这两个 key（语义是"摘录网页时再加"），保留一次性迁移，避免开发机上已填的配置丢失
const LEGACY_TAG_ALWAYS_KEY = 'TAG_ALWAYS';
const LEGACY_TAG_EXCERPT_KEY = 'TAG_EXCERPT';

// 一次性写入标签默认值。
// 只在从未初始化过（TAGS_SEEDED 标记不存在）时写，写完立刻置标记，之后永不覆盖。
// 若发现开发期旧 key，优先把旧值迁移过来（用户可能已经改过），迁移后同样置标记。
async function seedTagDefaults() {
    try {
        const stored = await chrome.storage.local.get([
            TAG_DEFAULT_STORAGE_KEY,
            TAG_CANDIDATE_STORAGE_KEY,
            TAGS_SEEDED_STORAGE_KEY,
            LEGACY_TAG_ALWAYS_KEY,
            LEGACY_TAG_EXCERPT_KEY
        ]);

        const hasLegacy = stored[LEGACY_TAG_ALWAYS_KEY] !== undefined
            || stored[LEGACY_TAG_EXCERPT_KEY] !== undefined;

        if (hasLegacy) {
            const patch = {};
            if (stored[TAG_DEFAULT_STORAGE_KEY] === undefined) {
                patch[TAG_DEFAULT_STORAGE_KEY] = stored[LEGACY_TAG_ALWAYS_KEY] || '';
            }
            if (stored[TAG_CANDIDATE_STORAGE_KEY] === undefined) {
                patch[TAG_CANDIDATE_STORAGE_KEY] = stored[LEGACY_TAG_EXCERPT_KEY] || '';
            }
            patch[TAGS_SEEDED_STORAGE_KEY] = true;
            await chrome.storage.local.set(patch);
            await chrome.storage.local.remove([LEGACY_TAG_ALWAYS_KEY, LEGACY_TAG_EXCERPT_KEY]);
            console.log('[Flomo BG] 标签配置已迁移到「默认标签 / 候选标签」');
            return;
        }

        if (stored[TAGS_SEEDED_STORAGE_KEY]) return;   // 已初始化过，绝不再覆盖
        await chrome.storage.local.set({ ...TAG_DEFAULTS, [TAGS_SEEDED_STORAGE_KEY]: true });
        console.log('[Flomo BG] 标签默认值已初始化');
    } catch (e) {
        // 失败则保持空值，下次 onInstalled 重试（可能隔很久，但默认值缺失不致命）
        console.error('[Flomo BG] 标签默认值初始化失败:', e);
    }
}

// 确保background script加载
chrome.runtime.onInstalled.addListener(() => {
    console.log('Background script installed');
    seedTagDefaults();
});

// 显示提示
function showAlert(message) {
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#666666' });
    chrome.action.setTitle({ title: message });
}

// 重置图标状态
function resetIcon() {
    chrome.action.setBadgeText({ text: '' });
    chrome.action.setTitle({ title: 'Flomo Clipper' });
}

// 监听标签页更新
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    console.log('Tab updated:', tabId, changeInfo.status);

    // 检查页面类型，更新图标状态
    if (tab.url) {
        if (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-error://') || tab.url.startsWith('edge://')) {
            showAlert('Chrome 内置页面不支持使用此插件');
        } else {
            resetIcon();
        }
    }
});

chrome.action.onClicked.addListener(async (tab) => {
    console.log('Action clicked, initial tab:', tab);
    
    // 重新获取最新的tab状态
    try {
        tab = await chrome.tabs.get(tab.id);
        console.log('Updated tab status:', tab.status);
    } catch (error) {
        console.error('Failed to get tab:', error);
        return;
    }

    // 检查页面类型
    if (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-error://') || tab.url.startsWith('edge://')) {
        showAlert('Chrome 内置页面不支持使用此插件');
        return;
    }

    // 检查页面状态
    if (tab.status !== 'complete') {
        console.log('Page not complete, showing notification');
        showAlert('请等待页面加载完成后再试');
        return;
    }

    // 注入检测：先 ping 页面中的 content script，而不是依赖内存中的 injectedTabs。
    // 原因：MV3 Service Worker 会休眠，内存状态丢失后无法知道哪些标签页已注入，
    // 盲目重复注入会导致顶层 const 重复声明、整脚本 SyntaxError。
    let pong = null;
    let hasListener = false;
    try {
        pong = await chrome.tabs.sendMessage(tab.id, { action: 'flomoPing' });
        hasListener = true; // 有监听器应答（无论新旧版本）
    } catch (e) {
        // "Receiving end does not exist" → 页面中没有 content script，需要注入
    }

    if (hasListener && !pong) {
        // 有消息监听器但不认识 flomoPing → 页面里跑的是旧版 content.js，
        // 再注入新版会与旧版顶层 const 冲突，必须让用户刷新页面
        showAlert('页面中是旧版插件代码，请刷新页面后再使用');
        return;
    }

    if (pong && pong.loaded) {
        if (pong.version !== CONTENT_SCRIPT_VERSION) {
            showAlert('插件已更新，请刷新页面后再使用');
            return;
        }
        // 已注入且版本匹配，无需重复注入
    } else {
        try {
            // 注入顺序很重要：note-format.js 提供 window.FlomoNoteFormat，
            // content.js 依赖它；executeScript 的 files 数组按顺序执行。
            await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                files: ['scripts/note-format.js', 'scripts/content.js']
            });
            // 注意：不再向页面注入 styles/sidebar.css。
            // 侧边栏样式由 Shadow DOM 内的 SHADOW_STYLE 提供，toast/浮动工具栏均为内联样式，
            // 页面级注入只会用裸选择器（如 textarea、.close-btn）污染宿主页面样式。
            resetIcon();
        } catch (error) {
            console.error('Failed to inject script:', error);
            showAlert('插件加载失败，请刷新页面重试');
            return;
        }
    }

    // 发送消息给content script
    try {
        console.log('[Flomo BG] Sending toggleSidebar message to tab', tab.id);
        await chrome.tabs.sendMessage(tab.id, { action: 'toggleSidebar' });
        console.log('[Flomo BG] Message sent successfully');
    } catch (error) {
        console.error('[Flomo BG] Failed to send message:', error);
        showAlert('操作失败，请刷新页面重试');
    }
});

// ========== 网络请求中转 ==========
// content script 运行在页面上下文中，其 fetch 会受页面环境干扰：
// 页面 CSP connect-src、页面注册的 Service Worker 拦截、CORS 限制等，
// 都可能导致 content script 的跨域请求直接 "Failed to fetch"（如新浪财经页面）。
// 因此所有跨域请求（AI 总结、Flomo Webhook）统一由 Service Worker 代发：
// 扩展上下文不受页面 CSP/CORS 约束，也不会被页面的 Service Worker 拦截。
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    // 提交反馈：由后台打开 mailto 链接。
    // 不在 content script 里直接改 location.href —— 页面 CSP / 协议处理器拦截会导致静默失败。
    if (request.action === 'openMailto') {
        // 入参校验：Chrome 的 API 绑定在参数非法时会"同步"抛 TypeError，
        // 异常会冒泡出监听器、sendResponse 永不被调用，发送端只能收到 "message port closed"。
        if (typeof request.url !== 'string') {
            sendResponse({ ok: false, error: 'invalid url' });
            return false;
        }
        // 本通道只服务 mailto，收窄权限，避免被当成任意 URL 打开器
        if (!request.url.startsWith('mailto:')) {
            sendResponse({ ok: false, error: 'unsupported scheme' });
            return false;
        }
        chrome.tabs.create({ url: request.url }).then(
            // 注意：resolve 只代表标签页已创建，不代表邮件客户端已唤起。
            // 系统无 mailto 处理器时同样会 resolve，所以不要据此提示"已打开邮件客户端"，
            // UI 侧靠按钮旁的"复制邮箱地址"兜底。
            () => sendResponse({ ok: true, dispatched: true }),
            (e) => sendResponse({ ok: false, error: String(e && e.message || e) })
        );
        return true;   // 异步 sendResponse 必须返回 true，否则通道会提前关闭
    }

    if (request.action !== 'proxyFetch') return false;

    (async () => {
        try {
            const response = await fetch(request.url, {
                method: request.method || 'POST',
                headers: request.headers || {},
                body: request.body
            });
            // 响应体读取为文本再回传（消息通道只能传可序列化数据）
            const body = await response.text();
            sendResponse({
                ok: response.ok,
                status: response.status,
                statusText: response.statusText,
                body
            });
        } catch (error) {
            // 网络层错误（DNS 解析失败、连接被拒、超时等）
            sendResponse({ ok: false, networkError: error.message || '网络请求失败' });
        }
    })();

    return true; // 异步 sendResponse 必须返回 true，否则通道会提前关闭
});

