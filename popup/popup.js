// WhatsApp Translator — Popup Script

document.addEventListener('DOMContentLoaded', async () => {
  // Elements
  const enabledCheck = document.getElementById('enabled');
  const targetLangSel = document.getElementById('targetLang');
  const autoTranslateCheck = document.getElementById('autoTranslate');
  const translateSendCheck = document.getElementById('translateSend');
  const sendTargetLangSel = document.getElementById('sendTargetLang');
  const sendTargetLangRow = document.getElementById('sendTargetLangRow');
  const saveBtn = document.getElementById('saveBtn');
  const statusEl = document.getElementById('status');

  // Load saved settings
  let settings = {};
  try {
    const data = await chrome.storage.local.get('settings');
    settings = data.settings || {};
  } catch (_) { /* use defaults */ }

  // Apply to UI
  enabledCheck.checked = settings.enabled === true;
  targetLangSel.value = settings.targetLang || 'zh-CN';
  sendTargetLangSel.value = settings.sendTargetLang || 'en';
  autoTranslateCheck.checked = settings.autoTranslate === true;
  translateSendCheck.checked = settings.translateSend === true;

  // Show/hide input translation language based on translateSend
  function updateSendTargetVisibility() {
    sendTargetLangRow.style.display = translateSendCheck.checked ? '' : 'none';
  }
  translateSendCheck.addEventListener('change', updateSendTargetVisibility);
  updateSendTargetVisibility();

  // Save
  saveBtn.addEventListener('click', async () => {
    const newSettings = {
      enabled: enabledCheck.checked,
      targetLang: targetLangSel.value,
      sendTargetLang: sendTargetLangSel.value,
      autoTranslate: autoTranslateCheck.checked,
      translateSend: translateSendCheck.checked,
    };

    try {
      await chrome.storage.local.set({ settings: newSettings });
      settings = newSettings;

      // Notify active WhatsApp tabs to refresh
      const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
      for (const tab of tabs) {
        chrome.tabs.sendMessage(tab.id, {
          type: 'retranslate',
          targetLang: newSettings.targetLang,
        }).catch(() => { /* tab may not have content script loaded */ });
      }

      statusEl.textContent = '已保存 ✓';
      setTimeout(() => { statusEl.textContent = ''; }, 2000);
    } catch (err) {
      statusEl.textContent = '保存失败';
      console.error(err);
    }
  });
});
