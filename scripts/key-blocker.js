(function() {
    'use strict';

    // 防止重复安装
    if (window.__flomoKeyBlockerInstalled) return;
    window.__flomoKeyBlockerInstalled = true;

    const FUNCTION_KEYS = [
        'Tab', 'Escape', 'Enter', 'Backspace', 'Delete',
        'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
        'Home', 'End', 'PageUp', 'PageDown', 'Insert',
        'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'
    ];

    /**
     * 取事件真正作用的目标元素。
     *
     * 关键：事件跨 Shadow 边界时，document 上的监听器看到的 event.target 会被
     * **重定向为宿主元素**（DIV#flomo-sidebar-host），此时 shadowRoot.contains(target) 恒为 false。
     * 必须用 composedPath()[0] 才能拿到侧边栏里真正被操作的元素。
     * （历史 bug：早期版本用 event.target 判断，导致守卫一直没生效。）
     */
    function innerTarget(event) {
        const path = (typeof event.composedPath === 'function') ? event.composedPath() : null;
        if (path && path.length) return path[0];
        return event.target;
    }

    /** 目标是否位于本扩展侧边栏的 Shadow DOM 内 */
    function inOurShadow(target) {
        if (!target) return false;
        const host = document.querySelector('#flomo-sidebar-host');
        return !!(host && host.shadowRoot && host.shadowRoot.contains(target));
    }

    /**
     * 判断事件是否应该被阻止传播到页面
     * 只在事件目标位于 Flomo 侧边栏 Shadow DOM 内的输入元素时生效
     */
    function shouldBlock(event) {
        if (event.type !== 'keydown' && event.type !== 'keyup') return false;

        const target = innerTarget(event);
        if (!target || !inOurShadow(target)) return false;

        const tagName = target.tagName;
        const isInputElement = tagName === 'TEXTAREA' ||
                               tagName === 'INPUT' ||
                               target.isContentEditable ||
                               target.closest('.rich-editor');
        if (!isInputElement) return false;

        // 白名单放行：单独按下的修饰键、平台组合键、功能键
        const isModifierAlone = ['Control', 'Shift', 'Alt', 'Meta'].includes(event.key);
        const hasPlatformModifier = event.ctrlKey || event.altKey || event.metaKey;
        const isFunctionKey = FUNCTION_KEYS.includes(event.key);

        return !(isModifierAlone || hasPlatformModifier || isFunctionKey);
    }

    /**
     * 键盘事件捕获阶段处理器
     * 通过 stopImmediatePropagation 阻止事件继续传播，
     * 从而屏蔽 YouTube/B 站等站点在 document 上注册的视频快捷键监听器。
     * 不调用 preventDefault，因此输入框的浏览器默认输入行为不受影响。
     */
    function keyCaptureHandler(event) {
        if (!shouldBlock(event)) return;

        if (window.__flomoKeyBlockerDebug) {
            console.log('[Flomo KeyBlocker] blocked:', event.type, event.key, 'target:', innerTarget(event).tagName);
        }

        event.stopImmediatePropagation();
    }

    /**
     * 粘贴事件守卫。
     *
     * 为什么需要：事件从 Shadow DOM 冒泡出去时会被重定向到宿主元素，
     * 页面上挂在 document 的 paste 监听器照样能收到。一旦某个站点（或站点上的其它扩展）
     * 在 paste 里调用 preventDefault()，我们侧边栏里所有输入框的粘贴都会失效
     * （表现为"点进去能打字，但粘贴没反应"）。
     *
     * 处理方式与键盘守卫一致：在 document 捕获阶段抢先 stopImmediatePropagation，
     * 让页面的监听器收不到这个事件；不调用 preventDefault，因此浏览器默认的粘贴行为不受影响。
     *
     * 例外：contenteditable / .rich-editor 放行——富文本编辑器自己要用 paste 事件处理粘贴，
     * 而捕获阶段就掐断会让它连目标阶段的监听器都收不到。
     */
    function pasteCaptureHandler(event) {
        const target = innerTarget(event);
        if (!target || !inOurShadow(target)) return;

        // 富文本编辑器放行（它需要自行处理粘贴内容）
        if (target.isContentEditable || target.closest('.rich-editor')) return;

        const tagName = target.tagName;
        if (tagName !== 'INPUT' && tagName !== 'TEXTAREA') return;

        if (window.__flomoKeyBlockerDebug) {
            console.log('[Flomo KeyBlocker] paste guarded, target:', tagName);
        }

        event.stopImmediatePropagation();
    }

    // 在 document 的捕获阶段注册，确保优先于页面脚本（如 YouTube）的监听器执行
    document.addEventListener('keydown', keyCaptureHandler, true);
    document.addEventListener('keyup', keyCaptureHandler, true);
    document.addEventListener('paste', pasteCaptureHandler, true);
})();
