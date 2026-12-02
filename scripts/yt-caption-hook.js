// ========== YouTube 字幕旁路捕获（v1.2.1 · MAIN world） ==========
// 为什么要单独拆一个极轻量的 MAIN world 脚本并在 document_start 注入：
// 1. YouTube 对 /api/timedtext 逐步启用了 PO Token（pot）防爬校验：
//    getPlayerResponse() 返回的 captionTracks[].baseUrl 不带动态 pot，直接 fetch 会返回
//    HTTP 200 + 0 字节；而原生播放器自己请求字幕时会附带合法 pot，因此画面字幕正常显示。
// 2. Chrome 的 performance resource buffer 默认上限 250 条，YouTube 页面请求极多，
//    事后再查 performance.getEntriesByType('resource') 往往已经溢出拿不到记录。
// 3. 在页面启动时只读旁路观测 fetch / XMLHttpRequest 返回的 /api/timedtext 正文，
//    把播放器自己合法取回来的字幕顺手缓存到 window.__flomoYtCaptionStore：
//    - 不改请求、不改响应、不碰 DOM、异常全吞，对 YouTube 正常播放零副作用；
//    - 非 /api/timedtext 请求走一次 indexOf 快速放行，开销可忽略；
//    - 仅通过 manifest.json 注入 youtube.com，B站与其它网站完全不加载本文件。
(function () {
    'use strict';

    if (window.__flomoYtCaptionHookLoaded) return;
    window.__flomoYtCaptionHookLoaded = true;

    const MAX_ENTRIES = 6;
    const MAX_BODY_CHARS = 5 * 1024 * 1024; // 单条字幕防御上限 5MB，防异常大响应占内存
    const ALLOWED_HOSTS = {
        'www.youtube.com': true,
        'youtube.com': true,
        'm.youtube.com': true,
        'music.youtube.com': true
    };

    const store = window.__flomoYtCaptionStore || { maxEntries: MAX_ENTRIES, entries: [] };
    if (!Array.isArray(store.entries)) store.entries = [];
    store.maxEntries = MAX_ENTRIES;
    window.__flomoYtCaptionStore = store;

    function normalizeUrl(input) {
        if (!input) return '';
        if (typeof input === 'string') return input;
        if (typeof input.url === 'string') return input.url;
        if (typeof input.href === 'string') return input.href;
        return '';
    }

    function parseTimedTextMeta(rawUrl) {
        if (!rawUrl || rawUrl.indexOf('/api/timedtext') === -1) return null;
        try {
            const u = new URL(rawUrl, window.location.href);
            if (!ALLOWED_HOSTS[u.hostname]) return null;
            if (u.pathname.indexOf('/api/timedtext') !== 0) return null;
            const videoId = u.searchParams.get('v') || '';
            if (!videoId) return null;
            return {
                videoId: videoId,
                lang: u.searchParams.get('lang') || '',
                tlang: u.searchParams.get('tlang') || '',
                kind: u.searchParams.get('kind') || '',
                fmt: u.searchParams.get('fmt') || '',
                hasPot: u.searchParams.has('pot')
            };
        } catch (e) {
            return null;
        }
    }

    function saveCaption(rawUrl, body) {
        try {
            if (typeof body !== 'string' || !body.trim() || body.length > MAX_BODY_CHARS) return;
            const meta = parseTimedTextMeta(rawUrl);
            if (!meta) return;

            const entry = {
                videoId: meta.videoId,
                lang: meta.lang,
                tlang: meta.tlang,
                kind: meta.kind,
                fmt: meta.fmt,
                hasPot: meta.hasPot,
                body: body,
                capturedAt: Date.now()
            };

            // 同视频同语言轨去重并移到末尾（最新优先），超出上限淘汰最旧条目
            const entries = store.entries;
            for (let i = entries.length - 1; i >= 0; i--) {
                const it = entries[i];
                if (it && it.videoId === entry.videoId
                    && it.lang === entry.lang
                    && it.tlang === entry.tlang
                    && it.kind === entry.kind) {
                    entries.splice(i, 1);
                }
            }
            entries.push(entry);
            while (entries.length > MAX_ENTRIES) {
                entries.shift();
            }
        } catch (e) {
            // 旁路钩子绝不向宿主页面抛错
        }
    }

    // 1) 旁路观测 window.fetch（通过 clone 读取，绝不消费原响应流）
    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
        window.fetch = function (input) {
            let rawUrl = '';
            try {
                rawUrl = normalizeUrl(input);
            } catch (e) {
                rawUrl = '';
            }

            const promise = origFetch.apply(this, arguments);
            if (rawUrl && rawUrl.indexOf('/api/timedtext') !== -1) {
                try {
                    promise.then(function (res) {
                        if (!res || !res.ok || typeof res.clone !== 'function') return;
                        return res.clone().text().then(function (text) {
                            saveCaption(rawUrl, text);
                        });
                    }).catch(function () {});
                } catch (e) {}
            }
            return promise;
        };
    }

    // 2) 旁路观测 XMLHttpRequest（YouTube HTML5 播放器主力拉字幕通道）
    if (typeof XMLHttpRequest === 'function' && XMLHttpRequest.prototype) {
        const origOpen = XMLHttpRequest.prototype.open;
        const origSend = XMLHttpRequest.prototype.send;

        XMLHttpRequest.prototype.open = function (method, url) {
            try {
                const rawUrl = normalizeUrl(url);
                this.__flomoYtTimedTextUrl = (rawUrl && rawUrl.indexOf('/api/timedtext') !== -1)
                    ? rawUrl
                    : '';
            } catch (e) {
                this.__flomoYtTimedTextUrl = '';
            }
            return origOpen.apply(this, arguments);
        };

        XMLHttpRequest.prototype.send = function () {
            try {
                const watchedUrl = this.__flomoYtTimedTextUrl;
                if (watchedUrl) {
                    this.addEventListener('load', function () {
                        try {
                            if (this.status < 200 || this.status >= 300) return;
                            const rt = this.responseType || '';
                            let text = '';
                            if (rt === '' || rt === 'text') {
                                text = this.responseText || '';
                            } else if (rt === 'json' && this.response != null) {
                                text = JSON.stringify(this.response);
                            } else if (rt === 'arraybuffer' && this.response) {
                                text = new TextDecoder('utf-8').decode(this.response);
                            } else if (rt === 'document' && this.response && this.response.documentElement) {
                                text = this.response.documentElement.outerHTML || '';
                            }
                            if (text) saveCaption(watchedUrl, text);
                        } catch (e) {}
                    }, { once: true });
                }
            } catch (e) {}
            return origSend.apply(this, arguments);
        };
    }
})();
