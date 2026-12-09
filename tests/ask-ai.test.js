// 「去问 AI」纯函数单测：node tests/ask-ai.test.js
const assert = require('assert');
const A = require('../scripts/ask-ai.js');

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

console.log('\n[buildAskAiPrompt] 提示词模板');

t('标准网页链接拼装（网址后换行截断，防止富文本自动超链接吞掉后续中文）', () => {
    assert.strictEqual(
        A.buildAskAiPrompt('https://example.com/post/1?a=1'),
        '阅读这篇文章 https://example.com/post/1?a=1\n回答我的几个问题：'
    );
});

t('自动 trim 前后空白', () => {
    assert.strictEqual(
        A.buildAskAiPrompt('  https://example.com  '),
        '阅读这篇文章 https://example.com\n回答我的几个问题：'
    );
});

t('空链接返回空串', () => {
    assert.strictEqual(A.buildAskAiPrompt(''), '');
    assert.strictEqual(A.buildAskAiPrompt(null), '');
});

console.log('\n[validateAskAiUrl] URL 安全校验');

t('允许 https 和 http', () => {
    assert.strictEqual(A.validateAskAiUrl('https://chat.deepseek.com/').ok, true);
    assert.strictEqual(A.validateAskAiUrl('http://localhost:3000/chat').ok, true);
});

t('拦截危险协议与非法格式', () => {
    assert.strictEqual(A.validateAskAiUrl('javascript:alert(1)').ok, false);
    assert.strictEqual(A.validateAskAiUrl('chrome://extensions').ok, false);
    assert.strictEqual(A.validateAskAiUrl('file:///etc/passwd').ok, false);
    assert.strictEqual(A.validateAskAiUrl('not a url').ok, false);
    assert.strictEqual(A.validateAskAiUrl('').ok, false);
});

console.log('\n[deriveAskAiUrlFromBaseUrl] 按 AI 总结提供商推导官网');

t('DeepSeek API 推导出 chat.deepseek.com', () => {
    assert.strictEqual(A.deriveAskAiUrlFromBaseUrl('https://api.deepseek.com'), 'https://chat.deepseek.com/');
    assert.strictEqual(A.deriveAskAiUrlFromBaseUrl('https://api.deepseek.com/v1'), 'https://chat.deepseek.com/');
});

t('OpenAI API 推导出 chatgpt.com', () => {
    assert.strictEqual(A.deriveAskAiUrlFromBaseUrl('https://api.openai.com/v1'), 'https://chatgpt.com/');
});

t('Gemini API 推导出 gemini.google.com', () => {
    assert.strictEqual(
        A.deriveAskAiUrlFromBaseUrl('https://generativelanguage.googleapis.com/v1beta/openai'),
        'https://gemini.google.com/'
    );
});

t('阿里云百炼 DashScope 推导出通义千问', () => {
    assert.strictEqual(
        A.deriveAskAiUrlFromBaseUrl('https://dashscope.aliyuncs.com/compatible-mode/v1'),
        'https://tongyi.aliyun.com/'
    );
});

t('Moonshot / Anthropic 推导对应官网', () => {
    assert.strictEqual(A.deriveAskAiUrlFromBaseUrl('https://api.moonshot.cn/v1'), 'https://www.kimi.com/');
    assert.strictEqual(A.deriveAskAiUrlFromBaseUrl('https://api.anthropic.com/v1'), 'https://claude.ai/');
});

t('硅基流动、OpenRouter 与未知中转站返回空串（不瞎猜）', () => {
    assert.strictEqual(A.deriveAskAiUrlFromBaseUrl('https://api.siliconflow.cn/v1'), '');
    assert.strictEqual(A.deriveAskAiUrlFromBaseUrl('https://openrouter.ai/api/v1'), '');
    assert.strictEqual(A.deriveAskAiUrlFromBaseUrl('https://my-proxy.internal/v1'), '');
    assert.strictEqual(A.deriveAskAiUrlFromBaseUrl(''), '');
});

console.log('\n[matchAskAiPreset & isSameAiOrigin] 预设匹配与标签页复用');

t('5 家内置预设精确命中', () => {
    assert.strictEqual(A.matchAskAiPreset('https://chat.deepseek.com/a/chat/s/123').id, 'deepseek');
    assert.strictEqual(A.matchAskAiPreset('https://chatgpt.com/c/abc').id, 'chatgpt');
    assert.strictEqual(A.matchAskAiPreset('https://chat.openai.com/').id, 'chatgpt');
    assert.strictEqual(A.matchAskAiPreset('https://gemini.google.com/app').id, 'gemini');
    assert.strictEqual(A.matchAskAiPreset('https://tongyi.aliyun.com/qianwen/').id, 'qwen');
    assert.strictEqual(A.matchAskAiPreset('https://chat.qwen.ai/').id, 'qwen');
    assert.strictEqual(A.matchAskAiPreset('https://www.qianwen.com/').id, 'qwen');
    assert.strictEqual(A.matchAskAiPreset('https://www.tongyi.com/').id, 'qwen');
    assert.strictEqual(A.matchAskAiPreset('https://www.kimi.com/chat/123').id, 'kimi');
    assert.strictEqual(A.matchAskAiPreset('https://kimi.com/').id, 'kimi');
    assert.strictEqual(A.matchAskAiPreset('https://kimi.moonshot.cn/').id, 'kimi');
});

t('自定义站点返回 null（走剪贴板降级）', () => {
    assert.strictEqual(A.matchAskAiPreset('https://www.doubao.com/chat/'), null);
    assert.strictEqual(A.matchAskAiPreset('https://claude.ai/new'), null);
});

t('isSameAiOrigin 同预设跨别名域名识别为同站', () => {
    assert.strictEqual(A.isSameAiOrigin('https://chat.openai.com/c/123', 'https://chatgpt.com/'), true);
    assert.strictEqual(A.isSameAiOrigin('https://chat.qwen.ai/c/1', 'https://tongyi.aliyun.com/'), true);
    assert.strictEqual(A.isSameAiOrigin('https://kimi.moonshot.cn/chat/1', 'https://www.kimi.com/'), true);
    assert.strictEqual(A.isSameAiOrigin('https://chat.deepseek.com/a/chat/s/1', 'https://chat.deepseek.com/'), true);
});

t('isSameAiOrigin 自定义站点按同 host 匹配', () => {
    assert.strictEqual(A.isSameAiOrigin('https://www.doubao.com/chat/999', 'https://www.doubao.com/'), true);
    assert.strictEqual(A.isSameAiOrigin('https://www.kimi.com/chat/1', 'https://www.doubao.com/'), false);
});

t('isSameAiOrigin 非法或 chrome:// 标签页返回 false', () => {
    assert.strictEqual(A.isSameAiOrigin('chrome://newtab/', 'https://chat.deepseek.com/'), false);
    assert.strictEqual(A.isSameAiOrigin('', 'https://chat.deepseek.com/'), false);
});

console.log(`\n总计：${pass}/${total} 通过`);
if (pass !== total) process.exit(1);
