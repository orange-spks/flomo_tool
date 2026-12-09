// ========== 防重复注入保护 ==========
// 背景：MV3 Service Worker 休眠后内存中的注入状态会丢失，background 可能把本脚本
// 重复注入同一页面。顶层 const 在全局词法环境中重复声明会导致整脚本 SyntaxError
// （所有功能失效且难以排查），因此用 IIFE 包裹隔离作用域 + 全局标记跳过重复执行。
// 注意：background.js 侧也有 ping 检测兜底，两处是双保险。
if (window.__flomoContentScriptLoaded) {
    console.log('[Flomo] content.js 已加载过，跳过重复注入');
} else {
window.__flomoContentScriptLoaded = true;
window.__flomoContentScriptVersion = '2026-12-09-v23';

(function() {

const FLOMO_WEBHOOK_STORAGE_KEY = 'FLOMO_WEBHOOK_URL';
const ENABLE_IMAGE_UPLOAD = false; // 当前禁用图片上传（Flomo Webhook 不支持 Base64 图片）

// 视频字幕策略（与 scripts/transcript.js 的 LIMITS 同源）。
// 这里的兜底只防"旧页面残留了上一版 content.js、transcript 模块未加载"的极端情况，
// 正常注入顺序下始终以模块导出的值为准。
const TRANSCRIPT_LIMITS = (window.FlomoTranscript && window.FlomoTranscript.LIMITS) || {
    maxInputChars: 30000,
    chunkChars: 8000,
    maxChunks: 8,
    concurrency: 2
};

// Shadow DOM 样式 - 完全隔离（v1.3.0 定稿：记录面板 A「轻墨画布」+ 设置页 B「柔和模块双 Tab」）
const SHADOW_STYLE = `
    :host {
        all: initial !important;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif !important;
        -webkit-font-smoothing: antialiased !important;
    }

    * {
        box-sizing: border-box !important;
    }

    .flomo-sidebar {
        position: fixed !important;
        top: 0 !important;
        right: 0 !important;
        /* 宽度由 400px 调至 436px：刚好完整覆盖 YouTube 右侧推荐栏（~426px），避免左侧露出一道缝 */
        width: 436px !important;
        max-width: 100vw !important;
        height: 100vh !important;
        height: 100dvh !important;
        background: #ffffff !important;
        box-shadow: -4px 0 24px rgba(15, 23, 42, 0.12), -1px 0 3px rgba(15, 23, 42, 0.06) !important;
        z-index: 2147483647 !important;
        padding: 0 !important;
        display: flex !important;
        flex-direction: column !important;
        font-size: 13px !important;
        line-height: 1.5 !important;
        color: #1f2329 !important;
        overflow: hidden !important;
        pointer-events: auto !important;
    }

    .sidebar-container {
        display: flex !important;
        flex-direction: column !important;
        height: 100% !important;
        overflow: hidden !important;
    }

    /* ===== 顶栏（品牌点 + 4 个轻图标） ===== */
    .sb-topbar {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        padding: 12px 18px 8px !important;
        flex-shrink: 0 !important;
        background: #ffffff !important;
    }

    .sb-brand {
        display: flex !important;
        align-items: center !important;
        gap: 7px !important;
        font-size: 13px !important;
        font-weight: 600 !important;
        color: #59606b !important;
        user-select: none !important;
    }

    .sb-brand-mark {
        width: 8px !important;
        height: 8px !important;
        border-radius: 50% !important;
        background: #30cf79 !important;
        display: inline-block !important;
    }

    .sb-actions {
        display: flex !important;
        align-items: center !important;
        gap: 2px !important;
    }

    .sb-icon-btn {
        width: 28px !important;
        height: 28px !important;
        border: none !important;
        background: transparent !important;
        border-radius: 7px !important;
        color: #8f959e !important;
        cursor: pointer !important;
        padding: 0 !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        transition: background 0.15s ease, color 0.15s ease !important;
        text-decoration: none !important;
        pointer-events: auto !important;
    }

    .sb-icon-btn:hover {
        background: rgba(15, 23, 42, 0.055) !important;
        color: #1f2329 !important;
    }

    .sb-icon-btn.pinned {
        background: rgba(48, 207, 121, 0.12) !important;
        color: #1e9e58 !important;
    }

    /* ===== 主滚动区 ===== */
    .input-sections {
        flex: 1 !important;
        overflow-y: auto !important;
        overscroll-behavior: contain !important;
        padding: 4px 20px 14px !important;
        display: flex !important;
        flex-direction: column !important;
        gap: 16px !important;
    }

    .input-sections::-webkit-scrollbar {
        width: 4px !important;
    }

    .input-sections::-webkit-scrollbar-track {
        background: transparent !important;
    }

    .input-sections::-webkit-scrollbar-thumb {
        background: rgba(0, 0, 0, 0.12) !important;
        border-radius: 4px !important;
    }

    /* ===== 顶部弱化来源合并卡 ===== */
    .source-card {
        background: #f7f8f7 !important;
        border-radius: 10px !important;
        padding: 9px 12px !important;
        transition: background 0.15s ease !important;
        flex-shrink: 0 !important;
    }

    .source-card:hover {
        background: #f2f4f2 !important;
    }

    .source-collapsed {
        display: flex !important;
        align-items: center !important;
        gap: 8px !important;
        cursor: pointer !important;
    }

    .source-favicon {
        width: 18px !important;
        height: 18px !important;
        border-radius: 5px !important;
        background: #ffffff !important;
        border: 1px solid rgba(15, 23, 42, 0.07) !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        font-size: 10px !important;
        flex-shrink: 0 !important;
        color: #8f959e !important;
    }

    .source-text {
        flex: 1 !important;
        min-width: 0 !important;
    }

    .source-title-text {
        font-size: 12.5px !important;
        font-weight: 500 !important;
        color: #59606b !important;
        white-space: nowrap !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        line-height: 1.45 !important;
    }

    .source-title-text.empty {
        color: #8f959e !important;
        font-weight: 400 !important;
    }

    .source-url-text {
        font-size: 11px !important;
        color: #8f959e !important;
        white-space: nowrap !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        line-height: 1.4 !important;
    }

    .source-url-text[hidden] {
        display: none !important;
    }

    .source-action-btn {
        width: 24px !important;
        height: 24px !important;
        border: none !important;
        background: transparent !important;
        border-radius: 6px !important;
        color: #8f959e !important;
        cursor: pointer !important;
        padding: 0 !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        flex-shrink: 0 !important;
        font-size: 13px !important;
        transition: background 0.15s ease, color 0.15s ease !important;
    }

    .source-action-btn:hover {
        background: rgba(15, 23, 42, 0.06) !important;
        color: #1f2329 !important;
    }

    .source-action-btn.refill {
        color: #1e9e58 !important;
        font-weight: 600 !important;
    }

    .source-editor {
        display: none !important;
        margin-top: 8px !important;
        padding-top: 8px !important;
        border-top: 1px solid rgba(15, 23, 42, 0.06) !important;
        flex-direction: column !important;
        gap: 6px !important;
    }

    .source-card.expanded .source-editor {
        display: flex !important;
    }

    .source-ghost-input {
        width: 100% !important;
        border: none !important;
        background: #ffffff !important;
        border-radius: 6px !important;
        padding: 6px 9px !important;
        font-size: 12px !important;
        line-height: 1.45 !important;
        color: #1f2329 !important;
        outline: none !important;
        font-family: inherit !important;
        box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.07) !important;
        resize: none !important;
        min-height: 30px !important;
        max-height: 48px !important;
        overflow-y: auto !important;
    }

    .source-ghost-input:focus {
        box-shadow: inset 0 0 0 1px #30cf79 !important;
    }

    .source-ghost-input::placeholder {
        color: #b8bdc6 !important;
    }

    /* ===== 核心写作区块（原文摘要 / 个人感想） ===== */
    .note-section {
        display: flex !important;
        flex-direction: column !important;
        gap: 7px !important;
    }

    .note-section-head {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 8px !important;
        min-height: 28px !important;
    }

    .note-section-label {
        font-size: 13px !important;
        font-weight: 600 !important;
        color: #1f2329 !important;
        white-space: nowrap !important;
        margin: 0 !important;
    }

    /* Split Pill + 去问AI 按钮组 */
    .ai-cluster {
        display: inline-flex !important;
        align-items: center !important;
        gap: 6px !important;
        flex-shrink: 0 !important;
    }

    .summary-split-pill {
        display: inline-flex !important;
        align-items: stretch !important;
        height: 26px !important;
        border-radius: 99px !important;
        background: rgba(48, 207, 121, 0.12) !important;
        border: 1px solid rgba(48, 207, 121, 0.24) !important;
        color: #19874a !important;
        overflow: hidden !important;
        transition: background 0.15s ease, border-color 0.15s ease !important;
    }

    .summary-split-pill[hidden] {
        display: none !important;
    }

    .summary-split-pill:hover {
        background: rgba(48, 207, 121, 0.18) !important;
        border-color: rgba(48, 207, 121, 0.42) !important;
    }

    .summary-split-pill.loading {
        background: rgba(48, 207, 121, 0.2) !important;
        border-color: rgba(48, 207, 121, 0.5) !important;
    }

    .ai-summary-btn {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 4px !important;
        margin: 0 !important;
        padding: 0 9px !important;
        font-size: 11.5px !important;
        font-weight: 600 !important;
        color: #19874a !important;
        background: transparent !important;
        border: none !important;
        cursor: pointer !important;
        font-family: inherit !important;
        white-space: nowrap !important;
        transition: background 0.15s ease !important;
    }

    .ai-summary-btn:hover {
        background: rgba(25, 135, 74, 0.06) !important;
    }

    .ai-summary-btn:disabled {
        opacity: 0.7 !important;
        cursor: not-allowed !important;
    }

    /* 内容来源轻切段（仅视频页出现，融入 Split Pill 右侧） */
    .source-chip {
        display: inline-flex !important;
        align-items: center !important;
        gap: 2px !important;
        margin: 0 !important;
        padding: 0 8px 0 7px !important;
        font-size: 11px !important;
        font-weight: 500 !important;
        color: #19874a !important;
        background: rgba(25, 135, 74, 0.05) !important;
        border: none !important;
        border-left: 1px solid rgba(25, 135, 74, 0.18) !important;
        cursor: pointer !important;
        font-family: inherit !important;
        white-space: nowrap !important;
        transition: background 0.15s ease !important;
    }

    .source-chip::after {
        content: '▾' !important;
        font-size: 9px !important;
        opacity: 0.85 !important;
        margin-left: 1px !important;
    }

    .source-chip:hover {
        background: rgba(25, 135, 74, 0.12) !important;
    }

    /* hidden 必须显式压掉 display：上面的规则带 !important，UA 的 [hidden] 会被压过去 */
    .source-chip[hidden] {
        display: none !important;
    }

    .ask-ai-btn {
        height: 26px !important;
        padding: 0 9px !important;
        border-radius: 99px !important;
        border: 1px solid rgba(48, 207, 121, 0.42) !important;
        background: rgba(48, 207, 121, 0.06) !important;
        color: #1e9e58 !important;
        font-size: 11.5px !important;
        font-weight: 500 !important;
        cursor: pointer !important;
        display: inline-flex !important;
        align-items: center !important;
        gap: 3px !important;
        font-family: inherit !important;
        white-space: nowrap !important;
        transition: background 0.15s ease, border-color 0.15s ease !important;
    }

    .ask-ai-btn:hover {
        background: rgba(48, 207, 121, 0.14) !important;
        border-color: #30cf79 !important;
    }

    .ask-ai-btn[hidden] {
        display: none !important;
    }

    /* 无硬边框编辑外壳 */
    .editor-shell {
        background: #fafbfa !important;
        border-radius: 10px !important;
        border: 1px solid transparent !important;
        transition: background 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease !important;
        display: flex !important;
        flex-direction: column !important;
    }

    .editor-shell:focus-within {
        background: #ffffff !important;
        border-color: rgba(48, 207, 121, 0.55) !important;
        box-shadow: 0 0 0 3px rgba(48, 207, 121, 0.09) !important;
    }

    .rich-editor {
        width: 100% !important;
        padding: 11px 13px 6px !important;
        border: none !important;
        background: transparent !important;
        min-height: 112px !important;
        max-height: 260px !important;
        overflow-y: auto !important;
        height: auto !important;
        font-size: 13.5px !important;
        line-height: 1.7 !important;
        color: #1f2329 !important;
        outline: none !important;
        font-family: inherit !important;
        word-break: break-word !important;
    }

    .editor-shell.thoughts .rich-editor {
        min-height: 96px !important;
    }

    .rich-editor:empty::before {
        content: attr(placeholder) !important;
        color: #b8bdc6 !important;
        pointer-events: none !important;
    }

    .rich-editor b, .rich-editor strong {
        font-weight: 600 !important;
    }

    .rich-editor u {
        text-decoration: underline !important;
    }

    .rich-editor mark {
        background-color: #ffeb3b !important;
        padding: 2px 0 !important;
    }

    .rich-editor ul, .rich-editor ol {
        margin: 5px 0 8px 0 !important;
        padding-left: 18px !important;
    }

    .rich-editor > div:has(> strong:only-child):not(:first-child) {
        margin-top: 8px !important;
    }

    .rich-editor ul {
        list-style-type: disc !important;
    }

    .rich-editor ol {
        list-style-type: decimal !important;
    }

    .rich-editor li {
        margin: 3px 0 !important;
    }

    .rich-editor img {
        max-width: 100% !important;
        border-radius: 4px !important;
        margin: 8px 0 !important;
        display: block !important;
    }

    .rich-editor a[data-flomo-timestamp] {
        color: #1e9e58 !important;
        text-decoration: none !important;
        font-variant-numeric: tabular-nums !important;
        font-size: 12px !important;
        background: rgba(48, 207, 121, 0.1) !important;
        padding: 0 5px !important;
        border-radius: 4px !important;
        margin-right: 4px !important;
        cursor: pointer !important;
    }

    .rich-editor a[data-flomo-timestamp]:hover {
        background: rgba(48, 207, 121, 0.2) !important;
    }

    .rich-editor::-webkit-scrollbar {
        width: 4px !important;
    }

    .rich-editor::-webkit-scrollbar-thumb {
        background: rgba(0, 0, 0, 0.12) !important;
        border-radius: 4px !important;
    }

    /* 编辑框内嵌底栏（左来源注 + 右 3 枚微格式键） */
    .editor-mini-bar {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        padding: 4px 8px 6px 12px !important;
    }

    .summary-source-note {
        margin: 0 !important;
        font-size: 11px !important;
        line-height: 1.4 !important;
        color: #b8bdc6 !important;
    }

    .summary-source-note[hidden] {
        visibility: hidden !important;
    }

    .editor-toolbar {
        display: inline-flex !important;
        align-items: center !important;
        gap: 2px !important;
        margin: 0 !important;
        padding: 0 !important;
        background: transparent !important;
        border: none !important;
    }

    .toolbar-btn {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        width: 24px !important;
        height: 24px !important;
        border: none !important;
        background: transparent !important;
        border-radius: 5px !important;
        cursor: pointer !important;
        font-size: 12px !important;
        color: #8f959e !important;
        transition: background 0.15s ease, color 0.15s ease !important;
        font-weight: 600 !important;
        font-family: inherit !important;
        padding: 0 !important;
    }

    .toolbar-btn:hover {
        background: rgba(15, 23, 42, 0.06) !important;
        color: #1f2329 !important;
    }

    .toolbar-btn.active {
        background: #30cf79 !important;
        color: #ffffff !important;
    }

    .toolbar-btn[data-command="bold"] {
        font-weight: 700 !important;
    }

    /* ===== 底部固定区：标签行 + 主提交按钮 ===== */
    .button-section {
        flex-shrink: 0 !important;
        background: #ffffff !important;
        border-top: 1px solid rgba(15, 23, 42, 0.05) !important;
        padding: 8px 20px 18px !important;
        display: flex !important;
        flex-direction: column !important;
        gap: 10px !important;
        z-index: 100 !important;
    }

    .tag-row {
        display: flex !important;
        flex-wrap: wrap !important;
        gap: 5px !important;
        align-items: center !important;
        padding: 2px 0 !important;
    }

    .tag-chips {
        display: contents !important;
    }

    .tag-chip {
        display: inline-flex !important;
        align-items: center !important;
        gap: 3px !important;
        padding: 2px 8px !important;
        background: rgba(48, 207, 121, 0.11) !important;
        color: #1d8f52 !important;
        border-radius: 99px !important;
        font-size: 11.5px !important;
        font-weight: 500 !important;
        line-height: 1.5 !important;
        max-width: 100% !important;
        word-break: break-all !important;
    }

    .tag-chip-remove {
        border: none !important;
        background: transparent !important;
        color: inherit !important;
        cursor: pointer !important;
        font-size: 13px !important;
        line-height: 1 !important;
        padding: 0 0 0 2px !important;
        opacity: 0.6 !important;
    }

    .tag-chip-remove:hover {
        opacity: 1 !important;
    }

    .tag-input-wrap {
        display: inline-flex !important;
        align-items: center !important;
        gap: 2px !important;
        flex: 1 1 110px !important;
        min-width: 90px !important;
        padding: 2px 0 !important;
    }

    .tag-input-hash {
        flex-shrink: 0 !important;
        color: #1e9e58 !important;
        font-size: 12.5px !important;
        font-weight: 600 !important;
        user-select: none !important;
    }

    .tag-input-inline {
        flex: 1 1 auto !important;
        min-width: 0 !important;
        border: none !important;
        background: transparent !important;
        padding: 0 !important;
        font-size: 12px !important;
        font-family: inherit !important;
        color: #1f2329 !important;
        outline: none !important;
        height: 22px !important;
    }

    .tag-input-inline::placeholder {
        color: #b8bdc6 !important;
    }

    #submitBtn {
        display: block !important;
        width: 100% !important;
        height: 40px !important;
        padding: 0 !important;
        background-color: #30cf79 !important;
        color: #ffffff !important;
        border: none !important;
        border-radius: 9px !important;
        cursor: pointer !important;
        font-weight: 600 !important;
        font-size: 14px !important;
        transition: background-color 0.15s ease !important;
        font-family: inherit !important;
    }

    #submitBtn:hover {
        background-color: #25b869 !important;
    }

    .message {
        display: none !important;
    }

    /* ===== 设置面板（方案 B：柔和模块 + 顶部双 Tab） ===== */
    .settings-sheet {
        position: absolute !important;
        inset: 0 !important;
        background: #ffffff !important;
        display: none !important;
        flex-direction: column !important;
        z-index: 20000 !important;
        pointer-events: auto !important;
    }

    .settings-sheet.open {
        display: flex !important;
    }

    .settings-sheet-header {
        flex-shrink: 0 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        padding: 15px 20px 11px !important;
        border-bottom: 1px solid rgba(15, 23, 42, 0.07) !important;
    }

    .settings-sheet-title {
        margin: 0 !important;
        font-size: 15px !important;
        font-weight: 600 !important;
        color: #1f2329 !important;
    }

    .settings-sheet-close {
        width: 28px !important;
        height: 28px !important;
        border: none !important;
        background: transparent !important;
        border-radius: 7px !important;
        cursor: pointer !important;
        font-size: 18px !important;
        line-height: 1 !important;
        color: #8f959e !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        padding: 0 !important;
    }

    .settings-sheet-close:hover {
        background: rgba(15, 23, 42, 0.055) !important;
        color: #1f2329 !important;
    }

    /* 顶部双 Tab */
    .settings-tabs {
        display: grid !important;
        grid-template-columns: 1fr 1fr !important;
        background: #f0f2f1 !important;
        padding: 3px !important;
        border-radius: 9px !important;
        margin: 12px 20px 0 !important;
        flex-shrink: 0 !important;
    }

    .settings-tab-btn {
        border: none !important;
        background: transparent !important;
        padding: 7px 0 !important;
        font-size: 12.5px !important;
        font-weight: 500 !important;
        color: #59606b !important;
        border-radius: 7px !important;
        cursor: pointer !important;
        font-family: inherit !important;
        transition: all 0.15s ease !important;
    }

    .settings-tab-btn.active {
        background: #ffffff !important;
        color: #1f2329 !important;
        font-weight: 600 !important;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.07) !important;
    }

    .settings-sheet-body {
        flex: 1 !important;
        overflow-y: auto !important;
        padding: 14px 20px !important;
        overscroll-behavior: contain !important;
    }

    .settings-sheet-body::-webkit-scrollbar {
        width: 4px !important;
    }

    .settings-sheet-body::-webkit-scrollbar-thumb {
        background: rgba(0, 0, 0, 0.12) !important;
        border-radius: 4px !important;
    }

    .settings-tab-pane {
        display: none !important;
    }

    .settings-tab-pane.active {
        display: block !important;
    }

    .settings-card {
        background: #f7f8f8 !important;
        border-radius: 11px !important;
        padding: 13px !important;
        margin-bottom: 12px !important;
    }

    .settings-card:last-child {
        margin-bottom: 0 !important;
    }

    .settings-card-head {
        margin: 0 0 10px 0 !important;
        font-size: 12.5px !important;
        font-weight: 600 !important;
        color: #1f2329 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
    }

    .settings-pill {
        font-size: 11px !important;
        font-weight: 500 !important;
        padding: 2px 8px !important;
        border-radius: 99px !important;
    }

    .settings-pill.ok {
        background: rgba(48, 207, 121, 0.16) !important;
        color: #168549 !important;
    }

    .settings-pill.todo {
        background: rgba(245, 158, 11, 0.14) !important;
        color: #b45309 !important;
    }

    .settings-pill.muted {
        background: #eceff1 !important;
        color: #8f959e !important;
    }

    .settings-field {
        margin-bottom: 10px !important;
    }

    .settings-field:last-child {
        margin-bottom: 0 !important;
    }

    .settings-field-label {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        font-size: 12px !important;
        color: #59606b !important;
        margin-bottom: 5px !important;
        font-weight: 500 !important;
    }

    .settings-hint-inline {
        font-weight: 400 !important;
        color: #8f959e !important;
        font-size: 11.5px !important;
    }

    .settings-sheet input[type="url"],
    .settings-sheet input[type="text"],
    .settings-sheet input[type="password"] {
        width: 100% !important;
        height: 36px !important;
        padding: 0 11px !important;
        border: 1px solid #e2e5e9 !important;
        border-radius: 8px !important;
        font-size: 12.5px !important;
        font-family: inherit !important;
        outline: none !important;
        color: #1f2329 !important;
        background: #ffffff !important;
        transition: border-color 0.15s ease, box-shadow 0.15s ease !important;
    }

    .settings-sheet input[type="url"]:focus,
    .settings-sheet input[type="text"]:focus,
    .settings-sheet input[type="password"]:focus {
        border-color: #30cf79 !important;
        box-shadow: 0 0 0 3px rgba(48, 207, 121, 0.12) !important;
    }

    .settings-sheet input::placeholder {
        color: #b8bdc6 !important;
    }

    .settings-input-wrap {
        position: relative !important;
        display: flex !important;
        align-items: center !important;
    }

    .settings-sheet .settings-input-wrap input[type="password"],
    .settings-sheet .settings-input-wrap input[type="text"] {
        padding-right: 52px !important;
    }

    .settings-eye-btn {
        position: absolute !important;
        right: 6px !important;
        top: 50% !important;
        transform: translateY(-50%) !important;
        border: none !important;
        background: transparent !important;
        color: #1e9e58 !important;
        font-size: 11.5px !important;
        font-weight: 500 !important;
        cursor: pointer !important;
        width: 42px !important;
        padding: 4px 0 !important;
        text-align: center !important;
        border-radius: 4px !important;
        font-family: inherit !important;
    }

    .settings-eye-btn:hover {
        background: rgba(48, 207, 121, 0.1) !important;
    }

    .settings-link-row {
        margin-top: 6px !important;
    }

    .settings-link {
        color: #1e9e58 !important;
        text-decoration: none !important;
        cursor: pointer !important;
        font-size: 12px !important;
        font-weight: 500 !important;
    }

    .settings-link:hover {
        text-decoration: underline !important;
    }

    /* 设置页：标签回车添加 Chip 容器 */
    .settings-chip-field {
        min-height: 36px !important;
        padding: 5px 8px !important;
        border: 1px solid #e2e5e9 !important;
        border-radius: 8px !important;
        background: #ffffff !important;
        display: flex !important;
        flex-wrap: wrap !important;
        align-items: center !important;
        gap: 5px !important;
        cursor: text !important;
        transition: border-color 0.15s ease, box-shadow 0.15s ease !important;
    }

    .settings-chip-field:focus-within {
        border-color: #30cf79 !important;
        box-shadow: 0 0 0 3px rgba(48, 207, 121, 0.12) !important;
    }

    .settings-sheet .settings-chip-field input[type="text"] {
        border: none !important;
        box-shadow: none !important;
        height: 24px !important;
        padding: 0 !important;
        border-radius: 0 !important;
        min-width: 110px !important;
        width: auto !important;
        flex: 1 1 110px !important;
        font-size: 12.5px !important;
        background: transparent !important;
    }

    /* Switch 开关（启用去问AI） */
    .settings-toggle-head {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
    }

    .settings-toggle-title {
        font-size: 12.5px !important;
        font-weight: 600 !important;
        color: #1f2329 !important;
    }

    .flomo-switch {
        position: relative !important;
        display: inline-block !important;
        width: 34px !important;
        height: 20px !important;
        flex-shrink: 0 !important;
    }

    .flomo-switch input {
        opacity: 0 !important;
        width: 0 !important;
        height: 0 !important;
        position: absolute !important;
    }

    .flomo-switch-track {
        position: absolute !important;
        inset: 0 !important;
        background: #d8dce2 !important;
        border-radius: 99px !important;
        cursor: pointer !important;
        transition: background 0.18s ease !important;
    }

    .flomo-switch-track::after {
        content: '' !important;
        position: absolute !important;
        top: 2px !important;
        left: 2px !important;
        width: 16px !important;
        height: 16px !important;
        border-radius: 50% !important;
        background: #ffffff !important;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18) !important;
        transition: transform 0.18s ease !important;
    }

    .flomo-switch input:checked + .flomo-switch-track {
        background: #30cf79 !important;
    }

    .flomo-switch input:checked + .flomo-switch-track::after {
        transform: translateX(14px) !important;
    }

    .ask-ai-config-box,
    .ai-summary-config-box {
        margin-top: 10px !important;
    }

    .ask-ai-config-box[hidden],
    .ai-summary-config-box[hidden] {
        display: none !important;
    }

    .settings-title-group {
        display: inline-flex !important;
        align-items: center !important;
        gap: 7px !important;
    }

    /* 文章总结提示词：方案 C（默认 / 自定义 分段胶囊） */
    .prompt-divider {
        height: 1px !important;
        background: #e9ecef !important;
        margin: 12px 0 10px !important;
    }

    .prompt-seg-row {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 8px !important;
    }

    .prompt-seg-label {
        margin-bottom: 0 !important;
    }

    .prompt-seg-control {
        display: inline-flex !important;
        background: #eaedef !important;
        padding: 2px !important;
        border-radius: 7px !important;
        flex-shrink: 0 !important;
    }

    .prompt-seg-btn {
        border: none !important;
        background: transparent !important;
        padding: 3px 10px !important;
        border-radius: 5px !important;
        font-size: 11.5px !important;
        font-weight: 500 !important;
        color: #59606b !important;
        cursor: pointer !important;
        font-family: inherit !important;
        transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease !important;
    }

    .prompt-seg-btn.active {
        background: #ffffff !important;
        color: #1f2329 !important;
        font-weight: 600 !important;
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08) !important;
    }

    .prompt-editor-box {
        margin-top: 8px !important;
    }

    .prompt-editor-box[hidden] {
        display: none !important;
    }

    .prompt-actions-row {
        display: flex !important;
        align-items: center !important;
        justify-content: flex-end !important;
        margin-bottom: 5px !important;
    }

    .prompt-fill-btn {
        border: none !important;
        background: transparent !important;
        padding: 0 !important;
        font-size: 11.5px !important;
        font-weight: 500 !important;
        color: #1e9e58 !important;
        cursor: pointer !important;
        font-family: inherit !important;
    }

    .prompt-fill-btn:hover {
        text-decoration: underline !important;
    }

    .settings-sheet textarea.prompt-textarea {
        width: 100% !important;
        min-height: 128px !important;
        max-height: 260px !important;
        padding: 9px 11px !important;
        border: 1px solid #e2e5e9 !important;
        border-radius: 8px !important;
        background: #ffffff !important;
        font-size: 12px !important;
        line-height: 1.55 !important;
        color: #1f2329 !important;
        font-family: inherit !important;
        resize: vertical !important;
        outline: none !important;
        transition: border-color 0.15s ease, box-shadow 0.15s ease !important;
    }

    .settings-sheet textarea.prompt-textarea:focus {
        border-color: #30cf79 !important;
        box-shadow: 0 0 0 3px rgba(48, 207, 121, 0.12) !important;
    }

    .settings-sheet textarea.prompt-textarea::placeholder {
        color: #b8bdc6 !important;
    }

    .prompt-foot-hint {
        margin-top: 5px !important;
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 8px !important;
        font-size: 11px !important;
        color: #8f959e !important;
    }

    .preset-pills {
        display: flex !important;
        flex-wrap: wrap !important;
        gap: 5px !important;
        margin-top: 7px !important;
    }

    .preset-pill {
        font-size: 11px !important;
        padding: 3px 9px !important;
        border-radius: 6px !important;
        border: 1px solid #e2e5e9 !important;
        background: #ffffff !important;
        color: #59606b !important;
        cursor: pointer !important;
        font-family: inherit !important;
        transition: all 0.14s ease !important;
    }

    .preset-pill:hover {
        border-color: #30cf79 !important;
        color: #1e9e58 !important;
    }

    .preset-pill.active {
        background: rgba(48, 207, 121, 0.1) !important;
        border-color: #30cf79 !important;
        color: #1e9e58 !important;
        font-weight: 600 !important;
    }

    /* 反馈与支持：平铺双通道（GitHub + 邮件）+ 轻单选风日志选项，零方框套娃 */
    .feedback-list {
        display: flex !important;
        flex-direction: column !important;
    }

    .feedback-channel {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 10px !important;
        width: 100% !important;
        padding: 8px 6px !important;
        border: none !important;
        border-radius: 8px !important;
        background: transparent !important;
        cursor: pointer !important;
        font-family: inherit !important;
        text-align: left !important;
        transition: background 0.14s ease !important;
    }

    .feedback-channel:hover {
        background: rgba(15, 23, 42, 0.045) !important;
    }

    .feedback-channel-left {
        display: flex !important;
        align-items: center !important;
        gap: 10px !important;
        min-width: 0 !important;
    }

    .feedback-ico {
        width: 30px !important;
        height: 30px !important;
        border-radius: 8px !important;
        background: #ffffff !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        flex-shrink: 0 !important;
        color: #1f2329 !important;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06) !important;
    }

    .feedback-ico.mail {
        color: #1e9e58 !important;
    }

    .feedback-channel-title {
        font-size: 12.5px !important;
        font-weight: 600 !important;
        color: #1f2329 !important;
        line-height: 1.35 !important;
    }

    .feedback-email-copy {
        display: inline-flex !important;
        align-items: center !important;
        gap: 4px !important;
        margin-top: 2px !important;
        font-size: 11.5px !important;
        color: #1e9e58 !important;
        font-weight: 500 !important;
        cursor: pointer !important;
        border-radius: 4px !important;
    }

    .feedback-email-copy:hover {
        text-decoration: underline !important;
    }

    .feedback-copy-ico {
        display: inline-flex !important;
        align-items: center !important;
        color: #8f959e !important;
        transition: color 0.14s ease !important;
    }

    .feedback-email-copy:hover .feedback-copy-ico {
        color: #1e9e58 !important;
    }

    .feedback-arrow {
        font-size: 13px !important;
        color: #8f959e !important;
        flex-shrink: 0 !important;
    }

    .feedback-divider {
        height: 1px !important;
        background: rgba(15, 23, 42, 0.055) !important;
        margin: 2px 6px !important;
    }

    /* 轻量单选风日志选项（仅本次有 AI 总结诊断日志时出现，可自由点选切换） */
    .feedback-log-row {
        display: flex !important;
        align-items: center !important;
        gap: 7px !important;
        padding: 5px 8px 3px 46px !important;
        font-size: 11.5px !important;
        color: #59606b !important;
        cursor: pointer !important;
        user-select: none !important;
    }

    .feedback-log-row[hidden] {
        display: none !important;
    }

    .feedback-log-row input {
        position: absolute !important;
        opacity: 0 !important;
        width: 0 !important;
        height: 0 !important;
        pointer-events: none !important;
    }

    .feedback-radio-dot {
        width: 14px !important;
        height: 14px !important;
        border-radius: 50% !important;
        border: 1.5px solid #c9cdd4 !important;
        background: #ffffff !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        flex-shrink: 0 !important;
        transition: border-color 0.15s ease !important;
    }

    .feedback-radio-dot::after {
        content: '' !important;
        width: 6px !important;
        height: 6px !important;
        border-radius: 50% !important;
        background: #30cf79 !important;
        transform: scale(0) !important;
        transition: transform 0.15s ease !important;
    }

    .feedback-log-row input:checked + .feedback-radio-dot {
        border-color: #30cf79 !important;
    }

    .feedback-log-row input:checked + .feedback-radio-dot::after {
        transform: scale(1) !important;
    }

    /* 打赏区 */
    .donate-heading {
        font-size: 11.5px !important;
        color: #8f959e !important;
        margin: 12px 0 8px 0 !important;
    }

    .donate-grid {
        display: grid !important;
        grid-template-columns: 1fr 1fr !important;
        gap: 10px !important;
    }

    .donate-cell {
        display: flex !important;
        flex-direction: column !important;
        align-items: center !important;
        padding: 10px 8px 8px !important;
        gap: 5px !important;
        background: #ffffff !important;
        border: 1px solid rgba(15, 23, 42, 0.07) !important;
        border-radius: 9px !important;
    }

    .donate-cell img {
        width: 92px !important;
        height: 92px !important;
        object-fit: contain !important;
        display: block !important;
    }

    .donate-label {
        font-size: 11.5px !important;
        font-weight: 600 !important;
    }

    .donate-brand.wx { color: #07c160 !important; }
    .donate-brand.zfb { color: #1677ff !important; }

    /* 设置页底部与小按钮 */
    .settings-sheet-footer {
        flex-shrink: 0 !important;
        display: flex !important;
        gap: 8px !important;
        justify-content: flex-end !important;
        padding: 12px 20px 18px !important;
        border-top: 1px solid rgba(15, 23, 42, 0.07) !important;
        background: #ffffff !important;
    }

    .settings-btn {
        height: 30px !important;
        padding: 0 12px !important;
        font-size: 12px !important;
        font-weight: 500 !important;
        border-radius: 7px !important;
        cursor: pointer !important;
        font-family: inherit !important;
        border: 1px solid #dce0e5 !important;
        background: #ffffff !important;
        color: #59606b !important;
        transition: background 0.15s ease, color 0.15s ease !important;
    }

    .settings-btn:hover {
        background: #f4f5f7 !important;
        color: #1f2329 !important;
    }

    .settings-btn.primary {
        background: #30cf79 !important;
        border-color: #30cf79 !important;
        color: #ffffff !important;
    }

    .settings-btn.primary:hover {
        background: #25b869 !important;
    }

    .settings-btn.ghost {
        border-color: transparent !important;
        background: transparent !important;
        color: #8f959e !important;
        margin-left: auto !important;
        padding: 0 6px !important;
    }

    .settings-btn.ghost:hover {
        background: rgba(15, 23, 42, 0.05) !important;
        color: #1f2329 !important;
    }

    .settings-sheet-footer .settings-btn {
        height: 34px !important;
        padding: 0 16px !important;
    }

    /* 悬停提示（自绘无延迟 tooltip） */
    .flomo-tooltip {
        position: fixed !important;
        z-index: 2147483647 !important;
        transform: translateX(-50%) !important;
        background: rgba(24, 28, 34, 0.88) !important;
        color: #ffffff !important;
        font-size: 11px !important;
        line-height: 1.4 !important;
        padding: 4px 8px !important;
        border-radius: 5px !important;
        white-space: nowrap !important;
        pointer-events: none !important;
        opacity: 0 !important;
        transition: opacity 0.12s ease !important;
        font-family: inherit !important;
    }

    .flomo-tooltip.show {
        opacity: 1 !important;
    }

    /* 图片预览区（前端入口隐藏，保留容器兼容历史逻辑） */
    .image-preview {
        display: none !important;
        flex-wrap: wrap !important;
        gap: 8px !important;
        padding: 6px !important;
    }
`;

// 创建和插入侧边栏
function createSidebar() {
    console.log('[Flomo] createSidebar called');
    try {
        // 检查是否已存在侧边栏宿主
        if (document.querySelector('#flomo-sidebar-host')) {
            console.log('[Flomo] Sidebar already exists, skipping creation');
            return;
        }

        // 创建 Shadow DOM 宿主元素
        const host = document.createElement('div');
        host.id = 'flomo-sidebar-host';
        host.style.cssText = `
            all: initial !important;
            position: fixed !important;
            top: 0 !important;
            left: 0 !important;
            width: 100vw !important;
            height: 100vh !important;
            z-index: 2147483647 !important;
            pointer-events: none !important;
        `;

        // 附加 Shadow DOM
        const shadow = host.attachShadow({ mode: 'open' });

        // 创建样式元素
        const styleEl = document.createElement('style');
        styleEl.textContent = SHADOW_STYLE;
        shadow.appendChild(styleEl);

        // 创建侧边栏容器
        const sidebar = document.createElement('div');
        sidebar.className = 'flomo-sidebar';
        sidebar.style.display = 'none';
        sidebar.style.pointerEvents = 'auto';
        
        // 创建侧边栏内容（v1.3.0 定稿：记录面板 A + 设置页双 Tab B）
        sidebar.innerHTML = trustedHtml(`
            <div class="sidebar-container">
                <div class="sb-topbar">
                    <div class="sb-brand">
                        <span class="sb-brand-mark"></span>
                        <span>flomo 随记</span>
                    </div>
                    <div class="sb-actions">
                        <button type="button" class="sb-icon-btn settings-icon-btn" id="settingsOpenBtn" data-tip="设置" aria-label="打开设置">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <circle cx="12" cy="12" r="3"/>
                                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                            </svg>
                        </button>
                        <a href="https://v.flomoapp.com/mine/" target="_blank" rel="noopener noreferrer" class="sb-icon-btn flomo-link-btn" id="flomoLinkBtn" data-tip="打开 flomo" aria-label="打开 flomo">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
                                <polyline points="15 3 21 3 21 9"/>
                                <line x1="10" y1="14" x2="21" y2="3"/>
                            </svg>
                        </a>
                        <button type="button" class="sb-icon-btn pin-btn" id="pinBtn" data-tip="固定侧边栏" aria-label="固定侧边栏" aria-pressed="false">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M12 17v5"/>
                                <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>
                            </svg>
                        </button>
                        <button type="button" class="sb-icon-btn close-btn" id="closeBtn" data-tip="关闭" aria-label="关闭侧边栏">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                                <line x1="18" y1="6" x2="6" y2="18"/>
                                <line x1="6" y1="6" x2="18" y2="18"/>
                            </svg>
                        </button>
                    </div>
                </div>

                <div class="input-sections">
                    <!-- 顶部弱化合并来源条：点开编辑，右侧 × / ↺ 原地互斥切换 -->
                    <div class="source-card" id="sourceCard">
                        <div class="source-collapsed" id="sourceToggle">
                            <div class="source-favicon">🔗</div>
                            <div class="source-text" data-tip="点击展开编辑">
                                <div class="source-title-text" id="sourceTitleText"></div>
                                <div class="source-url-text" id="sourceUrlText"></div>
                            </div>
                            <button type="button" class="source-action-btn" id="sourceActionBtn" data-tip="清空来源" aria-label="清空来源">×</button>
                        </div>
                        <div class="source-editor">
                            <textarea id="title" class="source-ghost-input" rows="1" placeholder="标题"></textarea>
                            <textarea id="link" class="source-ghost-input" rows="1" placeholder="链接"></textarea>
                        </div>
                    </div>

                    <!-- 主角 1：原文摘要 + Split Pill + 去问AI -->
                    <div class="note-section">
                        <div class="note-section-head">
                            <span class="note-section-label">原文摘要</span>
                            <div class="ai-cluster">
                                <div class="summary-split-pill" id="summarySplitPill">
                                    <button type="button" id="aiSummaryBtn" class="ai-summary-btn" data-tip="" aria-label="AI总结">✦ AI总结</button>
                                    <button type="button" id="summarySourceChip" class="source-chip" hidden data-tip="当前总结视频，点击切换为文章" aria-label="当前总结视频，点击切换为文章">视频</button>
                                </div>
                                <button type="button" id="askAiBtn" class="ask-ai-btn" hidden data-tip="前往 AI 网页追问" aria-label="去问AI">去问AI ↗</button>
                            </div>
                        </div>
                        <div class="editor-shell">
                            <div id="summary" class="rich-editor" contenteditable="true" placeholder="输入或粘贴摘要…"></div>
                            <div class="image-preview" id="summary-images"></div>
                            <div class="editor-mini-bar">
                                <span class="summary-source-note" id="summarySourceNote" hidden></span>
                                <div class="editor-toolbar" data-target="summary">
                                    <button type="button" class="toolbar-btn" data-command="bold" data-tip="加粗 (Ctrl+B)" aria-label="加粗">B</button>
                                    <button type="button" class="toolbar-btn" data-command="insertUnorderedList" data-tip="无序列表" aria-label="无序列表">•</button>
                                    <button type="button" class="toolbar-btn" data-command="insertOrderedList" data-tip="有序列表" aria-label="有序列表">1.</button>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- 主角 2：个人感想 -->
                    <div class="note-section">
                        <div class="note-section-head">
                            <span class="note-section-label">个人感想</span>
                        </div>
                        <div class="editor-shell thoughts">
                            <div id="thoughts" class="rich-editor" contenteditable="true" placeholder="写点想法…"></div>
                            <div class="image-preview" id="thoughts-images"></div>
                            <div class="editor-mini-bar">
                                <span class="summary-source-note" hidden></span>
                                <div class="editor-toolbar" data-target="thoughts">
                                    <button type="button" class="toolbar-btn" data-command="bold" data-tip="加粗 (Ctrl+B)" aria-label="加粗">B</button>
                                    <button type="button" class="toolbar-btn" data-command="insertUnorderedList" data-tip="无序列表" aria-label="无序列表">•</button>
                                    <button type="button" class="toolbar-btn" data-command="insertOrderedList" data-tip="有序列表" aria-label="有序列表">1.</button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="button-section">
                    <div class="tag-row">
                        <div class="tag-chips" id="tagChips"></div>
                        <label class="tag-input-wrap">
                            <span class="tag-input-hash">#</span>
                            <input type="text" id="tagInput" class="tag-input-inline" placeholder="添加标签" autocomplete="off" />
                        </label>
                    </div>
                    <button type="button" id="submitBtn">提交到 flomo</button>
                    <div id="message" class="message"></div>
                </div>
            </div>

            <div class="settings-sheet" id="settingsSheet" role="dialog" aria-modal="true" aria-labelledby="settingsSheetTitle">
                <div class="settings-sheet-header">
                    <h2 class="settings-sheet-title" id="settingsSheetTitle">设置</h2>
                    <button type="button" class="settings-sheet-close" id="settingsSheetClose" aria-label="返回">×</button>
                </div>

                <div class="settings-tabs" role="tablist">
                    <button type="button" class="settings-tab-btn active" id="settingsTabBasic" data-tab="basic" role="tab" aria-selected="true">基础设置</button>
                    <button type="button" class="settings-tab-btn" id="settingsTabAi" data-tab="ai" role="tab" aria-selected="false">AI 设置</button>
                </div>

                <div class="settings-sheet-body">
                    <!-- Tab 1：基础设置 -->
                    <div class="settings-tab-pane active" id="settingsPaneBasic" role="tabpanel">
                        <div class="settings-card">
                            <div class="settings-card-head">
                                <span>flomo API</span>
                                <span class="settings-pill todo" id="flomoApiStatus">必填</span>
                            </div>
                            <div class="settings-input-wrap">
                                <input type="password" id="flomoWebhookUrl" placeholder="粘贴 Webhook 地址" autocomplete="off" />
                                <button type="button" class="settings-eye-btn" data-eye="flomoWebhookUrl">显示</button>
                            </div>
                            <div class="settings-link-row">
                                <a class="settings-link" id="getApiLink" href="https://v.flomoapp.com/mine?source=incoming_webhook" target="_blank" rel="noopener noreferrer">获取 API ↗</a>
                            </div>
                        </div>

                        <div class="settings-card">
                            <div class="settings-card-head">
                                <span>标签偏好</span>
                            </div>
                            <div class="settings-field">
                                <label class="settings-field-label" for="tagDefaultInput"><span>默认标签 <span class="settings-hint-inline">（每次必带）</span></span></label>
                                <div class="settings-chip-field" id="tagDefaultChipField">
                                    <input type="text" id="tagDefaultInput" placeholder="如 00-input，输入后回车添加" autocomplete="off" />
                                </div>
                            </div>
                            <div class="settings-field">
                                <label class="settings-field-label" for="tagCandidateInput"><span>候选标签 <span class="settings-hint-inline">（预填）</span></span></label>
                                <div class="settings-chip-field" id="tagCandidateChipField">
                                    <input type="text" id="tagCandidateInput" placeholder="如 书摘文摘/网页摘录，回车添加" autocomplete="off" />
                                </div>
                            </div>
                        </div>

                        <div class="settings-card">
                            <div class="settings-card-head">
                                <span>反馈与支持</span>
                            </div>
                            <div class="feedback-list">
                                <button type="button" class="feedback-channel" id="githubFeedbackBtn" aria-label="前往 GitHub 提交 Issue 或 PR">
                                    <div class="feedback-channel-left">
                                        <div class="feedback-ico">
                                            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z"/></svg>
                                        </div>
                                        <span class="feedback-channel-title">GitHub · Issue / PR</span>
                                    </div>
                                    <span class="feedback-arrow">↗</span>
                                </button>

                                <div class="feedback-divider"></div>

                                <button type="button" class="feedback-channel" id="feedbackBtn" aria-label="通过邮件提交反馈">
                                    <div class="feedback-channel-left">
                                        <div class="feedback-ico mail">
                                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
                                        </div>
                                        <div>
                                            <div class="feedback-channel-title">邮件反馈</div>
                                            <span id="copyEmail" class="feedback-email-copy" data-tip="复制邮箱" role="button" tabindex="0">
                                                <span>yhxdev@gmail.com</span>
                                                <span class="feedback-copy-ico" aria-hidden="true">
                                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                                                </span>
                                            </span>
                                        </div>
                                    </div>
                                    <span class="feedback-arrow">↗</span>
                                </button>

                                <label class="feedback-log-row" id="feedbackLogRow" hidden>
                                    <input type="checkbox" id="feedbackLogToggle" checked />
                                    <span class="feedback-radio-dot" aria-hidden="true"></span>
                                    <span>下载 AI 日志（拖入附件）</span>
                                </label>
                            </div>

                            <div class="donate-heading">请作者喝杯咖啡</div>
                            <div class="donate-grid">
                                <div class="donate-cell wx">
                                    <img src="${chrome.runtime.getURL('images/donate-wechat.jpg')}" alt="微信收款码" onerror="this.parentElement.style.display='none'" />
                                    <span class="donate-label donate-brand wx">微信</span>
                                </div>
                                <div class="donate-cell zfb">
                                    <img src="${chrome.runtime.getURL('images/donate-alipay.jpg')}" alt="支付宝收款码" onerror="this.parentElement.style.display='none'" />
                                    <span class="donate-label donate-brand zfb">支付宝</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Tab 2：AI 设置 -->
                    <div class="settings-tab-pane" id="settingsPaneAi" role="tabpanel">
                        <div class="settings-card">
                            <div class="settings-toggle-head">
                                <div class="settings-title-group">
                                    <span class="settings-toggle-title">AI 总结</span>
                                    <span class="settings-pill muted">OpenAI 兼容</span>
                                </div>
                                <label class="flomo-switch" aria-label="启用 AI 总结">
                                    <input type="checkbox" id="aiSummaryEnabled" checked />
                                    <span class="flomo-switch-track"></span>
                                </label>
                            </div>
                            <div class="ai-summary-config-box" id="aiSummaryConfigBox">
                                <div class="settings-field">
                                    <label class="settings-field-label" for="aiApiBaseUrl">Base URL</label>
                                    <input type="url" id="aiApiBaseUrl" placeholder="https://api.deepseek.com" autocomplete="off" />
                                </div>
                                <div class="settings-field">
                                    <label class="settings-field-label" for="aiModel">模型名称</label>
                                    <input type="text" id="aiModel" placeholder="如 deepseek-chat" autocomplete="off" />
                                </div>
                                <div class="settings-field">
                                    <label class="settings-field-label" for="aiApiKey">API Key</label>
                                    <div class="settings-input-wrap">
                                        <input type="password" id="aiApiKey" placeholder="sk-xxxxxxxx" autocomplete="off" />
                                        <button type="button" class="settings-eye-btn" data-eye="aiApiKey">显示</button>
                                    </div>
                                </div>

                                <div class="prompt-divider"></div>
                                <div class="prompt-seg-row">
                                    <span class="settings-field-label prompt-seg-label">文章总结提示词</span>
                                    <div class="prompt-seg-control" role="tablist" aria-label="文章总结提示词模式">
                                        <button type="button" class="prompt-seg-btn active" id="promptModeDefault" role="tab" aria-selected="true">默认</button>
                                        <button type="button" class="prompt-seg-btn" id="promptModeCustom" role="tab" aria-selected="false">自定义</button>
                                    </div>
                                </div>
                                <div class="prompt-editor-box" id="articlePromptBox" hidden>
                                    <div class="prompt-actions-row">
                                        <button type="button" class="prompt-fill-btn" id="fillDefaultPromptBtn">填入默认模板</button>
                                    </div>
                                    <textarea id="articlePromptInput" class="prompt-textarea" placeholder="在此输入你的文章总结提示词…"></textarea>
                                    <div class="prompt-foot-hint">
                                        <span>保存为空将自动用默认提示词，仅作用于文章总结</span>
                                        <span id="articlePromptCount">0 字</span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div class="settings-card">
                            <div class="settings-toggle-head">
                                <span class="settings-toggle-title">启用「去问 AI」按钮</span>
                                <label class="flomo-switch">
                                    <input type="checkbox" id="askAiEnabled" />
                                    <span class="flomo-switch-track"></span>
                                </label>
                            </div>
                            <div class="ask-ai-config-box" id="askAiConfigBox" hidden>
                                <div class="settings-field">
                                    <label class="settings-field-label" for="askAiUrl">模型官网地址</label>
                                    <input type="url" id="askAiUrl" placeholder="输入或选择下方预设" autocomplete="off" />
                                    <div class="preset-pills" id="askAiPresets">
                                        <button type="button" class="preset-pill" data-url="https://chat.deepseek.com/">DeepSeek</button>
                                        <button type="button" class="preset-pill" data-url="https://chatgpt.com/">ChatGPT</button>
                                        <button type="button" class="preset-pill" data-url="https://gemini.google.com/">Gemini</button>
                                        <button type="button" class="preset-pill" data-url="https://tongyi.aliyun.com/">通义千问</button>
                                        <button type="button" class="preset-pill" data-url="https://www.kimi.com/">Kimi</button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="settings-sheet-footer">
                    <button type="button" class="settings-btn" id="settingsCancelBtn">取消</button>
                    <button type="button" class="settings-btn primary" id="settingsSaveBtn">保存</button>
                </div>
            </div>
        `);

        // 冒泡阶段封口：捕获阶段放行给 content.js 内部监听器的按键（如 Enter/Escape/Backspace/Ctrl+B）
        // 在离开侧边栏前统一 stopPropagation，避免冒泡回宿主页面触发视频或文档快捷键。
        ['keydown', 'keyup', 'copy', 'cut', 'paste'].forEach((evtType) => {
            sidebar.addEventListener(evtType, (e) => {
                e.stopPropagation();
            });
        });
        
        shadow.appendChild(sidebar);
        document.body.appendChild(host);
        
        // 保存引用以便后续使用
        window.flomoSidebarHost = host;
        window.flomoSidebarShadow = shadow;
        
        initializeSidebar();

        // 添加点击外部关闭功能（使用命名函数以便移除）
        // 先移除可能存在的旧监听器，防止重复绑定
        if (window.flomoClickOutsideHandler) {
            document.removeEventListener('click', window.flomoClickOutsideHandler);
        }

        window.flomoClickOutsideHandler = (event) => {
            // 只响应用户真实的外部点击，忽略程序化触发的合成 click（isTrusted === false）。
            // 否则 YouTube 未开 CC 时按需触发 ccBtn.click() 或宿主页面内部脚本的 .click()
            // 都会冒泡到 document 把侧边栏误关掉。
            if (!event.isTrusted) {
                return;
            }
            const sidebar = getSidebar();
            // 如果侧边栏被 Pin 固定，则不响应外部点击关闭
            if (window.flomoSidebarPinned) {
                return;
            }
            // 设置面板打开时忽略外部点击：整体收起会让 sheet 的 .open 与 inert 残留，
            // 下次唤起直接落在设置页且笔记区仍不可交互；用户应通过「取消/返回」退出面板
            const sheetEl = getShadowElement('#settingsSheet');
            if (sheetEl && sheetEl.classList.contains('open')) {
                return;
            }
            // 如果点击的是侧边栏内部或侧边栏不可见，则不处理
            if (!sidebar ||
                sidebar.style.display === 'none' ||
                event.target.closest('#flomo-sidebar-host') ||
                event.target.closest('.flomo-toast')) {
                return;
            }
            toggleSidebar();
        };
        document.addEventListener('click', window.flomoClickOutsideHandler);

        // 键盘事件捕获阶段拦截已迁移到 scripts/key-blocker.js
        // 该脚本在 manifest 中配置为 document_start 注入，确保在 YouTube/B 站等页面脚本之前注册监听器，
        // 从而可靠阻止侧边栏输入框中的普通字符键、数字键和空格键触发页面视频快捷键。

        // 初始化 Pin 状态为未固定
        window.flomoSidebarPinned = false;

        // 添加 Pin 按钮点击事件
        const pinBtn = shadow.querySelector('#pinBtn');
        if (pinBtn) {
            pinBtn.style.setProperty('pointer-events', 'auto', 'important');
            pinBtn.style.setProperty('cursor', 'pointer', 'important');

            if (pinBtn._clickHandler) {
                pinBtn.removeEventListener('click', pinBtn._clickHandler);
            }

            pinBtn._clickHandler = (event) => {
                event.stopPropagation();
                event.preventDefault();

                // 切换 Pin 状态
                window.flomoSidebarPinned = !window.flomoSidebarPinned;
                const isPinned = window.flomoSidebarPinned;

                // 更新按钮视觉状态
                pinBtn.classList.toggle('pinned', isPinned);
                pinBtn.setAttribute('aria-pressed', String(isPinned));
                pinBtn.setAttribute('data-tip', isPinned ? '取消固定' : '固定侧边栏');

                // 显示提示
                showMessage(isPinned ? '侧边栏已固定，点击外部不会关闭' : '侧边栏已取消固定', 'success');

                return false;
            };

            pinBtn.addEventListener('click', pinBtn._clickHandler);
        }

        // 添加关闭按钮点击事件 - 直接使用 shadow.querySelector 确保能获取到元素
        const closeBtn = shadow.querySelector('#closeBtn');
        if (closeBtn) {
            // 确保按钮可点击：强制设置样式
            closeBtn.style.setProperty('pointer-events', 'auto', 'important');
            closeBtn.style.setProperty('cursor', 'pointer', 'important');

            // 移除可能存在的旧监听器，防止重复绑定
            if (closeBtn._clickHandler) {
                closeBtn.removeEventListener('click', closeBtn._clickHandler);
            }

            // 创建新的处理器并保存引用
            closeBtn._clickHandler = (event) => {
                event.stopPropagation();
                event.preventDefault();

                // 直接操作 DOM 关闭侧边栏
                const sidebarEl = shadow.querySelector('.flomo-sidebar');
                if (sidebarEl) {
                    sidebarEl.style.setProperty('display', 'none', 'important');
                }

                // 不中断进行中的总结：侧边栏只是隐藏，DOM 和后台请求都还在，
                // 重开时通过 restoreSummaryUi() 恢复进度。想停止请再点一次「AI总结」按钮。

                // 同步更新宿主 pointer-events 为 none，让页面可交互
                if (host) {
                    host.style.setProperty('pointer-events', 'none', 'important');
                }

                // 关闭时重置 Pin 状态，下次打开恢复默认未固定
                window.flomoSidebarPinned = false;
                const pinBtn = shadow.querySelector('#pinBtn');
                if (pinBtn) {
                    pinBtn.classList.remove('pinned');
                    pinBtn.setAttribute('aria-pressed', 'false');
                    pinBtn.setAttribute('data-tip', '固定侧边栏');
                }

                return false;
            };

            closeBtn.addEventListener('click', closeBtn._clickHandler);
        }

        // 添加 Flomo 跳转按钮点击事件 - 在新标签页打开 flomo 网站
        const flomoLinkBtn = shadow.querySelector('#flomoLinkBtn');
        if (flomoLinkBtn) {
            flomoLinkBtn.style.setProperty('pointer-events', 'auto', 'important');
            flomoLinkBtn.style.setProperty('cursor', 'pointer', 'important');

            if (flomoLinkBtn._clickHandler) {
                flomoLinkBtn.removeEventListener('click', flomoLinkBtn._clickHandler);
            }

            flomoLinkBtn._clickHandler = (event) => {
                event.stopPropagation();
                event.preventDefault();
                // 通过 window.open 在新标签页打开 flomo，避免 Shadow DOM 内 a 标签的潜在拦截问题
                window.open('https://v.flomoapp.com/mine/', '_blank', 'noopener,noreferrer');
                return false;
            };

            flomoLinkBtn.addEventListener('click', flomoLinkBtn._clickHandler);
        }

        // 悬停提示（原生 title 延迟太久，用户看不到）
        setupTooltips(shadow);

        // 阻止侧边栏内的滚轮事件冒泡到页面
        setupScrollIsolation(shadow);

    } catch (error) {
        console.error('Failed to create sidebar:', error);
        showMessage('创建侧边栏失败，请刷新页面重试', 'error');
    }
}

// 从 Shadow DOM 获取元素
// Trusted Types：YouTube 等站点会要求 innerHTML 必须赋 TrustedHTML，
// 否则侧边栏模板直接抛 "This document requires 'TrustedHTML' assignment"（侧边栏根本打不开）。
// 这里的字符串全部由扩展自己生成（静态模板 / 已转义的模型输出），创建透传策略即可；
// 策略名在 YouTube 实测可创建，若站点限制了策略名则退回原字符串（由该站点自行拦截）。
let trustedHtmlPolicy = null;
function trustedHtml(html) {
    if (typeof trustedTypes === 'undefined' || typeof trustedTypes.createPolicy !== 'function') {
        return html;
    }
    if (!trustedHtmlPolicy) {
        try {
            trustedHtmlPolicy = trustedTypes.createPolicy('flomo-clipper', {
                createHTML: function (s) { return s; }
            });
        } catch (e) {
            console.warn('[Flomo] Trusted Types 策略创建失败，退回普通赋值:', e);
            return html;
        }
    }
    return trustedHtmlPolicy.createHTML(String(html == null ? '' : html));
}

function getShadowElement(selector) {
    const host = document.querySelector('#flomo-sidebar-host');
    if (!host || !host.shadowRoot) return null;
    return host.shadowRoot.querySelector(selector);
}

// 设置滚轮事件隔离 - 阻止侧边栏内的滚动冒泡到页面
function setupScrollIsolation(shadow) {
    // 获取可滚动的容器
    const inputSections = shadow.querySelector('.input-sections');
    const richEditors = shadow.querySelectorAll('.rich-editor');

    // 阻止滚轮事件冒泡的函数
    const preventWheelPropagation = (e) => {
        const element = e.currentTarget;
        const isAtTop = element.scrollTop === 0;
        const isAtBottom = element.scrollHeight - element.scrollTop <= element.clientHeight + 1;

        // 如果向上滚动但已在顶部，或向下滚动但已在底部，才阻止默认行为
        // 这样可以确保侧边栏内部仍能正常滚动
        if ((e.deltaY < 0 && isAtTop) || (e.deltaY > 0 && isAtBottom)) {
            e.preventDefault();
        }

        // 始终阻止事件冒泡到页面
        e.stopPropagation();
    };

    // 为主滚动容器添加监听
    if (inputSections) {
        inputSections.addEventListener('wheel', preventWheelPropagation, { passive: false });
        inputSections.addEventListener('touchmove', (e) => e.stopPropagation(), { passive: true });
    }

    // 为每个富文本编辑器添加监听
    richEditors.forEach(editor => {
        editor.addEventListener('wheel', (e) => {
            const isAtTop = editor.scrollTop === 0;
            const isAtBottom = editor.scrollHeight - editor.scrollTop <= editor.clientHeight + 1;

            // 如果编辑器可以滚动，阻止事件冒泡
            if (!(e.deltaY < 0 && isAtTop) && !(e.deltaY > 0 && isAtBottom)) {
                e.stopPropagation();
            }
        }, { passive: true });
    });

    // 为整个侧边栏添加滚轮监听，确保任何位置的滚轮都不会冒泡到页面
    const sidebar = shadow.querySelector('.flomo-sidebar');
    if (sidebar) {
        sidebar.addEventListener('wheel', (e) => {
            // 找到实际滚动的目标元素
            let target = e.target;
            let isScrollableTarget = false;

            // 检查目标元素或其父元素是否是可滚动区域
            while (target && target !== sidebar) {
                const isScrollable = target.scrollHeight > target.clientHeight;
                const style = getComputedStyle(target);
                const overflowY = style.overflowY;

                if (isScrollable && (overflowY === 'auto' || overflowY === 'scroll')) {
                    isScrollableTarget = true;
                    break;
                }
                target = target.parentElement;
            }

            // 如果点击的不是可滚动区域，或者可滚动区域已经滚动到边界
            if (!isScrollableTarget) {
                e.preventDefault();
            }

            e.stopPropagation();
        }, { passive: false });
    }
}

// ========== 设置面板（sheet） ==========
// 设计要点：
// 1. 一次保存全部字段；空值 = 删除该配置（沿用项目既有约定）
// 2. 保存后自动关闭面板 + toast（决策 D2）
// 3. 关闭前做脏检查，有未保存内容时出内联确认条，不用 window.confirm
let settingsSheetApi = null;   // { openSheet, closeSheet }，供其他流程程序化打开面板

// 标签校验失败的用户可读文案（针对性提示，不用笼统的"格式错误"）
function tagErrorMessage(reason) {
    // 30 这个数字只允许出现在 note-format.js 的 MAX_TAG_LENGTH 里，这里插值引用，避免两处漂移
    const MAX = (window.FlomoNoteFormat && window.FlomoNoteFormat.MAX_TAG_LENGTH) || 30;
    switch (reason) {
        case 'space': return '标签不能包含空格';
        case 'hash': return '标签里不要再写 #，会自动加';
        case 'empty': return '请输入标签内容';
        case 'too-long': return `标签最长 ${MAX} 个字符（不含 #）`;
        case 'invisible': return '标签里包含不可见字符';
        default: return '标签格式不正确';
    }
}

// 构建设置面板（v1.3.0 方案 B：双 Tab + 标签回车 Chip + 去问 AI 配置）
// 返回 { openSheet, closeSheet } 供 initializeSidebar 存到模块级 settingsSheetApi
function setupSettingsSheet() {
    const sheet = getShadowElement('#settingsSheet');
    if (!sheet) return;

    const openBtn = getShadowElement('#settingsOpenBtn');
    const closeBtn = getShadowElement('#settingsSheetClose');
    const cancelBtn = getShadowElement('#settingsCancelBtn');
    const saveBtn = getShadowElement('#settingsSaveBtn');
    const tabBasicBtn = getShadowElement('#settingsTabBasic');
    const tabAiBtn = getShadowElement('#settingsTabAi');
    const paneBasic = getShadowElement('#settingsPaneBasic');
    const paneAi = getShadowElement('#settingsPaneAi');
    const apiStatusPill = getShadowElement('#flomoApiStatus');
    const webhookInput = getShadowElement('#flomoWebhookUrl');
    const aiBaseInput = getShadowElement('#aiApiBaseUrl');
    const aiSummaryEnabledCb = getShadowElement('#aiSummaryEnabled');
    const aiSummaryConfigBox = getShadowElement('#aiSummaryConfigBox');
    const promptModeDefaultBtn = getShadowElement('#promptModeDefault');
    const promptModeCustomBtn = getShadowElement('#promptModeCustom');
    const articlePromptBox = getShadowElement('#articlePromptBox');
    const articlePromptInput = getShadowElement('#articlePromptInput');
    const articlePromptCount = getShadowElement('#articlePromptCount');
    const fillDefaultPromptBtn = getShadowElement('#fillDefaultPromptBtn');
    const askEnabledCb = getShadowElement('#askAiEnabled');
    const askConfigBox = getShadowElement('#askAiConfigBox');
    const askUrlInput = getShadowElement('#askAiUrl');
    const askPresetsWrap = getShadowElement('#askAiPresets');

    let articlePromptMode = 'default'; // 'default' | 'custom'

    // 打开设置时将被遮住的记录区置 inert，避免 Tab 键落入底层元素
    const coveredEls = [
        getShadowElement('.sidebar-container')
    ].filter(Boolean);

    function setCoveredInert(on) {
        coveredEls.forEach((el) => { el.inert = on; });
    }

    function switchTab(tabName) {
        const isAi = tabName === 'ai';
        if (tabBasicBtn) {
            tabBasicBtn.classList.toggle('active', !isAi);
            tabBasicBtn.setAttribute('aria-selected', String(!isAi));
        }
        if (tabAiBtn) {
            tabAiBtn.classList.toggle('active', isAi);
            tabAiBtn.setAttribute('aria-selected', String(isAi));
        }
        if (paneBasic) paneBasic.classList.toggle('active', !isAi);
        if (paneAi) paneAi.classList.toggle('active', isAi);
        const body = sheet.querySelector('.settings-sheet-body');
        if (body) body.scrollTop = 0;
    }

    function updateApiStatusBadge() {
        if (!apiStatusPill || !webhookInput) return;
        const filled = !!webhookInput.value.trim();
        apiStatusPill.textContent = filled ? '已连接' : '必填';
        apiStatusPill.classList.toggle('ok', filled);
        apiStatusPill.classList.toggle('todo', !filled);
    }

    function syncPresetHighlight() {
        if (!askPresetsWrap || !askUrlInput) return;
        const cur = askUrlInput.value.trim();
        const A = window.FlomoAskAi;
        const matched = A ? A.matchAskAiPreset(cur) : null;
        askPresetsWrap.querySelectorAll('.preset-pill').forEach((btn) => {
            const btnPreset = A ? A.matchAskAiPreset(btn.dataset.url || '') : null;
            const active = !!(matched && btnPreset && matched.id === btnPreset.id);
            btn.classList.toggle('active', active);
        });
    }

    function updateAiSummaryConfigVisibility() {
        if (!aiSummaryEnabledCb || !aiSummaryConfigBox) return;
        aiSummaryConfigBox.hidden = !aiSummaryEnabledCb.checked;
    }

    function updateArticlePromptCount() {
        if (!articlePromptCount || !articlePromptInput) return;
        articlePromptCount.textContent = articlePromptInput.value.trim().length + ' 字';
    }

    function setArticlePromptMode(mode) {
        articlePromptMode = mode === 'custom' ? 'custom' : 'default';
        const isCustom = articlePromptMode === 'custom';
        if (promptModeDefaultBtn) {
            promptModeDefaultBtn.classList.toggle('active', !isCustom);
            promptModeDefaultBtn.setAttribute('aria-selected', String(!isCustom));
        }
        if (promptModeCustomBtn) {
            promptModeCustomBtn.classList.toggle('active', isCustom);
            promptModeCustomBtn.setAttribute('aria-selected', String(isCustom));
        }
        if (articlePromptBox) articlePromptBox.hidden = !isCustom;
        updateArticlePromptCount();
    }

    function updateAskAiConfigVisibility(tryAutoDerive) {
        if (!askEnabledCb || !askConfigBox) return;
        const on = !!askEnabledCb.checked;
        askConfigBox.hidden = !on;
        // 首次打开开关且网址为空时，按 AI 总结 Base URL 自动推导对应官网 Chat
        if (on && tryAutoDerive && askUrlInput && !askUrlInput.value.trim()) {
            const A = window.FlomoAskAi;
            const derived = A && aiBaseInput ? A.deriveAskAiUrlFromBaseUrl(aiBaseInput.value) : '';
            if (derived) {
                askUrlInput.value = derived;
            }
        }
        syncPresetHighlight();
    }

    // ===== 设置页标签 Chip 控件（支持输入回车添加、×/退格删除、保存时自动收尾未回车文本） =====
    function createSettingChipField(fieldSel, inputSel, emptyPlaceholder) {
        const field = getShadowElement(fieldSel);
        const input = getShadowElement(inputSel);
        let tags = []; // 形如 '#00-input'
        let isComposing = false;

        function render() {
            if (!field || !input) return;
            field.querySelectorAll('.tag-chip').forEach((el) => el.remove());
            tags.forEach((tag) => {
                const chip = document.createElement('span');
                chip.className = 'tag-chip';
                chip.textContent = tag;
                const rm = document.createElement('button');
                rm.type = 'button';
                rm.className = 'tag-chip-remove';
                rm.textContent = '×';
                rm.setAttribute('aria-label', `删除标签 ${tag}`);
                rm.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    tags = tags.filter((t) => t !== tag);
                    render();
                });
                chip.appendChild(rm);
                field.insertBefore(chip, input);
            });
            input.placeholder = tags.length ? '回车继续添加' : emptyPlaceholder;
        }

        // 把输入框当前未回车的文本解析并合并进 chips（供回车和点击保存共用）
        function commitPending() {
            if (!input) return { ok: true };
            const raw = input.value.trim();
            if (!raw) return { ok: true };
            const fmt = window.FlomoNoteFormat;
            if (!fmt) return { ok: false, reason: 'missing-fmt' };
            const parsed = fmt.parseTagInput(raw);
            if (!parsed.ok) {
                return { ok: false, reason: parsed.reason };
            }
            parsed.tags.forEach((tag) => {
                if (tags.indexOf(tag) === -1) tags.push(tag);
            });
            input.value = '';
            render();
            return { ok: true };
        }

        if (field && input) {
            field.addEventListener('click', (e) => {
                if (!e.target.closest('.tag-chip-remove')) input.focus();
            });
            input.addEventListener('compositionstart', () => { isComposing = true; });
            input.addEventListener('compositionend', () => { isComposing = false; });
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    if (isComposing || e.isComposing) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const r = commitPending();
                    if (!r.ok) {
                        showMessage(r.reason === 'missing-fmt' ? '标签校验模块未加载，请刷新页面后重试' : tagErrorMessage(r.reason), 'error');
                    }
                    return;
                }
                if (e.key === 'Backspace' && !input.value && tags.length) {
                    e.preventDefault();
                    tags.pop();
                    render();
                }
            });
        }

        return {
            setFromString(raw) {
                const fmt = window.FlomoNoteFormat;
                if (input) input.value = '';
                if (!raw || !fmt) {
                    tags = [];
                } else {
                    const parsed = fmt.parseTagInput(raw);
                    tags = parsed.ok ? parsed.tags.slice() : [];
                }
                render();
            },
            commitAndSerialize() {
                const r = commitPending();
                if (!r.ok) return { ok: false, reason: r.reason };
                // 存回空格分隔的无 # 标签串：与 v1.1.0/v1.2.0 存储格式 100% 兼容，
                // 且记录页底部预填候选标签时不会出现双 ##
                return {
                    ok: true,
                    value: tags.map((t) => t.replace(/^#/, '')).join(' ')
                };
            }
        };
    }

    const defaultTagField = createSettingChipField(
        '#tagDefaultChipField',
        '#tagDefaultInput',
        '如 00-input，输入后回车添加'
    );
    const candidateTagField = createSettingChipField(
        '#tagCandidateChipField',
        '#tagCandidateInput',
        '如 书摘文摘/网页摘录，回车添加'
    );

    // 普通文本字段 id -> storage key 映射
    const TEXT_FIELD_MAP = [
        { id: '#flomoWebhookUrl', key: FLOMO_WEBHOOK_STORAGE_KEY },
        { id: '#aiApiBaseUrl', key: AI_API_BASE_URL_STORAGE_KEY },
        { id: '#aiModel', key: AI_MODEL_STORAGE_KEY },
        { id: '#aiApiKey', key: AI_API_KEY_STORAGE_KEY },
        { id: '#askAiUrl', key: ASK_AI_URL_STORAGE_KEY }
    ];

    let snapshot = {};

    function fillFromConfig(config) {
        TEXT_FIELD_MAP.forEach(({ id, key }) => {
            const el = getShadowElement(id);
            if (el) el.value = config[key] || '';
        });
        defaultTagField.setFromString(config[TAG_DEFAULT_STORAGE_KEY] || '');
        candidateTagField.setFromString(config[TAG_CANDIDATE_STORAGE_KEY] || '');
        if (aiSummaryEnabledCb) aiSummaryEnabledCb.checked = config[AI_SUMMARY_ENABLED_STORAGE_KEY] !== false;
        const savedPrompt = String(config[AI_ARTICLE_PROMPT_STORAGE_KEY] || '').trim();
        if (articlePromptInput) articlePromptInput.value = savedPrompt;
        setArticlePromptMode(savedPrompt ? 'custom' : 'default');
        updateAiSummaryConfigVisibility();
        if (askEnabledCb) askEnabledCb.checked = !!config[ASK_AI_ENABLED_STORAGE_KEY];
        updateApiStatusBadge();
        updateAskAiConfigVisibility(false);
    }

    async function openSheet(defaultTab) {
        // 已打开时若显式指定了目标 Tab（如切到 ai）则切换 Tab，但不覆盖未保存编辑
        if (sheet.classList.contains('open')) {
            if (defaultTab) switchTab(defaultTab);
            return;
        }
        await migrateLegacyConfig();
        snapshot = await loadConfig();
        TEXT_FIELD_MAP.forEach(({ key }) => {
            snapshot[key] = String(snapshot[key] == null ? '' : snapshot[key]).trim();
        });
        snapshot[TAG_DEFAULT_STORAGE_KEY] = String(snapshot[TAG_DEFAULT_STORAGE_KEY] == null ? '' : snapshot[TAG_DEFAULT_STORAGE_KEY]).trim();
        snapshot[TAG_CANDIDATE_STORAGE_KEY] = String(snapshot[TAG_CANDIDATE_STORAGE_KEY] == null ? '' : snapshot[TAG_CANDIDATE_STORAGE_KEY]).trim();
        snapshot[AI_SUMMARY_ENABLED_STORAGE_KEY] = snapshot[AI_SUMMARY_ENABLED_STORAGE_KEY] !== false;
        snapshot[AI_ARTICLE_PROMPT_STORAGE_KEY] = String(snapshot[AI_ARTICLE_PROMPT_STORAGE_KEY] == null ? '' : snapshot[AI_ARTICLE_PROMPT_STORAGE_KEY]).trim();
        snapshot[ASK_AI_ENABLED_STORAGE_KEY] = !!snapshot[ASK_AI_ENABLED_STORAGE_KEY];

        fillFromConfig(snapshot);
        switchTab(defaultTab || 'basic');
        sheet.classList.add('open');
        setCoveredInert(true);
        sheet.setAttribute('tabindex', '-1');
        sheet.focus({ preventScroll: true });

        syncFeedbackLogOption();

        // 每次打开恢复敏感字段为掩码
        sheet.querySelectorAll('.settings-eye-btn').forEach((btn) => {
            const input = getShadowElement('#' + btn.dataset.eye);
            if (input) input.type = 'password';
            btn.textContent = '显示';
        });
    }

    function closeSheet() {
        sheet.classList.remove('open');
        setCoveredInert(false);
        if (openBtn) openBtn.focus();
    }

    async function saveAll() {
        const values = {};
        TEXT_FIELD_MAP.forEach(({ id, key }) => {
            const el = getShadowElement(id);
            values[key] = el ? el.value.trim() : '';
        });

        // 校验：webhook 前缀
        const webhook = values[FLOMO_WEBHOOK_STORAGE_KEY];
        if (webhook && !webhook.startsWith('https://flomoapp.com/iwh/')) {
            switchTab('basic');
            showMessage('请填写 Flomo 的 incoming webhook 地址（以 https://flomoapp.com/iwh/ 开头）', 'error');
            return;
        }

        // 校验并收尾两个标签 Chip 字段（若用户忘了按回车，自动校验并收入）
        const defRes = defaultTagField.commitAndSerialize();
        if (!defRes.ok) {
            switchTab('basic');
            showMessage(defRes.reason === 'missing-fmt' ? '标签校验模块未加载，请刷新页面后重试' : tagErrorMessage(defRes.reason), 'error');
            return;
        }
        const candRes = candidateTagField.commitAndSerialize();
        if (!candRes.ok) {
            switchTab('basic');
            showMessage(candRes.reason === 'missing-fmt' ? '标签校验模块未加载，请刷新页面后重试' : tagErrorMessage(candRes.reason), 'error');
            return;
        }
        values[TAG_DEFAULT_STORAGE_KEY] = defRes.value;
        values[TAG_CANDIDATE_STORAGE_KEY] = candRes.value;

        // 「AI 总结」开关（默认开启：关则写入 false，开则删 key 回到默认）与文章自定义提示词（留空或选「默认」= 删 key）
        const aiSummaryEnabled = !aiSummaryEnabledCb || !!aiSummaryEnabledCb.checked;
        values[AI_SUMMARY_ENABLED_STORAGE_KEY] = aiSummaryEnabled;
        const customArticlePrompt = (articlePromptMode === 'custom' && articlePromptInput)
            ? articlePromptInput.value.trim()
            : '';
        values[AI_ARTICLE_PROMPT_STORAGE_KEY] = customArticlePrompt;

        // 校验：「去问 AI」开启时模型官网地址必须合法
        const askEnabled = !!(askEnabledCb && askEnabledCb.checked);
        values[ASK_AI_ENABLED_STORAGE_KEY] = askEnabled;
        if (askEnabled) {
            const A = window.FlomoAskAi;
            const check = A ? A.validateAskAiUrl(values[ASK_AI_URL_STORAGE_KEY]) : { ok: !!values[ASK_AI_URL_STORAGE_KEY] };
            if (!check.ok) {
                switchTab('ai');
                showMessage('请填写有效的模型官网地址（以 https:// 或 http:// 开头）', 'error');
                if (askUrlInput) askUrlInput.focus();
                return;
            }
            if (check.url) values[ASK_AI_URL_STORAGE_KEY] = check.url;
        }

        // 空值 = 删除配置
        const toSet = {};
        const toRemove = [];
        [
            FLOMO_WEBHOOK_STORAGE_KEY,
            AI_API_BASE_URL_STORAGE_KEY,
            AI_MODEL_STORAGE_KEY,
            AI_API_KEY_STORAGE_KEY,
            AI_ARTICLE_PROMPT_STORAGE_KEY,
            TAG_DEFAULT_STORAGE_KEY,
            TAG_CANDIDATE_STORAGE_KEY,
            ASK_AI_URL_STORAGE_KEY
        ].forEach((key) => {
            if (values[key]) toSet[key] = values[key];
            else toRemove.push(key);
        });
        if (!aiSummaryEnabled) toSet[AI_SUMMARY_ENABLED_STORAGE_KEY] = false;
        else toRemove.push(AI_SUMMARY_ENABLED_STORAGE_KEY);
        if (askEnabled) toSet[ASK_AI_ENABLED_STORAGE_KEY] = true;
        else toRemove.push(ASK_AI_ENABLED_STORAGE_KEY);

        try {
            const storageError = await new Promise((resolve) => {
                const writeNew = () => {
                    if (!Object.keys(toSet).length) return resolve(null);
                    chrome.storage.local.set(toSet, () => {
                        const err = chrome.runtime.lastError;
                        resolve(err ? '写入配置失败：' + err.message : null);
                    });
                };
                if (toRemove.length) {
                    chrome.storage.local.remove(toRemove, () => {
                        const err = chrome.runtime.lastError;
                        if (err) return resolve('删除旧配置失败：' + err.message);
                        writeNew();
                    });
                } else {
                    writeNew();
                }
            });
            if (storageError) {
                showMessage(storageError, 'error');
                return;
            }
        } catch (e) {
            reportExtensionError(e, '保存失败');
            return;
        }

        snapshot = { ...values };
        closeSheet();
        showMessage('设置已保存', 'success');
    }

    if (openBtn) {
        openBtn.addEventListener('click', () => {
            openSheet('basic').catch((e) => reportExtensionError(e, '打开设置失败'));
        });
    }
    if (closeBtn) closeBtn.addEventListener('click', closeSheet);
    if (cancelBtn) cancelBtn.addEventListener('click', closeSheet);
    if (saveBtn) saveBtn.addEventListener('click', saveAll);

    if (tabBasicBtn) tabBasicBtn.addEventListener('click', () => switchTab('basic'));
    if (tabAiBtn) tabAiBtn.addEventListener('click', () => switchTab('ai'));
    if (webhookInput) webhookInput.addEventListener('input', updateApiStatusBadge);

    if (aiSummaryEnabledCb) {
        aiSummaryEnabledCb.addEventListener('change', updateAiSummaryConfigVisibility);
    }
    if (promptModeDefaultBtn) {
        promptModeDefaultBtn.addEventListener('click', () => setArticlePromptMode('default'));
    }
    if (promptModeCustomBtn) {
        promptModeCustomBtn.addEventListener('click', () => {
            setArticlePromptMode('custom');
            if (articlePromptInput) articlePromptInput.focus();
        });
    }
    if (articlePromptInput) {
        articlePromptInput.addEventListener('input', updateArticlePromptCount);
    }
    if (fillDefaultPromptBtn) {
        fillDefaultPromptBtn.addEventListener('click', () => {
            if (!articlePromptInput) return;
            const P = window.FlomoArticlePrompt;
            articlePromptInput.value = (P && P.DEFAULT_ARTICLE_SYSTEM_PROMPT) ? P.DEFAULT_ARTICLE_SYSTEM_PROMPT : SYSTEM_PROMPT;
            updateArticlePromptCount();
            articlePromptInput.focus();
        });
    }

    if (askEnabledCb) {
        askEnabledCb.addEventListener('change', () => updateAskAiConfigVisibility(true));
    }
    if (askUrlInput) {
        askUrlInput.addEventListener('input', syncPresetHighlight);
    }
    if (askPresetsWrap) {
        askPresetsWrap.querySelectorAll('.preset-pill').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (askUrlInput) {
                    askUrlInput.value = btn.dataset.url || '';
                    syncPresetHighlight();
                }
            });
        });
    }

    sheet.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        closeSheet();
    });

    // 眼睛按钮：切换 password / text
    sheet.querySelectorAll('.settings-eye-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            const input = getShadowElement('#' + btn.dataset.eye);
            if (!input) return;
            const showing = input.type === 'text';
            input.type = showing ? 'password' : 'text';
            btn.textContent = showing ? '显示' : '隐藏';
            const len = input.value.length;
            try { input.setSelectionRange(len, len); } catch (e) {}
        });
    });

    const getApiLink = getShadowElement('#getApiLink');
    if (getApiLink) {
        getApiLink.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            window.open('https://v.flomoapp.com/mine?source=incoming_webhook', '_blank', 'noopener,noreferrer');
        });
    }

    return { openSheet, closeSheet };
}

// ========== 侧边栏标签 chips ==========
// chips 是提交时的唯一事实：用户删掉某个规则标签，本次就不发它。
// 规则标签只在两个时机进入 chips：初始化、以及标题/链接在"都空 ↔ 有内容"之间切换。
let tagChips = [];            // 当前 chips，元素形如 '#00-input'
let ruleRuleTags = [];        // 上一轮的"全部规则标签"（默认 + 摘录），用于本轮做增删 diff
// 用户本次显式删掉的规则标签：refreshTagChips 不得再自动补回，
// 否则"删掉 chip → 改标题触发状态翻转 → 标签复活"，用户会认为删不掉
let suppressedRuleTags = [];
let tagConfig = { always: '', excerpt: '' };

// 读取标签配置到内存
// 配置非法只告警一次，避免每次打开侧边栏都弹
let tagConfigWarned = false;

async function loadTagConfig() {
    const stored = await new Promise((resolve) => {
        chrome.storage.local.get([TAG_DEFAULT_STORAGE_KEY, TAG_CANDIDATE_STORAGE_KEY], resolve);
    });
    // ⚠️ 这里绝不能用 '|| 默认值' 兜底：用户主动清空标签后必须显示为空，
    // 否则 TAGS_SEEDED 的一次性播种设计就白做了（清空 → 又冒回旧值）。
    tagConfig = {
        def: stored[TAG_DEFAULT_STORAGE_KEY] || '',
        cand: stored[TAG_CANDIDATE_STORAGE_KEY] || ''
    };

    // deriveDefaultTags 对非法配置是"整行静默丢弃"（一个 31 字的坏 token 会让 #00-input 也一起没），
    // 所以这里必须主动校验并告警，否则用户会遇到"笔记一条标签都没有"且毫无提示。
    // 兜底：note-format.js 理论上一定先注入，缺失时不校验也不报错，避免打断侧边栏初始化。
    if (!tagConfigWarned && window.FlomoNoteFormat) {
        const fmt = window.FlomoNoteFormat;
        for (const value of [tagConfig.def, tagConfig.cand]) {
            const r = fmt.parseTagInput(value);
            if (!r.ok) {
                tagConfigWarned = true;
                showMessage('标签设置有问题：' + tagErrorMessage(r.reason) + '，请在设置中修正', 'error');
                break;
            }
        }
    }
}

// 渲染 chips：一律 createElement + textContent，不用 innerHTML 拼字符串
// （标签内容来自用户输入，拼 HTML 会被当成标记解析）
function renderTagChips() {
    const wrap = getShadowElement('#tagChips');
    if (!wrap) return;
    wrap.innerHTML = trustedHtml('');
    tagChips.forEach((tag) => {
        const chip = document.createElement('span');
        chip.className = 'tag-chip';
        chip.textContent = tag;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tag-chip-remove';
        btn.textContent = '×';
        btn.title = '本次不添加此标签';
        btn.setAttribute('aria-label', `移除标签 ${tag}`);
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            // 删的是规则标签（配置派生出来的）就记下来，本次会话内不再自动补回；
            // 手动追加的标签不需要登记——它本来就不会被规则重新加回来
            if (ruleRuleTags.indexOf(tag) !== -1 && suppressedRuleTags.indexOf(tag) === -1) {
                suppressedRuleTags.push(tag);
            }
            tagChips = tagChips.filter((t) => t !== tag);
            renderTagChips();
        });
        chip.appendChild(btn);
        wrap.appendChild(chip);
    });
}

// 按配置重算"默认标签"并并入 chips；手动追加的标签必须保留
// 调用时机：初始化、配置变更
function refreshTagChips() {
    const fmt = window.FlomoNoteFormat;
    if (!fmt) return;   // 注入顺序异常时不要因为刷新 chips 就抛错

    const nextRuleTags = fmt.deriveDefaultTags(tagConfig.def);

    // 1. 移除"上一轮的默认标签"中本轮已不该存在的
    //    （用户在设置里清空/改掉默认标签后，旧 chip 必须消失，否则下一条笔记仍会发出它）
    ruleRuleTags.forEach((t) => {
        if (nextRuleTags.indexOf(t) === -1) {
            tagChips = tagChips.filter((x) => x !== t);
        }
    });

    // 2. 本轮真正生效的默认标签 = 配置推导出来的 - 用户本次显式删掉的
    const effectiveRuleTags = nextRuleTags.filter((t) => suppressedRuleTags.indexOf(t) === -1);
    effectiveRuleTags.forEach((t) => {
        if (tagChips.indexOf(t) === -1) tagChips.push(t);
    });

    // 3. 重排：默认标签在前，手动追加的保持相对顺序在后
    const manual = tagChips.filter((t) => effectiveRuleTags.indexOf(t) === -1);
    tagChips = effectiveRuleTags.concat(manual);

    ruleRuleTags = nextRuleTags.slice();
    renderTagChips();
}

// 提交成功后重置：默认标签重新加回，候选标签重新预填
function resetTagChips() {
    ruleRuleTags = [];
    suppressedRuleTags = [];
    tagChips = [];
    refreshTagChips();
    fillCandidateInput(true);
}

// 把「候选标签」预填到输入框：用户直接按回车即可加进去。
// force=false 时只填空输入框，避免覆盖用户正在输入的内容。
function fillCandidateInput(force) {
    const input = getShadowElement('#tagInput');
    if (!input) return;
    if (!force && input.value.trim()) return;
    input.value = (tagConfig && tagConfig.cand) ? tagConfig.cand : '';
}

function setupTagChips() {
    const input = getShadowElement('#tagInput');
    if (!input) return;

    // 输入法守卫：中文输入法下按回车是"选词"，不是"提交标签"。
    // 不判断 isComposing 会让用户选个词就凭空多出一个标签。
    let isComposing = false;
    input.addEventListener('compositionstart', () => { isComposing = true; });
    input.addEventListener('compositionend', () => { isComposing = false; });

    input.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        if (isComposing || e.isComposing) return;   // 选词中，交给输入法
        e.preventDefault();
        e.stopPropagation();

        const raw = input.value.trim();
        if (!raw) return;

        const fmt = window.FlomoNoteFormat;
        if (!fmt) {
            showMessage('标签校验模块未加载，请刷新页面后重试', 'error');
            return;
        }
        // 统一走 parseTagInput：分隔符策略、归一化、"全有或全无"的语义都在模块内定义。
        // 调用侧不要再自行切分，否则设置面板与 chips 的行为会随正则分叉。
        const parsed = fmt.parseTagInput(raw);
        if (!parsed.ok) {
            showMessage(tagErrorMessage(parsed.reason), 'error');
            return;   // 保留输入内容，方便用户修正
        }
        for (const tag of parsed.tags) {
            if (tagChips.indexOf(tag) !== -1) {
                showMessage('这个标签已经有了：' + tag, 'error');
                continue;   // 重复的跳过，其余继续加
            }
            tagChips.push(tag);
        }
        input.value = '';
        renderTagChips();
    });

    // 打开侧边栏时按配置初始化：先铺默认标签，再把候选标签预填进输入框
    loadTagConfig().then(() => {
        resetTagChips();          // 内部会 fillCandidateInput(true)
        // 配置变更（设置面板保存后）时同步 chips 与候选预填
        // 注：标题/链接不再影响标签——摘录条件标签的模型已被「候选标签」取代
    });
}

// 实时采集当前页面标题与链接（适配 YouTube/B站 等 SPA 切视频场景，并去掉通知计数前缀如 "(3) "）
function captureLivePageMeta() {
    const rawTitle = (document.title || '').trim().replace(/^\(\d+\)\s*/, '');
    return {
        title: rawTitle,
        url: window.location.href,
        capturedAt: Date.now()
    };
}

// ========== 顶部合并来源条（折叠预览 + 展开编辑 + ×/↺ 原地切换） ==========
let sourceCardApi = null;

function setupSourceCard() {
    const card = getShadowElement('#sourceCard');
    const toggle = getShadowElement('#sourceToggle');
    const titleTextEl = getShadowElement('#sourceTitleText');
    const urlTextEl = getShadowElement('#sourceUrlText');
    const actionBtn = getShadowElement('#sourceActionBtn');
    const titleInput = getShadowElement('#title');
    const linkInput = getShadowElement('#link');
    if (!card || !titleInput || !linkInput) return null;

    function formatTitleValue(raw) {
        const t = (raw || '').trim();
        return t ? `《${t}》` : '';
    }

    function renderSourceBar() {
        const tVal = titleInput.value.trim();
        const uVal = linkInput.value.trim();
        const isEmpty = !tVal && !uVal;

        if (isEmpty) {
            if (titleTextEl) {
                titleTextEl.textContent = '无来源';
                titleTextEl.classList.add('empty');
            }
            if (urlTextEl) {
                urlTextEl.textContent = '';
                urlTextEl.hidden = true;
            }
            if (actionBtn) {
                actionBtn.textContent = '↺';
                actionBtn.classList.add('refill');
                actionBtn.setAttribute('data-tip', '回填当前页');
                actionBtn.setAttribute('aria-label', '回填当前页');
            }
        } else {
            if (titleTextEl) {
                const displayTitle = tVal.replace(/^《|》$/g, '').trim();
                titleTextEl.textContent = displayTitle || '无标题';
                titleTextEl.classList.remove('empty');
            }
            if (urlTextEl) {
                urlTextEl.textContent = uVal.replace(/^https?:\/\/(www\.)?/, '');
                urlTextEl.hidden = !uVal;
            }
            if (actionBtn) {
                actionBtn.textContent = '×';
                actionBtn.classList.remove('refill');
                actionBtn.setAttribute('data-tip', '清空来源');
                actionBtn.setAttribute('aria-label', '清空来源');
            }
        }
    }

    // SPA 导航检测：若页面 URL 已切换，且用户未手改过之前的标题/链接，自动刷新为最新视频/页面
    function syncIfNavigated() {
        const prev = window.flomoPageMeta;
        const live = captureLivePageMeta();
        if (!prev || prev.url === live.url) return;

        const prevAutoTitle = formatTitleValue(prev.title);
        const prevAutoUrl = prev.url || '';
        const curTitle = titleInput.value.trim();
        const curUrl = linkInput.value.trim();
        const untouched = (curTitle === prevAutoTitle && curUrl === prevAutoUrl);

        window.flomoPageMeta = live;
        if (untouched) {
            titleInput.value = formatTitleValue(live.title);
            linkInput.value = live.url;
            smoothResizeTextarea(titleInput);
            smoothResizeTextarea(linkInput);
            renderSourceBar();
        }
    }

    if (toggle) {
        toggle.addEventListener('click', (e) => {
            if (e.target.closest('#sourceActionBtn')) return;
            card.classList.toggle('expanded');
        });
    }

    if (actionBtn) {
        actionBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const isEmpty = !titleInput.value.trim() && !linkInput.value.trim();
            if (isEmpty) {
                // 回填始终采集当前实时页面标题与链接（适配 YouTube/B站 切视频）
                const live = captureLivePageMeta();
                window.flomoPageMeta = live;
                titleInput.value = formatTitleValue(live.title);
                linkInput.value = live.url;
                smoothResizeTextarea(titleInput);
                smoothResizeTextarea(linkInput);
                showMessage('已回填当前页', 'success');
            } else {
                titleInput.value = '';
                linkInput.value = '';
                card.classList.remove('expanded');
                smoothResizeTextarea(titleInput);
                smoothResizeTextarea(linkInput);
                showMessage('已清空来源', 'success');
            }
            renderSourceBar();
        });
    }

    titleInput.addEventListener('input', renderSourceBar);
    linkInput.addEventListener('input', renderSourceBar);
    renderSourceBar();

    sourceCardApi = { renderSourceBar, syncIfNavigated };
    return sourceCardApi;
}

// ========== 「AI 总结」按钮开关同步 ==========
// 未配置该 key 时默认开启（兼容老用户 + 新用户可发现）；关闭后隐藏整个 Split Pill（含视频/文章胶囊）。
async function loadAiSummaryToggleConfig() {
    const stored = await new Promise((resolve) => {
        chrome.storage.local.get([AI_SUMMARY_ENABLED_STORAGE_KEY], resolve);
    });
    const enabled = stored[AI_SUMMARY_ENABLED_STORAGE_KEY] !== false;
    const pill = getShadowElement('#summarySplitPill');
    if (pill) pill.hidden = !enabled;
}

// ========== 「去问 AI」按钮 ==========
let askAiConfig = { enabled: false, url: '' };

async function loadAskAiConfig() {
    const stored = await new Promise((resolve) => {
        chrome.storage.local.get([ASK_AI_ENABLED_STORAGE_KEY, ASK_AI_URL_STORAGE_KEY], resolve);
    });
    askAiConfig = {
        enabled: !!stored[ASK_AI_ENABLED_STORAGE_KEY],
        url: String(stored[ASK_AI_URL_STORAGE_KEY] || '').trim()
    };
    const btn = getShadowElement('#askAiBtn');
    if (btn) btn.hidden = !askAiConfig.enabled;
}

function setupAskAiButton() {
    const btn = getShadowElement('#askAiBtn');
    if (!btn) return;

    loadAskAiConfig();

    btn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();

        const A = window.FlomoAskAi;
        const checked = A ? A.validateAskAiUrl(askAiConfig.url) : { ok: !!askAiConfig.url, url: askAiConfig.url };
        if (!checked.ok) {
            showMessage('请先在设置中填写模型官网地址', 'error');
            if (settingsSheetApi) {
                settingsSheetApi.openSheet('ai').then(() => {
                    const inp = getShadowElement('#askAiUrl');
                    if (inp) setTimeout(() => inp.focus(), 100);
                }).catch(() => {});
            }
            return;
        }

        const linkEl = getShadowElement('#link');
        const pageUrl = (linkEl && linkEl.value.trim()) || window.location.href;
        const prompt = A ? A.buildAskAiPrompt(pageUrl) : `阅读这篇文章 ${pageUrl}\n回答我的几个问题：`;
        if (!prompt) {
            showMessage('当前页面缺少有效链接', 'error');
            return;
        }

        // 自定义站点：趁当前点击手势还在，先写入剪贴板作为直接粘贴兜底
        const isPreset = !!(A && A.matchAskAiPreset(checked.url));
        if (!isPreset) {
            try { await navigator.clipboard.writeText(prompt); } catch (err) {}
        }

        chrome.runtime.sendMessage(
            { action: 'askAiInTab', targetUrl: checked.url, prompt: prompt },
            async (resp) => {
                if (chrome.runtime.lastError || !resp || !resp.ok) {
                    const errText = (resp && resp.error) || (chrome.runtime.lastError && chrome.runtime.lastError.message) || '跳转失败';
                    showMessage('去问 AI 失败：' + errText, 'error');
                    return;
                }
                if (resp.mode === 'clipboard-fallback' && isPreset) {
                    try { await navigator.clipboard.writeText(prompt); } catch (err) {}
                }
            }
        );
    });
}

// ========== 提交反馈 ==========
// 通过后台打开 mailto：content script 里直接改 location.href 会被页面 CSP /
// 协议处理器拦截，表现为"点了没反应"。后台 chrome.tabs.create 更可靠。
// 反馈可附带"诊断日志"：日志是本地生成的 txt，需用户手动拖进邮件附件
// （mailto 协议不支持附件）。无诊断记录时退化为原来的空白模板。
function buildMailtoUrl(diagBrief) {
    const manifest = chrome.runtime.getManifest();
    const subject = `[flomo 随记 反馈] v${manifest.version}`;
    const body = [
        '问题描述：',
        '',
        '',
        '复现步骤：',
        '1. ',
        '2. ',
        '',
        '---',
        `扩展版本：${manifest.version}`,
        `浏览器：${navigator.userAgent}`,
        // 页面地址做过脱敏；redactUrl 自身有 try/catch 兜底，
        // 特殊页面（about:blank / chrome://）不会让"提交反馈"整个失败
        `页面：${redactUrl(window.location.href)}`,
        diagBrief || ''
    ].filter(Boolean).join('\n');
    return `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function openMailto(url) {
    chrome.runtime.sendMessage({ action: 'openMailto', url }, (resp) => {
        // 注意：resp.ok 只表示标签页已创建，不代表邮件客户端已唤起，
        // 所以不要提示"已打开邮件客户端"。真正的兜底是下面的"复制邮箱"。
        if (chrome.runtime.lastError || !resp || !resp.ok) {
            showMessage('打开邮件客户端失败，可直接发送到 ' + FEEDBACK_EMAIL, 'error');
        }
    });
}

const GITHUB_ISSUES_URL = 'https://github.com/orange-spks/flomo_tool/issues';

// 按当前页是否存在 AI 诊断记录同步「下载 AI 日志」选项行显隐
function syncFeedbackLogOption() {
    const logRow = getShadowElement('#feedbackLogRow');
    const logToggle = getShadowElement('#feedbackLogToggle');
    if (!logRow) return;
    const hasLog = !!lastDiagnostics;
    logRow.hidden = !hasLog;
    if (hasLog && logToggle) {
        logToggle.checked = true;
    }
}

function setupFeedback() {
    const ghBtn = getShadowElement('#githubFeedbackBtn');
    const mailBtn = getShadowElement('#feedbackBtn');
    const copyEl = getShadowElement('#copyEmail');
    const logToggle = getShadowElement('#feedbackLogToggle');

    if (ghBtn) {
        ghBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            window.open(GITHUB_ISSUES_URL, '_blank', 'noopener,noreferrer');
        });
    }

    if (mailBtn) {
        mailBtn.addEventListener('click', (e) => {
            // 点到邮箱或复制图标时只做复制，不唤起邮件客户端
            if (e.target.closest('#copyEmail')) return;
            e.preventDefault();
            e.stopPropagation();

            const attachLog = !!(lastDiagnostics && logToggle && logToggle.checked);
            if (!attachLog) {
                openMailto(buildMailtoUrl(''));
                return;
            }

            const name = diagnosticsFileName();
            lastDiagnostics.fileName = name;
            const text = buildDiagnosticsText(lastDiagnostics);
            const ok = downloadTextFile(name, text);

            if (ok) {
                showMessage('已请求下载日志，请把它拖进邮件附件', 'success');
                openMailto(buildMailtoUrl(buildDiagnosticsBrief(lastDiagnostics)));
            } else {
                showMessage('日志生成失败，请直接描述问题现象', 'error');
                openMailto(buildMailtoUrl('（日志生成失败）'));
            }
        });
    }

    // 兜底：点击邮箱或复制图标复制地址
    if (copyEl) {
        const doCopy = (e) => {
            e.preventDefault();
            e.stopPropagation();
            navigator.clipboard.writeText(FEEDBACK_EMAIL).then(
                () => showMessage('邮箱地址已复制', 'success'),
                () => showMessage('复制失败，请手动复制 ' + FEEDBACK_EMAIL, 'error')
            );
        };
        copyEl.addEventListener('click', doCopy);
        copyEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') doCopy(e);
        });
    }

    syncFeedbackLogOption();
}

// 配置变更后同步内存与 UI：设置面板与 chips 分处两个视图，没有这个监听就会出现"改完没生效"。
// 模块级只注册一次；回调里才读 TAG_* 常量，因此不受下方常量声明位置影响。
chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[TAG_DEFAULT_STORAGE_KEY] || changes[TAG_CANDIDATE_STORAGE_KEY]) {
        loadTagConfig().then(() => {
            refreshTagChips();
            // 只填空输入框：用户可能正在手打标签，别覆盖
            fillCandidateInput(false);
        });
    }
    if (changes[ASK_AI_ENABLED_STORAGE_KEY] || changes[ASK_AI_URL_STORAGE_KEY]) {
        loadAskAiConfig();
    }
    if (changes[AI_SUMMARY_ENABLED_STORAGE_KEY]) {
        loadAiSummaryToggleConfig();
    }
});

// 初始化侧边栏功能
// ========== 视频字幕总结：状态与辅助 ==========
// 来源是 per-sidebar 的临时状态，不落 chrome.storage：下次打开侧边栏按页面重新判定。
// 不在非视频页显示任何额外控件——match() 未命中时该功能完全不存在。
let summarySource = 'article';           // 'video' | 'article'
let activeTranscriptProviderId = null;   // null 表示当前页不是已支持的视频页
let transcriptCache = null;              // { key, value }：同一次打开内不重复抓字幕
// 进行中的总结任务。关闭侧边栏**不再中断任务**：只要页面还开着，content script
// 和后台 fetch 都继续跑；重开侧边栏时按 progressText 恢复按钮状态。
// 想停止的话，总结进行中再点一次「AI总结」按钮即可（此时它是取消入口）。
let activeSummaryTask = null;            // { controller, done, progressText, startedUrl }
let pendingSummaryNotice = null;         // 侧边栏隐藏期间任务结束时，重开后补弹的 toast
// 上一次「AI 生成」后摘要框里的文本（渲染后的 innerText，不是模型原文）。
// 用途：抓字幕失败时判断摘要框里是「用户新粘的内容」还是「上一轮摘要的残留」。
// 不能用字符数阈值：用户可能只粘一小段字幕，也会被 500 字门槛误拒（真机踩过）。
let lastRenderedSummaryText = '';

// ========== 后台总结的状态恢复 ==========
// 侧边栏只是 display:none，DOM 与事件监听器都还在：任务继续跑、结果照常写回隐藏的摘要框，
// 重开侧边栏即可看到。真正需要处理的只有「按钮文案」和「用户看不到的 toast」。

function isSidebarVisible() {
    const sb = getSidebar();
    return !!sb && sb.style.display !== 'none';
}

// 侧边栏可见就立刻弹；不可见则存起来，等重开时补弹一次
function notifySummary(text, type, duration) {
    if (isSidebarVisible()) {
        showMessage(text, type, duration);
    } else {
        pendingSummaryNotice = { text: text, type: type, duration: duration };
    }
}

function flushPendingNotice() {
    if (!pendingSummaryNotice) return;
    const n = pendingSummaryNotice;
    pendingSummaryNotice = null;
    showMessage(n.text, n.type, n.duration);
}

// 统一改按钮文案 + 同步到 task.progressText（重开侧边栏时据此恢复）
function setSummaryProgress(task, text) {
    task.progressText = text;
    const btn = getShadowElement('#aiSummaryBtn');
    const pill = getShadowElement('#summarySplitPill');
    if (pill) pill.classList.add('loading');
    if (!btn) return;
    btn.textContent = '● ' + text;
    // setupTooltips 在侧边栏创建时绑定 [data-tip] 监听，运行时改属性即可生效
    btn.setAttribute('data-tip', '点击取消这次总结');
    btn.setAttribute('aria-label', '点击取消这次总结');
}

function resetSummaryButton() {
    const btn = getShadowElement('#aiSummaryBtn');
    const pill = getShadowElement('#summarySplitPill');
    if (pill) pill.classList.remove('loading');
    if (!btn) return;
    btn.disabled = false;
    btn.textContent = '✦ AI总结';
    btn.setAttribute('data-tip', '');
    btn.setAttribute('aria-label', 'AI总结');
}

// 每次重新打开侧边栏时调用：任务还在跑就恢复进度，否则补弹一次结束提示
function restoreSummaryUi() {
    const task = activeSummaryTask;
    if (task && !task.done) {
        const btn = getShadowElement('#aiSummaryBtn');
        if (btn) {
            btn.disabled = false;   // 保持可点：此时点击 = 取消
            setSummaryProgress(task, task.progressText);
        }
        return;
    }
    flushPendingNotice();
}

// 把 reportExtensionError 的文案逻辑抽出来，供「隐藏期间失败」走缓冲通道
function summaryErrorNotice(err, prefix) {
    if (isExtensionContextInvalid(err)) {
        return { text: '插件已更新或重载，请刷新页面后再使用', type: 'error' };
    }
    const detail = (err && err.message) ? '：' + err.message : '';
    return { text: (prefix || '操作失败') + detail, type: 'error' };
}

function isAbortError(error) {
    return !!error && (error.name === 'AbortError' || error.code === 20);
}

function createAbortError() {
    try {
        return new DOMException('已取消', 'AbortError');
    } catch (e) {
        const err = new Error('已取消');
        err.name = 'AbortError';
        return err;
    }
}

function getTranscriptProvider() {
    const T = window.FlomoTranscript;
    if (!T || typeof T.getProvider !== 'function') return null;
    return T.getProvider(window.location.href);
}

// 视频页默认按字幕总结；用户手动切到"文章"后，本次打开内保持用户的选择。
// reset=true 用在每次重新打开侧边栏时（设计文档 §3.4 的状态生命周期）。
function syncSummarySource(reset) {
    const provider = getTranscriptProvider();
    const nextId = provider ? provider.id : null;

    if (reset || nextId !== activeTranscriptProviderId) {
        activeTranscriptProviderId = nextId;
        summarySource = nextId ? 'video' : 'article';
        transcriptCache = null;
    }
    updateSourceChip();
}

function updateSourceChip() {
    const chip = getShadowElement('#summarySourceChip');
    if (!chip) return;

    const isVideoPage = !!activeTranscriptProviderId;
    chip.hidden = !isVideoPage;
    if (!isVideoPage) return;

    const isVideo = summarySource === 'video';
    chip.textContent = isVideo ? '视频' : '文章';
    const tip = isVideo
        ? '当前总结视频，点击切换为文章'
        : '当前总结文章，点击切换为视频';
    // data-tip 供自绘 tooltip（setupTooltips 在创建时已绑定监听，事件触发时才读属性）。
    // 不再设置 title：否则悬停 1s 后原生 tooltip 会与自绘的叠在一起。
    chip.setAttribute('data-tip', tip);
    chip.setAttribute('aria-label', tip);
}

function updateSummarySourceNote(source, isManual) {
    // 非视频页不显示任何"来源"字样，保证普通网页的体验与 v1.1.0 完全一致
    if (!activeTranscriptProviderId) {
        hideSummarySourceNote();
        return;
    }
    const note = getShadowElement('#summarySourceNote');
    if (!note) return;
    if (isManual) {
        note.textContent = '粘贴内容总结';
    } else {
        note.textContent = source === 'video' ? '字幕总结' : '页面总结';
    }
    note.hidden = false;
}

function hideSummarySourceNote() {
    const note = getShadowElement('#summarySourceNote');
    if (!note) return;
    note.hidden = true;
    note.textContent = '';
}

// 读取摘要框里已有的文字：字幕抓取失败时，用户可以先把它粘进来再点一次 AI总结
function getPastedTranscript() {
    const editor = getShadowElement('#summary');
    if (!editor) return '';
    return (editor.innerText || editor.textContent || '').trim();
}

// 判断摘要框里是不是「用户新放进来的内容」。
// 旧实现要求 ≥500 字或 ≥3 行时间戳，结果用户按提示粘了一小段字幕仍被拒，
// 提示与实际行为自相矛盾。现在只排除一种情况：内容恰好等于上一轮 AI 生成的摘要
// （那只是残留，不是用户新粘的）。只要用户改过/粘过任何非空内容，就按它总结。
function shouldUsePastedTranscript(text) {
    if (!text) return false;
    return text !== lastRenderedSummaryText;
}

// 把"粘贴进来的字幕"包装成与适配器同形的结果。
// 带时间戳的粘贴内容会解析成 segments，从而保留要点跳转能力。
function buildManualVideo(text) {
    const provider = getTranscriptProvider();
    let meta = null;
    try {
        meta = provider && typeof provider.getMeta === 'function' ? provider.getMeta() : null;
    } catch (e) {
        meta = null;
    }
    const T = window.FlomoTranscript;
    const segments = T && typeof T.parseTimestampedText === 'function'
        ? T.parseTimestampedText(text)
        : [];

    return {
        text: text,
        segments: segments,
        lang: '',
        trackKind: 'unknown',
        durationSec: meta ? meta.durationSec : null,
        info: meta ? meta.videoInfo : null,
        manual: true
    };
}

function transcriptFailureMessage(providerId, reason) {
    // 必须写清「粘贴后要再点一次」与「会按粘贴内容总结」：
    // 用户按提示粘了却仍失败，多半是没意识到要点第二次（或旧版有长度门槛）。
    const hint = '可把字幕粘贴到摘要框，再点一次 AI总结（会按粘贴内容总结）';
    if (providerId === 'youtube') {
        // 轨道元数据为空是确定的 no-caption；其余（如片头广告期/风控拦截）提示先开 CC 重试或手动粘贴
        if (reason === 'no-caption') {
            return '未获取到字幕（该视频没有可用字幕）。' + hint;
        }
        return '暂未获取到 YouTube 字幕（可先开启视频 CC 字幕后重试，或把字幕粘贴到摘要框再点一次 AI总结）';
    }
    if (reason === 'not-logged-in') {
        return '未获取到字幕（未登录）。' + hint;
    }
    if (reason === 'no-caption') {
        // 区分"没登录"和"真的没有文本轨"：画面里烧录的字幕属于视频像素，
        // 接口拿不到；不做 OCR/语音转写时只能明确告诉用户，避免被当成抓取失败。
        return '该视频没有可提取的字幕（画面里烧录的字幕无法读取）。' + hint;
    }
    if (reason === 'parse') {
        return '字幕解析失败。' + hint;
    }
    return '字幕获取失败（网络异常）。' + hint;
}

// 抓字幕：同一次侧边栏打开内按 cacheKey 复用，避免用户连点两次就打两遍接口。
async function getVideoTranscript(provider, signal) {
    let meta = null;
    try {
        meta = typeof provider.getMeta === 'function' ? provider.getMeta() : null;
    } catch (e) {
        meta = null;
    }
    const key = provider.id + ':' + ((meta && meta.cacheKey) || window.location.href);

    if (transcriptCache && transcriptCache.key === key) return transcriptCache.value;

    const result = await provider.fetch(signal);
    if (!result || !result.ok) {
        const reason = (result && result.reason) || 'network';
        if (reason === 'aborted') throw createAbortError();
        // detail 只在控制台留痕：既方便排查，又不把技术细节塞进用户 toast
        console.warn('[Flomo] 字幕获取失败:', provider.id, reason, (result && result.detail) || '');
        const err = new Error(transcriptFailureMessage(provider.id, reason));
        err.transcriptReason = reason;
        err.transcriptProvider = provider.id;
        throw err;
    }

    transcriptCache = { key: key, value: result };
    return result;
}

// 模型输出不可信：一律先转义再拼 DOM，避免字幕里混进的 HTML 被当成标签执行
function escapeHtml(text) {
    return String(text == null ? '' : text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// 当前标签页已经在看同一个视频时，直接把播放器拨到对应秒数。
// content script 与页面共享 DOM，<video> 的 currentTime 可直接写——
// 不需要 main world 注入播放器 API，也不用重载页面/新开标签页。
function seekVideoOnPage(tSec) {
    const videos = Array.from(document.querySelectorAll('video'));
    if (!videos.length) return false;
    // 页面上可能还有广告/推荐位的小视频，选时长最长的那个当主播放器
    const v = videos.sort((a, b) => (Number(b.duration) || 0) - (Number(a.duration) || 0))[0];
    const duration = Number(v && v.duration);
    if (!v || !Number.isFinite(duration) || duration <= 0) return false;
    const target = Math.min(tSec, Math.max(0, duration - 0.5));
    try {
        v.currentTime = target;
        return Math.abs(Number(v.currentTime) - target) < 3;
    } catch (e) {
        return false;
    }
}

// 摘要渲染：把 Markdown 块结构（普通段落、无序列表 - / * / •、有序列表 1.）转为真实 HTML，
// 让侧边栏内直接展示圆点列表与加粗小节（提交时 htmlToMarkdown 会无损转回 Markdown）；
// 视频模式再把 [mm:ss](url) 转成可点击的 <a>。
// 链接是代码拼出来的（见 transcript.js buildTimestampUrl），模型只负责输出时间戳文本。
function renderSummaryHtml(summary, isVideo) {
    function formatInline(raw) {
        // 先逃逸 HTML 再仅替换成对 **加粗**，避免不可信模型输出注入任意标签
        let safe = escapeHtml(raw);
        safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
        if (isVideo) {
            // 只把"我们自拼的两站链接"渲染成 <a>：
            // 模型输出属于不可信内容（字幕可能含提示注入），不能让任意 URL 变成可点击链接。
            safe = safe.replace(
                /\[(\d{1,3}:\d{2}(?::\d{2})?)\]\((https:\/\/(?:www\.bilibili\.com\/video\/|www\.youtube\.com\/watch\?)[^\s)]+)\)/g,
                (match, label, url) => '<a href="' + url + '" rel="noopener noreferrer" data-flomo-timestamp="1">[' + label + ']</a>'
            );
        }
        return safe;
    }

    const lines = String(summary == null ? '' : summary).replace(/\r\n/g, '\n').split('\n');
    const blocks = [];
    let listType = null; // 'ul' | 'ol' | null
    let listItems = [];

    function flushList() {
        if (!listType || !listItems.length) return;
        blocks.push('<' + listType + '>' + listItems.join('') + '</' + listType + '>');
        listType = null;
        listItems = [];
    }

    for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (!trimmed) {
            flushList();
            continue;
        }
        const ulMatch = trimmed.match(/^[-•*]\s+(.+)$/);
        if (ulMatch) {
            if (listType && listType !== 'ul') flushList();
            listType = 'ul';
            listItems.push('<li>' + formatInline(ulMatch[1]) + '</li>');
            continue;
        }
        const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
        if (olMatch) {
            if (listType && listType !== 'ol') flushList();
            listType = 'ol';
            listItems.push('<li>' + formatInline(olMatch[1]) + '</li>');
            continue;
        }
        const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
        if (headingMatch) {
            flushList();
            blocks.push('<div><strong>' + formatInline(headingMatch[1].trim()) + '</strong></div>');
            continue;
        }
        flushList();
        blocks.push('<div>' + formatInline(trimmed) + '</div>');
    }
    flushList();

    return blocks.join('');
}

function initializeSidebar() {
    const titleInput = getShadowElement('#title');
    const linkInput = getShadowElement('#link');
    const submitBtn = getShadowElement('#submitBtn');
    const aiSummaryBtn = getShadowElement('#aiSummaryBtn');
    const summaryTextarea = getShadowElement('#summary');

    // 页面标题/链接快照：供"回填"按钮与提交使用。
    // 必须是打开侧边栏那一刻的值——SPA 页面（YouTube/B站）的 document.title 会随视频切换变化，
    // 点击回填时再读会得到用户从未见过的标题。
    window.flomoPageMeta = captureLivePageMeta();

    // 判定当前页是不是已支持的视频页：决定来源胶囊是否出现、默认按字幕还是按正文
    syncSummarySource(true);

    // 来源胶囊：点击在「视频 / 文章」之间切换。只有 match() 命中的页面才会显示它。
    const sourceChip = getShadowElement('#summarySourceChip');
    if (sourceChip) {
        sourceChip.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!activeTranscriptProviderId) return;
            summarySource = summarySource === 'video' ? 'article' : 'video';
            transcriptCache = null;   // 换来源后不该复用上一次的抓取结果
            updateSourceChip();
        });
    }

    titleInput.value = `《${window.flomoPageMeta.title.trim()}》`;
    linkInput.value = window.flomoPageMeta.url;

    // 设置面板（含配置载入）。返回句柄供"AI 未配置"等场景程序化打开。
    // 注意：必须走 openSheet()（它会先载入配置快照），不能直接 classList.add('open')，
    // 否则脏检查会把整张表误判为"有未保存的更改"。
    settingsSheetApi = setupSettingsSheet();

    // 标签 chips：内部自行异步载入配置（loadTagConfig），随后按页面状态初始化
    setupTagChips();

    // 顶部合并来源条：折叠预览 + 展开编辑 + ×/↺ 原地切换
    setupSourceCard();

    // 「AI 总结」按钮开关同步（默认开启，关闭后隐藏 Split Pill）
    loadAiSummaryToggleConfig();

    // 「去问 AI」按钮：按配置显隐并绑定跨标签页追问
    setupAskAiButton();

    // 提交反馈：设置面板里的「提交反馈」按钮与邮箱复制兜底
    setupFeedback();

    // 阻止标题和链接输入框中的空格键事件传播到页面，避免在视频站点触发播放/暂停
    // 仅 stopPropagation 不 preventDefault，确保输入框仍能正常输入空格
    [titleInput, linkInput].forEach(input => {
        if (!input) return;
        ['keydown', 'keyup'].forEach(eventType => {
            input.addEventListener(eventType, (e) => {
                if (e.key === ' ' || e.code === 'Space') {
                    e.stopPropagation();
                }
            });
        });
    });

    // 旧的设置折叠逻辑与两个旧保存按钮（Webhook / AI 配置）的绑定已删除：
    // 对应 DOM 已在 Task 3 移除，Task 4 起统一由设置面板一次性保存（setupSettingsSheet）。

    // 初始化自动调整高度
    initializeAutoResize();

    // 初始化富文本编辑器
    initializeRichEditors();

    // AI总结按钮点击事件
    aiSummaryBtn.addEventListener('click', async () => {
        // 关闭侧边栏不再中断总结，所以必须给用户一个主动停止的入口：
        // 总结进行中再点一次这个按钮 = 取消（按钮文案本身就是进度）。
        if (activeSummaryTask && !activeSummaryTask.done) {
            // 防误触：双击「AI总结」时第二下会落在这里。刚开始 800ms 内的点击一律忽略，
            // 否则用户习惯性双击会「刚启动就被自己取消」。
            if (Date.now() - activeSummaryTask.startedAt < 800) return;
            setSummaryProgress(activeSummaryTask, '取消中…');
            activeSummaryTask.controller.abort();
            return;   // 正在跑的那次任务会在 finally 里收尾
        }

        // 新一轮开始：上一轮的诊断包不再代表"本次"。若这一轮在抓字幕阶段就失败，
        // 反馈附件不应挂上一次成功的日志（brief 写的是"本次 AI 总结"）。
        lastDiagnostics = null;
        pendingSummaryNotice = null;

        // 每次点击都重新判断来源：SPA 站点（B站/YouTube）可能在两次点击之间换了视频
        const provider = getTranscriptProvider();
        const source = (provider && summarySource === 'video') ? 'video' : 'article';

        const controller = new AbortController();
        const task = {
            controller: controller,
            done: false,
            progressText: source === 'video' ? '获取字幕…' : '生成中...',
            startedAt: Date.now(),
            startedUrl: window.location.href
        };
        activeSummaryTask = task;

        try {
            // 按钮保持可点（此时点击 = 取消），只改文案与 tooltip
            aiSummaryBtn.disabled = false;
            setSummaryProgress(task, task.progressText);

            let summary;
            let usedManual = false;
            if (source === 'video') {
                let video = null;
                try {
                    video = await getVideoTranscript(provider, controller.signal);
                } catch (err) {
                    if (isAbortError(err)) throw err;
                    // 兜底路径：抓不到字幕，但摘要框里有用户新放进来的内容 → 按它总结。
                    // 只排除「内容恰好是上一轮 AI 摘要」这种残留，不再猜长度/格式。
                    const pasted = getPastedTranscript();
                    if (shouldUsePastedTranscript(pasted)) {
                        video = buildManualVideo(pasted);
                        usedManual = true;
                    } else {
                        throw err;
                    }
                }

                if (controller.signal.aborted) throw createAbortError();
                setSummaryProgress(task, '总结中…');
                summary = await generateVideoSummary(video, controller.signal, (done, total) => {
                    setSummaryProgress(task, total > 1
                        ? `总结中… (${done}/${total})`
                        : '总结中…');
                });
            } else {
                summary = await generateSummary(controller.signal);
            }

            // 主动取消后不写回结果；关闭侧边栏**不属于**取消，照常写回隐藏的摘要框，
            // 重开侧边栏就能看到（DOM 一直存在，只是 display:none）。
            if (controller.signal.aborted) return;

            // 更新摘要框内容并触发自适应高度
            summaryTextarea.innerHTML = trustedHtml(renderSummaryHtml(summary, source === 'video'));
            autoResizeEditor(summaryTextarea);
            updateSummarySourceNote(source, usedManual);

            // 渲染后记下摘要框里的实际文本：下一轮若抓字幕失败，用它区分
            // 「用户新粘的内容」与「上一轮摘要残留」（口径必须同为 innerText）。
            lastRenderedSummaryText = (summaryTextarea.innerText || summaryTextarea.textContent || '').trim();

            // 诊断埋点④：记录"用户最终看到的摘要"，与原始返回对照即可定位偏差步骤
            if (lastDiagnostics) lastDiagnostics.finalSummary = summary;

            // 手动兜底要给用户明确反馈，否则看不出这次其实没抓到平台字幕
            notifySummary(usedManual ? '已按粘贴的内容总结' : 'AI总结完成！', 'success');
        } catch (error) {
            if (isAbortError(error)) {
                // 用户主动取消：给一次反馈（关闭侧边栏不会走到这里）
                notifySummary('已取消本次总结', 'success');
                return;
            }

            if (error.transcriptReason || error.friendlyApiError) {
                // 字幕类失败或已转译的 AI 风控/鉴权类提示：给足阅读时间
                notifySummary(error.message, 'error', 5000);
            } else {
                const n = summaryErrorNotice(error, 'AI总结失败');
                notifySummary(n.text, n.type);
            }

            // AI 配置缺失时自动打开设置面板并直接切到「AI 设置」Tab，聚焦 API Key 输入框
            if (error.message.includes('请先在设置中配置 AI 模型') && settingsSheetApi) {
                settingsSheetApi.openSheet('ai').then(() => {
                    const apiKeyInput = getShadowElement('#aiApiKey');
                    if (apiKeyInput) setTimeout(() => apiKeyInput.focus(), 100);
                }).catch((e) => console.error('[Flomo] 打开设置面板失败:', e));
            }
        } finally {
            task.done = true;
            if (activeSummaryTask === task) activeSummaryTask = null;
            // 恢复按钮状态（若期间被新一次点击接管，不覆盖新按钮的文案）
            resetSummaryButton();
            // 侧边栏此刻若已重新打开，把隐藏期间攒下的结束提示补弹一次
            if (isSidebarVisible()) flushPendingNotice();
        }
    });

    // 摘要里的时间戳链接：contenteditable 内点击 <a> 未必会导航，统一拦下来自己处理。
    // 分流规则（用户要求）：
    //   当前页就是该视频  → 直接拨播放器 currentTime，不刷新、不新开
    //   同一视频但 seek 失败 → 在当前标签页导航到带 t 参数的 URL（仍不新开）
    //   不在该视频页      → 交后台新开标签页
    summaryTextarea.addEventListener('click', (event) => {
        const target = event.target;
        const link = target && typeof target.closest === 'function'
            ? target.closest('a[data-flomo-timestamp]')
            : null;
        if (!link) return;
        event.preventDefault();
        event.stopPropagation();
        const url = link.getAttribute('href');
        if (!url) return;

        const T = window.FlomoTranscript;
        const tSec = T && typeof T.timestampSecFromUrl === 'function'
            ? T.timestampSecFromUrl(url)
            : null;
        const sameVideo = tSec !== null && T && typeof T.isSameVideoUrl === 'function'
            && T.isSameVideoUrl(window.location.href, url);

        if (sameVideo && seekVideoOnPage(tSec)) {
            const label = typeof T.formatTimestamp === 'function' ? T.formatTimestamp(tSec) : tSec + 's';
            showMessage('已跳转到 ' + label, 'success');
            return;
        }

        try {
            chrome.runtime.sendMessage({
                action: 'openUrl',
                url: url,
                // 同一视频但 seek 失败时也不新开：让后台更新当前标签页
                sameTab: !!sameVideo
            }, (resp) => {
                // 只是读掉 lastError，避免控制台刷 "Unchecked runtime.lastError"
                void chrome.runtime.lastError;
                if (resp && resp.ok === false && resp.error) {
                    showMessage('跳转失败：' + resp.error, 'error');
                }
            });
        } catch (e) {
            window.open(url, '_blank', 'noopener,noreferrer');
        }
    });

    // 提交按钮点击事件
    submitBtn.addEventListener('click', async () => {
        const title = getShadowElement('#title').value;
        const link = getShadowElement('#link').value;
        const summary = getEditorMarkdown('summary');
        const thoughts = getEditorMarkdown('thoughts');

        // 正文拼装统一交给 note-format.js：字段顺序、空值省略、标签行拼法都只有一处定义，
        // 保证与 v1.0.0 的输出逐字节一致（标签 → 💭感想 → ✍️摘要 → 📝原文 → 🔗链接）。
        // chips 即唯一事实：用户删掉某个规则标签，本次就不发它。
        if (!window.FlomoNoteFormat) {
            // 注入顺序异常（理论上不会发生：background 保证 note-format.js 先注入）
            showMessage('标签模块未加载，请刷新页面后重试', 'error');
            return;
        }

        const content = window.FlomoNoteFormat.buildNoteContent({
            tags: tagChips,
            title,
            link,
            summary,
            thoughts
        });

        const webhookUrl = await new Promise((resolve) => {
            chrome.storage.local.get([FLOMO_WEBHOOK_STORAGE_KEY], (result) => resolve(result[FLOMO_WEBHOOK_STORAGE_KEY] || ''));
        });
        if (!webhookUrl) {
            showMessage('请先在「设置」中填写并保存你的 Webhook 地址', 'error');
            if (settingsSheetApi) {
                settingsSheetApi.openSheet().then(() => {
                    const input = getShadowElement('#flomoWebhookUrl');
                    if (input) setTimeout(() => input.focus(), 100);
                }).catch((e) => console.error('[Flomo] 打开设置面板失败:', e));
            }
            return;
        }

        try {
            // 通过 Service Worker 中转请求（页面环境可能拦截 content script 的跨域 fetch）
            const response = await proxyFetch(webhookUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    content,
                    content_type: "markdown"
                })
            });

            if (response.ok) {
                showMessage('提交成功', 'success');
                clearInputs();
                // 清空编辑区后 chips 重置为"当前页面状态"（标题/链接还在，所以摘录标签会回来）
                resetTagChips();
                // 仅在未 Pin 固定时延迟 2s 自动关闭；Pin 固定状态下保持侧边栏打开，方便继续记录
                if (!window.flomoSidebarPinned) {
                    setTimeout(() => {
                        if (!window.flomoSidebarPinned) {
                            toggleSidebar();
                        }
                    }, 2000);
                }
            } else {
                showMessage('保存失败：' + (response.statusText || `HTTP ${response.status}`), 'error');
            }
        } catch (error) {
            reportExtensionError(error, '保存失败');
        }
    });
}

// ========== 扩展上下文失效的识别 ==========
// 扩展被重载/更新后，页面里已有的 content script 会失去 chrome.runtime，
// 之后任何 chrome.* 调用都抛 "Extension context invalidated"。
// 这不是 bug，刷新页面即可恢复——所以不能把英文原文直接甩给用户。
function isExtensionContextInvalid(err) {
    const msg = (err && err.message) || '';
    if (/extension context invalidated/i.test(msg)) return true;
    // 防御式取 chrome：不能直接裸引用全局 chrome，某些环境下它会未定义从而抛 ReferenceError，
    // 让"判断上下文是否失效"这件事本身变成异常
    const rt = (typeof chrome !== 'undefined' && chrome.runtime) ? chrome.runtime : null;
    return !(rt && rt.id);
}

// 统一的错误提示：上下文失效给可操作的中文指引，其它错误保留原文便于排查
function reportExtensionError(err, prefix) {
    if (isExtensionContextInvalid(err)) {
        showMessage('插件已更新或重载，请刷新页面后再使用', 'error');
        return;
    }
    const detail = (err && err.message) ? '：' + err.message : '';
    showMessage((prefix || '操作失败') + detail, 'error');
}

// 显示消息（页面右上角浮层，默认 2s 后自动消失）
// duration 可选：字幕获取失败这类长文案需要更长的阅读时间
function showMessage(text, type, duration) {
    const isSuccess = type === 'success';
    const backgroundColor = isSuccess ? '#f6ffed' : '#fff2f0';
    const color = isSuccess ? '#52c41a' : '#ff4d4f';
    const borderColor = isSuccess ? '#b7eb8f' : '#ffccc7';

    const toast = document.createElement('div');
    toast.style.cssText = `
        position: fixed !important;
        top: 20px !important;
        right: 20px !important;
        transform: translateY(-100px) !important;
        background-color: ${backgroundColor} !important;
        color: ${color} !important;
        border: 1px solid ${borderColor} !important;
        padding: 12px 20px !important;
        border-radius: 6px !important;
        font-size: 13px !important;
        z-index: 2147483647 !important;
        transition: transform 0.3s ease-out, opacity 0.3s ease-out !important;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
        pointer-events: none !important;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1) !important;
        max-width: 320px !important;
        box-sizing: border-box !important;
        word-break: break-word !important;
        overflow-wrap: anywhere !important;
        line-height: 1.5 !important;
    `;
    toast.textContent = text;
    document.body.appendChild(toast);

    // 强制重绘后触发入场动画
    toast.offsetHeight;
    // 必须通过 setProperty 才能正确设置 !important
    toast.style.setProperty('transform', 'translateY(0)', 'important');

    // 2s 后自动滑出并移除
    const lifetime = Number(duration) > 0 ? Number(duration) : 2000;
    setTimeout(() => {
        toast.style.setProperty('transform', 'translateY(-100px)', 'important');
        toast.style.setProperty('opacity', '0', 'important');
        setTimeout(() => {
            if (toast.parentNode) {
                document.body.removeChild(toast);
            }
        }, 300);
    }, lifetime);
}

// 清空输入
function clearInputs() {
    const summary = getShadowElement('#summary');
    const thoughts = getShadowElement('#thoughts');
    // 标签输入框里没按回车提交的半截文本也一并清掉，避免留到下一笔记里造成困惑
    const tagInput = getShadowElement('#tagInput');
    if (tagInput) tagInput.value = '';
    const summaryImages = getShadowElement('#summary-images');
    const thoughtsImages = getShadowElement('#thoughts-images');

    if (summary) summary.innerHTML = trustedHtml('');
    if (thoughts) thoughts.innerHTML = trustedHtml('');
    if (summary) autoResizeEditor(summary);
    if (thoughts) autoResizeEditor(thoughts);

    // 摘要已清空：残留判定基准也必须一起清，否则下一轮粘贴空内容会被误判
    lastRenderedSummaryText = '';

    // 来源标记跟着摘要一起清掉：否则提交后摘要区空了，还掛着"据字幕总结"
    hideSummarySourceNote();

    // 清空图片预览区域
    if (summaryImages) {
        summaryImages.innerHTML = trustedHtml('');
        summaryImages.style.display = 'none';
    }
    if (thoughtsImages) {
        thoughtsImages.innerHTML = trustedHtml('');
        thoughtsImages.style.display = 'none';
    }
}

// 检查URL是否有效
function isValidUrl() {
    const url = window.location.href;
    
    // 检查是否是 Flomo 的编辑页面
    if (url.includes('flomoapp.com/mine') || url.includes('flomoapp.com/edit')) {
        showMessage('当前页面无法使用此功能', 'error');
        return false;
    }
    
    // 检查是否是有效的网页
    if (url === 'about:blank' || 
        url === 'chrome://newtab/' || 
        !url.startsWith('http')) {
        showMessage('您未打开任何有效页面哦', 'error');
        return false;
    }

    return true;
}

// 获取侧边栏根元素（适配 Shadow DOM）
function getSidebar() {
    const host = document.querySelector('#flomo-sidebar-host');
    if (!host || !host.shadowRoot) return null;
    return host.shadowRoot.querySelector('.flomo-sidebar');
}

// 切换侧边栏显示状态
function toggleSidebar() {
    console.log('[Flomo] toggleSidebar called');
    try {
        let sidebar = getSidebar();
        console.log('[Flomo] Current sidebar display:', sidebar ? sidebar.style.display : 'null');

        // 如果侧边栏不存在，检查 URL 是否有效，然后创建
        if (!sidebar) {
            if (!isValidUrl()) {
                console.log('[Flomo] Invalid URL, aborting toggle');
                return;
            }
            createSidebar();
            sidebar = getSidebar();
        }

        if (!sidebar) {
            throw new Error('无法创建侧边栏');
        }

        // 切换显示状态
        // 注意：必须用 setProperty + important 才能覆盖 CSS 中 display: flex !important
        const isHidden = sidebar.style.display === 'none';
        if (isHidden) {
            // 每次重新打开都按当前页面重新判定来源，并同步 SPA 切换后的最新标题与链接
            syncSummarySource(true);
            if (sourceCardApi) sourceCardApi.syncIfNavigated();
            sidebar.style.setProperty('display', 'flex', 'important');
            // 恢复「总结中… (2/9)」等进度，或补弹隐藏期间攒下的完成/失败提示
            restoreSummaryUi();
        } else {
            sidebar.style.setProperty('display', 'none', 'important');
            // 刻意不 abort：关闭侧边栏后总结继续在后台跑，重开能看到进度与结果。
            // 隐藏侧边栏前先关掉设置面板：否则 sheet 的 .open 与被遮元素的 inert 会残留，
            // 下次唤起会直接落在设置页、且笔记区不可交互（点工具栏图标也能走到这条路径）
            if (settingsSheetApi) settingsSheetApi.closeSheet();
        }

        // 同步更新宿主的 pointer-events
        const host = document.querySelector('#flomo-sidebar-host');
        if (host) {
            // 关键修复：侧边栏显示时宿主启用事件，隐藏时禁用
            if (isHidden) {
                // 显示侧边栏：启用 pointer-events
                host.style.setProperty('pointer-events', 'auto', 'important');
            } else {
                // 隐藏侧边栏：禁用 pointer-events
                host.style.setProperty('pointer-events', 'none', 'important');
            }
        }
    } catch (error) {
        console.error('Failed to toggle sidebar:', error);
        showMessage('操作失败，请刷新页面重试', 'error');
    }
}

// 监听插件图标点击
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    console.log('[Flomo] Received message:', request.action);
    // 注入检测：background 在注入前先 ping，已注入则回报版本号，避免重复注入
    if (request.action === 'flomoPing') {
        sendResponse({ loaded: true, version: window.__flomoContentScriptVersion || 'unknown' });
        return;
    }
    if (request.action === 'toggleSidebar') {
        try {
            toggleSidebar();
            console.log('[Flomo] toggleSidebar called successfully');
        } catch (error) {
            console.error('[Flomo] Error in toggleSidebar:', error);
        }
    }
});

// 确保消息监听器已经设置
console.log('Content script loaded and listening for messages'); 

// ========== 悬停提示 ==========
// 原生 title 的提示延迟约 1 秒且样式不可控，实测用户"看不到"。
// 这里用一个统一的轻量 tooltip：鼠标进入立刻显示在元素下方。
function setupTooltips(shadow) {
    let tip = shadow.querySelector('.flomo-tooltip');
    if (!tip) {
        tip = document.createElement('div');
        tip.className = 'flomo-tooltip';
        shadow.appendChild(tip);
    }

    function show(el) {
        const text = el.getAttribute('data-tip');
        if (!text) return;
        tip.textContent = text;
        tip.classList.add('show');

        const r = el.getBoundingClientRect();
        tip.style.left = Math.round(r.left + r.width / 2) + 'px';
        tip.style.top = Math.round(r.bottom + 6) + 'px';

        // 越界修正：下方空间不够翻到上方，右侧越界则向左收
        requestAnimationFrame(() => {
            const tr = tip.getBoundingClientRect();
            if (tr.bottom > window.innerHeight - 4) {
                tip.style.top = Math.round(r.top - tr.height - 6) + 'px';
            }
            if (tr.right > window.innerWidth - 4) {
                tip.style.left = Math.round(window.innerWidth - tr.width - 8) + 'px';
            }
        });
    }

    function hide() {
        tip.classList.remove('show');
    }

    shadow.querySelectorAll('[data-tip]').forEach((el) => {
        el.addEventListener('mouseenter', () => show(el));
        el.addEventListener('mouseleave', hide);
        el.addEventListener('focus', () => show(el));
        el.addEventListener('blur', hide);
        el.addEventListener('click', hide);
    });
}

// 平滑调整文本框高度
function smoothResizeTextarea(textarea) {
    // 保存当前滚动位置
    const scrollPos = window.scrollY;
    
    // 临时设置高度为 auto 以拿到内容真实高度，再夹在 1–2 行之间：
    // 字号 12px / 行高 18px + 上下各 6px padding → 一行 30px、两行 48px
    textarea.style.height = 'auto';
    const MIN_H = 30;
    const MAX_H = 48;
    const targetHeight = Math.min(MAX_H, Math.max(MIN_H, textarea.scrollHeight));
    
    // 使用requestAnimationFrame实现平滑过渡
    requestAnimationFrame(() => {
        textarea.style.transition = 'height 0.2s ease';
        textarea.style.height = targetHeight + 'px';
        
        // 恢复滚动位置
        window.scrollTo(0, scrollPos);
        
        // 过渡完成后清除transition
        setTimeout(() => {
            textarea.style.transition = '';
        }, 200);
    });
}

// 初始化自动调整高度
function initializeAutoResize() {
    // 只对标题和链接的 textarea 进行调整
    const shadow = document.querySelector('#flomo-sidebar-host')?.shadowRoot;
    if (!shadow) return;
    
    const textareas = shadow.querySelectorAll('textarea#title, textarea#link');

    textareas.forEach(textarea => {
        // 初始调整
        smoothResizeTextarea(textarea);

        // 监听输入事件
        textarea.addEventListener('input', () => {
            smoothResizeTextarea(textarea);
        });

        // 监听值变化
        const observer = new MutationObserver((mutations) => {
            mutations.forEach((mutation) => {
                if (mutation.type === 'attributes' && mutation.attributeName === 'value') {
                    smoothResizeTextarea(textarea);
                }
            });
        });

        observer.observe(textarea, { attributes: true });
    });
}

// AI 模型配置常量（通用 OpenAI 格式）
const AI_API_BASE_URL_STORAGE_KEY = 'AI_API_BASE_URL';
const AI_MODEL_STORAGE_KEY = 'AI_MODEL';
const AI_API_KEY_STORAGE_KEY = 'AI_API_KEY';
const LEGACY_DEEPSEEK_API_KEY_STORAGE_KEY = 'DEEPSEEK_API_KEY';
// 「AI 总结」按钮开关（未设置默认开启，关闭时存 false）与自定义文章提示词（留空即删 key 走内置默认）
const AI_SUMMARY_ENABLED_STORAGE_KEY = 'AI_SUMMARY_ENABLED';
const AI_ARTICLE_PROMPT_STORAGE_KEY = 'AI_ARTICLE_PROMPT';
// 「去问 AI」配置常量（默认关闭，需用户主动开启）
const ASK_AI_ENABLED_STORAGE_KEY = 'ASK_AI_ENABLED';
const ASK_AI_URL_STORAGE_KEY = 'ASK_AI_URL';

// 标签配置常量
// ⚠️ 这两个字面量必须与 background.js 中的定义逐字一致（那边是 seed 写入方，这边是读取方）。
// 写错不会报错，只会表现为"标签输入框静默为空"，与"用户主动清空"无法区分，极难排查。
const TAG_DEFAULT_STORAGE_KEY = 'TAG_DEFAULT';       // 默认标签：每次都会带上
const TAG_CANDIDATE_STORAGE_KEY = 'TAG_CANDIDATE';   // 候选标签：预填到输入框，回车才加
const FEEDBACK_EMAIL = 'yhxdev@gmail.com';

// ========== 反馈诊断日志 ==========
// 目的：AI 总结偏差时，能还原"当时喂给模型什么、模型返回了什么"。
// 约束：mailto 协议不支持附件（RFC 6068），只能生成本地文件由用户手动附加。
// 隐私：只存内存、只留最近一次、绝不写 chrome.storage、字段级脱敏（见下）。
//       Webhook / API Key / Cookie 一律不进日志——不在下列字段里，也不要往里加。
let lastDiagnostics = null;

const DIAG_MAX_BYTES = 2 * 1024 * 1024;

// 脱敏：把 URL 里明显是凭证的 query 值替换掉
function redactUrl(raw) {
    try {
        const u = new URL(raw);
        // 大小写不敏感 + 覆盖常见命名变体：api_key / accessToken / X-Amz-Signature / sessionid …
        const SENSITIVE = /(token|key|secret|sig|signature|auth|pwd|password|session|sid|ticket|credential)/i;
        const hitKeys = [];
        u.searchParams.forEach((_v, k) => { if (SENSITIVE.test(k)) hitKeys.push(k); });
        hitKeys.forEach((k) => u.searchParams.set(k, '***'));

        // hash 里也可能是 OAuth 隐式流的令牌（#access_token=…），同样要脱敏
        if (u.hash) {
            const parts = u.hash.replace(/^#/, '').split('&').map((pair) => {
                const i = pair.indexOf('=');
                if (i === -1) return pair;
                const k = pair.slice(0, i);
                return SENSITIVE.test(k) ? k + '=***' : pair;
            });
            u.hash = parts.join('&');
        }
        return u.toString();
    } catch (e) {
        return raw;   // 非标准 URL（如 about:blank）原样返回
    }
}

// 只保留 host：复现够用，且不会泄露路径里的私有信息
function hostOf(raw) {
    try { return new URL(raw).host || '(空)'; } catch (e) { return '(无法解析)'; }
}

// 初始化一份诊断包（每次 AI 总结开始时调用）
// 返回值与 lastDiagnostics 是同一对象：调用方拿它做"本次是否已开始"的判据，
// 避免把上一轮残留的诊断包误标成这一轮的错误。
function startDiagnostics(base) {
    lastDiagnostics = {
        collectedAt: new Date().toISOString(),
        extensionVersion: chrome.runtime.getManifest().version,
        userAgent: navigator.userAgent,
        pageUrl: redactUrl(window.location.href),
        pageTitle: document.title,
        source: base.source || 'article',      // 'article' | 'video'
        adapter: base.adapter || null,         // v1.2.0 起填 'bilibili' / 'youtube'
        track: base.track || null,             // { lang, kind }
        charCount: base.charCount || 0,
        chunkCount: base.chunkCount || 1,
        truncated: !!base.truncated,
        model: base.model || '',
        baseUrlHost: hostOf(base.baseUrl || ''),
        promptVersion: base.promptVersion || 'article-v1',
        systemPrompt: base.systemPrompt || '',
        userInput: base.userInput || '',
        rawResponse: '',
        finalSummary: '',
        error: null
    };
    return lastDiagnostics;
}

function buildDiagnosticsText(b) {
    const L = [];
    L.push('flomo 随记 · 诊断日志');
    L.push('本文件由扩展自动生成，用于排查 AI 总结问题。发送前你可以自行检查内容。');
    L.push('');
    L.push('[概要]');
    L.push('采集时间: ' + b.collectedAt);
    L.push('扩展版本: ' + b.extensionVersion);
    L.push('浏览器: ' + b.userAgent);
    L.push('页面地址: ' + b.pageUrl);
    L.push('页面标题: ' + b.pageTitle);
    L.push('内容源: ' + b.source + (b.adapter ? ' (' + b.adapter + ')' : ''));
    if (b.track) L.push('字幕轨: ' + (b.track.lang || '?') + ' / ' + (b.track.kind || '?'));
    L.push('输入字符数: ' + b.charCount);
    L.push('分片数: ' + b.chunkCount + (b.truncated ? '（已截断）' : ''));
    L.push('');
    L.push('[AI 调用]');
    L.push('模型: ' + b.model);
    L.push('接口主机: ' + b.baseUrlHost);
    L.push('Prompt 版本: ' + b.promptVersion);
    L.push('');
    L.push('[错误]');
    L.push(b.error ? (b.error.stage + ' / ' + b.error.message) : '（无）');
    L.push('');
    L.push('[System Prompt]');
    L.push(b.systemPrompt || '（无）');
    L.push('');
    L.push('[AI 输入]');
    L.push(b.userInput || '（无）');
    L.push('');
    L.push('[AI 原始返回]');
    L.push(b.rawResponse || '（无）');
    L.push('');
    L.push('[最终摘要]');
    L.push(b.finalSummary || '（无）');
    return L.join('\n');
}

// 触发本地下载。
// 不用 chrome.downloads：那需要 downloads 权限，会向用户弹「管理你的下载内容」警告，
// 为一个辅助功能付这个信任成本不划算。<a download> 不需要任何权限。
function downloadTextFile(filename, text) {
    try {
        // 超过上限则截断，并在文件尾标注（便于用户知道内容不完整）
        let body = text;
        if (body.length > DIAG_MAX_BYTES) {
            body = body.slice(0, DIAG_MAX_BYTES) + '\n\n[已截断：原始日志超过 2MB]';
        }
        const blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            if (a.parentNode) a.parentNode.removeChild(a);
            URL.revokeObjectURL(url);
        }, 1000);
        return true;
    } catch (e) {
        console.error('[Flomo] 诊断日志下载失败:', e);
        return false;
    }
}

// 邮件正文里的「诊断摘要」：mailto 约 2000 字符上限，只放能快速判断问题类型的短信息
function buildDiagnosticsBrief(b) {
    if (!b) return '本次 AI 总结：无记录';
    const src = b.source === 'video'
        ? '视频' + (b.adapter ? ' · ' + b.adapter : '')
        : '网页';
    return [
        '本次 AI 总结：' + src +
            ' · ' + b.charCount + ' 字' +
            (b.chunkCount > 1 ? ' · 分片 ' + b.chunkCount : ' · 单次调用') +
            ' · 模型 ' + (b.model || '未配置'),
        b.error ? '失败环节：' + b.error.stage : '',
        '完整日志见附件：' + (b.fileName || 'flomo-diagnostics-*.txt')
    ].filter(Boolean).join('\n');
}

function diagnosticsFileName() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return 'flomo-diagnostics-' +
        d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' +
        p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '.txt';
}

// 统一读取所有配置（一次性拿全，供设置面板做快照/脏检查）
function loadConfig() {
    return new Promise((resolve) => {
        chrome.storage.local.get([
            FLOMO_WEBHOOK_STORAGE_KEY,
            AI_API_BASE_URL_STORAGE_KEY,
            AI_MODEL_STORAGE_KEY,
            AI_API_KEY_STORAGE_KEY,
            AI_SUMMARY_ENABLED_STORAGE_KEY,
            AI_ARTICLE_PROMPT_STORAGE_KEY,
            TAG_DEFAULT_STORAGE_KEY,
            TAG_CANDIDATE_STORAGE_KEY,
            ASK_AI_ENABLED_STORAGE_KEY,
            ASK_AI_URL_STORAGE_KEY
        ], resolve);
    });
}

// 文章总结默认提示词：优先使用独立模块 scripts/article-prompt.js（v1.4.0 v2.2 紧凑卡片版）
const SYSTEM_PROMPT = (window.FlomoArticlePrompt && window.FlomoArticlePrompt.DEFAULT_ARTICLE_SYSTEM_PROMPT)
    || '你是深度阅读卡片提炼助手。请按「**核心观点** / **逻辑与事实** / **结论 / 启发**」三段提炼核心判断、事实与推导逻辑，严格控制在 260–380 字。';

// ========== 视频专用 Prompt（v1.2.0） ==========
// 为什么不复用 SYSTEM_PROMPT：文章 Prompt 的 7 类分类（新闻/科技/教程…）对字幕不适用，
// 直接复用会让模型硬套"新闻 5W1H"。视频需要的是"主题 / 带时间戳的要点 / 结论"。
//
// 两条硬约束（都是实测/设计评审踩出来的）：
// 1. 时间戳只能逐行复制：字幕按秒非均匀分布，允许推算就会得到"看起来合理但点过去讲别的事"的链接；
// 2. 禁止模型输出 URL：链接由代码按视频 id + 秒数拼，模型拼 URL 必然出现幻觉链接。

const VIDEO_SYSTEM_PROMPT = `# 角色
你是视频内容总结助手。用户提供的是一段视频的**字幕稿**，每行形如
\`[mm:ss] 字幕内容\`（超过 1 小时为 \`[h:mm:ss]\`）。
字幕可能含口语赘词、识别错误、无标点。

# 任务
基于字幕稿，输出：
## 主题
一句话说明这个视频在讲什么（不超过 40 字），行尾附整段起点时间戳，如 \`[00:00]\`。
## 要点
3–6 条，每条独立一行，格式必须是：
\`- [mm:ss] 这条要点讲的内容\`
其中时间戳取该要点在字幕中**实际出现位置最近的那一行**的时间，不得杜撰或估算。
要点要说清"讲了什么"，而不是"提到了什么"。
## 结论
作者的核心观点或结论（若视频没有明确结论，写"无明确结论"，不要编造），
能定位到具体位置时附时间戳。

# 限制
- 只依据字幕内容，不得引入外部知识补充
- 时间戳只能从输入字幕里逐行复制，**严禁自行推算、补零、四舍五入或编造**
- 不要假装引用原话（不要把识别结果"润色"成引语）
- 不要输出任何链接或 URL
- 忽略口语赘词、口头禅、重复内容
- 全文（不含时间戳）不超过 250 字
- 字幕若明显是识别错误导致语义不通，摘要里不要试图猜测原意`;

// 字幕源确实没有时间信息时的版本：不输出时间戳，代码侧也不做链接替换
const VIDEO_SYSTEM_PROMPT_NO_TS = `# 角色
你是视频内容总结助手。用户提供的是一段视频的**字幕稿**（可能没有标点、含口语赘词与识别错误）。

# 任务
基于字幕稿，输出：
## 主题
一句话说明这个视频在讲什么（不超过 40 字）。
## 要点
3–6 条，每条独立一行，格式：\`- 这条要点讲的内容\`
要点要说清"讲了什么"，而不是"提到了什么"。
## 结论
作者的核心观点或结论（若视频没有明确结论，写"无明确结论"，不要编造）。

# 限制
- 只依据字幕内容，不得引入外部知识补充
- 不要输出任何时间戳，也不要输出链接或 URL
- 不要假装引用原话（不要把识别结果"润色"成引语）
- 忽略口语赘词、口头禅、重复内容
- 全文不超过 250 字
- 字幕若明显是识别错误导致语义不通，摘要里不要试图猜测原意`;

// 长字幕 Map 阶段：只提炼本片段的要点，不写主题/结论
const VIDEO_MAP_SYSTEM_PROMPT = `# 角色
你是视频字幕的分段提炼助手。用户给的是**同一视频中的一段字幕**（不一定从视频开头开始），
每行形如 \`[mm:ss] 字幕内容\`。

# 任务
从这段字幕里提炼 3–5 条要点，每条独立一行，格式必须是：
\`- [mm:ss] 这条要点讲的内容\`
其中时间戳只能从输入里**逐行复制**该要点实际出现位置的时间，严禁推算、补零、四舍五入或编造。
要点要说清"讲了什么"，而不是"提到了什么"。

# 限制
- 只依据这段字幕，不得引入外部知识
- 不要输出主题、结论、链接或 URL
- 忽略口语赘词、口头禅、重复内容
- 每条要点不超过 60 字`;

const VIDEO_MAP_SYSTEM_PROMPT_NO_TS = `# 角色
你是视频字幕的分段提炼助手。用户给的是**同一视频中的一段字幕**。

# 任务
从这段字幕里提炼 3–5 条要点，每条独立一行，格式：\`- 这条要点讲的内容\`
要点要说清"讲了什么"，而不是"提到了什么"。

# 限制
- 只依据这段字幕，不得引入外部知识
- 不要输出主题、结论、时间戳、链接或 URL
- 忽略口语赘词、口头禅、重复内容
- 每条要点不超过 60 字`;

// 长字幕 Reduce 阶段：把各片要点归并成最终摘要。
// 关键：归并时只允许复制输入里已有的时间戳，不能在归并轮重新生成时间（否则引入估算误差）。
const VIDEO_REDUCE_SYSTEM_PROMPT = `# 角色
你是视频内容总结助手。用户提供的是**同一个视频不同片段**的字幕要点列表，
每条要点形如 \`- [mm:ss] 内容\`。

# 任务
基于这些要点，输出：
## 主题
一句话说明这个视频在讲什么（不超过 40 字），行尾附一个输入中出现过的、最接近视频开头的时间戳。
## 要点
3–6 条，合并重复、按内容组织，每条格式必须是：
\`- [mm:ss] 这条要点讲的内容\`
时间戳只能从输入要点里复制，**严禁自行推算、补零、四舍五入或编造**。
## 结论
作者的核心观点或结论（若没有明确结论，写"无明确结论"，不要编造），
能定位到输入里的具体时间戳时附上。

# 限制
- 只依据输入的要点，不得引入外部知识
- 不要输出任何链接或 URL
- 全文（不含时间戳）不超过 250 字`;

const VIDEO_REDUCE_SYSTEM_PROMPT_NO_TS = `# 角色
你是视频内容总结助手。用户提供的是**同一个视频不同片段**的字幕要点列表。

# 任务
基于这些要点，输出：
## 主题
一句话说明这个视频在讲什么（不超过 40 字）。
## 要点
3–6 条，合并重复、按内容组织，每条格式：\`- 这条要点讲的内容\`
## 结论
作者的核心观点或结论（若没有明确结论，写"无明确结论"，不要编造）。

# 限制
- 只依据输入的要点，不得引入外部知识
- 不要输出任何时间戳，也不要输出链接或 URL
- 全文不超过 250 字`;


// 智能正文提取：使用文本密度算法找出最可能是正文的区域
function extractArticleByDensity() {
    // 候选标签按优先级排序
    const candidateSelectors = [
        'article',
        'main',
        '[role="main"]',
        '.post-content',
        '.article-content',
        '.entry-content',
        '.post',
        '.content'
    ];

    // 首先尝试找语义化标签
    for (const selector of candidateSelectors) {
        const el = document.querySelector(selector);
        if (el) {
            const text = el.innerText || el.textContent || '';
            if (text.length > 200) {
                return { element: el, text: text.trim() };
            }
        }
    }

    // 使用文本密度算法
    const paragraphs = document.querySelectorAll('p, div, section');
    let bestElement = null;
    let bestScore = 0;

    paragraphs.forEach(p => {
        const text = p.innerText || p.textContent || '';
        const links = p.querySelectorAll('a');
        const linkText = Array.from(links).reduce((sum, a) => sum + (a.innerText || '').length, 0);

        // 计算密度分数：文本长度 - 链接文本长度的惩罚
        const score = text.length - (linkText * 2);

        // 过滤掉太短的段落和导航类元素
        if (text.length > 100 && score > bestScore && !isNavElement(p)) {
            bestScore = score;
            bestElement = p;
        }
    });

    if (bestElement) {
        // 尝试向上找父元素获取更完整的正文
        let container = bestElement;
        for (let i = 0; i < 3 && container.parentElement; i++) {
            const parent = container.parentElement;
            const parentText = (parent.innerText || parent.textContent || '').trim();
            const currentText = (container.innerText || container.textContent || '').trim();
            // 如果父元素包含当前元素的主要内容，且增加量不超过50%，则向上扩展
            if (parentText.includes(currentText.slice(0, 100))) {
                const extraRatio = (parentText.length - currentText.length) / currentText.length;
                if (extraRatio < 0.5) {
                    container = parent;
                }
            }
        }
        return { element: container, text: (container.innerText || container.textContent || '').trim() };
    }

    return null;
}

// 判断是否是导航元素
function isNavElement(el) {
    const tagName = el.tagName.toLowerCase();
    if (['nav', 'header', 'footer', 'aside'].includes(tagName)) return true;

    const role = el.getAttribute('role');
    if (['navigation', 'banner', 'complementary', 'contentinfo'].includes(role)) return true;

    const className = (el.className || '').toLowerCase();
    const navPatterns = /nav|menu|sidebar|footer|header|bread|crumb/i;
    if (navPatterns.test(className)) return true;

    return false;
}

// 获取页面主要内容 - 使用智能提取而非暴力复制
function getMainContent() {
    // 优先使用密度算法提取正文
    const article = extractArticleByDensity();

    let mainContent;
    if (article && article.text.length > 200) {
        mainContent = document.title + '\n\n' + article.text;
    } else {
        // 降级方案：使用更轻量的方法获取文本
        const body = document.body;
        // 尝试移除明显的非内容元素但不复制整个DOM
        const noiseSelectors = 'script, style, nav, header, footer, aside, [role="banner"], [role="navigation"], [role="complementary"]';
        const texts = [];
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
            acceptNode: (node) => {
                // 跳过script和style内部
                const parent = node.parentElement;
                if (!parent) return NodeFilter.FILTER_REJECT;
                const tag = parent.tagName.toLowerCase();
                if (tag === 'script' || tag === 'style') return NodeFilter.FILTER_REJECT;
                // 跳过噪声元素内的文本
                if (parent.closest(noiseSelectors)) return NodeFilter.FILTER_REJECT;
                return NodeFilter.FILTER_ACCEPT;
            }
        });
        let node;
        while ((node = walker.nextNode()) !== null) {
            texts.push(node.textContent);
        }
        mainContent = document.title + '\n\n' + texts.join(' ');
    }

    // 清理文本
    return mainContent
        .replace(/\s+/g, ' ')  // 合并空白字符
        .replace(/\n\s*\n/g, '\n')  // 移除多余换行
        .trim()
        .slice(0, 4000);  // 限制长度以适应API
}

// 自动迁移旧版 DeepSeek 配置到新版通用配置
// 缓存 in-flight 的迁移 Promise：openSheet() 与 generateSummary() 都会 await 它，
// 并发时若"读之后、写之前"交错，可能把用户刚保存的新配置覆盖成迁移的默认值。
let legacyMigrationPromise = null;

function migrateLegacyConfig() {
    if (!legacyMigrationPromise) {
        legacyMigrationPromise = doMigrateLegacyConfig().catch((e) => {
            console.error('[Flomo] 旧配置迁移失败:', e);
        });
    }
    return legacyMigrationPromise;
}

async function doMigrateLegacyConfig() {
    const stored = await new Promise((resolve) => {
        chrome.storage.local.get([
            LEGACY_DEEPSEEK_API_KEY_STORAGE_KEY,
            AI_API_KEY_STORAGE_KEY,
            AI_API_BASE_URL_STORAGE_KEY,
            AI_MODEL_STORAGE_KEY
        ], resolve);
    });

    const legacyKey = stored[LEGACY_DEEPSEEK_API_KEY_STORAGE_KEY];
    const hasNewConfig = stored[AI_API_KEY_STORAGE_KEY];

    if (legacyKey && !hasNewConfig) {
        await new Promise((resolve) => {
            chrome.storage.local.set({
                [AI_API_BASE_URL_STORAGE_KEY]: 'https://api.deepseek.com',
                [AI_MODEL_STORAGE_KEY]: 'deepseek-v4',
                [AI_API_KEY_STORAGE_KEY]: legacyKey
            }, resolve);
        });
        await new Promise((resolve) => {
            chrome.storage.local.remove([LEGACY_DEEPSEEK_API_KEY_STORAGE_KEY], resolve);
        });
        console.log('[Flomo] 已自动迁移旧版 DeepSeek 配置到新版通用配置');
    }
}

// 调用通用 OpenAI 兼容 API
// 通过 background Service Worker 中转网络请求。
// 原因：content script 的 fetch 运行在页面环境中，会被页面 CSP、
// 页面 Service Worker 等拦截（曾在新浪财经页面出现 "Failed to fetch"），
// 而 Service Worker 发出的请求不受页面环境约束。
//
// 支持 options.signal：关闭侧边栏时 abort，既停止等待，也通知后台中断真实请求
// （只 break 等待不叫取消——token 照烧，Network 面板里请求还在跑）。
function proxyFetch(url, options = {}) {
    const signal = options.signal;
    return new Promise((resolve, reject) => {
        if (signal && signal.aborted) {
            reject(createAbortError());
            return;
        }

        // requestId 只在需要取消时才有意义；不传时后台行为与旧版完全一致
        const requestId = 'pf-' + Date.now() + '-' + Math.random().toString(36).slice(2);
        let settled = false;

        const cleanup = () => {
            if (signal) signal.removeEventListener('abort', onAbort);
        };

        const onAbort = () => {
            if (settled) return;
            settled = true;
            cleanup();
            try {
                const p = chrome.runtime.sendMessage({ action: 'abortProxyFetch', requestId: requestId });
                if (p && typeof p.catch === 'function') p.catch(() => {});
            } catch (e) {
                // 扩展上下文失效时忽略：调用侧已经拿到 AbortError，无需再提示
            }
            reject(createAbortError());
        };

        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        chrome.runtime.sendMessage({
            action: 'proxyFetch',
            requestId: requestId,
            url,
            method: options.method || 'POST',
            headers: options.headers || {},
            body: options.body
        }, (resp) => {
            if (settled) return;
            settled = true;
            cleanup();

            // 通道级错误（如扩展重载后旧的 content script 仍在发消息）
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message || '扩展后台通信失败'));
                return;
            }
            if (!resp) {
                reject(new Error('扩展后台无响应，请刷新页面后重试'));
                return;
            }
            if (resp.aborted) {
                reject(createAbortError());
                return;
            }
            // 网络层错误（DNS、连接失败等）
            if (resp.networkError) {
                reject(new Error(resp.networkError));
                return;
            }
            resolve(resp); // { ok, status, statusText, body }
        });
    });
}

// 读取 AI 配置：三要素缺一不可
async function readAIConfig() {
    const config = await new Promise((resolve) => {
        chrome.storage.local.get([
            AI_API_BASE_URL_STORAGE_KEY,
            AI_MODEL_STORAGE_KEY,
            AI_API_KEY_STORAGE_KEY
        ], resolve);
    });

    const baseUrl = (config[AI_API_BASE_URL_STORAGE_KEY] || '').trim();
    const model = (config[AI_MODEL_STORAGE_KEY] || '').trim();
    const apiKey = (config[AI_API_KEY_STORAGE_KEY] || '').trim();

    if (!baseUrl || !model || !apiKey) {
        // 清空上一轮的诊断包：否则用户点「提交反馈」会拿到上一次成功调用的日志，
        // 而 brief 文案写的是"本次 AI 总结"，据此排查会跑偏
        lastDiagnostics = null;
        throw new Error('请先在设置中配置 AI 模型（API Base URL、模型名称、API Key）');
    }

    // 确保 baseUrl 不以斜杠结尾
    return {
        baseUrl: baseUrl,
        model: model,
        apiKey: apiKey,
        normalizedBaseUrl: baseUrl.replace(/\/$/, '')
    };
}

// 单次 chat/completions 调用（文章与视频共用）
async function callChatCompletion(systemPrompt, userInput, config, signal) {
    const response = await proxyFetch(`${config.normalizedBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${config.apiKey}`
        },
        body: JSON.stringify({
            model: config.model,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userInput }
            ],
            stream: false
        }),
        signal: signal
    });

    if (!response.ok) {
        // 把常见 AI API 原始英文 JSON 报错转译成可读中文（同时保留原始信息在 console 供排错）
        const rawBody = String(response.body || response.statusText || '');
        let apiMsg = rawBody;
        try {
            const errJson = JSON.parse(rawBody);
            if (errJson && errJson.error && typeof errJson.error.message === 'string') {
                apiMsg = errJson.error.message;
            } else if (errJson && typeof errJson.message === 'string') {
                apiMsg = errJson.message;
            }
        } catch (e) {}

        console.warn('[Flomo] AI API 报错:', response.status, rawBody);
        const lower = (apiMsg + ' ' + rawBody).toLowerCase();
        let friendly = '';
        if (lower.includes('content exists risk') || lower.includes('content_filter') || lower.includes('content_management_policy') || lower.includes('inappropriate content') || lower.includes('safety')) {
            friendly = '内容触发所选 AI 模型的风控审核，无法总结（可换模型或改用「去问AI」）';
        } else if (response.status === 401 || lower.includes('invalid_api_key') || lower.includes('unauthorized')) {
            friendly = 'AI API Key 无效或已过期，请在「AI 设置」中核对';
        } else if (response.status === 402 || lower.includes('insufficient balance') || lower.includes('insufficient_quota')) {
            friendly = 'AI 账户余额或额度不足，请充值或更换模型';
        } else if (response.status === 429 || lower.includes('rate_limit')) {
            friendly = 'AI 接口请求过于频繁，请稍后再试';
        } else if (response.status === 404 || lower.includes('model_not_found')) {
            friendly = '模型名称或接口地址有误，请在「AI 设置」中核对';
        }

        const err = new Error(friendly || `API 调用失败 (${response.status})：${apiMsg.slice(0, 120)}`);
        if (friendly) err.friendlyApiError = true;
        throw err;
    }

    let data;
    try {
        data = JSON.parse(response.body);
    } catch (e) {
        throw new Error('API 返回的数据格式异常，无法解析');
    }

    const content = data && data.choices && data.choices[0]
        && data.choices[0].message && data.choices[0].message.content;
    if (typeof content !== 'string') {
        throw new Error('API 返回的数据格式异常，无法解析');
    }
    return content;
}

async function generateSummary(signal) {
    // 先尝试迁移旧配置
    await migrateLegacyConfig();

    // 优先使用 v1.4.0 独立提取模块（保结构 + 2.8 万字上限 + 多轮 AI 对话完整聚合），缺失时退回旧提取
    const E = window.FlomoArticleExtract;
    const extracted = (E && typeof E.extractPageContent === 'function')
        ? E.extractPageContent(document, { url: window.location.href, title: document.title })
        : { text: getMainContent(), charCount: 0, truncated: false, mode: 'article', turnCount: 0, strategy: 'legacy' };
    const content = extracted.text;

    const config = await readAIConfig();
    const storedPromptObj = await new Promise((resolve) => {
        chrome.storage.local.get([AI_ARTICLE_PROMPT_STORAGE_KEY], resolve);
    });
    const P = window.FlomoArticlePrompt;
    const resolvedPrompt = (P && typeof P.resolveArticleSystemPrompt === 'function')
        ? P.resolveArticleSystemPrompt(storedPromptObj[AI_ARTICLE_PROMPT_STORAGE_KEY])
        : { prompt: SYSTEM_PROMPT, isCustom: false, promptVersion: 'article-v2.2' };

    // 诊断埋点①：记录"这一轮喂了什么"（不放 apiKey / webhook / cookie）
    // 拿到返回值即表示本轮已开始，catch 里据此避免把上一轮的残留诊断包标成这一轮的错误
    const diag = startDiagnostics({
        source: 'article',
        adapter: extracted.strategy || null,
        charCount: content.length,
        truncated: !!extracted.truncated,
        model: config.model,
        baseUrl: config.baseUrl,
        promptVersion: resolvedPrompt.promptVersion,
        systemPrompt: resolvedPrompt.prompt,
        userInput: content
    });

    try {
        const raw = await callChatCompletion(resolvedPrompt.prompt, content, config, signal);
        // 诊断埋点②：原样保留模型返回，便于比对"偏差出在输入还是输出"
        diag.rawResponse = raw;
        if (extracted.truncated) {
            return raw + '\n\n正文过长，仅总结前 2.8 万字';
        }
        return raw;
    } catch (error) {
        console.error('AI总结失败:', error);
        // 诊断埋点③：记录失败环节，便于区分"没发出去"与"发出去报错了"
        diag.error = { stage: 'ai-call', message: error.message };
        throw error;
    }
}

// ========== 视频总结 ==========

// 把模型输出的 [mm:ss] 换成我们自拼的链接。
// 视频 id 缺失时 buildTimestampUrl 返回空串，linkifyTimestamps 会原样保留纯文本时间戳。
function finalizeVideoSummary(raw, video, hasTimestamps) {
    if (!hasTimestamps) return raw;
    const T = window.FlomoTranscript;
    if (!T || typeof T.linkifyTimestamps !== 'function') return raw;

    const info = video && video.info;
    if (!info) return raw;

    return T.linkifyTimestamps(raw, {
        buildUrl: (tSec) => T.buildTimestampUrl(info, tSec),
        durationSec: Number(video.durationSec) || 0
    });
}

// 字幕总结主流程：
// - ≤ 3 万字：单次调用（覆盖 1 小时视频，绝大多数场景）
// - > 3 万字：按时间戳边界分片 → 每片 3–5 条要点（并发 2）→ 归并成最终摘要
// 进度通过 onProgress(done, total) 回调，按钮显示 `总结中… (2/5)`。
async function generateVideoSummary(video, signal, onProgress) {
    const config = await readAIConfig();

    const T = window.FlomoTranscript;
    if (!T) {
        throw new Error('字幕模块未加载，请刷新页面后重试');
    }

    const segments = Array.isArray(video.segments) ? video.segments : [];
    const hasTimestamps = segments.length > 0;
    const text = String(video.text || '');
    const report = typeof onProgress === 'function' ? onProgress : () => {};

    // ---- 短字幕：单次调用 ----
    if (text.length <= TRANSCRIPT_LIMITS.maxInputChars) {
        const systemPrompt = hasTimestamps ? VIDEO_SYSTEM_PROMPT : VIDEO_SYSTEM_PROMPT_NO_TS;
        const diag = startDiagnostics({
            source: 'video',
            adapter: video.info && video.info.source,
            track: { lang: video.lang || '', kind: video.trackKind || 'unknown' },
            charCount: text.length,
            chunkCount: 1,
            truncated: false,
            model: config.model,
            baseUrl: config.baseUrl,
            promptVersion: hasTimestamps ? 'video-v1' : 'video-no-ts-v1',
            systemPrompt: systemPrompt,
            userInput: text
        });

        try {
            const raw = await callChatCompletion(systemPrompt, text, config, signal);
            diag.rawResponse = raw;
            return finalizeVideoSummary(raw, video, hasTimestamps);
        } catch (error) {
            diag.error = { stage: 'ai-call', message: error.message };
            throw error;
        }
    }

    // ---- 长字幕：map-reduce ----
    const chunked = hasTimestamps
        ? T.chunkSegments(segments, {
            chunkChars: TRANSCRIPT_LIMITS.chunkChars,
            maxChunks: TRANSCRIPT_LIMITS.maxChunks
        })
        : T.chunkText(text, {
            chunkChars: TRANSCRIPT_LIMITS.chunkChars,
            maxChunks: TRANSCRIPT_LIMITS.maxChunks
        });

    const totalSteps = chunked.chunks.length + 1;   // 分片数 + 最后一次归并
    const mapPrompt = hasTimestamps ? VIDEO_MAP_SYSTEM_PROMPT : VIDEO_MAP_SYSTEM_PROMPT_NO_TS;
    const reducePrompt = hasTimestamps ? VIDEO_REDUCE_SYSTEM_PROMPT : VIDEO_REDUCE_SYSTEM_PROMPT_NO_TS;

    const diag = startDiagnostics({
        source: 'video',
        adapter: video.info && video.info.source,
        track: { lang: video.lang || '', kind: video.trackKind || 'unknown' },
        charCount: text.length,
        chunkCount: chunked.chunks.length,
        truncated: chunked.truncated,
        model: config.model,
        baseUrl: config.baseUrl,
        promptVersion: 'video-map-reduce-v1',
        // 诊断日志里把两个阶段的 Prompt 都留下，否则无法复现归并阶段的偏差
        systemPrompt: mapPrompt + '\n\n===== 归并阶段 =====\n\n' + reducePrompt,
        userInput: text
    });

    try {
        const results = new Array(chunked.chunks.length);
        let nextIndex = 0;
        let done = 0;

        // 并发上限 2：既压住限流风险，又比串行快一倍
        const workerCount = Math.min(TRANSCRIPT_LIMITS.concurrency, chunked.chunks.length);
        const workers = [];
        for (let w = 0; w < workerCount; w++) {
            workers.push((async () => {
                while (true) {
                    if (signal && signal.aborted) throw createAbortError();
                    const index = nextIndex++;
                    if (index >= chunked.chunks.length) return;
                    const part = await callChatCompletion(mapPrompt, chunked.chunks[index].text, config, signal);
                    results[index] = String(part || '').trim();
                    done++;
                    report(done, totalSteps);
                }
            })());
        }
        await Promise.all(workers);

        // 归并输入保留每片原有时间戳；Prompt 明令只许复制，禁止在归并轮重新估算
        const merged = results.map((r, i) => '【第 ' + (i + 1) + ' 段】\n' + r).join('\n\n');
        report(chunked.chunks.length, totalSteps);

        const raw = await callChatCompletion(reducePrompt, merged, config, signal);
        diag.rawResponse = raw;

        let finalText = finalizeVideoSummary(raw, video, hasTimestamps);
        if (chunked.truncated) {
            finalText += '\n\n字幕过长，仅总结前 ' + chunked.chunks.length + ' 段';
        }
        return finalText;
    } catch (error) {
        diag.error = { stage: 'ai-call', message: error.message };
        throw error;
    }
}


// ========== 富文本编辑器功能 ==========

let currentEditor = null;
let floatingToolbar = null;

// 初始化所有富文本编辑器
function initializeRichEditors() {
    const shadow = document.querySelector('#flomo-sidebar-host')?.shadowRoot;
    if (!shadow) return;
    
    const editors = shadow.querySelectorAll('.rich-editor');
    editors.forEach(editor => {
        initializeRichEditor(editor);
    });

    // 供 key-blocker.js 在 window 捕获阶段拦截 paste 后同步转发给富文本编辑器清格式：
    // 既阻断飞书等宿主页拦截粘贴，又保证外部复制的高亮/字号/颜色被彻底剥离。
    window.__flomoHandleRichPaste = (e, rawTarget) => {
        const el = rawTarget && rawTarget.nodeType === Node.ELEMENT_NODE
            ? rawTarget
            : (rawTarget && rawTarget.parentElement);
        const editor = el && typeof el.closest === 'function' ? el.closest('.rich-editor') : null;
        if (!editor) return;
        handlePaste.call(editor, e);
    };

    // 初始化浮动工具栏
    createFloatingToolbar();

    // 初始化固定工具栏
    initializeFixedToolbars();

    // 监听全局选择变化，显示/隐藏浮动工具栏
    document.addEventListener('selectionchange', handleSelectionChange);

    // 点击外部隐藏浮动工具栏
    document.addEventListener('mousedown', (e) => {
        if (floatingToolbar && !floatingToolbar.contains(e.target) && !isInEditor(e.target)) {
            hideFloatingToolbar();
        }
    });
}

// 判断元素是否在编辑器内
function isInEditor(element) {
    if (!element) return false;
    // selection 的 anchorNode/commonAncestorContainer 经常是文本节点，
    // 文本节点没有 closest 方法（直接调用会抛 TypeError），取其父元素再判断
    if (element.nodeType !== Node.ELEMENT_NODE) {
        element = element.parentElement;
    }
    if (!element || typeof element.closest !== 'function') return false;

    // 检查元素是否在 Shadow DOM 中的编辑器内
    const host = document.querySelector('#flomo-sidebar-host');
    if (host && host.shadowRoot) {
        // 检查元素是否是 Shadow DOM 中的某个元素
        const shadow = host.shadowRoot;
        const editors = shadow.querySelectorAll('.rich-editor');
        for (const editor of editors) {
            if (editor.contains(element)) {
                return true;
            }
        }
    }
    return element.closest('.rich-editor') !== null;
}

// 初始化单个富文本编辑器
function initializeRichEditor(editor) {
    // 处理粘贴事件（支持图片粘贴）
    editor.addEventListener('paste', handlePaste);

    // 绑定快捷键
    bindKeyboardShortcuts(editor);

    // 自动调整高度
    editor.addEventListener('input', () => {
        autoResizeEditor(editor);
    });

    // 聚焦时更新当前编辑器
    editor.addEventListener('focus', () => {
        currentEditor = editor;
    });

    // 初始高度调整
    autoResizeEditor(editor);
}

// 自动调整编辑器高度
function autoResizeEditor(editor) {
    editor.style.height = 'auto';
    const minHeight = 80;
    const newHeight = Math.max(minHeight, editor.scrollHeight);
    editor.style.height = newHeight + 'px';
}

// 创建浮动工具栏
function createFloatingToolbar() {
    // 如果已存在，先移除
    if (floatingToolbar && floatingToolbar.parentNode) {
        floatingToolbar.parentNode.removeChild(floatingToolbar);
    }
    
    floatingToolbar = document.createElement('div');
    floatingToolbar.style.cssText = `
        position: fixed !important;
        display: none !important;
        gap: 4px !important;
        padding: 4px 8px !important;
        background: white !important;
        border-radius: 6px !important;
        box-shadow: 0 2px 12px rgba(0, 0, 0, 0.15) !important;
        border: 1px solid #eee !important;
        z-index: 2147483647 !important;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
    `;
    floatingToolbar.innerHTML = trustedHtml(`
        <button type="button" class="toolbar-btn" data-command="bold" title="加粗 (Ctrl+B)" style="
            display: flex; align-items: center; justify-content: center; width: 32px; height: 32px;
            border: none; background: transparent; border-radius: 4px; cursor: pointer;
            font-size: 14px; color: #666; font-weight: 700; font-family: inherit;
        ">B</button>
        <button type="button" class="toolbar-btn" data-command="underline" title="Flomo 不支持下划线，已禁用" disabled style="
            display: flex; align-items: center; justify-content: center; width: 32px; height: 32px;
            border: none; background: transparent; border-radius: 4px; cursor: not-allowed;
            font-size: 14px; color: #999; text-decoration: underline; font-family: inherit;
        ">U</button>
        <button type="button" class="toolbar-btn" data-command="hiliteColor" data-value="#ffeb3b" title="Flomo 不支持高亮，已禁用" disabled style="
            display: flex; align-items: center; justify-content: center; width: 32px; height: 32px;
            border: none; background: transparent; border-radius: 4px; cursor: not-allowed;
            font-size: 14px; color: #999; font-family: inherit;
        "><span style="border-bottom: 2px solid #ccc; font-weight: 700;">H</span></button>
        <button type="button" class="toolbar-btn" data-command="insertUnorderedList" title="无序列表" style="
            display: flex; align-items: center; justify-content: center; width: 32px; height: 32px;
            border: none; background: transparent; border-radius: 4px; cursor: pointer;
            font-size: 14px; color: #666; font-family: inherit;
        ">≡</button>
        <button type="button" class="toolbar-btn" data-command="insertOrderedList" title="有序列表" style="
            display: flex; align-items: center; justify-content: center; width: 32px; height: 32px;
            border: none; background: transparent; border-radius: 4px; cursor: pointer;
            font-size: 14px; color: #666; font-family: inherit;
        ">1.</button>
    `);

    // 绑定按钮事件
    floatingToolbar.querySelectorAll('.toolbar-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const command = btn.dataset.command;
            const value = btn.dataset.value;
            execCommand(command, value);
            updateToolbarState();
        });
    });

    document.body.appendChild(floatingToolbar);
}

// 初始化固定工具栏
function initializeFixedToolbars() {
    const shadow = document.querySelector('#flomo-sidebar-host')?.shadowRoot;
    if (!shadow) return;
    
    shadow.querySelectorAll('.editor-toolbar').forEach(toolbar => {
        toolbar.querySelectorAll('.toolbar-btn:not(.upload-btn)').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                const command = btn.dataset.command;
                const value = btn.dataset.value;
                const targetId = toolbar.dataset.target;
                const targetEditor = shadow.getElementById(targetId);

                if (targetEditor) {
                    targetEditor.focus();
                    execCommand(command, value);
                    updateToolbarState();
                }
            });
        });

        // 图片上传按钮（仅在启用时绑定）
        if (ENABLE_IMAGE_UPLOAD) {
            const uploadBtn = toolbar.querySelector('.upload-btn');
            if (uploadBtn) {
                uploadBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    const targetId = uploadBtn.dataset.target;
                    triggerImageUpload(targetId);
                });
            }
        }
    });
}

// 处理选择变化
function handleSelectionChange() {
    const selection = window.getSelection();
    const range = selection.rangeCount > 0 ? selection.getRangeAt(0) : null;

    if (!range || range.collapsed || !isInEditor(range.commonAncestorContainer)) {
        hideFloatingToolbar();
        return;
    }

    // 延迟显示，避免频繁闪烁
    clearTimeout(window.toolbarTimeout);
    window.toolbarTimeout = setTimeout(() => {
        const newSelection = window.getSelection();
        if (newSelection.rangeCount > 0 && !newSelection.getRangeAt(0).collapsed) {
            showFloatingToolbar(newSelection);
        }
    }, 200);
}

// 显示浮动工具栏
function showFloatingToolbar(selection) {
    if (!floatingToolbar) return;

    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    const editor = range.commonAncestorContainer.closest?.('.rich-editor') ||
                    range.commonAncestorContainer.parentElement?.closest('.rich-editor');

    if (!editor) return;

    // 计算位置（相对于视口）
    const toolbarHeight = 40;
    const offset = 8;
    let top = rect.top - toolbarHeight - offset;
    let left = rect.left + (rect.width / 2);

    // 如果上方空间不足，显示在下方
    if (top < 10) {
        top = rect.bottom + offset;
    }

    floatingToolbar.style.top = top + 'px';
    floatingToolbar.style.left = left + 'px';
    floatingToolbar.style.transform = 'translateX(-50%)';
    floatingToolbar.style.display = 'flex';

    updateToolbarState();
}

// 隐藏浮动工具栏
function hideFloatingToolbar() {
    if (floatingToolbar) {
        floatingToolbar.style.display = 'none';
    }
}

// 执行编辑命令（智能切换：已激活则取消，未激活则添加）
function execCommand(command, value = null) {
    // 处理 hiliteColor 特殊逻辑
    if (command === 'hiliteColor') {
        const isActive = document.queryCommandValue('hiliteColor') === value;
        if (isActive) {
            // 如果已高亮，则取消高亮（设置为透明背景）
            document.execCommand('hiliteColor', false, 'transparent');
        } else {
            document.execCommand(command, false, value);
        }
        return;
    }

    // 其他命令（加粗、下划线等）
    try {
        const isActive = document.queryCommandState(command);
        if (isActive) {
            // 如果已激活，则移除格式
            document.execCommand(command, false, null);
        } else {
            // 如果未激活，则添加格式
            document.execCommand(command, false, value);
        }
    } catch (e) {
        // 如果 queryCommandState 失败，直接执行命令
        document.execCommand(command, false, value);
    }
}

// 更新工具栏按钮状态
function updateToolbarState() {
    if (!floatingToolbar) return;

    floatingToolbar.querySelectorAll('.toolbar-btn').forEach(btn => {
        const command = btn.dataset.command;
        try {
            const isActive = document.queryCommandState(command);
            if (isActive) {
                btn.style.background = 'rgb(48, 207, 121)';
                btn.style.color = 'white';
            } else {
                btn.style.background = 'transparent';
                btn.style.color = '#666';
            }
        } catch (e) {
            // 某些命令可能不支持 queryCommandState
        }
    });
}

// 绑定键盘快捷键和 Enter 键格式处理
function bindKeyboardShortcuts(editor) {
    // 跟踪当前按下的键
    let isEnterPressed = false;

    // 阻止富文本编辑器中的空格键事件传播到页面
    // 使用 stopImmediatePropagation 可阻止同一元素上的其他监听器
    const stopSpacePropagation = (e) => {
        if (e.key === ' ' || e.code === 'Space') {
            e.stopPropagation();
            e.stopImmediatePropagation();
        }
    };
    editor.addEventListener('keydown', stopSpacePropagation);
    editor.addEventListener('keyup', stopSpacePropagation);

    editor.addEventListener('keydown', (e) => {
        // 快捷键处理（仅保留 Flomo 支持的加粗，禁用 Ctrl/Cmd+I 斜体）
        if (e.ctrlKey || e.metaKey) {
            switch (e.key.toLowerCase()) {
                case 'b':
                    e.preventDefault();
                    execCommand('bold');
                    updateToolbarState();
                    return;
                case 'i':
                    e.preventDefault();
                    return;
            }
        }

        // Enter 键处理：阻止格式延续到新段落
        if (e.key === 'Enter' && !e.shiftKey) {
            // 记录当前激活的格式
            const activeFormats = [];
            try {
                if (document.queryCommandState('bold')) activeFormats.push('bold');
                if (document.queryCommandState('italic')) activeFormats.push('italic');
                if (document.queryCommandState('underline')) activeFormats.push('underline');
                const hiliteColor = document.queryCommandValue('hiliteColor');
                if (hiliteColor && hiliteColor !== 'transparent' && hiliteColor !== 'rgba(0, 0, 0, 0)') {
                    activeFormats.push({ cmd: 'hiliteColor', value: hiliteColor });
                }
            } catch (e) {
                // 忽略错误
            }

            // 如果当前有激活的格式，在 Enter 后清除它们
            if (activeFormats.length > 0) {
                // 使用 setTimeout 在浏览器处理完 Enter 键后执行
                setTimeout(() => {
                    activeFormats.forEach(fmt => {
                        if (typeof fmt === 'string') {
                            // 简单的命令，直接切换取消
                            try {
                                document.execCommand(fmt, false, null);
                            } catch (e) {}
                        } else {
                            // 高亮颜色，设置为透明
                            try {
                                document.execCommand(fmt.cmd, false, 'transparent');
                            } catch (e) {}
                        }
                    });
                }, 10);
            }
        }
    });
}

// 粘贴纯文本辅助：优先使用 execCommand('insertText') 以保留浏览器原生撤销栈（Cmd+Z）
function insertPlainTextAtCursor(editor, text) {
    if (!text) return;
    try {
        if (document.execCommand('insertText', false, text)) {
            return;
        }
    } catch (e) {}

    const shadow = document.querySelector('#flomo-sidebar-host')?.shadowRoot;
    const sel = (shadow && typeof shadow.getSelection === 'function' ? shadow.getSelection() : null)
        || window.getSelection();
    if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const node = document.createTextNode(text);
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
    } else if (editor) {
        editor.appendChild(document.createTextNode(text));
    }
}

// 处理粘贴事件：统一清除外部网页富文本格式，按纯文本插入，
// 避免从公众号/飞书/暗黑网页复制时带入异色背景、超大字号或不兼容的嵌套 HTML 标签。
function handlePaste(e) {
    // 防止在无 key-blocker 场景或转发链路上重复处理同一次 paste
    if (e.defaultPrevented) return;
    const clipboard = e.clipboardData;
    if (!clipboard) {
        setTimeout(() => autoResizeEditor(this), 0);
        return;
    }

    // 仅在显式开启图片上传时处理图片粘贴（当前默认禁用）
    if (ENABLE_IMAGE_UPLOAD && clipboard.items) {
        for (let i = 0; i < clipboard.items.length; i++) {
            if (clipboard.items[i].type.indexOf('image') !== -1) {
                e.preventDefault();
                const blob = clipboard.items[i].getAsFile();
                uploadImage(blob, this);
                return;
            }
        }
    }

    e.preventDefault();
    const plain = String(clipboard.getData('text/plain') || '').replace(/\r\n?/g, '\n');
    if (plain) {
        insertPlainTextAtCursor(this, plain);
    }
    setTimeout(() => autoResizeEditor(this), 0);
}

// ============================================================
// 图片上传功能（当前已禁用）
// 原因：Flomo Webhook 暂不支持 Base64 图片传递
// 前端上传入口已隐藏（ENABLE_IMAGE_UPLOAD = false）
// 以下代码保留，以便未来 Flomo 支持图片时快速恢复
// ============================================================

// 触发图片上传
function triggerImageUpload(targetId) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = (e) => {
        const file = e.target.files[0];
        if (file) {
            const shadow = document.querySelector('#flomo-sidebar-host')?.shadowRoot;
            if (!shadow) return;
            const editor = shadow.getElementById(targetId);
            if (editor) {
                editor.focus();
                uploadImage(file, editor);
            }
        }
    };
    input.click();
}

// 压缩图片（限制最大宽度 1200px，JPEG 质量 0.8）
function compressImage(base64Url, callback) {
    const img = new Image();
    img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');

        const maxWidth = 1200;
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
            height = Math.round(height * (maxWidth / width));
            width = maxWidth;
        }

        canvas.width = width;
        canvas.height = height;
        ctx.drawImage(img, 0, 0, width, height);

        // 转为 JPEG base64，质量 0.8，大幅减小体积
        const compressed = canvas.toDataURL('image/jpeg', 0.8);
        callback(compressed);
    };
    img.onerror = () => {
        // 压缩失败时回退到原图
        callback(base64Url);
    };
    img.src = base64Url;
}

// 上传图片（使用 Base64 方案，带压缩）
function uploadImage(file, editor) {
    const reader = new FileReader();
    reader.onload = (e) => {
        const base64Url = e.target.result;
        // 对图片进行压缩后再插入，避免 base64 过大导致 flomo webhook 拒绝
        compressImage(base64Url, (compressedUrl) => {
            insertImage(compressedUrl, editor);
        });
    };
    reader.readAsDataURL(file);
}

// 在编辑器中插入图片
function insertImage(url, editor) {
    editor.focus();
    const img = document.createElement('img');
    img.src = url;
    img.style.maxWidth = '100%';
    img.style.borderRadius = '4px';
    img.style.margin = '8px 0';
    img.dataset.editorImage = 'true'; // 标记为编辑器图片

    // 插入到光标位置
    const selection = window.getSelection();
    if (selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        range.insertNode(img);
        range.collapse(false);
    } else {
        editor.appendChild(img);
    }

    // 插入换行
    const br = document.createElement('br');
    editor.appendChild(br);

    autoResizeEditor(editor);

    // 添加缩略图到预览区域
    addImageThumbnail(editor.id, url);
}

// 添加图片缩略图到预览区域
function addImageThumbnail(editorId, url) {
    const previewContainer = getShadowElement(`#${editorId}-images`);
    if (!previewContainer) return;

    const thumb = document.createElement('div');
    thumb.className = 'image-thumb';
    thumb.dataset.imageUrl = url;
    thumb.innerHTML = trustedHtml(`
        <img src="${url}" />
        <button type="button" class="remove-image" title="删除">×</button>
    `);

    // 添加删除功能
    thumb.querySelector('.remove-image').addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        thumb.remove();
        // 从编辑器中移除对应图片
        removeImageFromEditor(editorId, url);
        // 更新预览区域显示状态
        updatePreviewVisibility(editorId);
    });

    previewContainer.appendChild(thumb);
    previewContainer.style.display = 'flex';
}

// 更新预览区域可见性
function updatePreviewVisibility(editorId) {
    const previewContainer = getShadowElement(`#${editorId}-images`);
    if (!previewContainer) return;

    const thumbs = previewContainer.querySelectorAll('.image-thumb');
    previewContainer.style.display = thumbs.length > 0 ? 'flex' : 'none';
}

// 从编辑器中移除图片
function removeImageFromEditor(editorId, url) {
    const shadow = document.querySelector('#flomo-sidebar-host')?.shadowRoot;
    if (!shadow) return;

    const editor = shadow.getElementById(editorId);
    if (!editor) return;

    // 查找并移除对应图片元素
    const images = editor.querySelectorAll('img');
    images.forEach(img => {
        if (img.src === url) {
            img.remove();
        }
    });

    autoResizeEditor(editor);
}

// 将 HTML 转换为 Markdown
// 使用 DOM 解析方式，在任意嵌套层级都保持块级元素（div/p/ul/ol）的正确换行分隔，
// 避免 Chrome contentEditable 把 <ol> 嵌套进 <li>/<ul>/<div> 时被 .join('') 粘在同一行。
function htmlToMarkdown(html) {
    if (!html) return '';

    // 创建一个临时的 div 来解析 HTML
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = trustedHtml(html.trim());

    const blockTags = new Set(['div', 'p', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre']);
    function isBlockElement(node) {
        return node && node.nodeType === Node.ELEMENT_NODE && blockTags.has(node.tagName.toLowerCase());
    }
    function isListElement(node) {
        if (!node || node.nodeType !== Node.ELEMENT_NODE) return false;
        const t = node.tagName.toLowerCase();
        return t === 'ul' || t === 'ol';
    }

    // 安全包裹加粗：
    // 1. 首尾空格移到 ** 外侧，防止吞掉相邻空格；
    // 2. 跨多行内容按非空行分别包裹，避免跨行 **a\nb** 在 Flomo 中解析失败露出原始星号；
    // 3. 已完整被 **...** 包裹的不再重复套成 ****...****。
    function wrapBold(raw) {
        if (!raw || !raw.trim()) return raw || '';
        const lead = raw.match(/^[ \t]*/)[0];
        const trail = raw.match(/[ \t]*$/)[0];
        const core = raw.slice(lead.length, raw.length - trail.length);
        if (!core) return raw;
        const wrapped = core.split('\n').map((line) => {
            const m = line.match(/^([ \t]*)(.*?)([ \t]*)$/);
            const inner = m ? m[2] : line.trim();
            if (!inner) return '';
            if (/^\*\*[\s\S]+\*\*$/.test(inner)) return (m ? m[1] : '') + inner + (m ? m[3] : '');
            return (m ? m[1] : '') + '**' + inner + '**' + (m ? m[3] : '');
        }).join('\n');
        return lead + wrapped + trail;
    }

    // 判断 inline span/font 是否带加粗样式（font-weight: bold / 600+）
    function isBoldStyle(node, styleAttr) {
        const fw = (node.style && node.style.fontWeight) ? String(node.style.fontWeight).toLowerCase() : '';
        if (fw === 'bold' || fw === 'bolder' || (Number(fw) >= 600)) return true;
        const m = String(styleAttr || '').match(/font-weight\s*:\s*([^;]+)/i);
        if (m) {
            const v = m[1].trim().toLowerCase();
            if (v === 'bold' || v === 'bolder' || Number(v) >= 600) return true;
        }
        return false;
    }

    // 判断颜色是否是高亮黄（处理 rgb/rgba/hex/颜色名等多种写法）
    function isHighlightColor(color) {
        if (!color) return false;
        const normalized = color.toLowerCase().replace(/\s/g, '');
        const yellowValues = new Set([
            '#ffeb3b',
            'rgb(255,235,59)',
            'rgba(255,235,59,1)',
            'rgba(255,235,59)',
            'yellow'
        ]);
        return yellowValues.has(normalized);
    }

    // 块级感知的子节点拼接：
    // - 常规容器遇到块级子节点（div/p/ul/ol）插入 \n\n；
    // - <li> 内部遇到普通 div/p 仅插入单 \n 保持归属，遇到嵌套 <ul>/<ol> 时强制 \n\n 独立成新列表，
    //   彻底杜绝「--感想1. 点击的分点」黏连。
    function serializeChildren(parentNode, opts) {
        const inListItem = !!(opts && opts.inListItem);
        const children = Array.from(parentNode.childNodes);
        let out = '';
        let lastWasBlock = false;
        let lastWasList = false;

        for (let i = 0; i < children.length; i++) {
            const node = children[i];
            const isBlock = isBlockElement(node);
            const isList = isListElement(node);
            const text = processNode(node);

            if (!text) continue;
            if (isBlock && !text.trim()) continue;
            if (!isBlock && !out && !text.trim()) continue;

            if (out && (isBlock || lastWasBlock)) {
                out = out.replace(/[ \t]+$/, '');
                const sep = (!inListItem || isList || lastWasList) ? '\n\n' : '\n';
                out += sep + text.replace(/^[ \t]+/, '');
            } else {
                out += text;
            }
            lastWasBlock = isBlock;
            lastWasList = isList;
        }
        return out;
    }

    // 序列化 <ul> / <ol>：支持常规 <li>，同时兼容 Chrome contentEditable
    // 在 <ul> 内直接插入 <ol>（或在 <ol> 内直接插入 <ul>）的非标准嵌套结构
    function serializeList(listNode, ordered) {
        const chunks = [];
        let index = 1;
        const children = Array.from(listNode.children);

        for (let i = 0; i < children.length; i++) {
            const child = children[i];
            const tag = child.tagName.toLowerCase();
            if (tag === 'li') {
                const liContent = serializeChildren(child, { inListItem: true }).trim();
                if (!liContent) continue;
                const prefix = ordered ? ((index++) + '. ') : '- ';
                chunks.push({ text: prefix + liContent, isSubList: false });
            } else if (tag === 'ul' || tag === 'ol') {
                const sub = serializeList(child, tag === 'ol');
                if (sub) chunks.push({ text: sub, isSubList: true });
            }
        }

        let res = '';
        for (let i = 0; i < chunks.length; i++) {
            if (i > 0) {
                const needBlank = chunks[i].isSubList || chunks[i - 1].isSubList;
                res += needBlank ? '\n\n' : '\n';
            }
            res += chunks[i].text;
        }
        return res;
    }

    // 递归处理节点
    function processNode(node) {
        // 文本节点
        if (node.nodeType === Node.TEXT_NODE) {
            return node.textContent;
        }

        // 元素节点
        if (node.nodeType === Node.ELEMENT_NODE) {
            const tagName = node.tagName.toLowerCase();

            switch (tagName) {
                case 'ul':
                    return serializeList(node, false);
                case 'ol':
                    return serializeList(node, true);
                case 'div':
                case 'p':
                    return serializeChildren(node).trim();
                case 'li':
                    return serializeChildren(node, { inListItem: true }).trim();
                case 'br':
                    return '\n';
                case 'img': {
                    const src = node.getAttribute('src') || '';
                    return '![图片](' + src + ')';
                }
                case 'a': {
                    // 视频摘要的时间戳是真实 <a>（侧边栏里可点），提交前要转成 Markdown 链接。
                    // 没有 href 时退化成纯文本，避免产出 "[]()" 这种坏链接。
                    const href = node.getAttribute('href') || '';
                    const label = serializeChildren(node).trim();
                    return href ? '[' + label + '](' + href + ')' : label;
                }
                default: {
                    const childContent = serializeChildren(node);
                    if (tagName === 'b' || tagName === 'strong') {
                        return wrapBold(childContent);
                    }
                    if (tagName === 'i' || tagName === 'em') {
                        // Flomo 不支持 *斜体*（会露出原始星号），退化为纯文本
                        return childContent;
                    }
                    if (tagName === 'u' || tagName === 'mark') {
                        // Flomo 不支持 <u> 与 ==高亮==，统一 fallback 到加粗
                        return wrapBold(childContent);
                    }
                    if (tagName === 'span' || tagName === 'font') {
                        const style = node.getAttribute('style') || '';
                        const bgColor = node.style ? node.style.backgroundColor : '';
                        if (isHighlightColor(bgColor) || isHighlightColor(style)) {
                            return wrapBold(childContent);
                        }
                        const textDecoration = (node.style && node.style.textDecoration) || '';
                        const normalizedStyle = style.replace(/\s/g, '').toLowerCase();
                        if (textDecoration.includes('underline') || normalizedStyle.includes('text-decoration:underline') || normalizedStyle.includes('text-decoration-line:underline')) {
                            return wrapBold(childContent);
                        }
                        if (isBoldStyle(node, style)) {
                            return wrapBold(childContent);
                        }
                        return childContent;
                    }
                    return childContent;
                }
            }
        }

        return '';
    }

    let md = serializeChildren(tempDiv);

    // 解码 HTML 实体
    const entities = {
        '&nbsp;': ' ',
        '&lt;': '<',
        '&gt;': '>',
        '&amp;': '&',
        '&quot;': '"',
        '&#39;': "'",
        '&mdash;': '—',
        '&ndash;': '–'
    };
    Object.keys(entities).forEach(entity => {
        md = md.split(entity).join(entities[entity]);
    });

    // 清理多余空行（保留最多两个连续换行）
    md = md.replace(/\n{3,}/g, '\n\n');

    // 移除开头和结尾的空白
    md = md.trim();

    return md;
}

// 获取编辑器的 Markdown 内容
function getEditorMarkdown(editorId) {
    const shadow = document.querySelector('#flomo-sidebar-host')?.shadowRoot;
    if (!shadow) return '';
    const editor = shadow.getElementById(editorId);
    if (!editor) return '';
    return htmlToMarkdown(editor.innerHTML);
}

})(); // IIFE 结束（防重复注入保护）
} // if (window.__flomoContentScriptLoaded) else 分支结束