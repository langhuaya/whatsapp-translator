// WhatsApp Translator — Background Service Worker

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get('settings', (data) => {
    if (!data.settings) {
      chrome.storage.local.set({
        settings: {
          enabled: false,
          targetLang: 'zh-CN',
          sendTargetLang: 'en',
          autoTranslate: false,
          translateSend: false,
        },
      });
    }
  });
});

const translateCache = new Map();
const pendingRequests = new Map();
const MAX_CACHE = 500;
const TRANSLATE_TIMEOUT_MS = 10000;

// Handle messages from content script / popup
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'getSettings') {
    chrome.storage.local.get('settings', (data) => {
      sendResponse(data.settings || {});
    });
    return true; // async response
  }

  if (msg.type === 'translate') {
    translateText(msg.text, msg.targetLang)
      .then((translated) => sendResponse({ ok: true, translated }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true; // async response
  }
});

async function translateText(text, targetLang = 'zh-CN') {
  if (!text?.trim()) return '';

  const key = `${targetLang}::${text}`;
  if (translateCache.has(key)) return translateCache.get(key);
  if (pendingRequests.has(key)) return pendingRequests.get(key);

  const promise = doTranslate(text, targetLang);
  pendingRequests.set(key, promise);

  try {
    const result = await promise;
    if (translateCache.size >= MAX_CACHE) {
      const first = translateCache.keys().next().value;
      translateCache.delete(first);
    }
    translateCache.set(key, result);
    return result;
  } finally {
    pendingRequests.delete(key);
  }
}

async function doTranslate(text, targetLang, retries = 2) {
  const url =
    'https://translate.googleapis.com/translate_a/single' +
    '?client=gtx&sl=auto' +
    `&tl=${encodeURIComponent(targetLang)}` +
    `&dt=t&q=${encodeURIComponent(text)}`;

  for (let i = 0; i <= retries; i++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TRANSLATE_TIMEOUT_MS);

    try {
      const resp = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

      const data = await resp.json();
      if (data?.[0] && Array.isArray(data[0])) {
        return data[0]
          .filter(item => item?.[0])
          .map(item => item[0])
          .join('');
      }
      throw new Error('Bad response format');
    } catch (err) {
      if (i === retries) {
        console.error('[WT] Translation failed:', err.message);
        throw err;
      }
      await sleep(500 * (i + 1));
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Translation failed');
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
