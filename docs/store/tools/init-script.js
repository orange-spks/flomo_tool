// 在页面上下文里安装：① 模拟 B站 API（只替换网络层）② chrome.* 扩展 API 桩
// 目的：让 scripts/content.js 与 scripts/transcript.js 的真实逻辑跑起来，
// 只把"网络"和"扩展运行时"换成本地桩，保证截图里的 UI 是真实代码渲染的。
const {
  STUB_VIEW,
  STUB_NAV,
  STUB_PLAYER,
  STUB_SUBTITLE,
} = require('./fixtures.js');

function makeInitScript(cfg) {
  return `
    (function () {
      const FIX = ${JSON.stringify({ STUB_VIEW, STUB_NAV, STUB_PLAYER, STUB_SUBTITLE })};
      const CFG = ${JSON.stringify(cfg)};

      // ---------- ① B站 API 桩：只拦截 api.bilibili.com / 字幕 CDN ----------
      const realFetch = window.fetch.bind(window);
      window.fetch = function (input, options) {
        const url = String(typeof input === 'string' ? input : (input && input.url) || '');
        const json = (obj) => Promise.resolve(new Response(JSON.stringify(obj), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        }));

        if (url.indexOf('https://api.bilibili.com/x/web-interface/view') === 0) return json(FIX.STUB_VIEW);
        if (url.indexOf('https://api.bilibili.com/x/web-interface/nav') === 0) return json(FIX.STUB_NAV);
        if (url.indexOf('https://api.bilibili.com/x/player/wbi/v2') === 0) return json(FIX.STUB_PLAYER);
        if (url.indexOf('https://aisubtitle.hdslb.com/') === 0) return json(FIX.STUB_SUBTITLE);
        return realFetch(input, options);
      };

      // ---------- ② chrome.* 扩展 API 桩 ----------
      const store = Object.assign({}, CFG.storage);
      const messageListeners = [];
      const changedListeners = [];

      window.chrome = {
        runtime: {
          lastError: undefined,
          id: 'flomo-screenshot-harness',
          getManifest: () => ({ version: '1.3.0' }),
          getURL: (p) => CFG.assetBase + '/' + p,
          onMessage: { addListener: (fn) => messageListeners.push(fn) },
          onChanged: { addListener: (fn) => changedListeners.push(fn) },
          sendMessage: (msg, cb) => {
            // AI 调用统一走 proxyFetch；这里直接返回一个 OpenAI 兼容的响应体
            if (msg && msg.action === 'proxyFetch') {
              const reply = CFG.aiReply;
              const body = JSON.stringify({
                id: 'chatcmpl-demo',
                object: 'chat.completion',
                model: 'deepseek-chat',
                choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }]
              });
              // 模拟真实网络延迟，让进度文案有机会走一遍
              setTimeout(() => cb && cb({ ok: true, status: 200, statusText: 'OK', body }), CFG.aiDelay || 0);
              return;
            }
            setTimeout(() => cb && cb({ ok: true }), 0);
          }
        },
        storage: {
          local: {
            get: (keys, cb) => {
              const out = {};
              const list = keys == null ? Object.keys(store)
                : (Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(keys)));
              list.forEach((k) => { if (store[k] !== undefined) out[k] = store[k]; });
              setTimeout(() => cb && cb(out), 0);
            },
            set: (obj, cb) => {
              const changes = {};
              Object.keys(obj).forEach((k) => {
                changes[k] = { oldValue: store[k], newValue: obj[k] };
                store[k] = obj[k];
              });
              changedListeners.forEach((fn) => fn(changes, 'local'));
              setTimeout(() => cb && cb(), 0);
            },
            remove: (keys, cb) => {
              const list = Array.isArray(keys) ? keys : [keys];
              const changes = {};
              list.forEach((k) => { changes[k] = { oldValue: store[k] }; delete store[k]; });
              changedListeners.forEach((fn) => fn(changes, 'local'));
              setTimeout(() => cb && cb(), 0);
            }
          },
          onChanged: { addListener: (fn) => changedListeners.push(fn) }
        },
        tabs: { create: () => {} }
      };

      // 暴露给 harness：触发 content.js 注册的 runtime.onMessage 监听器
      window.__fireMessage = (msg) => {
        messageListeners.forEach((fn) => fn(msg, {}, () => {}));
      };
      window.__flomoScreenshotReady = true;
    })();
  `;
}

module.exports = { makeInitScript };
