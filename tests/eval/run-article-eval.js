#!/usr/bin/env node
// 阶段 A：文章总结「旧提取+旧Prompt」vs「旧提取+新Prompt」vs「新提取+新Prompt」真实模型对照评测脚本
// 用法：
//   node tests/eval/run-article-eval.js
//   node tests/eval/run-article-eval.js --model deepseek-chat --base-url https://api.deepseek.com
// 输出：
//   docs/eval/article-eval-results.json
//   docs/eval/article-summary-eval-report.html
'use strict';

const fs = require('fs');
const path = require('path');
const { parseHtmlDocument, extractLegacyContent } = require('./mini-dom.js');
const SAMPLES = require('./samples.js');
const E = require('../../scripts/article-extract.js');
const P = require('../../scripts/article-prompt.js');

const ROOT = path.resolve(__dirname, '../..');
const OUT_DIR = path.join(ROOT, 'docs/eval');

// ---------- 读取 .env 与命令行参数 ----------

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

function parseCliArgs(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--base-url' && argv[i + 1]) args.baseUrl = argv[++i];
        else if (argv[i] === '--model' && argv[i + 1]) args.model = argv[++i];
        else if (argv[i] === '--concurrency' && argv[i + 1]) args.concurrency = Number(argv[++i]);
        else if (argv[i] === '--dry-run') args.dryRun = true;
    }
    return args;
}

// 从 scripts/content.js 直接读取现网旧版 SYSTEM_PROMPT，保证基线 100% 真实无漂移
function readLegacySystemPrompt() {
    const contentJs = fs.readFileSync(path.join(ROOT, 'scripts/content.js'), 'utf8');
    const m = contentJs.match(/const SYSTEM_PROMPT = `([\s\S]*?)`;/);
    if (!m) {
        throw new Error('未能从 scripts/content.js 读取旧版 SYSTEM_PROMPT');
    }
    return m[1];
}

// ---------- 客观量化指标 ----------

const FLUFF_PATTERNS = [
    /本文(?:主要)?(?:介绍|探讨|分析|阐述|讨论|概述|总结|分享|讲述|复盘|记录)了?/g,
    /(?:文章|该文|作者)(?:主要)?(?:通过.{1,15})?(?:介绍|探讨|分析|阐述|讨论|指出|总结|分享|复盘|记录)了?/g,
    /作者从.{1,8}方面(?:分析|探讨|阐述|介绍)/g,
    /文章(?:最后|结尾)(?:总结|指出|强调)了?/g,
    /通过(?:以上|上述)分析/g
];

function evaluateMetrics(summaryText, sample, inputChars, rawFullChars) {
    const text = String(summaryText || '');
    const factResults = (sample.keyFacts || []).map((fact) => {
        const hit = fact.patterns.some((pat) => text.toLowerCase().includes(pat.toLowerCase()));
        return { label: fact.label, hit: hit };
    });
    const factHits = factResults.filter((f) => f.hit).length;

    const fluffMatches = [];
    FLUFF_PATTERNS.forEach((re) => {
        const found = text.match(re);
        if (found) fluffMatches.push.apply(fluffMatches, found);
    });

    const hasThreeSections = text.includes('**核心观点**')
        && text.includes('**逻辑与事实**')
        && (text.includes('**结论 / 启发**') || text.includes('**结论/启发**'));

    // 检查是否包含 flomo 不支持或易触发标签误解析的语法
    const hasHeadingHash = /(?:^|\n)#{1,6}\s/.test(text);
    const hasTable = /(?:^|\n)\|.*\|.*\|/.test(text);
    const flomoCompatOk = !hasHeadingHash && !hasTable;

    return {
        inputChars: inputChars,
        inputCoveragePct: rawFullChars > 0 ? Math.min(100, Math.round((inputChars / rawFullChars) * 100)) : 100,
        outputChars: text.replace(/\s+/g, '').length,
        factHits: factHits,
        factTotal: factResults.length,
        factRecallPct: factResults.length > 0 ? Math.round((factHits / factResults.length) * 100) : 100,
        factResults: factResults,
        fluffCount: fluffMatches.length,
        fluffMatches: fluffMatches,
        hasThreeSections: hasThreeSections,
        flomoCompatOk: flomoCompatOk
    };
}

// ---------- OpenAI 兼容调用 ----------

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
    if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${rawBody.slice(0, 200)}`);
    }
    const json = JSON.parse(rawBody);
    const content = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
    if (typeof content !== 'string') {
        throw new Error('模型返回格式异常');
    }
    return {
        content: content.trim(),
        latencyMs: latencyMs,
        usage: json.usage || {}
    };
}

// ---------- HTML 报告生成（支持盲测与 flomo 卡片渲染） ----------

function escapeHtml(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function renderFlomoMarkdownPreview(md) {
    const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
    const html = [];
    let inList = false;

    function inlineBold(line) {
        return escapeHtml(line).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    }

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

function buildHtmlReport(reportData) {
    const safeJson = JSON.stringify(reportData).replace(/</g, '\\u003c');
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>flomo 随记 · 文章 AI 总结优化对比评测报告（阶段 A）</title>
<style>
  :root {
    --bg: #f6f8f7;
    --card: #ffffff;
    --text: #18201c;
    --muted: #607067;
    --border: #e3eae6;
    --green: #30cf79;
    --green-deep: #158045;
    --green-soft: rgba(48, 207, 121, 0.12);
    --amber-soft: rgba(245, 158, 11, 0.13);
    --amber-deep: #b45309;
    --red-soft: rgba(239, 68, 68, 0.11);
    --red-deep: #b91c1c;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", Roboto, sans-serif;
    line-height: 1.6;
  }
  .wrap { max-width: 1380px; margin: 0 auto; padding: 28px 24px 64px; }
  header.top {
    display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-start; justify-content: space-between;
    margin-bottom: 24px;
  }
  h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -0.02em; }
  .subtitle { color: var(--muted); font-size: 14px; margin: 0; }
  .controls { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .btn {
    border: 1px solid var(--border); background: var(--card); color: var(--text);
    padding: 8px 14px; border-radius: 10px; cursor: pointer; font-size: 13px; font-weight: 600;
    transition: all .15s ease;
  }
  .btn:hover { border-color: #bfd4c8; background: #fbfdfb; }
  .btn.primary { background: var(--green); color: #fff; border-color: var(--green); }
  .btn.primary:hover { background: #26b868; }
  .btn.active { background: #18201c; color: #fff; border-color: #18201c; }

  .summary-grid {
    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-bottom: 28px;
  }
  .kpi-card {
    background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 18px 20px;
  }
  .kpi-card.highlight { border-color: var(--green); box-shadow: 0 4px 20px rgba(48, 207, 121, 0.12); }
  .kpi-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
  .kpi-title { font-weight: 700; font-size: 15px; }
  .badge {
    font-size: 12px; font-weight: 600; padding: 2px 9px; border-radius: 999px;
    background: #eef2f0; color: var(--muted);
  }
  .badge.green { background: var(--green-soft); color: var(--green-deep); }
  .badge.amber { background: var(--amber-soft); color: var(--amber-deep); }
  .badge.red { background: var(--red-soft); color: var(--red-deep); }

  .kpi-metrics { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px 14px; }
  .metric-label { font-size: 12px; color: var(--muted); }
  .metric-val { font-size: 20px; font-weight: 700; line-height: 1.25; }
  .metric-sub { font-size: 12px; color: var(--muted); }

  .blind-banner {
    display: none; background: #18201c; color: #f4f7f5; border-radius: 12px;
    padding: 14px 18px; margin-bottom: 20px; align-items: center; justify-content: space-between; gap: 12px;
  }
  .blind-banner.show { display: flex; flex-wrap: wrap; }
  .blind-score { font-size: 14px; }

  .sample-card {
    background: var(--card); border: 1px solid var(--border); border-radius: 16px;
    margin-bottom: 24px; overflow: hidden;
  }
  .sample-head {
    padding: 16px 20px; border-bottom: 1px solid var(--border); background: #fbfcfb;
    display: flex; flex-wrap: wrap; justify-content: space-between; gap: 10px; align-items: center;
  }
  .sample-title { font-size: 16px; font-weight: 700; margin: 0 0 4px; }
  .sample-meta { font-size: 12.5px; color: var(--muted); }

  .cols { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .col {
    padding: 16px 18px 18px; border-right: 1px solid var(--border);
    display: flex; flex-direction: column; gap: 12px;
  }
  .col:last-child { border-right: none; }
  .col.winner-pick { background: rgba(48, 207, 121, 0.05); }
  .col-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .col-name { font-size: 13.5px; font-weight: 700; }

  .mini-stats { display: flex; flex-wrap: wrap; gap: 6px; font-size: 12px; }
  .stat-pill { background: #f2f5f3; color: #394840; padding: 2px 8px; border-radius: 6px; }
  .stat-pill.good { background: var(--green-soft); color: var(--green-deep); }
  .stat-pill.warn { background: var(--amber-soft); color: var(--amber-deep); }
  .stat-pill.bad { background: var(--red-soft); color: var(--red-deep); }

  .flomo-preview {
    background: #fcfdfc; border: 1px solid #e7eeea; border-radius: 10px;
    padding: 13px 14px; font-size: 13.5px; line-height: 1.65; flex: 1;
  }
  .flomo-preview p { margin: 0 0 8px; }
  .flomo-preview p:last-child { margin-bottom: 0; }
  .flomo-preview ul { margin: 4px 0 10px; padding-left: 18px; }
  .flomo-preview li { margin-bottom: 5px; }

  .facts-box { border-top: 1px dashed var(--border); padding-top: 10px; }
  .facts-title { font-size: 12px; font-weight: 600; color: var(--muted); margin-bottom: 6px; }
  .fact-chip {
    display: inline-block; font-size: 11.5px; padding: 2px 7px; border-radius: 6px;
    margin: 0 5px 5px 0;
  }
  .fact-chip.hit { background: var(--green-soft); color: var(--green-deep); }
  .fact-chip.miss { background: #f1f3f2; color: #8c9992; text-decoration: line-through; }

  .vote-row { margin-top: auto; padding-top: 6px; }
  .vote-btn {
    width: 100%; padding: 7px 10px; border-radius: 8px; border: 1px solid var(--border);
    background: #fff; cursor: pointer; font-size: 12.5px; font-weight: 600; color: var(--text);
  }
  .vote-btn.picked { background: var(--green); color: #fff; border-color: var(--green); }

  details.input-diff {
    border-top: 1px solid var(--border); padding: 10px 20px; background: #fafbfa; font-size: 12.5px;
  }
  details.input-diff summary { cursor: pointer; color: var(--muted); font-weight: 600; }
  .diff-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 10px; }
  .diff-box {
    background: #fff; border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px;
    max-height: 220px; overflow: auto; white-space: pre-wrap; font-size: 12px; color: #36423c;
  }

  @media (max-width: 1024px) {
    .summary-grid, .cols, .diff-grid { grid-template-columns: 1fr; }
    .col { border-right: none; border-bottom: 1px solid var(--border); }
  }
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <div>
      <h1>flomo 随记 · 文章 AI 总结优化对比评测报告</h1>
      <p class="subtitle" id="metaLine"></p>
    </div>
    <div class="controls">
      <button type="button" class="btn" id="blindToggleBtn">🙈 开启盲测模式（隐藏方案名并打乱顺序）</button>
      <button type="button" class="btn primary" id="revealBtn" style="display:none">🎉 揭晓盲测结果</button>
    </div>
  </header>

  <div class="blind-banner" id="blindBanner">
    <div class="blind-score" id="blindProgress">盲测进行中：请为每篇文章选出你觉得最有用、最不像“小标题目录”的总结卡片。</div>
  </div>

  <section class="summary-grid" id="kpiGrid"></section>
  <section id="samplesWrap"></section>
</div>

<script>
const DATA = ${safeJson};

const GROUPS = [
  { key: 'legacy', label: 'A · 旧版基线', desc: '旧提取（4000字扁平/单article）+ 旧 7 分类 Prompt', badge: '现状', cls: '' },
  { key: 'ablation', label: 'B · 仅换新 Prompt（消融）', desc: '旧提取 + 新三段式因果卡片 Prompt', badge: '消融对照', cls: '' },
  { key: 'new', label: 'C · 完整新版（推荐）', desc: '新提取（保结构/2.8万字/多轮聚合）+ 新 Prompt', badge: '完整新版', cls: 'highlight' }
];

let blindMode = false;
let revealed = false;
const votes = {}; // sampleId -> groupKey
const blindOrder = {}; // sampleId -> shuffled group keys

DATA.samples.forEach((s, idx) => {
  // 确定性伪随机洗牌（每次打开盲测顺序各不相同，避免位置偏好）
  const keys = ['legacy', 'ablation', 'new'];
  for (let i = keys.length - 1; i > 0; i--) {
    const j = (idx * 7 + i * 13 + 5) % (i + 1);
    const tmp = keys[i]; keys[i] = keys[j]; keys[j] = tmp;
  }
  blindOrder[s.id] = keys;
});

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderKpis() {
  const grid = document.getElementById('kpiGrid');
  if (blindMode && !revealed) {
    grid.style.display = 'none';
    return;
  }
  grid.style.display = 'grid';
  grid.innerHTML = GROUPS.map((g) => {
    const s = DATA.summary[g.key];
    const voteCount = Object.values(votes).filter((v) => v === g.key).length;
    const voteTag = Object.keys(votes).length
      ? '<span class="badge green">盲测得票 ' + voteCount + '/' + DATA.samples.length + '</span>'
      : '<span class="badge ' + (g.key === 'new' ? 'green' : '') + '">' + g.badge + '</span>';
    return '<div class="kpi-card ' + g.cls + '">'
      + '<div class="kpi-head"><span class="kpi-title">' + g.label + '</span>' + voteTag + '</div>'
      + '<div style="font-size:12px;color:var(--muted);margin-bottom:12px">' + g.desc + '</div>'
      + '<div class="kpi-metrics">'
      + '<div><div class="metric-label">核心事实 / 结论召回</div><div class="metric-val">' + s.factRecallPct + '%</div><div class="metric-sub">' + s.factHits + ' / ' + s.factTotal + ' 个锚点</div></div>'
      + '<div><div class="metric-label">平均原文输入覆盖</div><div class="metric-val">' + s.avgCoveragePct + '%</div><div class="metric-sub">多轮与长文完整度</div></div>'
      + '<div><div class="metric-label">目录式套话命中</div><div class="metric-val">' + s.totalFluff + ' 次</div><div class="metric-sub">越低越像真卡片</div></div>'
      + '<div><div class="metric-label">平均字数 / 耗时</div><div class="metric-val">' + s.avgChars + ' 字</div><div class="metric-sub">' + (s.avgLatencyMs / 1000).toFixed(1) + 's · ' + s.avgTokens + ' tok</div></div>'
      + '</div></div>';
  }).join('');
}

function renderSamples() {
  const wrap = document.getElementById('samplesWrap');
  wrap.innerHTML = DATA.samples.map((sample, sIdx) => {
    const keys = (blindMode && !revealed) ? blindOrder[sample.id] : ['legacy', 'ablation', 'new'];
    const colsHtml = keys.map((key, colIdx) => {
      const g = GROUPS.find((x) => x.key === key);
      const r = sample.runs[key];
      const m = r.metrics;
      const isPicked = votes[sample.id] === key;
      const displayName = (blindMode && !revealed) ? ('候选版本 ' + (colIdx + 1)) : g.label;
      const recallCls = m.factRecallPct >= 80 ? 'good' : (m.factRecallPct >= 50 ? 'warn' : 'bad');
      const fluffCls = m.fluffCount === 0 ? 'good' : 'bad';

      const statsHtml = (blindMode && !revealed)
        ? '<div class="mini-stats"><span class="stat-pill">' + m.outputChars + ' 字</span></div>'
        : '<div class="mini-stats">'
          + '<span class="stat-pill ' + recallCls + '">事实召回 ' + m.factHits + '/' + m.factTotal + ' (' + m.factRecallPct + '%)</span>'
          + '<span class="stat-pill">输入覆盖 ' + m.inputCoveragePct + '%</span>'
          + '<span class="stat-pill ' + fluffCls + '">套话 ' + m.fluffCount + '</span>'
          + '<span class="stat-pill">' + m.outputChars + ' 字 · ' + (r.latencyMs / 1000).toFixed(1) + 's</span>'
          + '</div>';

      const factsHtml = (blindMode && !revealed) ? '' : (
        '<div class="facts-box"><div class="facts-title">预埋核心事实 / 后半段结论命中情况</div>'
        + m.factResults.map((f) => '<span class="fact-chip ' + (f.hit ? 'hit' : 'miss') + '">' + (f.hit ? '✓ ' : '✗ ') + esc(f.label) + '</span>').join('')
        + '</div>'
      );

      return '<div class="col ' + (isPicked ? 'winner-pick' : '') + '">'
        + '<div class="col-head"><span class="col-name">' + esc(displayName) + '</span></div>'
        + statsHtml
        + '<div class="flomo-preview">' + r.renderedHtml + '</div>'
        + factsHtml
        + '<div class="vote-row"><button type="button" class="vote-btn ' + (isPicked ? 'picked' : '') + '" data-sample="' + esc(sample.id) + '" data-group="' + esc(key) + '">'
        + (isPicked ? '✓ 已选为本篇最佳' : '选这个总结更好')
        + '</button></div>'
        + '</div>';
    }).join('');

    const inputDiffHtml = (blindMode && !revealed) ? '' : (
      '<details class="input-diff"><summary>查看新旧提取喂给模型的原文差异（旧 ' + sample.legacyInputChars + ' 字 vs 新 ' + sample.newInputChars + ' 字 · 策略：' + esc(sample.newStrategy) + '）</summary>'
      + '<div class="diff-grid">'
      + '<div><div style="font-weight:600;margin-bottom:4px">旧版提取（' + sample.legacyInputChars + ' 字）</div><div class="diff-box">' + esc(sample.legacyInputPreview) + '</div></div>'
      + '<div><div style="font-weight:600;margin-bottom:4px">新版提取（' + sample.newInputChars + ' 字，保留结构）</div><div class="diff-box">' + esc(sample.newInputPreview) + '</div></div>'
      + '</div></details>'
    );

    return '<article class="sample-card">'
      + '<div class="sample-head">'
      + '<div><h2 class="sample-title">' + (sIdx + 1) + '. ' + esc(sample.title) + '</h2>'
      + '<div class="sample-meta">' + esc(sample.category) + ' · ' + esc(sample.note) + '</div></div>'
      + '<span class="badge">' + (sample.newMode === 'chat' ? ('多轮对话 · ' + sample.turnCount + ' 轮') : ('原文 ' + sample.rawFullChars + ' 字')) + '</span>'
      + '</div>'
      + '<div class="cols">' + colsHtml + '</div>'
      + inputDiffHtml
      + '</article>';
  }).join('');

  wrap.querySelectorAll('.vote-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      votes[btn.dataset.sample] = btn.dataset.group;
      updateBlindBanner();
      renderKpis();
      renderSamples();
    });
  });
}

function updateBlindBanner() {
  const banner = document.getElementById('blindBanner');
  const progress = document.getElementById('blindProgress');
  const revealBtn = document.getElementById('revealBtn');
  const voted = Object.keys(votes).length;
  banner.classList.toggle('show', blindMode);
  revealBtn.style.display = (blindMode && !revealed) ? 'inline-block' : 'none';
  if (!revealed) {
    progress.textContent = '盲测进行中：已评选 ' + voted + ' / ' + DATA.samples.length + ' 篇。选完后点击右上角「揭晓盲测结果」查看真实胜率。';
  } else {
    const counts = { legacy: 0, ablation: 0, new: 0 };
    Object.values(votes).forEach((k) => { if (counts[k] != null) counts[k]++; });
    progress.textContent = '盲测揭晓：完整新版获选 ' + counts.new + ' 票 · 仅换新 Prompt ' + counts.ablation + ' 票 · 旧版基线 ' + counts.legacy + ' 票（共 ' + voted + ' 票）';
  }
}

document.getElementById('metaLine').textContent =
  '评测模型：' + DATA.meta.model + '（' + DATA.meta.baseUrlHost + '） · 样本数：' + DATA.samples.length + ' 篇 · 生成时间：' + DATA.meta.generatedAt;

document.getElementById('blindToggleBtn').addEventListener('click', () => {
  blindMode = !blindMode;
  revealed = false;
  const btn = document.getElementById('blindToggleBtn');
  btn.classList.toggle('active', blindMode);
  btn.textContent = blindMode ? '👁 退出盲测（显示方案名与指标）' : '🙈 开启盲测模式（隐藏方案名并打乱顺序）';
  updateBlindBanner();
  renderKpis();
  renderSamples();
});

document.getElementById('revealBtn').addEventListener('click', () => {
  revealed = true;
  updateBlindBanner();
  renderKpis();
  renderSamples();
});

renderKpis();
renderSamples();
</script>
</body>
</html>`;
}

// ---------- 主流程 ----------

async function main() {
    const env = loadDotEnv(path.join(ROOT, '.env'));
    const cli = parseCliArgs(process.argv.slice(2));

    const apiKey = process.env.AI_API_KEY || env.AI_API_KEY || process.env.DEEPSEEK_API_KEY || env.DEEPSEEK_API_KEY || '';
    const baseUrl = cli.baseUrl || process.env.AI_API_BASE_URL || env.AI_API_BASE_URL || 'https://api.deepseek.com';
    const model = cli.model || process.env.AI_MODEL || env.AI_MODEL || 'deepseek-chat';
    const concurrency = Math.max(1, cli.concurrency || 3);

    if (!cli.dryRun && !apiKey) {
        console.error('缺少 API Key：请在 .env 配置 DEEPSEEK_API_KEY 或通过环境变量 AI_API_KEY 传入');
        process.exit(1);
    }

    const legacyPrompt = readLegacySystemPrompt();
    const newPrompt = P.DEFAULT_ARTICLE_SYSTEM_PROMPT;

    console.log(`\n=== flomo 随记 · 阶段 A 文章总结对照评测 ===`);
    console.log(`模型: ${model} | 接口: ${baseUrl} | 样本数: ${SAMPLES.length} | 对照组: 3 组 (${SAMPLES.length * 3} 次调用)\n`);

    // 预先对所有样本跑新旧提取
    const prepared = SAMPLES.map((sample) => {
        const doc = parseHtmlDocument(sample.html, sample.title);
        const legacyText = extractLegacyContent(doc);
        const newExtracted = E.extractPageContent(doc, { url: sample.url, title: sample.title });
        return {
            sample: sample,
            legacyText: legacyText,
            newExtracted: newExtracted,
            rawFullChars: Math.max(newExtracted.rawCharCount, legacyText.length)
        };
    });

    if (cli.dryRun) {
        prepared.forEach((p) => {
            console.log(`[dry-run] ${p.sample.id}: legacy=${p.legacyText.length}字 | new=${p.newExtracted.charCount}字 (${p.newExtracted.strategy}, mode=${p.newExtracted.mode}, turns=${p.newExtracted.turnCount})`);
        });
        return;
    }

    // 组装 18 个任务并发执行
    const tasks = [];
    prepared.forEach((p, idx) => {
        tasks.push({ idx, group: 'legacy', prompt: legacyPrompt, input: p.legacyText, p });
        tasks.push({ idx, group: 'ablation', prompt: newPrompt, input: p.legacyText, p });
        tasks.push({ idx, group: 'new', prompt: newPrompt, input: p.newExtracted.text, p });
    });

    const resultsByIdx = prepared.map(() => ({}));
    let cursor = 0;
    let done = 0;

    async function worker() {
        while (true) {
            const i = cursor++;
            if (i >= tasks.length) return;
            const task = tasks[i];
            const res = await callModel(baseUrl, model, apiKey, task.prompt, task.input);
            const metrics = evaluateMetrics(res.content, task.p.sample, task.input.length, task.p.rawFullChars);
            resultsByIdx[task.idx][task.group] = {
                content: res.content,
                renderedHtml: renderFlomoMarkdownPreview(res.content),
                latencyMs: res.latencyMs,
                usage: res.usage,
                metrics: metrics
            };
            done++;
            console.log(`  [${String(done).padStart(2, ' ')}/${tasks.length}] ${task.p.sample.id} · ${task.group.padEnd(8)} → ${metrics.outputChars}字 | 事实 ${metrics.factHits}/${metrics.factTotal} | 套话 ${metrics.fluffCount} | ${(res.latencyMs / 1000).toFixed(1)}s`);
        }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    // 汇总三组全局指标
    const summary = {};
    ['legacy', 'ablation', 'new'].forEach((group) => {
        const runs = resultsByIdx.map((r) => r[group]);
        const factHits = runs.reduce((s, r) => s + r.metrics.factHits, 0);
        const factTotal = runs.reduce((s, r) => s + r.metrics.factTotal, 0);
        const totalFluff = runs.reduce((s, r) => s + r.metrics.fluffCount, 0);
        const avgCoveragePct = Math.round(runs.reduce((s, r) => s + r.metrics.inputCoveragePct, 0) / runs.length);
        const avgChars = Math.round(runs.reduce((s, r) => s + r.metrics.outputChars, 0) / runs.length);
        const avgLatencyMs = Math.round(runs.reduce((s, r) => s + r.latencyMs, 0) / runs.length);
        const avgTokens = Math.round(runs.reduce((s, r) => s + (r.usage.total_tokens || 0), 0) / runs.length);
        summary[group] = {
            factHits,
            factTotal,
            factRecallPct: factTotal > 0 ? Math.round((factHits / factTotal) * 100) : 100,
            totalFluff,
            avgCoveragePct,
            avgChars,
            avgLatencyMs,
            avgTokens
        };
    });

    const reportData = {
        meta: {
            model: model,
            baseUrlHost: new URL(baseUrl).host,
            generatedAt: new Date().toLocaleString('zh-CN', { hour12: false })
        },
        summary: summary,
        samples: prepared.map((p, idx) => ({
            id: p.sample.id,
            category: p.sample.category,
            title: p.sample.title,
            url: p.sample.url,
            note: p.sample.note,
            rawFullChars: p.rawFullChars,
            legacyInputChars: p.legacyText.length,
            newInputChars: p.newExtracted.charCount,
            newStrategy: p.newExtracted.strategy,
            newMode: p.newExtracted.mode,
            turnCount: p.newExtracted.turnCount,
            legacyInputPreview: p.legacyText.slice(0, 1800) + (p.legacyText.length > 1800 ? '\n…（略）' : ''),
            newInputPreview: p.newExtracted.text.slice(0, 1800) + (p.newExtracted.text.length > 1800 ? '\n…（略）' : ''),
            runs: resultsByIdx[idx]
        }))
    };

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const jsonPath = path.join(OUT_DIR, 'article-eval-results.json');
    const htmlPath = path.join(OUT_DIR, 'article-summary-eval-report.html');
    fs.writeFileSync(jsonPath, JSON.stringify(reportData, null, 2), 'utf8');
    fs.writeFileSync(htmlPath, buildHtmlReport(reportData), 'utf8');

    console.log('\n=== 汇总对比 ===');
    ['legacy', 'ablation', 'new'].forEach((g) => {
        const s = summary[g];
        console.log(`  ${g.padEnd(8)} | 核心事实召回: ${s.factHits}/${s.factTotal} (${s.factRecallPct}%) | 输入覆盖: ${s.avgCoveragePct}% | 套话: ${s.totalFluff}次 | 平均字数: ${s.avgChars}字 | 平均耗时: ${(s.avgLatencyMs / 1000).toFixed(1)}s`);
    });
    console.log(`\n已生成：\n  - ${jsonPath}\n  - ${htmlPath}\n`);
}

main().catch((e) => {
    console.error('评测运行失败:', e);
    process.exit(1);
});
