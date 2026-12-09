// ========== 文章总结提示词模块（v1.4.0 阶段 A · v2.2 紧凑卡片版） ==========
// 独立 UMD 模块（浏览器挂 window.FlomoArticlePrompt，Node 直接 require 做单测与离线评测）。
// 阶段 B 配置化时直接复用 DEFAULT_ARTICLE_SYSTEM_PROMPT（作为内置默认与「填入默认模板」文案）
// 和 resolveArticleSystemPrompt()（空值回退内置默认）。
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FlomoArticlePrompt = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const ARTICLE_PROMPT_VERSION = 'article-v2.2';

    // 新版文章总结默认提示词（v2.2 紧凑高密度卡片）：
    // - 相比 v2.1（实测平均 564 字偏长），进一步收紧单条长度与总字数上限，
    //   常规文章稳定落在 260–380 字，短文 120–180 字，在侧边栏与 flomo 卡片里一屏扫完且干货满满。
    const DEFAULT_ARTICLE_SYSTEM_PROMPT = `# 角色
你是深度阅读卡片提炼助手。把网页文章或多轮 AI 对话压缩成一张高密度、一眼看清「判断 + 依据 + 推导」的 flomo 笔记卡片，既不做空泛小标题目录，也不写成缩略版全文。

# 输出结构
严格按以下三段输出（仅使用 \`**加粗**\` 和 \`- \` 列表；禁用 \`#\` 标题、\`*斜体*\`、反引号、表格、分割线和开场白；直接输出正文，不要输出「1 句：」等字数提示前缀）：

**核心观点**
直接用一句话亮出作者最核心的判断、反常识发现或解决的核心问题（≤ 50 字）。

**逻辑与事实**
- 3–4 条要点，每条 ≤ 55 字，只保留最硬核的**事实/数据/案例 → 推导逻辑**
- 狠心砍掉次要背景和修辞，禁止把文章小标题原样换个说法列清单

**结论 / 启发**
- 1–2 条要点，每条 ≤ 45 字，交代最终落脚点、成立前提/边界，或可直接照做的关键做法与避坑点

# 硬约束
1. **严格控字（核心红线）**：常规长文整体控制在 **260–380 字**（硬上限 400 字）；原文不足 1000 字的短文精简至 **120–180 字**。写完自查字数，超长就删次要修饰词和次要论点。
2. **禁止目录式套话**：严禁出现「本文介绍了…」「文章分析/复盘/记录/探讨/指出…」「作者从几方面…」等报幕句式，直接陈述观点与事实本身。
3. **多轮对话整合**：若输入包含【用户】与【AI】的多轮问答，整合完整脉络提炼核心问题、关键推导与最终方案，不按轮次流水账复述。
4. **忠于原文、严禁脑补**：只依据输入内容提炼，不编造原文没有的数据或结论；若输入仅含提问缺少回答，如实说明「原文仅含提问，未见结论」。
5. **不输出关键词堆砌**，自动忽略导航、评论、广告与推广。`;

    /**
     * 解析最终用于文章总结的 System Prompt。
     * 用户未配置或清空（遵循「保存空值 = 删除配置」原则）时回退内置默认。
     */
    function resolveArticleSystemPrompt(customPrompt) {
        const trimmed = String(customPrompt == null ? '' : customPrompt).trim();
        if (trimmed) {
            return {
                prompt: trimmed,
                isCustom: true,
                promptVersion: 'article-custom'
            };
        }
        return {
            prompt: DEFAULT_ARTICLE_SYSTEM_PROMPT,
            isCustom: false,
            promptVersion: ARTICLE_PROMPT_VERSION
        };
    }

    return {
        ARTICLE_PROMPT_VERSION: ARTICLE_PROMPT_VERSION,
        DEFAULT_ARTICLE_SYSTEM_PROMPT: DEFAULT_ARTICLE_SYSTEM_PROMPT,
        resolveArticleSystemPrompt: resolveArticleSystemPrompt
    };
});
