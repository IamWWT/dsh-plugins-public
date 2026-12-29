
export const PAGE_HELPERS = String.raw`
(function () {
  if (window.__dshAgentBrowser && window.__dshAgentBrowser.version === 1) return;

  var INTERACTIVE = [
    'a[href]', 'area[href]', 'button', 'input', 'select', 'textarea', 'summary',
    'label[for]', '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]',
    '[role="switch"]', '[role="tab"]', '[role="menuitem"]', '[role="menuitemcheckbox"]',
    '[role="textbox"]', '[role="searchbox"]', '[role="combobox"]', '[role="option"]',
    '[contenteditable=""]', '[contenteditable="true"]', '[tabindex]:not([tabindex="-1"])'
  ].join(',');

  function isVisible(el) {
    if (!(el instanceof Element)) return false;
    if (typeof el.checkVisibility === 'function') {
      try {
        if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      } catch (e) { /* 老内核没有参数支持 */ }
    }
    var rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) return false;
    var style = window.getComputedStyle(el);
    if (style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    if (style.display === 'none') return false;
    if (Number(style.opacity) === 0) return false;
    return true;
  }

  function unique(selector) {
    try { return document.querySelectorAll(selector).length === 1; } catch (e) { return false; }
  }

  function selectorOf(el) {
    if (!(el instanceof Element)) return '';
    var escape = (window.CSS && window.CSS.escape) ? window.CSS.escape : function (s) { return s; };
    if (el.id && unique('#' + escape(el.id))) return '#' + escape(el.id);
    var testId = el.getAttribute('data-testid') || el.getAttribute('data-test') || el.getAttribute('data-qa');
    if (testId) {
      var attr = el.getAttribute('data-testid') ? 'data-testid' : (el.getAttribute('data-test') ? 'data-test' : 'data-qa');
      var byTestId = '[' + attr + '="' + testId.replace(/"/g, '\\"') + '"]';
      if (unique(byTestId)) return byTestId;
    }
    var name = el.getAttribute('name');
    if (name) {
      var byName = el.tagName.toLowerCase() + '[name="' + name.replace(/"/g, '\\"') + '"]';
      if (unique(byName)) return byName;
    }
    var parts = [];
    var node = el;
    var depth = 0;
    while (node && node.nodeType === 1 && depth < 10) {
      var part = node.tagName.toLowerCase();
      var parent = node.parentElement;
      if (parent) {
        var sameTag = [];
        for (var i = 0; i < parent.children.length; i++) {
          if (parent.children[i].tagName === node.tagName) sameTag.push(parent.children[i]);
        }
        if (sameTag.length > 1) part += ':nth-of-type(' + (sameTag.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      var candidate = parts.join(' > ');
      if (unique(candidate)) return candidate;
      node = parent;
      depth += 1;
    }
    return parts.join(' > ');
  }

  function textOf(el) {
    var raw = '';
    if (el instanceof HTMLElement) raw = el.innerText || el.textContent || '';
    else raw = el.textContent || '';
    return squash(raw).slice(0, 160);
  }

  function squash(value) {
    return String(value)
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\s*\n\s*/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function labelOf(el) {
    var aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria) return squash(aria).slice(0, 120);
    var labelledBy = el.getAttribute && el.getAttribute('aria-labelledby');
    if (labelledBy) {
      var target = document.getElementById(labelledBy);
      if (target) return squash(target.innerText || target.textContent || '').slice(0, 120);
    }
    var labels = null;
    try { labels = el.labels; } catch (e) { labels = null; }
    if (labels && labels.length > 0) {
      var joined = [];
      for (var i = 0; i < labels.length; i++) joined.push(labels[i].innerText || labels[i].textContent || '');
      var labelText = squash(joined.join(' '));
      if (labelText) return labelText.slice(0, 120);
    }
    var placeholder = el.getAttribute && el.getAttribute('placeholder');
    if (placeholder) return squash(placeholder).slice(0, 120);
    var title = el.getAttribute && el.getAttribute('title');
    if (title) return squash(title).slice(0, 120);
    return '';
  }

  function roleOf(el) {
    var explicit = el.getAttribute && el.getAttribute('role');
    if (explicit) return explicit;
    var tag = el.tagName.toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button') return 'button';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      var type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio' || type === 'submit' || type === 'button' || type === 'password' || type === 'search') return type;
      return 'textbox';
    }
    return tag;
  }

  function describe(el) {
    var tag = el.tagName.toLowerCase();
    var item = {
      selector: selectorOf(el),
      tag: tag,
      role: roleOf(el),
      name: labelOf(el) || textOf(el)
    };
    if (tag === 'input') item.type = (el.getAttribute('type') || 'text').toLowerCase();
    var text = textOf(el);
    if (text) item.text = text;
    var placeholder = el.getAttribute('placeholder');
    if (placeholder) item.placeholder = squash(placeholder).slice(0, 120);
    if (el.disabled) item.disabled = true;
    if (el.readOnly) item.disabled = true;
    if (el.required) item.required = true;
    if (item.type === 'checkbox' || item.type === 'radio') item.checked = Boolean(el.checked);
    if ('value' in el && typeof el.value === 'string') {
      if (item.type === 'password') item.value = '***';
      else if (el.value !== '') item.value = el.value.slice(0, 200);
    }
    var rect = el.getBoundingClientRect();
    item.inViewport = rect.top < window.innerHeight && rect.bottom > 0 && rect.left < window.innerWidth && rect.right > 0;
    return item;
  }

  function snapshot(maxText, maxElements) {
    var nodes = document.querySelectorAll(INTERACTIVE);
    var items = [];
    var seen = 0;
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (!isVisible(node)) continue;
      seen += 1;
      if (items.length >= maxElements) continue;
      items.push(describe(node));
    }
    var text = squash(document.body ? document.body.innerText || '' : '');
    var truncatedText = text.length > maxText;
    var passwords = document.querySelectorAll('input[type="password"]');
    return {
      url: location.href,
      title: document.title,
      text: truncatedText ? text.slice(0, maxText) : text,
      textTruncated: truncatedText,
      elements: items,
      elementsTruncated: seen > items.length,
      elementCount: seen,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      readyState: document.readyState,
      forms: document.forms ? document.forms.length : 0,
      passwordFields: passwords.length
    };
  }

  function resolve(selector) {
    var el = null;
    try { el = document.querySelector(selector); } catch (e) { el = null; }
    if (!el) throw new Error('页面上找不到选择器：' + selector + '（页面可能已变化，请重新 browser_snapshot）');
    return el;
  }

  function centerOf(selector) {
    var el = resolve(selector);
    try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch (e) { el.scrollIntoView(); }
    var rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) throw new Error('元素不可见（尺寸为 0）：' + selector);
    var x = Math.min(window.innerWidth - 1, Math.max(0, rect.left + rect.width / 2));
    var y = Math.min(window.innerHeight - 1, Math.max(0, rect.top + rect.height / 2));
    return { x: x, y: y, info: describe(el) };
  }

  function prepareFill(selector) {
    var el = resolve(selector);
    try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch (e) { el.scrollIntoView(); }
    if (el.disabled) throw new Error('元素已 disabled，不能填写：' + selector);
    if (el.readOnly) throw new Error('元素是只读的，不能填写：' + selector);
    if (typeof el.focus === 'function') el.focus();
    if (el.isContentEditable) {
      var range = document.createRange();
      range.selectNodeContents(el);
      var selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    } else if (typeof el.select === 'function') {
      try { el.select(); } catch (e) { /* 某些 input 类型不支持 select */ }
    }
    return describe(el);
  }

  function hitTest(selector) {
    var el = resolve(selector);
    try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch (e) { el.scrollIntoView(); }
    var rect = el.getBoundingClientRect();
    var x = Math.min(window.innerWidth - 1, Math.max(0, rect.left + rect.width / 2));
    var y = Math.min(window.innerHeight - 1, Math.max(0, rect.top + rect.height / 2));
    var hit = document.elementFromPoint(x, y);
    var coveredBySelf = hit === el || (hit !== null && el.contains(hit));
    return {
      selector: selector,
      x: x,
      y: y,
      inViewport: rect.width > 0 && rect.height > 0 && rect.top < window.innerHeight && rect.bottom > 0,
      disabled: Boolean(el.disabled),
      hitTag: hit === null ? null : hit.tagName.toLowerCase(),
      hitSelector: hit === null ? null : selectorOf(hit),
      clickable: coveredBySelf && !el.disabled
    };
  }

  function valueOf(selector) {
    var el = resolve(selector);
    var type = (el.getAttribute && (el.getAttribute('type') || '')).toLowerCase();
    if (type === 'password') return { value: '***', length: String(el.value || '').length };
    if ('value' in el && typeof el.value === 'string') return { value: el.value.slice(0, 200), length: el.value.length };
    return { value: '', length: 0 };
  }

  window.__dshAgentBrowser = {
    version: 1,
    isVisible: isVisible,
    selectorOf: selectorOf,
    describe: describe,
    snapshot: snapshot,
    centerOf: centerOf,
    prepareFill: prepareFill,
    valueOf: valueOf,
    hitTest: hitTest
  };
})();
`
