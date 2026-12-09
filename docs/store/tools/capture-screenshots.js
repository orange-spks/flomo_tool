// 用真实 content.js + 真实 SHADOW_STYLE 渲染截图。
// 只替换两处：① chrome.* 扩展运行时 ② B站网络接口（本地桩数据）。
// 其余（侧边栏 DOM、样式、字幕解析、时间戳链接、AI 总结渲染）全部走线上代码。
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');
// playwright-core 不在项目依赖里（一次性工具，不污染 package.json）。
// 可用 PLAYWRIGHT_CORE 环境变量指定，否则按常见位置（npx 缓存 / 全局）自动探测。
function loadPlaywrightCore() {
  const candidates = [
    process.env.PLAYWRIGHT_CORE,
    'playwright-core',
    path.join(process.env.HOME || '', '.npm/_npx/9833c18b2d85bc59/node_modules/playwright-core/index.js'),
  ].filter(Boolean);
  for (const c of candidates) {
    try { return require(c); } catch (e) { /* 试下一个 */ }
  }
  throw new Error(
    '找不到 playwright-core。先执行 `npx -y playwright-core --version` 生成缓存，' +
    '或用 PLAYWRIGHT_CORE=/绝对路径/index.js 指定。'
  );
}
const pw = loadPlaywrightCore();
const { makeInitScript } = require('./init-script.js');
const { AI_ARTICLE_REPLY, AI_VIDEO_REPLY } = require('./fixtures.js');

// 项目根：本文件位于 <根>/docs/store/tools/，向上三级
const ROOT = path.resolve(__dirname, '../../..');
const OUT = path.join(ROOT, 'docs/store/assets/screenshots');
const RAW_DIR = path.join(__dirname, '.raw-2x');   // 中间产物，可随时删
const PAGES = path.join(__dirname, 'pages');

const CONTENT_JS = fs.readFileSync(path.join(ROOT, 'scripts/content.js'), 'utf8');
const NOTE_FORMAT_JS = fs.readFileSync(path.join(ROOT, 'scripts/note-format.js'), 'utf8');
const TRANSCRIPT_JS = fs.readFileSync(path.join(ROOT, 'scripts/transcript.js'), 'utf8');
const ASK_AI_JS = fs.readFileSync(path.join(ROOT, 'scripts/ask-ai.js'), 'utf8');

// 打赏二维码用扩展里真实的 images/donate-*.jpg，避免设置页出现空框
const IMAGES = {
  'donate-wechat.jpg': path.join(ROOT, 'images/donate-wechat.jpg'),
  'donate-alipay.jpg': path.join(ROOT, 'images/donate-alipay.jpg'),
};

const VIDEO_URL = 'https://www.bilibili.com/video/BV1xx411c7mD/';
const ARTICLE_URL = 'https://www.example.com/blog/web-clipper-notes';

const STORAGE = {
  FLOMO_WEBHOOK_URL: 'https://flomoapp.com/iwh/DEMO/0000000000000000000000000000demo',
  AI_API_BASE_URL: 'https://api.deepseek.com',
  AI_MODEL: 'deepseek-chat',
  AI_API_KEY: 'sk-demo-not-a-real-key',
  TAG_DEFAULT: '00-input',
  TAG_CANDIDATE: '书摘文摘/网页摘录',
  ASK_AI_ENABLED: true,
  ASK_AI_URL: 'https://chat.deepseek.com/',
};

async function newPage(browser, url, pageFile, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    colorScheme: 'light',
  });
  const page = await ctx.newPage();

  const html = fs.readFileSync(path.join(PAGES, pageFile), 'utf8');
  await page.route('**/*', async (route) => {
    const reqUrl = route.request().url();
    // ① 主文档
    if (reqUrl === url || reqUrl === url + '?' || reqUrl.replace(/\/$/, '') === url.replace(/\/$/, '')) {
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    }
    // ② 扩展资源（打赏二维码）：读扩展里真实的图片文件
    const assetKey = Object.keys(IMAGES).find((k) => reqUrl.includes(k));
    if (assetKey) {
      return route.fulfill({
        status: 200, contentType: 'image/jpeg', body: fs.readFileSync(IMAGES[assetKey]),
      });
    }
    // ③ 其它一律放空，保证页面只由本地 HTML 决定
    return route.fulfill({ status: 404, body: '' });
  });

  const cfg = {
    storage: STORAGE,
    assetBase: url.replace(/\/[^/]*$/, ''),
    aiReply: o.aiReply || AI_ARTICLE_REPLY,
    aiDelay: o.aiDelay || 120,
  };
  await page.addInitScript(makeInitScript(cfg));
  await page.goto(url, { waitUntil: 'load' });

  // 按 background.js 的真实注入顺序注入（content.js 依赖前三者）
  await page.addScriptTag({ content: NOTE_FORMAT_JS });
  await page.addScriptTag({ content: TRANSCRIPT_JS });
  await page.addScriptTag({ content: ASK_AI_JS });
  await page.addScriptTag({ content: CONTENT_JS });

  await page.waitForFunction('window.__flomoContentScriptLoaded === true');
  // 打开侧边栏：走 content.js 自己的 runtime.onMessage 通道
  await page.evaluate(() => window.__fireMessage({ action: 'toggleSidebar' }));
  await page.waitForFunction(() => {
    const s = document.querySelector('#flomo-sidebar-host');
    return s && s.shadowRoot && s.shadowRoot.querySelector('.flomo-sidebar') &&
      s.shadowRoot.querySelector('.flomo-sidebar').style.display === 'flex';
  });
  await page.waitForTimeout(400);
  return { ctx, page };
}

// 往 Shadow DOM 的富文本编辑器里写内容（走真实 DOM，高度自适应由 content.js 处理）
async function fillEditor(page, editorId, html) {
  await page.evaluate(({ editorId, html }) => {
    const shadow = document.querySelector('#flomo-sidebar-host').shadowRoot;
    const el = shadow.getElementById(editorId);
    el.focus();
    el.innerHTML = html;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    // 触发 content.js 的 autoResizeEditor
    el.style.height = 'auto';
  }, { editorId, html });
  await page.waitForTimeout(120);
}

async function addTag(page, tag) {
  const input = await page.evaluateHandle(() => {
    return document.querySelector('#flomo-sidebar-host').shadowRoot.getElementById('tagInput');
  });
  await input.asElement().click();
  // 候选标签会预填进输入框（如「书摘文摘/网页摘录」），先全选清掉再输入目标标签，
  // 否则会变成「书摘文摘/网页摘录书摘文摘」这种拼在一起的怪 chip。
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.type(tag, { delay: 20 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
}

// 等「AI总结完成」toast 自然消失：toast 会压住顶栏图标，不适合出现在商店截图里
async function waitToastGone(page) {
  await page.waitForFunction(() => {
    const toasts = Array.from(document.body.children).filter(
      (el) => el.tagName === 'DIV' && !el.id && el.style.position === 'fixed' && el.textContent.trim()
    );
    return toasts.length === 0;
  }, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(250);
}

async function shoot(page, name) {
  // 自检：摘要框内容不得溢出（商店图里出现滚动条或被裁掉半行字很扎眼）
  const overflow = await page.evaluate(() => {
    const shadow = document.querySelector('#flomo-sidebar-host').shadowRoot;
    const s = shadow.getElementById('summary');
    const t = shadow.getElementById('thoughts');
    return {
      summary: s ? { sh: s.scrollHeight, ch: s.clientHeight } : null,
      thoughts: t ? { sh: t.scrollHeight, ch: t.clientHeight } : null,
    };
  });
  const bad = Object.entries(overflow).filter(([, v]) => v && v.sh > v.ch + 1);
  if (bad.length) {
    console.warn('⚠️ 内容溢出:', name, JSON.stringify(Object.fromEntries(bad)));
  }
  const tmp = path.join(RAW_DIR, name + '@2x.png');
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  await page.screenshot({ path: tmp, animations: 'disabled' });
  return tmp;
}

// 2 倍图 → 1280×800。Chrome 商店要求 1280×800 或 640×400，且不接受带 alpha 的 PNG。
// sips 是 macOS 自带工具；在别的系统上跑就手工压一下，别跳过这步（尺寸不符会上传失败）。
function toStoreSize(src, dst) {
  const r = spawnSync('sips', ['-z', '800', '1280', src, '--out', dst, '--setProperty', 'format', 'png']);
  if (r.status !== 0) {
    console.warn('⚠️ sips 压缩失败（非 macOS？），2 倍图留在:', src);
    fs.copyFileSync(src, dst);
  }
  return dst;
}

async function clickShadow(page, selector) {
  const h = await page.evaluateHandle((sel) => {
    return document.querySelector('#flomo-sidebar-host').shadowRoot.querySelector(sel);
  }, selector);
  const el = h.asElement();
  if (!el) throw new Error('shadow element not found: ' + selector);
  await el.click();
  await page.waitForTimeout(200);
}

function isVideoSummaryRendered(page) {
  return page.waitForFunction(() => {
    const shadow = document.querySelector('#flomo-sidebar-host').shadowRoot;
    const summary = shadow.getElementById('summary');
    const note = shadow.getElementById('summarySourceNote');
    return summary && summary.innerText.trim().length > 40 && note && !note.hidden;
  }, { timeout: 15000 });
}

(async () => {
  fs.mkdirSync(path.join(OUT), { recursive: true });
  const browser = await pw.chromium.launch({ channel: 'chrome', headless: true });
  const results = [];

  // ===== 截图 1：视频页全功能（AI总结 + 视频胶囊 + 去问AI + 标签） =====
  {
    const { ctx, page } = await newPage(browser, VIDEO_URL, 'video.html', { aiReply: AI_VIDEO_REPLY });
    await clickShadow(page, '#aiSummaryBtn');
    await isVideoSummaryRendered(page);
    await fillEditor(page, 'thoughts',
      '<div>原以为自己很会听，其实一直在等对方说完好轮到我讲。复述关键词这个方法今晚就试。</div>');
    await addTag(page, '书摘文摘');
    await waitToastGone(page);
    await page.waitForTimeout(300);
    results.push(['01-sidebar-1280x800.png', await shoot(page, '01')]);
    await ctx.close();
  }

  // ===== 截图 2：文章页 AI 总结（关键词 + 总结） =====
  {
    const { ctx, page } = await newPage(browser, ARTICLE_URL, 'article.html', { aiReply: AI_ARTICLE_REPLY });
    await clickShadow(page, '#aiSummaryBtn');
    await page.waitForFunction(() => {
      const shadow = document.querySelector('#flomo-sidebar-host').shadowRoot;
      const summary = shadow.getElementById('summary');
      return summary && summary.innerText.trim().length > 40;
    }, { timeout: 15000 });
    await fillEditor(page, 'thoughts',
      '<div>我的收藏夹里有 3872 条，真正翻回去的不超过 30 条。问题不在工具，在于摘录时没写想法。</div>');
    await addTag(page, '书摘文摘');
    await waitToastGone(page);
    await page.waitForTimeout(300);
    results.push(['02-article-ai-1280x800.png', await shoot(page, '02')]);
    await ctx.close();
  }

  // ===== 截图 3：AI 设置（含去问 AI） =====
  {
    const { ctx, page } = await newPage(browser, ARTICLE_URL, 'article.html', { aiReply: AI_ARTICLE_REPLY });
    await clickShadow(page, '#settingsOpenBtn');
    await clickShadow(page, '#settingsTabAi');
    await page.waitForTimeout(500);
    results.push(['03-settings-ai-1280x800.png', await shoot(page, '03')]);
    await ctx.close();
  }

  // ===== 截图 4：基础设置（API / 标签 / 反馈） =====
  // 不滚动：保持"刚打开设置"的第一屏原貌（flomo API 卡片头 + 已连接徽标完整可见）。
  // 打赏区落在折线以下被底栏自然裁切，与真实可滚动的设置页一致。
  {
    const { ctx, page } = await newPage(browser, ARTICLE_URL, 'article.html', { aiReply: AI_ARTICLE_REPLY });
    await clickShadow(page, '#settingsOpenBtn');
    await page.waitForTimeout(500);
    results.push(['04-settings-basic-1280x800.png', await shoot(page, '04')]);
    await ctx.close();
  }

  await browser.close();

  const final = results.map(([name, raw]) => ({
    file: path.join(OUT, name),
    from: raw,
  }));
  final.forEach((f) => toStoreSize(f.from, f.file));
  console.log(JSON.stringify(final.map((f) => f.file), null, 2));
})().catch((e) => { console.error(e); process.exit(1); });
