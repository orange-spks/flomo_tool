#!/usr/bin/env node
// 真实网页 URL 对照评测脚本（用于验证真实公众号 / 36Kr / 资讯站等网页的新旧提取与总结效果）
// 用法：
//   node tests/eval/run-real-url-eval.js [--fetch-only]
// 输出：
//   docs/eval/real-articles-eval-results.json
//   docs/eval/real-articles-eval-report.html
'use strict';

const fs = require('fs');
const path = require('path');
const { parseHtmlDocument, extractLegacyContent } = require('./mini-dom.js');
const E = require('../../scripts/article-extract.js');
const P = require('../../scripts/article-prompt.js');

const ROOT = path.resolve(__dirname, '../..');
const OUT_DIR = path.join(ROOT, 'docs/eval');

const REAL_URLS = [
    {
        id: 'wx-1',
        source: '微信公众号 #1',
        url: 'https://mp.weixin.qq.com/s/2wSIfM3WB-ainwJEWT57XA'
    },
    {
        id: 'wx-2',
        source: '微信公众号 #2',
        url: 'https://mp.weixin.qq.com/s/zoS7GlReWPhfCjENGxXCdg'
    },
    {
        id: 'aitnt',
        source: 'AITNT 资讯',
        url: 'https://www.aitntnews.com/newDetail.html?newId=31903'
    },
    {
        id: '36kr',
        source: '36Kr',
        url: 'https://www.36kr.com/p/4099223600727049'
    }
];

function loadDotEnv(envPath) {
    const out = {};
    if (!fs.existsSync(envPath)) return out;
    const raw = fs.readFileSync(envPath, 'utf8');
    raw.split(/\r?\n/).forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return;
        const eq = trimmed.indexOf('=');
        if (eq === -1) return;
        const k = trimmed.slice(0, eq).trim();
        let v = trimmed.slice(eq + 1).trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
            v = v.slice(1, -1);
        }
        out[k] = v;
    });
    return out;
}

function readLegacySystemPrompt() {
    const contentJs = fs.readFileSync(path.join(ROOT, 'scripts/content.js'), 'utf8');
    const m = contentJs.match(/const SYSTEM_PROMPT = `([\s\S]*?)`;/);
    if (!m) throw new Error('未能从 scripts/content.js 读取旧版 SYSTEM_PROMPT');
    return m[1];
}

const FLUFF_PATTERNS = [
    /本文(?:主要)?(?:介绍|探讨|分析|阐述|讨论|概述|总结|分享|讲述|复盘|记录)了?/g,
    /(?:文章|该文|作者)(?:主要)?(?:通过.{1,15})?(?:介绍|探讨|分析|阐述|讨论|指出|总结|分享|复盘|记录)了?/g,
    /作者从.{1,8}方面(?:分析|探讨|阐述|介绍)/g,
    /文章(?:最后|结尾)(?:总结|指出|强调)了?/g,
    /通过(?:以上|上述)分析/g
];

function countFluff(text) {
    const hits = [];
    FLUFF_PATTERNS.forEach((re) => {
        const m = String(text || '').match(re);
        if (m) hits.push.apply(hits, m);
    });
    return hits;
}

function extractTitleFromHtml(html) {
    // 优先公众号 og:title / msg_title，再看 <title>
    const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
        || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
    if (og && og[1] && og[1].trim()) return og[1].trim();
    const h1 = html.match(/<h1[^>]*class=["'][^"']*rich_media_title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i);
    if (h1 && h1[1]) return h1[1].replace(/<[^>]+>/g, '').trim();
    const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (t && t[1]) return t[1].replace(/<[^>]+>/g, '').trim();
    return '';
}

async function fetchPageHtml(url) {
    const res = await fetch(url, {
        headers: {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
        },
        redirect: 'follow'
    });
    const html = await res.text();
    // 简单检测是否触发验证/人机校验拦截（绝不尝试绕过）
    const blocked = /环境异常|完成验证|安全验证|请输入验证码|captcha|verify you are human|滑动验证/i.test(html.slice(0, 8000))
        && html.length < 40000;
    return {
        status: res.status,
        ok: res.ok,
        html: html,
        blocked: blocked
    };
}

async function callModel(baseUrl, model, apiKey, systemPrompt, userInput) {
    const start = Date.now();
    const endpoint = baseUrl.replace(/\/$/, '') + '/chat/completions';
    const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + apiKey
        },
        body: JSON.stringify({
            model: model,
            temperature: 0.2,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userInput }
            ],
            stream: false
        })
    });
    const latencyMs = Date.now() - start;
    const rawBody = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${rawBody.slice(0, 200)}`);
    const json = JSON.parse(rawBody);
    const content = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
    if (typeof content !== 'string') throw new Error('模型返回格式异常');
    return { content: content.trim(), latencyMs, usage: json.usage || {} };
}

function escapeHtml(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderFlomoMarkdownPreview(md) {
    const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
    const html = [];
    let inList = false;
    const inlineBold = (line) => escapeHtml(line).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) {
            if (inList) { html.push('</ul>'); inList = false; }
            continue;
        }
        if (/^[-•*]\s+/.test(line)) {
            if (!inList) { html.push('<ul>'); inList = true; }
            html.push('<li>' + inlineBold(line.replace(/^[-•*]\s+/, '')) + '</li>');
        } else {
            if (inList) { html.push('</ul>'); inList = false; }
            html.push('<p>' + inlineBold(line) + '</p>');
        }
    }
    if (inList) html.push('</ul>');
    return html.join('\n');
}

function buildHtmlReport(data) {
    const safeJson = JSON.stringify(data).replace(/</g, '\\u003c');
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>flomo 随记 · 真实文章对比评测报告（v2.2 紧凑卡片版）</title>
<style>
  :root {
    --bg: #f6f8f7; --card: #fff; --text: #18201c; --muted: #607067; --border: #e3eae6;
    --green: #30cf79; --green-deep: #158045; --green-soft: rgba(48,207,121,0.12);
    --amber-soft: rgba(245,158,11,0.13); --amber-deep: #b45309;
    --red-soft: rgba(239,68,68,0.11); --red-deep: #b91c1c;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif; line-height: 1.6; }
  .wrap { max-width: 1380px; margin: 0 auto; padding: 28px 24px 64px; }
  header.top { display: flex; flex-wrap: wrap; gap: 16px; justify-content: space-between; align-items: flex-start; margin-bottom: 22px; }
  h1 { margin: 0 0 6px; font-size: 24px; }
  .subtitle { color: var(--muted); font-size: 14px; margin: 0; }
  .controls { display: flex; gap: 10px; flex-wrap: wrap; }
  .btn { border: 1px solid var(--border); background: var(--card); color: var(--text); padding: 8px 14px; border-radius: 10px; cursor: pointer; font-size: 13px; font-weight: 600; }
  .btn.primary { background: var(--green); color: #fff; border-color: var(--green); }
  .btn.active { background: #18201c; color: #fff; border-color: #18201c; }

  .summary-grid { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 16px; margin-bottom: 26px; }
  .kpi-card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 16px 18px; }
  .kpi-card.highlight { border-color: var(--green); box-shadow: 0 4px 18px rgba(48,207,121,0.12); }
  .kpi-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
  .kpi-title { font-weight: 700; font-size: 15px; }
  .badge { font-size: 12px; font-weight: 600; padding: 2px 9px; border-radius: 999px; background: #eef2f0; color: var(--muted); }
  .badge.green { background: var(--green-soft); color: var(--green-deep); }
  .kpi-metrics { display: grid; grid-template-columns: repeat(2,1fr); gap: 8px 12px; }
  .metric-label { font-size: 12px; color: var(--muted); }
  .metric-val { font-size: 20px; font-weight: 700; }

  .blind-banner { display: none; background: #18201c; color: #f4f7f5; border-radius: 12px; padding: 14px 18px; margin-bottom: 20px; }
  .blind-banner.show { display: block; }

  .sample-card { background: var(--card); border: 1px solid var(--border); border-radius: 16px; margin-bottom: 24px; overflow: hidden; }
  .sample-head { padding: 16px 20px; border-bottom: 1px solid var(--border); background: #fbfcfb; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 10px; align-items: center; }
  .sample-title { font-size: 16px; font-weight: 700; margin: 0 0 4px; }
  .sample-meta { font-size: 12.5px; color: var(--muted); }
  .sample-meta a { color: var(--green-deep); text-decoration: none; }

  .cols { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); }
  .col { padding: 16px 18px 18px; border-right: 1px solid var(--border); display: flex; flex-direction: column; gap: 10px; }
  .col:last-child { border-right: none; }
  .col.winner-pick { background: rgba(48,207,121,0.05); }
  .col-name { font-size: 13.5px; font-weight: 700; }
  .mini-stats { display: flex; flex-wrap: wrap; gap: 6px; font-size: 12px; }
  .stat-pill { background: #f2f5f3; color: #394840; padding: 2px 8px; border-radius: 6px; }
  .stat-pill.good { background: var(--green-soft); color: var(--green-deep); }
  .stat-pill.warn { background: var(--amber-soft); color: var(--amber-deep); }
  .stat-pill.bad { background: var(--red-soft); color: var(--red-deep); }

  .flomo-preview { background: #fcfdfc; border: 1px solid #e7eeea; border-radius: 10px; padding: 13px 14px; font-size: 13.5px; line-height: 1.65; flex: 1; }
  .flomo-preview p { margin: 0 0 8px; }
  .flomo-preview p:last-child { margin-bottom: 0; }
  .flomo-preview ul { margin: 4px 0 10px; padding-left: 18px; }
  .flomo-preview li { margin-bottom: 5px; }

  .vote-btn { width: 100%; padding: 7px 10px; border-radius: 8px; border: 1px solid var(--border); background: #fff; cursor: pointer; font-size: 12.5px; font-weight: 600; }
  .vote-btn.picked { background: var(--green); color: #fff; border-color: var(--green); }

  .skipped-box { padding: 16px 20px; color: var(--amber-deep); background: var(--amber-soft); font-size: 13.5px; }
  details.input-diff { border-top: 1px solid var(--border); padding: 10px 20px; background: #fafbfa; font-size: 12.5px; }
  details.input-diff summary { cursor: pointer; color: var(--muted); font-weight: 600; }
  .diff-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 10px; }
  .diff-box { background: #fff; border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; max-height: 220px; overflow: auto; white-space: pre-wrap; font-size: 12px; }
  @media (max-width: 1024px) { .summary-grid, .cols, .diff-grid { grid-template-columns: 1fr; } .col { border-right: none; border-bottom: 1px solid var(--border); } }
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <div>
      <h1>flomo 随记 · 真实网页对比评测报告（Prompt v2.2 紧凑卡片版）</h1>
      <p class="subtitle" id="metaLine"></p>
    </div>
    <div class="controls">
      <button type="button" class="btn" id="blindToggleBtn">🙈 开启盲测模式（隐藏方案名并打乱顺序）</button>
      <button type="button" class="btn primary" id="revealBtn" style="display:none">🎉 揭晓盲测结果</button>
    </div>
  </header>
  <div class="blind-banner" id="blindBanner"></div>
  <section class="summary-grid" id="kpiGrid"></section>
  <section id="samplesWrap"></section>
</div>
<script>
const DATA = ${safeJson};
const GROUPS = [
  { key: 'legacy', label: 'A · 旧版基线', desc: '旧提取（4000字扁平）+ 旧 7 分类 Prompt', cls: '' },
  { key: 'ablation', label: 'B · 仅换新 Prompt v2.2', desc: '旧提取 + 新 v2.2 紧凑卡片 Prompt', cls: '' },
  { key: 'new', label: 'C · 完整新版（推荐）', desc: '新提取（保结构/2.8万字）+ 新 v2.2 紧凑卡片 Prompt', cls: 'highlight' }
];
let blindMode = false, revealed = false;
const votes = {}, blindOrder = {};
DATA.samples.forEach((s, idx) => {
  const keys = ['legacy', 'ablation', 'new'];
  for (let i = keys.length - 1; i > 0; i--) {
    const j = (idx * 5 + i * 11 + 3) % (i + 1);
    const t = keys[i]; keys[i] = keys[j]; keys[j] = t;
  }
  blindOrder[s.id] = keys;
});
const esc = (s) => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

function renderKpis() {
  const grid = document.getElementById('kpiGrid');
  if (blindMode && !revealed) { grid.style.display = 'none'; return; }
  grid.style.display = 'grid';
  const validCount = DATA.samples.filter((s) => !s.skipped).length;
  grid.innerHTML = GROUPS.map((g) => {
    const s = DATA.summary[g.key];
    const vc = Object.values(votes).filter((v) => v === g.key).length;
    const tag = Object.keys(votes).length ? '<span class="badge green">盲测 ' + vc + '/' + validCount + '</span>' : '<span class="badge ' + (g.key === 'new' ? 'green' : '') + '">' + (g.key === 'new' ? '推荐' : '对照') + '</span>';
    return '<div class="kpi-card ' + g.cls + '"><div class="kpi-head"><span class="kpi-title">' + g.label + '</span>' + tag + '</div>'
      + '<div style="font-size:12px;color:var(--muted);margin-bottom:10px">' + g.desc + '</div>'
      + '<div class="kpi-metrics">'
      + '<div><div class="metric-label">平均字数</div><div class="metric-val">' + s.avgChars + ' 字</div></div>'
      + '<div><div class="metric-label">平均原文覆盖</div><div class="metric-val">' + s.avgCoveragePct + '%</div></div>'
      + '<div><div class="metric-label">目录式套话</div><div class="metric-val">' + s.totalFluff + ' 次</div></div>'
      + '<div><div class="metric-label">平均耗时</div><div class="metric-val">' + (s.avgLatencyMs / 1000).toFixed(1) + 's</div></div>'
      + '</div></div>';
  }).join('');
}

function renderSamples() {
  const wrap = document.getElementById('samplesWrap');
  wrap.innerHTML = DATA.samples.map((sample, idx) => {
    if (sample.skipped) {
      return '<article class="sample-card"><div class="sample-head"><div><h2 class="sample-title">' + (idx + 1) + '. ' + esc(sample.source) + '</h2><div class="sample-meta"><a href="' + esc(sample.url) + '" target="_blank">' + esc(sample.url) + '</a></div></div></div>'
        + '<div class="skipped-box">⚠ 本篇未参与自动跑分：' + esc(sample.skipReason) + '</div></article>';
    }
    const keys = (blindMode && !revealed) ? blindOrder[sample.id] : ['legacy', 'ablation', 'new'];
    const colsHtml = keys.map((key, colIdx) => {
      const g = GROUPS.find((x) => x.key === key);
      const r = sample.runs[key];
      const isPicked = votes[sample.id] === key;
      const name = (blindMode && !revealed) ? ('候选版本 ' + (colIdx + 1)) : g.label;
      const lenCls = r.outputChars <= 420 ? 'good' : 'warn';
      const fluffCls = r.fluffCount === 0 ? 'good' : 'bad';
      const stats = (blindMode && !revealed)
        ? '<div class="mini-stats"><span class="stat-pill">' + r.outputChars + ' 字</span></div>'
        : '<div class="mini-stats"><span class="stat-pill ' + lenCls + '">' + r.outputChars + ' 字</span>'
          + '<span class="stat-pill">输入覆盖 ' + r.inputCoveragePct + '%（' + r.inputChars + '字）</span>'
          + '<span class="stat-pill ' + fluffCls + '">套话 ' + r.fluffCount + '</span>'
          + '<span class="stat-pill">' + (r.latencyMs / 1000).toFixed(1) + 's</span></div>';
      return '<div class="col ' + (isPicked ? 'winner-pick' : '') + '"><div class="col-name">' + esc(name) + '</div>'
        + stats + '<div class="flomo-preview">' + r.renderedHtml + '</div>'
        + '<button type="button" class="vote-btn ' + (isPicked ? 'picked' : '') + '" data-sample="' + esc(sample.id) + '" data-group="' + esc(key) + '">'
        + (isPicked ? '✓ 已选为本篇最佳' : '选这个总结更好') + '</button></div>';
    }).join('');

    const diff = (blindMode && !revealed) ? '' : (
      '<details class="input-diff"><summary>查看新旧提取差异（旧 ' + sample.legacyInputChars + ' 字 vs 新 ' + sample.newInputChars + ' 字 · 原文总计 ' + sample.rawFullChars + ' 字 · 策略：' + esc(sample.newStrategy) + '）</summary>'
      + '<div class="diff-grid"><div><div style="font-weight:600;margin-bottom:4px">旧提取（' + sample.legacyInputChars + ' 字）</div><div class="diff-box">' + esc(sample.legacyInputPreview) + '</div></div>'
      + '<div><div style="font-weight:600;margin-bottom:4px">新提取（' + sample.newInputChars + ' 字）</div><div class="diff-box">' + esc(sample.newInputPreview) + '</div></div></div></details>'
    );

    return '<article class="sample-card"><div class="sample-head"><div><h2 class="sample-title">' + (idx + 1) + '. ' + esc(sample.title) + '</h2>'
      + '<div class="sample-meta">' + esc(sample.source) + ' · <a href="' + esc(sample.url) + '" target="_blank">' + esc(sample.url) + '</a></div></div>'
      + '<span class="badge">提取全文 ' + sample.rawFullChars + ' 字</span></div><div class="cols">' + colsHtml + '</div>' + diff + '</article>';
  }).join('');

  wrap.querySelectorAll('.vote-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      votes[btn.dataset.sample] = btn.dataset.group;
      updateBanner(); renderKpis(); renderSamples();
    });
  });
}

function updateBanner() {
  const b = document.getElementById('blindBanner');
  const rev = document.getElementById('revealBtn');
  const validCount = DATA.samples.filter((s) => !s.skipped).length;
  const voted = Object.keys(votes).length;
  b.classList.toggle('show', blindMode);
  rev.style.display = (blindMode && !revealed) ? 'inline-block' : 'none';
  if (!revealed) {
    b.textContent = '盲测进行中：已评选 ' + voted + ' / ' + validCount + ' 篇。选完点击右上角「揭晓盲测结果」。';
  } else {
    const c = { legacy: 0, ablation: 0, new: 0 };
    Object.values(votes).forEach((k) => { if (c[k] != null) c[k]++; });
    b.textContent = '盲测揭晓：完整新版 v2.2 获选 ' + c.new + ' 票 · 仅换新 Prompt ' + c.ablation + ' 票 · 旧版基线 ' + c.legacy + ' 票';
  }
}

document.getElementById('metaLine').textContent = '评测模型：' + DATA.meta.model + '（' + DATA.meta.baseUrlHost + '） · 提示词版本：' + DATA.meta.promptVersion + ' · 生成时间：' + DATA.meta.generatedAt;
document.getElementById('blindToggleBtn').addEventListener('click', () => {
  blindMode = !blindMode; revealed = false;
  const btn = document.getElementById('blindToggleBtn');
  btn.classList.toggle('active', blindMode);
  btn.textContent = blindMode ? '👁 退出盲测' : '🙈 开启盲测模式（隐藏方案名并打乱顺序）';
  updateBanner(); renderKpis(); renderSamples();
});
document.getElementById('revealBtn').addEventListener('click', () => { revealed = true; updateBanner(); renderKpis(); renderSamples(); });
renderKpis(); renderSamples();
</script>
</body>
</html>`;
}

async function main() {
    const fetchOnly = process.argv.includes('--fetch-only');
    const env = loadDotEnv(path.join(ROOT, '.env'));
    const apiKey = process.env.AI_API_KEY || env.AI_API_KEY || process.env.DEEPSEEK_API_KEY || env.DEEPSEEK_API_KEY || '';
    const baseUrl = process.env.AI_API_BASE_URL || env.AI_API_BASE_URL || 'https://api.deepseek.com';
    const model = process.env.AI_MODEL || env.AI_MODEL || 'deepseek-chat';

    const legacyPrompt = readLegacySystemPrompt();
    const newPrompt = P.DEFAULT_ARTICLE_SYSTEM_PROMPT;

    console.log(`\n=== 真实网页对照评测（${P.ARTICLE_PROMPT_VERSION}）===`);
    console.log(`模型: ${model} | 接口: ${baseUrl}\n`);

    const prepared = [];
    for (const item of REAL_URLS) {
        try {
            const page = await fetchPageHtml(item.url);
            if (!page.ok) {
                console.log(`  [跳过] ${item.id} (${item.source}): HTTP ${page.status}`);
                prepared.push({ ...item, skipped: true, skipReason: `HTTP ${page.status}` });
                continue;
            }
            if (page.blocked) {
                console.log(`  [跳过] ${item.id} (${item.source}): 目标站点触发人机验证，未抓取`);
                prepared.push({ ...item, skipped: true, skipReason: '目标站点触发安全/人机验证，未绕过' });
                continue;
            }
            const title = extractTitleFromHtml(page.html) || item.source;
            const doc = parseHtmlDocument(page.html, title);
            const legacyText = extractLegacyContent(doc);
            const newExtracted = E.extractPageContent(doc, { url: item.url, title: title });
            const rawFullChars = Math.max(newExtracted.rawCharCount, legacyText.length);

            if (newExtracted.charCount < 200) {
                console.log(`  [跳过] ${item.id} (${item.source}): 静态 HTML 正文过短（${newExtracted.charCount} 字，可能是纯前端 SPA 异步渲染）`);
                prepared.push({ ...item, title, skipped: true, skipReason: `静态 HTML 仅抓到 ${newExtracted.charCount} 字（该页为客户端 JS 异步渲染，需在真实浏览器 DOM 下提取）` });
                continue;
            }

            console.log(`  [抓取成功] ${item.id} 《${title.slice(0, 32)}》 | 旧提取 ${legacyText.length} 字 | 新提取 ${newExtracted.charCount} 字 (全文 ${rawFullChars} 字, ${newExtracted.strategy})`);
            prepared.push({
                ...item,
                skipped: false,
                title,
                legacyText,
                newExtracted,
                rawFullChars
            });
        } catch (e) {
            console.log(`  [跳过] ${item.id} (${item.source}): 抓取异常 ${e.message}`);
            prepared.push({ ...item, skipped: true, skipReason: '网络抓取失败：' + e.message });
        }
    }

    if (fetchOnly) return;

    const valid = prepared.filter((p) => !p.skipped);
    if (!valid.length) {
        console.error('没有可评测的有效页面');
        process.exit(1);
    }

    console.log(`\n开始模型评测：${valid.length} 篇 × 3 组 = ${valid.length * 3} 次调用...\n`);
    const tasks = [];
    valid.forEach((p) => {
        p.runs = {};
        tasks.push({ p, group: 'legacy', prompt: legacyPrompt, input: p.legacyText });
        tasks.push({ p, group: 'ablation', prompt: newPrompt, input: p.legacyText });
        tasks.push({ p, group: 'new', prompt: newPrompt, input: p.newExtracted.text });
    });

    let cursor = 0;
    let done = 0;
    async function worker() {
        while (true) {
            const idx = cursor++;
            if (idx >= tasks.length) return;
            const task = tasks[idx];
            const res = await callModel(baseUrl, model, apiKey, task.prompt, task.input);
            const fluff = countFluff(res.content);
            const outputChars = res.content.replace(/\s+/g, '').length;
            const inputCoveragePct = Math.min(100, Math.round((task.input.length / task.p.rawFullChars) * 100));
            task.p.runs[task.group] = {
                content: res.content,
                renderedHtml: renderFlomoMarkdownPreview(res.content),
                outputChars,
                inputChars: task.input.length,
                inputCoveragePct,
                fluffCount: fluff.length,
                fluffMatches: fluff,
                latencyMs: res.latencyMs,
                usage: res.usage
            };
            done++;
            console.log(`  [${String(done).padStart(2, ' ')}/${tasks.length}] ${task.p.id} · ${task.group.padEnd(8)} → ${outputChars}字 | 覆盖 ${inputCoveragePct}% | 套话 ${fluff.length} | ${(res.latencyMs / 1000).toFixed(1)}s`);
        }
    }
    await Promise.all([worker(), worker(), worker()]);

    const summary = {};
    ['legacy', 'ablation', 'new'].forEach((g) => {
        const list = valid.map((p) => p.runs[g]);
        summary[g] = {
            avgChars: Math.round(list.reduce((s, r) => s + r.outputChars, 0) / list.length),
            avgCoveragePct: Math.round(list.reduce((s, r) => s + r.inputCoveragePct, 0) / list.length),
            totalFluff: list.reduce((s, r) => s + r.fluffCount, 0),
            avgLatencyMs: Math.round(list.reduce((s, r) => s + r.latencyMs, 0) / list.length)
        };
    });

    const reportData = {
        meta: {
            model,
            baseUrlHost: new URL(baseUrl).host,
            promptVersion: P.ARTICLE_PROMPT_VERSION,
            generatedAt: new Date().toLocaleString('zh-CN', { hour12: false })
        },
        summary,
        samples: prepared.map((p) => p.skipped ? {
            id: p.id, source: p.source, url: p.url, skipped: true, skipReason: p.skipReason
        } : {
            id: p.id,
            source: p.source,
            url: p.url,
            title: p.title,
            skipped: false,
            rawFullChars: p.rawFullChars,
            legacyInputChars: p.legacyText.length,
            newInputChars: p.newExtracted.charCount,
            newStrategy: p.newExtracted.strategy,
            legacyInputPreview: p.legacyText.slice(0, 1800) + (p.legacyText.length > 1800 ? '\n…（略）' : ''),
            newInputPreview: p.newExtracted.text.slice(0, 1800) + (p.newExtracted.text.length > 1800 ? '\n…（略）' : ''),
            runs: p.runs
        })
    };

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const jsonPath = path.join(OUT_DIR, 'real-articles-eval-results.json');
    const htmlPath = path.join(OUT_DIR, 'real-articles-eval-report.html');
    fs.writeFileSync(jsonPath, JSON.stringify(reportData, null, 2), 'utf8');
    fs.writeFileSync(htmlPath, buildHtmlReport(reportData), 'utf8');

    console.log('\n=== 真实文章汇总 ===');
    ['legacy', 'ablation', 'new'].forEach((g) => {
        const s = summary[g];
        console.log(`  ${g.padEnd(8)} | 平均字数: ${s.avgChars}字 | 平均原文覆盖: ${s.avgCoveragePct}% | 套话: ${s.totalFluff}次 | 平均耗时: ${(s.avgLatencyMs / 1000).toFixed(1)}s`);
    });
    console.log(`\n已生成：\n  - ${jsonPath}\n  - ${htmlPath}\n`);
}

main().catch((e) => {
    console.error('真实网页评测失败:', e);
    process.exit(1);
});
