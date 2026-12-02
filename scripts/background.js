// 内容脚本版本号：content.js 更新时需同步 bump，
// 与 content.js 中 window.__flomoContentScriptVersion 保持一致。
// 注入状态不再用内存记录（Service Worker 休眠即丢失），改为点击时 ping 检测。
const CONTENT_SCRIPT_VERSION = '2026-12-02-v10';

// ========== 标签默认值的初始化 ==========
// 标签配置**不写入任何默认值**。
// 背景：v1.0.0 的标签是硬编码在 content.js 里的（`#书摘文摘/网页摘录 #00-input`），
// 从没进过 chrome.storage，所以存量用户升级上来时这些 key 全是空的。
// 与其替他们决定标签、不如留空让用户自己配——标签现在直接展示在记笔记面板上，
// 可发现性足够；同时 00-input 这类流水线约定是作者个人习惯，不该强加给所有用户。
//
// 唯一会写入数据的情形：开发期用过 TAG_ALWAYS / TAG_EXCERPT 的机器，做一次性迁移。
//
// 这三个 storage key 的字符串值必须与 content.js 中的定义逐字一致。
// background 是 module、content 是注入脚本，两者无法共享模块，只能靠约定。
// 另外：读取侧必须把"key 缺失"当成空值（stored[key] || ''),
// 绝对不能用 "|| 默认值" 兜底——否则用户清空标签后默认值会被重新显示。
const TAG_DEFAULT_STORAGE_KEY = 'TAG_DEFAULT';        // 默认标签：每次都会带上
const TAG_CANDIDATE_STORAGE_KEY = 'TAG_CANDIDATE';    // 候选标签：预填到输入框，回车才加

// 开发期（v1.1.0 未发布时）用过这两个 key，保留一次性迁移，避免开发机上已填的配置丢失
const LEGACY_TAG_ALWAYS_KEY = 'TAG_ALWAYS';
const LEGACY_TAG_EXCERPT_KEY = 'TAG_EXCERPT';
const LEGACY_TAGS_SEEDED_KEY = 'TAGS_SEEDED';

// 一次性迁移开发期的旧 key；没有旧 key 就什么都不做（绝不写默认标签）
async function migrateLegacyTagConfig() {
    try {
        const stored = await chrome.storage.local.get([
            TAG_DEFAULT_STORAGE_KEY,
            TAG_CANDIDATE_STORAGE_KEY,
            LEGACY_TAG_ALWAYS_KEY,
            LEGACY_TAG_EXCERPT_KEY,
            LEGACY_TAGS_SEEDED_KEY
        ]);

        const hasLegacy = stored[LEGACY_TAG_ALWAYS_KEY] !== undefined
            || stored[LEGACY_TAG_EXCERPT_KEY] !== undefined;

        if (!hasLegacy) {
            // 历史标记已无意义（不再 seed 任何值），顺手清掉避免误导后来者
            if (stored[LEGACY_TAGS_SEEDED_KEY] !== undefined) {
                await chrome.storage.local.remove([LEGACY_TAGS_SEEDED_KEY]);
            }
            return;
        }

        const patch = {};
        if (stored[TAG_DEFAULT_STORAGE_KEY] === undefined) {
            patch[TAG_DEFAULT_STORAGE_KEY] = stored[LEGACY_TAG_ALWAYS_KEY] || '';
        }
        if (stored[TAG_CANDIDATE_STORAGE_KEY] === undefined) {
            patch[TAG_CANDIDATE_STORAGE_KEY] = stored[LEGACY_TAG_EXCERPT_KEY] || '';
        }
        if (Object.keys(patch).length) await chrome.storage.local.set(patch);
        await chrome.storage.local.remove([
            LEGACY_TAG_ALWAYS_KEY,
            LEGACY_TAG_EXCERPT_KEY,
            LEGACY_TAGS_SEEDED_KEY
        ]);
        console.log('[Flomo BG] 标签配置已迁移到「默认标签 / 候选标签」');
    } catch (e) {
        console.error('[Flomo BG] 标签配置迁移失败:', e);
    }
}

// 确保background script加载
chrome.runtime.onInstalled.addListener(() => {
    console.log('Background script installed');
    migrateLegacyTagConfig();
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
            // transcript.js 提供 window.FlomoTranscript（视频字幕适配器），
            // content.js 同时依赖两者；executeScript 的 files 数组按顺序执行。
            await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                files: ['scripts/note-format.js', 'scripts/transcript.js', 'scripts/content.js']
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
//
// requestId → AbortController：支持调用侧主动取消（关闭侧边栏时中断 AI 请求）。
// 不落内存长期状态，请求结束即删除；SW 休眠后 map 丢失也无所谓——
// 此时请求本身也已经随 SW 一起结束了。
const activeProxyRequests = new Map();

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

    // 打开链接：摘要里的时间戳跳转。
    // 不用 content script 的 window.open —— 会被页面弹窗拦截策略拦掉，且失败时静默。
    // sameTab=true：同一视频但页面内 seek 失败时，更新当前标签页而不是再开一个。
    if (request.action === 'openUrl') {
        if (typeof request.url !== 'string') {
            sendResponse({ ok: false, error: 'invalid url' });
            return false;
        }
        let parsed;
        try {
            parsed = new URL(request.url);
        } catch (e) {
            sendResponse({ ok: false, error: 'invalid url' });
            return false;
        }
        // 收窄到 http(s)：本通道不应成为任意协议（file:、chrome:、javascript:）的启动器
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            sendResponse({ ok: false, error: 'unsupported scheme' });
            return false;
        }
        const useCurrentTab = request.sameTab === true && !!(sender.tab && sender.tab.id);
        const navigation = useCurrentTab
            ? chrome.tabs.update(sender.tab.id, { url: request.url })
            : chrome.tabs.create({ url: request.url });
        navigation.then(
            () => sendResponse({
                ok: true,
                dispatched: true,
                mode: useCurrentTab ? 'current-tab' : 'new-tab'
            }),
            (e) => sendResponse({ ok: false, error: String(e && e.message || e) })
        );
        return true;
    }

    // ===== 页面主世界数据（YouTube） =====
    // content script 在隔离世界，读不到 window.ytInitialPlayerResponse，
    // 也调不到播放器实例上的 getPlayerResponse()，更读不到 yt-caption-hook.js 写的
    // window.__flomoYtCaptionStore。统一用 scripting.executeScript + world:'MAIN' 代取。
    if (request.action === 'getYouTubePlayerData') {
        const tabId = sender.tab && sender.tab.id;
        if (!tabId) {
            sendResponse({ ok: false, error: 'no-tab' });
            return false;
        }
        const expectedVideoId = typeof request.videoId === 'string' ? request.videoId : '';
        chrome.scripting.executeScript({
            target: { tabId: tabId },
            world: 'MAIN',
            func: function (expectedId) {
                try {
                    const isShorts = window.location.pathname.indexOf('/shorts/') === 0;
                    const player = (isShorts && document.getElementById('shorts-player'))
                        || document.getElementById('movie_player')
                        || document.getElementById('shorts-player');
                    let resp = null;
                    // 播放器实例优先：SPA 切换视频后它拿到的仍是当前视频
                    if (player && typeof player.getPlayerResponse === 'function') {
                        resp = player.getPlayerResponse();
                    }
                    const initResp = window.ytInitialPlayerResponse || null;
                    const respId = (resp && resp.videoDetails && resp.videoDetails.videoId) || '';
                    const initId = (initResp && initResp.videoDetails && initResp.videoDetails.videoId) || '';
                    if (!resp && initResp) {
                        resp = initResp;
                    } else if (expectedId && respId !== expectedId && initId === expectedId) {
                        resp = initResp;
                    }

                    // 即使 player 尚未完全就绪，也一并带上旁路钩子已经捕获到的同视频字幕
                    const store = window.__flomoYtCaptionStore;
                    const rawEntries = store && Array.isArray(store.entries) ? store.entries : [];
                    const targetId = expectedId || ((resp && resp.videoDetails && resp.videoDetails.videoId) || '');
                    const capturedEntries = rawEntries
                        .filter(function (e) {
                            return e && typeof e.body === 'string' && e.body.trim()
                                && (!targetId || e.videoId === targetId);
                        })
                        .map(function (e) {
                            return {
                                videoId: e.videoId || '',
                                lang: e.lang || '',
                                tlang: e.tlang || '',
                                kind: e.kind || '',
                                fmt: e.fmt || '',
                                body: e.body,
                                capturedAt: Number(e.capturedAt) || 0
                            };
                        });

                    if (!resp) {
                        if (capturedEntries.length) {
                            return {
                                ok: true,
                                tracks: [],
                                durationSec: null,
                                videoId: targetId,
                                hookLoaded: !!window.__flomoYtCaptionHookLoaded,
                                capturedEntries: capturedEntries
                            };
                        }
                        return { ok: false, reason: 'no-player' };
                    }

                    const renderer = resp.captions && resp.captions.playerCaptionsTracklistRenderer;
                    const tracks = (renderer && renderer.captionTracks) || [];
                    return {
                        ok: true,
                        tracks: tracks.map(function (t) {
                            return {
                                languageCode: t.languageCode || '',
                                kind: t.kind || '',
                                vssId: t.vssId || '',
                                baseUrl: t.baseUrl || ''
                            };
                        }),
                        durationSec: Number(resp.videoDetails && resp.videoDetails.lengthSeconds) || null,
                        videoId: (resp.videoDetails && resp.videoDetails.videoId) || '',
                        hookLoaded: !!window.__flomoYtCaptionHookLoaded,
                        capturedEntries: capturedEntries
                    };
                } catch (e) {
                    return { ok: false, reason: 'error', error: String((e && e.message) || e) };
                }
            },
            args: [expectedVideoId]
        }).then(function (results) {
            const value = results && results[0] && results[0].result;
            sendResponse(value || { ok: false, error: 'empty result' });
        }, function (e) {
            sendResponse({ ok: false, error: String((e && e.message) || e) });
        });
        return true;
    }

    // 在页面主世界取 timedtext：cookie/CORS/签名都按页面自身请求走，
    // 避免隔离世界与扩展 Service Worker 两套网络上下文带来的差异。
    if (request.action === 'fetchYouTubeCaption') {
        const tabId = sender.tab && sender.tab.id;
        if (!tabId) {
            sendResponse({ ok: false, error: 'no-tab' });
            return false;
        }
        let parsed;
        try {
            parsed = new URL(request.url);
        } catch (e) {
            sendResponse({ ok: false, error: 'invalid url' });
            return false;
        }
        const hostOk = parsed.hostname === 'www.youtube.com'
            || parsed.hostname === 'youtube.com'
            || parsed.hostname === 'm.youtube.com'
            || parsed.hostname === 'music.youtube.com';
        // 只允许字幕接口，避免这个通道被当成任意 URL 的页面内请求器
        if (!hostOk || parsed.pathname.indexOf('/api/timedtext') !== 0) {
            sendResponse({ ok: false, error: 'unsupported url' });
            return false;
        }
        chrome.scripting.executeScript({
            target: { tabId: tabId },
            world: 'MAIN',
            func: async function (url) {
                try {
                    const res = await fetch(url, { credentials: 'include' });
                    const text = await res.text();
                    return { ok: res.ok, status: res.status, text: text };
                } catch (e) {
                    return { ok: false, error: String((e && e.message) || e) };
                }
            },
            args: [request.url]
        }).then(function (results) {
            const value = results && results[0] && results[0].result;
            sendResponse(value || { ok: false, error: 'empty result' });
        }, function (e) {
            sendResponse({ ok: false, error: String((e && e.message) || e) });
        });
        return true;
    }

    // 按需轻触发原生播放器加载一次字幕（v1.2.1）：
    // 当直连 baseUrl 返回 0 字节（缺 pot）且用户尚未打开 CC 时，由播放器自己签发 pot 请求字幕，
    // 旁路钩子捕获正文后在 finally 里立即还原用户原本的字幕开关/轨道。
    if (request.action === 'triggerYouTubeCaption') {
        const tabId = sender.tab && sender.tab.id;
        if (!tabId) {
            sendResponse({ ok: false, error: 'no-tab' });
            return false;
        }
        const videoId = typeof request.videoId === 'string' ? request.videoId : '';
        const preferredLang = typeof request.preferredLang === 'string' ? request.preferredLang : '';
        const preferredVssId = typeof request.preferredVssId === 'string' ? request.preferredVssId : '';

        chrome.scripting.executeScript({
            target: { tabId: tabId },
            world: 'MAIN',
            func: async function (targetVideoId, prefLang, prefVssId) {
                const isShorts = window.location.pathname.indexOf('/shorts/') === 0;
                const player = (isShorts && document.getElementById('shorts-player'))
                    || document.getElementById('movie_player')
                    || document.getElementById('shorts-player');
                if (!player) return { ok: false, reason: 'no-player' };

                // 若当前标签页是在安装/重载扩展前就打开的，document_start 的钩子可能尚未注入，
                // 这里临时挂一段只读捕获并在 finally 还原，保证无需刷新也能生效。
                let tempRestore = null;
                let tempHit = null;
                function recordTemp(rawUrl, body) {
                    if (tempHit || typeof body !== 'string' || !body.trim()) return;
                    try {
                        const u = new URL(rawUrl, window.location.href);
                        if (u.pathname.indexOf('/api/timedtext') !== 0) return;
                        const v = u.searchParams.get('v') || '';
                        if (targetVideoId && v && v !== targetVideoId) return;
                        tempHit = {
                            videoId: v || targetVideoId,
                            lang: u.searchParams.get('lang') || '',
                            tlang: u.searchParams.get('tlang') || '',
                            kind: u.searchParams.get('kind') || '',
                            fmt: u.searchParams.get('fmt') || '',
                            body: body,
                            capturedAt: Date.now()
                        };
                    } catch (e) {}
                }

                if (!window.__flomoYtCaptionHookLoaded) {
                    const origFetch = window.fetch;
                    const origOpen = XMLHttpRequest.prototype.open;
                    const origSend = XMLHttpRequest.prototype.send;
                    window.fetch = function (input) {
                        const rawUrl = typeof input === 'string'
                            ? input
                            : (input && typeof input.url === 'string' ? input.url : '');
                        const p = origFetch.apply(this, arguments);
                        if (rawUrl && rawUrl.indexOf('/api/timedtext') !== -1) {
                            try {
                                p.then(function (res) {
                                    if (!res || !res.ok || typeof res.clone !== 'function') return;
                                    return res.clone().text().then(function (t) { recordTemp(rawUrl, t); });
                                }).catch(function () {});
                            } catch (e) {}
                        }
                        return p;
                    };
                    XMLHttpRequest.prototype.open = function (m, u) {
                        const rawUrl = typeof u === 'string' ? u : (u && typeof u.href === 'string' ? u.href : '');
                        this.__flomoTempUrl = (rawUrl && rawUrl.indexOf('/api/timedtext') !== -1) ? rawUrl : '';
                        return origOpen.apply(this, arguments);
                    };
                    XMLHttpRequest.prototype.send = function () {
                        const rawUrl = this.__flomoTempUrl;
                        if (rawUrl) {
                            this.addEventListener('load', function () {
                                try {
                                    if (this.status < 200 || this.status >= 300) return;
                                    const rt = this.responseType || '';
                                    let text = '';
                                    if (rt === '' || rt === 'text') text = this.responseText || '';
                                    else if (rt === 'json' && this.response != null) text = JSON.stringify(this.response);
                                    else if (rt === 'arraybuffer' && this.response) text = new TextDecoder('utf-8').decode(this.response);
                                    if (text) recordTemp(rawUrl, text);
                                } catch (e) {}
                            }, { once: true });
                        }
                        return origSend.apply(this, arguments);
                    };
                    tempRestore = function () {
                        window.fetch = origFetch;
                        XMLHttpRequest.prototype.open = origOpen;
                        XMLHttpRequest.prototype.send = origSend;
                    };
                }

                const ccBtn = document.querySelector('.ytp-subtitles-button');
                let origTrack = null;
                try {
                    if (typeof player.getOption === 'function') {
                        origTrack = player.getOption('captions', 'track') || null;
                    }
                } catch (e) {}
                const wasPressed = ccBtn
                    ? ccBtn.getAttribute('aria-pressed') === 'true'
                    : !!(origTrack && origTrack.languageCode);

                const startedAt = Date.now();
                function findFreshEntry() {
                    if (tempHit) return tempHit;
                    const store = window.__flomoYtCaptionStore;
                    const entries = store && Array.isArray(store.entries) ? store.entries : [];
                    let fallback = null;
                    for (let i = entries.length - 1; i >= 0; i--) {
                        const it = entries[i];
                        if (!it || typeof it.body !== 'string' || !it.body.trim()) continue;
                        if (targetVideoId && it.videoId !== targetVideoId) continue;
                        if ((Number(it.capturedAt) || 0) >= startedAt - 50) return it;
                        if (!fallback) fallback = it;
                    }
                    return fallback;
                }

                try {
                    if (typeof player.loadModule === 'function') {
                        try { player.loadModule('captions'); } catch (e) {}
                    }

                    // captions 模块刚 loadModule 时 tracklist 可能异步就绪，最多等 400ms
                    let tracklist = [];
                    if (typeof player.getOption === 'function') {
                        for (let attempt = 0; attempt < 5; attempt++) {
                            try {
                                const rawList = player.getOption('captions', 'tracklist');
                                if (Array.isArray(rawList) && rawList.length) {
                                    tracklist = rawList;
                                    break;
                                }
                            } catch (e) {}
                            if (attempt < 4) {
                                await new Promise(function (r) { setTimeout(r, 100); });
                            }
                        }
                    }

                    let targetTrack = null;
                    if (tracklist.length) {
                        if (prefVssId) {
                            targetTrack = tracklist.find(function (t) { return t && t.vss_id === prefVssId; }) || null;
                        }
                        if (!targetTrack && prefLang) {
                            const low = prefLang.toLowerCase();
                            targetTrack = tracklist.find(function (t) {
                                return t && String(t.languageCode || '').toLowerCase() === low;
                            }) || null;
                        }
                        if (!targetTrack) targetTrack = tracklist[0];
                    }

                    // 情况 A：用户原本没开 CC → 优先通过播放器 API setOption 直接选轨
                    //        （实测片头广告刚结束时 CC 按钮可能短暂显示「无法显示字幕」，但 setOption 可直接生效），
                    //        若 250ms 后仍未捕获且 CC 按钮可用，再兜底轻点一次 CC 按钮
                    // 情况 B：用户原本已开 CC（例如在安装前就打开了页面，当前轨已在播放器内存中缓存）→
                    //        若存在其它轨道，短暂切一下再切回以强制发一次真实的 timedtext 请求
                    if (!wasPressed) {
                        const trackArg = targetTrack || (prefLang ? { languageCode: prefLang } : null);
                        if (typeof player.setOption === 'function' && trackArg) {
                            try { player.setOption('captions', 'track', trackArg); } catch (e) {}
                            await new Promise(function (r) { setTimeout(r, 250); });
                        }
                        if (!findFreshEntry() && ccBtn && ccBtn.getAttribute('aria-pressed') !== 'true') {
                            try { ccBtn.click(); } catch (e) {}
                        }
                    } else if (typeof player.setOption === 'function') {
                        const alt = tracklist.find(function (t) {
                            return t && (!origTrack || t.vss_id !== origTrack.vss_id);
                        }) || null;
                        if (alt) {
                            try { player.setOption('captions', 'track', alt); } catch (e) {}
                        } else if (targetTrack) {
                            try {
                                player.setOption('captions', 'track', {});
                                player.setOption('captions', 'track', targetTrack);
                            } catch (e) {}
                        }
                    }

                    // 最长轮询 2.5s，一旦捕获立刻退出，尽可能缩短画面闪动时间
                    const deadline = Date.now() + 2500;
                    while (Date.now() < deadline) {
                        const hit = findFreshEntry();
                        if (hit) {
                            return {
                                ok: true,
                                entry: {
                                    videoId: hit.videoId || targetVideoId,
                                    lang: hit.lang || '',
                                    tlang: hit.tlang || '',
                                    kind: hit.kind || '',
                                    fmt: hit.fmt || '',
                                    body: hit.body,
                                    capturedAt: Number(hit.capturedAt) || 0
                                }
                            };
                        }
                        await new Promise(function (r) { setTimeout(r, 100); });
                    }
                    return { ok: false, reason: 'timeout' };
                } catch (e) {
                    return { ok: false, reason: 'error', error: String((e && e.message) || e) };
                } finally {
                    // 无论成功、超时还是抛错，都必须还原用户原本的字幕状态与网络原型
                    try {
                        if (!wasPressed) {
                            if (typeof player.setOption === 'function') {
                                try { player.setOption('captions', 'track', {}); } catch (e) {}
                            }
                            if (ccBtn && ccBtn.getAttribute('aria-pressed') === 'true') {
                                try { ccBtn.click(); } catch (e) {}
                            }
                        } else if (origTrack && origTrack.languageCode && typeof player.setOption === 'function') {
                            try { player.setOption('captions', 'track', origTrack); } catch (e) {}
                        }
                    } catch (e) {}
                    if (tempRestore) {
                        try { tempRestore(); } catch (e) {}
                    }
                }
            },
            args: [videoId, preferredLang, preferredVssId]
        }).then(function (results) {
            const value = results && results[0] && results[0].result;
            sendResponse(value || { ok: false, error: 'empty result' });
        }, function (e) {
            sendResponse({ ok: false, error: String((e && e.message) || e) });
        });
        return true;
    }

    // 取消某个进行中的 proxyFetch
    if (request.action === 'abortProxyFetch') {
        const controller = activeProxyRequests.get(request.requestId);
        if (controller) controller.abort();
        sendResponse({ ok: true, aborted: !!controller });
        return false;
    }

    if (request.action !== 'proxyFetch') return false;

    const controller = new AbortController();
    if (request.requestId) activeProxyRequests.set(request.requestId, controller);

    (async () => {
        try {
            const response = await fetch(request.url, {
                method: request.method || 'POST',
                headers: request.headers || {},
                body: request.body,
                signal: controller.signal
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
            if (error && error.name === 'AbortError') {
                // 调用侧主动取消：单独标记，避免被当成网络故障弹错误提示
                sendResponse({ ok: false, aborted: true, networkError: '请求已取消' });
            } else {
                // 网络层错误（DNS 解析失败、连接被拒、超时等）
                sendResponse({ ok: false, networkError: error.message || '网络请求失败' });
            }
        } finally {
            if (request.requestId) activeProxyRequests.delete(request.requestId);
        }
    })();

    return true; // 异步 sendResponse 必须返回 true，否则通道会提前关闭
});

