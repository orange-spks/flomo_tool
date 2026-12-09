// 文章正文提取与提示词纯函数单测：node tests/article-extract.test.js
const assert = require('assert');
const E = require('../scripts/article-extract.js');
const P = require('../scripts/article-prompt.js');

let pass = 0;
let total = 0;
function t(name, fn) {
    total++;
    try {
        fn();
        pass++;
        console.log('  ✓ ' + name);
    } catch (e) {
        console.error('  ✗ ' + name);
        console.error('    ' + e.message);
        process.exitCode = 1;
    }
}

// ========== 轻量模拟 DOM（零外部依赖，支持常用 CSS 选择器） ==========

function txt(str) {
    return { nodeType: 3, textContent: String(str) };
}

function el(tag, attrs, children) {
    const node = {
        nodeType: 1,
        tagName: String(tag).toUpperCase(),
        attrs: Object.assign({}, attrs || {}),
        childNodes: [],
        parentElement: null,
        style: Object.assign({}, (attrs && attrs.styleObj) || {}),
        hidden: !!(attrs && attrs.hidden),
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

    const kids = Array.isArray(children) ? children : (children != null ? [children] : []);
    kids.forEach((child) => {
        if (typeof child === 'string') {
            node.childNodes.push(txt(child));
        } else if (child) {
            child.parentElement = node;
            node.childNodes.push(child);
        }
    });
    return node;
}

function matchesSimpleSelector(node, sel) {
    // 仅处理测试需要的单段选择器：tag, .cls, #id, [attr], [attr="v"], [attr^="v"], [attr*="v"], tag[attr^="v"]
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

function makeDoc(title, bodyChildren) {
    const body = el('body', {}, bodyChildren);
    return {
        title: title,
        body: body,
        querySelector: (s) => body.querySelector(s),
        querySelectorAll: (s) => body.querySelectorAll(s)
    };
}

// ========== 测试 1：提示词模块 ==========

console.log('\n[article-prompt] 新版内置提示词与自定义解析');

t('默认提示词包含三段式结构与反套话硬约束', () => {
    assert.ok(P.DEFAULT_ARTICLE_SYSTEM_PROMPT.includes('**核心观点**'));
    assert.ok(P.DEFAULT_ARTICLE_SYSTEM_PROMPT.includes('**逻辑与事实**'));
    assert.ok(P.DEFAULT_ARTICLE_SYSTEM_PROMPT.includes('**结论 / 启发**'));
    assert.ok(P.DEFAULT_ARTICLE_SYSTEM_PROMPT.includes('本文介绍了'));
});

t('resolveArticleSystemPrompt 空值或纯空白回退内置默认', () => {
    const r1 = P.resolveArticleSystemPrompt('');
    const r2 = P.resolveArticleSystemPrompt('   \n  ');
    const r3 = P.resolveArticleSystemPrompt(null);
    assert.strictEqual(r1.isCustom, false);
    assert.strictEqual(r1.prompt, P.DEFAULT_ARTICLE_SYSTEM_PROMPT);
    assert.strictEqual(r2.isCustom, false);
    assert.strictEqual(r3.promptVersion, P.ARTICLE_PROMPT_VERSION);
});

t('resolveArticleSystemPrompt 非空字符串使用自定义提示词', () => {
    const r = P.resolveArticleSystemPrompt('  请只输出三条要点  ');
    assert.strictEqual(r.isCustom, true);
    assert.strictEqual(r.prompt, '请只输出三条要点');
    assert.strictEqual(r.promptVersion, 'article-custom');
});

// ========== 测试 2：正文结构保留与噪声过滤 ==========

console.log('\n[article-extract] 结构保留与噪声过滤');

t('保留标题、段落换行、列表项，并过滤导航/脚本/flomo 侧边栏自身', () => {
    const doc = makeDoc('为什么慢就是快', [
        el('nav', {}, [el('a', {}, '首页'), el('a', {}, '关于')]),
        el('article', {}, [
            el('h2', {}, '一、问题背景'),
            el('p', {}, '很多团队为了赶进度跳过设计评审，结果在联调阶段返工三倍时间，交付周期反而拉长了 40% 以上，并且引入大量线上回归故障。'),
            el('ul', {}, [
                el('li', {}, '需求边界不清晰导致接口反复改动'),
                el('li', {}, '缺少单测使得每次修复都在拆东墙补西墙')
            ]),
            el('script', {}, 'window.__secret = 123;'),
            el('div', { class: 'comments' }, '网友评论：沙发！赞一个！'),
            el('p', {}, '真正有效的提速是把决策前移到写代码之前，用低成本的原型和单测把风险消灭在早期阶段。')
        ]),
        el('div', { id: 'flomo-sidebar-host' }, '这是 flomo 随记自己的侧边栏内容，绝不能被提取！')
    ]);

    const res = E.extractPageContent(doc, { url: 'https://blog.example.com/slow-is-fast' });
    assert.strictEqual(res.mode, 'article');
    assert.strictEqual(res.truncated, false);
    assert.ok(res.text.includes('标题：为什么慢就是快'));
    assert.ok(res.text.includes('【一、问题背景】'));
    assert.ok(res.text.includes('- 需求边界不清晰导致接口反复改动'));
    assert.ok(res.text.includes('\n\n'), '应保留段落换行而不是拍扁成一行');
    assert.ok(!res.text.includes('window.__secret'), '应跳过 script');
    assert.ok(!res.text.includes('沙发'), '应跳过评论区');
    assert.ok(!res.text.includes('flomo 随记自己的侧边栏'), '应跳过扩展自身宿主节点');
});

t('长文章不再在 4000 字处腰斩，保留结尾核心结论', () => {
    const para = '这是一段包含具体数据和论证过程的深度长文内容，用于测试万字文章是否能够完整进入总结模型。'.repeat(20);
    const blocks = [];
    for (let i = 0; i < 12; i++) {
        blocks.push(el('p', {}, '第 ' + (i + 1) + ' 节：' + para));
    }
    blocks.push(el('p', {}, '最终结论标记：当上下文窗口放宽到 28000 字后，长文末尾的核心结论得以完整保留。'));

    const doc = makeDoc('万字深度分析', [el('article', {}, blocks)]);
    const res = E.extractPageContent(doc, { url: 'https://example.com/long-essay' });
    assert.ok(res.charCount > 10000);
    assert.strictEqual(res.truncated, false);
    assert.ok(res.text.includes('最终结论标记'));
});

t('超长文章超过上限时温和截断并标记 truncated=true', () => {
    const para = '这是超长报告段落，包含完整句子与句号。'.repeat(80);
    const blocks = [];
    for (let i = 0; i < 30; i++) {
        blocks.push(el('p', {}, para));
    }
    const doc = makeDoc('超长研报', [el('article', {}, blocks)]);
    const res = E.extractPageContent(doc, { url: 'https://example.com/report', maxChars: 5000 });
    assert.strictEqual(res.truncated, true);
    assert.ok(res.rawCharCount > 5000);
    assert.ok(res.charCount <= 5000);
    assert.ok(res.text.endsWith('。'), '应尽量在句号/换行边界温和截断');
});

// ========== 测试 3：多轮 AI 对话 Bug 回归 ==========

console.log('\n[article-extract] 多轮 AI 对话网站完整提取');

t('ChatGPT 多轮 <article> 对话：完整读取全部 4 轮而非只读第 1 轮', () => {
    const doc = makeDoc('关于 Chrome 扩展架构讨论', [
        el('main', {}, [
            el('article', { 'data-testid': 'conversation-turn-1' }, [
                el('div', { 'data-message-author-role': 'user' }, '第一轮提问：Chrome MV3 扩展做侧边栏，用 Shadow DOM 还是 Side Panel 好？')
            ]),
            el('article', { 'data-testid': 'conversation-turn-2' }, [
                el('div', { 'data-message-author-role': 'assistant' }, '第一轮回答：如果你追求轻量随手摘录且希望支持网页悬浮交互，Shadow DOM 自由度更高，但要做好事件隔离和样式隔离。')
            ]),
            el('article', { 'data-testid': 'conversation-turn-3' }, [
                el('div', { 'data-message-author-role': 'user' }, '第二轮追问：在 B站和飞书文档里怎么避免快捷键冲突和复制被拦截？')
            ]),
            el('article', { 'data-testid': 'conversation-turn-4' }, [
                el('div', { 'data-message-author-role': 'assistant' }, '第二轮回答：在 window 捕获阶段监听 keydown 与 copy/cut，检测 composedPath 是否命中侧边栏宿主并调用 stopImmediatePropagation 即可。')
            ])
        ])
    ]);

    const res = E.extractPageContent(doc, { url: 'https://chatgpt.com/c/abc-123' });
    assert.strictEqual(res.mode, 'chat');
    assert.strictEqual(res.turnCount, 4);
    assert.strictEqual(res.strategy, 'ai-chat:chatgpt');
    assert.ok(res.text.includes('【用户】\n第一轮提问'));
    assert.ok(res.text.includes('【AI】\n第一轮回答'));
    assert.ok(res.text.includes('【用户】\n第二轮追问'));
    assert.ok(res.text.includes('【AI】\n第二轮回答'));
});

t('DeepSeek 多轮 .ds-message 对话：准确区分用户提问与 .ds-markdown 回答', () => {
    const doc = makeDoc('DeepSeek 对话', [
        el('main', {}, [
            el('div', { class: 'ds-message' }, [el('div', {}, '如何设计一个抗套话的总结 Prompt？')]),
            el('div', { class: 'ds-message' }, [el('div', { class: 'ds-markdown' }, [el('p', {}, '核心是把要求从「概括大意」改为「提取判断 + 证据 + 因果链」，并显式禁用元描述句式。')])]),
            el('div', { class: 'ds-message' }, [el('div', {}, '那怎么验证新 Prompt 真的比旧的好？')]),
            el('div', { class: 'ds-message' }, [el('div', { class: 'ds-markdown' }, [el('p', {}, '用固定样本集跑盲测对照，统计具体事实留存数和套话命中率。')])])
        ])
    ]);

    const res = E.extractPageContent(doc, { url: 'https://chat.deepseek.com/a/chat/s/999' });
    assert.strictEqual(res.mode, 'chat');
    assert.strictEqual(res.turnCount, 4);
    assert.strictEqual(res.strategy, 'ai-chat:deepseek');
    assert.ok(res.text.includes('【用户】\n如何设计一个抗套话的总结 Prompt？'));
    assert.ok(res.text.includes('【AI】\n用固定样本集跑盲测对照'));
});

t('Claude 与 Gemini 多轮对话均能完整提取并标注角色', () => {
    const claudeDoc = makeDoc('Claude 对话', [
        el('main', {}, [
            el('div', { 'data-testid': 'user-message' }, '问1：解释一下 SQLite WAL 模式'),
            el('div', { class: 'font-claude-message' }, '答1：WAL 将写入追加到独立日志文件，实现读写并发不互相阻塞。'),
            el('div', { 'data-testid': 'user-message' }, '问2：有什么副作用？'),
            el('div', { class: 'font-claude-message' }, '答2：如果长事务一直不提交，WAL 文件会持续膨胀，checkpoint 无法回收。')
        ])
    ]);
    const cRes = E.extractPageContent(claudeDoc, { url: 'https://claude.ai/chat/1' });
    assert.strictEqual(cRes.mode, 'chat');
    assert.strictEqual(cRes.turnCount, 4);
    assert.ok(cRes.text.includes('【AI】\n答2：如果长事务'));

    const geminiDoc = makeDoc('Gemini 对话', [
        el('main', {}, [
            el('user-query', {}, '第一问：为什么 HTTP/3 用 QUIC？'),
            el('model-response', {}, '第一答：解决 TCP 队头阻塞并把 TLS 握手合并到 1-RTT。'),
            el('user-query', {}, '第二问：弱网下切换 WiFi 会断连吗？'),
            el('model-response', {}, '第二答：不会，QUIC 用 Connection ID 而非四元组标识连接。')
        ])
    ]);
    const gRes = E.extractPageContent(geminiDoc, { url: 'https://gemini.google.com/app/xyz' });
    assert.strictEqual(gRes.mode, 'chat');
    assert.strictEqual(gRes.turnCount, 4);
    assert.ok(gRes.text.includes('【AI】\n第二答：不会'));
});

t('未知自建 AI 站带 data-message-author-role 属性也能通用识别', () => {
    const doc = makeDoc('OpenWebUI 对话', [
        el('div', { 'data-message-author-role': 'user' }, '问题一：本地模型 8B 适合做什么？'),
        el('div', { 'data-message-author-role': 'assistant' }, '回答一：适合分类、抽取和固定模板改写，复杂推理仍建议大模型。'),
        el('div', { 'data-message-author-role': 'user' }, '问题二：上下文长度设多少合适？'),
        el('div', { 'data-message-author-role': 'assistant' }, '回答二：8K–16K 性价比最高，过长容易出现中间遗忘。')
    ]);
    const res = E.extractPageContent(doc, { url: 'https://ai.my-company.internal/c/1' });
    assert.strictEqual(res.mode, 'chat');
    assert.strictEqual(res.turnCount, 4);
    assert.strictEqual(res.strategy, 'ai-chat:generic-role-attr');
});

// ========== 测试 4：多 <article> 区分主文与并列串帖 ==========

console.log('\n[article-extract] 多 <article> 场景区分');

t('博客主文 + 底部推荐卡片（同为 <article>）：只取主文不混入推荐', () => {
    const mainBody = '主文章正文内容，讨论分布式系统一致性协议的演进与工程取舍，涵盖 Paxos、Raft 以及 Multi-Raft 在真实生产环境中的延迟表现。'.repeat(12);
    const doc = makeDoc('分布式一致性笔记', [
        el('article', {}, [el('p', {}, mainBody)]),
        el('article', {}, [el('a', {}, '推荐阅读1'), el('p', {}, '这是一段较长的推荐文章卡片摘要内容，专门用来验证当页面存在多个有效 article 但主文占主导时，不会混入底部推荐内容。')]),
        el('article', {}, [el('a', {}, '推荐阅读2'), el('p', {}, '这是另一段较长的推荐文章卡片摘要内容，专门用来验证当页面存在多个有效 article 但主文占主导时，不会混入底部推荐内容。')])
    ]);

    const res = E.extractPageContent(doc, { url: 'https://techblog.example.com/raft' });
    assert.strictEqual(res.strategy, 'selector:article-primary');
    assert.ok(res.text.includes('分布式系统一致性协议'));
    assert.ok(!res.text.includes('推荐文章卡片摘要'));
});

t('未知站点多个并列长 <article>（如未适配的新 AI 对话站/串帖）：全部聚合而非只取第一篇', () => {
    const makeTurn = (n) => el('article', {}, [
        el('p', {}, `第 ${n} 轮讨论内容：这里详细展开了关于性能优化第 ${n} 个维度的实验数据、基准测试耗时对比和最终结论分析。`)
    ]);
    const doc = makeDoc('未知对话站多轮串帖', [
        el('main', {}, [makeTurn(1), makeTurn(2), makeTurn(3), makeTurn(4)])
    ]);

    const res = E.extractPageContent(doc, { url: 'https://unknown-chat.example.org/thread/42' });
    assert.strictEqual(res.strategy, 'multi-article(4)');
    assert.ok(res.text.includes('第 1 轮讨论内容'));
    assert.ok(res.text.includes('第 4 轮讨论内容'));
});

t('微信公众号 .rich_media_content 优先命中', () => {
    const doc = makeDoc('公众号长文', [
        el('div', { class: 'rich_media_content' }, [
            el('p', {}, '这是微信公众号正文核心内容，解释为什么好产品的克制比堆功能更难，结合三个一线迭代案例分析用户认知负荷与留存曲线的关系。'.repeat(3))
        ])
    ]);
    const res = E.extractPageContent(doc, { url: 'https://mp.weixin.qq.com/s/test123' });
    assert.strictEqual(res.strategy, 'selector:.rich_media_content');
    assert.ok(res.text.includes('好产品的克制'));
});

console.log(`\n总计：${pass}/${total} 通过`);
if (pass !== total) process.exit(1);
