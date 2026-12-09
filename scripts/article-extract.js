// ========== 网页正文与多轮 AI 对话提取模块（v1.4.0 阶段 A） ==========
// 抽成独立 UMD 模块（浏览器挂 window.FlomoArticleExtract，Node 直接 require 做单测与离线评测），
// 解决旧版 getMainContent() 的三个核心问题：
//   1. .replace(/\s+/g, ' ') 拍扁所有换行，破坏标题/段落/列表层级；
//   2. .slice(0, 4000) 在 4000 字处硬腰斩，长文章后半段论据与结论完全丢失；
//   3. document.querySelector('article') 只取第一个 <article>，导致 ChatGPT/Claude 等
//      「每轮对话一个 <article>」的 AI 站点只能读到第一轮。
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FlomoArticleExtract = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    // 单次输入上限：对齐视频字幕单次阈值量级（3 万字），兼顾主流模型上下文与响应速度
    const MAX_ARTICLE_CHARS = 28000;
    const MIN_CANDIDATE_CHARS = 160;
    const MIN_TURN_CHARS = 2;

    // 需要整体跳过的标签（绝不进入提取结果）
    const SKIP_TAGS = new Set([
        'script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe', 'object', 'embed', 'audio', 'video'
    ]);

    // 结构性噪声标签
    const NOISE_TAGS = new Set(['nav', 'header', 'footer', 'aside']);
    const NOISE_ROLES = new Set(['navigation', 'banner', 'complementary', 'contentinfo', 'menu', 'menubar', 'dialog']);
    const NOISE_CLASS_RE = /(?:^|[\s_-])(nav|navbar|menu|sidebar|footer|header|breadcrumb|comment|comments|recommend|related|share|social|toolbar|toc|cookie|modal|popup|advert|ad-banner)(?:$|[\s_-])/i;

    // 需要产生换行/段落边界的块级标签
    const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
    const BLOCK_TAGS = new Set([
        'p', 'div', 'section', 'article', 'main', 'blockquote', 'pre',
        'ul', 'ol', 'dl', 'dt', 'dd', 'table', 'tr', 'figure', 'figcaption', 'hr'
    ]);

    // 主流 AI 对话网站识别表：按 hostname 匹配后优先走对应轮次选择器，避免落入通用正文误摘
    const AI_CHAT_ADAPTERS = [
        {
            id: 'chatgpt',
            hosts: ['chatgpt.com', 'chat.openai.com'],
            turnSelectors: ['article[data-testid^="conversation-turn"]', '[data-message-author-role]'],
            detectRole: function (el) {
                const role = getAttr(el, 'data-message-author-role')
                    || getAttr(queryFirst(el, '[data-message-author-role]'), 'data-message-author-role');
                if (role === 'user') return 'user';
                if (role === 'assistant') return 'assistant';
                const testId = getAttr(el, 'data-testid');
                if (testId && /user/i.test(testId)) return 'user';
                if (testId && /assistant/i.test(testId)) return 'assistant';
                return '';
            }
        },
        {
            id: 'claude',
            hosts: ['claude.ai'],
            turnSelectors: ['[data-testid="user-message"], .font-claude-message, [data-testid="assistant-message"]'],
            detectRole: function (el) {
                const testId = getAttr(el, 'data-testid');
                const cls = getClassName(el);
                if (testId === 'user-message' || /user-message/i.test(cls)) return 'user';
                if (testId === 'assistant-message' || /font-claude-message|assistant/i.test(cls)) return 'assistant';
                return '';
            }
        },
        {
            id: 'deepseek',
            hosts: ['chat.deepseek.com'],
            turnSelectors: ['.ds-message', '[data-role="user"], [data-role="assistant"]'],
            detectRole: function (el) {
                const role = getAttr(el, 'data-role');
                if (role === 'user' || role === 'assistant') return role;
                // DeepSeek 回答消息内部通常包含 .ds-markdown，提问消息则没有
                if (queryFirst(el, '.ds-markdown')) return 'assistant';
                const cls = getClassName(el);
                if (/assistant|bot|ai/i.test(cls)) return 'assistant';
                if (/user|human/i.test(cls)) return 'user';
                return '';
            }
        },
        {
            id: 'gemini',
            hosts: ['gemini.google.com'],
            turnSelectors: ['user-query, model-response'],
            detectRole: function (el) {
                const tag = getTagName(el);
                if (tag === 'user-query') return 'user';
                if (tag === 'model-response') return 'assistant';
                return '';
            }
        },
        {
            id: 'qwen',
            hosts: ['tongyi.aliyun.com', 'qianwen.aliyun.com', 'chat.qwen.ai'],
            turnSelectors: ['[data-message-role], .chat-message-item, [class*="messageItem"]'],
            detectRole: function (el) {
                const role = getAttr(el, 'data-message-role') || getAttr(el, 'data-role');
                if (role === 'user' || role === 'assistant') return role;
                const cls = getClassName(el);
                if (/user|question|human/i.test(cls)) return 'user';
                if (/assistant|answer|bot|model/i.test(cls)) return 'assistant';
                return '';
            }
        },
        {
            id: 'kimi',
            hosts: ['kimi.moonshot.cn', 'kimi.com', 'www.kimi.com'],
            turnSelectors: ['[class*="chat-content-item"]', '[data-testid*="message"]'],
            detectRole: function (el) {
                const cls = getClassName(el);
                if (/user|human/i.test(cls)) return 'user';
                if (/assistant|kimi|bot/i.test(cls)) return 'assistant';
                return '';
            }
        },
        {
            id: 'doubao',
            hosts: ['doubao.com', 'www.doubao.com'],
            turnSelectors: ['[data-testid="send_message"], [data-testid="receive_message"]'],
            detectRole: function (el) {
                const testId = getAttr(el, 'data-testid');
                if (testId === 'send_message') return 'user';
                if (testId === 'receive_message') return 'assistant';
                return '';
            }
        }
    ];

    // 文章正文候选选择器（按语义精准度从高到低；注意 article 单独做多节点聚合判断）
    const ARTICLE_SELECTORS = [
        '.rich_media_content',      // 微信公众号文章
        '.Post-RichText',           // 知乎专栏
        '.markdown-body',           // GitHub / 掘金 / 博客 Markdown 正文
        'article',
        'main',
        '[role="main"]',
        '.post-content',
        '.article-content',
        '.entry-content',
        '.post-body',
        '.article-body',
        '.post',
        '.content'
    ];

    // ========== DOM 安全辅助（兼容真实 DOM 与 Node 轻量模拟 DOM） ==========

    function getTagName(el) {
        return el && el.tagName ? String(el.tagName).toLowerCase() : '';
    }

    function getAttr(el, name) {
        if (!el || typeof el.getAttribute !== 'function') return '';
        const v = el.getAttribute(name);
        return v == null ? '' : String(v);
    }

    function getClassName(el) {
        if (!el) return '';
        if (typeof el.className === 'string') return el.className;
        return getAttr(el, 'class');
    }

    function queryFirst(root, selector) {
        if (!root || typeof root.querySelector !== 'function') return null;
        try {
            return root.querySelector(selector);
        } catch (e) {
            return null;
        }
    }

    function queryAll(root, selector) {
        if (!root || typeof root.querySelectorAll !== 'function') return [];
        try {
            return Array.from(root.querySelectorAll(selector));
        } catch (e) {
            return [];
        }
    }

    function getHostFromUrl(url) {
        if (!url) return '';
        try {
            return new URL(String(url)).hostname.toLowerCase();
        } catch (e) {
            return '';
        }
    }

    // 判断元素是否被显式隐藏或属于本扩展自身的侧边栏
    function isHiddenOrExtension(el) {
        if (!el) return true;
        if (el.id === 'flomo-sidebar-host' || getAttr(el, 'id') === 'flomo-sidebar-host') return true;
        if (el.hidden === true || getAttr(el, 'hidden') !== '') {
            // 注意 HTML 属性 hidden 存在时可能是 ""，故优先看布尔属性或 hasAttribute
            if (el.hidden === true || (typeof el.hasAttribute === 'function' && el.hasAttribute('hidden'))) {
                return true;
            }
        }
        if (getAttr(el, 'aria-hidden') === 'true') return true;
        if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) return true;
        return false;
    }

    // 判断是否属于导航/评论/侧边栏/广告等页面噪声区域
    function isNoiseElement(el) {
        if (!el || el.nodeType !== 1) return false;
        if (isHiddenOrExtension(el)) return true;

        const tag = getTagName(el);
        if (SKIP_TAGS.has(tag) || NOISE_TAGS.has(tag)) return true;

        const role = getAttr(el, 'role').toLowerCase();
        if (NOISE_ROLES.has(role)) return true;

        // 对正文容器本体不做类名误杀（如 main/article）
        if (tag === 'main' || tag === 'article' || tag === 'body') return false;

        const cls = getClassName(el);
        const id = el.id || getAttr(el, 'id');
        if (NOISE_CLASS_RE.test(cls) || NOISE_CLASS_RE.test(id)) return true;

        return false;
    }

    // 过滤嵌套重复匹配：如果集合里已有某元素的祖先节点，去掉子元素避免同一轮对话被重复提取
    function dedupeNestedElements(elements) {
        if (!elements || elements.length <= 1) return elements || [];
        return elements.filter(function (el) {
            for (let i = 0; i < elements.length; i++) {
                const other = elements[i];
                if (other === el) continue;
                if (typeof other.contains === 'function' && other.contains(el)) {
                    return false;
                }
            }
            return true;
        });
    }

    // ========== 结构化文本提取（保留标题、段落、列表与代码块边界） ==========

    function normalizeLineSpaces(str) {
        return String(str == null ? '' : str)
            .replace(/\u00a0/g, ' ')
            .replace(/[ \t\r\f\v]+/g, ' ');
    }

    // 清理最终多行文本：保留有意义的段落空行，压缩多余空行与行尾空白
    function cleanStructuredText(raw) {
        const lines = String(raw == null ? '' : raw)
            .replace(/\r\n?/g, '\n')
            .split('\n');

        const out = [];
        let emptyRun = 0;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].replace(/[ \t]+/g, ' ').trim();
            if (!line) {
                emptyRun++;
                if (out.length > 0 && emptyRun === 1) {
                    out.push('');
                }
            } else {
                emptyRun = 0;
                out.push(line);
            }
        }

        while (out.length > 0 && out[out.length - 1] === '') {
            out.pop();
        }
        return out.join('\n');
    }

    // 递归把 DOM 树转为带结构换行的纯文本
    function extractStructuredText(root, options) {
        if (!root) return '';
        const opts = options || {};
        const allowNoiseRoot = !!opts.allowNoiseRoot;

        // 若是纯文本回退对象（测试或无 childNodes 的极端节点）
        if (!root.childNodes || root.childNodes.length === 0) {
            const raw = root.innerText || root.textContent || '';
            return cleanStructuredText(raw);
        }

        const chunks = [];

        function walk(node, isRoot) {
            if (!node) return;
            if (node.nodeType === 3) {
                const txt = normalizeLineSpaces(node.textContent || '');
                if (txt) chunks.push(txt);
                return;
            }
            if (node.nodeType !== 1) return;

            if (!isRoot && isNoiseElement(node)) return;
            if (isRoot && !allowNoiseRoot && isHiddenOrExtension(node)) return;

            const tag = getTagName(node);
            if (SKIP_TAGS.has(tag)) return;

            if (tag === 'br') {
                chunks.push('\n');
                return;
            }

            if (tag === 'hr') {
                chunks.push('\n\n');
                return;
            }

            // 代码块：保留原始缩进与换行，压缩过长代码防止挤占正文额度
            if (tag === 'pre') {
                const codeText = String(node.textContent || '').trim();
                if (codeText) {
                    chunks.push('\n\n' + codeText + '\n\n');
                }
                return;
            }

            // 标题：保留小节层级边界，方便模型识别文章结构而不把标题和正文粘成一句
            if (HEADING_TAGS.has(tag)) {
                const beforeLen = chunks.length;
                chunks.push('\n\n');
                const innerStart = chunks.length;
                for (let i = 0; i < node.childNodes.length; i++) {
                    walk(node.childNodes[i], false);
                }
                const headingText = chunks.slice(innerStart).join('').replace(/\s+/g, ' ').trim();
                chunks.length = beforeLen;
                if (headingText) {
                    chunks.push('\n\n【' + headingText + '】\n');
                }
                return;
            }

            // 列表项：每条独占一行并带 `- ` 前缀
            if (tag === 'li') {
                const beforeLen = chunks.length;
                for (let i = 0; i < node.childNodes.length; i++) {
                    walk(node.childNodes[i], false);
                }
                const itemText = cleanStructuredText(chunks.slice(beforeLen).join('')).replace(/\n+/g, ' ');
                chunks.length = beforeLen;
                if (itemText) {
                    chunks.push('\n- ' + itemText + '\n');
                }
                return;
            }

            // 表格单元格之间补空格，行之间补换行
            if (tag === 'td' || tag === 'th') {
                for (let i = 0; i < node.childNodes.length; i++) {
                    walk(node.childNodes[i], false);
                }
                chunks.push(' | ');
                return;
            }

            const isBlock = BLOCK_TAGS.has(tag);
            if (isBlock) chunks.push('\n\n');
            for (let i = 0; i < node.childNodes.length; i++) {
                walk(node.childNodes[i], false);
            }
            if (isBlock) chunks.push('\n\n');
        }

        walk(root, true);
        const structured = cleanStructuredText(chunks.join(''));
        if (structured) return structured;

        // 兜底：极端 Shadow/自定义组件节点下 childNodes 为空但 innerText 有值
        return cleanStructuredText(root.innerText || root.textContent || '');
    }

    // ========== 多轮 AI 对话提取 ==========

    function findAiChatAdapter(url) {
        const host = getHostFromUrl(url);
        if (!host) return null;
        for (let i = 0; i < AI_CHAT_ADAPTERS.length; i++) {
            const adapter = AI_CHAT_ADAPTERS[i];
            if (adapter.hosts.indexOf(host) !== -1) {
                return adapter;
            }
        }
        return null;
    }

    function formatTurns(turns) {
        const lines = [];
        for (let i = 0; i < turns.length; i++) {
            const t = turns[i];
            const label = t.role === 'user'
                ? '【用户】'
                : (t.role === 'assistant' ? '【AI】' : '【对话 ' + (i + 1) + '】');
            lines.push(label + '\n' + t.text);
        }
        return lines.join('\n\n');
    }

    function collectTurnsFromNodes(nodes, detectRoleFn) {
        const cleanNodes = dedupeNestedElements(nodes).filter(function (el) {
            return el && !isHiddenOrExtension(el);
        });
        const turns = [];
        let lastRole = '';

        for (let i = 0; i < cleanNodes.length; i++) {
            const el = cleanNodes[i];
            const text = extractStructuredText(el);
            if (text.length < MIN_TURN_CHARS) continue;

            let role = typeof detectRoleFn === 'function' ? detectRoleFn(el, i) : '';
            if (!role) {
                // 若节点未显式带角色属性，按用户/AI 交替推断（仅当已命中 AI 站适配器时）
                role = lastRole === 'user' ? 'assistant' : 'user';
            }
            lastRole = role;
            turns.push({ role: role, text: text });
        }
        return turns;
    }

    function extractAiChat(doc, url) {
        if (!doc) return null;

        // 1) 优先按已知 AI 对话站点域名匹配
        const adapter = findAiChatAdapter(url);
        if (adapter) {
            for (let i = 0; i < adapter.turnSelectors.length; i++) {
                const nodes = queryAll(doc, adapter.turnSelectors[i]);
                if (nodes.length >= 1) {
                    const turns = collectTurnsFromNodes(nodes, adapter.detectRole);
                    const combined = formatTurns(turns);
                    if (turns.length >= 2 || combined.length >= MIN_CANDIDATE_CHARS) {
                        return {
                            mode: 'chat',
                            turnCount: turns.length,
                            text: combined,
                            strategy: 'ai-chat:' + adapter.id
                        };
                    }
                }
            }
        }

        // 2) 域名未命中（如自部署 OpenWebUI / LobeChat / 新 AI 站），但页面存在明确的对话角色标记
        const roleNodes = queryAll(doc, '[data-message-author-role]');
        if (roleNodes.length >= 2) {
            const turns = collectTurnsFromNodes(roleNodes, function (el) {
                const r = getAttr(el, 'data-message-author-role');
                return (r === 'user' || r === 'assistant') ? r : '';
            });
            if (turns.length >= 2) {
                return {
                    mode: 'chat',
                    turnCount: turns.length,
                    text: formatTurns(turns),
                    strategy: 'ai-chat:generic-role-attr'
                };
            }
        }

        return null;
    }

    // ========== 常规文章正文提取 ==========

    // 计算元素的纯文本有效得分（惩罚链接密度过高的列表/导航块）
    function calcDensityScore(el, text) {
        const links = queryAll(el, 'a');
        let linkTextLen = 0;
        for (let i = 0; i < links.length; i++) {
            linkTextLen += (links[i].innerText || links[i].textContent || '').trim().length;
        }
        return text.length - linkTextLen * 2;
    }

    // 处理页面存在多个 <article> 的场景：
    // - 单主文 + 侧栏/底部推荐小卡片（某个 article 占比 >= 60%）：只取主文；
    // - 多段并列正文 / 未知对话站 / 串帖（多个高文本密度 article 并列且无单篇垄断）：全部按顺序聚合！
    function resolveArticleNodes(doc) {
        const articles = dedupeNestedElements(queryAll(doc, 'article')).filter(function (el) {
            return !isHiddenOrExtension(el);
        });
        if (articles.length === 0) return null;

        const scored = articles.map(function (el) {
            const text = extractStructuredText(el);
            const score = calcDensityScore(el, text);
            return { el: el, text: text, len: text.length, score: score };
        }).filter(function (item) {
            return item.len >= 40 && item.score > 20;
        });

        if (scored.length === 0) return null;
        if (scored.length === 1) {
            return scored[0].len >= MIN_CANDIDATE_CHARS
                ? { text: scored[0].text, strategy: 'selector:article' }
                : null;
        }

        // 计算总量与最大单篇占比
        let totalLen = 0;
        let top = scored[0];
        for (let i = 0; i < scored.length; i++) {
            totalLen += scored[i].len;
            if (scored[i].len > top.len) top = scored[i];
        }

        // 若有一篇明显占主导（常见于「1 篇长文 + 底部 3 张推荐文章卡片」），只取主文
        if (top.len >= MIN_CANDIDATE_CHARS && top.len / totalLen >= 0.6) {
            return { text: top.text, strategy: 'selector:article-primary' };
        }

        // 否则多个并列高密度 article 共同构成主体（例如未收录的对话站、长连载帖），全部聚合
        const merged = scored.map(function (item) { return item.text; }).join('\n\n');
        if (merged.length >= MIN_CANDIDATE_CHARS) {
            return {
                text: merged,
                strategy: 'multi-article(' + scored.length + ')'
            };
        }
        return null;
    }

    function extractArticleBySelectors(doc) {
        for (let i = 0; i < ARTICLE_SELECTORS.length; i++) {
            const selector = ARTICLE_SELECTORS[i];
            if (selector === 'article') {
                const art = resolveArticleNodes(doc);
                if (art) return art;
                continue;
            }
            const el = queryFirst(doc, selector);
            if (el && !isHiddenOrExtension(el)) {
                const text = extractStructuredText(el);
                if (text.length >= MIN_CANDIDATE_CHARS) {
                    return { text: text, strategy: 'selector:' + selector };
                }
            }
        }
        return null;
    }

    function extractArticleByDensity(doc) {
        const candidates = queryAll(doc, 'p, div, section');
        let bestElement = null;
        let bestScore = 0;

        for (let i = 0; i < candidates.length; i++) {
            const el = candidates[i];
            if (isNoiseElement(el)) continue;
            const text = (el.innerText || el.textContent || '').trim();
            if (text.length < 100) continue;
            const score = calcDensityScore(el, text);
            if (score > bestScore) {
                bestScore = score;
                bestElement = el;
            }
        }

        if (!bestElement) return null;

        // 适度向上扩展父容器以拿到完整章节，避免只抓到一个段落
        let container = bestElement;
        for (let step = 0; step < 3 && container.parentElement; step++) {
            const parent = container.parentElement;
            if (getTagName(parent) === 'body' || isNoiseElement(parent)) break;
            const curText = (container.innerText || container.textContent || '').trim();
            const parentText = (parent.innerText || parent.textContent || '').trim();
            if (!curText) break;
            const extraRatio = (parentText.length - curText.length) / curText.length;
            if (extraRatio >= 0 && extraRatio < 0.6) {
                container = parent;
            } else {
                break;
            }
        }

        const structured = extractStructuredText(container);
        return structured.length >= MIN_CANDIDATE_CHARS
            ? { text: structured, strategy: 'density' }
            : null;
    }

    // ========== 统一主入口 ==========

    // 在段落/行边界做温和截断，尽量不把最后一句从中间腰斩
    function truncateCleanly(text, maxChars) {
        if (text.length <= maxChars) {
            return { text: text, truncated: false };
        }
        const slice = text.slice(0, maxChars);
        // 尝试回退到最后一个换行或句号位置（最多回退 400 字，避免损失过多内容）
        const minCut = Math.max(0, maxChars - 400);
        const lastBreak = Math.max(
            slice.lastIndexOf('\n'),
            slice.lastIndexOf('。'),
            slice.lastIndexOf('. ')
        );
        const cutPos = lastBreak >= minCut ? lastBreak + 1 : maxChars;
        return {
            text: slice.slice(0, cutPos).trim(),
            truncated: true
        };
    }

    /**
     * 从页面 Document 提取结构化正文或完整多轮 AI 对话。
     * @param {Document} doc - 浏览器 document 或 Node 模拟文档对象
     * @param {Object} [options] - { url, title, maxChars }
     */
    function extractPageContent(doc, options) {
        const opts = options || {};
        const url = opts.url != null ? opts.url : (typeof location !== 'undefined' ? location.href : '');
        const title = String(opts.title != null ? opts.title : (doc && doc.title) || '').trim();
        const maxChars = Math.max(500, Number(opts.maxChars) || MAX_ARTICLE_CHARS);

        let picked = extractAiChat(doc, url);
        if (!picked) {
            const bySelector = extractArticleBySelectors(doc);
            if (bySelector) {
                picked = {
                    mode: 'article',
                    turnCount: 0,
                    text: bySelector.text,
                    strategy: bySelector.strategy
                };
            }
        }
        if (!picked) {
            const byDensity = extractArticleByDensity(doc);
            if (byDensity) {
                picked = {
                    mode: 'article',
                    turnCount: 0,
                    text: byDensity.text,
                    strategy: byDensity.strategy
                };
            }
        }
        if (!picked) {
            const body = doc && doc.body;
            const fallbackText = body ? extractStructuredText(body) : '';
            picked = {
                mode: 'article',
                turnCount: 0,
                text: fallbackText,
                strategy: 'fallback:body'
            };
        }

        const header = title ? ('标题：' + title + '\n\n') : '';
        const fullText = cleanStructuredText(header + picked.text);
        const rawCharCount = fullText.length;
        const capped = truncateCleanly(fullText, maxChars);

        return {
            text: capped.text,
            rawCharCount: rawCharCount,
            charCount: capped.text.length,
            truncated: capped.truncated,
            mode: picked.mode,
            turnCount: picked.turnCount,
            strategy: picked.strategy
        };
    }

    return {
        MAX_ARTICLE_CHARS: MAX_ARTICLE_CHARS,
        AI_CHAT_ADAPTERS: AI_CHAT_ADAPTERS,
        isNoiseElement: isNoiseElement,
        cleanStructuredText: cleanStructuredText,
        extractStructuredText: extractStructuredText,
        extractAiChat: extractAiChat,
        extractPageContent: extractPageContent
    };
});
