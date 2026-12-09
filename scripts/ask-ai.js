// ========== 「去问 AI」纯函数与预设注册表 ==========
// 抽成独立 UMD 模块（浏览器挂 window.FlomoAskAi，Node 直接 require 做单测），
// 覆盖：提示词拼装、由 AI 总结 Base URL 推导官网 Chat 地址、5 家内置适配器识别、
// 同源标签页匹配规则与 URL 安全校验。
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FlomoAskAi = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    // 内置自动适配的 5 家 AI 网页（顺序即设置页预设按钮顺序）
    const PRESETS = [
        {
            id: 'deepseek',
            label: 'DeepSeek',
            url: 'https://chat.deepseek.com/',
            hosts: ['chat.deepseek.com']
        },
        {
            id: 'chatgpt',
            label: 'ChatGPT',
            url: 'https://chatgpt.com/',
            hosts: ['chatgpt.com', 'chat.openai.com']
        },
        {
            id: 'gemini',
            label: 'Gemini',
            url: 'https://gemini.google.com/',
            hosts: ['gemini.google.com']
        },
        {
            id: 'qwen',
            label: '通义千问',
            url: 'https://tongyi.aliyun.com/',
            hosts: [
                'tongyi.aliyun.com',
                'qianwen.aliyun.com',
                'chat.qwen.ai',
                'qianwen.com',
                'www.qianwen.com',
                'tongyi.com',
                'www.tongyi.com'
            ]
        },
        {
            id: 'kimi',
            label: 'Kimi',
            url: 'https://www.kimi.com/',
            hosts: ['www.kimi.com', 'kimi.com', 'kimi.moonshot.cn']
        }
    ];

    /**
     * 拼装「去问 AI」默认提示词（v1.4.0 改为换行分隔：
     * 用 \n 明确截断 URL 边界，避免 Gemini/ChatGPT 等富文本输入框的自动超链接把后续中文吞进 <a> 下划线并干扰中文输入法）
     */
    function buildAskAiPrompt(pageUrl) {
        const clean = String(pageUrl == null ? '' : pageUrl).trim();
        if (!clean) return '';
        return `阅读这篇文章 ${clean}\n回答我的几个问题：`;
    }

    /**
     * 校验用户填写的模型官网地址：仅允许 http(s)，拒绝 javascript:/file:/chrome: 等协议。
     * 返回 { ok: true, url } 或 { ok: false, reason }
     */
    function validateAskAiUrl(raw) {
        const s = String(raw == null ? '' : raw).trim();
        if (!s) return { ok: false, reason: 'empty' };
        let parsed;
        try {
            parsed = new URL(s);
        } catch (e) {
            return { ok: false, reason: 'invalid' };
        }
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            return { ok: false, reason: 'protocol' };
        }
        if (!parsed.hostname) {
            return { ok: false, reason: 'invalid' };
        }
        return { ok: true, url: parsed.href };
    }

    /**
     * 根据用户已配置的「AI 总结 API Base URL」自动推导对应官网 Chat 地址。
     * 硅基流动 / OpenRouter / 未知中转站无主流官网 Chat，返回空串交由用户从预设选择或手填。
     */
    function deriveAskAiUrlFromBaseUrl(baseUrl) {
        const s = String(baseUrl == null ? '' : baseUrl).trim().toLowerCase();
        if (!s) return '';
        let host = '';
        try {
            host = new URL(s).hostname.toLowerCase();
        } catch (e) {
            // 容错：用户可能漏写了 https://
            try {
                host = new URL('https://' + s).hostname.toLowerCase();
            } catch (e2) {
                return '';
            }
        }

        // 明确排除聚合中转平台，避免错误猜测
        if (host.includes('siliconflow') || host.includes('openrouter')) {
            return '';
        }
        if (host === 'deepseek.com' || host.endsWith('.deepseek.com')) {
            return 'https://chat.deepseek.com/';
        }
        if (host === 'openai.com' || host.endsWith('.openai.com')) {
            return 'https://chatgpt.com/';
        }
        if (host.includes('generativelanguage.googleapis.com') || host.includes('gemini.google.com')) {
            return 'https://gemini.google.com/';
        }
        if (host.includes('dashscope.aliyuncs.com') || host.endsWith('.qwen.ai') || host === 'qwen.ai' || host.includes('tongyi.aliyun.com')) {
            return 'https://tongyi.aliyun.com/';
        }
        if (host === 'moonshot.cn' || host.endsWith('.moonshot.cn') || host === 'kimi.com' || host.endsWith('.kimi.com')) {
            return 'https://www.kimi.com/';
        }
        if (host === 'anthropic.com' || host.endsWith('.anthropic.com')) {
            return 'https://claude.ai/';
        }
        return '';
    }

    /**
     * 识别目标地址是否命中内置 5 家适配器之一；未命中返回 null（走剪贴板降级）。
     */
    function matchAskAiPreset(rawUrl) {
        const checked = validateAskAiUrl(rawUrl);
        if (!checked.ok) return null;
        const host = new URL(checked.url).hostname.toLowerCase();
        for (let i = 0; i < PRESETS.length; i++) {
            const p = PRESETS[i];
            if (p.hosts.indexOf(host) !== -1) {
                return p;
            }
        }
        return null;
    }

    /**
     * 判断某个已打开的浏览器标签页是否与目标 AI 网页属于同一站点（用于复用标签页）。
     * - 若两者命中同一预设（如 chat.openai.com 与 chatgpt.com、tongyi.aliyun.com 与 chat.qwen.ai），视为同站；
     * - 否则按 hostname 完全一致判定（忽略协议与路径差异）。
     */
    function isSameAiOrigin(tabUrl, targetUrl) {
        const tabCheck = validateAskAiUrl(tabUrl);
        const targetCheck = validateAskAiUrl(targetUrl);
        if (!tabCheck.ok || !targetCheck.ok) return false;

        const tabPreset = matchAskAiPreset(tabCheck.url);
        const targetPreset = matchAskAiPreset(targetCheck.url);
        if (tabPreset && targetPreset) {
            return tabPreset.id === targetPreset.id;
        }

        const tabHost = new URL(tabCheck.url).hostname.toLowerCase();
        const targetHost = new URL(targetCheck.url).hostname.toLowerCase();
        return tabHost === targetHost;
    }

    return {
        PRESETS: PRESETS,
        buildAskAiPrompt: buildAskAiPrompt,
        validateAskAiUrl: validateAskAiUrl,
        deriveAskAiUrlFromBaseUrl: deriveAskAiUrlFromBaseUrl,
        matchAskAiPreset: matchAskAiPreset,
        isSameAiOrigin: isSameAiOrigin
    };
});
