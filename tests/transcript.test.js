// 纯函数单测：node tests/transcript.test.js
// 手写断言，不引入框架（与 note-format.test.js 保持一致）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const T = require('../scripts/transcript.js');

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

const biliFixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/bilibili-subtitle.json'), 'utf8'));
const ytFixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/youtube-json3.json'), 'utf8'));

// ========== MD5 / wbi ==========
console.log('\n[md5] 与 Node crypto 对齐');

[
    '',
    'abc',
    'The quick brown fox jumps over the lazy dog',
    '中文测试',
    'a'.repeat(1000)
].forEach((s) => {
    t('md5(' + (s.length > 20 ? s.slice(0, 20) + '…' : JSON.stringify(s)) + ')', () => {
        const expected = crypto.createHash('md5').update(s, 'utf8').digest('hex');
        assert.strictEqual(T.md5(s), expected);
    });
});

console.log('\n[wbi] 签名算法');

const DOC_IMG_KEY = '7cd084941338484aae1ad9425b84077c';
const DOC_SUB_KEY = '4932caff0ff746eab6f01bf08b70ac45';

t('置换表混入密钥与官方文档示例一致', () => {
    assert.strictEqual(T.getMixinKey(DOC_IMG_KEY, DOC_SUB_KEY), 'ea1db124af3c7062474693fa704f4ff8');
});
t('参数按 key 排序且 w_rid 与官方示例一致', () => {
    const signed = T.buildWbiQuery({ foo: '114', bar: '514', zab: '1919810' }, DOC_IMG_KEY, DOC_SUB_KEY, 1702204169);
    assert.strictEqual(
        signed.query,
        'bar=514&foo=114&wts=1702204169&zab=1919810&w_rid=8f6f2b5b3d485fe1886cec6a0be8c5d4'
    );
});
t('值里的 !\'()* 在签名前被剔除', () => {
    const signed = T.buildWbiQuery({ q: "a!b'c(d)e*f" }, DOC_IMG_KEY, DOC_SUB_KEY, 1702204169);
    assert.ok(signed.query.indexOf('q=abcdef') === 0);
});
t('密钥长度不足时返回 null（不产出坏签名）', () => {
    assert.strictEqual(T.buildWbiQuery({ aid: 1 }, 'short', 'key'), null);
});


// ========== 时间戳 ==========
console.log('\n[timestamp] 格式化与解析');

t('秒数格式化 mm:ss', () => {
    assert.strictEqual(T.formatTimestamp(0), '00:00');
    assert.strictEqual(T.formatTimestamp(72), '01:12');
    assert.strictEqual(T.formatTimestamp(3599), '59:59');
});
t('超过 1 小时补小时位', () => {
    assert.strictEqual(T.formatTimestamp(3723), '1:02:03');
});
t('负数按 0 处理', () => {
    assert.strictEqual(T.formatTimestamp(-5), '00:00');
});
t('解析手动粘贴的带时间戳字幕', () => {
    const segs = T.parseTimestampedText('[00:12] 第一句\n不讲时间戳的行\n[1:02:03] 第二句');
    assert.deepStrictEqual(segs, [
        { tSec: 12, text: '第一句' },
        { tSec: 3723, text: '第二句' }
    ]);
});
t('没有时间戳的整段文本解析为空数组', () => {
    assert.deepStrictEqual(T.parseTimestampedText('这是一整段没有时间戳的字幕'), []);
});
t('段落数组拼成带时间戳的纯文本', () => {
    assert.strictEqual(
        T.buildTimestampedText([{ tSec: 5, text: 'a' }, { tSec: 65, text: 'b' }, { tSec: 9, text: '' }]),
        '[00:05] a\n[01:05] b'
    );
});

// ========== 解析 ==========
console.log('\n[parse] YouTube');

t('选轨：人工 zh-CN 优先', () => {
    const tracks = [
        { languageCode: 'en', kind: 'asr' },
        { languageCode: 'ja', kind: '' },
        { languageCode: 'zh-CN', kind: '' },
        { languageCode: 'en', kind: '' }
    ];
    assert.strictEqual(T.pickYouTubeTrack(tracks).languageCode, 'zh-CN');
});
t('选轨：无人工 zh 时人工 en 优先于自动 zh-CN', () => {
    const tracks = [
        { languageCode: 'zh-CN', kind: 'asr' },
        { languageCode: 'en', kind: '' }
    ];
    assert.strictEqual(T.pickYouTubeTrack(tracks).kind, '');
});
t('选轨：只有自动字幕时按语言优先', () => {
    const tracks = [
        { languageCode: 'en', kind: 'asr' },
        { languageCode: 'zh-Hans', kind: 'asr' }
    ];
    assert.strictEqual(T.pickYouTubeTrack(tracks).languageCode, 'zh-Hans');
});
t('选轨：空数组返回 null', () => {
    assert.strictEqual(T.pickYouTubeTrack([]), null);
});
t('json3 fixture 解析：跳过空事件、按秒四舍五入', () => {
    const segs = T.mapYouTubeJson3(ytFixture);
    assert.deepStrictEqual(segs, [
        { tSec: 0, text: 'hello world' },
        { tSec: 4, text: 'this is a test' },
        { tSec: 8, text: 'about timestamps' },
        { tSec: 16, text: 'last line' }
    ]);
});
t('json3 非法结构返回空数组', () => {
    assert.deepStrictEqual(T.mapYouTubeJson3(null), []);
    assert.deepStrictEqual(T.mapYouTubeJson3({ events: 'x' }), []);
});
t('appendQueryParam 保留原始签名编码不重排，支持追加与替换', () => {
    const signed = 'https://www.youtube.com/api/timedtext?v=abc&sparams=caps%2Cv&sig=a%20b';
    assert.strictEqual(
        T.appendQueryParam(signed, 'fmt', 'json3'),
        'https://www.youtube.com/api/timedtext?v=abc&sparams=caps%2Cv&sig=a%20b&fmt=json3'
    );
    const withFmt = 'https://www.youtube.com/api/timedtext?v=abc&fmt=srv3&sig=x%20y';
    assert.strictEqual(
        T.appendQueryParam(withFmt, 'fmt', 'json3'),
        'https://www.youtube.com/api/timedtext?v=abc&fmt=json3&sig=x%20y'
    );
    assert.strictEqual(
        T.appendQueryParam('/api/timedtext?v=abc', 'fmt', 'json3', 'https://www.youtube.com/watch?v=abc'),
        'https://www.youtube.com/api/timedtext?v=abc&fmt=json3'
    );
    assert.strictEqual(T.appendQueryParam('not a valid :: url', 'fmt', 'json3'), '');
});
t('parseYouTubeCaptionBody 解析 json3 / srv3 XML / srv1 XML / WebVTT', () => {
    const j = T.parseYouTubeCaptionBody(JSON.stringify(ytFixture));
    assert.strictEqual(j.format, 'json3');
    assert.strictEqual(j.segments.length, 4);

    const srv3 = '<timedtext format="3"><body><p t="1200" d="2000"><s>Eight of</s><s> the best &amp; top&#39;s</s></p><p t="5600" d="1000">   </p><p t="8400">10 rounds</p></body></timedtext>';
    const r3 = T.parseYouTubeCaptionBody(srv3);
    assert.strictEqual(r3.format, 'xml');
    assert.deepStrictEqual(r3.segments, [
        { tSec: 1, text: "Eight of the best & top's" },
        { tSec: 8, text: '10 rounds' }
    ]);

    const srv1 = '<?xml version="1.0" encoding="utf-8"?><transcript><text start="0.4" dur="2.1">Hello &quot;world&quot;</text><text start="12.6" dur="3">Second&#x20;line</text></transcript>';
    const r1 = T.parseYouTubeCaptionBody(srv1);
    assert.strictEqual(r1.format, 'xml');
    assert.deepStrictEqual(r1.segments, [
        { tSec: 0, text: 'Hello "world"' },
        { tSec: 13, text: 'Second line' }
    ]);

    const vtt = 'WEBVTT\n\n00:00:01.200 --> 00:00:03.000\n<c>First line</c>\n\n00:00:03.000 --> 00:00:05.000\nFirst line\n\n01:02:03.400 --> 01:02:06.000\nHour line\n';
    const rv = T.parseYouTubeCaptionBody(vtt);
    assert.strictEqual(rv.format, 'vtt');
    assert.deepStrictEqual(rv.segments, [
        { tSec: 1, text: 'First line' },
        { tSec: 3723, text: 'Hour line' }
    ]);

    assert.deepStrictEqual(T.parseYouTubeCaptionBody(''), { format: 'empty', segments: [] });
    assert.deepStrictEqual(T.parseYouTubeCaptionBody('{bad json'), { format: 'invalid-json', segments: [] });
});
t('pickCapturedYouTubeCaption 按 videoId 过滤、按语言优先、同语言取最新', () => {
    const entries = [
        { videoId: 'other', lang: 'zh-CN', kind: '', body: 'other', capturedAt: 999 },
        { videoId: 'v1', lang: 'en', kind: 'asr', body: 'en-old', capturedAt: 100 },
        { videoId: 'v1', lang: 'en', kind: 'asr', body: 'en-new', capturedAt: 200 },
        { videoId: 'v1', lang: 'en', tlang: 'zh-Hans', kind: 'asr', body: 'zh-tlang', capturedAt: 150 }
    ];
    assert.strictEqual(T.pickCapturedYouTubeCaption(entries, 'v1').body, 'zh-tlang');
    assert.strictEqual(T.pickCapturedYouTubeCaption(entries.slice(0, 3), 'v1').body, 'en-new');
    assert.strictEqual(T.pickCapturedYouTubeCaption(entries, 'missing'), null);
});
t('parseTranscriptDomItems 解析转录面板时间戳与正文', () => {
    const segs = T.parseTranscriptDomItems([
        { timestampText: '0:01', text: 'Eight of the best' },
        { timestampText: '1:02:03', text: '  Final   verdict  ' },
        { timestampText: 'invalid', text: 'skip' },
        { timestampText: '0:10', text: '   ' }
    ]);
    assert.deepStrictEqual(segs, [
        { tSec: 1, text: 'Eight of the best' },
        { tSec: 3723, text: 'Final verdict' }
    ]);
});

console.log('\n[parse] B站');

const BILI_MANUAL_ZH = { lan: 'zh-CN', ai_type: 0, subtitle_url: '//a/zh.json' };
const BILI_MANUAL_EN = { lan: 'en-US', ai_type: 0, subtitle_url: '//a/en.json' };
const BILI_ASR_ZH = { lan: 'zh-CN', ai_type: 1, subtitle_url: '//a/asr.json' };

t('选字幕：人工 zh-CN 优先', () => {
    assert.strictEqual(T.pickBilibiliSubtitle([BILI_ASR_ZH, BILI_MANUAL_EN, BILI_MANUAL_ZH]), BILI_MANUAL_ZH);
});
t('选字幕：只有自动字幕时选自动 zh', () => {
    assert.strictEqual(T.pickBilibiliSubtitle([BILI_MANUAL_EN, BILI_ASR_ZH]), BILI_MANUAL_EN);
    assert.strictEqual(T.pickBilibiliSubtitle([BILI_ASR_ZH]), BILI_ASR_ZH);
});
t('选字幕：subtitle_url 为空的条目被跳过', () => {
    assert.strictEqual(
        T.pickBilibiliSubtitle([{ lan: 'zh-CN', ai_type: 0, subtitle_url: '' }, BILI_ASR_ZH]),
        BILI_ASR_ZH
    );
});
t('选字幕：没有可用条目返回 null', () => {
    assert.strictEqual(T.pickBilibiliSubtitle([]), null);
});
// 2026-11-29 真机采样发现的真实语言码：B站 大量字幕轨是 ai-* 前缀
const BILI_AI_ZH = { lan: 'ai-zh', ai_type: 0, subtitle_url: '//a/ai-zh.json' };
const BILI_AI_JA = { lan: 'ai-ja', ai_type: 1, subtitle_url: '//a/ai-ja.json' };
const BILI_AI_EN = { lan: 'ai-en', ai_type: 1, subtitle_url: '//a/ai-en.json' };
t('选字幕：ai-zh 命中中文优先级（不靠第一条兜底）', () => {
    assert.strictEqual(T.pickBilibiliSubtitle([BILI_AI_JA, BILI_AI_EN, BILI_AI_ZH]), BILI_AI_ZH);
});
t('选字幕：人工 zh-CN 优先于 ai-zh', () => {
    assert.strictEqual(T.pickBilibiliSubtitle([BILI_AI_ZH, BILI_MANUAL_ZH]), BILI_MANUAL_ZH);
});
t('选字幕：没有中文时 ai-en 优先于 ai-ja', () => {
    assert.strictEqual(T.pickBilibiliSubtitle([BILI_AI_JA, BILI_AI_EN]), BILI_AI_EN);
});
t('B站 fixture 解析：浮点秒向下取整', () => {
    const segs = T.mapBilibiliBody(biliFixture);
    assert.strictEqual(segs.length, 9);
    assert.deepStrictEqual(segs[1], { tSec: 3, text: '我们对爱情并不陌生' });
    assert.deepStrictEqual(segs[8], { tSec: 33, text: '它不是一次性的选择，而是每天的决定' });
});
t('B站 非法结构返回空数组', () => {
    assert.deepStrictEqual(T.mapBilibiliBody({ body: null }), []);
});

// ========== 分片 ==========
console.log('\n[chunk] 长字幕分片');

const longSegments = [
    { tSec: 0, text: 'a'.repeat(40) },
    { tSec: 10, text: 'b'.repeat(40) },
    { tSec: 20, text: 'c'.repeat(40) },
    { tSec: 30, text: 'd'.repeat(40) }
];

t('不切断单条字幕，且每片不超预算', () => {
    const r = T.chunkSegments(longSegments, { chunkChars: 60, maxChunks: 8 });
    assert.strictEqual(r.truncated, false);
    assert.strictEqual(r.chunks.length, 4); // 每行约 47 字，两行就超 60，只能一条一片
    r.chunks.forEach((c) => {
        assert.strictEqual(c.segments.length, 1);
        assert.ok(c.text.length <= 60 + 1);
    });
});
t('分片保留各自的时间戳', () => {
    const r = T.chunkSegments(longSegments, { chunkChars: 60, maxChunks: 8 });
    assert.deepStrictEqual(r.chunks.map((c) => c.startSec), [0, 10, 20, 30]);
    assert.ok(r.chunks[1].text.indexOf('[00:10]') === 0);
});
t('超过分片上限时截断并标记', () => {
    const r = T.chunkSegments(longSegments, { chunkChars: 60, maxChunks: 2 });
    assert.strictEqual(r.truncated, true);
    assert.strictEqual(r.totalChunks, 4);
    assert.strictEqual(r.chunks.length, 2);
});
t('空字幕返回空分片', () => {
    const r = T.chunkSegments([], {});
    assert.deepStrictEqual(r.chunks, []);
    assert.strictEqual(r.truncated, false);
});
t('无时间戳文本按行分片，超长行硬切', () => {
    const src = 'aaa\nbbb\n' + 'c'.repeat(120);
    const r = T.chunkText(src, { chunkChars: 50, maxChunks: 8 });
    assert.strictEqual(r.truncated, false);
    r.chunks.forEach((c) => assert.ok(c.text.length <= 50));
    assert.strictEqual(r.chunks.map((c) => c.text).join(''), src);
});
t('纯文本分片超上限时截断', () => {
    const r = T.chunkText(Array(10).fill('x'.repeat(40)).join('\n'), { chunkChars: 40, maxChunks: 3 });
    assert.strictEqual(r.truncated, true);
    assert.strictEqual(r.chunks.length, 3);
});

// ========== 链接 ==========
console.log('\n[link] 时间戳转链接');

const YT_INFO = { source: 'youtube', videoId: 'dQw4w9WgXcQ' };
const BILI_INFO = { source: 'bilibili', bvid: 'BV1xx411c7mD', p: 2 };

t('YouTube 链接带 &t=Ns', () => {
    assert.strictEqual(T.buildTimestampUrl(YT_INFO, 125), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=125s');
});
t('B站 链接带 p 与 t', () => {
    assert.strictEqual(T.buildTimestampUrl(BILI_INFO, 125), 'https://www.bilibili.com/video/BV1xx411c7mD?p=2&t=125');
});
t('B站 av 号兜底', () => {
    assert.strictEqual(T.buildTimestampUrl({ source: 'bilibili', aid: 123, p: 1 }, 5), 'https://www.bilibili.com/video/av123?p=1&t=5');
});
t('视频 id 缺失返回空串', () => {
    assert.strictEqual(T.buildTimestampUrl({ source: 'youtube' }, 5), '');
    assert.strictEqual(T.buildTimestampUrl(null, 5), '');
});
t('Markdown 模式逐行只转第一个时间戳', () => {
    const out = T.linkifyTimestamps('## 要点\n- [03:12] 讲了 A\n- [不为时间] [01:00] 讲了 B [02:00] C', {
        buildUrl: (s) => T.buildTimestampUrl(YT_INFO, s)
    });
    assert.ok(out.indexOf('## 要点') === 0);
    assert.ok(out.indexOf('[03:12](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=192s)') !== -1);
    assert.ok(out.indexOf('[01:00](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=60s)') !== -1);
    assert.ok(out.indexOf('[02:00] C') !== -1, '同一行第二个时间戳应保留纯文本');
});
t('超出总时长的时间戳被去掉、文字保留', () => {
    const out = T.linkifyTimestamps('- [99:00] 这段是幻觉', {
        buildUrl: (s) => T.buildTimestampUrl(YT_INFO, s),
        durationSec: 600
    });
    assert.strictEqual(out, '-  这段是幻觉');
});
t('没有视频信息时整体保持纯文本', () => {
    const src = '- [03:12] 讲了 A';
    assert.strictEqual(T.linkifyTimestamps(src, { buildUrl: () => '' }), src);
});
t('HTML 模式输出可点击的 <a> 并转义属性', () => {
    const out = T.linkifyTimestamps('[03:12] 讲了 "A"', {
        buildUrl: (s) => T.buildTimestampUrl(BILI_INFO, s),
        html: true
    });
    assert.ok(out.indexOf('<a href="https://www.bilibili.com/video/BV1xx411c7mD?p=2&amp;t=192"') === 0);
    assert.ok(out.indexOf('>[03:12]</a>') !== -1);
});
t('h:mm:ss 时间戳按秒解析', () => {
    const out = T.linkifyTimestamps('[1:02:03] x', {
        buildUrl: (s) => T.buildTimestampUrl(YT_INFO, s)
    });
    assert.ok(out.indexOf('t=3723s') !== -1);
    assert.ok(out.indexOf('[1:02:03]') === 0);
});

// ========== 站点识别 ==========
console.log('\n[site] 站点识别');

t('YouTube watch / shorts / youtu.be', () => {
    assert.deepStrictEqual(T.extractYouTubeInfo('https://www.youtube.com/watch?v=abc123&t=10'), { source: 'youtube', videoId: 'abc123' });
    assert.deepStrictEqual(T.extractYouTubeInfo('https://youtube.com/shorts/xyz789'), { source: 'youtube', videoId: 'xyz789' });
    assert.deepStrictEqual(T.extractYouTubeInfo('https://youtu.be/abc123?t=3'), { source: 'youtube', videoId: 'abc123' });
});
t('YouTube 频道页 / 搜索页不算视频页', () => {
    assert.strictEqual(T.extractYouTubeInfo('https://www.youtube.com/@someone'), null);
    assert.strictEqual(T.extractYouTubeInfo('https://www.youtube.com/results?search_query=x'), null);
});
t('B站 video 页解析 BV 与分 P', () => {
    assert.deepStrictEqual(
        T.extractBilibiliInfo('https://www.bilibili.com/video/BV1xx411c7mD?p=3'),
        { source: 'bilibili', bvid: 'BV1xx411c7mD', aid: 0, p: 3 }
    );
});
t('B站 av 号解析', () => {
    assert.deepStrictEqual(
        T.extractBilibiliInfo('https://www.bilibili.com/video/av123'),
        { source: 'bilibili', bvid: '', aid: 123, p: 1 }
    );
});
t('B站 非视频页不匹配', () => {
    assert.strictEqual(T.extractBilibiliInfo('https://www.bilibili.com/read/cv123'), null);
    assert.strictEqual(T.extractBilibiliInfo('https://space.bilibili.com/1'), null);
});
t('getProvider 首个命中生效', () => {
    assert.strictEqual(T.getProvider('https://www.bilibili.com/video/BV1xx411c7mD').id, 'bilibili');
    assert.strictEqual(T.getProvider('https://www.youtube.com/watch?v=abc').id, 'youtube');
    assert.strictEqual(T.getProvider('https://example.com/post/1'), null);
});
t('非法 URL 不抛异常', () => {
    assert.strictEqual(T.getProvider('not a url'), null);
    assert.strictEqual(T.extractYouTubeInfo('::'), null);
});

// ========== 时间戳跳转：同一视频判定 ==========
console.log('\n[link] 点击时间戳时的同页判定');

t('videoKeyFromUrl：YouTube 取 videoId', () => {
    assert.deepStrictEqual(T.videoKeyFromUrl('https://www.youtube.com/watch?v=abc123&t=90s'),
        { source: 'youtube', key: 'abc123', p: 1 });
});
t('videoKeyFromUrl：B站 取 BV + 分 P', () => {
    assert.deepStrictEqual(T.videoKeyFromUrl('https://www.bilibili.com/video/BV1xx411c7mD?p=3&t=120'),
        { source: 'bilibili', key: 'BV1xx411c7mD', p: 3 });
});
t('videoKeyFromUrl：B站 av 号', () => {
    assert.deepStrictEqual(T.videoKeyFromUrl('https://www.bilibili.com/video/av123?t=5'),
        { source: 'bilibili', key: 'av123', p: 1 });
});
t('videoKeyFromUrl：非视频页返回 null', () => {
    assert.strictEqual(T.videoKeyFromUrl('https://example.com/post/1'), null);
    assert.strictEqual(T.videoKeyFromUrl('https://www.youtube.com/@someone'), null);
});
t('同一 YouTube 视频：t 参数与额外 query 不影响判定', () => {
    assert.strictEqual(T.isSameVideoUrl(
        'https://www.youtube.com/watch?v=abc123',
        'https://www.youtube.com/watch?v=abc123&t=125s'), true);
    assert.strictEqual(T.isSameVideoUrl(
        'https://www.youtube.com/watch?v=abc123&list=PLxxx',
        'https://www.youtube.com/watch?v=abc123&t=125s'), true);
});
t('不同 YouTube 视频 → false', () => {
    assert.strictEqual(T.isSameVideoUrl(
        'https://www.youtube.com/watch?v=aaa',
        'https://www.youtube.com/watch?v=bbb&t=10s'), false);
});
t('同一 B站 视频同一分 P（带 spm/vd_source 噪声）→ true', () => {
    assert.strictEqual(T.isSameVideoUrl(
        'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&spm_id_from=333.788&vd_source=abc',
        'https://www.bilibili.com/video/BV1xx411c7mD?p=2&t=192'), true);
});
t('同一 BV 但不同分 P → false（应新开页面）', () => {
    assert.strictEqual(T.isSameVideoUrl(
        'https://www.bilibili.com/video/BV1xx411c7mD?p=1',
        'https://www.bilibili.com/video/BV1xx411c7mD?p=2&t=192'), false);
});
t('跨站点 / 非视频页 → false', () => {
    assert.strictEqual(T.isSameVideoUrl(
        'https://www.bilibili.com/video/BV1xx411c7mD',
        'https://www.youtube.com/watch?v=abc&t=5s'), false);
    assert.strictEqual(T.isSameVideoUrl('https://example.com/a', 'https://example.com/b'), false);
});
t('timestampSecFromUrl：YouTube 125s 与 B站 125 都能解析', () => {
    assert.strictEqual(T.timestampSecFromUrl('https://www.youtube.com/watch?v=a&t=125s'), 125);
    assert.strictEqual(T.timestampSecFromUrl('https://www.bilibili.com/video/BV1?p=1&t=125'), 125);
    assert.strictEqual(T.timestampSecFromUrl('https://www.youtube.com/watch?v=a'), null);
    assert.strictEqual(T.timestampSecFromUrl('not a url'), null);
});

// ========== B站 网络链路（fetch 打桩） ==========
// 这一组专门防"隔离世界读不到 __INITIAL_STATE__"的回归：
// 适配器必须只靠 URL + view/nav/player 三个公开接口工作。
async function ta(name, fn) {
    total++;
    try {
        await fn();
        pass++;
        console.log('  ✓ ' + name);
    } catch (e) {
        console.error('  ✗ ' + name);
        console.error('    ' + (e && e.stack || e));
        process.exitCode = 1;
    }
}

function mockResponse(obj, status) {
    return {
        ok: (status || 200) < 400,
        status: status || 200,
        json: async () => obj,
        text: async () => JSON.stringify(obj)
    };
}

function withFetch(fake, fn) {
    const real = global.fetch;
    global.fetch = fake;
    return Promise.resolve().then(fn).finally(() => { global.fetch = real; });
}

const VIEW_OK = {
    code: 0,
    data: {
        aid: 1,
        bvid: 'BV1xx411c7mD',
        cid: 11,
        duration: 100,
        title: '测试视频',
        pages: [{ cid: 11, page: 1, duration: 100 }, { cid: 22, page: 2, duration: 120 }]
    }
};

const NAV_OK = {
    code: 0,
    data: {
        wbi_img: {
            img_url: 'https://i0.hdslb.com/bfs/wbi/' + DOC_IMG_KEY + '.png',
            sub_url: 'https://i0.hdslb.com/bfs/wbi/' + DOC_SUB_KEY + '.png'
        }
    }
};

async function runAsyncCases() {
    console.log('\n[fetch] B站 网络链路（URL + view + nav + wbi + 字幕）');

    await ta('按 ?p=2 取对应分 P 的 cid，并原样带上 auth_key', () => withFetch(async (url) => {
        const u = String(url);
        if (u.indexOf('/x/web-interface/view') !== -1) {
            assert.ok(u.indexOf('bvid=BV1xx411c7mD') !== -1);
            return mockResponse(VIEW_OK);
        }
        if (u.indexOf('/x/web-interface/nav') !== -1) return mockResponse(NAV_OK);
        if (u.indexOf('/x/player/wbi/v2') !== -1) {
            assert.ok(u.indexOf('aid=1') !== -1 && u.indexOf('cid=22') !== -1);
            assert.ok(/w_rid=[0-9a-f]{32}/.test(u));
            return mockResponse({
                code: 0,
                data: { subtitle: { subtitles: [{ lan: 'zh-CN', ai_type: 0, subtitle_url: '//aisubtitle.hdslb.com/test.json?auth_key=abc' }] } }
            });
        }
        if (u.indexOf('aisubtitle.hdslb.com') !== -1) {
            assert.strictEqual(u, 'https://aisubtitle.hdslb.com/test.json?auth_key=abc');
            return mockResponse(biliFixture);
        }
        throw new Error('unexpected fetch: ' + u);
    }, async () => {
        const r = await T.fetchBilibiliByInfo({ source: 'bilibili', bvid: 'BV1xx411c7mD', p: 2 });
        assert.strictEqual(r.ok, true);
        assert.strictEqual(r.durationSec, 120);
        assert.strictEqual(r.info.p, 2);
        assert.strictEqual(r.segments.length, 9);
        assert.strictEqual(r.text.split('\n')[1], '[00:03] 我们对爱情并不陌生');
    }));

    await ta('player 返回 -101 → not-logged-in', () => withFetch(async (url) => {
        const u = String(url);
        if (u.indexOf('/x/web-interface/view') !== -1) return mockResponse(VIEW_OK);
        if (u.indexOf('/x/web-interface/nav') !== -1) return mockResponse(NAV_OK);
        return mockResponse({ code: -101, message: '账号未登录' });
    }, async () => {
        const r = await T.fetchBilibiliByInfo({ source: 'bilibili', bvid: 'BV1xx411c7mD', p: 1 });
        assert.strictEqual(r.ok, false);
        assert.strictEqual(r.reason, 'not-logged-in');
    }));

    await ta('字幕列表为空 → no-caption', () => withFetch(async (url) => {
        const u = String(url);
        if (u.indexOf('/x/web-interface/view') !== -1) return mockResponse(VIEW_OK);
        if (u.indexOf('/x/web-interface/nav') !== -1) return mockResponse(NAV_OK);
        return mockResponse({ code: 0, data: { subtitle: { subtitles: [] } } });
    }, async () => {
        const r = await T.fetchBilibiliByInfo({ source: 'bilibili', bvid: 'BV1xx411c7mD', p: 1 });
        assert.strictEqual(r.ok, false);
        assert.strictEqual(r.reason, 'no-caption');
    }));

    await ta('view 返回 -404 → no-caption，且不再请求 player', () => withFetch(async (url) => {
        const u = String(url);
        if (u.indexOf('/x/web-interface/view') !== -1) return mockResponse({ code: -404 });
        throw new Error('should not fetch: ' + u);
    }, async () => {
        const r = await T.fetchBilibiliByInfo({ source: 'bilibili', bvid: 'BV1xx411c7mD', p: 1 });
        assert.strictEqual(r.ok, false);
        assert.strictEqual(r.reason, 'no-caption');
        assert.strictEqual(r.detail, 'view-code:-404');
    }));

    await ta('网络异常 → network，并保留 detail 供排查', () => withFetch(async () => {
        throw new TypeError('Failed to fetch');
    }, async () => {
        const r = await T.fetchBilibiliByInfo({ source: 'bilibili', bvid: 'BV1xx411c7mD', p: 1 });
        assert.strictEqual(r.ok, false);
        assert.strictEqual(r.reason, 'network');
        assert.ok(r.detail.indexOf('Failed to fetch') !== -1);
    }));

    console.log('\n[hook] yt-caption-hook.js 旁路捕获（vm 隔离验证）');
    const vm = require('vm');
    const hookSrc = fs.readFileSync(path.join(__dirname, '../scripts/yt-caption-hook.js'), 'utf8');

    await ta('捕获 fetch / XHR 的 /api/timedtext 正文，放行非字幕请求并限制缓存上限 6 条', async () => {
        function FakeXHR() {
            this._listeners = {};
            this.status = 200;
            this.responseType = '';
            this.responseText = '';
        }
        FakeXHR.prototype.open = function (m, u) { this._opened = u; };
        FakeXHR.prototype.addEventListener = function (ev, fn) { this._listeners[ev] = fn; };
        FakeXHR.prototype.send = function () {
            if (this._opened && this._opened.indexOf('empty') !== -1) {
                this.responseText = '';
            } else {
                this.responseText = '<timedtext format="3"><body><p t="1000">xhr ok</p></body></timedtext>';
            }
            if (this._listeners.load) this._listeners.load.call(this);
        };

        let otherFetchCount = 0;
        const sandbox = {
            URL: URL,
            TextDecoder: TextDecoder,
            XMLHttpRequest: FakeXHR,
            location: { href: 'https://www.youtube.com/watch?v=mNS_Rm3bF18' },
            fetch: async (u) => {
                if (String(u).indexOf('/api/timedtext') === -1) {
                    otherFetchCount++;
                    return { ok: true, text: async () => 'non-caption' };
                }
                const payload = '{"events":[{"tStartMs":2000,"segs":[{"utf8":"fetch ok"}]}]}';
                return {
                    ok: true,
                    clone: () => ({ text: async () => payload }),
                    text: async () => payload
                };
            }
        };
        sandbox.window = sandbox;
        vm.runInNewContext(hookSrc, sandbox);

        // 非字幕请求直接放行，不进 store
        const otherRes = await sandbox.fetch('https://www.youtube.com/youtubei/v1/log_event');
        assert.strictEqual(await otherRes.text(), 'non-caption');
        assert.strictEqual(otherFetchCount, 1);
        assert.strictEqual(sandbox.__flomoYtCaptionStore.entries.length, 0);

        // fetch 字幕请求：原响应体不被消费，同时落库
        const capRes = await sandbox.fetch('https://www.youtube.com/api/timedtext?v=mNS_Rm3bF18&lang=en&pot=abc&fmt=json3');
        assert.ok((await capRes.text()).indexOf('fetch ok') !== -1);
        await new Promise((r) => setTimeout(r, 10));
        assert.strictEqual(sandbox.__flomoYtCaptionStore.entries.length, 1);
        assert.strictEqual(sandbox.__flomoYtCaptionStore.entries[0].videoId, 'mNS_Rm3bF18');
        assert.strictEqual(sandbox.__flomoYtCaptionStore.entries[0].hasPot, true);

        // XHR 空响应不落库，非空落库且最多保留 6 条
        const emptyXhr = new sandbox.XMLHttpRequest();
        emptyXhr.open('GET', 'https://www.youtube.com/api/timedtext?v=empty&lang=en');
        emptyXhr.send();
        assert.strictEqual(sandbox.__flomoYtCaptionStore.entries.length, 1);

        for (let i = 1; i <= 7; i++) {
            const x = new sandbox.XMLHttpRequest();
            x.open('GET', 'https://www.youtube.com/api/timedtext?v=vid' + i + '&lang=zh-CN');
            x.send();
        }
        assert.strictEqual(sandbox.__flomoYtCaptionStore.entries.length, 6);
        assert.strictEqual(sandbox.__flomoYtCaptionStore.entries[0].videoId, 'vid2');
        assert.strictEqual(sandbox.__flomoYtCaptionStore.entries[5].videoId, 'vid7');
    });
}

runAsyncCases().then(() => {
    console.log('\n通过 ' + pass + '/' + total);
    if (pass !== total) process.exitCode = 1;
});
