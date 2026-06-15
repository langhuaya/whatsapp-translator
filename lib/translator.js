// WhatsApp Translator — Translation Service
// Uses Google Translate free internal API

const Translator = (() => {
  const cache = new Map();
  const MAX_CACHE = 500;
  const PENDING = new Map(); // deduplicate in-flight requests

  async function translate(text, targetLang = 'zh-CN') {
    if (!text || !text.trim()) return '';

    const key = `${targetLang}::${text}`;
    if (cache.has(key)) return cache.get(key);
    if (PENDING.has(key)) return PENDING.get(key);

    const promise = doTranslate(text, targetLang);
    PENDING.set(key, promise);

    try {
      const result = await promise;
      // LRU-style eviction
      if (cache.size >= MAX_CACHE) {
        const first = cache.keys().next().value;
        cache.delete(first);
      }
      cache.set(key, result);
      return result;
    } finally {
      PENDING.delete(key);
    }
  }

  async function doTranslate(text, targetLang, retries = 2) {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;

    for (let i = 0; i <= retries; i++) {
      try {
        const resp = await fetch(url, {
          method: 'GET',
          headers: { 'Accept': 'application/json' },
        });

        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

        const data = await resp.json();

        // Google Translate response format: [[["translated", "original", ...], ...], ...]
        if (data && data[0] && Array.isArray(data[0])) {
          const parts = data[0]
            .filter(item => item && item[0])
            .map(item => item[0]);
          return parts.join('');
        }

        throw new Error('Unexpected response format');
      } catch (err) {
        if (i === retries) {
          console.error('[WhatsApp Translator] Translation failed:', err.message);
          return text; // fallback: return original text
        }
        // Exponential backoff
        await new Promise(r => setTimeout(r, 500 * (i + 1)));
      }
    }
  }

  function clearCache() {
    cache.clear();
  }

  return { translate, clearCache };
})();

// Export for use in both content script and background
if (typeof module !== 'undefined' && module.exports) {
  module.exports = Translator;
}
