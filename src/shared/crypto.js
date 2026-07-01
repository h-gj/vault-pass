const PBKDF2_ITERATIONS = 600000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const VERIFIER_TOKEN = 'vaultpass-verifier-v1';

function bufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function base64ToBuffer(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export async function deriveKey(password, saltBase64) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const salt = base64ToBuffer(saltBase64);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptWithKey(data, key) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const enc = new TextEncoder();
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    enc.encode(JSON.stringify(data))
  );
  return {
    iv: bufferToBase64(iv),
    ciphertext: bufferToBase64(ciphertext),
  };
}

async function decryptWithKey(encrypted, key) {
  const iv = base64ToBuffer(encrypted.iv);
  const ciphertext = base64ToBuffer(encrypted.ciphertext);
  const dec = new TextDecoder();
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    ciphertext
  );
  return JSON.parse(dec.decode(plain));
}

async function createEncryptedVerifier(key) {
  return encryptWithKey({ token: VERIFIER_TOKEN }, key);
}

export async function generateSalt() {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  return bufferToBase64(salt);
}

export async function encryptData(data, password, saltBase64) {
  const key = await deriveKey(password, saltBase64);
  return encryptWithKey(data, key);
}

export async function decryptData(encrypted, password, saltBase64) {
  const key = await deriveKey(password, saltBase64);
  return decryptWithKey(encrypted, key);
}

export async function setupVaultCrypto(password, saltBase64) {
  const key = await deriveKey(password, saltBase64);
  const verifier = await createEncryptedVerifier(key);
  const encrypted = await encryptWithKey({ entries: [] }, key);
  return { verifier, encrypted };
}

export async function verifyPassword(password, saltBase64, storedVerifier) {
  if (!storedVerifier?.iv || !storedVerifier?.ciphertext) return false;
  try {
    const key = await deriveKey(password, saltBase64);
    const data = await decryptWithKey(storedVerifier, key);
    return data.token === VERIFIER_TOKEN;
  } catch {
    return false;
  }
}

export function generatePassword(options = {}) {
  const {
    length = 16,
    uppercase = true,
    lowercase = true,
    numbers = true,
    symbols = true,
  } = options;

  let charset = '';
  if (uppercase) charset += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (lowercase) charset += 'abcdefghijklmnopqrstuvwxyz';
  if (numbers) charset += '0123456789';
  if (symbols) charset += '!@#$%^&*()-_=+[]{}|;:,.<>?';

  if (!charset) charset = 'abcdefghijklmnopqrstuvwxyz0123456789';

  const array = new Uint8Array(length);
  crypto.getRandomValues(array);
  let password = '';
  for (let i = 0; i < length; i++) {
    password += charset[array[i] % charset.length];
  }
  return password;
}

export function createEntry({ title, url, username, password, notes = '' }) {
  return {
    id: crypto.randomUUID(),
    title: title || extractDomain(url),
    url: normalizeUrl(url),
    username,
    password,
    notes,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

function extractDomain(url) {
  try {
    return new URL(url.startsWith('http') ? url : `https://${url}`).hostname;
  } catch {
    return url || '未命名';
  }
}

function normalizeUrl(url) {
  if (!url) return '';
  try {
    const u = new URL(url.startsWith('http') ? url : `https://${url}`);
    return u.origin;
  } catch {
    return url;
  }
}
