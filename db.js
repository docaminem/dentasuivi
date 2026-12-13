// Local-first IndexedDB persistence, calculation engine, iCloud Drive backup/restore & CSV export

const DB_NAME = 'dentasuivi_db';
const DB_VERSION = 1;

export const CATEGORIES = [
  'Soins',
  'Endodontie',
  'Prothèse',
  'Chirurgie',
  'Esthétique',
  'Bilan / Radio',
  'Autre',
];

export const DEFAULT_SETTINGS = {
  practitionerName: 'Dr. FZ',
  percentage: 40,
  calcBase: 'collected', // 'collected' | 'billed'
  labRule: 'deduct_before', // 'deduct_before' | 'no_deduct' | 'split_50_after'
  lastBackupAt: null,
  changesSinceBackup: 0,
};

export const DEFAULT_FAVORITES = [
  { id: 'fav-consult', name: 'Consultation & Bilan', category: 'Bilan / Radio', defaultPrice: 200, defaultLabFee: 0, sortOrder: 1 },
  { id: 'fav-detartrage', name: 'Détartrage complet', category: 'Soins', defaultPrice: 350, defaultLabFee: 0, sortOrder: 2 },
  { id: 'fav-composite', name: 'Soin carie / Composite', category: 'Soins', defaultPrice: 400, defaultLabFee: 0, sortOrder: 3 },
  { id: 'fav-endo-mono', name: 'Dévitalisation (mono)', category: 'Endodontie', defaultPrice: 600, defaultLabFee: 0, sortOrder: 4 },
  { id: 'fav-endo-pluri', name: 'Dévitalisation (pluri)', category: 'Endodontie', defaultPrice: 1000, defaultLabFee: 0, sortOrder: 5 },
  { id: 'fav-extraction', name: 'Extraction simple', category: 'Chirurgie', defaultPrice: 350, defaultLabFee: 0, sortOrder: 6 },
  { id: 'fav-sagesse', name: 'Extraction dent de sagesse', category: 'Chirurgie', defaultPrice: 800, defaultLabFee: 0, sortOrder: 7 },
  { id: 'fav-ccm', name: 'Couronne céramo-métallique', category: 'Prothèse', defaultPrice: 1800, defaultLabFee: 450, sortOrder: 8 },
  { id: 'fav-zircone', name: 'Couronne zircone', category: 'Prothèse', defaultPrice: 2800, defaultLabFee: 850, sortOrder: 9 },
  { id: 'fav-inlay', name: 'Inlay-core', category: 'Prothèse', defaultPrice: 800, defaultLabFee: 200, sortOrder: 10 },
  { id: 'fav-blanchiment', name: 'Blanchiment dentaire', category: 'Esthétique', defaultPrice: 2000, defaultLabFee: 0, sortOrder: 11 },
  { id: 'fav-radio', name: 'Radio rétro-alvéolaire', category: 'Bilan / Radio', defaultPrice: 100, defaultLabFee: 0, sortOrder: 12 },
];

export function generateId(prefix = 'act') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function getCollectedAmount(act) {
  const price = Math.max(0, Number(act.price) || 0);
  if (act.paymentStatus === 'paid') return price;
  if (act.paymentStatus === 'pending') return 0;
  return Math.min(price, Math.max(0, Number(act.paidAmount) || 0));
}

export function getRemainingAmount(act) {
  const price = Math.max(0, Number(act.price) || 0);
  return Math.max(0, price - getCollectedAmount(act));
}

export function computeSummary(acts, { percentage = 40, calcBase = 'collected', labRule = 'deduct_before' } = {}) {
  let totalBilled = 0;
  let totalCollected = 0;
  let totalRemaining = 0;
  let totalLab = 0;
  let paidCount = 0;
  let partialCount = 0;
  let pendingCount = 0;

  for (const act of acts) {
    const price = Math.max(0, Number(act.price) || 0);
    const collected = getCollectedAmount(act);
    const remaining = Math.max(0, price - collected);
    const lab = Math.max(0, Number(act.labFee) || 0);

    totalBilled += price;
    totalCollected += collected;
    totalRemaining += remaining;
    totalLab += lab;

    if (act.paymentStatus === 'paid') paidCount++;
    else if (act.paymentStatus === 'partial') partialCount++;
    else pendingCount++;
  }

  const revenueBase = calcBase === 'billed' ? totalBilled : totalCollected;
  const pct = Math.min(100, Math.max(0, Number(percentage) || 0));

  let netBase = revenueBase;
  let practitionerShare = 0;

  if (labRule === 'deduct_before') {
    netBase = Math.max(0, revenueBase - totalLab);
    practitionerShare = netBase * (pct / 100);
  } else if (labRule === 'no_deduct') {
    netBase = revenueBase;
    practitionerShare = revenueBase * (pct / 100);
  } else if (labRule === 'split_50_after') {
    netBase = revenueBase;
    practitionerShare = Math.max(0, revenueBase * (pct / 100) - totalLab * 0.5);
  }

  return {
    count: acts.length,
    totalBilled,
    totalCollected,
    totalRemaining,
    totalLab,
    revenueBase,
    netBase,
    percentage: pct,
    practitionerShare: Math.round(practitionerShare * 100) / 100,
    paidCount,
    partialCount,
    pendingCount,
  };
}

export function computeSingleActShare(act, settings) {
  const price = Math.max(0, Number(act.price) || 0);
  const collected = getCollectedAmount(act);
  const lab = Math.max(0, Number(act.labFee) || 0);
  const revenue = settings.calcBase === 'billed' ? price : collected;

  if (settings.calcBase === 'collected' && collected <= 0) {
    return 0;
  }

  const pct = Math.min(100, Math.max(0, Number(settings.percentage) || 0));
  if (settings.labRule === 'deduct_before') {
    return Math.max(0, revenue - lab) * (pct / 100);
  }
  if (settings.labRule === 'split_50_after') {
    return Math.max(0, revenue * (pct / 100) - lab * 0.5);
  }
  return revenue * (pct / 100);
}

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('acts')) {
        const actsStore = db.createObjectStore('acts', { keyPath: 'id' });
        actsStore.createIndex('by_date', 'date', { unique: false });
      }
      if (!db.objectStoreNames.contains('favorites')) {
        db.createObjectStore('favorites', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

async function runTx(storeName, mode, callback) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    try {
      result = callback(store, tx);
    } catch (err) {
      reject(err);
      return;
    }
    tx.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function initStorage() {
  // Request persistent storage so iOS Safari does not evict local data
  try {
    if (navigator.storage && navigator.storage.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Non-fatal
  }

  const db = await openDB();
  const favCount = await new Promise((resolve, reject) => {
    const tx = db.transaction('favorites', 'readonly');
    const req = tx.objectStore('favorites').count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  const existingProfile = await runTx('settings', 'readonly', (store) => store.get('profile'));

  if (!existingProfile) {
    await runTx('settings', 'readwrite', (store) => {
      store.put({ key: 'profile', ...DEFAULT_SETTINGS });
    });
  }

  // Seed default favorites only on very first launch
  const seededFlag = await runTx('settings', 'readonly', (store) => store.get('favoritesSeeded'));
  if (!seededFlag && favCount === 0) {
    await runTx('favorites', 'readwrite', (store) => {
      for (const fav of DEFAULT_FAVORITES) {
        store.put(fav);
      }
    });
    await runTx('settings', 'readwrite', (store) => {
      store.put({ key: 'favoritesSeeded', value: true });
    });
  }
}

export async function getSettings() {
  const row = await runTx('settings', 'readonly', (store) => store.get('profile'));
  return { ...DEFAULT_SETTINGS, ...(row || {}) };
}

export async function saveSettings(partial) {
  const current = await getSettings();
  const updated = { ...current, ...partial, key: 'profile' };
  await runTx('settings', 'readwrite', (store) => store.put(updated));
  return updated;
}

export async function getAllActs() {
  const acts = await runTx('acts', 'readonly', (store) => store.getAll());
  return (acts || []).sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
}

export async function saveAct(act) {
  const now = new Date().toISOString();
  const normalized = {
    id: act.id || generateId('act'),
    date: act.date,
    patientName: (act.patientName || '').trim(),
    dossierNumber: (act.dossierNumber || '').trim(),
    actName: (act.actName || '').trim(),
    category: act.category || 'Soins',
    price: Math.max(0, Number(act.price) || 0),
    labFee: Math.max(0, Number(act.labFee) || 0),
    paymentStatus: act.paymentStatus || 'paid',
    paidAmount:
      act.paymentStatus === 'paid'
        ? Math.max(0, Number(act.price) || 0)
        : act.paymentStatus === 'pending'
          ? 0
          : Math.min(Math.max(0, Number(act.price) || 0), Math.max(0, Number(act.paidAmount) || 0)),
    note: (act.note || '').trim(),
    createdAt: act.createdAt || now,
    updatedAt: now,
  };

  await runTx('acts', 'readwrite', (store) => store.put(normalized));
  const settings = await getSettings();
  await saveSettings({ changesSinceBackup: (settings.changesSinceBackup || 0) + 1 });
  return normalized;
}

export async function deleteAct(id) {
  await runTx('acts', 'readwrite', (store) => store.delete(id));
  const settings = await getSettings();
  await saveSettings({ changesSinceBackup: (settings.changesSinceBackup || 0) + 1 });
}

export async function getAllFavorites() {
  const favs = await runTx('favorites', 'readonly', (store) => store.getAll());
  return (favs || []).sort((a, b) => (a.sortOrder || 999) - (b.sortOrder || 999) || a.name.localeCompare(b.name, 'fr'));
}

export async function saveFavorite(fav) {
  const normalized = {
    id: fav.id || generateId('fav'),
    name: (fav.name || '').trim(),
    category: fav.category || 'Soins',
    defaultPrice: Math.max(0, Number(fav.defaultPrice) || 0),
    defaultLabFee: Math.max(0, Number(fav.defaultLabFee) || 0),
    sortOrder: Number(fav.sortOrder) || 100,
  };
  await runTx('favorites', 'readwrite', (store) => store.put(normalized));
  return normalized;
}

export async function deleteFavorite(id) {
  await runTx('favorites', 'readwrite', (store) => store.delete(id));
}

export async function resetDefaultFavorites() {
  await runTx('favorites', 'readwrite', (store) => {
    store.clear();
    for (const fav of DEFAULT_FAVORITES) {
      store.put(fav);
    }
  });
}

// Backup & Restore (iCloud Drive friendly via iOS Share Sheet / Files)
export async function buildBackupPayload() {
  const [acts, favorites, settings] = await Promise.all([
    getAllActs(),
    getAllFavorites(),
    getSettings(),
  ]);
  const cleanSettings = { ...settings };
  delete cleanSettings.key;
  return {
    app: 'DentaSuivi',
    schemaVersion: 1,
    currency: 'MAD',
    exportedAt: new Date().toISOString(),
    settings: cleanSettings,
    favorites,
    acts,
  };
}

export async function shareOrDownloadFile(file, title, text) {
  if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare) {
    try {
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title, text });
        return 'shared';
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to standard download
    }
  }

  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}

export async function exportBackupToICloud() {
  const payload = await buildBackupPayload();
  const today = new Date().toISOString().slice(0, 10);
  const filename = `DentaSuivi-sauvegarde-${today}.json`;
  const json = JSON.stringify(payload, null, 2);
  const file = new File([json], filename, { type: 'application/json' });

  const outcome = await shareOrDownloadFile(
    file,
    'Sauvegarde DentaSuivi',
    'Enregistrez ce fichier dans iCloud Drive (Fichiers) pour sauvegarder vos actes.'
  );

  if (outcome !== 'cancelled') {
    await saveSettings({
      lastBackupAt: new Date().toISOString(),
      changesSinceBackup: 0,
    });
  }
  return { outcome, filename, count: payload.acts.length };
}

export function parseBackupFileText(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Ce fichier n’est pas un fichier JSON valide.');
  }

  if (!data || !Array.isArray(data.acts)) {
    throw new Error('Format de sauvegarde DentaSuivi non reconnu.');
  }

  return {
    exportedAt: data.exportedAt || null,
    acts: data.acts,
    favorites: Array.isArray(data.favorites) ? data.favorites : [],
    settings: data.settings && typeof data.settings === 'object' ? data.settings : null,
  };
}

export async function restoreBackupData(parsed, mode = 'merge') {
  const db = await openDB();

  await new Promise((resolve, reject) => {
    const tx = db.transaction(['acts', 'favorites', 'settings'], 'readwrite');
    const actsStore = tx.objectStore('acts');
    const favStore = tx.objectStore('favorites');
    const settingsStore = tx.objectStore('settings');

    if (mode === 'replace') {
      actsStore.clear();
      if (parsed.favorites.length > 0) {
        favStore.clear();
      }
    }

    for (const rawAct of parsed.acts) {
      if (!rawAct || !rawAct.date || !rawAct.actName) continue;
      actsStore.put({
        id: rawAct.id || generateId('act'),
        date: String(rawAct.date).slice(0, 10),
        patientName: String(rawAct.patientName || '').trim(),
        dossierNumber: String(rawAct.dossierNumber || '').trim(),
        actName: String(rawAct.actName || '').trim(),
        category: rawAct.category || 'Soins',
        price: Math.max(0, Number(rawAct.price) || 0),
        labFee: Math.max(0, Number(rawAct.labFee) || 0),
        paymentStatus: ['paid', 'partial', 'pending'].includes(rawAct.paymentStatus)
          ? rawAct.paymentStatus
          : 'paid',
        paidAmount: Math.max(0, Number(rawAct.paidAmount) || 0),
        note: String(rawAct.note || '').trim(),
        createdAt: rawAct.createdAt || new Date().toISOString(),
        updatedAt: rawAct.updatedAt || new Date().toISOString(),
      });
    }

    for (const rawFav of parsed.favorites) {
      if (!rawFav || !rawFav.name) continue;
      favStore.put({
        id: rawFav.id || generateId('fav'),
        name: String(rawFav.name).trim(),
        category: rawFav.category || 'Soins',
        defaultPrice: Math.max(0, Number(rawFav.defaultPrice) || 0),
        defaultLabFee: Math.max(0, Number(rawFav.defaultLabFee) || 0),
        sortOrder: Number(rawFav.sortOrder) || 100,
      });
    }

    if (mode === 'replace' && parsed.settings) {
      settingsStore.put({
        ...DEFAULT_SETTINGS,
        ...parsed.settings,
        key: 'profile',
        changesSinceBackup: 0,
      });
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function escapeCSV(val) {
  const s = String(val ?? '');
  if (/[;"\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function exportMonthCSV(monthKey, acts, settings) {
  const sorted = [...acts].sort((a, b) => a.date.localeCompare(b.date));
  const summary = computeSummary(sorted, settings);

  const statusLabels = {
    paid: 'Payé',
    partial: 'Partiel',
    pending: 'En attente',
  };

  const rows = [
    [
      'Date',
      'N° Dossier',
      'Patient',
      'Acte',
      'Catégorie',
      'Prix (DH)',
      'Encaissé (DH)',
      'Reste (DH)',
      'Frais Labo (DH)',
      'Statut',
      'Note',
    ],
    ...sorted.map((a) => [
      a.date,
      a.dossierNumber,
      a.patientName,
      a.actName,
      a.category,
      a.price,
      getCollectedAmount(a),
      getRemainingAmount(a),
      a.labFee || 0,
      statusLabels[a.paymentStatus] || a.paymentStatus,
      a.note || '',
    ]),
    [],
    ['RÉCAPITULATIF DU MOIS', monthKey],
    ['Total Facturé (DH)', summary.totalBilled],
    ['Total Encaissé (DH)', summary.totalCollected],
    ['Reste à encaisser (DH)', summary.totalRemaining],
    ['Total Frais Labo (DH)', summary.totalLab],
    ['Base de calcul', settings.calcBase === 'billed' ? 'Facturé' : 'Encaissé'],
    ['Pourcentage simulé (%)', summary.percentage],
    ['Part praticien estimée (DH)', summary.practitionerShare],
  ];

  // UTF-8 BOM + semicolon separator for seamless French Excel / Apple Numbers import
  const csvContent = '\uFEFF' + rows.map((r) => r.map(escapeCSV).join(';')).join('\r\n');
  const filename = `DentaSuivi-compta-${monthKey}.csv`;
  const file = new File([csvContent], filename, { type: 'text/csv;charset=utf-8' });

  const outcome = await shareOrDownloadFile(
    file,
    `Comptabilité ${monthKey}`,
    `Récapitulatif des actes du mois ${monthKey}`
  );
  return { outcome, filename };
}
