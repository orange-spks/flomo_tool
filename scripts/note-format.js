// ========== 标签与笔记正文的纯函数 ==========
// 从 content.js 抽出：这部分逻辑（迁移、去重、空值语义、条件标签）是本轮风险最集中的地方，
// 埋在 submitBtn 的 click 闭包里完全不可测。抽成独立文件后 Node 侧可直接 require 做单测。
// 双出口：Node（module.exports）/ 浏览器（window.FlomoNoteFormat）。
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FlomoNoteFormat = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    // flomo 标签长度上限（保守值，仅拦明显异常的输入）
    var MAX_TAG_LENGTH = 30;

    // 归一化单个标签
    // 返回 { ok: true, tag: '#xxx' } 或 { ok: false, reason }
    //
    // 注意空白检查的位置：必须在"按 / 分段并逐段 trim"之后做，而不是对整串做。
    // 否则 " 书摘 / 网页摘录 / " 这种各段之间有空格但段内干净的合法输入会被误判为 space；
    // 而 "foo bar" 这种段内真有空格的仍然要拦下。
    function normalizeTag(raw) {
        var s = String(raw == null ? '' : raw).trim();
        if (!s) return { ok: false, reason: 'empty' };
        // 去掉开头的所有 #，展示时统一补回一个
        var body = s.replace(/^#+/, '');
        if (!body) return { ok: false, reason: 'empty' };
        // 中间不允许再出现 #
        if (body.indexOf('#') !== -1) return { ok: false, reason: 'hash' };
        // 按 / 分段，逐段 trim，丢弃空段；段内若仍有空白则非法
        var segs = body.split('/');
        var kept = [];
        for (var i = 0; i < segs.length; i++) {
            var seg = segs[i].trim();
            if (!seg) continue;
            if (/\s/.test(seg)) return { ok: false, reason: 'space' };
            kept.push(seg);
        }
        if (!kept.length) return { ok: false, reason: 'empty' };
        body = kept.join('/');
        if (body.length > MAX_TAG_LENGTH) return { ok: false, reason: 'too-long' };
        return { ok: true, tag: '#' + body };
    }

    // 解析一个输入框（可能含空格/逗号分隔的多个标签）
    // 返回 { ok: true, tags: [...] } 或 { ok: false, reason, raw }
    function parseTagInput(raw) {
        var s = String(raw == null ? '' : raw).trim();
        if (!s) return { ok: true, tags: [] };
        // 半角空格、全角空格、中英文逗号都视为分隔符
        var parts = s.split(/[\s,，、]+/);
        var tags = [];
        for (var i = 0; i < parts.length; i++) {
            var p = parts[i];
            if (!p) continue;
            var r = normalizeTag(p);
            if (!r.ok) return { ok: false, reason: r.reason, raw: p };
            if (tags.indexOf(r.tag) === -1) tags.push(r.tag);
        }
        return { ok: true, tags: tags };
    }

    // 推导"规则标签"
    // 顺序固定为：摘录标签在前、默认标签在后 —— 必须与 v1.0.0 的输出顺序逐字节一致
    //（旧版：isExcerpt ? '#书摘文摘/网页摘录 #00-input' : '#00-input'）
    function deriveRuleTags(opts) {
        opts = opts || {};
        var out = [];
        function push(list) {
            for (var i = 0; i < list.length; i++) {
                if (out.indexOf(list[i]) === -1) out.push(list[i]);
            }
        }
        if (opts.isExcerpt) {
            var e = parseTagInput(opts.tagExcerpt);
            if (e.ok) push(e.tags);
        }
        var a = parseTagInput(opts.tagAlways);
        if (a.ok) push(a.tags);
        return out;
    }

    // 拼装提交给 flomo 的正文
    // 字段顺序与 v1.0.0 完全一致：标签 → 💭感想 → ✍️摘要 → 📝原文 → 🔗链接
    // 任意字段为空时，连字段名一起省略
    function buildNoteContent(opts) {
        opts = opts || {};
        var tags = opts.tags || [];
        var title = String(opts.title == null ? '' : opts.title);
        var link = String(opts.link == null ? '' : opts.link);
        var summary = String(opts.summary == null ? '' : opts.summary);
        var thoughts = String(opts.thoughts == null ? '' : opts.thoughts);

        var parts = [];
        var tagLine = tags.join(' ').trim();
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
