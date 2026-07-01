const MESSAGE_TYPES = {
  UNLOCK: 'unlock',
  LOCK: 'lock',
  IS_UNLOCKED: 'isUnlocked',
  SAVE_ENTRY: 'saveEntry',
  GET_MATCHES: 'getMatches',
  GENERATE_PASSWORD: 'generatePassword',
};

const fieldIcons = new WeakMap();
const PENDING_SAVE_KEY = 'vaultpassPendingSave';
const PROMPT_COOLDOWN_MS = 5000;
const PENDING_SAVE_TTL_MS = 30000;

let lastPromptKey = '';
let lastPromptTime = 0;
let lastKnownCreds = null;

function sendMessage(type, data = {}) {
  return chrome.runtime.sendMessage({ type, ...data });
}

function showToast(message) {
  const existing = document.querySelector('.vaultpass-toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.className = 'vaultpass-toast';
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTextLikeInput(field) {
  const type = (field.type || 'text').toLowerCase();
  return ['text', 'email', 'tel', 'number', 'search', 'url'].includes(type);
}

function isVisibleInput(field) {
  if (!field?.isConnected || field.disabled) return false;
  const style = getComputedStyle(field);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = field.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getFieldHints(field) {
  return [
    field.name,
    field.id,
    field.placeholder,
    field.getAttribute('aria-label'),
    field.autocomplete,
    field.className,
  ].filter(Boolean).join(' ').toLowerCase();
}

function isLikelyUsernameField(field) {
  const hints = getFieldHints(field);
  return /user|email|login|account|phone|mobile|tel|member|uname|账号|手机|邮箱|用户名|账户/.test(hints)
    || field.type === 'email'
    || field.type === 'tel'
    || field.autocomplete === 'username'
    || field.autocomplete === 'email';
}

function hasTextInputBesidesPassword(container, passwordField) {
  return [...container.querySelectorAll('input')].some(
    (input) => input !== passwordField && isTextLikeInput(input) && isVisibleInput(input)
  );
}

function findLoginContainer(passwordField) {
  let el = passwordField.parentElement;
  while (el && el !== document.body) {
    if (el.tagName === 'FORM') return el;
    const marker = `${el.className} ${el.id}`;
    if (/login|signin|sign-in|auth|account|member|passport|icgoo/i.test(marker)) return el;
    if (hasTextInputBesidesPassword(el, passwordField)) return el;
    el = el.parentElement;
  }
  return passwordField.closest('form') || document.body;
}

function findLoginFields() {
  const passwordFields = document.querySelectorAll(
    'input[type="password"]:not([disabled])'
  );
  const forms = [];

  passwordFields.forEach((passwordField) => {
    if (!isVisibleInput(passwordField)) return;
    const container = findLoginContainer(passwordField);
    const usernameField = findUsernameField(passwordField, container);
    forms.push({ container, usernameField, passwordField });
  });

  return forms;
}

function findBySelectors(container, passwordField) {
  const selectors = [
    'input[autocomplete="username"]',
    'input[autocomplete="email"]',
    'input[type="email"]',
    'input[type="tel"]',
    'input[name*="user" i]',
    'input[name*="email" i]',
    'input[name*="login" i]',
    'input[name*="account" i]',
    'input[name*="mobile" i]',
    'input[name*="phone" i]',
    'input[name*="member" i]',
    'input[name*="uname" i]',
    'input[id*="user" i]',
    'input[id*="email" i]',
    'input[id*="login" i]',
    'input[id*="account" i]',
    'input[id*="mobile" i]',
    'input[id*="phone" i]',
    'input[placeholder*="账号" i]',
    'input[placeholder*="手机" i]',
    'input[placeholder*="邮箱" i]',
    'input[placeholder*="用户名" i]',
    'input[type="text"]',
    'input[type="number"]',
    'input:not([type="password"]):not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"]):not([type="file"])',
  ];

  for (const sel of selectors) {
    for (const field of container.querySelectorAll(sel)) {
      if (field !== passwordField && isTextLikeInput(field) && isVisibleInput(field)) {
        return field;
      }
    }
  }
  return null;
}

function findByDocumentOrder(container, passwordField) {
  const inputs = [...container.querySelectorAll('input')].filter(isVisibleInput);
  const pwdIdx = inputs.indexOf(passwordField);
  if (pwdIdx <= 0) return null;

  let fallback = null;
  for (let i = pwdIdx - 1; i >= 0; i--) {
    const field = inputs[i];
    if (!isTextLikeInput(field) || field.type === 'password') continue;
    if (isLikelyUsernameField(field)) return field;
    if (!fallback) fallback = field;
  }
  return fallback;
}

function isNearField(a, b) {
  const containerA = findLoginContainer(a);
  const containerB = findLoginContainer(b);
  return containerA === containerB
    || containerA.contains(b)
    || containerB.contains(a);
}

function findUsernameField(passwordField, container = null) {
  if (!passwordField?.isConnected) return null;

  const searchRoot = container || findLoginContainer(passwordField);

  const fromSelectors = findBySelectors(searchRoot, passwordField);
  if (fromSelectors) return fromSelectors;

  const fromOrder = findByDocumentOrder(searchRoot, passwordField);
  if (fromOrder) return fromOrder;

  if (searchRoot !== document.body) {
    const fromDoc = findByDocumentOrder(document.body, passwordField);
    if (fromDoc && isNearField(fromDoc, passwordField)) return fromDoc;
  }

  return null;
}

function setFieldValue(field, value) {
  if (!field || !field.isConnected) return false;

  field.focus();

  const proto = field instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

  if (setter) {
    setter.call(field, value);
  } else {
    field.value = value;
  }

  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new InputEvent('input', {
    bubbles: true,
    cancelable: true,
    inputType: 'insertReplacementText',
    data: value,
  }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

async function fillCredentials(usernameField, passwordField, entry) {
  let filled = false;

  if (!usernameField?.isConnected || !entry.username) {
    usernameField = findUsernameField(passwordField) || usernameField;
  }

  if (usernameField?.isConnected && entry.username) {
    filled = setFieldValue(usernameField, entry.username) || filled;
    usernameField.dispatchEvent(new Event('blur', { bubbles: true }));
    await delay(80);
  }
  if (passwordField?.isConnected && entry.password) {
    filled = setFieldValue(passwordField, entry.password) || filled;
  }
  return filled;
}

function removeFillIcon(field) {
  const record = fieldIcons.get(field);
  if (record) {
    record.icon?.remove();
    fieldIcons.delete(field);
  }
  delete field.dataset.vaultpassIcon;
}

function cleanupOrphanIcons() {
  document.querySelectorAll('.vaultpass-fill-icon').forEach((icon) => {
    if (!icon.isConnected) icon.remove();
  });
}

function positionIcon(icon, field) {
  if (!field.isConnected) {
    icon.remove();
    return;
  }
  const rect = field.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    icon.style.display = 'none';
    return;
  }
  icon.style.display = 'flex';
  icon.style.top = `${rect.top + (rect.height - 24) / 2}px`;
  icon.style.left = `${rect.right + 4}px`;
}

function createFillIcon(passwordField, usernameField, matches) {
  if (passwordField.dataset.vaultpassIcon) {
    const existing = fieldIcons.get(passwordField);
    if (existing?.isConnected) {
      positionIcon(existing.icon, passwordField);
      updateFillBadge(existing.icon, matches.length);
      existing.matches = matches;
      return;
    }
    removeFillIcon(passwordField);
  }

  const icon = document.createElement('div');
  icon.className = 'vaultpass-fill-icon';
  icon.innerHTML = `<svg viewBox="0 0 24 24"><path d="M12 17c-1.1 0-2-.9-2-2V9c0-1.1.9-2 2-2s2 .9 2 2v6c0 1.1-.9 2-2 2zm6-2V9c0-3.3-2.7-6-6-6S6 5.7 6 9v6H4v2h16v-2h-2z"/></svg>`;
  icon.title = matches.length > 1 ? `VaultPass：选择账号（${matches.length} 个）` : 'VaultPass 自动填充';

  updateFillBadge(icon, matches.length);

  passwordField.dataset.vaultpassIcon = 'true';
  fieldIcons.set(passwordField, { icon, matches });

  const handleFill = async (e) => {
    e.preventDefault();
    e.stopPropagation();

    const { unlocked } = await sendMessage(MESSAGE_TYPES.IS_UNLOCKED);
    if (!unlocked) {
      showToast('请先解锁 VaultPass 保险库');
      return;
    }

    const { matches: freshMatches } = await sendMessage(MESSAGE_TYPES.GET_MATCHES, {
      url: window.location.href,
    });
    if (!freshMatches?.length) {
      showToast('未找到匹配的登录信息');
      return;
    }

    const livePasswordField = passwordField.isConnected
      ? passwordField
      : findLoginFields()[0]?.passwordField;
    if (!livePasswordField) {
      showToast('密码框已失效，请刷新页面');
      return;
    }
    const liveUsernameField = findUsernameField(livePasswordField);

    if (freshMatches.length === 1) {
      const ok = await fillCredentials(liveUsernameField, livePasswordField, freshMatches[0]);
      showToast(ok ? '已自动填充' : '填充失败，请手动输入');
    } else {
      showAutofillDropdown(icon, freshMatches, liveUsernameField, livePasswordField);
    }
  };

  icon.addEventListener('mousedown', (e) => e.preventDefault());
  icon.addEventListener('click', handleFill);

  document.body.appendChild(icon);
  positionIcon(icon, passwordField);

  const reposition = () => positionIcon(icon, passwordField);
  window.addEventListener('scroll', reposition, true);
  window.addEventListener('resize', reposition);
}

function updateFillBadge(icon, count) {
  icon.querySelector('.vaultpass-badge')?.remove();
  if (count <= 1) return;
  const badge = document.createElement('span');
  badge.className = 'vaultpass-badge';
  badge.textContent = String(count);
  icon.appendChild(badge);
}

function showAutofillDropdown(icon, matches, usernameField, passwordField) {
  document.querySelectorAll('.vaultpass-autofill-dropdown').forEach((el) => el.remove());

  const dropdown = document.createElement('div');
  dropdown.className = 'vaultpass-autofill-dropdown';

  const rect = icon.getBoundingClientRect();
  dropdown.style.top = `${rect.bottom + 4}px`;
  dropdown.style.left = `${Math.max(8, rect.left - 80)}px`;

  const header = document.createElement('div');
  header.className = 'vaultpass-autofill-header';
  header.textContent = `选择账号（${matches.length} 个）`;
  dropdown.appendChild(header);

  matches.forEach((entry) => {
    const item = document.createElement('div');
    item.className = 'vaultpass-autofill-item';
    const notesHtml = entry.notes
      ? `<div class="notes">${escapeHtml(entry.notes)}</div>`
      : '';
    item.innerHTML = `
      <div class="username">${escapeHtml(entry.username || '（无用户名）')}</div>
      ${notesHtml}
    `;
    item.addEventListener('mousedown', (e) => e.preventDefault());
    item.addEventListener('click', async (e) => {
      e.stopPropagation();
      const ok = await fillCredentials(usernameField, passwordField, entry);
      dropdown.remove();
      showToast(ok ? `已填充：${entry.username || '账号'}` : '填充失败，请手动输入');
    });
    dropdown.appendChild(item);
  });

  document.body.appendChild(dropdown);

  const closeHandler = (e) => {
    if (!dropdown.contains(e.target) && !icon.contains(e.target)) {
      dropdown.remove();
      document.removeEventListener('mousedown', closeHandler);
    }
  };
  setTimeout(() => document.addEventListener('mousedown', closeHandler), 0);
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

async function setupAutofill() {
  cleanupOrphanIcons();

  const { unlocked } = await sendMessage(MESSAGE_TYPES.IS_UNLOCKED);
  if (!unlocked) return;

  const loginForms = findLoginFields();
  if (loginForms.length === 0) return;

  const { matches } = await sendMessage(MESSAGE_TYPES.GET_MATCHES, {
    url: window.location.href,
  });
  if (!matches?.length) return;

  loginForms.forEach(({ usernameField, passwordField }) => {
    createFillIcon(passwordField, usernameField, matches);
  });
}

function showSaveBanner(creds) {
  if (document.querySelector('.vaultpass-save-banner')) return;

  const { username, password, url, title } = creds;
  const accountLabel = username || '（无用户名）';

  const banner = document.createElement('div');
  banner.className = 'vaultpass-save-banner';
  banner.innerHTML = `
    <span class="vaultpass-save-text">🔐 保存 <strong>${escapeHtml(accountLabel)}</strong> 在 ${escapeHtml(title || new URL(url).hostname)} 的登录信息？</span>
    <button class="primary" data-action="save">保存</button>
    <button data-action="dismiss">暂不</button>
  `;

  banner.querySelector('[data-action="save"]').addEventListener('click', async () => {
    const result = await sendMessage(MESSAGE_TYPES.SAVE_ENTRY, {
      entry: { url, username, password, title: title || new URL(url).hostname },
    });
    banner.remove();
    await clearPendingSave();
    if (result?.success) {
      showToast('登录信息已保存');
    } else {
      showToast(result?.error || '保存失败，请先解锁 VaultPass');
    }
  });

  banner.querySelector('[data-action="dismiss"]').addEventListener('click', async () => {
    banner.remove();
    await clearPendingSave();
  });

  document.body.prepend(banner);
}

function getInputValue(field) {
  if (!field) return '';
  return (field.value || field.getAttribute('value') || '').trim();
}

function findLoginZone(passwordField) {
  let el = passwordField?.parentElement;
  let zone = el || document.body;
  for (let i = 0; i < 10 && el; i++) {
    if (!el || el === document.body) break;
    zone = el;
    const marker = `${el.className} ${el.id}`;
    if (/login|sign|auth|member|passport|icgoo|account|form|modal|dialog/i.test(marker)) break;
    el = el.parentElement;
  }
  return zone;
}

function extractCredentialsFromDom() {
  const loginFields = findLoginFields();
  if (!loginFields.length) return null;

  const { passwordField, usernameField } = loginFields[0];
  const password = getInputValue(passwordField);
  if (!password) return null;

  const username = getInputValue(usernameField);
  return {
    username,
    password,
    url: window.location.href,
    title: window.location.hostname,
  };
}

function extractCredentials() {
  const creds = extractCredentialsFromDom();
  if (creds?.password) {
    lastKnownCreds = { ...creds, capturedAt: Date.now() };
    return creds;
  }
  if (lastKnownCreds?.password && Date.now() - lastKnownCreds.capturedAt < 60000) {
    return lastKnownCreds;
  }
  return null;
}

function rememberCredentialsFromInputs() {
  const creds = extractCredentialsFromDom();
  if (creds?.password) {
    lastKnownCreds = { ...creds, capturedAt: Date.now() };
  }
}

function credentialsKey(creds) {
  return `${creds.url}|${creds.username}|${creds.password}`;
}

function isLoginTrigger(target) {
  if (!target) return false;
  if (target.closest('input, textarea, select')) return false;

  const creds = extractCredentials();
  if (!creds?.password) return false;

  const loginFields = findLoginFields();
  if (!loginFields.length) return false;

  const zone = findLoginZone(loginFields[0].passwordField);
  const el = target.closest(
    'button, a, input[type="submit"], div, span, p, li, label, [role="button"], [onclick], [class*="btn"], [class*="login"]'
  );
  if (!el || !zone.contains(el)) return false;

  const text = [
    el.textContent,
    el.value,
    el.getAttribute('aria-label'),
    el.title,
    el.className,
    el.id,
    el.name,
  ].join(' ').toLowerCase();

  if (el.type === 'submit') return true;
  if (/登录|登入|登錄|立即登录|login|sign.?in|signin|submit|确.?认|確認|进入|提交/.test(text)) return true;
  if (el.tagName === 'BUTTON' || el.tagName === 'A') return true;
  if (/btn|button|submit|login/i.test(`${el.className} ${el.id}`)) return true;

  const style = getComputedStyle(el);
  return style.cursor === 'pointer';
}

function getRedirectHosts(fromUrl) {
  try {
    const redirect = new URL(fromUrl).searchParams.get('redirect_uri');
    if (redirect) return [new URL(redirect).hostname.replace(/^www\./, '')];
  } catch {
    // 忽略
  }
  return [];
}

async function storePendingSave(creds) {
  try {
    await chrome.storage.session.set({
      [PENDING_SAVE_KEY]: {
        ...creds,
        timestamp: Date.now(),
        fromUrl: window.location.href,
      },
    });
  } catch {
    // 忽略
  }
}

async function clearPendingSave() {
  try {
    await chrome.storage.session.remove(PENDING_SAVE_KEY);
  } catch {
    // 忽略
  }
}

async function promptSaveIfNeeded(creds) {
  if (!creds?.password) return;

  const key = credentialsKey(creds);
  if (key === lastPromptKey && Date.now() - lastPromptTime < PROMPT_COOLDOWN_MS) return;
  lastPromptKey = key;
  lastPromptTime = Date.now();

  showSaveBanner(creds);

  try {
    const { unlocked } = await sendMessage(MESSAGE_TYPES.IS_UNLOCKED);
    if (!unlocked) {
      const banner = document.querySelector('.vaultpass-save-banner');
      const textEl = banner?.querySelector('.vaultpass-save-text');
      if (textEl) {
        textEl.textContent = '🔐 请先点击扩展图标解锁 VaultPass，再回来点击保存';
      }
      return;
    }

    const { matches } = await sendMessage(MESSAGE_TYPES.GET_MATCHES, { url: creds.url });
    const alreadySaved = matches?.some(
      (m) => m.username === creds.username && m.password === creds.password
    );
    if (alreadySaved) {
      document.querySelector('.vaultpass-save-banner')?.remove();
      await clearPendingSave();
    }
  } catch {
    // 保留横幅
  }
}

function onLoginAttempt() {
  rememberCredentialsFromInputs();
  const creds = extractCredentials();
  if (!creds) return;

  storePendingSave(creds);
  promptSaveIfNeeded(creds);
}

function setupNetworkLoginDetection() {
  if (document.documentElement.dataset.vaultpassNetHook) return;
  document.documentElement.dataset.vaultpassNetHook = '1';

  document.addEventListener('vaultpass-login-attempt', () => {
    onLoginAttempt();
  });

  const script = document.createElement('script');
  script.textContent = `
    (function () {
      if (window.__vaultpassNetHook) return;
      window.__vaultpassNetHook = true;
      var pattern = /login|signin|sign-in|auth|passport|member|oauth|token/i;
      function notify(url) {
        if (pattern.test(String(url || ''))) {
          document.dispatchEvent(new CustomEvent('vaultpass-login-attempt'));
        }
      }
      var origFetch = window.fetch;
      if (typeof origFetch === 'function') {
        window.fetch = function () {
          notify(arguments[0] && (arguments[0].url || arguments[0]));
          return origFetch.apply(this, arguments);
        };
      }
      var origOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (_method, url) {
        this.__vaultpassUrl = url;
        return origOpen.apply(this, arguments);
      };
      var origSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.send = function () {
        notify(this.__vaultpassUrl);
        return origSend.apply(this, arguments);
      };
    })();
  `;
  (document.head || document.documentElement).appendChild(script);
  script.remove();
}

function hostsRelated(hostA, hostB) {
  const a = hostA.toLowerCase().replace(/^www\./, '');
  const b = hostB.toLowerCase().replace(/^www\./, '');
  if (a === b) return true;
  return a.endsWith('.' + b) || b.endsWith('.' + a);
}

async function checkPendingSave() {
  try {
    const data = await chrome.storage.session.get(PENDING_SAVE_KEY);
    const pending = data[PENDING_SAVE_KEY];
    if (!pending) return;

    if (Date.now() - pending.timestamp > PENDING_SAVE_TTL_MS) {
      await clearPendingSave();
      return;
    }

    const fromHost = new URL(pending.fromUrl).hostname.replace(/^www\./, '');
    const currentHost = window.location.hostname.replace(/^www\./, '');
    const isRecent = Date.now() - pending.timestamp < 60000;
    const sameOrRelated = hostsRelated(fromHost, currentHost)
      || pending.fromUrl === window.location.href;
    const redirectMatch = getRedirectHosts(pending.fromUrl).some(
      (h) => hostsRelated(h, currentHost)
    );

    // OAuth 跳转（如 member.ic.net.cn → icgoo.net）60 秒内提示
    if (!isRecent && !sameOrRelated && !redirectMatch) {
      await clearPendingSave();
      return;
    }

    await clearPendingSave();
    await promptSaveIfNeeded(pending);
  } catch {
    // 忽略
  }
}

function setupSaveDetection() {
  document.addEventListener('input', (e) => {
    if (e.target?.tagName === 'INPUT') rememberCredentialsFromInputs();
  }, true);

  document.addEventListener('change', (e) => {
    if (e.target?.tagName === 'INPUT') rememberCredentialsFromInputs();
  }, true);

  setupNetworkLoginDetection();

  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (form.tagName !== 'FORM') return;
    if (!form.querySelector('input[type="password"]')) return;
    onLoginAttempt();
  }, true);

  const handleLoginInteraction = (e) => {
    if (!isLoginTrigger(e.target)) return;
    onLoginAttempt();
  };

  document.addEventListener('mousedown', handleLoginInteraction, true);
  document.addEventListener('click', handleLoginInteraction, true);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const target = e.target;
    if (!target || target.tagName !== 'INPUT') return;
    if (target.type === 'password') {
      onLoginAttempt();
      return;
    }
    if (findLoginFields().some(({ usernameField }) => usernameField === target)) {
      onLoginAttempt();
    }
  }, true);
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'showToast') {
    showToast(message.message);
  }
});

let autofillTimer = null;
function scheduleAutofill() {
  clearTimeout(autofillTimer);
  autofillTimer = setTimeout(setupAutofill, 300);
}

function init() {
  setupSaveDetection();

  const startObservers = () => {
    setupAutofill();
    checkPendingSave();
    const observer = new MutationObserver(scheduleAutofill);
    observer.observe(document.body, { childList: true, subtree: true });
  };

  if (document.body) {
    startObservers();
  } else {
    document.addEventListener('DOMContentLoaded', startObservers);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
