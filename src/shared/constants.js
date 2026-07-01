export const STORAGE_KEYS = {
  ENCRYPTED_VAULT: 'encryptedVault',
  SALT: 'vaultSalt',
  VERIFIER: 'vaultVerifier',
  SESSION: 'vaultSession',
};

export const SESSION_TIMEOUT_MS = 15 * 60 * 1000; // 15 分钟

export const MESSAGE_TYPES = {
  UNLOCK: 'unlock',
  LOCK: 'lock',
  IS_UNLOCKED: 'isUnlocked',
  GET_ENTRIES: 'getEntries',
  SAVE_ENTRY: 'saveEntry',
  DELETE_ENTRY: 'deleteEntry',
  UPDATE_ENTRY: 'updateEntry',
  SETUP_VAULT: 'setupVault',
  HAS_VAULT: 'hasVault',
  GENERATE_PASSWORD: 'generatePassword',
  GET_MATCHES: 'getMatches',
  AUTOFILL: 'autofill',
};

export const PASSWORD_DEFAULTS = {
  length: 16,
  uppercase: true,
  lowercase: true,
  numbers: true,
  symbols: true,
};
