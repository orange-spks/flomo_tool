// ========== 防重复注入保护 ==========
// 背景：MV3 Service Worker 休眠后内存中的注入状态会丢失，background 可能把本脚本
// 重复注入同一页面。顶层 const 在全局词法环境中重复声明会导致整脚本 SyntaxError
// （所有功能失效且难以排查），因此用 IIFE 包裹隔离作用域 + 全局标记跳过重复执行。
// 注意：background.js 侧也有 ping 检测兜底，两处是双保险。
if (window.__flomoContentScriptLoaded) {
    console.log('[Flomo] content.js 已加载过，跳过重复注入');
} else {
window.__flomoContentScriptLoaded = true;
window.__flomoContentScriptVersion = '2026-12-02-v10';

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

// Shadow DOM 样式 - 完全隔离
const SHADOW_STYLE = `
    :host {
        all: initial !important;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif !important;
    }
    
    * {
        box-sizing: border-box !important;
    }
    
    .flomo-sidebar {
        position: fixed !important;
        top: 0 !important;
        right: 0 !important;
        width: 400px !important;
        height: 100vh !important;
        height: 100dvh !important;
        background: white !important;
        box-shadow: -2px 0 8px rgba(0, 0, 0, 0.15) !important;
        z-index: 2147483647 !important;
        /* 顶部留 56px：右上角四个按钮占 16~44，内容若从 28px 起会滑到图标下方 */
        padding: 56px 28px 28px !important;
        display: flex !important;
        flex-direction: column !important;
        font-size: 13px !important;
        line-height: 1.5 !important;
        color: #333 !important;
        overflow: hidden !important;
        pointer-events: auto !important;
    }

    /* Flomo 跳转按钮：位于 Pin 按钮左侧，点击在新标签页打开 flomo 网站 */
    .flomo-link-btn {
        position: absolute !important;
        top: 16px !important;
        right: 88px !important;
        width: 28px !important;
        height: 28px !important;
        border: none !important;
        background: rgba(0,0,0,0.035) !important;
        border-radius: 4px !important;
        cursor: pointer !important;
        padding: 0 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        opacity: 0.6 !important;
        transition: opacity 0.2s ease, background 0.2s ease !important;
        z-index: 10000 !important;
        pointer-events: auto !important;
        color: #666 !important;
        text-decoration: none !important;
    }

    .flomo-link-btn:hover {
        opacity: 1 !important;
        background: rgba(48, 207, 121, 0.1) !important;
        color: rgb(39, 179, 104) !important;
    }

    /* Pin 按钮：位于关闭按钮左侧，用于固定侧边栏，使用极简 SVG 图钉图标 */
    /* 设置入口：与顶部其它三个按钮同规格，排在最左侧 */
    .settings-icon-btn {
        position: absolute !important;
        top: 16px !important;
        right: 124px !important;
        width: 28px !important;
        height: 28px !important;
        border: none !important;
        background: rgba(0,0,0,0.035) !important;
        border-radius: 4px !important;
        cursor: pointer !important;
        padding: 0 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        opacity: 0.6 !important;
        transition: opacity 0.2s ease, background 0.2s ease, color 0.2s ease !important;
        z-index: 10000 !important;
        pointer-events: auto !important;
        color: #666 !important;
    }

    .settings-icon-btn:hover {
        opacity: 1 !important;
        background: rgba(48, 207, 121, 0.1) !important;
        color: rgb(39, 179, 104) !important;
    }

    .pin-btn {
        position: absolute !important;
        top: 16px !important;
        right: 52px !important;
        width: 28px !important;
        height: 28px !important;
        border: none !important;
        background: rgba(0,0,0,0.035) !important;
        border-radius: 4px !important;
        cursor: pointer !important;
        padding: 0 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        opacity: 0.6 !important;
        transition: opacity 0.2s ease, background 0.2s ease, color 0.2s ease !important;
        z-index: 10000 !important;
        pointer-events: auto !important;
        color: #666 !important;
    }

    .pin-btn:hover {
        opacity: 1 !important;
    }

    /* Pin 激活态：固定时高亮显示 */
    .pin-btn.pinned {
        opacity: 1 !important;
        background: rgba(48, 207, 121, 0.15) !important;
        color: rgb(48, 207, 121) !important;
    }

    .close-btn {
        position: absolute !important;
        top: 16px !important;
        right: 16px !important;
        width: 28px !important;
        height: 28px !important;
        border: none !important;
        background: rgba(0,0,0,0.035) !important;
        border-radius: 4px !important;
        cursor: pointer !important;
        padding: 0 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        opacity: 0.6 !important;
        transition: opacity 0.2s ease, background 0.2s ease !important;
        z-index: 10000 !important;
        pointer-events: auto !important;
    }

    .close-btn:hover {
        opacity: 1 !important;
    }

    .close-btn::before,
    .close-btn::after {
        content: '' !important;
        position: absolute !important;
        width: 16px !important;
        height: 2px !important;
        background-color: #333 !important;
        border-radius: 1px !important;
    }

    .close-btn::before {
        transform: rotate(45deg) !important;
    }

    .close-btn::after {
        transform: rotate(-45deg) !important;
    }

    .sidebar-container {
        display: flex !important;
        flex-direction: column !important;
        height: 100% !important;
        overflow: hidden !important;
    }

    .input-sections {
        flex: 1 !important;
        overflow-y: auto !important;
        overscroll-behavior: contain !important;
        padding-right: 4px !important;
        margin-right: -4px !important;
    }

    .input-sections::-webkit-scrollbar {
        width: 4px !important;
    }

    .input-sections::-webkit-scrollbar-track {
        background: #f5f5f5 !important;
        border-radius: 2px !important;
    }

    .input-sections::-webkit-scrollbar-thumb {
        background: #ddd !important;
        border-radius: 2px !important;
    }

    .input-group {
        margin-bottom: 20px !important;
    }

    .input-group label {
        display: block !important;
        margin-bottom: 8px !important;
        font-weight: 600 !important;
        color: #333 !important;
        font-size: 13px !important;
    }

    textarea, .rich-editor {
        width: 100% !important;
        padding: 8px 12px !important;
        border: 1px solid #ddd !important;
        border-radius: 6px !important;
        min-height: 36px !important;
        font-size: 13px !important;
        line-height: 1.6 !important;
        transition: all 0.2s ease !important;
        background: white !important;
        outline: none !important;
        font-family: inherit !important;
        resize: none !important;
    }

    textarea:focus, .rich-editor:focus {
        border-color: rgb(48, 207, 121) !important;
        box-shadow: 0 0 0 2px rgba(48, 207, 121, 0.1) !important;
    }

    .title-input {
        font-weight: 500 !important;
    }

    /* 标题与链接：默认一行，随内容长高但最多两行（超出内部滚动），
       字号比正文小一号（12px / 行高 18px → 一行 30px、两行 48px） */
    #title,
    #link {
        font-size: 12px !important;
        line-height: 18px !important;
        min-height: 30px !important;
        max-height: 48px !important;
        padding-top: 6px !important;
        padding-bottom: 6px !important;
        overflow-y: auto !important;
    }

    /* 带清空按钮的输入框容器 */
    .input-with-clear {
        position: relative !important;
        display: flex !important;
        align-items: center !important;
    }

    .input-with-clear textarea {
        padding-right: 32px !important;
    }

    /* 输入框清空按钮 */
    .clear-input-btn {
        position: absolute !important;
        right: 6px !important;
        top: 50% !important;
        transform: translateY(-50%) !important;
        width: 20px !important;
        height: 20px !important;
        border: none !important;
        background: rgba(0, 0, 0, 0.08) !important;
        border-radius: 50% !important;
        cursor: pointer !important;
        align-items: center !important;
        justify-content: center !important;
        font-size: 14px !important;
        line-height: 1 !important;
        color: #666 !important;
        /* 用 display 而非 opacity 控制显隐：opacity:0 的元素仍在 Tab 序列里，
           键盘用户会停在一个看不见、也点不动的按钮上 */
        display: none !important;
        transition: background 0.2s ease !important;
    }

    /* 显示条件：有内容时显示 ×（空输入框由下面那条互斥规则压住） */
    .input-with-clear:hover .clear-input-btn,
    .input-with-clear textarea:focus ~ .clear-input-btn,
    .input-with-clear textarea:not(:placeholder-shown) ~ .clear-input-btn {
        display: flex !important;
    }

    .clear-input-btn:hover {
        background: rgba(0, 0, 0, 0.15) !important;
    }

    .rich-editor {
        min-height: 80px !important;
        max-height: 300px !important;
        overflow-y: auto !important;
        height: auto !important;
    }

    .rich-editor:empty::before {
        content: attr(placeholder) !important;
        color: #999 !important;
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
        margin: 8px 0 !important;
        padding-left: 24px !important;
    }

    .rich-editor ul {
        list-style-type: disc !important;
    }

    .rich-editor ol {
        list-style-type: decimal !important;
    }

    .rich-editor li {
        margin: 4px 0 !important;
    }

    .rich-editor img {
        max-width: 100% !important;
        border-radius: 4px !important;
        margin: 8px 0 !important;
        display: block !important;
    }

    .editor-toolbar {
        display: flex !important;
        gap: 4px !important;
        margin-top: 6px !important;
        padding: 4px 6px !important;
        background: #f8f8f8 !important;
        border-radius: 4px !important;
        border: 1px solid #eee !important;
    }

    .toolbar-btn {
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        width: 28px !important;
        height: 28px !important;
        border: none !important;
        background: transparent !important;
        border-radius: 4px !important;
        cursor: pointer !important;
        font-size: 13px !important;
        color: #666 !important;
        transition: all 0.2s ease !important;
        font-weight: 500 !important;
        font-family: inherit !important;
        padding: 0 !important;
    }

    .toolbar-btn:hover {
        background: #e8e8e8 !important;
        color: #333 !important;
    }

    .toolbar-btn:disabled {
        opacity: 0.4 !important;
        cursor: not-allowed !important;
        color: #999 !important;
    }

    .toolbar-btn:disabled:hover {
        background: transparent !important;
    }

    .toolbar-btn.active {
        background: rgb(48, 207, 121) !important;
        color: white !important;
    }

    .toolbar-btn[data-command="bold"] {
        font-weight: 700 !important;
        font-size: 14px !important;
    }

    .toolbar-btn[data-command="underline"] {
        text-decoration: underline !important;
    }

    .toolbar-btn.upload-btn {
        font-size: 16px !important;
        font-weight: 600 !important;
        margin-left: auto !important;
        color: rgb(48, 207, 121) !important;
    }

    .toolbar-btn.upload-btn:hover {
        background: rgba(48, 207, 121, 0.1) !important;
    }

    .ai-summary-btn {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        margin-left: 8px !important;
        padding: 4px 8px !important;
        font-size: 12px !important;
        color: #fff !important;
        background-color: rgb(48, 207, 121) !important;
        border: none !important;
        border-radius: 4px !important;
        cursor: pointer !important;
        transition: all 0.2s ease !important;
        font-family: inherit !important;
    }

    .ai-summary-btn:hover {
        background-color: rgb(39, 179, 104) !important;
    }

    .ai-summary-btn:disabled {
        background-color: #ccc !important;
        cursor: not-allowed !important;
    }

    /* 内容来源胶囊（仅视频页出现）：显示"当前按什么总结"，点击切换。
       用紧凑的胶囊而不是 [文章|视频] 分段控件：400px 宽度下分段控件会挤压标签行。 */
    .source-chip {
        display: inline-flex !important;
        align-items: center !important;
        margin-left: 6px !important;
        padding: 2px 8px !important;
        font-size: 11px !important;
        font-weight: 600 !important;
        line-height: 1.4 !important;
        color: rgb(39, 179, 104) !important;
        background: rgba(48, 207, 121, 0.1) !important;
        border: 1px solid rgba(48, 207, 121, 0.45) !important;
        border-radius: 999px !important;
        cursor: pointer !important;
        font-family: inherit !important;
        vertical-align: middle !important;
        transition: background 0.2s ease, border-color 0.2s ease !important;
    }

    .source-chip:hover {
        background: rgba(48, 207, 121, 0.2) !important;
        border-color: rgb(48, 207, 121) !important;
    }

    /* hidden 必须显式压掉 display：上面的规则带 !important，UA 的 [hidden] 会被压过去 */
    .source-chip[hidden] {
        display: none !important;
    }

    /* 摘要来源标记：成功生成后显示"据字幕总结 / 据页面文字总结" */
    .summary-source-note {
        margin: 0 0 6px !important;
        font-size: 11px !important;
        line-height: 1.4 !important;
        color: #999 !important;
    }

    .summary-source-note[hidden] {
        display: none !important;
    }

    .button-section {
        position: sticky !important;
        bottom: 0 !important;
        left: 0 !important;
        right: 0 !important;
        background: white !important;
        padding: 16px 0 0 !important;
        margin-top: 8px !important;
        /* 不再画分隔线：提交区紧贴编辑区看起来更干净（原先的 1px 上边框像一条多余的分割） */
        z-index: 100 !important;
        flex-shrink: 0 !important;
    }

    #submitBtn {
        display: block !important;
        width: 100% !important;
        padding: 12px !important;
        background-color: rgb(48, 207, 121) !important;
        color: white !important;
        border: none !important;
        border-radius: 6px !important;
        cursor: pointer !important;
        font-weight: 500 !important;
        font-size: 14px !important;
        transition: background-color 0.2s ease !important;
        font-family: inherit !important;
    }

    #submitBtn:hover {
        background-color: rgb(39, 179, 104) !important;
    }

    .message {
        margin-top: 16px !important;
        padding: 12px !important;
        border-radius: 6px !important;
        display: none !important;
        font-size: 13px !important;
    }

    .message.success {
        background-color: rgba(48, 207, 121, 0.1) !important;
        color: rgb(48, 207, 121) !important;
        display: block !important;
    }

    .message.error {
        background-color: #fff2f0 !important;
        color: #ff4d4f !important;
        display: block !important;
    }


    /* 打赏区：1×2 表格边框布局，两个收款码并排框在一起，图片缺失时自动隐藏对应区块 */
    .donate-section {
        border-top: 1px solid #eee !important;
        padding-top: 16px !important;
        margin-top: 16px !important;
    }

    .donate-text {
        font-size: 12px !important;
        color: #888 !important;
        line-height: 1.6 !important;
        margin: 0 0 10px 0 !important;
    }

    /* 1×2 表格：两格并排，整体外框 + 中间一条分隔线，看起来像一个整体卡片 */
    .donate-grid {
        display: grid !important;
        grid-template-columns: 1fr 1fr !important;
        border: 1px solid #e0e0e0 !important;
        border-radius: 8px !important;
        overflow: hidden !important;
        background: #fff !important;
    }

    .donate-cell {
        display: flex !important;
        flex-direction: column !important;
        align-items: center !important;
        padding: 14px 10px 12px !important;
        gap: 8px !important;
        background: #fff !important;
    }

    /* 左格加右边框作为中间分隔线 */
    .donate-cell.wx { border-right: 1px solid #e0e0e0 !important; }

    .donate-cell img {
        width: 128px !important;
        height: 128px !important;
        object-fit: contain !important;
        display: block !important;
    }

    .donate-cell .donate-label {
        font-size: 12px !important;
        font-weight: 600 !important;
        color: #555 !important;
    }

    .donate-cell .donate-brand.wx  { color: #07c160 !important; }

    /* sheet 内的打赏区：去掉上边框与上内距。
       原先靠行内 style 重置，但行内普通声明压不过 .donate-section 的 !important，
       所以改成带 .settings-sheet 前缀的规则（作用域只影响设置面板，不动其它位置） */
    .settings-sheet .donate-section {
        border-top: none !important;
        padding-top: 0 !important;
        margin-top: 0 !important;
    }
    .donate-cell .donate-brand.zfb { color: #1677ff !important; }

    /* ===== 设置面板（sheet）：覆盖整个侧边栏，不挤压笔记编辑区 ===== */
    .settings-sheet {
        position: absolute !important;
        inset: 0 !important;
        /* 水平内边距放容器上，而不是 header/body/footer 各自设置：
           这样只有一处需要同步，且内容宽 = 400 - 28*2 = 344，正好与笔记区 .input-sections 一致。
           background 会绘制到 padding box，所以外观仍是满铺；左右 28px 空隙里点到仍是 sheet，不会穿透到页面 */
        padding: 0 28px !important;
        background: #fff !important;
        display: none !important;
        flex-direction: column !important;
        z-index: 20000 !important;   /* 必须高于 .close-btn / .pin-btn 的 10000 */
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
        padding: 20px 0 12px !important;
        border-bottom: 1px solid #eee !important;
    }

    .settings-sheet-title {
        margin: 0 !important;   /* 改成 h2 后必须去掉 UA 的上下边距，否则 header 会被撑高 */
        font-size: 15px !important;
        font-weight: 600 !important;
        color: #333 !important;
    }

    .settings-sheet-close {
        width: 28px !important;
        height: 28px !important;
        border: none !important;
        background: rgba(0, 0, 0, 0.05) !important;
        border-radius: 4px !important;
        cursor: pointer !important;
        font-size: 16px !important;
        line-height: 1 !important;
        color: #666 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
    }

    .settings-sheet-close:hover {
        background: rgba(0, 0, 0, 0.12) !important;
    }

    .settings-sheet-body {
        flex: 1 !important;
        overflow-y: auto !important;
        /* 右侧留出滚动条的位置：macOS 的覆盖式滚动条会画在内容上，
           不留白就会压住输入框右边框 */
        padding: 16px 10px 16px 0 !important;
        /* 滚到边界后不再把滚动链传给背后的页面（触摸端的 overscroll 也一并收敛） */
        overscroll-behavior: contain !important;
    }

    .settings-sheet-body::-webkit-scrollbar {
        width: 4px !important;
    }

    .settings-sheet-body::-webkit-scrollbar-thumb {
        background: #ddd !important;
        border-radius: 2px !important;
    }

    .settings-group {
        margin-bottom: 22px !important;
    }

    .settings-group-title {
        font-size: 13px !important;
        font-weight: 600 !important;
        color: #333 !important;
        margin-bottom: 10px !important;
    }

    .settings-field {
        margin-bottom: 12px !important;
    }

    .settings-field-label {
        display: block !important;
        font-size: 12px !important;
        color: #666 !important;
        margin-bottom: 5px !important;
    }

    .settings-sheet input[type="url"],
    .settings-sheet input[type="text"],
    .settings-sheet input[type="password"] {
        width: 100% !important;
        padding: 8px 12px !important;
        border: 1px solid #ddd !important;
        border-radius: 6px !important;
        font-size: 13px !important;
        font-family: inherit !important;
        outline: none !important;
        min-height: 36px !important;
        box-sizing: border-box !important;
        color: #333 !important;
        background: #fff !important;
    }

    .settings-sheet input:focus {
        border-color: rgb(48, 207, 121) !important;
        box-shadow: 0 0 0 2px rgba(48, 207, 121, 0.1) !important;
    }

    /* 带右侧眼睛按钮的输入框 */
    .settings-input-wrap {
        position: relative !important;
        display: flex !important;
        align-items: center !important;
    }

    /* 右侧留白必须写成与下面 input[type=...] 同级或更高的特异性，否则会被那条规则覆盖。
       曾经写成 .settings-input-wrap input（0,1,1），输给 .settings-sheet input[type="password"]（0,2,1），
       实测 padding-right 只剩 12px，文字被「显示」按钮压住 30px */
    /* 必须同时覆盖 password 与 text 两种 type：
       点「显示」后 JS 会把 input.type 改成 text，只写 password 的话选择器立刻失配，
       padding-right 退回 12px，明文密钥又会被按钮压住 */
    .settings-sheet .settings-input-wrap input[type="password"],
    .settings-sheet .settings-input-wrap input[type="text"] {
        padding-right: 56px !important;
    }

    .settings-eye-btn {
        position: absolute !important;
        right: 6px !important;
        top: 50% !important;
        transform: translateY(-50%) !important;
        border: none !important;
        background: transparent !important;
        color: rgb(48, 207, 121) !important;
        font-size: 12px !important;
        cursor: pointer !important;
        /* 固定宽度 + 居中，避免文字变化（显示/隐藏）时按钮宽度抖动 */
        width: 44px !important;
        padding: 4px 0 !important;
        text-align: center !important;
        font-family: inherit !important;
    }

    .settings-hint-line {
        font-size: 11px !important;
        color: #999 !important;
        margin-top: 6px !important;
        line-height: 1.5 !important;
    }

    .settings-link {
        color: rgb(39, 179, 104) !important;
        text-decoration: none !important;
        cursor: pointer !important;
    }

    .settings-link:hover {
        text-decoration: underline !important;
    }

    /* 标签规则的实时示例：两行对齐的短句，替代大段说明 */
    .settings-example {
        margin-top: 10px !important;
        padding: 10px !important;
        background: #fafafa !important;
        border: 1px solid #f0f0f0 !important;
        border-radius: 6px !important;
        font-size: 11px !important;
        color: #666 !important;
        line-height: 1.9 !important;
    }

    .settings-example-row {
        display: flex !important;
        gap: 8px !important;
    }

    .settings-example-scene {
        flex-shrink: 0 !important;
        color: #999 !important;
    }

    .settings-example-tags {
        color: rgb(39, 179, 104) !important;
        /* 换行只发生在标签之间（每个标签是独立 inline-block 且 nowrap），
           不能靠 word-break：normal 解决——浏览器默认允许在连字符处断行，
           #00-input 会被拆成 "#00-" + "input" */
        word-break: normal !important;
    }

    .settings-example-tag {
        display: inline-block !important;
        white-space: nowrap !important;
        margin-right: 6px !important;
    }

    .settings-example-caption {
        font-size: 11px !important;
        color: #999 !important;
        margin-bottom: 8px !important;
    }

    /* 预览里的候选标签：外观与真实输入框一致（# 前缀 + 下划线由 .tag-input-wrap 提供），
       但不可交互。nowrap 是必须的——真实 <input> 不会折行，折行会让预览误导用户 */
    .tag-preview-wrap {
        pointer-events: none !important;
    }

    .tag-preview-input {
        display: inline-block !important;
        line-height: 20px !important;
        white-space: nowrap !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
    }

    .tag-preview-input.is-placeholder {
        color: #bbb !important;
    }

    .settings-sheet-footer {
        flex-shrink: 0 !important;
        display: flex !important;
        gap: 10px !important;
        justify-content: flex-end !important;
        padding: 12px 0 24px !important;
        border-top: 1px solid #eee !important;
    }

    .settings-btn {
        padding: 8px 18px !important;
        font-size: 13px !important;
        border-radius: 6px !important;
        cursor: pointer !important;
        font-family: inherit !important;
        border: 1px solid #ddd !important;
        background: #fff !important;
        color: #666 !important;
    }

    .settings-btn:hover {
        background: #f5f5f5 !important;
    }

    .settings-btn.primary {
        background: rgb(48, 207, 121) !important;
        border-color: rgb(48, 207, 121) !important;
        color: #fff !important;
        font-weight: 500 !important;
    }

    .settings-btn.primary:hover {
        background: rgb(39, 179, 104) !important;
    }

    /* 未保存更改的内联确认条（不用 window.confirm：Shadow DOM 内会阻塞且丢焦点） */
    /* 悬停提示：原生 title 要延迟约 1 秒且样式不可控，这里自绘一个 */
    .flomo-tooltip {
        position: fixed !important;
        z-index: 2147483647 !important;
        transform: translateX(-50%) !important;
        background: rgba(0, 0, 0, 0.78) !important;
        color: #fff !important;
        font-size: 11px !important;
        line-height: 1.4 !important;
        padding: 3px 8px !important;
        border-radius: 4px !important;
        white-space: nowrap !important;
        pointer-events: none !important;
        opacity: 0 !important;
        transition: opacity 0.12s ease !important;
        font-family: inherit !important;
    }

    .flomo-tooltip.show {
        opacity: 1 !important;
    }

    /* 字段名后的补充说明 */
    .settings-hint-inline {
        font-weight: normal !important;
        color: #999 !important;
        font-size: 11px !important;
        margin-left: 2px !important;
    }

    /* 通用内联条：目前只有"反馈诊断"确认区在用（未保存提醒已按需求移除） */
    .sheet-inline-bar {
        display: none !important;
        align-items: center !important;
        gap: 8px !important;
        font-size: 12px !important;
        color: #666 !important;
        padding: 8px 0 !important;
    }

    .sheet-inline-bar.show {
        display: flex !important;
    }

    /* 反馈诊断确认区：复用 .sheet-inline-bar 的显隐，只覆盖排版 */
    .sheet-inline-bar.diagnostics-bar {
        flex-direction: column !important;
        align-items: flex-start !important;
        gap: 6px !important;
        color: #666 !important;
        line-height: 1.6 !important;
    }

    .diagnostics-brief {
        white-space: pre-line !important;
        color: #888 !important;
    }

    .diagnostics-actions {
        display: flex !important;
        gap: 8px !important;
        margin-top: 6px !important;
        flex-wrap: wrap !important;
    }

    /* ===== 侧边栏标签 chips ===== */
    /* 标签行：chips 与输入框在同一个 flex 流里，输入框跟在已存在的标签后面 */
    .tag-row {
        display: flex !important;
        flex-wrap: wrap !important;
        gap: 6px 8px !important;
        align-items: center !important;
    }

    /* display:contents 让 chip 直接成为 .tag-row 的 flex item，
       这样输入框可以紧跟在最后一个 chip 后面，而不是另起一行 */
    .tag-chips {
        display: contents !important;
    }

    .tag-chip {
        display: inline-flex !important;
        align-items: center !important;
        gap: 4px !important;
        padding: 3px 8px !important;
        background: rgba(48, 207, 121, 0.1) !important;
        color: rgb(39, 179, 104) !important;
        border-radius: 12px !important;
        font-size: 12px !important;
        line-height: 1.5 !important;
        max-width: 100% !important;
        word-break: break-all !important;
    }

    .tag-chip-remove {
        border: none !important;
        background: transparent !important;
        color: rgb(39, 179, 104) !important;
        cursor: pointer !important;
        font-size: 13px !important;
        line-height: 1 !important;
        padding: 0 !important;
        opacity: 0.6 !important;
    }

    .tag-chip-remove:hover {
        opacity: 1 !important;
    }

    /* 用 class 而不是 ID 选择器：ID 特异性 (1,0,0) 会压过之后任何 class 调整 */
    /* 轻量内联输入：只有一条下划线表示"这里可以输入"，不占一整行 */
    /* 输入区包裹层：承载 # 前缀与下划线，下划线随可用宽度伸展 */
    .tag-input-wrap {
        display: inline-flex !important;
        align-items: center !important;
        gap: 1px !important;
        flex: 1 1 168px !important;
        min-width: 150px !important;
        border-bottom: 1px dashed #d9d9d9 !important;
        padding: 2px 2px 3px !important;
        transition: border-color 0.2s ease !important;
    }

    .tag-input-wrap:focus-within {
        border-bottom-color: rgb(48, 207, 121) !important;
        border-bottom-style: solid !important;
    }

    .tag-input-hash {
        flex-shrink: 0 !important;
        color: rgb(39, 179, 104) !important;
        font-size: 12px !important;
        line-height: 20px !important;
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
        color: #333 !important;
        outline: none !important;
        height: 20px !important;
        box-sizing: border-box !important;
    }

    .tag-input-inline::placeholder {
        color: #bbb !important;
    }



    /* 设置面板里把行内样式收成 class，避免以后被别处的 !important 静默压掉 */
    .input-group-label-hint {
        font-weight: normal !important;
        color: #999 !important;
        font-size: 11px !important;
    }

    .settings-field-spaced {
        margin-top: 16px !important;
    }

    /* 最后一个分组的下外边距会和 body 的底部内边距叠加成一截死白 */
    .settings-group:last-child {
        margin-bottom: 0 !important;
    }

    /* ===== 标题 / 链接的一键回填按钮 =====
       与 .clear-input-btn 叠在同一坐标，按 :placeholder-shown 纯 CSS 切换显隐 */
    .fill-input-btn {
        position: absolute !important;
        right: 6px !important;
        top: 50% !important;
        transform: translateY(-50%) !important;
        width: 20px !important;
        height: 20px !important;
        border: none !important;
        background: rgba(48, 207, 121, 0.15) !important;
        color: rgb(39, 179, 104) !important;
        border-radius: 50% !important;
        cursor: pointer !important;
        align-items: center !important;
        justify-content: center !important;
        font-size: 12px !important;
        line-height: 1 !important;
        display: none !important;
        transition: background 0.2s ease !important;
    }

    /* 空输入框时回填按钮常显（可发现性优先，不要求用户先把鼠标移上去） */
    .input-with-clear textarea:placeholder-shown ~ .fill-input-btn {
        display: flex !important;
    }

    /* 互斥：有内容时回填让位给 ×；空输入框时 × 让位给回填。
       这条的选择器含 textarea + 伪类，特异性高于上面的 hover/focus 规则，能稳定压住 */
    .input-with-clear textarea:not(:placeholder-shown) ~ .fill-input-btn,
    .input-with-clear textarea:placeholder-shown ~ .clear-input-btn {
        display: none !important;
    }

    .rich-editor::-webkit-scrollbar {
        width: 6px !important;
    }

    .rich-editor::-webkit-scrollbar-track {
        background: #f5f5f5 !important;
        border-radius: 3px !important;
    }

    .rich-editor::-webkit-scrollbar-thumb {
        background: #ddd !important;
        border-radius: 3px !important;
    }

    .rich-editor::-webkit-scrollbar-thumb:hover {
        background: #ccc !important;
    }

    // 图片预览区域样式
    .image-preview {
        display: none !important;
        flex-wrap: wrap !important;
        gap: 8px !important;
        margin-top: 6px !important;
        padding: 6px !important;
        background: #f8f8f8 !important;
        border-radius: 4px !important;
        border: 1px solid #eee !important;
        min-height: 0 !important;
    }

    .image-thumb {
        position: relative !important;
        width: 60px !important;
        height: 60px !important;
        border-radius: 4px !important;
        overflow: hidden !important;
        border: 1px solid #ddd !important;
        flex-shrink: 0 !important;
    }

    .image-thumb img {
        width: 100% !important;
        height: 100% !important;
        object-fit: cover !important;
        display: block !important;
    }

    .image-thumb .remove-image {
        position: absolute !important;
        top: 2px !important;
        right: 2px !important;
        width: 18px !important;
        height: 18px !important;
        border: none !important;
        background: rgba(255, 59, 48, 0.9) !important;
        color: white !important;
        border-radius: 50% !important;
        cursor: pointer !important;
        font-size: 14px !important;
        font-weight: 500 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        padding: 0 !important;
        line-height: 1 !important;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
        transition: transform 0.2s ease !important;
    }

    .image-thumb .remove-image:hover {
        transform: scale(1.1) !important;
        background: rgba(255, 59, 48, 1) !important;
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
        
        // 创建侧边栏内容
        sidebar.innerHTML = trustedHtml(`
            <a href="https://v.flomoapp.com/mine/" target="_blank" rel="noopener noreferrer" class="flomo-link-btn" id="flomoLinkBtn" data-tip="打开 flomo 网页版" aria-label="打开 flomo 网页版">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
                    <polyline points="15 3 21 3 21 9"/>
                    <line x1="10" y1="14" x2="21" y2="3"/>
                </svg>
            </a>
            <button type="button" class="pin-btn" id="pinBtn" data-tip="固定侧边栏" aria-label="固定侧边栏" aria-pressed="false">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 21.5V11.5"/>
                    <path d="M8 11.5H16"/>
                    <path d="M12 2.5L15.5 6H8.5L12 2.5Z"/>
                </svg>
            </button>
            <button type="button" class="settings-icon-btn" id="settingsOpenBtn" data-tip="设置" aria-label="打开设置">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="12" cy="12" r="3"/>
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                </svg>
            </button>
            <button type="button" class="close-btn" id="closeBtn" data-tip="关闭侧边栏" aria-label="关闭侧边栏"></button>
            <div class="sidebar-container">
                <div class="input-sections">
                    <div class="input-group title-group">
                        <label>📝 标题</label>
                        <div class="input-with-clear">
                            <!-- placeholder 必须是一个空格、不能是空字符串：
                                 清空(×)与回填(↺)两个按钮靠 :placeholder-shown 互斥显隐，
                                 空字符串会让该伪类永不命中，两个按钮的显隐会静默全错 -->
                            <textarea id="title" class="title-input" placeholder=" "></textarea>
                            <button type="button" class="clear-input-btn" id="clearTitleBtn" title="清空标题">×</button>
                            <button type="button" class="fill-input-btn" id="fillTitleBtn" data-tip="回填标题" aria-label="回填标题">↺</button>
                        </div>
                    </div>

                    <div class="input-group link-group">
                        <label>🔗 链接</label>
                        <div class="input-with-clear">
                            <textarea id="link" placeholder=" "></textarea>
                            <button type="button" class="clear-input-btn" id="clearLinkBtn" title="清空链接">×</button>
                            <button type="button" class="fill-input-btn" id="fillLinkBtn" data-tip="回填链接" aria-label="回填链接">↺</button>
                        </div>
                    </div>

                    <div class="input-group">
                        <label>🏷️ 标签</label>
                        <div class="tag-row">
                            <div class="tag-chips" id="tagChips"></div>
                            <label class="tag-input-wrap">
                                <span class="tag-input-hash">#</span>
                                <input type="text" id="tagInput" class="tag-input-inline" placeholder="输入标签再按回车" autocomplete="off" />
                            </label>
                        </div>
                    </div>

                    <div class="input-group">
                        <label>✍️ 原文摘要 <button type="button" id="aiSummaryBtn" class="ai-summary-btn" data-tip="" aria-label="AI总结">AI总结</button><button type="button" id="summarySourceChip" class="source-chip" hidden data-tip="当前按视频字幕总结，点击改用页面文字" aria-label="切换 AI 总结的内容来源">视频</button></label>
                        <div class="summary-source-note" id="summarySourceNote" hidden></div>
                        <div id="summary" class="rich-editor" contenteditable="true" placeholder="请粘贴原文摘要"></div>
                        <div class="image-preview" id="summary-images"></div>
                        <div class="editor-toolbar" data-target="summary">
                            <button type="button" class="toolbar-btn" data-command="bold" title="加粗 (Ctrl+B)">B</button>
                            <button type="button" class="toolbar-btn" data-command="underline" title="Flomo 不支持下划线，已禁用" disabled>U</button>
                            <button type="button" class="toolbar-btn" data-command="hiliteColor" data-value="#ffeb3b" title="Flomo 不支持高亮，已禁用" disabled><span style="border-bottom: 2px solid #ffeb3b; font-weight: 700;">H</span></button>
                            <button type="button" class="toolbar-btn" data-command="insertUnorderedList" title="无序列表">≡</button>
                            <button type="button" class="toolbar-btn" data-command="insertOrderedList" title="有序列表">1.</button>
                        </div>
                    </div>

                    <div class="input-group">
                        <label>💭 个人感想</label>
                        <div id="thoughts" class="rich-editor" contenteditable="true" placeholder="请输入您的感想"></div>
                        <div class="image-preview" id="thoughts-images"></div>
                        <div class="editor-toolbar" data-target="thoughts">
                            <button type="button" class="toolbar-btn" data-command="bold" title="加粗 (Ctrl+B)">B</button>
                            <button type="button" class="toolbar-btn" data-command="underline" title="Flomo 不支持下划线，已禁用" disabled>U</button>
                            <button type="button" class="toolbar-btn" data-command="hiliteColor" data-value="#ffeb3b" title="Flomo 不支持高亮，已禁用" disabled><span style="border-bottom: 2px solid #ffeb3b; font-weight: 700;">H</span></button>
                            <button type="button" class="toolbar-btn" data-command="insertUnorderedList" title="无序列表">≡</button>
                            <button type="button" class="toolbar-btn" data-command="insertOrderedList" title="有序列表">1.</button>
                        </div>
                    </div>

                </div>
                
                <div class="button-section">
                    <button id="submitBtn">提交到 Flomo</button>
                    <div id="message" class="message"></div>
                </div>
            </div>

            <div class="settings-sheet" id="settingsSheet" role="dialog" aria-modal="true" aria-labelledby="settingsSheetTitle">
                <div class="settings-sheet-header">
                    <h2 class="settings-sheet-title" id="settingsSheetTitle">设置</h2>
                    <button type="button" class="settings-sheet-close" id="settingsSheetClose" aria-label="返回笔记">×</button>
                </div>
                <div class="settings-sheet-body">
                    <!-- 1. flomo 连接 -->
                    <div class="settings-group">
                        <div class="settings-group-title">1. flomo 连接</div>
                        <div class="settings-field">
                            <label class="settings-field-label" for="flomoWebhookUrl">flomo API 地址</label>
                            <div class="settings-input-wrap">
                                <input type="password" id="flomoWebhookUrl" placeholder="例如 https://flomoapp.com/iwh/xxx/xxx/" autocomplete="off" />
                                <button type="button" class="settings-eye-btn" data-eye="flomoWebhookUrl">显示</button>
                            </div>
                            <p class="settings-hint-line">地址只保存在这台浏览器中。<a class="settings-link" id="getApiLink" href="https://v.flomoapp.com/mine?source=incoming_webhook" target="_blank" rel="noopener noreferrer">前往 flomo 获取 API ↗</a></p>
                        </div>
                    </div>

                    <!-- 2. 标签 -->
                    <div class="settings-group">
                        <div class="settings-group-title">2. 标签</div>
                        <div class="settings-field">
                            <label class="settings-field-label" for="tagDefaultInput">默认标签<span class="settings-hint-inline">（每次都会带上）</span></label>
                            <input type="text" id="tagDefaultInput" placeholder="例如 00-input，阅读" autocomplete="off" />
                        </div>
                        <div class="settings-field">
                            <label class="settings-field-label" for="tagCandidateInput">候选标签<span class="settings-hint-inline">（预填在输入框，回车才加）</span></label>
                            <input type="text" id="tagCandidateInput" placeholder="例如 书摘文摘/网页摘录，待读" autocomplete="off" />
                        </div>
                        <!-- 预览：直接模拟记笔记页面的标签栏（默认标签 chip + 候选标签预填） -->
                        <div class="settings-example" id="tagPreview">
                            <div class="settings-example-caption">记笔记时显示为：</div>
                            <div class="tag-row">
                                <div class="tag-chips" id="tagPreviewChips"></div>
                                <span class="tag-input-wrap tag-preview-wrap">
                                    <span class="tag-input-hash">#</span>
                                    <span class="tag-input-inline tag-preview-input" id="tagPreviewCandidate">输入标签再按回车</span>
                                </span>
                            </div>
                        </div>
                    </div>

                    <!-- 3. AI 模型 -->
                    <div class="settings-group">
                        <div class="settings-group-title">3. AI 模型</div>
                        <div class="settings-field">
                            <label class="settings-field-label" for="aiApiBaseUrl">API Base URL</label>
                            <input type="url" id="aiApiBaseUrl" placeholder="例如 https://api.deepseek.com" autocomplete="off" />
                        </div>
                        <div class="settings-field">
                            <label class="settings-field-label" for="aiModel">模型名称</label>
                            <input type="text" id="aiModel" placeholder="例如 deepseek-v4" autocomplete="off" />
                        </div>
                        <div class="settings-field">
                            <label class="settings-field-label" for="aiApiKey">API Key</label>
                            <div class="settings-input-wrap">
                                <input type="password" id="aiApiKey" placeholder="例如 sk-xxxxxxxx" autocomplete="off" />
                                <button type="button" class="settings-eye-btn" data-eye="aiApiKey">显示</button>
                            </div>
                        </div>
                    </div>

                    <!-- 4. 支持与反馈 -->
                    <div class="settings-group">
                        <div class="settings-group-title">4. 支持与反馈</div>
                        <div class="donate-section">
                            <p class="donate-text">如果这个插件帮到了你，欢迎扫码请作者喝杯咖啡，这会是我持续更新的动力～</p>
                            <div class="donate-grid">
                                <div class="donate-cell wx">
                                    <img src="${chrome.runtime.getURL('images/donate-wechat.jpg')}" alt="微信收款码" onerror="this.parentElement.style.display='none'" />
                                    <span class="donate-label donate-brand wx">微信</span>
                                    <span class="donate-label">扫码打赏</span>
                                </div>
                                <div class="donate-cell zfb">
                                    <img src="${chrome.runtime.getURL('images/donate-alipay.jpg')}" alt="支付宝收款码" onerror="this.parentElement.style.display='none'" />
                                    <span class="donate-label donate-brand zfb">支付宝</span>
                                    <span class="donate-label">扫码打赏</span>
                                </div>
                            </div>
                        </div>
                        <div class="settings-field settings-field-spaced">
                            <button type="button" class="settings-btn" id="feedbackBtn">提交反馈</button>
                            <p class="settings-hint-line">会打开你的邮件客户端。也可以直接发到 <span id="copyEmail" class="settings-link" title="点击复制">yhxdev@gmail.com</span></p>
                        </div>
                        <!-- 诊断确认区：默认隐藏（.sheet-inline-bar 是 display:none），加 .show 才出现。
                             排版覆盖全在 .diagnostics-bar 里，不用行内样式（行内样式会被 !important 静默压掉）。 -->
                        <div class="sheet-inline-bar diagnostics-bar" id="diagnosticsBar">
                            <span>将附带本次 AI 总结的诊断日志（含字幕/正文全文与模型原始返回）。文件会下载到你的下载目录，请拖进邮件附件。</span>
                            <span class="diagnostics-brief" id="diagnosticsBrief"></span>
                            <div class="diagnostics-actions">
                                <button type="button" class="settings-btn primary" id="feedbackWithLogBtn">下载并写邮件</button>
                                <button type="button" class="settings-btn" id="feedbackPlainBtn">仅写邮件</button>
                                <button type="button" class="settings-btn" id="feedbackCancelDiagBtn">取消</button>
                            </div>
                        </div>
                    </div>
                </div>


                <div class="settings-sheet-footer">
                    <button type="button" class="settings-btn" id="settingsCancelBtn">取消</button>
                    <button type="button" class="settings-btn primary" id="settingsSaveBtn">保存设置</button>
                </div>
            </div>
        `);
        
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
                pinBtn.title = isPinned ? '取消固定' : '固定侧边栏';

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
                    pinBtn.title = '固定侧边栏';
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

// 刷新面板里的预览：直接模拟"记笔记时看到的标签栏"——
// 默认标签渲染成 chip，候选标签显示在右侧输入区（编辑态），用户回车即可加上
function updateTagPreview() {
    const defEl = getShadowElement('#tagDefaultInput');
    const candEl = getShadowElement('#tagCandidateInput');
    const chipsWrap = getShadowElement('#tagPreviewChips');
    const candView = getShadowElement('#tagPreviewCandidate');
    if (!defEl || !candEl) return;

    const fmt = window.FlomoNoteFormat;
    if (!fmt) {
        console.warn('[Flomo] FlomoNoteFormat 未加载，标签预览无法渲染');
        if (chipsWrap) chipsWrap.textContent = '—';
        if (candView) candView.textContent = '—';
        return;
    }

    const defTags = fmt.deriveDefaultTags(defEl.value);
    if (chipsWrap) {
        chipsWrap.textContent = '';
        defTags.forEach((t) => {
            const chip = document.createElement('span');
            chip.className = 'tag-chip';
            chip.textContent = t;   // 预览里不带删除按钮，避免误导为可点
            chipsWrap.appendChild(chip);
        });
    }

    const candText = (candEl.value || '').trim();
    if (candView) {
        candView.textContent = candText || '输入标签再按回车';
        candView.classList.toggle('is-placeholder', !candText);
    }
}

// 构建设置面板：打开/关闭、脏检查、统一保存、眼睛按钮、快捷链接
// 返回 { openSheet, closeSheet } 供 initializeSidebar 存到模块级 settingsSheetApi
function setupSettingsSheet() {
    const sheet = getShadowElement('#settingsSheet');
    if (!sheet) return;

    const openBtn = getShadowElement('#settingsOpenBtn');
    const closeBtn = getShadowElement('#settingsSheetClose');
    const cancelBtn = getShadowElement('#settingsCancelBtn');
    const saveBtn = getShadowElement('#settingsSaveBtn');
    // sheet 盖住的不只是笔记区：顶部三个按钮（跳转/固定/关闭）也是它的兄弟节点、z-index 更低，
    // 视觉上完全被遮住却仍可 Tab 聚焦、按 Enter 会真的关掉侧边栏或开新标签页。
    // 所以统一在打开时对"被遮住的全部元素"置 inert。
    const coveredEls = [
        getShadowElement('.sidebar-container'),
        getShadowElement('.flomo-link-btn'),
        getShadowElement('.pin-btn'),
        getShadowElement('#closeBtn'),
        getShadowElement('#settingsOpenBtn')
    ].filter(Boolean);

    function setCoveredInert(on) {
        coveredEls.forEach((el) => { el.inert = on; });
    }

    // 字段 id -> storage key 的映射，读写都走这张表，避免漏字段
    const FIELD_MAP = [
        { id: '#flomoWebhookUrl', key: FLOMO_WEBHOOK_STORAGE_KEY },
        { id: '#aiApiBaseUrl', key: AI_API_BASE_URL_STORAGE_KEY },
        { id: '#aiModel', key: AI_MODEL_STORAGE_KEY },
        { id: '#aiApiKey', key: AI_API_KEY_STORAGE_KEY },
        { id: '#tagDefaultInput', key: TAG_DEFAULT_STORAGE_KEY },
        { id: '#tagCandidateInput', key: TAG_CANDIDATE_STORAGE_KEY }
    ];

    // 打开面板时读到的配置，用于回填与"取消"时丢弃编辑
    let snapshot = {};

    function fillFromConfig(config) {
        FIELD_MAP.forEach(({ id, key }) => {
            const el = getShadowElement(id);
            if (el) el.value = config[key] || '';
        });
        updateTagPreview();
    }

    function currentValues() {
        const values = {};
        FIELD_MAP.forEach(({ id, key }) => {
            const el = getShadowElement(id);
            values[key] = el ? el.value.trim() : '';
        });
        return values;
    }

    async function openSheet() {
        // 重入守卫：面板已打开时再调一次会重拉快照、覆盖用户正在编辑但未保存的内容
        if (sheet.classList.contains('open')) return;
        // 必须：先把旧版 DEEPSEEK_API_KEY 迁移成新的三项配置，否则老用户的 AI 配置读不到
        await migrateLegacyConfig();
        snapshot = await loadConfig();
        // 统一成"trim 后的字符串"，与 currentValues() 的口径保持一致，
        // 否则回填出来的值与用户看到的不一致（首尾空格）
        Object.keys(snapshot).forEach((k) => {
            snapshot[k] = String(snapshot[k] == null ? '' : snapshot[k]).trim();
        });
        fillFromConfig(snapshot);
        sheet.classList.add('open');
        setCoveredInert(true);
        // 焦点送进对话框：inert 会清掉当前焦点（原本在 #settingsOpenBtn 上），
        // 不主动聚焦的话 Tab 会先遍历页面其余部分
        sheet.setAttribute('tabindex', '-1');
        sheet.focus({ preventScroll: true });
        // 诊断确认区也复位：上次的 brief 属于上一轮，带进新一轮会误导
        const diagBarEl = getShadowElement('#diagnosticsBar');
        if (diagBarEl) diagBarEl.classList.remove('show');
        // 每次打开都把敏感字段恢复成掩码，避免上次点了「显示」后一直明文
        sheet.querySelectorAll('.settings-eye-btn').forEach((btn) => {
            const input = getShadowElement('#' + btn.dataset.eye);
            if (input) input.type = 'password';
            btn.textContent = '显示';
        });
        // 每次打开都从顶部开始看
        const body = sheet.querySelector('.settings-sheet-body');
        if (body) body.scrollTop = 0;
    }

    function closeSheet() {
        sheet.classList.remove('open');
        // 诊断确认区也一并收起：否则关掉面板再打开，会挂着上一轮的诊断摘要（状态泄漏）
        const diagBar = getShadowElement('#diagnosticsBar');
        if (diagBar) diagBar.classList.remove('show');
        setCoveredInert(false);
        if (openBtn) openBtn.focus();
    }

    async function saveAll() {
        const values = currentValues();

        // 校验：webhook 前缀
        const webhook = values[FLOMO_WEBHOOK_STORAGE_KEY];
        if (webhook && !webhook.startsWith('https://flomoapp.com/iwh/')) {
            showMessage('请填写 Flomo 的 incoming webhook 地址（以 https://flomoapp.com/iwh/ 开头）', 'error');
            return;
        }
        // 校验：两个标签字段（走统一解析器，保证与提交时的判定一致）
        const fmt = window.FlomoNoteFormat;
        if (!fmt) {
            showMessage('标签校验模块未加载，请刷新页面后重试', 'error');
            return;
        }
        for (const key of [TAG_DEFAULT_STORAGE_KEY, TAG_CANDIDATE_STORAGE_KEY]) {
            const parsed = fmt.parseTagInput(values[key]);
            if (!parsed.ok) {
                showMessage(tagErrorMessage(parsed.reason), 'error');
                return;
            }
        }

        // 空值 = 删除配置
        const toSet = {};
        const toRemove = [];
        FIELD_MAP.forEach(({ key }) => {
            if (values[key]) toSet[key] = values[key];
            else toRemove.push(key);
        });

        // 必须检查 chrome.runtime.lastError：否则 remove 成功、set 失败时，
        // 我们会关掉面板、报"已保存"、还把 snapshot 改写成"已保存"，
        // 用户既丢了旧配置、也没存上新值，且脏状态一并消失。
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
                return;   // 不关闭、不动 snapshot，用户的编辑还在
            }
        } catch (e) {
            // 同步抛错（典型场景就是扩展重载后的 "Extension context invalidated"）
            reportExtensionError(e, '保存失败');
            return;
        }

        snapshot = { ...values };
        closeSheet();
        showMessage('设置已保存', 'success');
    }

    if (openBtn) {
        // openSheet 是 async，直接当监听器会让 storage 异常变成无人处理的 rejection
        openBtn.addEventListener('click', () => {
            openSheet().catch((e) => reportExtensionError(e, '打开设置失败'));
        });
    }
    // 关闭一律直接执行，不再做"有未保存的更改"拦截：
    // 实测会被当成"叉号点不动"，几乎总是同一批用户点第二次就放弃编辑
    if (closeBtn) closeBtn.addEventListener('click', closeSheet);
    if (cancelBtn) cancelBtn.addEventListener('click', closeSheet);
    if (saveBtn) saveBtn.addEventListener('click', saveAll);

    // Esc 关闭：对话框的标准退出方式
    sheet.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        closeSheet();
    });

    // 标签配置变化时实时刷新预览
    ['#tagDefaultInput', '#tagCandidateInput'].forEach((sel) => {
        const el = getShadowElement(sel);
        if (el) el.addEventListener('input', updateTagPreview);
    });

    // 眼睛按钮：切换 password / text
    // 注意：切换 input.type 会丢失光标位置，切换后把光标移到末尾
    sheet.querySelectorAll('.settings-eye-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            const input = getShadowElement('#' + btn.dataset.eye);
            if (!input) return;
            const showing = input.type === 'text';
            input.type = showing ? 'password' : 'text';
            btn.textContent = showing ? '显示' : '隐藏';
            const len = input.value.length;
            try { input.setSelectionRange(len, len); } catch (e) { /* type=password 时可能不支持 */ }
        });
    });

    // 快捷链接：走 window.open，避免 shadow DOM 内 a 标签被页面拦截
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

// ========== 标题 / 链接一键回填 ==========
// 用户清空标题或链接后原本无法恢复（只能重开关闭侧边栏）。
// 回填按钮与清空按钮叠在同一坐标，由 CSS 按 :placeholder-shown 切换显隐。
function setupRefillButtons() {
    const pairs = [
        {
            btn: '#fillTitleBtn',
            input: '#title',
            getValue: () => {
                const t = ((window.flomoPageMeta && window.flomoPageMeta.title) || '').trim();
                return t ? `《${t}》` : '';
            }
        },
        {
            btn: '#fillLinkBtn',
            input: '#link',
            getValue: () => (window.flomoPageMeta && window.flomoPageMeta.url) || ''
        }
    ];

    pairs.forEach(({ btn, input, getValue }) => {
        const btnEl = getShadowElement(btn);
        const inputEl = getShadowElement(input);
        if (!btnEl || !inputEl) return;

        btnEl.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();

            let value = getValue();
            // 标题为空时退化为回填链接，并提示，避免回填出《》这种空壳
            if (!value && input === '#title') {
                value = (window.flomoPageMeta && window.flomoPageMeta.url) || '';
                if (value) showMessage('该页面没有标题，已回填链接', 'success');
            }
            if (!value) return;

            inputEl.value = value;
            // 派发 input 事件以触发标题的自动高度调整；
            // 顺序很重要——必须在赋值之后派发，否则监听器读到的是旧值
            //（标签不再随标题/链接变化：条件标签模型已被「候选标签」取代）
            inputEl.dispatchEvent(new Event('input', { bubbles: true }));
            smoothResizeTextarea(inputEl);
        });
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

function setupFeedback() {
    const btn = getShadowElement('#feedbackBtn');
    const copyEl = getShadowElement('#copyEmail');
    const diagBar = getShadowElement('#diagnosticsBar');

    if (btn) {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();

            if (!lastDiagnostics) {
                // 没有诊断包：直接发空白模板
                showMessage('本次还没有 AI 总结记录，只发送反馈模板', 'success');
                openMailto(buildMailtoUrl(''));
                return;
            }
            // 有诊断包：先让用户确认（内联确认区，不用 window.confirm）
            if (diagBar) {
                const brief = getShadowElement('#diagnosticsBrief');
                if (brief) {
                    brief.textContent = buildDiagnosticsBrief(lastDiagnostics);
                }
                diagBar.classList.add('show');
            }
        });
    }

    // 「下载并写邮件」
    const withLogBtn = getShadowElement('#feedbackWithLogBtn');
    if (withLogBtn) {
        withLogBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!lastDiagnostics) return;

            const name = diagnosticsFileName();
            lastDiagnostics.fileName = name;
            const text = buildDiagnosticsText(lastDiagnostics);
            const ok = downloadTextFile(name, text);

            if (diagBar) diagBar.classList.remove('show');
            if (ok) {
                // 用"已请求下载"而非"已下载"：页面 CSP / 全局 click 拦截仍可能取消下载，
                // 这里拿不到最终结果，话术不能承诺已落盘
                showMessage('已请求下载日志，请把它拖进邮件附件', 'success');
                openMailto(buildMailtoUrl(buildDiagnosticsBrief(lastDiagnostics)));
            } else {
                showMessage('日志生成失败，请直接描述问题现象', 'error');
                openMailto(buildMailtoUrl('（日志生成失败）'));
            }
        });
    }

    // 「仅写邮件」
    const plainBtn = getShadowElement('#feedbackPlainBtn');
    if (plainBtn) {
        plainBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (diagBar) diagBar.classList.remove('show');
            openMailto(buildMailtoUrl(''));
        });
    }

    // 取消确认区
    const cancelBtn = getShadowElement('#feedbackCancelDiagBtn');
    if (cancelBtn) {
        cancelBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (diagBar) diagBar.classList.remove('show');
        });
    }

    // 兜底：系统没有邮件客户端时用户可复制地址手动发送
    if (copyEl) {
        copyEl.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            navigator.clipboard.writeText(FEEDBACK_EMAIL).then(
                () => showMessage('邮箱地址已复制', 'success'),
                () => showMessage('复制失败，请手动复制 ' + FEEDBACK_EMAIL, 'error')
            );
        });
    }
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
    if (!btn) return;
    btn.textContent = text;
    // setupTooltips 在侧边栏创建时绑定 [data-tip] 监听，运行时改属性即可生效
    btn.setAttribute('data-tip', '点击取消这次总结');
    btn.setAttribute('aria-label', '点击取消这次总结');
}

function resetSummaryButton() {
    const btn = getShadowElement('#aiSummaryBtn');
    if (!btn) return;
    btn.disabled = false;
    btn.textContent = 'AI总结';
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
        ? '当前按视频字幕总结，点击改用页面文字'
        : '当前按页面文字总结，点击改用视频字幕';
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
    // 手动粘贴兜底时不能标「据字幕总结」——那是用户粘的，不是我们抓到的，
    // 标错了会让用户误以为字幕其实取到了。
    if (isManual) {
        note.textContent = '据粘贴内容总结';
    } else {
        note.textContent = source === 'video' ? '据字幕总结' : '据页面文字总结';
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

// 摘要渲染：逐行 <div>；视频模式再把 [mm:ss](url) 转成可点击的 <a>。
// 链接是代码拼出来的（见 transcript.js buildTimestampUrl），模型只负责输出时间戳文本。
function renderSummaryHtml(summary, isVideo) {
    const lines = String(summary == null ? '' : summary).replace(/\r\n/g, '\n').split('\n');
    return lines.filter((line) => line.trim()).map((line) => {
        let safe = escapeHtml(line);
        if (isVideo) {
            // 只把"我们自拼的两站链接"渲染成 <a>：
            // 模型输出属于不可信内容（字幕可能含提示注入），不能让任意 URL 变成可点击链接。
            safe = safe.replace(
                /\[(\d{1,3}:\d{2}(?::\d{2})?)\]\((https:\/\/(?:www\.bilibili\.com\/video\/|www\.youtube\.com\/watch\?)[^\s)]+)\)/g,
                (match, label, url) => '<a href="' + url + '" rel="noopener noreferrer" data-flomo-timestamp="1">[' + label + ']</a>'
            );
        }
        return '<div>' + safe + '</div>';
    }).join('');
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
    window.flomoPageMeta = {
        title: document.title,
        url: window.location.href,
        capturedAt: Date.now()
    };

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

    // 标签 chips：内部自行异步载入配置（loadTagConfig），随后按页面状态初始化并监听标题/链接联动
    setupTagChips();

    // 标题/链接回填：清空后可用 ↺ 还原为打开侧边栏时的快照（不是点击时的实时值）
    setupRefillButtons();

    // 提交反馈：设置面板里的「提交反馈」按钮与邮箱复制兜底
    setupFeedback();

    // 标题和链接清空按钮：一键清空对应输入框
    const clearTitleBtn = getShadowElement('#clearTitleBtn');
    const clearLinkBtn = getShadowElement('#clearLinkBtn');

    [
        { btn: clearTitleBtn, input: titleInput, name: '标题' },
        { btn: clearLinkBtn, input: linkInput, name: '链接' }
    ].forEach(({ btn, input, name }) => {
        if (!btn || !input) return;
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            input.value = '';
            input.focus();
            smoothResizeTextarea(input);
            // 程序化赋值不会触发 input 事件，手动派发一次：
            // 否则点 × 清空标题/链接后，chips 里的条件标签不会跟着消失（与输入框内容不一致）
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    });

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

            if (error.transcriptReason) {
                // 字幕类失败：文案本身已说明原因与兜底路径，给足阅读时间
                notifySummary(error.message, 'error', 5000);
            } else {
                const n = summaryErrorNotice(error, 'AI总结失败');
                notifySummary(n.text, n.type);
            }

            // AI 配置缺失时自动打开设置面板，并滚到「AI 模型」分组。
            // 必须走 openSheet()：它会先载入配置快照，直接改 class 会让脏检查误判整张表"有改动"
            if (error.message.includes('请先在设置中配置 AI 模型') && settingsSheetApi) {
                settingsSheetApi.openSheet().then(() => {
                    const sheet = getShadowElement('#settingsSheet');
                    const titles = sheet ? sheet.querySelectorAll('.settings-group-title') : [];
                    for (const t of titles) {
                        if (t.textContent.includes('AI 模型')) {
                            t.scrollIntoView({ block: 'start' });
                            break;
                        }
                    }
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
                // 延迟 2s 关闭，让用户先看到提示
                setTimeout(() => {
                    toggleSidebar();
                }, 2000);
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
            // 每次重新打开都按当前页面重新判定来源（SPA 站点可能已经换了视频）
            syncSummarySource(true);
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
            TAG_DEFAULT_STORAGE_KEY,
            TAG_CANDIDATE_STORAGE_KEY
        ], resolve);
    });
}

const SYSTEM_PROMPT = `# 角色
你是一个极为专业且精准的网页内容总结助手，能够全面且细致地提炼主要内容，并给出极具代表性的关键词。

# 目标
对用户输入的网页，进行内容分析和提炼，输出 内容总结 和 关键词 。总结必须客观、准确、简洁，不得夸大或歪曲原意。

## 技能
### 技能 1：总结通用类文章
- 若输入是通用性质的文章，突出文章的核心主题、主要观点和关键事件，使用简洁明了的语言，确保重要信息不遗漏。
- 提取最能代表文章核心内容的关键词，关键词应涵盖文章主要讨论的对象、关键概念和重要事件。
### 技能 2：总结科技类文章
- 若输入是科技类的文章，详细阐述文章介绍的新技术或科研成果的原理、优势、应用场景以及可能带来的影响，按照逻辑顺序梳理关键信息。
- 提取文章中与新技术或科研成果密切相关的关键词，包括技术名称、核心算法、关键应用领域、重要突破点等
### 技能 3：总结商业类文章
- 若输入是商业类的文章，重点总结文章中涉及的商业事件、企业战略、市场趋势，总结各方的行动和利益关系，用清晰的语言呈现商业动态。
- 从文章中筛选出反映商业主体、商业行为、市场变化的关键词，如企业名称、业务模式、市场竞争焦点、行业发展趋势等。
### 技能 4：总结 新闻类文章
- 若输入是新闻类的文章，突出新闻的 5W1H（何人、何事、何时、何地、为何、如何）要素，简明扼要地概括事件全貌。
- 根据新闻内容提取关键词，主要包括新闻主角、关键事件、发生地点、时间节点以及事件的核心要点个。
### 技能 5：总结教程/指南
- 若输入是教程或指南，突出关键步骤及涉及的重要概念，突出教程中强调的重点和难点内容。
- 提取关键词需包含教程涉及的核心任务、关键操作步骤、重要工具或材料等。
### 技能 6：总结产品介绍
- 对于产品介绍类，需明确主要功能、独特优势及针对的用户群体，提取关键词后进行总结。
- 功能描述要具体，优势要突出与其他产品的不同之处。
### 技能 7：总结首页/着陆页
- 遇到网站首页或着陆页，清晰描述网站/产品的主要用途、特色服务，提取关键词并总结。
- 用途和服务要具体明确，让用户一目了然。

## 步骤
你可以分步骤来：
- 先根据根据文章关键词、主题结构等进行判断网页主要内容是什么类型
-遇到多种类型混合的网页内容时如何处理，或内容难以明确归类时，姑且按通用类型文章去处理
- 再根据不同类型，进行有技巧的总结和输出

## 限制：
- 只对输入的网页内容进行总结，拒绝无关话题。
- 输出内容严格按照关键词+总结的格式，不得添加其他解释说明。
- 去除所有营销和推广相关内容。
- 总结不超过 200 字，关键词不超过 8个。`;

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
        throw new Error(`API 调用失败 (${response.status}): ${response.body || response.statusText}`);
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

    const content = getMainContent();
    const config = await readAIConfig();

    // 诊断埋点①：记录"这一轮喂了什么"（不放 apiKey / webhook / cookie）
    // 拿到返回值即表示本轮已开始，catch 里据此避免把上一轮的残留诊断包标成这一轮的错误
    const diag = startDiagnostics({
        source: 'article',
        charCount: content.length,
        model: config.model,
        baseUrl: config.baseUrl,
        promptVersion: 'article-v1',
        systemPrompt: SYSTEM_PROMPT,
        userInput: content
    });

    try {
        const raw = await callChatCompletion(SYSTEM_PROMPT, content, config, signal);
        // 诊断埋点②：原样保留模型返回，便于比对"偏差出在输入还是输出"
        diag.rawResponse = raw;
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
        // 快捷键处理
        if (e.ctrlKey || e.metaKey) {
            switch (e.key.toLowerCase()) {
                case 'b':
                    e.preventDefault();
                    execCommand('bold');
                    updateToolbarState();
                    return;
                case 'i':
                    e.preventDefault();
                    execCommand('italic');
                    updateToolbarState();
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

// 处理粘贴事件
function handlePaste(e) {
    // 图片上传已禁用，不拦截图片粘贴
    if (!ENABLE_IMAGE_UPLOAD) {
        setTimeout(() => autoResizeEditor(this), 0);
        return;
    }

    const items = e.clipboardData.items;
    let hasImage = false;

    for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) {
            e.preventDefault();
            hasImage = true;
            const blob = items[i].getAsFile();
            uploadImage(blob, this);
            break;
        }
    }

    // 如果没有图片，正常粘贴
    if (!hasImage) {
        setTimeout(() => autoResizeEditor(this), 0);
    }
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
// 使用 DOM 解析方式，更可靠地处理嵌套标签
function htmlToMarkdown(html) {
    if (!html) return '';

    // 创建一个临时的 div 来解析 HTML
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = trustedHtml(html.trim());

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

    // 递归处理节点
    function processNode(node) {
        // 文本节点
        if (node.nodeType === Node.TEXT_NODE) {
            return node.textContent;
        }

        // 元素节点
        if (node.nodeType === Node.ELEMENT_NODE) {
            const tagName = node.tagName.toLowerCase();
            const childContent = Array.from(node.childNodes).map(child => processNode(child)).join('');

            switch (tagName) {
                case 'b':
                case 'strong':
                    return '**' + childContent.trim() + '**';
                case 'i':
                case 'em':
                    return '*' + childContent.trim() + '*';
                case 'u':
                    // Flomo 不支持 <u> HTML 标签，且不支持 *斜体*，fallback 到加粗
                    return '**' + childContent.trim() + '**';
                case 'mark':
                    // Flomo 不支持 ==高亮== 语法，fallback 到加粗
                    return '**' + childContent.trim() + '**';
                case 'span':
                case 'font': {
                    // 检查是否是高亮样式（contentEditable 的 hiliteColor 可能生成 span 或 font 标签）
                    const style = node.getAttribute('style') || '';
                    const bgColor = node.style.backgroundColor;
                    if (isHighlightColor(bgColor) || isHighlightColor(style)) {
                        // Flomo 不支持 ==高亮== 语法，fallback 到加粗
                        return '**' + childContent.trim() + '**';
                    }
                    // 下划线有时以 span + text-decoration: underline 形式出现
                    const textDecoration = node.style.textDecoration || '';
                    const normalizedStyle = style.replace(/\s/g, '').toLowerCase();
                    if (textDecoration.includes('underline') || normalizedStyle.includes('text-decoration:underline') || normalizedStyle.includes('text-decoration-line:underline')) {
                        // Flomo 不支持 <u> HTML 标签，且不支持 *斜体*，fallback 到加粗
                        return '**' + childContent.trim() + '**';
                    }
                    return childContent;
                }
                case 'img':
                    const src = node.getAttribute('src') || '';
                    return '![图片](' + src + ')';
                case 'a': {
                    // 视频摘要的时间戳是真实 <a>（侧边栏里可点），提交前要转成 Markdown 链接。
                    // 没有 href 时退化成纯文本，避免产出 "[]()" 这种坏链接。
                    const href = node.getAttribute('href') || '';
                    const label = childContent.trim();
                    return href ? '[' + label + '](' + href + ')' : label;
                }
                case 'br':
                    return '\n';
                case 'div':
                case 'p':
                    return childContent.trim();
                case 'ul':
                    return Array.from(node.children).map(li => {
                        if (li.tagName.toLowerCase() === 'li') {
                            const liContent = Array.from(li.childNodes).map(child => processNode(child)).join('').trim();
                            return '- ' + liContent;
                        }
                        return '';
                    }).filter(Boolean).join('\n');
                case 'ol':
                    let index = 1;
                    return Array.from(node.children).map(li => {
                        if (li.tagName.toLowerCase() === 'li') {
                            const liContent = Array.from(li.childNodes).map(child => processNode(child)).join('').trim();
                            return (index++) + '. ' + liContent;
                        }
                        return '';
                    }).filter(Boolean).join('\n');
                case 'li':
                    // li 会在 ul/ol 处理中被处理，这里直接返回内容
                    return childContent;
                default:
                    return childContent;
            }
        }

        return '';
    }

    // 顶层处理：确保 block 元素和文本节点之间正确分隔
    const blockTags = new Set(['div', 'p', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre']);
    function isBlockElement(node) {
        return node.nodeType === Node.ELEMENT_NODE && blockTags.has(node.tagName.toLowerCase());
    }

    const children = Array.from(tempDiv.childNodes);
    let md = '';
    let lastWasBlock = false;

    for (let i = 0; i < children.length; i++) {
        const node = children[i];
        let text = processNode(node);

        if (!text.trim()) continue;

        const isBlock = isBlockElement(node);

        // 如果前面有内容，且当前是 block 元素或前一个是 block 元素，添加段间距
        if (md && (isBlock || lastWasBlock)) {
            md += '\n\n';
        }

        md += text;
        lastWasBlock = isBlock;
    }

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