// 纯函数单测：node tests/note-format.test.js
// 手写断言，不引入框架
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const F = require('../scripts/note-format.js');

let pass = 0;
let total = 0;
// 注意：这里仅支持同步用例；异步用例不会被等待，会被误判为通过。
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
t('连续 // 丢弃空段', () => {
    assert.strictEqual(F.normalizeTag('#foo//bar').tag, '#foo/bar');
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
t('null 判非法', () => {
    assert.deepStrictEqual(F.normalizeTag(null), { ok: false, reason: 'empty' });
});
t('undefined 判非法', () => {
    assert.deepStrictEqual(F.normalizeTag(undefined), { ok: false, reason: 'empty' });
});
t('超长判非法', () => {
    assert.deepStrictEqual(F.normalizeTag('a'.repeat(31)), { ok: false, reason: 'too-long' });
});
t('刚好 30 字合法', () => {
    assert.strictEqual(F.normalizeTag('a'.repeat(30)).tag, '#' + 'a'.repeat(30));
});
t('零宽空格 U+200B 判非法', () => {
    assert.deepStrictEqual(F.normalizeTag('#a\u200bb'), { ok: false, reason: 'invisible' });
});
t('零宽非连接符 U+200C 判非法', () => {
    assert.deepStrictEqual(F.normalizeTag('#a\u200cb'), { ok: false, reason: 'invisible' });
});
t('零宽连接符 U+200D 判非法', () => {
    assert.deepStrictEqual(F.normalizeTag('#a\u200db'), { ok: false, reason: 'invisible' });
});
t('词连接符 U+2060 判非法', () => {
    assert.deepStrictEqual(F.normalizeTag('#a\u2060b'), { ok: false, reason: 'invisible' });
});
t('ZWJ 组合 emoji 判非法（取舍：宁可拒绝组合 emoji）', () => {
    assert.deepStrictEqual(F.normalizeTag('#👨‍👩‍👧'), { ok: false, reason: 'invisible' });
});
t('双向覆盖符 RLO U+202E 判非法（会让文本显示顺序反转）', () => {
    assert.deepStrictEqual(F.normalizeTag('#a\u202eb'), { ok: false, reason: 'invisible' });
});
t('BOM/ZWNBSP U+FEFF 归到 space（被 \\s 覆盖）', () => {
    assert.deepStrictEqual(F.normalizeTag('#a\ufeffb'), { ok: false, reason: 'space' });
});
t('ZWNJ U+200C 判非法（取舍：连波斯/阿拉伯文正字写法一起拒）', () => {
    assert.deepStrictEqual(F.normalizeTag('#می\u200cخواهم'), { ok: false, reason: 'invisible' });
});

console.log('\n[parseTagInput] 一行多标签');

t('空串返回空数组', () => {
    assert.deepStrictEqual(F.parseTagInput(''), { ok: true, tags: [] });
});
t('null 返回空数组', () => {
    assert.deepStrictEqual(F.parseTagInput(null), { ok: true, tags: [] });
});
t('纯分隔符返回空数组', () => {
    assert.deepStrictEqual(F.parseTagInput(' , ， '), { ok: true, tags: [] });
});
t('层级标签：/ 两侧有空格（整串）', () => {
    assert.deepStrictEqual(F.parseTagInput(' 书摘 / 网页摘录 / '), { ok: true, tags: ['#书摘/网页摘录'] });
});
t('层级标签：/ 后带空格', () => {
    assert.deepStrictEqual(F.parseTagInput('书摘/ 网页摘录'), { ok: true, tags: ['#书摘/网页摘录'] });
});
t('层级标签：/ 前带空格', () => {
    assert.deepStrictEqual(F.parseTagInput('书摘 /网页摘录'), { ok: true, tags: ['#书摘/网页摘录'] });
});
t('/ 不跨过下一个标签的 #（a/ #b）', () => {
    assert.deepStrictEqual(F.parseTagInput('a/ #b'), { ok: true, tags: ['#a', '#b'] });
});
t('/ 不跨过下一个标签的 #（读书/ #心理学）', () => {
    assert.deepStrictEqual(F.parseTagInput('读书/ #心理学'), { ok: true, tags: ['#读书', '#心理学'] });
});
t('/ 只吸收紧邻空白，不跨过其他词', () => {
    assert.deepStrictEqual(F.parseTagInput('a/b c'), { ok: true, tags: ['#a/b', '#c'] });
});
t('parseTagInput 也丢弃连续 // 的空段', () => {
    assert.deepStrictEqual(F.parseTagInput('#foo//bar'), { ok: true, tags: ['#foo/bar'] });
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

console.log('\n[deriveDefaultTags] 默认标签推导');

t('单个默认标签', () => {
    assert.deepStrictEqual(F.deriveDefaultTags('00-input'), ['#00-input']);
});
t('默认标签可填多个（空格分隔）', () => {
    assert.deepStrictEqual(F.deriveDefaultTags('00-input inbox'), ['#00-input', '#inbox']);
});
t('留空即不产生标签', () => {
    assert.deepStrictEqual(F.deriveDefaultTags(''), []);
});
t('只填空格也不产生标签', () => {
    assert.deepStrictEqual(F.deriveDefaultTags('   '), []);
});
t('含超长 token：整行丢弃（刻意行为，好 token 也一起丢）', () => {
    assert.deepStrictEqual(F.deriveDefaultTags('00-input ' + 'x'.repeat(31)), []);
});
t('自动补 # 前缀', () => {
    assert.deepStrictEqual(F.deriveDefaultTags('todo'), ['#todo']);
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
t('完全不传参数返回空串', () => {
    assert.strictEqual(F.buildNoteContent(), '');
});
t('多行 AI 摘要：✍️摘要后自动换行，末尾列表与📝原文之间补空行避免缩进', () => {
    const aiSummary = '**核心观点**\n一句话判断。\n\n**逻辑与事实**\n- 要点一\n- 要点二';
    assert.strictEqual(
        F.buildNoteContent({
            tags: ['#00-input'],
            title: '《测试文章》',
            link: 'https://example.com',
            summary: aiSummary,
            thoughts: ''
        }),
        '#00-input\n✍️摘要：\n' + aiSummary + '\n\n📝原文：《测试文章》\n🔗链接：https://example.com'
    );
});
t('单行列表摘要与多行感想均正确换行并隔离列表缩进', () => {
    assert.strictEqual(
        F.buildNoteContent({
            tags: [],
            title: '《标题》',
            link: 'https://a.com',
            summary: '- 单条要点',
            thoughts: '第一行感想\n- 感想列表项'
        }),
        '💭感想：\n第一行感想\n- 感想列表项\n\n✍️摘要：\n- 单条要点\n\n📝原文：《标题》\n🔗链接：https://a.com'
    );
});

console.log('\n[UMD] 浏览器分支');

t('无 module 时挂到 self.FlomoNoteFormat', () => {
    const src = fs.readFileSync(__dirname + '/../scripts/note-format.js', 'utf8');
    const sandbox = { self: {} };
    vm.runInNewContext(src, sandbox);
    assert.strictEqual(typeof sandbox.self.FlomoNoteFormat, 'object');
    assert.strictEqual(sandbox.self.FlomoNoteFormat.normalizeTag('todo').tag, '#todo');
    assert.strictEqual(
        sandbox.self.FlomoNoteFormat.buildNoteContent({ tags: ['#a'], summary: 'S' }),
        '#a\n✍️摘要：S'
    );
});

console.log('\n' + (process.exitCode ? '存在失败用例：' : '') + `通过 ${pass} / 共 ${total} 个用例`);
