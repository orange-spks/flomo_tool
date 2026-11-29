// 纯函数单测：node tests/note-format.test.js
// 风格对齐现有 test_html_to_markdown.js（手写断言，不引入框架）
const assert = require('assert');
const F = require('../scripts/note-format.js');

let pass = 0;
function t(name, fn) {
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

console.log('\n[normalizeTag] 归一化与校验');

t('补 # 前缀', () => {
    assert.strictEqual(F.normalizeTag('todo').tag, '#todo');
});
t('已经是 # 开头不重复补', () => {
    assert.strictEqual(F.normalizeTag('#todo').tag, '#todo');
});
t('多个 # 收成一个', () => {
    assert.strictEqual(F.normalizeTag('##todo').tag, '#todo');
});
t('保留 / 层级', () => {
    assert.strictEqual(F.normalizeTag('书摘文摘/网页摘录').tag, '#书摘文摘/网页摘录');
});
t('层级各段自动 trim、丢弃空段', () => {
    assert.strictEqual(F.normalizeTag(' 书摘 / 网页摘录 / ').tag, '#书摘/网页摘录');
});
t('含空格判非法', () => {
    assert.deepStrictEqual(F.normalizeTag('foo bar'), { ok: false, reason: 'space' });
});
t('中间含 # 判非法', () => {
    assert.deepStrictEqual(F.normalizeTag('foo#bar'), { ok: false, reason: 'hash' });
});
t('空串判非法', () => {
    assert.deepStrictEqual(F.normalizeTag('   '), { ok: false, reason: 'empty' });
});
t('只有 # 判非法', () => {
    assert.deepStrictEqual(F.normalizeTag('#'), { ok: false, reason: 'empty' });
});
t('超长判非法', () => {
    assert.deepStrictEqual(F.normalizeTag('a'.repeat(31)), { ok: false, reason: 'too-long' });
});
t('刚好 30 字合法', () => {
    assert.strictEqual(F.normalizeTag('a'.repeat(30)).tag, '#' + 'a'.repeat(30));
});

console.log('\n[parseTagInput] 一行多标签');

t('空串返回空数组', () => {
    assert.deepStrictEqual(F.parseTagInput(''), { ok: true, tags: [] });
});
t('空格分隔', () => {
    assert.deepStrictEqual(F.parseTagInput('读书 心理学'), { ok: true, tags: ['#读书', '#心理学'] });
});
t('逗号分隔（中英文）', () => {
    assert.deepStrictEqual(F.parseTagInput('读书,心理学，哲学'), {
        ok: true, tags: ['#读书', '#心理学', '#哲学']
    });
});
t('去重', () => {
    assert.deepStrictEqual(F.parseTagInput('todo #todo'), { ok: true, tags: ['#todo'] });
});
t('任一项非法则整体失败并带出原文', () => {
    const r = F.parseTagInput('读书 foo#bar');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.reason, 'hash');
    assert.strictEqual(r.raw, 'foo#bar');
});

console.log('\n[deriveRuleTags] 规则标签推导（顺序：摘录在前）');

t('摘录：条件标签在前、默认标签在后（与 v1.0.0 逐字节一致）', () => {
    assert.deepStrictEqual(
        F.deriveRuleTags({ tagAlways: '00-input', tagExcerpt: '书摘文摘/网页摘录', isExcerpt: true }),
        ['#书摘文摘/网页摘录', '#00-input']
    );
});
t('随手记：只有默认标签', () => {
    assert.deepStrictEqual(
        F.deriveRuleTags({ tagAlways: '00-input', tagExcerpt: '书摘文摘/网页摘录', isExcerpt: false }),
        ['#00-input']
    );
});
t('默认标签清空后随手记不产生标签', () => {
    assert.deepStrictEqual(
        F.deriveRuleTags({ tagAlways: '', tagExcerpt: '书摘文摘/网页摘录', isExcerpt: false }),
        []
    );
});
t('两个都清空后不产生标签', () => {
    assert.deepStrictEqual(
        F.deriveRuleTags({ tagAlways: '', tagExcerpt: '', isExcerpt: true }),
        []
    );
});
t('默认标签可填多个', () => {
    assert.deepStrictEqual(
        F.deriveRuleTags({ tagAlways: '00-input inbox', tagExcerpt: '', isExcerpt: false }),
        ['#00-input', '#inbox']
    );
});

console.log('\n[buildNoteContent] 正文拼装');

t('完整四段（顺序与 v1.0.0 一致）', () => {
    assert.strictEqual(
        F.buildNoteContent({
            tags: ['#书摘文摘/网页摘录', '#00-input'],
            title: '《标题》', link: 'https://a.com', summary: '摘要', thoughts: '感想'
        }),
        '#书摘文摘/网页摘录 #00-input\n💭感想：感想\n✍️摘要：摘要\n📝原文：《标题》\n🔗链接：https://a.com'
    );
});
t('空字段连字段名一起省略', () => {
    assert.strictEqual(
        F.buildNoteContent({ tags: ['#00-input'], title: '', link: '', summary: '只有摘要', thoughts: '' }),
        '#00-input\n✍️摘要：只有摘要'
    );
});
t('无标签时正文不以空行开头', () => {
    assert.strictEqual(
        F.buildNoteContent({ tags: [], title: '', link: '', summary: 'S', thoughts: '' }),
        '✍️摘要：S'
    );
});
t('全是空白字符等同空字段', () => {
    assert.strictEqual(
        F.buildNoteContent({ tags: [], title: '   ', link: '\n', summary: 'S', thoughts: ' ' }),
        '✍️摘要：S'
    );
});

console.log('\n' + (process.exitCode ? '存在失败用例' : `全部 ${pass} 个用例通过`));
