import {
  CATEGORIES,
  initStorage,
  getSettings,
  saveSettings,
  getAllActs,
  saveAct,
  deleteAct,
  getAllFavorites,
  saveFavorite,
  deleteFavorite,
  resetDefaultFavorites,
  computeSummary,
  computeSingleActShare,
  getCollectedAmount,
  getRemainingAmount,
  exportBackupToICloud,
  parseBackupFileText,
  restoreBackupData,
  exportMonthCSV,
} from './db.js';

// ================= STATE =================
const state = {
  view: 'journal',
  selectedDate: toISODate(new Date()),
  selectedMonth: toISODate(new Date()).slice(0, 7), // YYYY-MM
  searchQuery: '',
  searchAllDates: false,
  acts: [],
  favorites: [],
  settings: null,
  activePaymentActId: null,
  pendingRestoreData: null,
};

// ================= FORMATTERS =================
const dhFormatter = new Intl.NumberFormat('fr-FR', {
  maximumFractionDigits: 2,
});

function formatDH(amount) {
  const num = Math.round((Number(amount) || 0) * 100) / 100;
  return `${dhFormatter.format(num)}\u00A0DH`;
}

function toISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseISODate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function shiftDate(iso, deltaDays) {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + deltaDays);
  return toISODate(d);
}

function shiftMonth(monthKey, deltaMonths) {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatReadableDate(iso) {
  const today = toISODate(new Date());
  const yesterday = shiftDate(today, -1);
  const d = parseISODate(iso);
  const base = d.toLocaleDateString('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  if (iso === today) return `Aujourd'hui · ${base}`;
  if (iso === yesterday) return `Hier · ${base}`;
  return d.toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

function formatMonthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
}

function formatDateTimeShort(isoString) {
  if (!isoString) return 'Jamais';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return 'Jamais';
  return d.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function escapeHTML(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ================= TOAST =================
let toastTimer = null;
function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2800);
}

// ================= DIALOG HELPERS & MODERN FALLBACKS =================
function setupDialogEnhancements() {
  // 1. Light-dismiss fallback for Safari (where <dialog closedby="any"> is unsupported)
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    }
  }

  // 2. Always reset returnValue after close to prevent stale values
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('close', () => {
      // Allow specific handlers to read returnValue first via microtask
      queueMicrotask(() => {
        dialog.returnValue = '';
      });
    });
  }
}

function confirmAction({ title, message, confirmLabel = 'Supprimer' }) {
  const dialog = document.getElementById('confirm-dialog');
  document.getElementById('confirm-dialog-title').textContent = title;
  document.getElementById('confirm-dialog-message').textContent = message;
  document.getElementById('confirm-dialog-ok').textContent = confirmLabel;

  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        resolve(dialog.returnValue === 'confirm');
      },
      { once: true }
    );
    dialog.showModal();
  });
}

// ================= FORM VALIDATION ARIA SYNC (:user-invalid) =================
function setupFormValidationSync() {
  const linkError = (el, shown) => {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const ids = (el.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  };

  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
  const dirtyState = new WeakMap();

  const syncAria = (el) => {
    if (!el || !el.matches?.('input, select, textarea')) return;
    const invalid = supportsUserInvalid
      ? el.matches(':user-invalid')
      : dirtyState.has(el) && !el.validity.valid;

    if (!supportsUserInvalid && dirtyState.has(el)) {
      el.classList.toggle('user-invalid-fallback', invalid);
    }
    el.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    linkError(el, invalid);
  };

  document.querySelectorAll('input, select, textarea').forEach((el) => {
    el.setAttribute('aria-invalid', 'false');
  });

  document.addEventListener(
    'blur',
    (e) => {
      if (e.target?.matches?.('input, select, textarea')) {
        dirtyState.set(e.target, true);
        syncAria(e.target);
      }
    },
    true
  );

  document.addEventListener('input', (e) => {
    if (e.target?.hasAttribute?.('aria-invalid')) syncAria(e.target);
  });

  document.addEventListener(
    'invalid',
    (e) => {
      dirtyState.set(e.target, true);
      syncAria(e.target);
    },
    true
  );

  document.addEventListener(
    'reset',
    (e) => {
      setTimeout(() => {
        const els = e.target?.elements || [];
        for (const el of els) {
          dirtyState.delete(el);
          el.classList?.remove('user-invalid-fallback');
          if (el.matches?.('input, select, textarea')) {
            el.setAttribute('aria-invalid', 'false');
            linkError(el, false);
          }
        }
      });
    },
    true
  );
}

// ================= COLOR SCHEME / THEME TOGGLE =================
function getStoredTheme() {
  try {
    const val = localStorage.getItem('color-scheme');
    if (val === 'light' || val === 'dark') return val;
  } catch {}
  return 'system';
}

function applyTheme(mode) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  const metaValue = mode === 'system' ? 'light dark' : mode;
  if (meta) meta.content = metaValue;

  try {
    if (mode === 'system') localStorage.removeItem('color-scheme');
    else localStorage.setItem('color-scheme', mode);
  } catch {}

  renderThemeButtons();
}

function renderThemeButtons() {
  const active = getStoredTheme();
  const isSystemDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  for (const btn of document.querySelectorAll('#theme-segmented .seg-btn')) {
    const mode = btn.dataset.theme;
    btn.classList.toggle('is-active', mode === active);
    if (mode === 'system') {
      btn.textContent = `Système (${isSystemDark ? 'sombre' : 'clair'})`;
    }
  }
}

// ================= VIEW NAVIGATION =================
const VIEW_TITLES = {
  journal: 'Journal du jour',
  month: 'Mois & Pourcentage',
  catalog: 'Actes favoris',
  settings: 'iCloud & Réglages',
};

function switchView(viewName) {
  state.view = viewName;
  document.getElementById('header-view-title').textContent = VIEW_TITLES[viewName] || 'DentaSuivi';

  for (const section of document.querySelectorAll('.view')) {
    section.hidden = section.id !== `view-${viewName}`;
  }

  for (const tab of document.querySelectorAll('.tab-btn')) {
    const isActive = tab.dataset.view === viewName;
    tab.classList.toggle('is-active', isActive);
    if (isActive) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }

  const fab = document.getElementById('fab-add-act');
  fab.hidden = viewName !== 'journal';

  renderCurrentView();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

// ================= RENDERERS =================
function renderHeaderAndBanner() {
  const s = state.settings;
  document.getElementById('header-practitioner').textContent = s.practitionerName || 'Dr. FZ';
  document.getElementById('header-pct-value').textContent = `${s.percentage} %`;

  const banner = document.getElementById('backup-banner');
  const detail = document.getElementById('backup-banner-detail');

  const daysSinceBackup = s.lastBackupAt
    ? Math.floor((Date.now() - new Date(s.lastBackupAt).getTime()) / (1000 * 60 * 60 * 24))
    : null;

  const shouldRemind =
    state.acts.length >= 5 &&
    ((s.changesSinceBackup || 0) >= 8 || (daysSinceBackup !== null && daysSinceBackup >= 7) || !s.lastBackupAt);

  banner.hidden = !shouldRemind;
  if (shouldRemind) {
    if (!s.lastBackupAt) {
      detail.textContent = `${state.acts.length} actes enregistrés uniquement sur l'iPhone.`;
    } else if ((s.changesSinceBackup || 0) >= 8) {
      detail.textContent = `${s.changesSinceBackup} modifications depuis votre dernière sauvegarde iCloud.`;
    } else {
      detail.textContent = `Dernière sauvegarde iCloud il y a ${daysSinceBackup} jours.`;
    }
  }
}

function buildActCardElement(act, { showDate = false } = {}) {
  const card = document.createElement('article');
  card.className = 'act-card';

  const collected = getCollectedAmount(act);
  const remaining = getRemainingAmount(act);
  const share = computeSingleActShare(act, state.settings);

  let statusClass = 'status-paid';
  let statusText = 'Payé';
  if (act.paymentStatus === 'partial') {
    statusClass = 'status-partial';
    statusText = `Partiel · reste ${formatDH(remaining)}`;
  } else if (act.paymentStatus === 'pending') {
    statusClass = 'status-pending';
    statusText = 'En attente';
  }

  const dossierBadge = act.dossierNumber
    ? `<span class="act-dossier">N° ${escapeHTML(act.dossierNumber)}</span>`
    : '';
  const dateTag = showDate
    ? `<span class="cat-tag">${escapeHTML(parseISODate(act.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }))}</span>`
    : '';
  const labHtml = act.labFee > 0 ? `<span class="act-lab-sub">Labo : ${formatDH(act.labFee)}</span>` : '';
  const noteHtml = act.note ? `<p class="act-note">${escapeHTML(act.note)}</p>` : '';

  card.innerHTML = `
    <div class="act-card-main" role="button" tabindex="0" aria-label="Modifier l'acte de ${escapeHTML(act.patientName)}">
      <div class="act-info">
        <div class="act-patient-row">
          <span class="act-patient">${escapeHTML(act.patientName || 'Patient sans nom')}</span>
          ${dossierBadge}
        </div>
        <p class="act-title">${escapeHTML(act.actName)}</p>
        ${noteHtml}
      </div>
      <div class="act-prices">
        <div class="act-price">${formatDH(act.price)}</div>
        ${labHtml}
      </div>
    </div>
    <div class="act-card-footer">
      <div class="act-meta-left">
        <button type="button" class="status-btn ${statusClass}" data-action="payment">${escapeHTML(statusText)}</button>
        ${dateTag}
        <span class="cat-tag">${escapeHTML(act.category)}</span>
      </div>
      <span class="act-share-chip" title="Part estimée à ${state.settings.percentage}%">
        ${act.paymentStatus === 'pending' && state.settings.calcBase === 'collected' ? '0 DH (att.)' : `≈ ${formatDH(share)}`}
      </span>
    </div>
  `;

  const mainEl = card.querySelector('.act-card-main');
  mainEl.addEventListener('click', () => openActDialog(act));
  mainEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openActDialog(act);
    }
  });

  const statusBtn = card.querySelector('[data-action="payment"]');
  statusBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (act.paymentStatus === 'paid') {
      openActDialog(act);
    } else {
      openPaymentDialog(act);
    }
  });

  return card;
}

function renderJournalView() {
  const today = toISODate(new Date());
  document.getElementById('journal-date-input').value = state.selectedDate;
  document.getElementById('journal-date-label').textContent = formatReadableDate(state.selectedDate);
  document.getElementById('jump-today-btn').hidden = state.selectedDate === today;

  const dayActs = state.acts.filter((a) => a.date === state.selectedDate);
  const summary = computeSummary(dayActs, state.settings);

  document.getElementById('day-pct-badge').textContent = `${summary.percentage} %`;
  document.getElementById('day-share-amount').textContent = formatDH(summary.practitionerShare);
  document.getElementById('day-acts-count').textContent = `${summary.count} acte${summary.count > 1 ? 's' : ''}`;
  document.getElementById('day-billed').textContent = formatDH(summary.totalBilled);
  document.getElementById('day-collected').textContent = formatDH(summary.totalCollected);
  document.getElementById('day-lab').textContent = formatDH(summary.totalLab);

  const q = state.searchQuery.trim().toLowerCase();
  const sourceActs = state.searchAllDates ? state.acts : dayActs;
  const filtered = q
    ? sourceActs.filter((a) =>
        `${a.patientName} ${a.dossierNumber} ${a.actName} ${a.note}`.toLowerCase().includes(q)
      )
    : sourceActs;

  const listEl = document.getElementById('journal-list');
  listEl.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.innerHTML = q
      ? `
        <h3>Aucun acte trouvé</h3>
        <p>Essayez un autre nom de patient, numéro de dossier ou cochez « Tout » pour chercher sur tous les jours.</p>
      `
      : `
        <div class="empty-state-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="26" height="26"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
        </div>
        <h3>Aucun acte pour cette journée</h3>
        <p>Ajoutez votre premier patient du jour en 10 secondes.</p>
        <button type="button" class="btn-primary" id="empty-add-act-btn">+ Ajouter un acte</button>
      `;
    listEl.appendChild(empty);
    const btn = empty.querySelector('#empty-add-act-btn');
    if (btn) btn.addEventListener('click', () => openActDialog());
    return;
  }

  for (const act of filtered) {
    listEl.appendChild(buildActCardElement(act, { showDate: state.searchAllDates }));
  }
}

function updateRangeFallbackProgress(slider) {
  const min = Number(slider.min) || 0;
  const max = Number(slider.max) || 100;
  const val = Number(slider.value) || 0;
  const pct = ((val - min) / (max - min)) * 100;
  slider.style.setProperty('--progress', `${pct}%`);
}

function renderMonthView() {
  const s = state.settings;
  const monthActs = state.acts.filter((a) => a.date.startsWith(state.selectedMonth));
  const summary = computeSummary(monthActs, s);

  // Group by day
  const byDay = new Map();
  for (const act of monthActs) {
    if (!byDay.has(act.date)) byDay.set(act.date, []);
    byDay.get(act.date).push(act);
  }
  const sortedDates = [...byDay.keys()].sort((a, b) => b.localeCompare(a));

  document.getElementById('month-label').textContent = formatMonthLabel(state.selectedMonth);
  document.getElementById('month-days-worked').textContent =
    `${sortedDates.length} jour${sortedDates.length > 1 ? 's' : ''} travaillé${sortedDates.length > 1 ? 's' : ''}`;

  document.getElementById('month-share-amount').textContent = formatDH(summary.practitionerShare);
  document.getElementById('sim-pct-big').textContent = `${summary.percentage} %`;

  const slider = document.getElementById('pct-slider');
  slider.value = String(summary.percentage);
  updateRangeFallbackProgress(slider);

  for (const chip of document.querySelectorAll('.preset-chip')) {
    chip.classList.toggle('is-active', Number(chip.dataset.pct) === summary.percentage);
  }

  for (const btn of document.querySelectorAll('[data-calc-base]')) {
    btn.classList.toggle('is-active', btn.dataset.calcBase === s.calcBase);
  }

  document.getElementById('lab-rule-select').value = s.labRule;

  document.getElementById('month-acts-count').textContent = String(summary.count);
  document.getElementById('month-billed').textContent = formatDH(summary.totalBilled);
  document.getElementById('month-collected').textContent = formatDH(summary.totalCollected);
  document.getElementById('month-remaining').textContent = formatDH(summary.totalRemaining);
  document.getElementById('month-lab').textContent = formatDH(summary.totalLab);
  document.getElementById('month-net-base').textContent = formatDH(summary.netBase);

  // Unpaid / partial section
  const unpaidActs = monthActs.filter((a) => a.paymentStatus !== 'paid');
  const unpaidSection = document.getElementById('unpaid-section');
  const unpaidList = document.getElementById('unpaid-list');
  unpaidSection.hidden = unpaidActs.length === 0;
  document.getElementById('unpaid-count-badge').textContent = String(unpaidActs.length);
  unpaidList.innerHTML = '';
  for (const act of unpaidActs) {
    unpaidList.appendChild(buildActCardElement(act, { showDate: true }));
  }

  // Mini chart (chronological order)
  const chartEl = document.getElementById('month-chart');
  chartEl.innerHTML = '';
  if (sortedDates.length >= 2) {
    chartEl.hidden = false;
    const chronoDates = [...sortedDates].reverse();
    const dayTotals = chronoDates.map((d) => ({
      date: d,
      sum: computeSummary(byDay.get(d), s),
    }));
    const maxVal = Math.max(1, ...dayTotals.map((x) => x.sum.totalBilled));
    for (const item of dayTotals) {
      const col = document.createElement('button');
      col.type = 'button';
      col.className = 'chart-bar-col';
      const pctHeight = Math.max(8, Math.round((item.sum.totalBilled / maxVal) * 76));
      const dayNum = item.date.slice(8, 10);
      col.title = `${item.date} : ${formatDH(item.sum.totalBilled)}`;
      col.innerHTML = `
        <div class="chart-bar-fill" style="height: ${pctHeight}px"></div>
        <span class="chart-bar-day">${dayNum}</span>
      `;
      col.addEventListener('click', () => {
        state.selectedDate = item.date;
        switchView('journal');
      });
      chartEl.appendChild(col);
    }
  } else {
    chartEl.hidden = true;
  }

  // Day-by-day cards
  const daysListEl = document.getElementById('month-days-list');
  daysListEl.innerHTML = '';
  if (sortedDates.length === 0) {
    daysListEl.innerHTML = `
      <div class="empty-state">
        <h3>Aucun acte sur ce mois</h3>
        <p>Vos journées travaillées et le calcul de votre part apparaîtront ici automatiquement.</p>
      </div>
    `;
    return;
  }

  for (const dateKey of sortedDates) {
    const acts = byDay.get(dateKey);
    const daySum = computeSummary(acts, s);
    const label = parseISODate(dateKey).toLocaleDateString('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
    });

    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'day-row-card';
    row.innerHTML = `
      <div class="day-row-left">
        <strong>${escapeHTML(label)}</strong>
        <span>${acts.length} acte${acts.length > 1 ? 's' : ''} · Facturé ${formatDH(daySum.totalBilled)}${daySum.totalLab > 0 ? ` · Labo ${formatDH(daySum.totalLab)}` : ''}</span>
      </div>
      <div class="day-row-right">
        <strong>${formatDH(daySum.practitionerShare)}</strong>
        <span>Encaissé ${formatDH(daySum.totalCollected)}</span>
      </div>
    `;
    row.addEventListener('click', () => {
      state.selectedDate = dateKey;
      switchView('journal');
    });
    daysListEl.appendChild(row);
  }
}

function renderCatalogView() {
  const listEl = document.getElementById('catalog-list');
  listEl.innerHTML = '';

  if (state.favorites.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state">
        <h3>Aucun acte favori</h3>
        <p>Ajoutez vos actes habituels pour les sélectionner en 1 clic.</p>
      </div>
    `;
    return;
  }

  const grouped = new Map();
  for (const cat of CATEGORIES) grouped.set(cat, []);
  for (const fav of state.favorites) {
    const cat = grouped.has(fav.category) ? fav.category : 'Autre';
    grouped.get(cat).push(fav);
  }

  for (const [cat, items] of grouped.entries()) {
    if (items.length === 0) continue;
    const section = document.createElement('div');
    const title = document.createElement('h3');
    title.className = 'catalog-group-title';
    title.textContent = cat;
    section.appendChild(title);

    const wrap = document.createElement('div');
    wrap.className = 'catalog-group-items';
    for (const fav of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fav-item';
      btn.innerHTML = `
        <span class="fav-item-name">${escapeHTML(fav.name)}</span>
        <span class="fav-item-prices">
          <strong>${formatDH(fav.defaultPrice)}</strong>
          ${fav.defaultLabFee > 0 ? `<span>Labo ${formatDH(fav.defaultLabFee)}</span>` : ''}
        </span>
      `;
      btn.addEventListener('click', () => openFavDialog(fav));
      wrap.appendChild(btn);
    }
    section.appendChild(wrap);
    listEl.appendChild(section);
  }
}

function renderSettingsView() {
  const s = state.settings;
  document.getElementById('setting-name').value = s.practitionerName || '';
  document.getElementById('backup-status-text').textContent = s.lastBackupAt
    ? `Dernière sauvegarde : ${formatDateTimeShort(s.lastBackupAt)}`
    : 'Aucune sauvegarde effectuée';
  document.getElementById('storage-stats').textContent =
    `${state.acts.length} acte${state.acts.length > 1 ? 's' : ''} et ${state.favorites.length} favoris stockés en local sur cet appareil`;
  renderThemeButtons();
}

function renderCurrentView() {
  renderHeaderAndBanner();
  if (state.view === 'journal') renderJournalView();
  else if (state.view === 'month') renderMonthView();
  else if (state.view === 'catalog') renderCatalogView();
  else if (state.view === 'settings') renderSettingsView();
}

// ================= ACT FORM DIALOG =================
let currentFormPaymentStatus = 'paid';
let patientDossierMap = new Map();

function rebuildPatientAutocomplete() {
  patientDossierMap = new Map();
  const datalist = document.getElementById('patients-datalist');
  datalist.innerHTML = '';
  for (const act of state.acts) {
    if (!act.patientName) continue;
    const key = act.patientName.toLowerCase();
    if (!patientDossierMap.has(key)) {
      patientDossierMap.set(key, { name: act.patientName, dossier: act.dossierNumber || '' });
    } else if (!patientDossierMap.get(key).dossier && act.dossierNumber) {
      patientDossierMap.get(key).dossier = act.dossierNumber;
    }
  }
  for (const entry of patientDossierMap.values()) {
    const opt = document.createElement('option');
    opt.value = entry.name;
    datalist.appendChild(opt);
  }
}

function setFormPaymentStatus(status) {
  currentFormPaymentStatus = status;
  for (const btn of document.querySelectorAll('#payment-status-seg .seg-btn')) {
    btn.classList.toggle('is-active', btn.dataset.status === status);
  }
  const partialWrap = document.getElementById('partial-paid-wrap');
  partialWrap.hidden = status !== 'partial';
  updateActFormPreview();
}

function updateActFormPreview() {
  const price = Math.max(0, Number(document.getElementById('act-price').value) || 0);
  const labFee = Math.max(0, Number(document.getElementById('act-lab').value) || 0);
  const paidAmount = Math.max(0, Number(document.getElementById('act-paid-amount').value) || 0);

  if (currentFormPaymentStatus === 'partial') {
    const rem = Math.max(0, price - paidAmount);
    document.getElementById('partial-remaining-hint').textContent = `Reste à payer : ${formatDH(rem)}`;
  }

  const fakeAct = {
    price,
    labFee,
    paymentStatus: currentFormPaymentStatus,
    paidAmount,
  };
  const share = computeSingleActShare(fakeAct, state.settings);
  document.getElementById('form-pct-label').textContent = `${state.settings.percentage} %`;
  document.getElementById('form-share-preview').textContent = formatDH(share);
}

function renderQuickFavChips() {
  const container = document.getElementById('quick-favs-chips');
  container.innerHTML = '';
  for (const fav of state.favorites) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'fav-chip';
    chip.innerHTML = `${escapeHTML(fav.name)} <span>${formatDH(fav.defaultPrice)}</span>`;
    chip.addEventListener('click', () => {
      document.getElementById('act-name').value = fav.name;
      document.getElementById('act-category').value = fav.category;
      document.getElementById('act-price').value = String(fav.defaultPrice);
      document.getElementById('act-lab').value = fav.defaultLabFee > 0 ? String(fav.defaultLabFee) : '';
      updateActFormPreview();
    });
    container.appendChild(chip);
  }
}

function openActDialog(act = null) {
  const dialog = document.getElementById('act-dialog');
  const form = document.getElementById('act-form');
  form.reset();
  rebuildPatientAutocomplete();
  renderQuickFavChips();

  const isEdit = Boolean(act);
  document.getElementById('act-dialog-title').textContent = isEdit ? "Modifier l'acte" : 'Nouvel acte';
  document.getElementById('save-act-btn').textContent = isEdit ? 'Enregistrer' : "Enregistrer l'acte";
  document.getElementById('delete-act-btn').hidden = !isEdit;

  document.getElementById('act-id').value = isEdit ? act.id : '';
  document.getElementById('act-date').value = isEdit ? act.date : state.selectedDate;
  document.getElementById('act-dossier').value = isEdit ? act.dossierNumber : '';
  document.getElementById('act-patient').value = isEdit ? act.patientName : '';
  document.getElementById('act-name').value = isEdit ? act.actName : '';
  document.getElementById('act-category').value = isEdit ? act.category : 'Soins';
  document.getElementById('act-price').value = isEdit ? String(act.price) : '';
  document.getElementById('act-lab').value = isEdit && act.labFee > 0 ? String(act.labFee) : '';
  document.getElementById('act-paid-amount').value = isEdit && act.paymentStatus === 'partial' ? String(act.paidAmount) : '';
  document.getElementById('act-note').value = isEdit ? act.note : '';

  setFormPaymentStatus(isEdit ? act.paymentStatus : 'paid');
  updateActFormPreview();
  dialog.showModal();
}

// ================= QUICK PAYMENT DIALOG =================
function openPaymentDialog(act) {
  state.activePaymentActId = act.id;
  const collected = getCollectedAmount(act);
  const remaining = getRemainingAmount(act);

  document.getElementById('payment-summary-text').innerHTML = `
    <strong>${escapeHTML(act.patientName)}</strong> — ${escapeHTML(act.actName)}<br>
    Total : <strong>${formatDH(act.price)}</strong> · Déjà encaissé : <strong>${formatDH(collected)}</strong> · Reste : <strong class="text-warning">${formatDH(remaining)}</strong>
  `;
  const input = document.getElementById('payment-add-input');
  input.value = String(remaining);
  input.max = String(remaining);
  document.getElementById('payment-dialog').showModal();
}

// ================= FAVORITE DIALOG =================
function openFavDialog(fav = null) {
  const dialog = document.getElementById('fav-dialog');
  const form = document.getElementById('fav-form');
  form.reset();

  const isEdit = Boolean(fav);
  document.getElementById('fav-dialog-title').textContent = isEdit ? "Modifier l'acte favori" : 'Nouvel acte favori';
  document.getElementById('delete-fav-btn').hidden = !isEdit;

  document.getElementById('fav-id').value = isEdit ? fav.id : '';
  document.getElementById('fav-name').value = isEdit ? fav.name : '';
  document.getElementById('fav-category').value = isEdit ? fav.category : 'Soins';
  document.getElementById('fav-price').value = isEdit ? String(fav.defaultPrice) : '';
  document.getElementById('fav-lab').value = isEdit && fav.defaultLabFee > 0 ? String(fav.defaultLabFee) : '';

  dialog.showModal();
}

// ================= DATA RELOAD =================
async function reloadData() {
  const [acts, favorites, settings] = await Promise.all([
    getAllActs(),
    getAllFavorites(),
    getSettings(),
  ]);
  state.acts = acts;
  state.favorites = favorites;
  state.settings = settings;
  renderCurrentView();
}

// ================= EVENT WIRING =================
function populateCategorySelects() {
  for (const id of ['act-category', 'fav-category']) {
    const sel = document.getElementById(id);
    sel.innerHTML = '';
    for (const cat of CATEGORIES) {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      sel.appendChild(opt);
    }
  }
}

function bindEvents() {
  // Bottom Tab Bar
  for (const btn of document.querySelectorAll('.tab-btn')) {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  }

  // Header % pill -> jump straight to simulator
  document.getElementById('header-pct-pill').addEventListener('click', () => switchView('month'));

  // Banner backup button
  document.getElementById('banner-backup-btn').addEventListener('click', handleICloudBackup);

  // FAB
  document.getElementById('fab-add-act').addEventListener('click', () => openActDialog());

  // Journal date nav
  document.getElementById('prev-day-btn').addEventListener('click', () => {
    state.selectedDate = shiftDate(state.selectedDate, -1);
    renderJournalView();
  });
  document.getElementById('next-day-btn').addEventListener('click', () => {
    state.selectedDate = shiftDate(state.selectedDate, 1);
    renderJournalView();
  });
  document.getElementById('journal-date-input').addEventListener('change', (e) => {
    if (e.target.value) {
      state.selectedDate = e.target.value;
      renderJournalView();
    }
  });
  document.getElementById('jump-today-btn').addEventListener('click', () => {
    state.selectedDate = toISODate(new Date());
    renderJournalView();
  });

  // Journal search
  document.getElementById('journal-search').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderJournalView();
  });
  document.getElementById('search-all-dates').addEventListener('change', (e) => {
    state.searchAllDates = e.target.checked;
    renderJournalView();
  });

  // Month nav
  document.getElementById('prev-month-btn').addEventListener('click', () => {
    state.selectedMonth = shiftMonth(state.selectedMonth, -1);
    renderMonthView();
  });
  document.getElementById('next-month-btn').addEventListener('click', () => {
    state.selectedMonth = shiftMonth(state.selectedMonth, 1);
    renderMonthView();
  });

  // Percentage slider & presets
  const slider = document.getElementById('pct-slider');
  slider.addEventListener('input', (e) => {
    const pct = Number(e.target.value);
    state.settings.percentage = pct;
    updateRangeFallbackProgress(slider);
    renderHeaderAndBanner();
    renderMonthView();
  });
  slider.addEventListener('change', async (e) => {
    state.settings = await saveSettings({ percentage: Number(e.target.value) });
  });

  for (const chip of document.querySelectorAll('.preset-chip')) {
    chip.addEventListener('click', async () => {
      const pct = Number(chip.dataset.pct);
      state.settings = await saveSettings({ percentage: pct });
      renderHeaderAndBanner();
      renderMonthView();
    });
  }

  // Calculation base segmented control
  for (const btn of document.querySelectorAll('[data-calc-base]')) {
    btn.addEventListener('click', async () => {
      state.settings = await saveSettings({ calcBase: btn.dataset.calcBase });
      renderMonthView();
    });
  }

  // Lab fee rule select
  document.getElementById('lab-rule-select').addEventListener('change', async (e) => {
    state.settings = await saveSettings({ labRule: e.target.value });
    renderMonthView();
  });

  // Export month CSV
  document.getElementById('export-month-csv-btn').addEventListener('click', async () => {
    const monthActs = state.acts.filter((a) => a.date.startsWith(state.selectedMonth));
    if (monthActs.length === 0) {
      showToast('Aucun acte à exporter sur ce mois.');
      return;
    }
    const { outcome } = await exportMonthCSV(state.selectedMonth, monthActs, state.settings);
    if (outcome !== 'cancelled') {
      showToast('Récapitulatif CSV prêt !');
    }
  });

  // Act Form Dialog controls
  document.getElementById('close-act-dialog').addEventListener('click', () => {
    document.getElementById('act-dialog').close();
  });

  for (const btn of document.querySelectorAll('#payment-status-seg .seg-btn')) {
    btn.addEventListener('click', () => setFormPaymentStatus(btn.dataset.status));
  }

  for (const id of ['act-price', 'act-lab', 'act-paid-amount']) {
    document.getElementById(id).addEventListener('input', updateActFormPreview);
  }

  // Auto-fill dossier number when typing a known patient name
  document.getElementById('act-patient').addEventListener('change', (e) => {
    const dossierInput = document.getElementById('act-dossier');
    if (dossierInput.value.trim()) return;
    const match = patientDossierMap.get(e.target.value.trim().toLowerCase());
    if (match && match.dossier) {
      dossierInput.value = match.dossier;
    }
  });

  document.getElementById('act-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    if (!form.checkValidity()) {
      const firstInvalid = form.querySelector(':invalid');
      if (firstInvalid) firstInvalid.focus();
      return;
    }

    const existingId = document.getElementById('act-id').value;
    const existing = existingId ? state.acts.find((a) => a.id === existingId) : null;
    const price = Number(document.getElementById('act-price').value) || 0;
    const paidInput = Number(document.getElementById('act-paid-amount').value) || 0;

    let paymentStatus = currentFormPaymentStatus;
    if (paymentStatus === 'partial' && paidInput >= price && price > 0) {
      paymentStatus = 'paid';
    }

    const actDate = document.getElementById('act-date').value;
    await saveAct({
      id: existingId || undefined,
      createdAt: existing?.createdAt,
      date: actDate,
      dossierNumber: document.getElementById('act-dossier').value,
      patientName: document.getElementById('act-patient').value,
      actName: document.getElementById('act-name').value,
      category: document.getElementById('act-category').value,
      price,
      labFee: Number(document.getElementById('act-lab').value) || 0,
      paymentStatus,
      paidAmount: paidInput,
      note: document.getElementById('act-note').value,
    });

    state.selectedDate = actDate;
    state.selectedMonth = actDate.slice(0, 7);
    document.getElementById('act-dialog').close();
    await reloadData();
    showToast(existingId ? 'Acte mis à jour' : 'Acte enregistré');
  });

  document.getElementById('delete-act-btn').addEventListener('click', async () => {
    const id = document.getElementById('act-id').value;
    if (!id) return;
    const ok = await confirmAction({
      title: 'Supprimer cet acte ?',
      message: 'Cette action retirera définitivement cet acte de votre comptabilité locale.',
      confirmLabel: 'Supprimer',
    });
    if (!ok) return;
    await deleteAct(id);
    document.getElementById('act-dialog').close();
    await reloadData();
    showToast('Acte supprimé');
  });

  // Payment Quick Settle Dialog
  document.getElementById('close-payment-dialog').addEventListener('click', () => {
    document.getElementById('payment-dialog').close();
  });

  document.getElementById('payment-mark-full-btn').addEventListener('click', async () => {
    const act = state.acts.find((a) => a.id === state.activePaymentActId);
    if (!act) return;
    await saveAct({ ...act, paymentStatus: 'paid', paidAmount: act.price });
    document.getElementById('payment-dialog').close();
    await reloadData();
    showToast('Paiement soldé !');
  });

  document.getElementById('payment-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const act = state.acts.find((a) => a.id === state.activePaymentActId);
    if (!act) return;
    const add = Math.max(0, Number(document.getElementById('payment-add-input').value) || 0);
    if (add <= 0) return;
    const newPaid = Math.min(act.price, getCollectedAmount(act) + add);
    const newStatus = newPaid >= act.price ? 'paid' : 'partial';
    await saveAct({ ...act, paymentStatus: newStatus, paidAmount: newPaid });
    document.getElementById('payment-dialog').close();
    await reloadData();
    showToast(newStatus === 'paid' ? 'Paiement soldé !' : `Versement de ${formatDH(add)} enregistré`);
  });

  // Catalog / Favorites Dialog
  document.getElementById('add-favorite-btn').addEventListener('click', () => openFavDialog());
  document.getElementById('close-fav-dialog').addEventListener('click', () => {
    document.getElementById('fav-dialog').close();
  });

  document.getElementById('fav-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    if (!form.checkValidity()) {
      const firstInvalid = form.querySelector(':invalid');
      if (firstInvalid) firstInvalid.focus();
      return;
    }
    const id = document.getElementById('fav-id').value;
    await saveFavorite({
      id: id || undefined,
      name: document.getElementById('fav-name').value,
      category: document.getElementById('fav-category').value,
      defaultPrice: Number(document.getElementById('fav-price').value) || 0,
      defaultLabFee: Number(document.getElementById('fav-lab').value) || 0,
    });
    document.getElementById('fav-dialog').close();
    await reloadData();
    showToast(id ? 'Acte favori modifié' : 'Acte favori ajouté');
  });

  document.getElementById('delete-fav-btn').addEventListener('click', async () => {
    const id = document.getElementById('fav-id').value;
    if (!id) return;
    const ok = await confirmAction({
      title: 'Supprimer cet acte favori ?',
      message: 'Les actes déjà enregistrés dans votre journal ne seront pas affectés.',
      confirmLabel: 'Supprimer',
    });
    if (!ok) return;
    await deleteFavorite(id);
    document.getElementById('fav-dialog').close();
    await reloadData();
    showToast('Acte favori supprimé');
  });

  // Settings: Practitioner Name
  document.getElementById('setting-name').addEventListener('change', async (e) => {
    const val = e.target.value.trim() || 'Dr. FZ';
    state.settings = await saveSettings({ practitionerName: val });
    renderHeaderAndBanner();
    showToast('Profil enregistré');
  });

  // Settings: Theme
  for (const btn of document.querySelectorAll('#theme-segmented .seg-btn')) {
    btn.addEventListener('click', () => applyTheme(btn.dataset.theme));
  }
  window.addEventListener('storage', (e) => {
    if (e.key === 'color-scheme') applyTheme(getStoredTheme());
  });
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', renderThemeButtons);

  // Settings: Reset Catalog
  document.getElementById('reset-catalog-btn').addEventListener('click', async () => {
    const ok = await confirmAction({
      title: 'Réinitialiser le catalogue ?',
      message: 'La liste des actes favoris reviendra aux valeurs par défaut. Vos actes du journal sont conservés.',
      confirmLabel: 'Réinitialiser',
    });
    if (!ok) return;
    await resetDefaultFavorites();
    await reloadData();
    showToast('Catalogue réinitialisé');
  });

  // Settings: iCloud Backup & Restore
  document.getElementById('icloud-backup-btn').addEventListener('click', handleICloudBackup);

  document.getElementById('restore-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseBackupFileText(text);
      state.pendingRestoreData = parsed;
      document.getElementById('restore-summary-text').innerHTML = `
        Fichier valide : <strong>${parsed.acts.length} acte${parsed.acts.length > 1 ? 's' : ''}</strong> et <strong>${parsed.favorites.length} favoris</strong><br>
        Exporté le ${escapeHTML(formatDateTimeShort(parsed.exportedAt))}
      `;
      document.getElementById('restore-dialog').showModal();
    } catch (err) {
      showToast(err.message || 'Impossible de lire ce fichier.');
    }
  });

  document.getElementById('close-restore-dialog').addEventListener('click', () => {
    document.getElementById('restore-dialog').close();
  });

  document.getElementById('restore-merge-btn').addEventListener('click', async () => {
    if (!state.pendingRestoreData) return;
    await restoreBackupData(state.pendingRestoreData, 'merge');
    state.pendingRestoreData = null;
    document.getElementById('restore-dialog').close();
    await reloadData();
    showToast('Sauvegarde fusionnée avec succès !');
  });

  document.getElementById('restore-replace-btn').addEventListener('click', async () => {
    if (!state.pendingRestoreData) return;
    const ok = await confirmAction({
      title: 'Remplacer toutes les données ?',
      message: 'Les actes actuels sur cet iPhone seront remplacés par le contenu du fichier.',
      confirmLabel: 'Remplacer',
    });
    if (!ok) return;
    await restoreBackupData(state.pendingRestoreData, 'replace');
    state.pendingRestoreData = null;
    document.getElementById('restore-dialog').close();
    await reloadData();
    showToast('Données restaurées !');
  });
}

async function handleICloudBackup() {
  try {
    const { outcome } = await exportBackupToICloud();
    await reloadData();
    if (outcome === 'shared') {
      showToast('Sauvegarde envoyée ! Choisissez « Enregistrer dans Fichiers » → iCloud Drive.');
    } else if (outcome === 'downloaded') {
      showToast('Fichier de sauvegarde téléchargé !');
    }
  } catch {
    showToast('Erreur lors de la sauvegarde.');
  }
}

// ================= BOOTSTRAP =================
async function init() {
  populateCategorySelects();
  setupDialogEnhancements();
  setupFormValidationSync();
  bindEvents();
  await initStorage();
  await reloadData();

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

init();
