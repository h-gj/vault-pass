import {
  STORAGE_KEYS,
  SESSION_TIMEOUT_MS,
} from './constants.js';
import {
  encryptData,
  decryptData,
  setupVaultCrypto,
  verifyPassword,
  createEntry,
  generateSalt,
} from './crypto.js';

let sessionKey = null;
let sessionExpiry = null;
let cachedEntries = null;

const sessionRestorePromise = restoreSessionFromStorage();

async function restoreSessionFromStorage() {
  try {
    const data = await chrome.storage.session.get(STORAGE_KEYS.SESSION);
    const session = data[STORAGE_KEYS.SESSION];
    if (session?.masterPassword && session.expiry > Date.now()) {
      sessionKey = session.masterPassword;
      sessionExpiry = session.expiry;
    }
  } catch {
    // chrome.storage.session 不可用时忽略
  }
}

export async function ensureSessionRestored() {
  await sessionRestorePromise;
}

async function persistSessionToStorage() {
  if (!sessionKey || !sessionExpiry) return;
  try {
    await chrome.storage.session.set({
      [STORAGE_KEYS.SESSION]: {
        masterPassword: sessionKey,
        expiry: sessionExpiry,
      },
    });
  } catch {
    // 忽略 session 存储失败
  }
}

async function clearSessionFromStorage() {
  try {
    await chrome.storage.session.remove(STORAGE_KEYS.SESSION);
  } catch {
    // 忽略
  }
}

function isSessionValid() {
  return sessionKey !== null && sessionExpiry !== null && Date.now() < sessionExpiry;
}

function refreshSession() {
  if (sessionKey) {
    sessionExpiry = Date.now() + SESSION_TIMEOUT_MS;
    persistSessionToStorage();
  }
}

function activateSession(password) {
  sessionKey = password;
  sessionExpiry = Date.now() + SESSION_TIMEOUT_MS;
  persistSessionToStorage();
}

export function isUnlocked() {
  return isSessionValid();
}

export async function lock() {
  sessionKey = null;
  sessionExpiry = null;
  cachedEntries = null;
  await clearSessionFromStorage();
}

export async function hasVault() {
  await ensureSessionRestored();
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.ENCRYPTED_VAULT,
    STORAGE_KEYS.SALT,
  ]);
  return !!(data[STORAGE_KEYS.ENCRYPTED_VAULT] && data[STORAGE_KEYS.SALT]);
}

async function loadStorageData() {
  return chrome.storage.local.get([
    STORAGE_KEYS.ENCRYPTED_VAULT,
    STORAGE_KEYS.SALT,
    STORAGE_KEYS.VERIFIER,
  ]);
}

async function saveVault(entries, password) {
  const data = await loadStorageData();
  const salt = data[STORAGE_KEYS.SALT];
  const encrypted = await encryptData({ entries }, password, salt);
  await chrome.storage.local.set({
    [STORAGE_KEYS.ENCRYPTED_VAULT]: encrypted,
  });
  cachedEntries = entries;
}

export async function setupVault(password) {
  const salt = await generateSalt();
  const { verifier, encrypted } = await setupVaultCrypto(password, salt);

  await chrome.storage.local.set({
    [STORAGE_KEYS.SALT]: salt,
    [STORAGE_KEYS.VERIFIER]: verifier,
    [STORAGE_KEYS.ENCRYPTED_VAULT]: encrypted,
  });

  activateSession(password);
  cachedEntries = [];
  return true;
}

export async function unlock(password) {
  const data = await loadStorageData();
  const salt = data[STORAGE_KEYS.SALT];
  const verifier = data[STORAGE_KEYS.VERIFIER];
  const encrypted = data[STORAGE_KEYS.ENCRYPTED_VAULT];

  if (!salt || !encrypted) return { success: false, error: '保险库尚未初始化' };

  const valid = await verifyPassword(password, salt, verifier);
  if (!valid) return { success: false, error: '主密码错误' };

  try {
    const vault = await decryptData(encrypted, password, salt);
    activateSession(password);
    cachedEntries = vault.entries || [];
    return { success: true };
  } catch {
    return { success: false, error: '解密失败，数据可能已损坏' };
  }
}

async function ensureEntries() {
  await ensureSessionRestored();
  if (!isSessionValid()) throw new Error('保险库已锁定');
  if (cachedEntries) {
    refreshSession();
    return cachedEntries;
  }

  const data = await loadStorageData();
  const vault = await decryptData(
    data[STORAGE_KEYS.ENCRYPTED_VAULT],
    sessionKey,
    data[STORAGE_KEYS.SALT]
  );
  cachedEntries = vault.entries || [];
  refreshSession();
  return cachedEntries;
}

export async function getEntries() {
  return ensureEntries();
}

function normalizeHostname(url) {
  try {
    const hostname = new URL(url.startsWith('http') ? url : `https://${url}`).hostname.toLowerCase();
    return hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export { normalizeHostname };

export async function saveEntry(entryData) {
  const entries = await ensureEntries();
  const entryHost = normalizeHostname(entryData.url);
  const existing = entries.find(
    (e) => normalizeHostname(e.url) === entryHost && e.username === entryData.username
  );

  if (existing) {
    existing.password = entryData.password;
    existing.title = entryData.title || existing.title;
    existing.url = entryData.url || existing.url;
    existing.notes = entryData.notes ?? existing.notes;
    existing.updatedAt = Date.now();
  } else {
    entries.push(createEntry(entryData));
  }

  await saveVault(entries, sessionKey);
  return entries;
}

export async function updateEntry(id, updates) {
  const entries = await ensureEntries();
  const idx = entries.findIndex((e) => e.id === id);
  if (idx === -1) throw new Error('条目不存在');

  const merged = { ...entries[idx], ...updates };
  const entryHost = normalizeHostname(merged.url);
  const conflict = entries.find(
    (e, i) => i !== idx
      && normalizeHostname(e.url) === entryHost
      && e.username === merged.username
  );
  if (conflict) throw new Error('该网站已存在相同账号');

  entries[idx] = {
    ...merged,
    updatedAt: Date.now(),
  };
  await saveVault(entries, sessionKey);
  return entries;
}

export async function deleteEntry(id) {
  const entries = await ensureEntries();
  const filtered = entries.filter((e) => e.id !== id);
  await saveVault(filtered, sessionKey);
  return filtered;
}

export async function getMatchesForUrl(pageUrl) {
  const entries = await ensureEntries();
  const pageHost = normalizeHostname(pageUrl);
  if (!pageHost) return [];

  return entries
    .filter((e) => {
      if (!e.url) return false;
      const entryHost = normalizeHostname(e.url);
      if (!entryHost) return false;
      return entryHost === pageHost
        || pageHost.endsWith('.' + entryHost)
        || entryHost.endsWith('.' + pageHost);
    })
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
