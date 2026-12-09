// Markdown 渲染与往返转换回归单测：node tests/markdown-roundtrip.test.js
// 直接从 scripts/content.js 提取真实的 renderSummaryHtml 与 htmlToMarkdown，
// 配合 note-format.js 覆盖所有已踩坑的 Chrome contentEditable 嵌套列表、加粗边界与 Flomo 兼容规则。
'use strict';

const fs = require('fs');
const assert = require('assert');
const { parseHtmlDocument } = require('./eval/mini-dom.js');
const F = require('../scripts/note-format.js');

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

const contentSrc = fs.readFileSync(__dirname + '/../scripts/content.js', 'utf8');

function extractFn(pattern, label) {
    const m = contentSrc.match(pattern);
    if (!m) throw new Error('未能从 scripts/content.js 提取 ' + label);
    return m[0];
}

const escapeHtmlCode = extractFn(/function escapeHtml\(text\) \{[\s\S]*?\n\}/, 'escapeHtml');
const renderSummaryCode = extractFn(/function renderSummaryHtml\(summary, isVideo\) \{[\s\S]*?\n\}/, 'renderSummaryHtml');
const htmlToMdMatch = contentSrc.match(/function htmlToMarkdown\(html\) \{[\s\S]*?\n\}\n\n\/\/ 获取编辑器的 Markdown 内容/);
if (!htmlToMdMatch) throw new Error('未能从 scripts/content.js 提取 htmlToMarkdown');
const htmlToMdCode = htmlToMdMatch[0].replace(/\n\n\/\/ 获取编辑器的 Markdown 内容$/, '');

function patchChildren(node) {
    if (!node || !node.childNodes) return;
    if (!Object.getOwnPropertyDescriptor(node, 'children')) {
        Object.defineProperty(node, 'children', {
            get() { return this.childNodes.filter((c) => c.nodeType === 1); }
        });
    }
    node.childNodes.forEach(patchChildren);
}

const mockDocument = {
    createElement() {
        return {
            set innerHTML(v) {
                const parsed = parseHtmlDocument('<body>' + v + '</body>', '');
                patchChildren(parsed.body);
                this.childNodes = parsed.body.childNodes;
                this.children = parsed.body.children;
            },
            childNodes: [],
            children: []
        };
    }
};

const { renderSummaryHtml, htmlToMarkdown } = new Function(
    'document',
    'Node',
    'trustedHtml',
    escapeHtmlCode + '\n' + renderSummaryCode + '\n' + htmlToMdCode + '\nreturn { renderSummaryHtml, htmlToMarkdown };'
)(mockDocument, { TEXT_NODE: 3, ELEMENT_NODE: 1 }, (x) => x);

console.log('\n[htmlToMarkdown] Chrome contentEditable 嵌套列表与块级分隔');

t('同级 div + ul + ol 保持空行分隔', () => {
    assert.strictEqual(
        htmlToMarkdown('<div>- 手打</div><ul><li>点选</li></ul><ol><li>编号</li></ol>'),
        '- 手打\n\n- 点选\n\n1. 编号'
    );
});

t('div 包裹 ul 与 ol 不黏连', () => {
    assert.strictEqual(
        htmlToMarkdown('<div>- 手打</div><div><ul><li>点选</li></ul><ol><li>编号</li></ol></div>'),
        '- 手打\n\n- 点选\n\n1. 编号'
    );
});

t('li 内嵌套 ol 自动用空行断开，杜绝「--感想1. 点击的分点」黏连', () => {
    assert.strictEqual(
        htmlToMarkdown('<ul><li>测试提交--感想<ol><li>点击的分点--<b>感想</b></li></ol></li></ul>'),
        '- 测试提交--感想\n\n1. 点击的分点--**感想**'
    );
});

t('ul 内直接嵌套 ol（非标准 DOM）正常保留并用空行分隔', () => {
    assert.strictEqual(
        htmlToMarkdown('<ul><li>无序项</li><ol><li>有序项</li></ol></ul>'),
        '- 无序项\n\n1. 有序项'
    );
});

t('li 内部普通 div 换行用单换行保持归属，不拆出列表', () => {
    assert.strictEqual(
        htmlToMarkdown('<ul><li><div>第一句</div><div>第二句</div></li><li>第二条</li></ul>'),
        '- 第一句\n第二句\n- 第二条'
    );
});

console.log('\n[htmlToMarkdown] Flomo 兼容格式与加粗边界');

t('斜体 <i>/<em> 退化为纯文本（不输出 Flomo 不支持的 *星号*）', () => {
    assert.strictEqual(
        htmlToMarkdown('<div>这是<i>斜体</i>和<em>强调</em></div>'),
        '这是斜体和强调'
    );
});

t('span font-weight:bold / 700 保留加粗语义', () => {
    assert.strictEqual(
        htmlToMarkdown('<div><span style="font-weight: 700;">粗体一</span>与<span style="font-weight:bold">粗体二</span></div>'),
        '**粗体一**与**粗体二**'
    );
});

t('加粗首尾空格保留在 ** 外侧，不吞相邻空格', () => {
    assert.strictEqual(
        htmlToMarkdown('<div>foo<b> bar </b>baz</div>'),
        'foo **bar** baz'
    );
});

t('跨多行加粗按行分别包裹，不产出破坏解析的跨行 **', () => {
    assert.strictEqual(
        htmlToMarkdown('<b>第一行<br>第二行</b>'),
        '**第一行**\n**第二行**'
    );
});

t('已带 ** 的文本再次包裹 <b> 不产生 **** 双重星号', () => {
    assert.strictEqual(
        htmlToMarkdown('<b>**已经加粗**</b>'),
        '**已经加粗**'
    );
});

console.log('\n[renderSummaryHtml + 往返提交] 文章与视频摘要完整闭环');

t('文章三段式摘要渲染为真实 <strong> + <ul><li>，往返提交后格式与空行完全正确', () => {
    const aiRaw = [
        '**核心观点**',
        '一句话判断。',
        '',
        '**逻辑与事实**',
        '- 事实一：**关键数据**',
        '- 事实二',
        '',
        '**结论 / 启发**',
        '- 结论一'
    ].join('\n');

    const html = renderSummaryHtml(aiRaw, false);
    assert.ok(html.includes('<strong>核心观点</strong>'));
    assert.ok(html.includes('<ul><li>事实一：<strong>关键数据</strong></li><li>事实二</li></ul>'));

    const md = htmlToMarkdown(html);
    assert.strictEqual(
        md,
        '**核心观点**\n\n一句话判断。\n\n**逻辑与事实**\n\n- 事实一：**关键数据**\n- 事实二\n\n**结论 / 启发**\n\n- 结论一'
    );

    const note = F.buildNoteContent({
        tags: ['#00-input'],
        title: '《测试》',
        link: 'https://example.com',
        summary: md,
        thoughts: ''
    });
    assert.ok(note.includes('✍️摘要：\n**核心观点**'), '✍️摘要后应自动换行');
    assert.ok(note.includes('- 结论一\n\n📝原文：《测试》\n🔗链接：https://example.com'), '末尾列表与📝原文之间必须有空行');
});

t('视频摘要的 ## 标题转为加粗，时间戳列表渲染为 <ul><li><a> 且往返无损', () => {
    const videoRaw = [
        '## 主题',
        '一句话讲视频 [00:05](https://www.bilibili.com/video/BV1xx?p=1&t=5)',
        '## 要点',
        '- [01:20](https://www.bilibili.com/video/BV1xx?p=1&t=80) 要点一',
        '- [03:45](https://www.bilibili.com/video/BV1xx?p=1&t=225) 要点二'
    ].join('\n');

    const html = renderSummaryHtml(videoRaw, true);
    assert.ok(html.includes('<div><strong>主题</strong></div>'));
    assert.ok(html.includes('<ul><li><a href="https://www.bilibili.com/video/BV1xx?p=1&amp;t=80"'));
    assert.ok(!html.includes('## '));

    const md = htmlToMarkdown(html);
    assert.ok(md.includes('**主题**'));
    assert.ok(md.includes('- [[01:20]](https://www.bilibili.com/video/BV1xx?p=1&t=80) 要点一'));
});

t('安全防护：模型输出中的任意 HTML 与非白名单链接一律转义不执行', () => {
    const evil = '- <script>alert(1)</script> [00:10](https://evil.example.com/x)';
    const html = renderSummaryHtml(evil, true);
    assert.ok(!html.includes('<script>'));
    assert.ok(!html.includes('href="https://evil.example.com'));
    assert.ok(html.includes('&lt;script&gt;'));
});

console.log(`\n总计：${pass}/${total} 通过`);
if (pass !== total) process.exit(1);
