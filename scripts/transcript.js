// ========== 视频字幕适配器（v1.2.0） ==========
// 从 content.js 抽出的独立模块：站点识别、字幕获取、以及一堆可单测的纯函数。
// 双出口：Node（module.exports）/ 浏览器（window.FlomoTranscript），与 note-format.js 同风格。
//
// 为什么不塞进 content.js：
// 1. 字幕解析（json3 / B站 body）、wbi 签名、时间戳、分片都是纯逻辑，放这里才能在 Node 侧跑单测；
// 2. 适配器是"可失败的外壳"：任何一个站点改版只应影响自己，不能拖垮文章总结。
//
// 失败语义（与设计文档 §3.1 一致）：
//   { ok: false, reason: 'not-logged-in' | 'no-caption' | 'unsupported' | 'network' | 'parse' | 'aborted' }
// 其中 'aborted' 是本实现补充的：用户关闭侧边栏时用于区分"主动取消"和"真失败"，
// 调用侧据此不弹任何错误提示。
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FlomoTranscript = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    // ========== 常量 ==========

    // 长字幕策略（设计文档 §3.5）：单次上限 3 万字，按 8000 字分片，最多 8 片
    const LIMITS = {
        maxInputChars: 30000,
        chunkChars: 8000,
        maxChunks: 8,
        concurrency: 2
    };

    // B站 wbi 签名的固定置换表。
    // 单独放在一个常量里：如果哪天 B站 改版，只改这里 + getMixinKey，不影响其它逻辑。
    const WBI_MIXIN_TAB = [
        46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
        33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40,
        61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11,
        36, 20, 34, 44, 52
    ];

    // 只匹配 [mm:ss] 与 [h:mm:ss]：
    // 设计文档的 [mm:ss] 覆盖绝大多数视频；超过 1 小时的视频（播客/课程）需要 h:mm:ss，
    // 否则 180:00 这种写法既难读，也会被 /\[(\d{1,2}):(\d{2})\]/ 漏掉。
    const TIMESTAMP_RE = /\[(?:(\d{1,3}):)?(\d{1,2}):(\d{2})\]/g;

    // ========== MD5（wbi 签名需要） ==========
    // 不引第三方包、也不用 crypto.subtle（不支持 md5）。实现按 RFC 1321：
    // 输出小端十六进制，与 B站 前端/Python 侧的 hashlib.md5().hexdigest() 一致。
    const MD5_S = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
        5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
        4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
    ];

    const MD5_K = (function () {
        const k = new Array(64);
        for (let i = 0; i < 64; i++) {
            k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
        }
        return k;
    })();

    function utf8Bytes(str) {
        const out = [];
        for (let i = 0; i < str.length; i++) {
            const code = str.charCodeAt(i);
            if (code < 0x80) {
                out.push(code);
            } else if (code < 0x800) {
                out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
            } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
                const next = str.charCodeAt(i + 1);
                if (next >= 0xdc00 && next <= 0xdfff) {
                    // 代理对 → 4 字节
                    i++;
                    const cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
                    out.push(
                        0xf0 | (cp >> 18),
                        0x80 | ((cp >> 12) & 0x3f),
                        0x80 | ((cp >> 6) & 0x3f),
                        0x80 | (cp & 0x3f)
                    );
                    continue;
                }
                out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
            } else {
                out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
            }
        }
        return out;
    }

    function rotl(x, n) {
        return ((x << n) | (x >>> (32 - n))) >>> 0;
    }

    function md5(input) {
        const bytes = utf8Bytes(String(input == null ? '' : input));
        const bitLen = bytes.length * 8;
        const buf = bytes.slice();
        buf.push(0x80);
        while (buf.length % 64 !== 56) buf.push(0);

        const lo = bitLen >>> 0;
        const hi = Math.floor(bitLen / 4294967296) >>> 0;
        buf.push(lo & 0xff, (lo >>> 8) & 0xff, (lo >>> 16) & 0xff, (lo >>> 24) & 0xff);
        buf.push(hi & 0xff, (hi >>> 8) & 0xff, (hi >>> 16) & 0xff, (hi >>> 24) & 0xff);

        let a0 = 0x67452301;
        let b0 = 0xefcdab89;
        let c0 = 0x98badcfe;
        let d0 = 0x10325476;

        for (let offset = 0; offset < buf.length; offset += 64) {
            const M = new Array(16);
            for (let i = 0; i < 16; i++) {
                const j = offset + i * 4;
                M[i] = (buf[j] | (buf[j + 1] << 8) | (buf[j + 2] << 16) | (buf[j + 3] << 24)) >>> 0;
            }

            let A = a0;
            let B = b0;
            let C = c0;
            let D = d0;

            for (let i = 0; i < 64; i++) {
                let F;
                let g;
                if (i < 16) {
                    F = (B & C) | (~B & D);
                    g = i;
                } else if (i < 32) {
                    F = (D & B) | (~D & C);
                    g = (5 * i + 1) % 16;
                } else if (i < 48) {
                    F = B ^ C ^ D;
                    g = (3 * i + 5) % 16;
                } else {
                    F = C ^ (B | ~D);
                    g = (7 * i) % 16;
                }
                F = (F + A + MD5_K[i] + M[g]) >>> 0;
                A = D;
                D = C;
                C = B;
                B = (B + rotl(F, MD5_S[i])) >>> 0;
            }

            a0 = (a0 + A) >>> 0;
            b0 = (b0 + B) >>> 0;
            c0 = (c0 + C) >>> 0;
            d0 = (d0 + D) >>> 0;
        }

        function leHex(n) {
            let s = '';
            for (let i = 0; i < 4; i++) {
                s += ((n >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
            }
            return s;
        }
        return leHex(a0) + leHex(b0) + leHex(c0) + leHex(d0);
    }

    // ========== wbi 签名 ==========

    // 用置换表把 imgKey + subKey 重排，取前 32 位
    function getMixinKey(imgKey, subKey) {
        const raw = String(imgKey || '') + String(subKey || '');
        if (raw.length < 64) return '';
        let out = '';
        for (let i = 0; i < WBI_MIXIN_TAB.length; i++) {
            out += raw[WBI_MIXIN_TAB[i]];
        }
        return out.slice(0, 32);
    }

    // 生成带 w_rid 的 query。规则（B站 前端实现）：
    //   1. 所有参数按 key 字典序排序，含 wts
    //   2. 值里剔除 !'()* 后再 encodeURIComponent
    //   3. w_rid = md5(query + mixinKey)
    // 返回 null 表示签名材料不完整（交由调用方归入 network 失败）。
    function buildWbiQuery(params, imgKey, subKey, wts) {
        const mixinKey = getMixinKey(imgKey, subKey);
        if (!mixinKey) return null;

        const all = {};
        Object.keys(params || {}).forEach((k) => {
            const v = params[k];
            if (v !== undefined && v !== null) all[k] = String(v);
        });
        all.wts = String(wts || Math.floor(Date.now() / 1000));

        const query = Object.keys(all).sort().map((k) => {
            return encodeURIComponent(k) + '=' + encodeURIComponent(all[k].replace(/[!'()*]/g, ''));
        }).join('&');
        const wRid = md5(query + mixinKey);

        return {
            wts: all.wts,
            w_rid: wRid,
            query: query + '&w_rid=' + wRid
        };
    }

    // ========== 时间戳与文本 ==========

    // 秒 → mm:ss（>= 1 小时自动补小时位）
    function formatTimestamp(totalSec) {
        const total = Math.max(0, Math.floor(Number(totalSec) || 0));
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        const pad = (n) => String(n).padStart(2, '0');
        return h > 0 ? h + ':' + pad(m) + ':' + pad(s) : pad(m) + ':' + pad(s);
    }

    // 从"用户手动粘贴的字幕"里解析出带时间戳的段落。
    // 只认行首 `[mm:ss]` / `[h:mm:ss]`：粘贴内容往往是整段无时间戳的文本，此时返回空数组，
    // 上层会自然降级到"不带时间戳"的 Prompt。
    function parseTimestampedText(text) {
        const out = [];
        String(text || '').split(/\r?\n/).forEach((line) => {
            const m = line.match(/^\s*\[(?:(\d{1,3}):)?(\d{1,2}):(\d{2})\]\s*(.+?)\s*$/);
            if (!m) return;
            const tSec = (m[1] ? Number(m[1]) : 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
            if (m[4]) out.push({ tSec: tSec, text: m[4] });
        });
        return out;
    }

    // 段落数组 → 带时间戳的纯文本（喂给模型 / 诊断日志都看这一份）
    function buildTimestampedText(segments) {
        return (Array.isArray(segments) ? segments : [])
            .filter((s) => s && s.text)
            .map((s) => '[' + formatTimestamp(s.tSec) + '] ' + s.text)
            .join('\n');
    }

    // ========== 解析：YouTube / B站 ==========

    // 选轨优先级（命中即停）：人工 zh-CN → 人工 zh → 人工 en → 自动同序 → 任意第一条
    function pickYouTubeTrack(tracks) {
        if (!Array.isArray(tracks) || !tracks.length) return null;
        const manual = tracks.filter((t) => t && t.kind !== 'asr');
        const asr = tracks.filter((t) => t && t.kind === 'asr');
        const langOf = (t) => String(t.languageCode || t.lang || '');
        const pick = (list, re) => list.find((t) => re.test(langOf(t)));
        const zhCN = /^zh([-_]?(cn|hans))/i;

        return pick(manual, zhCN)
            || pick(manual, /^zh/i)
            || pick(manual, /^en/i)
            || pick(asr, zhCN)
            || pick(asr, /^zh/i)
            || pick(asr, /^en/i)
            || manual[0]
            || asr[0]
            || tracks[0]
            || null;
    }

    // 同一条轨道可能被切成多个事件；这里按设计文档逐个映射，不做合并，
    // 避免把时间上并不连续的句子粘在一起。
    function mapYouTubeJson3(json) {
        const events = json && Array.isArray(json.events) ? json.events : [];
        const segments = [];
        events.forEach((ev) => {
            if (!ev || !Array.isArray(ev.segs)) return;
            const text = ev.segs
                .map((s) => (s && s.utf8) || '')
                .join('')
                .replace(/\s+/g, ' ')
                .trim();
            if (!text) return;
            segments.push({
                tSec: Math.max(0, Math.round((Number(ev.tStartMs) || 0) / 1000)),
                text: text
            });
        });
        return segments;
    }

    // 人工轨优先，语言优先级同上。只考虑真的带 subtitle_url 的轨道：
    // SSR 快照里可能存在 url 为空的条目，选中它等于白跑一次网络请求。
    //
    // 实测（2026-11-29，100 个热门/排行榜视频）：B站 现在的字幕轨语言码普遍是
    // `ai-zh` / `ai-ja` / `ai-en`（AI 生成或 AI 翻译），`ai_type` 并不等于「人工 vs 自动」：
    // ai-zh 常为 0、ai-ja 常为 1。旧代码只按 ai_type 分组 + /^zh/ 匹配，
    // 导致 ai-zh 命中不了中文优先级，只能靠"第一条"兜底碰运气选中中文。
    // 这里改为：ai- 前缀（或 ai_type=1，兼容旧数据）都算自动字幕，语言正则允许 ai- 前缀。
    function pickBilibiliSubtitle(subtitles) {
        const subs = (Array.isArray(subtitles) ? subtitles : [])
            .filter((s) => s && s.subtitle_url);
        if (!subs.length) return null;
        const langOf = (s) => String(s.lan || s.lan_doc || '');
        const isAsr = (s) => /^ai-/i.test(langOf(s)) || s.ai_type === 1;
        const manual = subs.filter((s) => !isAsr(s));
        const asr = subs.filter(isAsr);
        const pick = (list, re) => list.find((s) => re.test(langOf(s)));
        const zhCN = /^(?:ai-)?zh([-_]?(cn|hans))/i;
        const zh = /^(?:ai-)?zh/i;
        const en = /^(?:ai-)?en/i;

        return pick(manual, zhCN)
            || pick(manual, zh)
            || pick(manual, en)
            || pick(asr, zhCN)
            || pick(asr, zh)
            || pick(asr, en)
            || manual[0]
            || asr[0]
            || null;
    }

    function mapBilibiliBody(json) {
        const body = json && Array.isArray(json.body) ? json.body : [];
        return body.map((item) => {
            const text = String((item && item.content) || '').replace(/\s+/g, ' ').trim();
            return {
                tSec: Math.max(0, Math.floor(Number(item && item.from) || 0)),
                text: text
            };
        }).filter((s) => s.text);
    }

    // ========== 分片 ==========

    // 按时间戳边界切分，绝不切断单条字幕。
    // 返回 { chunks:[{segments,text,startSec}], truncated, totalChunks }；
    // totalChunks 是"不设上限时需要几片"，truncated 为 true 时调用方要在结果里提示用户。
    function chunkSegments(segments, options) {
        const opts = options || {};
        const chunkChars = Math.max(1, opts.chunkChars || LIMITS.chunkChars);
        const maxChunks = Math.max(1, opts.maxChunks || LIMITS.maxChunks);
        const list = (Array.isArray(segments) ? segments : []).filter((s) => s && s.text);

        const raw = [];
        let cur = [];
        let curLen = 0;
        list.forEach((seg) => {
            const lineLen = ('[' + formatTimestamp(seg.tSec) + '] ' + seg.text).length + 1;
            if (cur.length && curLen + lineLen > chunkChars) {
                raw.push(cur);
                cur = [];
                curLen = 0;
            }
            cur.push(seg);
            curLen += lineLen;
        });
        if (cur.length) raw.push(cur);

        const truncated = raw.length > maxChunks;
        return {
            chunks: raw.slice(0, maxChunks).map((segs) => ({
                segments: segs,
                text: buildTimestampedText(segs),
                startSec: segs.length ? segs[0].tSec : 0
            })),
            truncated: truncated,
            totalChunks: raw.length
        };
    }

    // 没有时间信息时的兜底分片：按行累积，超长行硬切。
    // 目前两个适配器都产出 segments，这条路径主要服务"手动粘贴纯文本字幕"。
    // 实现上先切成"不超过预算的单元"（保留换行符），再顺序装箱，
    // 这样各分片原样拼回去就是完整文本，不会在分片缝里丢换行。
    function chunkText(text, options) {
        const opts = options || {};
        const chunkChars = Math.max(1, opts.chunkChars || LIMITS.chunkChars);
        const maxChunks = Math.max(1, opts.maxChunks || LIMITS.maxChunks);
        const source = String(text || '').replace(/\r\n/g, '\n');

        const units = [];
        const lines = source.split('\n');
        lines.forEach((line, idx) => {
            let rest = line + (idx < lines.length - 1 ? '\n' : '');
            while (rest.length > chunkChars) {
                units.push(rest.slice(0, chunkChars));
                rest = rest.slice(chunkChars);
            }
            if (rest) units.push(rest);
        });

        const raw = [];
        let cur = '';
        units.forEach((unit) => {
            if (cur && cur.length + unit.length > chunkChars) {
                raw.push(cur);
                cur = '';
            }
            cur += unit;
        });
        if (cur.trim()) raw.push(cur);

        const truncated = raw.length > maxChunks;
        return {
            chunks: raw.slice(0, maxChunks).map((t) => ({ text: t, segments: null, startSec: 0 })),
            truncated: truncated,
            totalChunks: raw.length
        };
    }

    // ========== 时间为链接 ==========

    function escapeAttr(s) {
        return String(s)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    // 把模型输出里的 [mm:ss] 转成可点击链接。
    // 链接一律由代码拼（modelPrompt 明令禁止模型输出 URL），视频 id 解析失败时返回空串，
    // 调用方据此整体降级为纯文本时间戳。
    function buildTimestampUrl(info, tSec) {
        if (!info) return '';
        const sec = Math.max(0, Math.floor(Number(tSec) || 0));
        if (info.source === 'youtube' && info.videoId) {
            return 'https://www.youtube.com/watch?v=' + encodeURIComponent(info.videoId) + '&t=' + sec + 's';
        }
        if (info.source === 'bilibili') {
            const id = info.bvid || (info.aid ? 'av' + info.aid : '');
            if (!id) return '';
            const p = Number(info.p) > 0 ? Number(info.p) : 1;
            return 'https://www.bilibili.com/video/' + id + '?p=' + p + '&t=' + sec;
        }
        return '';
    }

    // 逐行处理，同一行只转第一个时间戳（其余保留纯文本）。
    // 超出视频总时长的视为模型幻觉：去掉该时间戳、保留后面的文字，不报错。
    // html=true 时输出 <a> 标签（用于侧边栏摘要编辑器），否则输出 Markdown 链接。
    function linkifyTimestamps(text, options) {
        const opts = options || {};
        const buildUrl = typeof opts.buildUrl === 'function' ? opts.buildUrl : null;
        const durationSec = Number(opts.durationSec) || 0;
        const source = String(text == null ? '' : text);
        if (!buildUrl) return source;

        return source.split('\n').map((line) => {
            let done = false;
            const re = new RegExp(TIMESTAMP_RE.source, 'g');
            return line.replace(re, (match, hh, mm, ss) => {
                if (done) return match;
                done = true;
                const total = (hh ? Number(hh) : 0) * 3600 + Number(mm) * 60 + Number(ss);
                const url = buildUrl(total);
                if (!url) return match;
                if (durationSec > 0 && total > durationSec) return '';
                const label = formatTimestamp(total);
                if (opts.html) {
                    return '<a href="' + escapeAttr(url) + '" target="_blank" rel="noopener noreferrer" data-flomo-timestamp="1">[' + label + ']</a>';
                }
                return '[' + label + '](' + url + ')';
            });
        }).join('\n');
    }

    // ========== 站点识别 ==========

    function extractYouTubeInfo(url) {
        let u;
        try {
            u = new URL(url);
        } catch (e) {
            return null;
        }
        const host = u.hostname.replace(/^www\./, '').toLowerCase();
        const isYouTube = host === 'youtube.com' || host === 'm.youtube.com'
            || host === 'music.youtube.com' || host === 'youtu.be';
        if (!isYouTube) return null;

        let videoId = '';
        if (host === 'youtu.be') {
            videoId = u.pathname.split('/').filter(Boolean)[0] || '';
        } else if (u.pathname === '/watch') {
            videoId = u.searchParams.get('v') || '';
        } else {
            const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/);
            if (m) videoId = m[1];
        }
        if (!videoId) return null;
        return { source: 'youtube', videoId: videoId };
    }

    // 只从 URL 取站点信息：content script 在隔离世界，读不到页面的 __INITIAL_STATE__，
    // aid/cid/时长一律由后面的公开接口补全（见 fetchBilibiliByInfo）。
    function extractBilibiliInfo(url) {
        let u;
        try {
            u = new URL(url);
        } catch (e) {
            return null;
        }
        const host = u.hostname.replace(/^www\./, '').toLowerCase();
        if (host !== 'bilibili.com' && host !== 'm.bilibili.com') return null;

        const m = u.pathname.match(/\/video\/(BV[0-9A-Za-z]+|av\d+)/i);
        if (!m) return null;
        const raw = m[1];
        const isBv = /^BV/i.test(raw);
        const aidFromUrl = /^av/i.test(raw) ? Number(raw.slice(2)) : 0;
        const p = Math.max(1, Number(u.searchParams.get('p')) || 1);

        return {
            source: 'bilibili',
            bvid: isBv ? raw : '',
            aid: aidFromUrl,
            p: p
        };
    }

    // 从「视频页 URL」或「时间戳跳转 URL」里提取同一性标识。
    // 用于判断点击摘要里的时间戳时，当前标签页是否已经在看同一个视频：
    //   同一个 → 直接拨 video.currentTime；不同 → 交后台新开标签页。
    // 只看视频 id（B站 还要比 p），忽略 t / spm / vd_source 等无关 query。
    function videoKeyFromUrl(url) {
        const yt = extractYouTubeInfo(url);
        if (yt && yt.videoId) return { source: 'youtube', key: yt.videoId, p: 1 };
        const bi = extractBilibiliInfo(url);
        if (bi && (bi.bvid || bi.aid)) {
            return {
                source: 'bilibili',
                key: bi.bvid || ('av' + bi.aid),
                p: Math.max(1, Number(bi.p) || 1)
            };
        }
        return null;
    }

    function isSameVideoUrl(a, b) {
        const ka = videoKeyFromUrl(a);
        const kb = videoKeyFromUrl(b);
        if (!ka || !kb) return false;
        if (ka.source !== kb.source || ka.key !== kb.key) return false;
        // B站 分 P 不同就是另一集；YouTube 没有分 P
        return ka.p === kb.p;
    }

    // 从时间戳跳转链接里读出秒数：YouTube 是 `t=125s`，B站 是 `t=125`。
    // parseInt 同时吃掉两种写法；解析不出来就退回"新开页面"的旧行为。
    function timestampSecFromUrl(url) {
        try {
            const raw = new URL(url).searchParams.get('t');
            if (raw == null || raw === '') return null;
            const n = parseInt(raw, 10);
            return Number.isFinite(n) && n >= 0 ? n : null;
        } catch (e) {
            return null;
        }
    }

    // ========== YouTube 适配器 ==========

    function isAbortError(e) {
        return !!e && (e.name === 'AbortError' || e.code === 20);
    }

    // content script 与页面主世界隔离：读不到 ytInitialPlayerResponse / 播放器实例方法。
    // 由 background 用 chrome.scripting.executeScript({world:'MAIN'}) 代取播放器数据与字幕正文。
    function requestRuntime(action, payload) {
        return new Promise((resolve) => {
            try {
                chrome.runtime.sendMessage(Object.assign({ action: action }, payload || {}), (resp) => {
                    if (chrome.runtime.lastError) {
                        resolve({ ok: false, error: chrome.runtime.lastError.message || 'runtime error' });
                        return;
                    }
                    resolve(resp || { ok: false, error: 'no response' });
                });
            } catch (e) {
                resolve({ ok: false, error: String((e && e.message) || e) });
            }
        });
    }

    async function fetchYouTubeTranscript(signal) {
        const player = await requestRuntime('getYouTubePlayerData');
        if (!player || !player.ok) {
            return {
                ok: false,
                reason: player && player.reason === 'no-player' ? 'unsupported' : 'network',
                detail: player && player.error
            };
        }

        const tracks = Array.isArray(player.tracks) ? player.tracks : [];
        if (!tracks.length) return { ok: false, reason: 'no-caption' };

        const track = pickYouTubeTrack(tracks);
        if (!track || !track.baseUrl) return { ok: false, reason: 'no-caption' };

        let url;
        try {
            // baseUrl 里带 signature/expire/sparams，只允许加参数，不能重组；
            // 用 URL 追加 fmt=json3 是最安全的做法。
            const u = new URL(track.baseUrl, location.href);
            u.searchParams.set('fmt', 'json3');
            url = u.toString();
        } catch (e) {
            return { ok: false, reason: 'parse' };
        }

        if (signal && signal.aborted) return { ok: false, reason: 'aborted' };
        const caption = await requestRuntime('fetchYouTubeCaption', { url: url });
        if (!caption || !caption.ok) {
            return {
                ok: false,
                reason: 'network',
                detail: caption && (caption.error || ('http:' + caption.status))
            };
        }
        // 实测：签名校验失败与"该视频无字幕"都是 200 + 空 body，代码侧无法区分。
        // 这里按设计要求归为 not-logged-in，但 YouTube 的提示文案会统一成"当前网络环境无法获取"。
        if (!caption.text) return { ok: false, reason: 'not-logged-in' };

        let json;
        try {
            json = JSON.parse(caption.text);
        } catch (e) {
            return { ok: false, reason: 'parse' };
        }

        const segments = mapYouTubeJson3(json);
        if (!segments.length) return { ok: false, reason: 'no-caption' };

        const info = extractYouTubeInfo(location.href) || {};
        return {
            ok: true,
            text: buildTimestampedText(segments),
            segments: segments,
            lang: track.languageCode || track.lang || '',
            trackKind: track.kind === 'asr' ? 'asr' : 'manual',
            durationSec: Number(player.durationSec) || null,
            info: info
        };
    }

    function youtubeMeta() {
        const info = extractYouTubeInfo(location.href);
        if (!info) return null;
        return {
            title: document.title,
            durationSec: null,   // 时长以 fetch 时主世界返回的 videoDetails 为准
            partIndex: 1,
            partCount: 1,
            cacheKey: info.videoId,
            videoInfo: info
        };
    }

    const youtubeProvider = {
        id: 'youtube',
        match: function (url) {
            return !!extractYouTubeInfo(url);
        },
        getMeta: youtubeMeta,
        fetch: fetchYouTubeTranscript
    };

    // ========== B站 适配器 ==========

    // 统一的 JSON 请求：把网络/状态码/解析错误收敛成 reason + detail，
    // detail 只进 console 与诊断，不进用户 toast。
    async function fetchJson(url, signal, credentials) {
        let res;
        try {
            res = await fetch(url, { credentials: credentials || 'include', signal: signal });
        } catch (e) {
            return {
                ok: false,
                reason: isAbortError(e) ? 'aborted' : 'network',
                detail: 'fetch: ' + String((e && e.message) || e)
            };
        }
        if (!res.ok) {
            return { ok: false, reason: 'network', detail: 'http:' + res.status };
        }
        try {
            return { ok: true, json: await res.json() };
        } catch (e) {
            return {
                ok: false,
                reason: 'parse',
                detail: 'json: ' + String((e && e.message) || e)
            };
        }
    }

    // wbi 密钥是公开的：nav 未登录也返回 wbi_img（实测），用 omit 避免无谓地带 cookie
    async function fetchWbiKeysFromNav(signal) {
        const r = await fetchJson('https://api.bilibili.com/x/web-interface/nav', signal, 'omit');
        if (!r.ok) return null;
        const img = r.json && r.json.data && r.json.data.wbi_img;
        if (!img || !img.img_url || !img.sub_url) return null;
        const pick = (u) => String(u).split('/').pop().split('.')[0];
        return { imgKey: pick(img.img_url), subKey: pick(img.sub_url) };
    }

    // B站 全链路都不依赖页面全局变量：
    //   URL → view 接口（aid / 当前分 P 的 cid / 时长 / 标题）→ nav（wbi 密钥）→ 签名请求 → 字幕 JSON
    // 这样在 content script 的隔离世界里也能工作，且 SPA 换分 P 时按 ?p= 取对应 cid。
    async function fetchBilibiliByInfo(info, signal) {
        if (!info || (!info.bvid && !info.aid)) {
            return { ok: false, reason: 'unsupported', detail: 'no-bvid-aid' };
        }

        const viewQuery = info.bvid
            ? 'bvid=' + encodeURIComponent(info.bvid)
            : 'aid=' + encodeURIComponent(info.aid);
        const view = await fetchJson('https://api.bilibili.com/x/web-interface/view?' + viewQuery, signal, 'include');
        if (!view.ok) return view;

        const viewJson = view.json || {};
        if (viewJson.code !== 0) {
            // -404 视频不存在 / 62002/62004 不可见：对用户而言都是"这个视频拿不到字幕"
            if (viewJson.code === -404 || viewJson.code === 62002 || viewJson.code === 62004) {
                return { ok: false, reason: 'no-caption', detail: 'view-code:' + viewJson.code };
            }
            return { ok: false, reason: 'network', detail: 'view-code:' + viewJson.code };
        }

        const data = viewJson.data || {};
        const pages = Array.isArray(data.pages) ? data.pages : [];
        const wanted = Math.max(1, Number(info.p) || 1);
        const pageIndex = pages.length ? Math.min(wanted, pages.length) : wanted;
        const page = pages[pageIndex - 1] || null;
        const aid = Number(data.aid) || Number(info.aid) || 0;
        const cid = Number((page && page.cid) || data.cid) || 0;
        if (!aid || !cid) {
            return { ok: false, reason: 'network', detail: 'no-aid-cid' };
        }
        const durationSec = Number((page && page.duration) || data.duration) || null;

        const keys = await fetchWbiKeysFromNav(signal);
        if (!keys) return { ok: false, reason: 'network', detail: 'no-wbi-keys' };

        const signed = buildWbiQuery({ aid: aid, cid: cid }, keys.imgKey, keys.subKey);
        if (!signed) return { ok: false, reason: 'network', detail: 'wbi-sign' };

        const player = await fetchJson('https://api.bilibili.com/x/player/wbi/v2?' + signed.query, signal, 'include');
        if (!player.ok) return player;

        const playerJson = player.json || {};
        if (playerJson.code === -101) return { ok: false, reason: 'not-logged-in' };
        if (playerJson.code !== 0) {
            return { ok: false, reason: 'network', detail: 'player-code:' + playerJson.code };
        }

        const subtitle = (playerJson.data && playerJson.data.subtitle) || {};
        const subs = subtitle.subtitles || [];
        if (!subs.length) return { ok: false, reason: 'no-caption' };

        const sub = pickBilibiliSubtitle(subs);
        if (!sub || !sub.subtitle_url) return { ok: false, reason: 'no-caption' };

        // 红线：这里对 URL 只允许补协议前缀。查询串里的 auth_key 就是签名，
        // 截断、重排、增删参数都会 403（denied by req auth: no url arg auth_key）。
        let subUrl = String(sub.subtitle_url);
        if (subUrl.indexOf('//') === 0) {
            subUrl = 'https:' + subUrl;
        } else if (subUrl.indexOf('http://') === 0) {
            subUrl = 'https://' + subUrl.slice('http://'.length);
        }

        // 字幕 CDN 允许匿名取；不带上页面 cookie，减少无谓的凭证暴露
        const subRes = await fetchJson(subUrl, signal, 'omit');
        if (!subRes.ok) return subRes;

        const segments = mapBilibiliBody(subRes.json);
        if (!segments.length) return { ok: false, reason: 'no-caption' };

        return {
            ok: true,
            text: buildTimestampedText(segments),
            segments: segments,
            lang: sub.lan || sub.lan_doc || '',
            // ai- 前缀才是可靠依据：ai_type=0 的 ai-zh 依然是 AI 识别字幕，
            // 标成 manual 会让诊断日志误导（旧实现就踩了这个坑）
            trackKind: /^ai-/i.test(String(sub.lan || '')) || sub.ai_type === 1 ? 'asr' : 'manual',
            durationSec: durationSec,
            title: data.title || document.title,
            partCount: pages.length || 1,
            info: {
                source: 'bilibili',
                bvid: info.bvid || data.bvid || '',
                aid: aid,
                p: pageIndex
            }
        };
    }

    async function fetchBilibiliTranscript(signal) {
        return fetchBilibiliByInfo(extractBilibiliInfo(location.href), signal);
    }

    function bilibiliMeta() {
        const info = extractBilibiliInfo(location.href);
        if (!info) return null;
        return {
            title: document.title,
            durationSec: null,   // 时长以 view 接口返回的当前分 P 为准
            partIndex: info.p,
            partCount: 1,
            cacheKey: String(info.bvid || info.aid) + ':p' + info.p,
            videoInfo: info
        };
    }

    const bilibiliProvider = {
        id: 'bilibili',
        match: function (url) {
            return !!extractBilibiliInfo(url);
        },
        getMeta: bilibiliMeta,
        fetch: fetchBilibiliTranscript
    };

    // 注册表：首个 match() 命中生效
    const PROVIDERS = [youtubeProvider, bilibiliProvider];

    function getProvider(url) {
        for (let i = 0; i < PROVIDERS.length; i++) {
            try {
                if (PROVIDERS[i].match(url)) return PROVIDERS[i];
            } catch (e) {
                // 单个适配器匹配异常不能影响其它站点
            }
        }
        return null;
    }

    return {
        LIMITS: LIMITS,
        PROVIDERS: PROVIDERS,
        getProvider: getProvider,
        // 纯函数（供 Node 单测）
        md5: md5,
        getMixinKey: getMixinKey,
        buildWbiQuery: buildWbiQuery,
        formatTimestamp: formatTimestamp,
        parseTimestampedText: parseTimestampedText,
        buildTimestampedText: buildTimestampedText,
        pickYouTubeTrack: pickYouTubeTrack,
        pickBilibiliSubtitle: pickBilibiliSubtitle,
        mapYouTubeJson3: mapYouTubeJson3,
        mapBilibiliBody: mapBilibiliBody,
        chunkSegments: chunkSegments,
        chunkText: chunkText,
        buildTimestampUrl: buildTimestampUrl,
        linkifyTimestamps: linkifyTimestamps,
        extractYouTubeInfo: extractYouTubeInfo,
        extractBilibiliInfo: extractBilibiliInfo,
        videoKeyFromUrl: videoKeyFromUrl,
        isSameVideoUrl: isSameVideoUrl,
        timestampSecFromUrl: timestampSecFromUrl,
        // 供单测/集成测试注入固定站点信息；生产代码只通过 location.href 调用
        fetchBilibiliByInfo: fetchBilibiliByInfo
    };
});
