// 事件隔离守卫单测：node tests/key-blocker.test.js
const assert = require('assert');
const KB = require('../scripts/key-blocker.js');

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

const IN_EDIT = { inShadow: true, isEditable: true };
const IN_READONLY = { inShadow: true, isEditable: false };
const OUTSIDE = { inShadow: false, isEditable: true };

console.log('\n[key-blocker] Bug #3 视频方向键与导航键隔离');

['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].forEach((key) => {
    t(`可编辑区内 ${key} 被捕获拦截`, () => {
        assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key }, IN_EDIT), true);
        assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keyup', key }, IN_EDIT), true);
    });
});

t('Shift+ArrowLeft 选字同样被拦截传播（不触发视频快退）', () => {
    assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key: 'ArrowLeft', shiftKey: true }, IN_EDIT), true);
});

t('Alt/Meta+ArrowRight 跳词/行尾同样被拦截传播', () => {
    assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key: 'ArrowRight', altKey: true }, IN_EDIT), true);
    assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key: 'ArrowRight', metaKey: true }, IN_EDIT), true);
});

t('宿主页面内的方向键完全不拦截', () => {
    assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key: 'ArrowLeft' }, OUTSIDE), false);
    assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key: 'ArrowRight' }, OUTSIDE), false);
});

console.log('\n[key-blocker] Bug #5 飞书无复制权限文档剪贴板隔离');

['copy', 'cut'].forEach((type) => {
    t(`侧边栏内可编辑区 ${type} 被拦截`, () => {
        assert.strictEqual(KB.shouldBlockClipboardEvent({ type }, IN_EDIT), true);
    });
    t(`侧边栏内只读区 ${type} 同样被拦截`, () => {
        assert.strictEqual(KB.shouldBlockClipboardEvent({ type }, IN_READONLY), true);
    });
    t(`宿主页面内 ${type} 不拦截`, () => {
        assert.strictEqual(KB.shouldBlockClipboardEvent({ type }, OUTSIDE), false);
    });
});

t('侧边栏内可编辑区 paste 被拦截，只读区和宿主页不拦截', () => {
    assert.strictEqual(KB.shouldBlockClipboardEvent({ type: 'paste' }, IN_EDIT), true);
    assert.strictEqual(KB.shouldBlockClipboardEvent({ type: 'paste' }, IN_READONLY), false);
    assert.strictEqual(KB.shouldBlockClipboardEvent({ type: 'paste' }, OUTSIDE), false);
});

['c', 'x', 'v', 'a', 'z', 'y', 'C'].forEach((key) => {
    t(`可编辑区内 Cmd/Ctrl+${key} 被拦截`, () => {
        assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key, metaKey: true }, IN_EDIT), true);
        assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key, ctrlKey: true }, IN_EDIT), true);
    });
});

t('只读区内 Cmd/Ctrl+C 被拦截（复制邮箱/摘要），其他键放行', () => {
    assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key: 'c', metaKey: true }, IN_READONLY), true);
    assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key: 'Escape' }, IN_READONLY), false);
});

console.log('\n[key-blocker] 内部快捷键与普通按键放行矩阵');

['Enter', 'Escape', 'Backspace', 'Delete', 'Tab', 'F5'].forEach((key) => {
    t(`功能键 ${key} 在捕获阶段放行给 content.js`, () => {
        assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key }, IN_EDIT), false);
    });
});

['b', 'i', 'B', 'I'].forEach((key) => {
    t(`富文本快捷键 Cmd/Ctrl+${key} 放行给 content.js`, () => {
        assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key, metaKey: true }, IN_EDIT), false);
        assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key, ctrlKey: true }, IN_EDIT), false);
    });
});

['w', 't', 'r', 'l'].forEach((key) => {
    t(`浏览器级快捷键 Cmd/Ctrl+${key} 放行`, () => {
        assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key, metaKey: true }, IN_EDIT), false);
    });
});

[' ', 'k', 'j', 'f', 'a', '1'].forEach((key) => {
    t(`可编辑区普通字符键 "${key}" 被拦截`, () => {
        assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key }, IN_EDIT), true);
    });
});

['Control', 'Shift', 'Alt', 'Meta'].forEach((key) => {
    t(`单独修饰键 ${key} 放行`, () => {
        assert.strictEqual(KB.shouldBlockKeyEvent({ type: 'keydown', key }, IN_EDIT), false);
    });
});

console.log('\n[key-blocker] 文本节点防御');

t('文本节点取 parentElement 不会在 isEditableTarget 中崩溃', () => {
    const textNode = {
        nodeType: 3,
        parentElement: {
            nodeType: 1,
            tagName: 'DIV',
            isContentEditable: true,
            closest: () => null
        }
    };
    assert.strictEqual(KB.isEditableTarget(textNode), true);
});

t('null 节点安全返回 false', () => {
    assert.strictEqual(KB.isEditableTarget(null), false);
});

t('paste 捕获拦截传播后同步转发给 __flomoHandleRichPaste 清格式钩子', () => {
    const listeners = {};
    const editorEl = {
        nodeType: 1,
        tagName: 'DIV',
        isContentEditable: true,
        closest: () => null,
        getRootNode: () => shadowRoot
    };
    const hostEl = { id: 'flomo-sidebar-host' };
    const shadowRoot = { host: hostEl, contains: (n) => n === editorEl };
    hostEl.shadowRoot = shadowRoot;

    let forwardedEvent = null;
    let forwardedTarget = null;
    let stopped = false;

    const fakeWin = {
        addEventListener(type, fn) { listeners[type] = fn; },
        __flomoHandleRichPaste(ev, target) {
            forwardedEvent = ev;
            forwardedTarget = target;
        }
    };
    const fakeDoc = {
        getElementById: (id) => (id === 'flomo-sidebar-host' ? hostEl : null),
        querySelector: (sel) => (sel === '#flomo-sidebar-host' ? hostEl : null)
    };

    KB.install(fakeWin, fakeDoc);
    const fakeEvent = {
        type: 'paste',
        target: hostEl,
        composedPath: () => [editorEl, shadowRoot, hostEl],
        stopImmediatePropagation() { stopped = true; }
    };
    listeners.paste(fakeEvent);

    assert.strictEqual(stopped, true, '必须继续阻断宿主页面的 paste 捕获');
    assert.strictEqual(forwardedEvent, fakeEvent, '应转发原 paste 事件给富文本清格式钩子');
    assert.strictEqual(forwardedTarget, editorEl);
});

console.log(`\n总计：${pass}/${total} 通过`);
if (pass !== total) process.exit(1);
