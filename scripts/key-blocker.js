(function (root, factory) {
    const api = factory();
    // Node 环境导出纯判定函数，便于自动化单测覆盖事件放行矩阵
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    // 浏览器环境安装全局捕获守卫（document_start 注入，先于页面脚本注册）
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
        api.install(window, document);
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    // 单独按下的修饰键：无实际快捷键语义，直接放行
    const MODIFIER_KEYS = ['Control', 'Shift', 'Alt', 'Meta'];

    // 必须放行给 Shadow DOM 内 content.js 监听器的功能键
    // （由 #flomo-sidebar-host 冒泡阶段封口，避免传回宿主页面）：
    // - Enter：富文本清格式、标签输入框回车添加
    // - Escape：关闭设置面板
    // - Backspace：设置页空标签输入框删前一个 chip
    // - Tab / Delete / Insert / F1-F12：常规表单导航与浏览器功能键
    const PASS_THROUGH_KEYS = [
        'Tab', 'Escape', 'Enter', 'Backspace', 'Delete', 'Insert',
        'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'
    ];

    // 方向与光标导航键：在侧边栏可编辑元素内一律在 window 捕获阶段拦截传播。
    // 不调用 preventDefault()，因此光标移动、Shift 选字、Alt/Cmd 跳词与中文 IME 选词均由浏览器原生照常处理，
    // 同时彻底阻止 B 站 / YouTube 等视频站点的左右快进快退与上下音量快捷键误触。
    const NAVIGATION_KEYS = [
        'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
        'Home', 'End', 'PageUp', 'PageDown'
    ];

    // 编辑/剪贴板类平台组合键（Cmd/Ctrl + 键，不带 Alt）：
    // 拦截传播以阻止飞书无复制权限文档等站点在 keydown 阶段抢先 preventDefault 或弹窗。
    // 注意：明确不包含 b / i（留给 content.js 富文本加粗/斜体快捷键）。
    const BLOCKED_MODIFIER_KEYS = ['c', 'x', 'v', 'a', 'z', 'y'];

    /**
     * 取事件真正作用的目标元素。
     * 关键：事件跨 Shadow 边界时，window/document 上的 event.target 会被重定向为宿主元素，
     * 必须通过 composedPath()[0] 才能拿到侧边栏内部真实节点。
     */
    function innerTarget(event) {
        const path = (event && typeof event.composedPath === 'function') ? event.composedPath() : null;
        if (path && path.length) return path[0];
        return event ? event.target : null;
    }

    /** 将可能是 Text 节点的 target 规范化为 Element，防止调用 .closest() 时崩溃 */
    function asElement(target) {
        if (!target) return null;
        if (target.nodeType === 1) return target;
        return target.parentElement || null;
    }

    /** 目标是否位于本扩展侧边栏的 Shadow DOM 内 */
    function inOurShadow(target, doc) {
        if (!target || !doc) return false;
        const host = doc.querySelector('#flomo-sidebar-host');
        return !!(host && host.shadowRoot && host.shadowRoot.contains(target));
    }

    /** 目标是否位于侧边栏内的可编辑控件 */
    function isEditableTarget(target) {
        const el = asElement(target);
        if (!el) return false;
        const tagName = el.tagName;
        return tagName === 'TEXTAREA' ||
               tagName === 'INPUT' ||
               !!el.isContentEditable ||
               (typeof el.closest === 'function' && !!el.closest('.rich-editor'));
    }

    /**
     * 纯判定函数：键盘事件（keydown / keyup）是否应在 window 捕获阶段拦截传播。
     * targetInfo: { inShadow: boolean, isEditable: boolean }
     */
    function shouldBlockKeyEvent(event, targetInfo) {
        if (!event || !targetInfo || !targetInfo.inShadow) return false;
        if (event.type !== 'keydown' && event.type !== 'keyup') return false;

        const key = event.key || '';
        const lowerKey = key.toLowerCase();
        const hasCtrlOrMeta = !!(event.ctrlKey || event.metaKey);
        const hasAlt = !!event.altKey;

        // 单独按下的修饰键一律放行
        if (MODIFIER_KEYS.includes(key)) return false;

        // 非可编辑区（例如在侧边栏内选中只读文本按 Cmd/Ctrl+C）：
        // 仅拦截复制快捷键，阻止飞书等站点拦截侧边栏内复制
        if (!targetInfo.isEditable) {
            return hasCtrlOrMeta && !hasAlt && lowerKey === 'c';
        }

        // 可编辑区内的方向/导航键：一律拦截传播（兼容 Shift 选字、Alt/Cmd 跳词），不阻断默认光标行为
        if (NAVIGATION_KEYS.includes(key)) {
            return true;
        }

        // 可编辑区内的平台组合键
        if (hasCtrlOrMeta || hasAlt) {
            if (hasCtrlOrMeta && !hasAlt && BLOCKED_MODIFIER_KEYS.includes(lowerKey)) {
                return true;
            }
            // 放行 Ctrl/Cmd+B/I（富文本快捷键）以及浏览器级组合键（W/T/R/L 等）
            return false;
        }

        // content.js 内部需要监听的功能键放行（由宿主节点冒泡阶段封口）
        if (PASS_THROUGH_KEYS.includes(key)) {
            return false;
        }

        // 其余普通输入字符键（含空格、k/j/l/f/m 等视频快捷键）一律拦截
        return true;
    }

    /**
     * 纯判定函数：剪贴板事件（copy / cut / paste）是否应在 window 捕获阶段拦截传播。
     * targetInfo: { inShadow: boolean, isEditable: boolean }
     */
    function shouldBlockClipboardEvent(event, targetInfo) {
        if (!event || !targetInfo || !targetInfo.inShadow) return false;

        // copy / cut：侧边栏内任意元素都拦截，彻底免疫飞书无复制权限页面的全局防复制监听
        if (event.type === 'copy' || event.type === 'cut') {
            return true;
        }

        // paste：侧边栏内所有可编辑控件（含富文本编辑器）统一拦截，避免宿主页面在捕获阶段阻止粘贴
        if (event.type === 'paste') {
            return !!targetInfo.isEditable;
        }

        return false;
    }

    function install(win, doc) {
        // 防止重复安装
        if (win.__flomoKeyBlockerInstalled) return;
        win.__flomoKeyBlockerInstalled = true;

        function getTargetInfo(event) {
            const target = innerTarget(event);
            const inShadow = inOurShadow(target, doc);
            return {
                target: target,
                inShadow: inShadow,
                isEditable: inShadow ? isEditableTarget(target) : false
            };
        }

        function keyCaptureHandler(event) {
            const info = getTargetInfo(event);
            if (!shouldBlockKeyEvent(event, info)) return;

            if (win.__flomoKeyBlockerDebug) {
                const el = asElement(info.target);
                console.log('[Flomo KeyBlocker] blocked key:', event.type, event.key, 'target:', el && el.tagName);
            }
            event.stopImmediatePropagation();
        }

        function clipboardCaptureHandler(event) {
            const info = getTargetInfo(event);
            if (!shouldBlockClipboardEvent(event, info)) return;

            if (win.__flomoKeyBlockerDebug) {
                const el = asElement(info.target);
                console.log('[Flomo KeyBlocker] blocked clipboard:', event.type, 'target:', el && el.tagName);
            }
            event.stopImmediatePropagation();

            // 捕获阶段 stopImmediatePropagation 会阻止 paste 继续下发到 Shadow DOM 内的编辑器监听器；
            // 因此由同处于 ISOLATED 世界的 content.js 注册钩子，在这里同步接管富文本编辑器的纯文本清格式粘贴。
            if (event.type === 'paste' && typeof win.__flomoHandleRichPaste === 'function') {
                try {
                    win.__flomoHandleRichPaste(event, info.target);
                } catch (e) {}
            }
        }

        // 在最外层 window 的捕获阶段注册（早于 document 捕获与页面脚本），
        // 只 stopImmediatePropagation、绝不 preventDefault，保证浏览器原生行为完全正常。
        win.addEventListener('keydown', keyCaptureHandler, true);
        win.addEventListener('keyup', keyCaptureHandler, true);
        win.addEventListener('copy', clipboardCaptureHandler, true);
        win.addEventListener('cut', clipboardCaptureHandler, true);
        win.addEventListener('paste', clipboardCaptureHandler, true);
    }

    return {
        NAVIGATION_KEYS: NAVIGATION_KEYS,
        PASS_THROUGH_KEYS: PASS_THROUGH_KEYS,
        BLOCKED_MODIFIER_KEYS: BLOCKED_MODIFIER_KEYS,
        innerTarget: innerTarget,
        asElement: asElement,
        isEditableTarget: isEditableTarget,
        shouldBlockKeyEvent: shouldBlockKeyEvent,
        shouldBlockClipboardEvent: shouldBlockClipboardEvent,
        install: install
    };
});
