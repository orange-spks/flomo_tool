// ========== 标签与笔记正文的纯函数 ==========
// 从 content.js 抽出：这部分逻辑（迁移、去重、空值语义、条件标签）是本轮风险最集中的地方，
// 埋在 submitBtn 的 click 闭包里完全不可测。抽成独立文件后 Node 侧可直接 require 做单测。
// 双出口：Node（module.exports）/ 浏览器（window.FlomoNoteFormat）。
//
// 约定：任何用户输入的标签行统一走 parseTagInput，不要在调用侧自行切分/归一化。
// 调用侧若再复制一份 split(/[\s,，、]+/) 之类的逻辑，两处规则迟早就分叉。
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FlomoNoteFormat = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    // flomo 标签长度上限（保守值，仅拦明显异常的输入）
    // 计量口径：这里限制的是去掉 '#' 之后的 body 长度，按 UTF-16 码元计，
    // 一个 emoji 可能算 2（例如 16 个 📚 就会触发上限）。因此 UI 文案不能简单写"30 个字"。
    const MAX_TAG_LENGTH = 30;

    // 归一化单个标签
    // 返回 { ok: true, tag: '#xxx' } 或 { ok: false, reason }
    // reason 取值：'empty' | 'hash' | 'invisible' | 'space' | 'too-long'
    //
    // 关于空白检查的位置：必须在"按 / 分段并逐段 trim"之后做，而不是对整串做，
    // 否则 "foo bar" 这种段内真有空格的会被当成合法标签放过。
    // 注意：这个顺序只对直接调用 normalizeTag 的场合生效（例如配置里的单个标签值）。
    // 走 parseTagInput 时，' 书摘 / 网页摘录 / ' 会在进入本函数前先被空白切成多个 token
    //（'/' 两侧的空格会切出孤立的 '/'），根本到不了这段逻辑；孤立 '/' 还会归一化成空标签，
    // 导致整行失败。即：通过 parseTagInput 输入时，'/' 两侧不能留空格。
    function normalizeTag(raw) {
        const s = String(raw == null ? '' : raw).trim();
        if (!s) return { ok: false, reason: 'empty' };
        // 去掉开头的所有 #，展示时统一补回一个
        let body = s.replace(/^#+/, '');
        if (!body) return { ok: false, reason: 'empty' };
        // 中间不允许再出现 #
        if (body.indexOf('#') !== -1) return { ok: false, reason: 'hash' };
        // 零宽字符不算空白（\s 匹配不到），但用户肉眼无法分辨，必须单独拦掉，
        // 否则会产生看起来一模一样、实际不同的"坏标签"。
        if (/[\u200b\u200c\u200d\u2060]/.test(body)) return { ok: false, reason: 'invisible' };
        // 按 / 分段，逐段 trim，丢弃空段；段内若仍有空白则非法
        const segs = body.split('/');
        const kept = [];
        for (let i = 0; i < segs.length; i++) {
            const seg = segs[i].trim();
            if (!seg) continue;
            if (/\s/.test(seg)) return { ok: false, reason: 'space' };
            kept.push(seg);
        }
        if (!kept.length) return { ok: false, reason: 'empty' };
        body = kept.join('/');
        if (body.length > MAX_TAG_LENGTH) return { ok: false, reason: 'too-long' };
        return { ok: true, tag: '#' + body };
    }

    // 解析一个输入框（可能含空格、中英文逗号、顿号分隔的多个标签）
    // 返回 { ok: true, tags: [...] } 或 { ok: false, reason, raw }
    // raw 是首个非法的那个片段（token），不是调用方传入的原始整串。
    function parseTagInput(raw) {
        const s = String(raw == null ? '' : raw).trim();
        if (!s) return { ok: true, tags: [] };
        // 半角/全角空格、中英文逗号、顿号都视为分隔符
        const parts = s.split(/[\s,，、]+/);
        const tags = [];
        for (let i = 0; i < parts.length; i++) {
            const p = parts[i];
            if (!p) continue;
            const r = normalizeTag(p);
            if (!r.ok) return { ok: false, reason: r.reason, raw: p };
            if (tags.indexOf(r.tag) === -1) tags.push(r.tag);
        }
        return { ok: true, tags: tags };
    }

    // 推导"规则标签"
    // 顺序固定为：摘录标签在前、默认标签在后 —— 必须与 v1.0.0 的输出顺序逐字节一致
    //（旧版：isExcerpt ? '#书摘文摘/网页摘录 #00-input' : '#00-input'）
    //
    // 错误语义：配置非法时静默跳过整行（parseTagInput 是全有或全无，一个坏 token 会带走整行），
    // 这是刻意的——本函数不做兜底，调用方必须先校验配置并在 UI 上告警，否则用户会静默丢标签。
    function deriveRuleTags(opts) {
        opts = opts || {};
        const out = [];
        function push(list) {
            for (let i = 0; i < list.length; i++) {
                if (out.indexOf(list[i]) === -1) out.push(list[i]);
            }
        }
        if (opts.isExcerpt) {
            const e = parseTagInput(opts.tagExcerpt);
            if (e.ok) push(e.tags);
        }
        const a = parseTagInput(opts.tagAlways);
        if (a.ok) push(a.tags);
        return out;
    }

    // 拼装提交给 flomo 的正文
    // 字段顺序与 v1.0.0 完全一致：标签 → 💭感想 → ✍️摘要 → 📝原文 → 🔗链接
    // 任意字段为空时，连字段名一起省略
    // 约定：调用方保证 tags 已归一化且已去重（本函数只做 join，不再校验）。
    function buildNoteContent(opts) {
        opts = opts || {};
        const tags = opts.tags || [];
        const title = String(opts.title == null ? '' : opts.title);
        const link = String(opts.link == null ? '' : opts.link);
        const summary = String(opts.summary == null ? '' : opts.summary);
        const thoughts = String(opts.thoughts == null ? '' : opts.thoughts);

        const parts = [];
        const tagLine = tags.join(' ').trim();
        if (tagLine) parts.push(tagLine);
        if (thoughts.trim()) parts.push('💭感想：' + thoughts);
        if (summary.trim()) parts.push('✍️摘要：' + summary);
        if (title.trim()) parts.push('📝原文：' + title);
        if (link.trim()) parts.push('🔗链接：' + link);
        return parts.join('\n');
    }

    return {
        MAX_TAG_LENGTH: MAX_TAG_LENGTH,
        normalizeTag: normalizeTag,
        parseTagInput: parseTagInput,
        deriveRuleTags: deriveRuleTags,
        buildNoteContent: buildNoteContent
    };
});
