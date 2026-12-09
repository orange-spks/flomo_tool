// 零依赖轻量 HTML → DOM 解析器 + 旧版 v1.3.0 正文提取器精确复刻
// 用途：让离线评测脚本能在 Node 中对同一份真实网页 HTML 同时运行「旧提取」和「新提取」。
'use strict';

const VOID_TAGS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

function decodeEntities(str) {
    return String(str || '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'");
}

function createTextNode(str) {
    return { nodeType: 3, textContent: str, parentElement: null };
}

function matchesSimpleSelector(node, sel) {
    let rest = sel.trim();
    const tagMatch = rest.match(/^([a-zA-Z][a-zA-Z0-9-]*)/);
    if (tagMatch) {
        if (node.tagName.toLowerCase() !== tagMatch[1].toLowerCase()) return false;
        rest = rest.slice(tagMatch[0].length);
    }

    const tokenRe = /(#[\w-]+|\.[\w-]+|\[\s*([\w-]+)(?:\s*(\^=|\*=|=)\s*["']([^"']*)["'])?\s*\])/g;
    let m;
    let consumed = 0;
    while ((m = tokenRe.exec(rest)) !== null) {
        consumed += m[0].length;
        if (m[0][0] === '#') {
            if (node.id !== m[0].slice(1)) return false;
        } else if (m[0][0] === '.') {
            const clsList = String(node.className || '').split(/\s+/);
            if (clsList.indexOf(m[0].slice(1)) === -1) return false;
        } else if (m[2]) {
            const attrVal = node.getAttribute(m[2]);
            if (attrVal == null) return false;
            if (m[3] === '=' && attrVal !== m[4]) return false;
            if (m[3] === '^=' && !attrVal.startsWith(m[4])) return false;
            if (m[3] === '*=' && !attrVal.includes(m[4])) return false;
        }
    }
    return consumed === rest.length;
}

function createElement(tag, attrs) {
    const attrMap = Object.assign({}, attrs || {});
    return {
        nodeType: 1,
        tagName: String(tag).toUpperCase(),
        attrs: attrMap,
        childNodes: [],
        parentElement: null,
        style: {},
        hidden: Object.prototype.hasOwnProperty.call(attrMap, 'hidden'),
        get id() { return this.attrs.id || ''; },
        get className() { return this.attrs.class || ''; },
        getAttribute(name) {
            return Object.prototype.hasOwnProperty.call(this.attrs, name) ? String(this.attrs[name]) : null;
        },
        hasAttribute(name) {
            return Object.prototype.hasOwnProperty.call(this.attrs, name);
        },
        contains(other) {
            let cur = other;
            while (cur) {
                if (cur === this) return true;
                cur = cur.parentElement;
            }
            return false;
        },
        closest(selector) {
            const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
            let cur = this;
            while (cur && cur.nodeType === 1) {
                for (let i = 0; i < parts.length; i++) {
                    if (matchesSimpleSelector(cur, parts[i])) return cur;
                }
                cur = cur.parentElement;
            }
            return null;
        },
        get textContent() {
            return this.childNodes.map((c) => c.textContent).join('');
        },
        get innerText() {
            return this.textContent;
        },
        querySelectorAll(selector) {
            const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
            const matched = [];
            const seen = new Set();
            function walk(cur) {
                for (let i = 0; i < cur.childNodes.length; i++) {
                    const child = cur.childNodes[i];
                    if (child.nodeType !== 1) continue;
                    for (let j = 0; j < parts.length; j++) {
                        if (matchesSimpleSelector(child, parts[j]) && !seen.has(child)) {
                            seen.add(child);
                            matched.push(child);
                            break;
                        }
                    }
                    walk(child);
                }
            }
            walk(this);
            return matched;
        },
        querySelector(selector) {
            const all = this.querySelectorAll(selector);
            return all.length ? all[0] : null;
        }
    };
}

function parseAttributes(attrText) {
    const attrs = {};
    const re = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let m;
    while ((m = re.exec(attrText)) !== null) {
        const val = m[2] != null ? m[2] : (m[3] != null ? m[3] : (m[4] != null ? m[4] : ''));
        attrs[m[1].toLowerCase()] = decodeEntities(val);
    }
    return attrs;
}

function parseHtmlDocument(html, fallbackTitle) {
    const cleaned = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
    const root = createElement('document', {});
    const stack = [root];

    const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*?)(\/?)>|([^<]+)/g;
    let m;
    while ((m = tokenRe.exec(cleaned)) !== null) {
        const parent = stack[stack.length - 1];
        if (m[5] != null) {
            const text = decodeEntities(m[5]);
            if (text) {
                const tn = createTextNode(text);
                tn.parentElement = parent;
                parent.childNodes.push(tn);
            }
            continue;
        }
        const isClose = m[1] === '/';
        const tag = m[2].toLowerCase();
        const attrRaw = m[3] || '';
        const selfClose = m[4] === '/' || VOID_TAGS.has(tag);

        if (isClose) {
            for (let i = stack.length - 1; i >= 1; i--) {
                if (stack[i].tagName.toLowerCase() === tag) {
                    stack.length = i;
                    break;
                }
            }
            continue;
        }

        const node = createElement(tag, parseAttributes(attrRaw));
        node.parentElement = parent;
        parent.childNodes.push(node);
        if (!selfClose) {
            stack.push(node);
        }
    }

    const body = root.querySelector('body') || root;
    const titleEl = root.querySelector('title');
    const title = (titleEl && titleEl.textContent.trim()) || fallbackTitle || '';

    return {
        title: title,
        body: body,
        querySelector: (s) => body.querySelector(s),
        querySelectorAll: (s) => body.querySelectorAll(s)
    };
}

// 精确复刻 v1.3.0 scripts/content.js L4165-L4284 的旧版正文提取逻辑
function extractLegacyContent(doc) {
    function isNavElement(el) {
        const tagName = el.tagName.toLowerCase();
        if (['nav', 'header', 'footer', 'aside'].includes(tagName)) return true;
        const role = el.getAttribute('role');
        if (['navigation', 'banner', 'complementary', 'contentinfo'].includes(role)) return true;
        const className = (el.className || '').toLowerCase();
        if (/nav|menu|sidebar|footer|header|bread|crumb/i.test(className)) return true;
        return false;
    }

    function extractArticleByDensity() {
        const candidateSelectors = [
            'article', 'main', '[role="main"]',
            '.post-content', '.article-content', '.entry-content', '.post', '.content'
        ];
        for (const selector of candidateSelectors) {
            const el = doc.querySelector(selector);
            if (el) {
                const text = el.innerText || el.textContent || '';
                if (text.length > 200) {
                    return { element: el, text: text.trim() };
                }
            }
        }

        const paragraphs = doc.querySelectorAll('p, div, section');
        let bestElement = null;
        let bestScore = 0;
        paragraphs.forEach((p) => {
            const text = p.innerText || p.textContent || '';
            const links = p.querySelectorAll('a');
            const linkText = links.reduce((sum, a) => sum + (a.innerText || '').length, 0);
            const score = text.length - linkText * 2;
            if (text.length > 100 && score > bestScore && !isNavElement(p)) {
                bestScore = score;
                bestElement = p;
            }
        });
        if (bestElement) {
            return { element: bestElement, text: (bestElement.innerText || bestElement.textContent || '').trim() };
        }
        return null;
    }

    const article = extractArticleByDensity();
    const raw = (article && article.text.length > 200)
        ? (doc.title + '\n\n' + article.text)
        : (doc.title + '\n\n' + (doc.body ? doc.body.textContent : ''));

    return raw
        .replace(/\s+/g, ' ')
        .replace(/\n\s*\n/g, '\n')
        .trim()
        .slice(0, 4000);
}

module.exports = {
    parseHtmlDocument: parseHtmlDocument,
    extractLegacyContent: extractLegacyContent
};
