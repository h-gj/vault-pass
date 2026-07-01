const MSG = {
  HAS_VAULT: 'hasVault',
  SETUP_VAULT: 'setupVault',
  UNLOCK: 'unlock',
  LOCK: 'lock',
  IS_UNLOCKED: 'isUnlocked',
  GET_ENTRIES: 'getEntries',
  SAVE_ENTRY: 'saveEntry',
  UPDATE_ENTRY: 'updateEntry',
  DELETE_ENTRY: 'deleteEntry',
  GENERATE_PASSWORD: 'generatePassword',
};

async function send(type, data = {}) {
  try {
    const response = await chrome.runtime.sendMessage({ type, ...data });
    if (!response) {
      throw new Error('扩展后台无响应，请在 chrome://extensions 刷新扩展');
    }
    return response;
  } catch (err) {
    console.error('VaultPass message error:', err);
    throw err;
  }
}

const views = {
  setup: document.getElementById('setup-view'),
  unlock: document.getElementById('unlock-view'),
  vault: document.getElementById('vault-view'),
  entryForm: document.getElementById('entry-form-view'),
};

function showView(name) {
  Object.values(views).forEach((v) => v.classList.add('hidden'));
  views[name].classList.remove('hidden');
}

let allEntries = [];

function normalizeHostname(url) {
  try {
    const hostname = new URL(url.startsWith('http') ? url : `https://${url}`).hostname.toLowerCase();
    return hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function groupEntriesBySite(entries) {
  const groups = new Map();

  entries.forEach((entry) => {
    const host = normalizeHostname(entry.url) || entry.title || '未命名';
    if (!groups.has(host)) {
      groups.set(host, {
        hostname: host,
        title: entry.title || host,
        url: entry.url,
        accounts: [],
      });
    }
    const group = groups.get(host);
    group.accounts.push(entry);
    if (!group.url && entry.url) group.url = entry.url;
    if (entry.title && group.title === host) group.title = entry.title;
  });

  return [...groups.values()]
    .map((g) => ({
      ...g,
      accounts: g.accounts.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
    }))
    .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
}

async function init() {
  try {
    const { hasVault: vaultExists } = await send(MSG.HAS_VAULT);
    if (!vaultExists) {
      showView('setup');
      return;
    }

    const { unlocked } = await send(MSG.IS_UNLOCKED);
    if (unlocked) {
      await loadVault();
    } else {
      showView('unlock');
    }
  } catch (err) {
    alert(err.message || '扩展加载失败');
  }
}

document.getElementById('setup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = document.getElementById('setup-password').value;
  const confirm = document.getElementById('setup-confirm').value;
  if (pw !== confirm) {
    alert('两次输入的密码不一致');
    return;
  }
  if (pw.length < 8) {
    alert('主密码至少需要 8 位');
    return;
  }
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  btn.textContent = '创建中...';
  try {
    const result = await send(MSG.SETUP_VAULT, { password: pw });
    if (!result?.success) {
      alert(result?.error || '创建失败，请重试');
      return;
    }
    await loadVault();
  } catch (err) {
    alert(err.message || '创建失败，请重试');
  } finally {
    btn.disabled = false;
    btn.textContent = '创建保险库';
  }
});

document.getElementById('unlock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = document.getElementById('unlock-password').value;
  const result = await send(MSG.UNLOCK, { password: pw });
  const errEl = document.getElementById('unlock-error');
  if (result.success) {
    errEl.classList.add('hidden');
    await loadVault();
  } else {
    errEl.textContent = result.error;
    errEl.classList.remove('hidden');
  }
});

document.getElementById('btn-lock').addEventListener('click', async () => {
  await send(MSG.LOCK);
  showView('unlock');
  document.getElementById('unlock-password').value = '';
});

async function loadVault() {
  const { entries } = await send(MSG.GET_ENTRIES);
  allEntries = entries || [];
  renderEntries(allEntries);
  showView('vault');
}

function renderEntries(entries) {
  const list = document.getElementById('entries-list');
  const empty = document.getElementById('empty-state');
  list.innerHTML = '';

  if (entries.length === 0) {
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  const groups = groupEntriesBySite(entries);

  groups.forEach((group) => {
    const siteEl = document.createElement('div');
    siteEl.className = 'site-group';

    const header = document.createElement('div');
    header.className = 'site-header';
    header.innerHTML = `
      <div class="site-header-left">
        <span class="site-icon">🌐</span>
        <div class="site-meta">
          <div class="site-title">${esc(group.title)}</div>
          <div class="site-host">${esc(group.hostname)}</div>
        </div>
      </div>
      <div class="site-header-right">
        <span class="account-badge">${group.accounts.length} 个账号</span>
        <button class="site-add-btn" title="为此网站添加账号">+</button>
      </div>
    `;

    header.querySelector('.site-add-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      openEntryForm(null, { url: group.url, title: group.title });
    });

    const accountList = document.createElement('div');
    accountList.className = 'account-list';

    group.accounts.forEach((entry) => {
      const item = document.createElement('div');
      item.className = 'account-item';
      item.innerHTML = `
        <div class="account-info">
          <div class="account-username">${esc(entry.username || '（无用户名）')}</div>
          ${entry.notes ? `<div class="account-notes">${esc(entry.notes)}</div>` : ''}
        </div>
        <div class="account-actions">
          <button data-copy="${entry.id}" title="复制密码">📋</button>
        </div>
      `;

      item.addEventListener('click', (e) => {
        if (e.target.closest('[data-copy]')) return;
        openEntryForm(entry);
      });

      item.querySelector('[data-copy]').addEventListener('click', (e) => {
        e.stopPropagation();
        navigator.clipboard.writeText(entry.password);
      });

      accountList.appendChild(item);
    });

    siteEl.appendChild(header);
    siteEl.appendChild(accountList);
    list.appendChild(siteEl);
  });
}

document.getElementById('search-input').addEventListener('input', (e) => {
  const q = e.target.value.toLowerCase();
  const filtered = allEntries.filter(
    (entry) =>
      entry.title.toLowerCase().includes(q) ||
      entry.username.toLowerCase().includes(q) ||
      entry.url.toLowerCase().includes(q) ||
      normalizeHostname(entry.url).includes(q)
  );
  renderEntries(filtered);
});

function openEntryForm(entry = null, siteDefaults = null) {
  const isNewAccount = !entry && siteDefaults;
  document.getElementById('form-title').textContent = entry
    ? '编辑账号'
    : isNewAccount
      ? `添加账号 · ${siteDefaults.title || siteDefaults.url}`
      : '添加条目';
  document.getElementById('entry-id').value = entry?.id || '';
  document.getElementById('entry-title').value = entry?.title || siteDefaults?.title || '';
  document.getElementById('entry-url').value = entry?.url || siteDefaults?.url || '';
  document.getElementById('entry-username').value = entry?.username || '';
  document.getElementById('entry-password').value = entry?.password || '';
  document.getElementById('entry-notes').value = entry?.notes || '';
  document.getElementById('btn-delete').classList.toggle('hidden', !entry);
  showView('entryForm');
}

document.getElementById('btn-add').addEventListener('click', () => openEntryForm());
document.getElementById('btn-add-empty').addEventListener('click', () => openEntryForm());
document.getElementById('btn-back').addEventListener('click', () => {
  showView('vault');
});

document.getElementById('btn-generate').addEventListener('click', async () => {
  const { password } = await send(MSG.GENERATE_PASSWORD);
  const field = document.getElementById('entry-password');
  field.type = 'text';
  field.value = password;
});

document.getElementById('btn-toggle-pw').addEventListener('click', () => {
  const field = document.getElementById('entry-password');
  field.type = field.type === 'password' ? 'text' : 'password';
});

document.getElementById('entry-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('entry-id').value;
  const entryData = {
    title: document.getElementById('entry-title').value,
    url: document.getElementById('entry-url').value,
    username: document.getElementById('entry-username').value,
    password: document.getElementById('entry-password').value,
    notes: document.getElementById('entry-notes').value,
  };

  try {
    if (id) {
      const result = await send(MSG.UPDATE_ENTRY, { id, updates: entryData });
      if (!result?.success) throw new Error(result?.error || '更新失败');
    } else {
      const result = await send(MSG.SAVE_ENTRY, { entry: entryData });
      if (!result?.success) throw new Error(result?.error || '保存失败');
    }
    await loadVault();
  } catch (err) {
    alert(err.message || '保存失败');
  }
});

document.getElementById('btn-delete').addEventListener('click', async () => {
  const id = document.getElementById('entry-id').value;
  if (!id || !confirm('确定删除此账号？')) return;
  await send(MSG.DELETE_ENTRY, { id });
  await loadVault();
});

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str || '';
  return d.innerHTML;
}

init();
