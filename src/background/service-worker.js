import { MESSAGE_TYPES } from '../shared/constants.js';
import {
  hasVault,
  setupVault,
  unlock,
  lock,
  isUnlocked,
  getEntries,
  saveEntry,
  updateEntry,
  deleteEntry,
  getMatchesForUrl,
  ensureSessionRestored,
} from '../shared/storage.js';
import { generatePassword } from '../shared/crypto.js';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'vaultpass-generate',
    title: 'VaultPass: 生成并复制密码',
    contexts: ['editable'],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'vaultpass-generate' || !tab?.id) return;
  const password = generatePassword();
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (pw) => {
      navigator.clipboard.writeText(pw);
    },
    args: [password],
  });
  chrome.tabs.sendMessage(tab.id, {
    type: 'showToast',
    message: '密码已复制到剪贴板',
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender).then(sendResponse).catch((err) => {
    sendResponse({ success: false, error: err.message });
  });
  return true;
});

async function handleMessage(message, sender) {
  await ensureSessionRestored();

  switch (message.type) {
    case MESSAGE_TYPES.HAS_VAULT:
      return { success: true, hasVault: await hasVault() };

    case MESSAGE_TYPES.SETUP_VAULT:
      await setupVault(message.password);
      return { success: true };

    case MESSAGE_TYPES.UNLOCK:
      return unlock(message.password);

    case MESSAGE_TYPES.LOCK:
      await lock();
      return { success: true };

    case MESSAGE_TYPES.IS_UNLOCKED:
      return { success: true, unlocked: isUnlocked() };

    case MESSAGE_TYPES.GET_ENTRIES:
      if (!isUnlocked()) return { success: false, error: '保险库已锁定' };
      return { success: true, entries: await getEntries() };

    case MESSAGE_TYPES.SAVE_ENTRY:
      if (!isUnlocked()) return { success: false, error: '保险库已锁定' };
      await saveEntry(message.entry);
      return { success: true };

    case MESSAGE_TYPES.UPDATE_ENTRY:
      if (!isUnlocked()) return { success: false, error: '保险库已锁定' };
      await updateEntry(message.id, message.updates);
      return { success: true };

    case MESSAGE_TYPES.DELETE_ENTRY:
      if (!isUnlocked()) return { success: false, error: '保险库已锁定' };
      await deleteEntry(message.id);
      return { success: true };

    case MESSAGE_TYPES.GENERATE_PASSWORD:
      return { success: true, password: generatePassword(message.options) };

    case MESSAGE_TYPES.GET_MATCHES: {
      if (!isUnlocked()) return { success: true, matches: [] };
      const url = message.url || sender.tab?.url;
      const matches = await getMatchesForUrl(url);
      return { success: true, matches };
    }

    default:
      return { success: false, error: '未知消息类型' };
  }
}

// Service worker 休眠后内存中的 session 会自动清除，相当于自动锁定
