const browserSaveSlots = ['1', '2', '3', 'auto'];
const saveSettingKey = 'revolution-and-empire:autosave';
const legacyBrowserSave = mode => 'revolution-and-empire:save:' + mode;
const browserSlotKey = (mode, slot) => mode + ':' + slot;
let browserSaveDatabase;

function openSaveDatabase() {
  browserSaveDatabase ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('revolution-and-empire', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('saves');
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(Error('ブラウザのセーブ領域を利用できません。'));
  });
  return browserSaveDatabase;
}

function pendingSaveTransaction(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = transaction.onabort = () => reject(transaction.error ?? Error('保存領域にアクセスできません。'));
  });
}

export async function readBrowserSaves(mode) {
  const records = new Map();
  try {
    const database = await openSaveDatabase();
    const transaction = database.transaction('saves', 'readonly');
    const store = transaction.objectStore('saves');
    for (const slot of browserSaveSlots) {
      const request = store.get(browserSlotKey(mode, slot));
      request.onsuccess = () => { if (request.result) records.set(slot, request.result); };
    }
    await pendingSaveTransaction(transaction);
  } catch {
    for (const slot of browserSaveSlots) {
      const value = localStorage.getItem('revolution-and-empire:slot:' + browserSlotKey(mode, slot));
      if (value) records.set(slot, JSON.parse(value));
    }
  }
  if (!records.has('1')) {
    try {
      const legacy = localStorage.getItem(legacyBrowserSave(mode));
      if (legacy) records.set('1', JSON.parse(legacy));
    } catch {
      if (!records.size) throw Error('以前の保存枠を読み込めませんでした。');
    }
  }
  return records;
}

export async function writeBrowserSave(mode, slot, save) {
  const key = browserSlotKey(mode, slot);
  let database;
  try { database = await openSaveDatabase(); } catch {
    localStorage.setItem('revolution-and-empire:slot:' + key, JSON.stringify(save));
    return;
  }
  const transaction = database.transaction('saves', 'readwrite');
  transaction.objectStore('saves').put(save, key);
  await pendingSaveTransaction(transaction);
}

export function campaignAutosaveSetting(value) {
  try {
    if (value === undefined) return localStorage.getItem(saveSettingKey) !== 'off';
    localStorage.setItem(saveSettingKey, value ? 'on' : 'off');
  } catch {
    // Browsers can deny cross-session settings. The current session still honors the toggle.
  }
  return value ?? true;
}

export async function readCampaignTransfer(mode) {
  const key = browserSlotKey(mode, 'handoff');
  let database;
  try { database = await openSaveDatabase(); } catch {
    const fallbackKey = 'revolution-and-empire:slot:' + key;
    const stored = localStorage.getItem(fallbackKey);
    if (stored) localStorage.removeItem(fallbackKey);
    return stored ? JSON.parse(stored) : null;
  }
  const transaction = database.transaction('saves', 'readwrite');
  const store = transaction.objectStore('saves');
  const request = store.get(key);
  store.delete(key);
  await pendingSaveTransaction(transaction);
  return request.result ?? null;
}
