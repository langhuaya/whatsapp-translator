// WhatsApp Translator — Content Script (v2)
// 更健壮的实现：轮询 + MutationObserver 双检测，多备选选择器
(function () {
  'use strict';

  let settings = {
    enabled: false,
    targetLang: 'zh-CN',
    sendTargetLang: 'en',
    autoTranslate: false,
    translateSend: false,
  };

  const TRANSLATED_ATTR = 'data-wt-translated';
  const BAR_CLASS = 'wt-translation-bar';
  const SEND_ACTIONS_CLASS = 'wt-send-actions';
  const SEND_BTN_CLASS = 'wt-send-btn';
  const SEND_EN_BTN_CLASS = 'wt-send-en-btn';
  const MAX_PROCESSED_MESSAGES = 1000;
  const processedMessages = new Set();
  const processingMessages = new Set();

  // ============================================================
  // Step 0: 确认脚本已加载
  // ============================================================
  console.log(
    '%c[WhatsApp Translator] %cContent script v2 loaded',
    'color:#25D366;font-weight:bold',
    'color:inherit'
  );

  // ============================================================
  // Step 1: 初始化
  // ============================================================
  async function init() {
    // 加载设置
    try {
      const stored = await chrome.storage.local.get('settings');
      if (stored.settings) {
        Object.assign(settings, stored.settings);
      } else {
        // 首次运行，写入默认设置
        chrome.storage.local.set({ settings });
      }
    } catch (e) {
      console.warn('[WT] Failed to load settings:', e.message);
    }

    console.log('[WT] Settings loaded:', settings);

    // 等 WhatsApp 主应用渲染后再开始
    waitForApp(() => {
      startScanLoop();
      startMutationObserver();
      startSendButtonInjector();
      console.log('[WT] All systems started');
    });

    // 监听设置变化
    chrome.storage.onChanged.addListener((changes) => {
      if (changes.settings) {
        const oldTargetLang = settings.targetLang;
        const wasAutoTranslateActive = settings.enabled && settings.autoTranslate;
        Object.assign(settings, changes.settings.newValue);
        const isAutoTranslateActive = settings.enabled && settings.autoTranslate;
        console.log('[WT] Settings updated:', settings);
        if (!isAutoTranslateActive) {
          clearAllBars();
          processedMessages.clear();
          processingMessages.clear();
        } else if (!wasAutoTranslateActive || oldTargetLang !== settings.targetLang) {
          resetAllTranslations();
        }
      }
    });

    // 监听 popup 的重翻译请求
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg.type === 'retranslate') {
        settings.targetLang = msg.targetLang;
        resetAllTranslations();
        sendResponse({ ok: true });
      }
    });
  }

  // ============================================================
  // Step 2: 等待 WhatsApp 应用渲染
  // ============================================================
  function waitForApp(callback) {
    let attempts = 0;
    const MAX = 60; // 最多等 60 秒

    function check() {
      // 多种方式检测 WhatsApp 是否加载
      const appReady =
        document.querySelector('#app') ||
        document.querySelector('[data-assistant-intro-message]') ||
        document.querySelector('#side') ||
        document.querySelector('div[contenteditable="true"]') ||
        document.querySelector('span[data-icon="send"]');

      if (appReady) {
        console.log('[WT] WhatsApp app detected after', attempts, 'attempts');
        callback();
      } else if (attempts < MAX) {
        attempts++;
        setTimeout(check, 1000);
      } else {
        // 超时也要启动，不能什么都不做
        console.warn('[WT] WhatsApp app detection timed out, starting anyway');
        callback();
      }
    }

    check();
  }

  // ============================================================
  // Step 3: 轮询扫描 — 主力检测机制
  // ============================================================
  let scanInterval = null;

  function startScanLoop() {
    // 立即扫一次
    setTimeout(scanMessages, 500);
    // 之后每 1.5 秒扫一次（降低 CPU 占用，翻译本身有缓存）
    scanInterval = setInterval(scanMessages, 1500);
  }

  function findMessageElements() {
    // 多级备选选择器
    const selectors = [
      'div[role="row"][data-id]',
      'div.message-in',
      'div.message-out',
      '[data-testid="msg-container"]',
      // 宽松选择：在对话面板中找带文本的元素
      '#main div.copyable-text',
    ];

    for (const sel of selectors) {
      try {
        const els = document.querySelectorAll(sel);
        if (els.length > 0) return els;
      } catch (_) {}
    }

    return [];
  }

  function getMsgTextEl(el) {
    const candidates = [];

    if (el.matches?.('span.selectable-text.copyable-text, span.selectable-text, span[dir], [data-testid="msg-text"]')) {
      candidates.push(el);
    }

    candidates.push(
      ...el.querySelectorAll(
        'span.selectable-text.copyable-text, span.selectable-text, span[dir], [data-testid="msg-text"]'
      )
    );

    const bodyCandidates = candidates.filter(candidate => {
      const text = normalizeMessageText(candidate.textContent || candidate.innerText || '');
      return text && !isStandaloneTime(text) && !isQuotedContext(candidate, el);
    });
    if (bodyCandidates.length > 0) return bodyCandidates[bodyCandidates.length - 1];

    const fallback = el.matches?.('.copyable-text') ? el : el.querySelector('.copyable-text');
    return fallback && !isQuotedContext(fallback, el) ? fallback : null;
  }

  function getMessageText(el) {
    const textEl = getMsgTextEl(el);
    if (!textEl) return '';

    const clone = textEl.cloneNode(true);
    clone
      .querySelectorAll(`.${BAR_CLASS}, [aria-hidden="true"], span[data-icon]`)
      .forEach(node => node.remove());

    const text = normalizeMessageText(clone.textContent || clone.innerText || '');
    return stripQuotedPreviewText(el, text);
  }

  function normalizeMessageText(text) {
    return text
      .split(/\n+/)
      .map(line => line.trim())
      .filter(line => line && !isStandaloneTime(line))
      .join('\n')
      .trim();
  }

  function isStandaloneTime(text) {
    return /^\d{1,2}:\d{2}\s*(?:AM|PM)?$/i.test(text);
  }

  function stripQuotedPreviewText(row, text) {
    const lines = text.split(/\n+/).map(line => line.trim()).filter(Boolean);
    if (lines.length < 3) return text;
    if (!hasQuotePreview(row) && !looksLikeQuotedPreviewLines(lines)) return text;

    const body = lines.slice(2).join('\n').trim();
    return body || text;
  }

  function hasQuotePreview(row) {
    return Boolean(
      row.querySelector?.(
        [
          '[data-testid*="quote" i]',
          '[data-testid*="quoted" i]',
          '[data-testid*="reply" i]',
          '[aria-label*="quoted" i]',
          '[aria-label*="reply" i]',
          '[aria-label*="引用" i]',
          '[aria-label*="回复" i]',
        ].join(',')
      )
    );
  }

  function looksLikeQuotedPreviewLines(lines) {
    const [sender, quoted] = lines;
    return isLikelyQuoteSenderLine(sender) && quoted.length >= 2;
  }

  function isLikelyQuoteSenderLine(text) {
    if (!text || text.length > 32) return false;
    if (isStandaloneTime(text)) return false;
    if (/^https?:\/\//i.test(text)) return false;
    return !/[.!?。！？,，;；:]$/.test(text);
  }

  function isQuotedContext(node, row) {
    let current = node;
    while (current && current !== row) {
      if (isQuoteLikeElement(current)) return true;
      current = current.parentElement;
    }
    return false;
  }

  function isQuoteLikeElement(el) {
    const testId = (el.getAttribute?.('data-testid') || '').toLowerCase();
    const aria = (el.getAttribute?.('aria-label') || '').toLowerCase();
    const className = typeof el.className === 'string' ? el.className.toLowerCase() : '';

    return (
      testId.includes('quote') ||
      testId.includes('quoted') ||
      testId.includes('reply') ||
      aria.includes('quoted') ||
      aria.includes('reply') ||
      aria.includes('引用') ||
      aria.includes('回复') ||
      className.includes('quoted') ||
      className.includes('reply')
    );
  }

  function getAppendContainer(row) {
    // 找到合适的容器来附加翻译条
    // 优先找消息气泡的父容器
    const selectors = [
      '.copyable-text',
      '[role="gridcell"]',
      '.message-in',
      '.message-out',
    ];

    for (const sel of selectors) {
      const el = row.matches(sel) ? row : row.querySelector(sel);
      if (el) {
        // 往上走 1-3 层找到合适的容器
        let container = el;
        for (let i = 0; i < 3; i++) {
          const parent = container.parentElement;
          if (!parent) break;
          // 查找可以附加子元素的合理容器
          if (parent.children.length >= 1) {
            container = parent;
          }
        }
        return container;
      }
    }
    return row;
  }

  async function scanMessages() {
    if (!settings.enabled || !settings.autoTranslate) return;

    const elements = findMessageElements();
    if (elements.length === 0) return;

    for (const el of elements) {
      // 提取文本
      const text = getMessageText(el);
      if (!text || text.length < 2) continue;

      // 跳过纯数字/emoji/链接等
      if (/^[\d\s.,!?;:+\-*/=@#$%^&()\[\]{}|\\<>~`'"]+$/.test(text)) continue;

      const messageKey = getMessageKey(el, text);
      if (processedMessages.has(messageKey) || processingMessages.has(messageKey)) continue;
      processingMessages.add(messageKey);
      el.setAttribute(TRANSLATED_ATTR, messageKey);

      // 创建翻译条
      const container = getAppendContainer(el);
      const bar = createBar('...', true);
      container.appendChild(bar);

      // 异步翻译
      try {
        const translated = await translateText(text, settings.targetLang);
        if (translated && translated !== text) {
          updateBar(bar, translated, settings.targetLang);
        } else {
          bar.remove();
        }
        rememberProcessedMessage(messageKey);
      } catch (e) {
        bar.remove();
        console.debug('[WT] Translation failed for:', text.slice(0, 30), e.message);
        el.removeAttribute(TRANSLATED_ATTR);
      } finally {
        processingMessages.delete(messageKey);
      }
    }
  }

  // ============================================================
  // Step 4: MutationObserver — 辅助检测（更快响应新消息）
  // ============================================================
  let moTimer = null;

  function startMutationObserver() {
    const obs = new MutationObserver((mutations) => {
      if (!settings.enabled || !settings.autoTranslate) return;

      // 检查是否有新增的消息相关元素
      let hasNewMessages = false;
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (
            node.querySelector?.('.copyable-text, .message-in, .message-out, [data-id]') ||
            node.matches?.('.copyable-text, .message-in, .message-out, [data-id]')
          ) {
            hasNewMessages = true;
            break;
          }
        }
        if (hasNewMessages) break;
      }

      if (hasNewMessages) {
        clearTimeout(moTimer);
        moTimer = setTimeout(scanMessages, 250);
      }
    });

    obs.observe(document.body, { childList: true, subtree: true });
  }

  // ============================================================
  // Step 5: 翻译条 UI
  // ============================================================
  function createBar(text, loading = false) {
    const bar = document.createElement('div');
    bar.className = BAR_CLASS + (loading ? ' wt-loading' : '');
    bar.textContent = text;
    bar.title = '点击隐藏翻译';
    bar.addEventListener('click', (e) => {
      e.stopPropagation();
      bar.style.display = bar.style.display === 'none' ? '' : 'none';
    });
    return bar;
  }

  function updateBar(bar, text, lang) {
    bar.classList.remove('wt-loading');
    bar.textContent = ''; // 清空

    const tag = document.createElement('span');
    tag.className = 'wt-lang-tag';
    tag.textContent = getLangLabel(lang);
    bar.appendChild(tag);
    bar.appendChild(document.createTextNode(text));
  }

  function clearAllBars() {
    document.querySelectorAll('.' + BAR_CLASS).forEach(b => b.remove());
  }

  function resetAllTranslations() {
    clearAllBars();
    document.querySelectorAll('[' + TRANSLATED_ATTR + ']').forEach(el => {
      el.removeAttribute(TRANSLATED_ATTR);
    });
    processedMessages.clear();
    processingMessages.clear();
    translateCache.clear();
    setTimeout(scanMessages, 300);
  }

  function getMessageKey(row, text) {
    const id =
      row.getAttribute('data-id') ||
      row.closest?.('[data-id]')?.getAttribute('data-id') ||
      '';
    return `${settings.targetLang}::${id || hashText(text)}::${hashText(text)}`;
  }

  function rememberProcessedMessage(key) {
    if (processedMessages.size >= MAX_PROCESSED_MESSAGES) {
      const first = processedMessages.values().next().value;
      processedMessages.delete(first);
    }
    processedMessages.add(key);
  }

  // ============================================================
  // Step 6: 翻译服务（内联，不依赖外部文件）
  // ============================================================
  const translateCache = new Map();
  const pendingRequests = new Map();

  async function translateText(text, targetLang) {
    if (!text?.trim()) return '';

    const key = `${targetLang}::${text}`;
    if (translateCache.has(key)) return translateCache.get(key);
    if (pendingRequests.has(key)) return pendingRequests.get(key);

    const promise = doTranslate(text, targetLang);
    pendingRequests.set(key, promise);

    try {
      const result = await promise;
      if (translateCache.size >= 500) {
        const first = translateCache.keys().next().value;
        translateCache.delete(first);
      }
      translateCache.set(key, result);
      return result;
    } finally {
      pendingRequests.delete(key);
    }
  }

  async function doTranslate(text, targetLang) {
    const response = await chrome.runtime.sendMessage({
      type: 'translate',
      text,
      targetLang,
    });

    if (!response?.ok) {
      throw new Error(response?.error || 'Translation request failed');
    }

    return response.translated || text;
  }

  // ============================================================
  // Step 7: 翻译发送按钮
  // ============================================================
  let sendBtnInterval = null;
  let shortcutRegistered = false;
  let isSending = false;

  function startSendButtonInjector() {
    registerSendShortcut();
    sendBtnInterval = setInterval(() => {
      if (!settings.enabled || !settings.translateSend) {
        removeSendButtons();
        return;
      }
      injectSendButton();
    }, 1500);
  }

  function injectSendButton() {
    if (!settings.enabled || !settings.translateSend) return;

    // 找输入框区域
    const footer = findComposeFooter();
    if (!footer) return;

    // 找发送按钮
    const sendBtn = findSendButton(footer);
    if (!sendBtn) return;

    footer.querySelectorAll(`.${SEND_BTN_CLASS}`).forEach(btn => {
      if (!btn.closest(`.${SEND_ACTIONS_CLASS}`)) btn.remove();
    });

    let actions = footer.querySelector(`.${SEND_ACTIONS_CLASS}`);
    if (!actions) {
      actions = document.createElement('div');
      actions.className = SEND_ACTIONS_CLASS;
      const insertionTarget = getSendInsertionTarget(sendBtn, footer);
      insertionTarget.parentElement?.insertBefore(actions, insertionTarget);
    }

    actions.querySelectorAll(`.${SEND_BTN_CLASS}:not(.${SEND_EN_BTN_CLASS})`).forEach(btn => btn.remove());

    let translateBtn = actions.querySelector(`.${SEND_EN_BTN_CLASS}`);
    if (!translateBtn) {
      translateBtn = document.createElement('button');
      translateBtn.className = `${SEND_BTN_CLASS} ${SEND_EN_BTN_CLASS}`;
      translateBtn.type = 'button';
      translateBtn.addEventListener('click', () => translateDraft());
      actions.appendChild(translateBtn);
    }

    translateBtn.textContent = getComposeTargetLabel();
    translateBtn.title = `翻译输入内容为${getLangName(settings.sendTargetLang || 'en')} (Ctrl+Enter)`;
  }

  function registerSendShortcut() {
    if (shortcutRegistered) return;
    shortcutRegistered = true;
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        if (!settings.enabled || !settings.translateSend) return;
        e.preventDefault();
        e.stopPropagation();
        translateDraft();
      }
    });
  }

  function removeSendButtons() {
    document
      .querySelectorAll(`.${SEND_ACTIONS_CLASS}, .${SEND_BTN_CLASS}, .${SEND_EN_BTN_CLASS}`)
      .forEach(btn => btn.remove());
  }

  function findComposeFooter() {
    return document.querySelector('footer[role="contentinfo"]') || document.querySelector('footer');
  }

  function findSendButton(root = document) {
    return (
      root.querySelector('span[data-icon="send"]')?.closest('button') ||
      root.querySelector('button[aria-label="Send"]') ||
      root.querySelector('button[aria-label="发送"]') ||
      root.querySelector('[data-testid="compose-btn-send"]')
    );
  }

  function getSendInsertionTarget(sendBtn, footer) {
    let target = sendBtn;
    let current = sendBtn;

    while (current.parentElement && current.parentElement !== footer) {
      const parent = current.parentElement;
      if (parent.querySelector('div[contenteditable="true"]')) break;
      target = parent;
      current = parent;
    }

    return target;
  }

  function findComposeInput(footer = findComposeFooter()) {
    if (!footer) return null;

    return (
      footer.querySelector('div[contenteditable="true"][role="textbox"]') ||
      footer.querySelector('div[contenteditable="true"][spellcheck]') ||
      footer.querySelector('div[contenteditable="true"]')
    );
  }

  function getComposeText(input) {
    const clone = input.cloneNode(true);
    clone
      .querySelectorAll('[aria-hidden="true"], span[data-icon], .wt-send-btn')
      .forEach(node => node.remove());

    return normalizeMessageText(clone.textContent || clone.innerText || '');
  }

  function setComposeText(input, text) {
    input.focus();
    if (input.textContent) {
      document.execCommand('selectAll', false, null);
    }
    document.execCommand('insertText', false, text);

    input.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      inputType: 'insertText',
      data: text,
    }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function translateDraft() {
    if (!settings.enabled || !settings.translateSend || isSending) return;

    const footer = findComposeFooter();
    const input = findComposeInput(footer);
    if (!input) {
      console.warn('[WT] Input not found');
      return;
    }

    const text = getComposeText(input);
    if (!text) return;

    isSending = true;
    const targetLang = settings.sendTargetLang || 'en';
    const btn = document.querySelector(`.${SEND_EN_BTN_CLASS}`);
    if (btn) {
      btn.classList.add('wt-translating');
      btn.disabled = true;
      btn.textContent = '...';
    }

    try {
      const translated = await translateText(text, targetLang);

      // 设置输入框内容
      setComposeText(input, translated);
    } catch (err) {
      console.error('[WT] Draft translation failed:', err);
    } finally {
      if (btn) {
        btn.classList.remove('wt-translating');
        btn.disabled = false;
        btn.textContent = getComposeTargetLabel();
      }
      isSending = false;
    }
  }

  // ============================================================
  // Helpers
  // ============================================================
  function hashText(text) {
    let hash = 5381;
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) + hash) ^ text.charCodeAt(i);
    }
    return (hash >>> 0).toString(36);
  }

  function getComposeTargetLabel() {
    return getLangLabel(settings.sendTargetLang || 'en');
  }

  function getLangName(code) {
    const map = {
      'zh-CN': '简体中文', 'zh-TW': '繁体中文', 'en': 'English',
      'ja': '日本语', 'ko': '한국어', 'fr': 'Français', 'de': 'Deutsch',
      'es': 'Español', 'pt': 'Português', 'ru': 'Русский', 'ar': 'العربية',
      'th': 'ไทย', 'vi': 'Tiếng Việt', 'id': 'Bahasa Indonesia',
    };
    return map[code] || code;
  }

  function getLangLabel(code) {
    const map = {
      'zh-CN': '简中', 'zh-TW': '繁中', 'en': 'EN',
      'ja': '日', 'ko': '韩', 'fr': 'FR', 'de': 'DE',
      'es': 'ES', 'pt': 'PT', 'ru': 'RU', 'ar': 'AR',
      'th': '泰', 'vi': '越', 'id': '印尼',
    };
    return map[code] || code;
  }

  function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  // ============================================================
  // Start
  // ============================================================
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
