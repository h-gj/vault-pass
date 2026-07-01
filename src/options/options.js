const MSG = {
  LOCK: 'lock',
  IS_UNLOCKED: 'isUnlocked',
  GET_ENTRIES: 'getEntries',
  GENERATE_PASSWORD: 'generatePassword',
};

function send(type, data = {}) {
  return chrome.runtime.sendMessage({ type, ...data });
}

const lengthSlider = document.getElementById('gen-length');
const lengthVal = document.getElementById('length-val');

lengthSlider.addEventListener('input', () => {
  lengthVal.textContent = lengthSlider.value;
});

document.getElementById('btn-gen').addEventListener('click', async () => {
  const { password } = await send(MSG.GENERATE_PASSWORD, {
    options: {
      length: parseInt(lengthSlider.value),
      uppercase: document.getElementById('gen-upper').checked,
      lowercase: document.getElementById('gen-lower').checked,
      numbers: document.getElementById('gen-numbers').checked,
      symbols: document.getElementById('gen-symbols').checked,
    },
  });
  document.getElementById('generated-password').value = password;
});

document.getElementById('btn-copy').addEventListener('click', () => {
  const pw = document.getElementById('generated-password').value;
  if (pw) navigator.clipboard.writeText(pw);
});

document.getElementById('btn-lock-now').addEventListener('click', async () => {
  await send(MSG.LOCK);
  alert('保险库已锁定');
});

document.getElementById('btn-export').addEventListener('click', async () => {
  const { unlocked } = await send(MSG.IS_UNLOCKED);
  if (!unlocked) {
    alert('请先解锁保险库（点击扩展图标输入主密码）');
    return;
  }
  const { entries } = await send(MSG.GET_ENTRIES);
  const blob = new Blob([JSON.stringify(entries, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `vaultpass-export-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});
