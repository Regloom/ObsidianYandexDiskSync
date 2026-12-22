const { Plugin, Notice, Modal, Setting, requestUrl, PluginSettingTab, TFile, TFolder, normalizePath, getLanguage, Platform } = require('obsidian');

const API_BASE = 'https://cloud-api.yandex.net/v1/disk';
const INDEX_FILE_NAME = 'index.json';
const INDEX_FILE_VERSION = 1;
const MB = 1024 * 1024;
const MOBILE_LARGE_FILE_BYTES = 25 * MB;
const MOBILE_DOWNLOAD_CHUNK_BYTES = 2 * MB;
const TARGETED_REFRESH_MAX = 25;

// Simple i18n dictionary for field descriptions only
const I18N = {
  en: {
    'desc.clientId': 'Yandex OAuth Client ID used for Connect.',
    'desc.accessToken': 'Paste token manually. Value saves automatically. Use Open OAuth token page to launch the OAuth flow. Stored in plugin data.',
    'desc.oauthBaseUrl': 'Used for authorization and portal links.',
    'desc.oauthScopes': 'Leave empty to use scopes configured for your Yandex app. For app-folder only, keep this empty to avoid invalid_scope.',
    'desc.remoteBase': "Root on Yandex.Disk. For app-folder tokens, use 'app:/' (recommended). The vault will sync into the subfolder below.",
    'desc.vaultFolderName': 'Subfolder under remote base where this vault is stored (only the folder name). Default: current vault name',
    'desc.localScope': 'Relative path in vault to sync (empty = whole vault)',
    'desc.ignorePatterns': 'Comma-separated globs (e.g., .obsidian/**, **/.trash/**)',
    'desc.syncMode': 'Direction of sync: two-way (both directions), upload (local → cloud), download (cloud → local). Deletions follow Delete policy.',
    'desc.deletePolicy': 'Controls deletions. mirror: apply removals across sides based on last sync index (only if the other side did not change). skip: never delete automatically. Start with skip for safety; use mirror for true mirroring.',
    'desc.strategy': 'How to resolve simultaneous edits: newest-wins uses timestamps (overwrites the older side; within tolerance prefers local); duplicate-both creates two local copies ("… (conflict … local)" and "… (conflict … remote)").',
    'desc.tolerance': 'Time buffer for newest-wins. If local vs cloud modified times differ by less than this many seconds, treat them as equal and prefer the local version. Increase for clock drift; decrease for stricter comparison.',
    'desc.autoSync': 'Minutes between automatic syncs. 0 disables. Runs only while Obsidian is open. Typical: 5–30 min.',
    'desc.syncOnStartup': 'Run a sync automatically when Obsidian starts (after UI is ready).',
    'desc.syncNow': 'Run sync with current settings (mode, deletes, filters)',
    'desc.dryRun': 'Preview the sync plan without making changes. Opens a diagnostics window with the list of planned operations.',
    'desc.diagnostics': 'Open diagnostics: shows environment summary (paths, mode), last API check, last HTTP error, and recent logs. Set how many lines to show below.',
    'desc.maxSizeDesktop': 'Skip files larger than this on desktop. Default: 200.',
    'desc.maxSizeMobile': 'Skip files larger than this on mobile. Default: 4.',
    'desc.concurrency': 'Parallel transfers (upload/download). High values may cause 429/409; recommended 1–3 / 1–4.',
    'desc.syncOnStartupDelay': 'Delay before startup sync runs (seconds). 0 = no delay.',
    'desc.backupScope': 'Which files to include in ZIP backups: notes-only (.md, .canvas, .txt) is fast and mobile-safe; all includes attachments within size limits.',
    'desc.backupKeepCount': 'How many recent ZIP backups to keep on Yandex.Disk (older ones are removed automatically). 0 = keep all.',
    'desc.backupNow': 'Pack local files into a ZIP archive and upload to _backups/<vault> on Yandex.Disk (outside synced folder).',
    'heading.required': 'Required fields',
    'heading.optional': 'Optional fields',
    'heading.conflict': 'Conflict handling',
    'heading.backup': 'ZIP backups',
    'heading.actions': 'Actions',
    'heading.diagnostics': 'Diagnostics',
  },
  ru: {
    'desc.clientId': 'ID клиента Яндекс OAuth, используется для подключения.',
    'desc.accessToken': 'Вставьте токен вручную — значение сохраняется автоматически. Кнопка Open OAuth token page откроет страницу OAuth. Значение хранится в данных плагина.',
    'desc.oauthBaseUrl': 'Используется для авторизации и ссылок портала.',
    'desc.oauthScopes': 'Оставьте пустым, чтобы использовать права, настроенные у вашего приложения. Для режима «папка приложения» оставьте пустым, иначе будет invalid_scope.',
    'desc.remoteBase': "Корневая папка на Яндекс.Диске. Для токенов с доступом к папке приложения используйте 'app:/' (рекомендуется). Вольт будет синхронизироваться в подпапку ниже.",
    'desc.vaultFolderName': 'Подпапка внутри удалённой базы для этого вольта (только имя папки). По умолчанию — имя текущего вольта.',
    'desc.localScope': 'Относительный путь внутри вольта для синхронизации (пусто = весь Vault)',
    'desc.ignorePatterns': 'Список шаблонов через запятую (например, .obsidian/**, **/.trash/**)',
    'desc.syncMode': 'Направление синхронизации: two-way (в обе стороны), upload (локально → облако), download (облако → локально). Удаления зависят от Delete policy.',
    'desc.deletePolicy': 'Управляет удалениями. mirror: отражать удаления между сторонами по индексу последней синхронизации (только если другая сторона не менялась). skip: ничего не удалять автоматически. Для начала безопаснее skip; mirror — для полного зеркала.',
    'desc.strategy': 'Как разрешать одновременные правки: newest-wins — по времени (перезаписывает более старую сторону; в пределах допуска предпочитает локальную); duplicate-both — создаёт две локальные копии ("… (conflict … local)" и "… (conflict … remote)").',
    'desc.tolerance': 'Допуск по времени для newest-wins. Если разница между временем изменения локальной и облачной версии меньше этого количества секунд, считаем их равными и берём локальную. Увеличьте при рассинхроне часов; уменьшите для более строгой проверки.',
    'desc.autoSync': 'Интервал (в минутах) между автосинхронизациями. 0 — выключено. Работает только пока открыт Obsidian. Типично: 5–30 мин.',
    'desc.syncOnStartup': 'Автоматически запускать синхронизацию при старте Obsidian (после загрузки интерфейса).',
    'desc.syncNow': 'Запустить синхронизацию по текущим настройкам (режим, удаления, фильтры)',
    'desc.dryRun': 'Предпросмотр плана без изменений. Откроется окно диагностики со списком запланированных операций.',
    'desc.diagnostics': 'Открыть диагностику: сводка окружения (пути, режим), последняя проверка API, последний HTTP‑код и последние строки журнала. Ниже можно указать, сколько строк показывать.',
    'desc.maxSizeDesktop': 'Пропускать файлы больше этого порога на десктопе. По умолчанию: 200.',
    'desc.maxSizeMobile': 'Пропускать файлы больше этого порога на мобильном. По умолчанию: 4.',
    'desc.concurrency': 'Параллельные передачи (upload/download). Большие значения могут вызвать 429/409; рекомендация 1–3 / 1–4.',
    'desc.syncOnStartupDelay': 'Задержка перед запуском синхронизации при старте (в секундах). 0 = без задержки.',
    'desc.backupScope': 'Какие файлы включать в ZIP‑бэкап: notes-only (.md, .canvas, .txt) — быстро и безопасно для Android; all — все файлы в пределах лимита размера.',
    'desc.backupKeepCount': 'Сколько последних ZIP‑бэкапов хранить на Яндекс.Диске (старые удаляются автоматически). 0 — хранить все.',
    'desc.backupNow': 'Упаковать локальные файлы в ZIP‑архив и загрузить в папку _backups/<vault> на Яндекс.Диске (вне синхронизируемой папки).',
    'heading.required': 'Обязательные',
    'heading.optional': 'Дополнительные',
    'heading.conflict': 'Разрешение конфликтов',
    'heading.backup': 'ZIP‑бэкапы',
    'heading.actions': 'Действия',
    'heading.diagnostics': 'Диагностика',
  },
};

const DEFAULT_SETTINGS = {
  // OAuth
  clientId: '',
  accessToken: '',
  oauthBaseUrl: 'https://oauth.yandex.ru',
  // Leave empty to rely on scopes configured for the app in Yandex OAuth (recommended).
  // For app-folder-only apps, keep this empty to avoid invalid_scope.
  oauthScopes: '',
  // Paths
  localBasePath: '', // '' = whole vault
  // Prefer app-folder alias for safer defaults with app-folder tokens
  remoteBasePath: 'app:/',
  // Filters
  ignorePatterns: ['.obsidian/**', '**/.trash/**'],
  excludeExtensions: [],
  maxSizeDesktopMB: 200,
  maxSizeMobileMB: 4,
  // Policies
  syncMode: 'two-way', // 'two-way' | 'upload' | 'download'
  deletePolicy: 'mirror', // 'mirror' | 'skip'
  // Performance
  uploadConcurrency: 2,
  downloadConcurrency: 2,
  // Auto sync
  autoSyncIntervalMin: 0, // 0 = off
  // Diagnostics
  logLimit: 500,
  diagnosticsLines: 50,
  // Conflict handling
  timeSkewToleranceSec: 180, // resolve by newest with this tolerance
  conflictStrategy: 'newest-wins', // 'newest-wins' | 'duplicate-both'
  // UI
  showStatusBar: true,
  progressLines: 25,
  // Vault folder subdir under remote base
  vaultFolderName: '',
  _autoVaultNameApplied: false,
  // Startup behavior
  syncOnStartup: false,
  syncOnStartupDelaySec: 3,
  // ZIP backups
  backupScope: 'notes-only', // 'notes-only' | 'all'
  backupKeepCount: 5, // 0 = keep all
  backupMaxTotalMB: 50,
};

function nowIso() {
  return new Date().toISOString();
}

function delay(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

async function copyTextToClipboard(text, successMessage, failureMessage) {
  const value = text || '';
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard || !navigator.clipboard.writeText) {
      throw new Error('Clipboard API is not available');
    }
    await navigator.clipboard.writeText(value);
    new Notice(successMessage);
    return true;
  } catch (_) {
    new Notice(failureMessage);
    return false;
  }
}

// Convert a simple glob (supports **, *, ?) to RegExp. Escapes regex meta as needed.
function globToRegExp(glob) {
  const reStr = '^' + glob
    .replace(/[.+^${}()|\[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '::DOUBLE_STAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/::DOUBLE_STAR::/g, '.*') + '$';
  return new RegExp(reStr);
}

function pathJoin(...parts) {
  const filtered = parts.filter(Boolean);
  if (!filtered.length) return '';
  return normalizePath(filtered.join('/'));
}

function createEmptyIndex() {
  return { files: {}, lastSyncAt: null };
}

function sanitizeIndexForHash(index) {
  const safe = index && typeof index === 'object' ? index : {};
  const lastSyncAt = typeof safe.lastSyncAt === 'string' ? safe.lastSyncAt : null;
  const files = {};
  const source = safe.files && typeof safe.files === 'object' ? safe.files : {};
  for (const rel of Object.keys(source).sort()) {
    const entry = source[rel];
    if (!entry || typeof entry !== 'object') continue;
    const sortedEntry = {};
    for (const key of Object.keys(entry).sort()) {
      sortedEntry[key] = entry[key];
    }
    files[rel] = sortedEntry;
  }
  return { lastSyncAt, files };
}

async function computeBufferSha256(data) {
  try {
    let bytes;
    if (data instanceof Uint8Array) {
      bytes = data;
    } else if (data instanceof ArrayBuffer) {
      bytes = new Uint8Array(data);
    } else if (ArrayBuffer.isView(data)) {
      bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    } else {
      return null;
    }
    const buf = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch (_) {
    return null;
  }
}

async function computeIndexHash(index) {
  try {
    const normalized = sanitizeIndexForHash(index || {});
    const json = JSON.stringify(normalized);
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
    return Array.from(new Uint8Array(buf))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  } catch (_) {
    return null;
  }
}

function getExt(name) {
  const i = name.lastIndexOf('.');
  return i === -1 ? '' : name.slice(i + 1).toLowerCase();
}

function normalizeRelPath(rel) {
  if (!rel) return '';
  return normalizePath(`${rel}`).replace(/^\/+/, '');
}

const CROSS_OS_FORBIDDEN_RE = /[<>:"|?*\x00-\x1f]/;

const BACKUP_NOTE_EXTS = new Set(['md', 'canvas', 'txt']);

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRawBytes(bytes) {
  if (typeof CompressionStream !== 'function' || bytes.length < 64) return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const writePromise = writer.write(bytes).then(() => writer.close());
    const reader = cs.readable.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
    await writePromise;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const ch of chunks) {
      out.set(ch, offset);
      offset += ch.length;
    }
    return out;
  } catch (_) {
    return null;
  }
}

function toDosDateTime(mtimeMs) {
  const d = new Date(Number(mtimeMs) || Date.now());
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const dosTime = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { dosTime, dosDate };
}

async function buildZipArchive(entries) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(normalizeRelPath(entry.name));
    const raw = entry.data instanceof Uint8Array
      ? entry.data
      : (entry.data instanceof ArrayBuffer ? new Uint8Array(entry.data) : new Uint8Array(entry.data || []));
    const crc = crc32(raw);
    const deflated = await deflateRawBytes(raw);
    const useDeflate = !!(deflated && deflated.length < raw.length);
    const payload = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const { dosTime, dosDate } = toDosDateTime(entry.mtime);

    // Local file header (30 bytes + filename)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);      // version needed
    lv.setUint16(6, 0x0800, true);  // UTF-8 filename flag
    lv.setUint16(8, method, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    // Central directory header (46 bytes + filename)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);      // version made by
    cv.setUint16(6, 20, true);      // version needed
    cv.setUint16(8, 0x0800, true);  // UTF-8 filename flag
    cv.setUint16(10, method, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    localParts.push(lfh, payload);
    centralParts.push(cdh);
    offset += lfh.length + payload.length;
  }

  let cdSize = 0;
  for (const part of centralParts) cdSize += part.length;

  // End of central directory record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + cdSize + eocd.length;
  const result = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) { result.set(part, pos); pos += part.length; }
  for (const part of centralParts) { result.set(part, pos); pos += part.length; }
  result.set(eocd, pos);
  return result;
}

function validateCrossOsPath(rel) {
  const normalized = normalizeRelPath(rel);
  if (!normalized) return { ok: true, reason: null };
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (CROSS_OS_FORBIDDEN_RE.test(seg)) {
      return { ok: false, reason: `Forbidden character for Windows/Android in "${seg}"` };
    }
    if (/[. ]$/.test(seg)) {
      return { ok: false, reason: `Trailing dot or space in "${seg}" (unsupported on Windows/Android)` };
    }
  }
  return { ok: true, reason: null };
}

class DiagnosticsModal extends Modal {
  constructor(app, text) {
    super(app);
    this.text = text;
  }
  setText(text) {
    this.text = text || '';
    if (this.preEl) this.preEl.setText(this.text);
  }
  onOpen() {
    const { contentEl, modalEl, titleEl } = this;
    contentEl.empty();

    titleEl.setText('Yandex Disk Sync — Diagnostics');

    modalEl.addClass('yds-modal');
    modalEl.addClass('yds-diagnostics-modal');
    contentEl.addClass('yds-modal-content');

    const toolbar = contentEl.createEl('div', { cls: 'yds-modal-toolbar' });
    const copyBtn = toolbar.createEl('button', { text: 'Copy all' });
    copyBtn.addEventListener('click', () => {
      copyTextToClipboard(this.text || '', 'Diagnostics copied to clipboard', 'Copy failed');
    });

    this.preEl = contentEl.createEl('pre', { cls: 'yds-modal-pre' });
    this.preEl.setText(this.text);
  }
}

class ProgressModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
  }
  createButton(container, text, handler, cls) {
    const btn = container.createEl('button', { text, cls });
    btn.onclick = handler;
    return btn;
  }
  formatLastSync(iso) {
    if (!iso) return 'never';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return iso;
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (_) {
      return iso;
    }
  }
  formatOpType(type) {
    switch (type) {
      case 'upload': return '↑ upload';
      case 'download': return '↓ download';
      case 'remote-move': return '→ move';
      case 'remote-delete': return '✕ del cloud';
      case 'local-delete': return '✕ del local';
      case 'conflict': return '⚠ conflict';
      default: return type || 'op';
    }
  }
  setBadgeState(el, stateClass) {
    if (!el) return;
    for (const c of ['is-running', 'is-done', 'is-error', 'is-throttled']) {
      try { el.removeClass(c); } catch (_) { el.classList?.remove(c); }
    }
    if (stateClass) {
      try { el.addClass(stateClass); } catch (_) { el.classList?.add(stateClass); }
    }
  }
  renderProgress() {
    if (!this._ui) return;
    const r = this.plugin.currentRun;
    const ui = this._ui;
    const mode = this.plugin.settings?.syncMode || 'two-way';
    const delPolicy = this.plugin.settings?.deletePolicy || 'mirror';
    const lastSync = this.formatLastSync(this.plugin.index?.lastSyncAt);

    let statusText = 'Idle';
    let stateClass = '';
    let labelText = 'Ready to sync';
    let pctText = '';
    let pct = 0;
    let indeterminate = false;

    if (r) {
      const processed = (r.done || 0) + (r.failed || 0);
      const total = r.total || 0;
      const elapsedSec = (((r.active ? Date.now() : (r.endAt || Date.now())) - r.startAt) / 1000).toFixed(1);
      if (r.active) {
        statusText = r.canceled ? 'Cancelling...' : (r.phase === 'Planning' ? 'Scanning...' : `Syncing (${r.phase})`);
        stateClass = 'is-running';
        if (total > 0) {
          pct = Math.min(100, Math.round((processed / total) * 100));
          pctText = `${processed}/${total} (${pct}%) · ${elapsedSec}s`;
          labelText = r.currentOpRel ? `${this.formatOpType(r.phase)} ${r.currentOpRel}` : `Processing ${r.phase}...`;
        } else {
          indeterminate = true;
          pctText = `${elapsedSec}s`;
          labelText = r.phase === 'Planning' ? 'Scanning local and cloud files...' : 'Working...';
        }
      } else if (r.canceled) {
        statusText = 'Canceled';
        stateClass = 'is-throttled';
        pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
        pctText = `${processed}/${total} · ${elapsedSec}s`;
        labelText = 'Sync canceled by user';
      } else if (r.failed > 0 || r.ok === false) {
        statusText = r.failed > 0 ? `Completed with ${r.failed} error(s)` : 'Error';
        stateClass = 'is-error';
        pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 100;
        pctText = `${processed}/${total} · ${elapsedSec}s`;
        labelText = r.lastError || `${r.failed} operation(s) failed`;
      } else {
        statusText = r.dryRun ? 'Dry-run ready' : 'Synced';
        stateClass = 'is-done';
        pct = 100;
        pctText = total > 0 ? `${processed}/${total} · ${elapsedSec}s` : `${elapsedSec}s`;
        labelText = total === 0 ? 'All files are up to date' : `Completed ${r.done} operation(s)`;
      }
    }

    ui.statusTextEl.setText(statusText);
    this.setBadgeState(ui.statusBadgeEl, stateClass);
    ui.metaEl.setText(`${mode} · ${delPolicy} · Last sync: ${lastSync}`);

    ui.progressLabelEl.setText(labelText);
    ui.progressPctEl.setText(pctText);
    this.setBadgeState(ui.progressFillEl, stateClass);
    try {
      if (indeterminate) ui.progressFillEl.addClass('is-indeterminate');
      else ui.progressFillEl.removeClass('is-indeterminate');
    } catch (_) { }
    if (typeof ui.progressFillEl.setCssProps === 'function') {
      ui.progressFillEl.setCssProps({ '--yds-progress': `${pct}%` });
    } else if (ui.progressFillEl.style?.setProperty) {
      ui.progressFillEl.style.setProperty('--yds-progress', `${pct}%`);
    }

    const upDone = r?.counts?.upload?.done || 0;
    const upTotal = upDone + (r?.counts?.upload?.queued || 0);
    const downDone = r?.counts?.download?.done || 0;
    const downTotal = downDone + (r?.counts?.download?.queued || 0);
    const delDone = r?.counts?.del?.done || 0;
    const delTotal = delDone + (r?.counts?.del?.queued || 0);
    const conflictsTotal = (r?.counts?.conflict?.done || 0) + (r?.counts?.conflict?.queued || 0);
    const failed = r?.failed || 0;

    ui.statUploadEl.setText(`${upDone} / ${upTotal}`);
    ui.statDownloadEl.setText(`${downDone} / ${downTotal}`);
    ui.statDeleteEl.setText(`${delDone} / ${delTotal}`);
    ui.statIssuesEl.setText(conflictsTotal ? `${failed} err · ${conflictsTotal} conf` : String(failed));
    try {
      ui.statIssuesCardEl.removeClass('is-error');
      ui.statIssuesCardEl.removeClass('is-warn');
      if (failed > 0) ui.statIssuesCardEl.addClass('is-error');
      else if (conflictsTotal > 0) ui.statIssuesCardEl.addClass('is-warn');
    } catch (_) { }

    const isActive = !!r?.active || !!this.plugin._backupRunning;
    if (ui.syncBtn) {
      ui.syncBtn.disabled = isActive;
      ui.syncBtn.setText(r?.active ? 'Syncing...' : 'Sync now');
    }
    if (ui.dryRunBtn) ui.dryRunBtn.disabled = isActive;
    if (ui.backupBtn) {
      ui.backupBtn.disabled = isActive;
      ui.backupBtn.setText(this.plugin._backupRunning ? 'Backing up...' : 'ZIP backup');
    }
    if (ui.cancelBtn) ui.cancelBtn.disabled = !r?.active || !!r?.canceled;

    // Render recent operations list
    const ops = r?.recentOps || [];
    ui.opsCountEl.setText(ops.length ? `${ops.length} shown` : '');
    ui.opsListEl.empty();
    if (!ops.length) {
      ui.opsListEl.createEl('div', {
        cls: 'yds-ops-empty',
        text: isActive ? 'Waiting for operations...' : 'No recent operations. Click "Sync now" or "Dry-run" to start.',
      });
    } else {
      for (const item of ops.slice().reverse()) {
        const row = ui.opsListEl.createEl('div', { cls: 'yds-op-row' });
        row.createEl('span', {
          cls: `yds-op-badge ${item.ok ? 'is-ok' : 'is-fail'}`,
          text: item.ok ? 'OK' : 'FAIL',
        });
        row.createEl('span', {
          cls: 'yds-op-type',
          text: this.formatOpType(item.type),
        });
        const details = row.createEl('div', { cls: 'yds-op-details' });
        const pathEl = details.createEl('div', { cls: 'yds-op-path', text: item.rel || '(unknown)' });
        pathEl.setAttribute?.('title', item.rel || '');
        if (!item.ok && item.errMsg) {
          details.createEl('div', { cls: 'yds-op-error', text: item.errMsg });
        }
      }
    }
  }
  onOpen() {
    const { contentEl, modalEl, titleEl } = this;
    contentEl.empty();
    titleEl.setText('Yandex Disk Sync');

    try { modalEl.addClasses(['yds-modal', 'yds-progress-modal']); }
    catch (_) { modalEl.addClass('yds-modal'); modalEl.addClass('yds-progress-modal'); }
    contentEl.addClass('yds-progress-content');

    // Header card
    const headerCard = contentEl.createEl('div', { cls: 'yds-header-card' });
    const statusGroup = headerCard.createEl('div', { cls: 'yds-status-group' });
    const statusBadgeEl = statusGroup.createEl('span', { cls: 'yds-status-badge' });
    statusBadgeEl.createEl('span', { cls: 'yds-status-dot' });
    const statusTextEl = statusBadgeEl.createEl('span', { text: 'Idle' });
    const metaEl = headerCard.createEl('div', { cls: 'yds-meta-text' });

    // Progress bar section
    const progressSection = contentEl.createEl('div', { cls: 'yds-progress-section' });
    const progressTop = progressSection.createEl('div', { cls: 'yds-progress-top' });
    const progressLabelEl = progressTop.createEl('div', { cls: 'yds-progress-label' });
    const progressPctEl = progressTop.createEl('div', { cls: 'yds-progress-pct' });
    const progressTrack = progressSection.createEl('div', { cls: 'yds-progress-track' });
    const progressFillEl = progressTrack.createEl('div', { cls: 'yds-progress-fill' });

    // Stat cards
    const statsGrid = contentEl.createEl('div', { cls: 'yds-stats-grid' });
    const makeStat = (label) => {
      const card = statsGrid.createEl('div', { cls: 'yds-stat-card' });
      card.createEl('div', { cls: 'yds-stat-label', text: label });
      const val = card.createEl('div', { cls: 'yds-stat-value', text: '0' });
      return { card, val };
    };
    const statUpload = makeStat('↑ Uploads');
    const statDownload = makeStat('↓ Downloads');
    const statDelete = makeStat('✕ Deletes');
    const statIssues = makeStat('⚠ Errors');

    // Action toolbar
    const toolbar = contentEl.createEl('div', { cls: 'yds-progress-toolbar' });
    const leftGroup = toolbar.createEl('div', { cls: 'yds-toolbar-group' });
    const rightGroup = toolbar.createEl('div', { cls: 'yds-toolbar-group' });

    const syncBtn = this.createButton(leftGroup, 'Sync now', () => this.plugin.syncNow(false), 'mod-cta');
    const dryRunBtn = this.createButton(leftGroup, 'Dry-run', () => this.plugin.syncNow(true));
    const cancelBtn = this.createButton(leftGroup, 'Cancel', () => {
      this.plugin.cancelCurrentRun();
      this.renderProgress();
    }, 'yds-btn-danger');

    const backupBtn = this.createButton(rightGroup, 'ZIP backup', () => this.plugin.createZipBackup());
    this.createButton(rightGroup, 'Diagnostics', () => this.plugin.showDiagnostics());
    this.createButton(rightGroup, 'Copy log', () => {
      copyTextToClipboard(this.plugin.getProgressSummary(), 'Progress copied to clipboard', 'Copy failed');
    });

    // Recent ops feed
    const opsSection = contentEl.createEl('div', { cls: 'yds-ops-section' });
    const opsHeader = opsSection.createEl('div', { cls: 'yds-ops-header' });
    opsHeader.createEl('span', { text: 'Recent operations' });
    const opsCountEl = opsHeader.createEl('span');
    const opsListEl = opsSection.createEl('div', { cls: 'yds-ops-list' });

    this._ui = {
      statusBadgeEl,
      statusTextEl,
      metaEl,
      progressLabelEl,
      progressPctEl,
      progressFillEl,
      statUploadEl: statUpload.val,
      statDownloadEl: statDownload.val,
      statDeleteEl: statDelete.val,
      statIssuesEl: statIssues.val,
      statIssuesCardEl: statIssues.card,
      syncBtn,
      dryRunBtn,
      backupBtn,
      cancelBtn,
      opsCountEl,
      opsListEl,
    };

    this.renderProgress();
  }
  onClose() {
    this._ui = null;
  }
}

class YandexDiskSyncSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    try { containerEl.addClass('yds-copyable'); } catch (_) { }

    new Setting(containerEl).setName(this.plugin.t('heading.required')).setHeading();

    new Setting(containerEl)
      .setName('OAuth base URL')
      .setDesc(this.plugin.t('desc.oauthBaseUrl'))
      .addText((txt) =>
        txt
          .setPlaceholder(DEFAULT_SETTINGS.oauthBaseUrl)
          .setValue(this.plugin.settings.oauthBaseUrl)
          .onChange(async (v) => {
            const val = (v || '').trim() || DEFAULT_SETTINGS.oauthBaseUrl;
            this.plugin.settings.oauthBaseUrl = val;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Client ID')
      .setDesc(this.plugin.t('desc.clientId'))
      .addText((txt) =>
        txt
          .setPlaceholder('xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx')
          .setValue(this.plugin.settings.clientId)
          .onChange(async (v) => {
            this.plugin.settings.clientId = v.trim();
            await this.plugin.saveSettings();
          }),
      )
      .addButton((b) =>
        b
          .setButtonText('Open OAuth portal page')
          .onClick(() => this.plugin.openOAuthManagement()),
      );

    const defaultTokenDesc = this.plugin.t('desc.accessToken');
    const tokenSetting = new Setting(containerEl).setName('Access token').setDesc(defaultTokenDesc);

    tokenSetting.addText((txt) => {
      if (txt.inputEl) txt.inputEl.type = 'password';
      txt
        .setPlaceholder('(paste access token)')
        .setValue(this.plugin.settings.accessToken || '')
        .onChange(async (v) => {
          const value = (v || '').trim();
          this.plugin.settings.accessToken = value;
          await this.plugin.saveSettings();
        });
    });

    tokenSetting.addButton((b) =>
      b
        .setButtonText('Open OAuth token page')
        .onClick(() => this.plugin.startOAuthFlow()),
    );

    new Setting(containerEl).setName(this.plugin.t('heading.optional')).setHeading();

    new Setting(containerEl)
      .setName('OAuth scopes (optional)')
      .setDesc(this.plugin.t('desc.oauthScopes'))
      .addText((txt) =>
        txt
          .setPlaceholder('(empty = use app defaults)')
          .setValue(this.plugin.settings.oauthScopes || '')
          .onChange(async (v) => {
            this.plugin.settings.oauthScopes = (v || '').trim();
            await this.plugin.saveSettings();
          }),
      )
      .addButton((b) =>
        b
          .setButtonText('Use app folder')
          .setCta()
          .onClick(async () => {
            this.plugin.settings.oauthScopes = '';
            this.plugin.settings.remoteBasePath = 'app:/';
            await this.plugin.saveSettings();
            new Notice('Scopes cleared. Remote base set to app:/');
            this.display();
          }),
      );

    new Setting(containerEl)
      .setName('Remote base folder')
      .setDesc(this.plugin.t('desc.remoteBase'))
      .addText((txt) =>
        txt
          .setPlaceholder('app:/')
          .setValue(this.plugin.settings.remoteBasePath)
          .onChange(async (v) => {
            const raw = (v || '').trim();
            this.plugin.settings.remoteBasePath = raw ? normalizePath(raw) : '/';
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Vault folder name')
      .setDesc(this.plugin.t('desc.vaultFolderName'))
      .addText((txt) =>
        txt
          .setPlaceholder(this.plugin.getSuggestedVaultFolderName())
          .setValue(this.plugin.settings.vaultFolderName || this.plugin.getSuggestedVaultFolderName())
          .onChange(async (v) => {
            let name = (v || '').trim();
            if (name) {
              name = normalizePath(name);
              // Strip slashes and backslashes to keep it as a folder name only
              name = name.replace(/[\\/]+/g, '');
            }
            if (!name) name = this.plugin.getSuggestedVaultFolderName();
            this.plugin.settings.vaultFolderName = name;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Local scope')
      .setDesc(this.plugin.t('desc.localScope'))
      .addText((txt) =>
        txt
          .setPlaceholder('(root)')
          .setValue(this.plugin.settings.localBasePath)
          .onChange(async (v) => {
            this.plugin.settings.localBasePath = normalizeRelPath(v.trim());
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Ignore patterns')
      .setDesc(this.plugin.t('desc.ignorePatterns'))
      .addTextArea((txt) =>
        txt
          .setPlaceholder('.obsidian/**, **/.trash/**')
          .setValue(this.plugin.settings.ignorePatterns.join(', '))
          .onChange(async (v) => {
            this.plugin.settings.ignorePatterns = v
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            this.plugin.invalidateIgnoreCache();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Sync mode')
      .setDesc(this.plugin.t('desc.syncMode'))
      .addDropdown((dd) =>
        dd
          .addOptions({ 'two-way': 'two-way', upload: 'upload', download: 'download' })
          .setValue(this.plugin.settings.syncMode)
          .onChange(async (v) => {
            this.plugin.settings.syncMode = v;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Delete policy')
      .setDesc(this.plugin.t('desc.deletePolicy'))
      .addDropdown((dd) =>
        dd
          .addOptions({ mirror: 'mirror', skip: 'skip' })
          .setValue(this.plugin.settings.deletePolicy)
          .onChange(async (v) => {
            this.plugin.settings.deletePolicy = v;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl).setName(this.plugin.t('heading.conflict')).setHeading();

    new Setting(containerEl)
      .setName('Strategy')
      .setDesc(this.plugin.t('desc.strategy'))
      .addDropdown((dd) =>
        dd
          .addOptions({ 'newest-wins': 'newest-wins', 'duplicate-both': 'duplicate-both' })
          .setValue(this.plugin.settings.conflictStrategy || 'newest-wins')
          .onChange(async (v) => {
            this.plugin.settings.conflictStrategy = v;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Time skew tolerance (sec)')
      .setDesc(this.plugin.t('desc.tolerance'))
      .addText((txt) =>
        txt
          .setPlaceholder('180')
          .setValue(String(this.plugin.settings.timeSkewToleranceSec || 0))
          .onChange(async (v) => {
            const n = Math.max(0, Math.min(3600, Number(v) || 0));
            this.plugin.settings.timeSkewToleranceSec = n;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Max file size desktop (MB)')
      .setDesc(this.plugin.t('desc.maxSizeDesktop'))
      .addText((txt) =>
        txt
          .setValue(String(this.plugin.settings.maxSizeDesktopMB))
          .onChange(async (v) => {
            const n = Number(v);
            if (!Number.isFinite(n) || n <= 0) return;
            this.plugin.settings.maxSizeDesktopMB = n;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Max file size mobile (MB)')
      .setDesc(this.plugin.t('desc.maxSizeMobile'))
      .addText((txt) =>
        txt
          .setPlaceholder('4')
          .setValue(String(this.plugin.settings.maxSizeMobileMB))
          .onChange(async (v) => {
            const n = Number(v);
            if (!Number.isFinite(n) || n <= 0) return;
            this.plugin.settings.maxSizeMobileMB = n;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Concurrency (upload/download)')
      .setDesc(this.plugin.t('desc.concurrency'))
      .addText((txt) =>
        txt
          .setPlaceholder('upload')
          .setValue(String(this.plugin.settings.uploadConcurrency))
          .onChange(async (v) => {
            const n = Math.max(1, Math.min(8, Number(v) || 1));
            this.plugin.settings.uploadConcurrency = n;
            await this.plugin.saveSettings();
          }),
      )
      .addText((txt) =>
        txt
          .setPlaceholder('download')
          .setValue(String(this.plugin.settings.downloadConcurrency))
          .onChange(async (v) => {
            const n = Math.max(1, Math.min(8, Number(v) || 1));
            this.plugin.settings.downloadConcurrency = n;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Auto-sync interval (minutes)')
      .setDesc(this.plugin.t('desc.autoSync'))
      .addText((txt) =>
        txt
          .setPlaceholder('0')
          .setValue(String(this.plugin.settings.autoSyncIntervalMin))
          .onChange(async (v) => {
            const n = Math.max(0, Math.min(1440, Number(v) || 0));
            this.plugin.settings.autoSyncIntervalMin = n;
            await this.plugin.saveSettings();
            this.plugin.resetAutoSyncTimer();
          }),
      );

    new Setting(containerEl)
      .setName('Sync on startup')
      .setDesc(this.plugin.t('desc.syncOnStartup'))
      .addToggle((tg) =>
        tg
          .setValue(!!this.plugin.settings.syncOnStartup)
          .onChange(async (v) => {
            this.plugin.settings.syncOnStartup = !!v;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Startup delay (sec)')
      .setDesc(this.plugin.t('desc.syncOnStartupDelay'))
      .addText((txt) =>
        txt
          .setPlaceholder('0')
          .setValue(String(this.plugin.settings.syncOnStartupDelaySec || 0))
          .onChange(async (v) => {
            const n = Math.max(0, Math.min(3600, Number(v) || 0));
            this.plugin.settings.syncOnStartupDelaySec = n;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl).setName(this.plugin.t('heading.backup')).setHeading();

    new Setting(containerEl)
      .setName('Backup scope')
      .setDesc(this.plugin.t('desc.backupScope'))
      .addDropdown((dd) =>
        dd
          .addOptions({ 'notes-only': 'notes-only (.md, .canvas, .txt)', all: 'all files in scope' })
          .setValue(this.plugin.settings.backupScope || 'notes-only')
          .onChange(async (v) => {
            this.plugin.settings.backupScope = v;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Keep last backups')
      .setDesc(this.plugin.t('desc.backupKeepCount'))
      .addText((txt) =>
        txt
          .setPlaceholder('5')
          .setValue(String(this.plugin.settings.backupKeepCount ?? 5))
          .onChange(async (v) => {
            const n = Math.max(0, Math.min(100, Math.floor(Number(v) || 0)));
            this.plugin.settings.backupKeepCount = n;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Create ZIP backup')
      .setDesc(this.plugin.t('desc.backupNow'))
      .addButton((b) => b.setButtonText('Backup now').onClick(() => this.plugin.createZipBackup()));

    new Setting(containerEl).setName(this.plugin.t('heading.actions')).setHeading();

    new Setting(containerEl)
      .setName('Sync now')
      .setDesc(this.plugin.t('desc.syncNow'))
      .addButton((b) => b.setCta().setButtonText('Sync').onClick(() => this.plugin.syncNow(false)));

    new Setting(containerEl)
      .setName('Dry-run (plan only)')
      .setDesc(this.plugin.t('desc.dryRun'))
      .addButton((b) => b.setButtonText('Build plan').onClick(() => this.plugin.syncNow(true)));

    new Setting(containerEl).setName(this.plugin.t('heading.diagnostics')).setHeading();
    new Setting(containerEl)
      .setName('Diagnostics')
      .setDesc(this.plugin.t('desc.diagnostics'))
      .addText((txt) =>
        txt
          .setPlaceholder(String(DEFAULT_SETTINGS.diagnosticsLines))
          .setValue(String(this.plugin.settings.diagnosticsLines || DEFAULT_SETTINGS.diagnosticsLines))
          .onChange(async (v) => {
            let n = Number(v);
            if (!Number.isFinite(n)) return;
            n = Math.max(1, Math.min(this.plugin.settings.logLimit || 500, Math.floor(n)));
            this.plugin.settings.diagnosticsLines = n;
            await this.plugin.saveSettings();
          }),
      )
      .addButton((b) => b.setButtonText('Open').onClick(() => this.plugin.showDiagnostics()));
  }
}

class YandexDiskSyncPlugin extends Plugin {

  progressTimer = null;

  async onload() {
    this.log = [];
    this.index = createEmptyIndex();
    this.indexMeta = { hash: null, version: INDEX_FILE_VERSION };
    this.indexHash = null;
    this._indexDirEnsured = false;
    this._indexFileKnownExists = false;
    this._persistedExtra = {};
    this._pendingRenames = new Map();
    this.currentRun = null;
    this.statusBar = null;

    await this.loadSettings();
    // One-time migration: if vaultFolderName is unset or legacy 'vault', apply suggested vault name
    try {
      if (!this.settings._autoVaultNameApplied && (!this.settings.vaultFolderName || this.settings.vaultFolderName === 'vault')) {
        this.settings.vaultFolderName = this.getSuggestedVaultFolderName();
        this.settings._autoVaultNameApplied = true;
        await this.saveSettings();
      }
    } catch (_) { }

    this.addCommand({ id: 'sync-now', name: 'Sync now', callback: () => this.syncNow(false) });
    this.addCommand({ id: 'dry-run', name: 'Dry-run (plan only)', callback: () => this.syncNow(true) });
    this.addCommand({ id: 'open-progress', name: 'Open sync progress', callback: () => this.openProgress() });
    this.addCommand({ id: 'create-zip-backup', name: 'Create ZIP backup', callback: () => this.createZipBackup() });
    this.addCommand({ id: 'diagnostics', name: 'Diagnostics', callback: () => this.showDiagnostics() });

    this.settingTab = new YandexDiskSyncSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);

    this.resetAutoSyncTimer();

    if (this.settings.showStatusBar) this.initStatusBar();
    this.initRibbon();

    // Optional: run sync on startup after layout is ready
    if (this.settings.syncOnStartup) {
      const start = () => {
        if (this.settings.accessToken) this.syncNow(false).catch(() => { });
      };
      const delayMs = Math.max(0, (Number(this.settings.syncOnStartupDelaySec) || 0) * 1000);
      try {
        if (this.app?.workspace?.onLayoutReady) this.app.workspace.onLayoutReady(() => setTimeout(start, delayMs));
        else setTimeout(start, Math.max(2000, delayMs));
      } catch (_) {
        setTimeout(start, Math.max(2000, delayMs));
      }
    }

    this.registerEvent(this.app.vault.on('modify', (f) => this.onLocalEvent('modify', f)));
    this.registerEvent(this.app.vault.on('create', (f) => this.onLocalEvent('create', f)));
    this.registerEvent(this.app.vault.on('delete', (f) => this.onLocalEvent('delete', f)));
    this.registerEvent(this.app.vault.on('rename', (f, oldPath) => this.onLocalEvent('rename', f, oldPath)));

    this.logInfo('Loaded Yandex Disk Sync');
  }

  onunload() {
    this.cancelCurrentRun();
    if (this._autoTimer) {
      clearInterval(this._autoTimer);
      this._autoTimer = null;
    }
    this.progressModal?.close();
    this.progressModal = null;
    this.stopProgressTimer();
  }

  detectLocale() {
    try {
      const lang = typeof getLanguage === 'function' 
        ? getLanguage().toString().toLowerCase() 
        : 'en'
      return lang?.startsWith('ru') ? 'ru' : 'en';
    } catch {
      return 'en';
    }
  }

  t(key) {
    this.locale ??= this.detectLocale(); // Cache locale on first use
    return I18N[this.locale]?.[key] ?? I18N.en?.[key] ?? key;
  }

  isMobileDevice() {
    try {
      return !!(Platform?.isMobileApp || Platform?.isMobile);
    } catch (_) {
      return false;
    }
  }

  getEffectiveConcurrency(kind, ops) {
    const configured = kind === 'upload' ? this.settings.uploadConcurrency : this.settings.downloadConcurrency;
    const base = Math.max(1, Number(configured) || 1);
    if (!this.isMobileDevice()) return base;
    const items = Array.isArray(ops) ? ops : [];
    const hasLarge = items.some((op) => {
      const size = kind === 'upload' ? op?.from?.size : op?.remote?.size;
      return Number(size) >= MOBILE_LARGE_FILE_BYTES;
    });
    if (hasLarge && base > 1) {
      this.logWarn(`${kind} concurrency limited to 1 on mobile for large files (>= ${Math.round(MOBILE_LARGE_FILE_BYTES / (1024 * 1024))}MB)`);
      return 1;
    }
    const capped = Math.min(2, base);
    if (capped !== base) this.logInfo(`${kind} concurrency capped at ${capped} on mobile`);
    return capped;
  }

  getEffectiveMaxSizeMB() {
    const desktop = Number(this.settings.maxSizeDesktopMB);
    const mobile = Number(this.settings.maxSizeMobileMB);
    const legacy = Number(this.settings.maxSizeMB);
    if (this.isMobileDevice()) {
      if (Number.isFinite(mobile) && mobile > 0) return mobile;
      if (Number.isFinite(legacy) && legacy > 0) return legacy;
    }
    if (Number.isFinite(desktop) && desktop > 0) return desktop;
    if (Number.isFinite(legacy) && legacy > 0) return legacy;
    return 0;
  }

  async loadSettings() {
    const data = await this.loadData();
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data?.settings || {});

    // Legacy migration: if old maxSizeMB exists, propagate to new fields when unset
    if (this.settings.maxSizeMB && (!this.settings.maxSizeDesktopMB || !this.settings.maxSizeMobileMB)) {
      if (!this.settings.maxSizeDesktopMB) this.settings.maxSizeDesktopMB = this.settings.maxSizeMB;
      if (!this.settings.maxSizeMobileMB) this.settings.maxSizeMobileMB = this.settings.maxSizeMB;
    }

    this._persistedExtra = {};
    if (data && typeof data === 'object') {
      for (const key of Object.keys(data)) {
        if (key === 'settings' || key === 'index' || key === 'indexMeta') continue;
        this._persistedExtra[key] = data[key];
      }
    }

    const storedMeta = data && typeof data.indexMeta === 'object' ? data.indexMeta : null;
    const { index, hash, existed } = await this.readIndexFile();
    this.index = index;
    this.indexHash = hash || await computeIndexHash(index);
    this.indexMeta = { hash: this.indexHash, version: INDEX_FILE_VERSION };
    if (!existed) {
      try {
        const rebuiltHash = await this.writeIndexFile(this.index);
        this.indexHash = rebuiltHash;
        this.indexMeta.hash = rebuiltHash;
      } catch (e) {
        this.logWarn(`Не удалось создать файл индекса: ${e?.message || e}`);
      }
    }

    if ((storedMeta && storedMeta.hash) !== this.indexMeta.hash) {
      try {
        await this.saveData(Object.assign({}, this._persistedExtra, { settings: this.settings, indexMeta: this.indexMeta }));
      } catch (e) {
        this.logWarn(`Не удалось обновить данные настроек: ${e?.message || e}`);
      }
    }

    this.invalidateIgnoreCache();
  }

  async saveSettings() {
    await this.persistIndexIfNeeded(false);
    try {
      await this.saveData(Object.assign({}, this._persistedExtra, { settings: this.settings, indexMeta: this.indexMeta }));
    } catch (e) {
      this.logWarn(`Не удалось сохранить настройки: ${e?.message || e}`);
    }
  }

  getPluginId() {
    return this.manifest?.id || 'yandex-disk-sync';
  }

  getPluginDataDir() {
    const pluginId = this.getPluginId();
    const dir = this.manifest?.dir;
    if (dir) return normalizePath(dir);
    return pathJoin('.obsidian', 'plugins', pluginId);
  }

  getAbsolutePath(vaultRelPath) {
    try {
      const adapter = this.app?.vault?.adapter;
      const base = adapter?.getBasePath ? adapter.getBasePath() : adapter?.basePath;
      if (!base) return null;
      return normalizePath(pathJoin(base, vaultRelPath));
    } catch (_) {
      return null;
    }
  }

  getIndexFilePath() {
    return pathJoin(this.getPluginDataDir(), INDEX_FILE_NAME);
  }

  async ensureIndexDir() {
    if (this._indexDirEnsured) return;
    try {
      const adapter = this.app?.vault?.adapter;
      if (!adapter) return;
      const dir = this.getPluginDataDir();
      if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
      this._indexDirEnsured = true;
    } catch (e) {
      this.logWarn(`Failed to create index directory: ${e?.message || e}`);
    }
  }

  async indexFileExists() {
    try {
      const adapter = this.app?.vault?.adapter;
      if (!adapter) return false;
      const exists = await adapter.exists(this.getIndexFilePath());
      this._indexFileKnownExists = exists;
      return exists;
    } catch (e) {
      this._indexFileKnownExists = false;
      return false;
    }
  }

  async readIndexFile() {
    const adapter = this.app?.vault?.adapter;
    if (!adapter) {
      const empty = createEmptyIndex();
      return { index: empty, hash: await computeIndexHash(empty), existed: false };
    }
    try {
      const filePath = this.getIndexFilePath();
      const exists = await adapter.exists(filePath);
      if (!exists) {
        this._indexFileKnownExists = false;
        const empty = createEmptyIndex();
        return { index: empty, hash: await computeIndexHash(empty), existed: false };
      }
      const raw = await adapter.read(filePath);
      let parsed = {};
      if (raw && raw.trim().length) {
        try { parsed = JSON.parse(raw); }
        catch (err) {
          this.logWarn(`Index is corrupted, will be rebuilt: ${err?.message || err}`);
          parsed = {};
        }
      }
      const body = parsed && typeof parsed === 'object' ? parsed : {};
      const filesSource = body.files && typeof body.files === 'object' ? body.files : {};
      const files = {};
      for (const key of Object.keys(filesSource)) files[key] = filesSource[key];
      const lastSyncAt = typeof body.lastSyncAt === 'string' ? body.lastSyncAt : null;
      const index = { files, lastSyncAt };
      const hash = await computeIndexHash(index);
      this._indexFileKnownExists = true;
      return { index, hash, existed: true };
    } catch (e) {
      this._indexFileKnownExists = false;
      this.logWarn(`Failed to read index file: ${e?.message || e}`);
      return { index: createEmptyIndex(), hash: null, existed: false };
    }
  }

  async writeIndexFile(index) {
    const adapter = this.app?.vault?.adapter;
    if (!adapter) throw new Error('Vault adapter unavailable');
    await this.ensureIndexDir();
    const filesSource = index.files && typeof index.files === 'object' ? index.files : {};
    const files = {};
    for (const key of Object.keys(filesSource)) files[key] = filesSource[key];
    const payload = {
      version: INDEX_FILE_VERSION,
      lastSyncAt: typeof index.lastSyncAt === 'string' ? index.lastSyncAt : null,
      files,
    };
    await adapter.write(this.getIndexFilePath(), JSON.stringify(payload));
    this._indexFileKnownExists = true;
    return await computeIndexHash(payload);
  }

  async persistIndexIfNeeded(force = false) {
    const current = this.index && typeof this.index === 'object' ? this.index : createEmptyIndex();
    const newHash = await computeIndexHash(current);
    let needWrite = force || !this.indexHash || this.indexHash !== newHash;
    if (!needWrite) {
      if (!this._indexFileKnownExists) {
        const exists = await this.indexFileExists();
        needWrite = !exists;
      }
    }
    if (needWrite) {
      try {
        const writtenHash = await this.writeIndexFile(current);
        this.indexHash = writtenHash;
        this.indexMeta = { hash: writtenHash, version: INDEX_FILE_VERSION };
        return;
      } catch (e) {
        this.logWarn(`Не удалось обновить файл индекса: ${e?.message || e}`);
      }
    }
    this.indexHash = newHash;
    this.indexMeta = { hash: newHash, version: INDEX_FILE_VERSION };
  }

  async deleteTargetIfFile(targetPath) {
    try {
      const existing = this.app?.vault?.getAbstractFileByPath?.(targetPath);
      if (existing && existing instanceof TFile) {
        await this.app.vault.delete(existing);
        this.logInfo(`Deleted existing file before write: ${targetPath}`);
      }
    } catch (e) {
      this.logWarn(`Failed to delete existing file before write ${targetPath}: ${e?.message || e}`);
    }
  }

  initStatusBar() {
    try {
      this.statusBar = this.addStatusBarItem();
      try { this.statusBar.addClass('yds-status-bar'); }
      catch (_) { this.statusBar.classList?.add('yds-status-bar'); }
      this.statusBar.onclick = () => this.openProgress();
      this.updateStatusBar('Idle');
    } catch (_) { }
  }

  initRibbon() {
    try {
      this.ribbonEl = this.addRibbonIcon(
        'refresh-ccw',
        'Yandex Disk Sync — Sync now',
        async () => {
          if (this.currentRun?.active) {
            new Notice('Sync is already running');
            this.openProgress();
            return;
          }
          await this.syncNow(false);
        },
      );
      this.ribbonEl.addClass('yandex-disk-sync-ribbon');
    } catch (_) { }
  }

  updateStatusBar(state) {
    if (!this.statusBar) return;
    const run = this.currentRun;
    const total = run?.total || 0;
    const done = run?.done || 0;
    const failed = run?.failed || 0;
    const processed = done + failed;
    let txt;
    if (run?.active) {
      txt = total ? `YDS: ${state} ${processed}/${total}` : `YDS: ${state}...`;
    } else if (failed > 0) {
      txt = `YDS: ${state} (${failed} failed)`;
    } else if (total > 0) {
      txt = `YDS: ${state} (${done})`;
    } else {
      txt = `YDS: ${state}`;
    }
    this.statusBar.textContent = txt;
    try {
      if (this.ribbonEl) {
        this.ribbonEl.setAttribute('aria-label', txt);
        this.ribbonEl.setAttribute('title', txt);
        if (run?.active) this.ribbonEl.addClass?.('is-running');
        else this.ribbonEl.removeClass?.('is-running');
      }
    } catch (_) { }
    const stateClasses = ['is-running', 'is-throttled', 'is-error', 'is-done'];
    for (const cls of stateClasses) {
      try { this.statusBar.removeClass(cls); }
      catch (_) { this.statusBar.classList?.remove(cls); }
    }
    const classMap = {
      Planning: 'is-running',
      Running: 'is-running',
      Uploading: 'is-running',
      Downloading: 'is-running',
      Throttled: 'is-throttled',
      Error: 'is-error',
      Done: 'is-done',
    };
    const cls = classMap[state];
    if (cls) {
      try { this.statusBar.addClass(cls); }
      catch (_) { this.statusBar.classList?.add(cls); }
    }
    this.statusBar.title = `Last sync: ${this.index.lastSyncAt || 'never'}`;
  }

  openProgress() {
    if (!this.progressModal) {
      this.progressModal = new ProgressModal(this.app, this);
    }
    this.progressModal.open();
  }

  startProgressTimer() {
    this.progressTimer ??= setInterval(
      () => this.progressModal?.renderProgress(), 500
    );
  }

  stopProgressTimer() {
    if (this.progressTimer) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
  }

  startRun(dryRun, planCount = 0) {
    this.currentRun = {
      active: true,
      dryRun: !!dryRun,
      ok: null,
      startAt: Date.now(),
      phase: 'Planning',
      currentOpRel: '',
      lastError: '',
      total: planCount,
      done: 0,
      failed: 0,
      queued: planCount,
      canceled: false,
      lastOps: [],
      recentOps: [],
      counts: { upload: { queued: 0, done: 0 }, download: { queued: 0, done: 0 }, del: { queued: 0, done: 0 }, conflict: { queued: 0, done: 0 } },
    };
    this.updateStatusBar('Planning');
    this.startProgressTimer();
    this.progressModal?.renderProgress();
  }

  setRunPlan(plan) {
    const c = { upload: 0, download: 0, del: 0, conflict: 0 };
    for (const op of plan) {
      if (op.type === 'upload' || op.type === 'remote-move') c.upload++;
      else if (op.type === 'download') c.download++;
      else if (op.type === 'remote-delete' || op.type === 'local-delete') c.del++;
      else if (op.type === 'conflict') c.conflict++;
    }
    const r = this.currentRun;
    if (!r) return;
    r.total = plan.length;
    r.queued = plan.length;
    r.counts.upload.queued = c.upload;
    r.counts.download.queued = c.download;
    r.counts.del.queued = c.del;
    r.counts.conflict.queued = c.conflict;
    this.updateStatusBar('Running');
  }

  finishRun(ok) {
    const r = this.currentRun;
    if (!r) return;
    r.active = false;
    r.ok = !!ok;
    r.endAt = Date.now();
    this.updateStatusBar(ok ? 'Done' : 'Error');
    this.stopProgressTimer();
    this.progressModal?.renderProgress();
  }

  cancelCurrentRun() {
    if (this.currentRun?.active) {
      this.currentRun.canceled = true;
      this.logWarn('Cancellation requested by user');
    }
  }

  reportOpStart(op) {
    const r = this.currentRun; if (!r) return;
    r.phase = op.type;
    r.currentOpRel = op.rel || '';
    this.updateStatusBar(op.type === 'upload' ? 'Uploading' : op.type === 'download' ? 'Downloading' : 'Running');
  }
  reportOpEnd(op, ok, errMsg) {
    const r = this.currentRun; if (!r) return;
    r.done += ok ? 1 : 0;
    r.failed += ok ? 0 : 1;
    if (!ok && errMsg) r.lastError = errMsg;
    r.queued = Math.max(0, r.queued - 1);
    const bucket = (op.type === 'upload' || op.type === 'remote-move') ? 'upload' : op.type === 'download' ? 'download' : op.type === 'conflict' ? 'conflict' : 'del';
    if (r.counts[bucket]) {
      r.counts[bucket].done += ok ? 1 : 0;
      r.counts[bucket].queued = Math.max(0, r.counts[bucket].queued - 1);
    }
    const line = `${ok ? 'OK' : 'FAIL'} ${op.type} ${op.rel || ''}` + (op.toAbs ? ` -> ${op.toAbs}` : '') + (op.fromAbs ? ` <- ${op.fromAbs}` : '') + (ok ? '' : ` — ${errMsg || ''}`);
    r.lastOps.push(line);
    r.recentOps ??= [];
    r.recentOps.push({ ok: !!ok, type: op.type, rel: op.rel || '', errMsg: ok ? '' : (errMsg || ''), at: Date.now() });
    const cap = Math.max(1, this.settings.progressLines || 25);
    while (r.lastOps.length > cap) r.lastOps.shift();
    while (r.recentOps.length > cap) r.recentOps.shift();
  }

  getProgressSummary() {
    const r = this.currentRun;
    if (!r) return 'No active sync.';
    const elapsed = ((Date.now() - r.startAt) / 1000).toFixed(1);
    const uploadTotal = r.counts.upload.done + r.counts.upload.queued;
    const downloadTotal = r.counts.download.done + r.counts.download.queued;
    const deleteTotal = r.counts.del.done + r.counts.del.queued;
    const conflictTotal = r.counts.conflict.done + r.counts.conflict.queued;
    const countsLineParts = [
      `Uploads: ${r.counts.upload.done}/${uploadTotal}`,
      `Downloads: ${r.counts.download.done}/${downloadTotal}`,
      `Deletes: ${r.counts.del.done}/${deleteTotal}`,
    ];
    if (conflictTotal) countsLineParts.push(`Conflicts: ${r.counts.conflict.done}/${conflictTotal}`);
    const header = [
      `Phase: ${r.phase}${r.canceled ? ' (cancelling...)' : ''}`,
      `Progress: ${r.done}/${r.total} (failed ${r.failed}, queued ${r.queued})`,
      countsLineParts.join('  '),
      `Elapsed: ${elapsed}s`,
      '',
      'Recent ops:',
      ...(r.lastOps.length ? r.lastOps.slice().reverse() : ['(none)']),
    ].join('\n');
    return header;
  }

  resetAutoSyncTimer() {
    if (this._autoTimer) clearInterval(this._autoTimer);
    const minutes = this.settings.autoSyncIntervalMin;
    if (minutes > 0) {
      this._autoTimer = setInterval(() => this.syncNow(false).catch(() => { }), minutes * 60 * 1000);
      try {
        if (this.registerInterval) {
          this.registerInterval(this._autoTimer);
        }
      } catch (_) { }
    }
  }

  logInfo(msg) {
    const line = `[${nowIso()}] INFO ${msg}`;
    const pluginId = this.getPluginId();
    console.log(`[${pluginId}]`, msg);
    this.log.push(line);
    if (this.log.length > this.settings.logLimit) this.log.shift();
  }
  logWarn(msg) {
    const line = `[${nowIso()}] WARN ${msg}`;
    const pluginId = this.getPluginId();
    console.warn(`[${pluginId}]`, msg);
    this.log.push(line);
    if (this.log.length > this.settings.logLimit) this.log.shift();
  }
  logError(msg) {
    const line = `[${nowIso()}] ERROR ${msg}`;
    const pluginId = this.getPluginId();
    console.error(`[${pluginId}]`, msg);
    this.log.push(line);
    if (this.log.length > this.settings.logLimit) this.log.shift();
  }

  async showDiagnostics() {
    const token = this.settings.accessToken || '';
    const tokenTail = token ? token.slice(-6) : '';
    const api = this.lastApiCheck;
    const lines = Math.max(1, Math.min(this.settings.logLimit || 500, Number(this.settings.diagnosticsLines || 50)));
    const summary = [
      `Local scope: ${this.settings.localBasePath || '(root)'}`,
      `Remote base: ${this.getRemoteBase()}`,
      `Sync mode: ${this.settings.syncMode}, Delete: ${this.settings.deletePolicy}`,
      `Conflict: ${this.settings.conflictStrategy}${this.settings.conflictStrategy === 'newest-wins' ? ` (tolerance ${this.settings.timeSkewToleranceSec || 0}s)` : ''}`,
      `Concurrency: up ${this.settings.uploadConcurrency}, down ${this.settings.downloadConcurrency}`,
      `Auto-sync: ${this.settings.autoSyncIntervalMin} min`,
      `OAuth base: ${this.getOAuthBase()}`,
      `Client ID set: ${this.settings.clientId ? 'yes' : 'no'}`,
      `Token present: ${token ? 'yes' : 'no'}${token ? ` (****${tokenTail})` : ''}`,
      `Scopes: ${this.settings.oauthScopes ? this.settings.oauthScopes : '(app defaults)'}`,
      `API check: ${api ? (api.ok ? `OK for ${api.path || this.settings.remoteBasePath}` : `ERROR ${api.error}`) : 'not run'}${api?.at ? ` at ${api.at}` : ''}`,
      `Last sync: ${this.index.lastSyncAt || 'never'}`,
      `Items indexed: ${Object.keys(this.index.files).length}`,
      `Last HTTP error: ${this.lastHttpError || '-'}`,
      '',
      'Recent log (newest first):',
      ...this.log.slice(-lines).reverse(),
    ].join('\n');
    const modal = new DiagnosticsModal(this.app, summary);
    modal.open();

    // Refresh API status in background and update modal text when ready
    if (this.settings.accessToken) {
      this.verifyToken(true)
        .then(() => {
          const api2 = this.lastApiCheck;
          const lines2 = Math.max(1, Math.min(this.settings.logLimit || 500, Number(this.settings.diagnosticsLines || 50)));
          const updated = [
            `Local scope: ${this.settings.localBasePath || '(root)'}`,
            `Remote base: ${this.settings.remoteBasePath}`,
            `Sync mode: ${this.settings.syncMode}, Delete: ${this.settings.deletePolicy}`,
            `Concurrency: up ${this.settings.uploadConcurrency}, down ${this.settings.downloadConcurrency}`,
            `Auto-sync: ${this.settings.autoSyncIntervalMin} min`,
            `OAuth base: ${this.getOAuthBase()}`,
            `Client ID set: ${this.settings.clientId ? 'yes' : 'no'}`,
            `Token present: ${token ? 'yes' : 'no'}${token ? ` (****${tokenTail})` : ''}`,
            `Scopes: ${this.settings.oauthScopes ? this.settings.oauthScopes : '(app defaults)'}`,
            `API check: ${api2 ? (api2.ok ? `OK for ${api2.path || this.settings.remoteBasePath}` : `ERROR ${api2.error}`) : 'not run'}${api2?.at ? ` at ${api2.at}` : ''}`,
            `Last sync: ${this.index.lastSyncAt || 'never'}`,
            `Items indexed: ${Object.keys(this.index.files).length}`,
            `Last HTTP error: ${this.lastHttpError || '-'}`,
            '',
            'Recent log (newest first):',
            ...this.log.slice(-lines2).reverse(),
          ].join('\n');
          modal.setText(updated);
        })
        .catch(() => { });
    }
  }

  onLocalEvent(type, file, oldPath) {
    if (!(file?.path)) return;
    const rel = this.toLocalRel(file.path);
    const inNewScope = this.inScope(rel, file.path) && !this.matchesIgnore(rel);
    this._pendingRenames ??= new Map();

    if (type === 'rename' && oldPath && !(file instanceof TFolder)) {
      const oldRel = this.toLocalRel(oldPath);
      const inOldScope = this.inScope(oldRel, oldPath) && !this.matchesIgnore(oldRel);
      if (inOldScope && inNewScope && oldRel !== rel) {
        const origin = this._pendingRenames.get(oldRel) || oldRel;
        this._pendingRenames.delete(oldRel);
        if (origin !== rel) this._pendingRenames.set(rel, origin);
      } else if (inOldScope) {
        this._pendingRenames.delete(oldRel);
      }
    } else if (type === 'delete') {
      this._pendingRenames.delete(rel);
    }

    if (!inNewScope) return;
    this.logInfo(`Local event: ${type} ${rel}${oldPath ? ` (from ${oldPath})` : ''}`);
  }

  getOAuthBase() {
    const base = (this.settings.oauthBaseUrl || DEFAULT_SETTINGS.oauthBaseUrl).replace(/\/+$/, '');
    return base;
  }

  getSuggestedVaultFolderName() {
    try {
      const name = (this.app?.vault?.getName && this.app.vault.getName()) || 'vault';
      const normalized = normalizePath(String(name).trim() || 'vault');
      const cleaned = normalized.replace(/[\\/]+/g, '');
      return cleaned || 'vault';
    } catch (_) {
      return 'vault';
    }
  }

  getRemoteBase() {
    // Root may be 'app:/', 'disk:/Some', etc. Always append the vault subfolder name.
    let base = (this.settings.remoteBasePath || 'app:/').replace(/\/+$/, '');
    let folder = (this.settings.vaultFolderName || this.getSuggestedVaultFolderName() || 'vault').trim();
    if (folder) {
      folder = normalizePath(folder);
      folder = folder.replace(/[\\/]+/g, '');
    }
    if (!folder) folder = this.getSuggestedVaultFolderName() || 'vault';
    return `${base}/${folder}`;
  }

  getRemoteBackupBase() {
    const base = (this.settings.remoteBasePath || 'app:/').replace(/\/+$/, '');
    let folder = (this.settings.vaultFolderName || this.getSuggestedVaultFolderName() || 'vault').trim();
    if (folder) {
      folder = normalizePath(folder).replace(/[\\/]+/g, '');
    }
    if (!folder) folder = this.getSuggestedVaultFolderName() || 'vault';
    return `${base}/_backups/${folder}`;
  }

  async pruneOldBackups(backupBase, keepCount) {
    const keep = Math.max(0, Math.floor(Number(keepCount) || 0));
    if (keep <= 0) return 0;
    const fields = '_embedded.items.name,_embedded.items.type,_embedded.items.path,_embedded.items.modified';
    const data = await this.ydGetResource(backupBase, { limit: 200, fields });
    const items = (data?._embedded?.items || [])
      .filter((it) => it.type === 'file' && String(it.name || '').toLowerCase().endsWith('.zip'))
      .sort((a, b) => String(b.name || '').localeCompare(String(a.name || '')));
    const toDelete = items.slice(keep);
    let deleted = 0;
    for (const item of toDelete) {
      try {
        await this.ydDelete(item.path, false);
        deleted++;
        this.logInfo(`Pruned old backup: ${item.name}`);
      } catch (e) {
        this.logWarn(`Failed to prune old backup ${item.name}: ${e?.message || e}`);
      }
    }
    return deleted;
  }

  async createZipBackup() {
    if (this._backupRunning) {
      new Notice('ZIP backup is already running');
      return null;
    }
    if (this.currentRun?.active) {
      new Notice('Wait for sync to finish before creating a backup');
      return null;
    }
    if (!this.settings.accessToken) {
      new Notice('Connect account in settings first.');
      return null;
    }

    this._backupRunning = true;
    this.progressModal?.renderProgress();
    try {
      const scope = this.settings.backupScope || 'notes-only';
      const maxTotalBytes = Math.max(1, Number(this.settings.backupMaxTotalMB) || 50) * MB;
      const allLocal = this.listLocalFilesInScope();
      const selected = scope === 'all'
        ? allLocal
        : allLocal.filter((f) => BACKUP_NOTE_EXTS.has(f.ext));

      if (!selected.length) {
        new Notice('No files found to back up');
        return null;
      }

      new Notice(`Creating ZIP backup (${selected.length} files)...`);
      this.logInfo(`ZIP backup started: scope=${scope}, candidates=${selected.length}`);

      const entries = [];
      let totalRawBytes = 0;
      let skippedByCap = 0;
      for (const item of selected) {
        if (totalRawBytes + item.size > maxTotalBytes) {
          skippedByCap++;
          continue;
        }
        const data = await this.app.vault.readBinary(item.tfile);
        entries.push({ name: item.rel, data, mtime: item.mtime });
        totalRawBytes += item.size;
      }

      if (!entries.length) {
        new Notice('No files fit within backup size limit');
        return null;
      }

      const zipBytes = await buildZipArchive(entries);
      const vaultName = (this.settings.vaultFolderName || this.getSuggestedVaultFolderName() || 'vault').replace(/[\\/]+/g, '');
      const ts = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
      const fileName = `${vaultName}-${ts}.zip`;
      const backupBase = this.getRemoteBackupBase();
      const remoteZipPath = `${backupBase}/${fileName}`;

      this.resetEnsuredFoldersCache();
      await this.ydEnsureFolder(backupBase);
      const href = await this.ydGetUploadHref(remoteZipPath, true);
      await this.http('PUT', href, { body: zipBytes, contentType: 'application/zip' });

      const pruned = await this.pruneOldBackups(backupBase, this.settings.backupKeepCount);
      const sizeKb = (zipBytes.length / 1024).toFixed(1);
      const msg = `ZIP backup saved: ${fileName} (${entries.length} files, ${sizeKb} KB` +
        (skippedByCap ? `, skipped ${skippedByCap} over limit` : '') +
        (pruned ? `, pruned ${pruned} old` : '') + ')';
      this.logInfo(msg);
      new Notice(msg);
      return { fileName, remoteZipPath, filesCount: entries.length, bytes: zipBytes.length, pruned };
    } catch (e) {
      const msg = e?.message || String(e);
      this.logError(`ZIP backup failed: ${msg}`);
      new Notice(`ZIP backup failed: ${msg}`);
      return null;
    } finally {
      this._backupRunning = false;
      this.progressModal?.renderProgress();
    }
  }

  // OAuth helpers
  startOAuthFlow() {
    if (!this.settings.clientId) {
      new Notice('Set Client ID first.');
      return;
    }
    const base = this.getOAuthBase();
    const scopes = (this.settings.oauthScopes || '').trim();
    const url = `${base}/authorize?response_type=token&client_id=${encodeURIComponent(this.settings.clientId)}${scopes ? `&scope=${encodeURIComponent(scopes)}` : ''}`;
    try {
      // Desktop: open external browser via electron if available
      const electron = require('electron');
      if (electron?.shell?.openExternal) {
        electron.shell.openExternal(url);
      } else {
        window.open(url, '_blank');
      }
    } catch (_) {
      window.open(url, '_blank');
    }
    new Notice('Browser opened. Authorize the app, then copy access_token from the URL into Access token.');
  }

  openOAuthManagement() {
    const url = this.getOAuthBase();
    try {
      const electron = require('electron');
      if (electron?.shell?.openExternal) return electron.shell.openExternal(url);
    } catch (_) { }
    window.open(url, '_blank');
  }

  async verifyToken(silent = false) {
    // Verify by requesting an upload URL in the base path (does not modify data)
    const basePath = (this.getRemoteBase() || '/').replace(/\/+$/, '') || '/';
    try {
      const probe = `${basePath}/${'.obsidian-yandex-disk-sync-probe'}`;
      await this.ydGetUploadHref(probe, false);
      this.lastApiCheck = { ok: true, path: basePath, at: nowIso() };
      if (!silent) new Notice('Yandex Disk access verified');
      this.logInfo(`API access OK for base ${basePath}`);
      return this.lastApiCheck;
    } catch (e) {
      const msg = e?.message || String(e);
      this.lastApiCheck = { ok: false, error: msg, at: nowIso() };
      if (!silent) new Notice(`Token verification failed: ${msg}`);
      this.logError(`Token verification failed: ${msg}`);
      throw e;
    }
  }

  // Scope helpers
  toLocalRel(fullPath) {
    const base = this.settings.localBasePath ? normalizeRelPath(this.settings.localBasePath) + '/' : '';
    if (!base) return normalizeRelPath(fullPath);
    if (fullPath.startsWith(base)) return normalizeRelPath(fullPath.slice(base.length));
    return normalizeRelPath(fullPath);
  }
  fromLocalRel(rel) {
    const base = this.settings.localBasePath ? normalizeRelPath(this.settings.localBasePath) + '/' : '';
    return normalizeRelPath(base + rel);
  }
  inScope(rel, fullPath) {
    if (!this.settings.localBasePath) return true;
    const base = normalizeRelPath(this.settings.localBasePath);
    if (!base) return true;
    const candidateSource = fullPath != null ? fullPath : rel != null ? rel : '';
    const candidate = normalizeRelPath(candidateSource);
    if (!candidate) return false;
    if (candidate === base) return true;
    return candidate.startsWith(`${base}/`);
  }
  matchesIgnore(rel) {
    if (!this._ignoreCache) {
      this._ignoreCache = this.settings.ignorePatterns.map(globToRegExp);
    }
    return this._ignoreCache.some((re) => re.test(rel));
  }

  allowRemoteItem(item) {
    const relPath = item?.rel || '';
    if (this.matchesIgnore(relPath)) return false;
    const ext = getExt(relPath);
    const excludedExts = Array.isArray(this.settings.excludeExtensions) ? this.settings.excludeExtensions : [];
    if (excludedExts.includes(ext)) return false;
    const limitMb = this.getEffectiveMaxSizeMB();
    if (limitMb > 0) {
      const sizeLimit = limitMb * MB;
      if (Number(item?.size) > sizeLimit) return false;
    }
    return true;
  }

  invalidateIgnoreCache() {
    this._ignoreCache = null;
  }

  // HTTP wrapper with token + backoff for 429; supports no-retry statuses
  async http(method, url, opts = {}, isBinary = false) {
    const isPreSignedTransfer = /^https:\/\/(downloader|uploader\d*)\./i.test(url || '');
    const skipAuth = !!opts.noAuth || isPreSignedTransfer;
    const headers = Object.assign({}, opts.headers || {});
    if (!skipAuth) {
      const token = this.settings.accessToken;
      if (!token) throw new Error('Not connected: access token missing');
      headers.Authorization = `OAuth ${token}`;
    }
    const maxAttempts = Math.max(1, Number(opts.maxAttempts || 5));
    const noRetryStatuses = new Set(opts.noRetryStatuses || []);
    let attempt = 0;
    while (true) {
      attempt++;
      try {
        const res = await requestUrl({ url, method, headers, body: opts.body, contentType: opts.contentType });
        if (res.status === 429) {
          const ra = Number(res.headers['retry-after'] || res.headers['Retry-After'] || 1);
          const waitMs = Math.max(1000, ra * 1000);
          this.logWarn(`429 received, retrying after ${waitMs}ms`);
          try { this.updateStatusBar('Throttled'); } catch (_) { }
          await delay(waitMs);
          continue;
        }
        if (res.status >= 400) {
          const err = new Error(`HTTP ${res.status}: ${res.text || ''}`);
          err.status = res.status;
          err.text = res.text;
          throw err;
        }
        if (opts.returnHeaders) {
          return {
            body: isBinary ? res.arrayBuffer : (opts.expectJson ? res.json : res),
            headers: res.headers,
            status: res.status
          };
        }
        return isBinary ? res.arrayBuffer : (opts.expectJson ? res.json : res);
      } catch (e) {
        const status = e?.status || e?.response?.status;
        const body = e?.text || e?.response?.text;
        const msg = status ? `HTTP ${status}${body ? `: ${String(body).slice(0, 200)}` : ''}` : (e?.message || String(e));
        this.lastHttpError = msg;
        const shouldRetry = !(noRetryStatuses.has?.(status)) && attempt < maxAttempts;
        if (!shouldRetry) {
          if (e instanceof Error) {
            try {
              if (msg && e.message !== msg) e.message = msg;
            } catch (_) { }
            throw e;
          }
          const err = new Error(msg);
          try { err.cause = e; } catch (_) { }
          throw err;
        }
        const backoff = Math.min(1000 * Math.pow(2, attempt - 1), 8000);
        this.logWarn(`HTTP error (attempt ${attempt}): ${msg}. Retrying in ${backoff}ms`);
        await delay(backoff);
      }
    }
  }

  // Yandex Disk API
  async ydGetResource(path, params = {}) {
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    q.set('path', path);
    const url = `${API_BASE}/resources?${q.toString()}`;
    const data = await this.http('GET', url, { expectJson: true });
    return data;
  }

  async ydGetFileMeta(absPath, rel) {
    const fields = 'name,type,path,size,md5,sha256,modified,revision';
    const it = await this.ydGetResource(absPath, { fields });
    if (!it || it.type !== 'file') return null;
    return {
      path: it.path || absPath,
      name: it.name,
      size: it.size,
      md5: it.md5,
      sha256: it.sha256,
      modified: it.modified,
      revision: it.revision,
      rel: rel || this.remoteAbsToRel(it.path || absPath, this.getRemoteBase()),
    };
  }

  async ydListFolderRecursive(basePath) {
    const files = [];
    const fields = '_embedded.items.name,_embedded.items.type,_embedded.items.path,_embedded.items.size,_embedded.items.md5,_embedded.items.sha256,_embedded.items.modified,_embedded.items.revision';

    // Directories are scanned in parallel batches (BFS wave order for convenient batching).
    // The speed gain is significant compared to sequential scanning, especially for folders with many subdirs. 
    // The concurrency is limited to avoid hitting API rate limits.
    const DIR_CONCURRENCY = this.getEffectiveConcurrency('download', []);
    const visited = new Set([basePath]);

    const scanDir = async (p) => {
      const subDirs = []; //result directories to scan in the next wave
      const limit = 200;
      let offset = 0;
      while (true) {
        const data = await this.ydGetResource(p, { limit, offset, fields });
        const items = data?._embedded?.items || [];
        for (const it of items) {
          if (it.type === 'dir') {
            if (!visited.has(it.path)) {
              visited.add(it.path);
              subDirs.push(it.path);
            }
          } else if (it.type === 'file') {
            files.push({
              path: it.path, // absolute on YD
              name: it.name,
              size: it.size,
              md5: it.md5,
              sha256: it.sha256,
              modified: it.modified,
              revision: it.revision,
              rel: this.remoteAbsToRel(it.path, basePath),
            });
          }
        }
        if (items.length < limit) break;
        offset += limit;
      }
      return subDirs;
    };
    
    // Breadth-First Search (BFS) wave by wave up to DIR_CONCURRENCY in parallel
    let wave = [basePath];
    while (wave.length > 0) {
      const nextWave = [];
      for (let i = 0; i < wave.length; i += DIR_CONCURRENCY) {
        const batch = wave.slice(i, i + DIR_CONCURRENCY);
        const results = await Promise.all(batch.map((p) => scanDir(p)));
        for (const subDirs of results) nextWave.push(...subDirs);
      }
      wave = nextWave;
    }

    return files;
  }

  remoteAbsToRel(abs, base) {
    const stripAlias = (p) => (p || '').replace(/^(app:|disk:|trash:)/, '');
    // Normalize both
    let A = stripAlias(abs).replace(/^\/+/, '');
    const baseStr = base || '';
    let B = stripAlias(baseStr).replace(/^\/+/, '');

    if (baseStr.startsWith('app:')) {
      // Yandex expands app:/ to disk:/Приложения/<AppName>/...; drop those two segments from A
      const aSegs = A.split('/');
      if (aSegs.length >= 2) A = aSegs.slice(2).join('/'); else A = aSegs.join('/');
      const bRel = B; // for app:/vault => B = 'vault'
      if (bRel) {
        if (A === bRel) return '';
        if (A.startsWith(bRel + '/')) return A.slice(bRel.length + 1);
      }
      return A;
    }

    // disk:/... base — make relative against B
    if (B && A.startsWith(B)) {
      let rel = A.slice(B.length);
      if (rel.startsWith('/')) rel = rel.slice(1);
      return rel;
    }
    return A;
  }

  async ydGetUploadHref(absPath, overwrite = true) {
    const q = new URLSearchParams({ path: absPath, overwrite: String(!!overwrite) });
    const url = `${API_BASE}/resources/upload?${q.toString()}`;
    const data = await this.http('GET', url, { expectJson: true });
    return data.href;
  }

  async ydGetDownloadHref(absPath) {
    const q = new URLSearchParams({ path: absPath });
    const url = `${API_BASE}/resources/download?${q.toString()}`;
    const data = await this.http('GET', url, { expectJson: true });
    return data.href;
  }

  resetEnsuredFoldersCache() {
    this._ensuredFolders = new Set();
  }

  getParentRemotePath(absPath) {
    const clean = (absPath || '').replace(/\/+$/, '');
    const lastSlash = clean.lastIndexOf('/');
    if (lastSlash <= 0) return '';
    const parent = clean.slice(0, lastSlash);
    if (!parent || parent === 'app:' || parent === 'disk:' || parent === 'trash:') return '';
    return parent;
  }

  async ydEnsureFolder(absPath) {
    const clean = (absPath || '').replace(/\/+$/, '');
    if (!clean || clean === 'app:' || clean === 'disk:' || clean === 'trash:') return;

    // Cache to avoid duplicate API calls within the same sync run.
    this._ensuredFolders ??= new Set();
    if (this._ensuredFolders.has(clean)) return;

    // Ensure parent folders top-down first (Yandex Disk API returns 409 if parent is missing,
    // and Obsidian's requestUrl may not expose the JSON error body on 409).
    const parent = this.getParentRemotePath(clean);
    if (parent && parent !== clean && !this._ensuredFolders.has(parent)) {
      await this.ydEnsureFolder(parent);
    }

    const q = new URLSearchParams({ path: clean });
    const url = `${API_BASE}/resources?${q.toString()}`;
    try {
      await this.http('PUT', url, { maxAttempts: 1, noRetryStatuses: [409] });
      this._ensuredFolders.add(clean);
    } catch (e) {
      const msg = e?.message || '';
      const is409 = e?.status === 409 || msg.includes('HTTP 409') || msg.includes('status 409');
      if (is409) {
        this._ensuredFolders.add(clean);
        return;
      }
      throw e;
    }
  }

  async ydDelete(absPath, permanently = false) {
    const q = new URLSearchParams({ path: absPath, permanently: String(!!permanently) });
    const url = `${API_BASE}/resources?${q.toString()}`;
    await this.http('DELETE', url);
  }

  async ydMove(fromAbs, toAbs, overwrite = true) {
    const q = new URLSearchParams({ from: fromAbs, path: toAbs, overwrite: String(!!overwrite) });
    const url = `${API_BASE}/resources/move?${q.toString()}`;
    await this.http('POST', url);
  }

  remoteAbs(rel) {
    let base = this.getRemoteBase();
    base = base.replace(/\/+$/, '');
    // Support Yandex aliases like app:/, disk:/, trash:
    if (base.startsWith('app:') || base.startsWith('disk:') || base.startsWith('trash:')) {
      return `${base}/${normalizeRelPath(rel)}`;
    }
    if (!base.startsWith('/')) base = '/' + base;
    return `${base}/${normalizeRelPath(rel)}`;
  }

  // Local scanning
  listLocalFilesInScope() {
    const out = [];
    const all = this.app.vault.getAllLoadedFiles();
    const limitMb = this.getEffectiveMaxSizeMB();
    const sizeLimit = limitMb > 0 ? limitMb * MB : Infinity;
    for (const f of all) {
      if (f instanceof TFolder) continue; // folders
      const rel = this.toLocalRel(f.path);
      if (!this.inScope(rel, f.path)) continue;
      if (this.matchesIgnore(rel)) continue;
      const ext = getExt(rel);
      if (this.settings.excludeExtensions.includes(ext)) continue;
      const size = f.stat.size;
      if (sizeLimit !== Infinity && size > sizeLimit) continue;
      out.push({ rel, tfile: f, size, mtime: f.stat.mtime, ctime: f.stat.ctime, ext });
    }
    return out;
  }

  async getLocalFileSha256(tfile) {
    try {
      if (!tfile || typeof this.app?.vault?.readBinary !== 'function') return null;
      const data = await this.app.vault.readBinary(tfile);
      return await computeBufferSha256(data);
    } catch (_) {
      return null;
    }
  }

  // Build a sync plan based on local and remote states
  async buildPlan() {
    this.resetEnsuredFoldersCache();
    const local = this.listLocalFilesInScope();
    const remoteBase = this.getRemoteBase();
    await this.ydEnsureFolder(remoteBase || '/');
    const remoteListing = await this.ydListFolderRecursive(remoteBase || '/');
    const remote = remoteListing.filter((item) => this.allowRemoteItem(item));

    const localMap = new Map(local.map((x) => [x.rel, x]));
    const remoteMap = new Map(remote.map((x) => [x.rel, x]));
    const plan = [];

    const canUpload = this.settings.syncMode !== 'download';
    const canDownload = this.settings.syncMode !== 'upload';
    const handledByMove = new Set();

    // Detect pending local renames that can be executed as server-side ydMove
    if (canUpload && this._pendingRenames && this._pendingRenames.size > 0) {
      for (const [newRel, oldRel] of this._pendingRenames.entries()) {
        const loc = localMap.get(newRel);
        const oldRem = remoteMap.get(oldRel);
        if (!loc || remoteMap.has(newRel) || localMap.has(oldRel) || !oldRem) continue;
        const oldIdx = this.index.files[oldRel];
        const remoteChanged = !oldIdx || new Date(oldRem.modified).getTime() > (oldIdx.remoteModified || 0) || oldRem.revision !== (oldIdx.remoteRevision || oldRem.revision);
        if (!remoteChanged && Number(loc.size) === Number(oldRem.size)) {
          plan.push({
            type: 'remote-move',
            rel: newRel,
            fromRel: oldRel,
            fromAbs: oldRem.path,
            toAbs: this.remoteAbs(newRel),
            from: loc,
            remote: oldRem,
          });
          handledByMove.add(newRel);
          handledByMove.add(oldRel);
        }
      }
    }

    // Warn on cross-OS case-insensitive collisions (Linux vs Windows/Android)
    const lowerSeen = new Map();
    const rels = new Set([...localMap.keys(), ...remoteMap.keys()]);
    for (const rel of rels) {
      const lower = rel.toLowerCase();
      if (lowerSeen.has(lower) && lowerSeen.get(lower) !== rel) {
        this.logWarn(`Cross-OS case collision: "${lowerSeen.get(lower)}" vs "${rel}" (may conflict on Windows/Android)`);
      } else {
        lowerSeen.set(lower, rel);
      }
    }

    const strictOs = !!(Platform?.isWin || this.isMobileDevice());

    // Consider both directions
    for (const rel of rels) {
      if (handledByMove.has(rel)) continue;
      const loc = localMap.get(rel);
      const rem = remoteMap.get(rel);
      const idx = this.index.files[rel];

      if (loc && !rem) {
        if (canUpload) {
          const check = validateCrossOsPath(rel);
          if (!check.ok) this.logWarn(`Cross-OS warning for upload "${rel}": ${check.reason}`);
          plan.push({ type: 'upload', rel, from: loc, toAbs: this.remoteAbs(rel) });
        }
        continue;
      }
      if (!loc && rem) {
        if (canDownload) {
          const check = validateCrossOsPath(rel);
          if (!check.ok) {
            this.logWarn(`Cross-OS warning for download "${rel}": ${check.reason}`);
            if (strictOs) continue;
          }
          plan.push({ type: 'download', rel, fromAbs: rem.path, toRel: rel, remote: rem });
        }
        continue;
      }
      if (loc && rem) {
        const localChanged = !idx || loc.mtime > (idx.localMtime || 0) || loc.size !== (idx.localSize || 0);
        const remoteChanged = !idx || new Date(rem.modified).getTime() > (idx.remoteModified || 0) || rem.revision !== (idx.remoteRevision || rem.revision);

        if ((localChanged || remoteChanged) && rem.sha256 && Number(loc.size) === Number(rem.size)) {
          const localHash = await this.getLocalFileSha256(loc.tfile);
          if (localHash && localHash === String(rem.sha256).toLowerCase()) {
            this.logInfo(`Identical content (sha256 match), skipping: ${rel}`);
            continue;
          }
        }

        if (localChanged && !remoteChanged) {
          if (canUpload) plan.push({ type: 'upload', rel, from: loc, toAbs: rem.path });
        } else if (!localChanged && remoteChanged) {
          if (canDownload) plan.push({ type: 'download', rel, fromAbs: rem.path, toRel: rel, remote: rem });
        } else if (localChanged && remoteChanged) {
          if ((this.settings.conflictStrategy || 'newest-wins') === 'duplicate-both') {
            plan.push({ type: 'conflict', rel, from: loc, remote: rem });
          } else {
            // newest-wins with tolerance for clock skew/timezones
            const tolMs = Math.max(0, (this.settings.timeSkewToleranceSec || 0) * 1000);
            const localTs = Number(loc.mtime) || 0;
            const remoteTs = Number(new Date(rem.modified).getTime()) || 0;
            if (canUpload && localTs > remoteTs + tolMs) {
              plan.push({ type: 'upload', rel, from: loc, toAbs: rem.path });
              this.logInfo(`Conflict resolved by newest: upload ${rel} (local ${localTs} > remote ${remoteTs} + tol ${tolMs})`);
            } else if (canDownload && remoteTs > localTs + tolMs) {
              plan.push({ type: 'download', rel, fromAbs: rem.path, toRel: rel, remote: rem });
              this.logInfo(`Conflict resolved by newest: download ${rel} (remote ${remoteTs} > local ${localTs} + tol ${tolMs})`);
            } else {
              // Within tolerance — prefer local to avoid losing user edits
              if (canUpload) {
                plan.push({ type: 'upload', rel, from: loc, toAbs: rem.path });
                this.logInfo(`Conflict within tolerance: prefer local upload for ${rel}`);
              }
            }
          }
        } else {
          // No changes
        }
      }
    }

    // Deletions (mirror policy): detect missing items vs index
    if (this.settings.deletePolicy === 'mirror') {
      for (const rel of Object.keys(this.index.files)) {
        if (handledByMove.has(rel)) continue;
        const existsLocal = localMap.has(rel);
        const existsRemote = remoteMap.has(rel);
        const idx = this.index.files[rel];
        if (!existsLocal && existsRemote && canUpload) {
          // Deleted locally -> consider delete remote only if remote unchanged since last sync
          const rem = remoteMap.get(rel);
          if (rem) {
            const remoteChanged = !idx || new Date(rem.modified).getTime() > (idx.remoteModified || 0) || rem.revision !== (idx.remoteRevision || rem.revision);
            if (!remoteChanged) plan.push({ type: 'remote-delete', rel, abs: rem.path });
          }
        } else if (existsLocal && !existsRemote && canDownload) {
          // Deleted remotely -> consider delete local only if local unchanged since last sync
          const loc = localMap.get(rel);
          if (loc) {
            const localChanged = !idx || loc.mtime > (idx.localMtime || 0) || loc.size !== (idx.localSize || 0);
            if (!localChanged) plan.push({ type: 'local-delete', rel, tfile: loc.tfile });
          }
        }
      }
    }

    // Deduplicate per rel: prefer conflict > delete > transfer
    // This ensures, for mirror policy, that intentional deletions
    // are not overridden by a download/upload decision.
    const pri = (t) => {
      if (t === 'conflict') return 3;
      if (t === 'remote-delete' || t === 'local-delete') return 2;
      if (t === 'upload' || t === 'download') return 1;
      return 0;
    };
    const byRel = new Map();
    for (const op of plan) {
      const prev = byRel.get(op.rel);
      if (!prev || pri(op.type) > pri(prev.type)) byRel.set(op.rel, op);
    }
    const finalPlan = Array.from(byRel.values());

    return { plan: finalPlan, remoteMap };
  }

  async syncNow(dryRun = false) {
    try {
      if (this.currentRun?.active) {
        new Notice('Sync is already running');
        this.openProgress();
        return;
      }
      if (!this.settings.accessToken) {
        new Notice('Connect account in settings first.');
        return;
      }
      this.logInfo(`Sync started (dryRun=${dryRun}, mode=${this.settings.syncMode}, delete=${this.settings.deletePolicy})`);
      this.startRun(dryRun, 0);
      const { plan, remoteMap } = await this.buildPlan();
      this.setRunPlan(plan);
      const counts = plan.reduce((acc, op) => {
        acc[op.type] = (acc[op.type] || 0) + 1;
        return acc;
      }, {});
      this.logInfo(
        `Plan built: total ${plan.length}` +
        ` | uploads ${counts.upload || 0}` +
        ` | downloads ${counts.download || 0}` +
        ` | moves ${counts['remote-move'] || 0}` +
        ` | conflicts ${counts.conflict || 0}` +
        ` | remote-delete ${counts['remote-delete'] || 0}` +
        ` | local-delete ${counts['local-delete'] || 0}`
      );
      if (dryRun) {
        // Render plan in a safe, readable way without circular refs
        const lines = plan.map((op) => {
          try {
            switch (op.type) {
              case 'upload':
                return `upload ${op.rel} -> ${op.toAbs}`;
              case 'download':
                return `download ${op.rel} <- ${op.fromAbs}`;
              case 'remote-move':
                return `remote-move ${op.fromRel} -> ${op.rel}`;
              case 'conflict':
                return `conflict ${op.rel}`;
              case 'remote-delete':
                return `remote-delete ${op.rel} (${op.abs})`;
              case 'local-delete':
                return `local-delete ${op.rel}`;
              default:
                return JSON.stringify(op, (k, v) => (k === 'tfile' ? (v?.path || '[tfile]') : v));
            }
          } catch (_) {
            return `[unprintable op ${op?.type || 'unknown'} ${op?.rel || ''}]`;
          }
        });
        const txt = lines.join('\n');
        this.logInfo(`Plan (${plan.length} ops) built`);
        new DiagnosticsModal(this.app, `Dry-run plan (${plan.length} ops)\n\n${txt}`).open();
        this.finishRun(true);
        return;
      }
      await this.executePlan(plan, remoteMap);
      new Notice('Sync completed');
      this.finishRun(true);
    } catch (e) {
      this.logError(`Sync failed: ${e?.message || e}`);
      new Notice(`Sync failed: ${e?.message || String(e)}`);
      this.finishRun(false);
    }
  }

  async executePlan(plan, remoteMapFromPlan) {
    // Run upload/download with limited concurrency
    const rMoves = plan.filter((x) => x.type === 'remote-move');
    const uploads = plan.filter((x) => x.type === 'upload');
    const downloads = plan.filter((x) => x.type === 'download');
    const conflicts = plan.filter((x) => x.type === 'conflict');
    const rDeletes = plan.filter((x) => x.type === 'remote-delete');
    const lDeletes = plan.filter((x) => x.type === 'local-delete');

    const uploadLimit = this.getEffectiveConcurrency('upload', uploads);
    const downloadLimit = this.getEffectiveConcurrency('download', downloads);

    const succeededRels = new Set();
    const succeededRemoteOps = [];
    const succeededRemoteDeletes = new Set();
    const movedFromRels = new Set();
    const plannedRels = new Set(plan.map((op) => op.rel));

    // Remote moves (server-side rename)
    for (const op of rMoves) {
      if (this.currentRun?.canceled) break;
      this.reportOpStart(op);
      try {
        const parent = this.getParentRemotePath(op.toAbs);
        if (parent) await this.ydEnsureFolder(parent).catch(() => { });
        await this.ydMove(op.fromAbs, op.toAbs, true);
        this._pendingRenames?.delete(op.rel);
        succeededRels.add(op.rel);
        succeededRemoteOps.push(op);
        movedFromRels.add(op.fromRel);
        this.logInfo(`Moved remotely: ${op.fromRel} -> ${op.rel}`);
        this.reportOpEnd(op, true);
      } catch (e) {
        const msg = e?.message || String(e);
        this.logWarn(`Move remote failed (${op.fromRel} -> ${op.rel}): ${msg}`);
        this.reportOpEnd(op, false, msg);
      }
    }

    // Uploads
    await this.runWithConcurrency(uploads, uploadLimit, async (op) => {
      await this.uploadLocalFile(op.rel, op.from.tfile, op.toAbs);
      succeededRels.add(op.rel);
      succeededRemoteOps.push(op);
    });
    // Downloads
    await this.runWithConcurrency(downloads, downloadLimit, async (op) => {
      await this.downloadRemoteFile(op.fromAbs, op.toRel, op.remote);
      succeededRels.add(op.rel);
    });

    // Conflicts: for .md create two copies; for binaries, also duplicate
    for (const op of conflicts) {
      if (this.currentRun?.canceled) break;
      this.reportOpStart(op);
      try {
        await this.resolveConflictByDuplication(op.rel, op.from?.tfile, op.remote);
        succeededRels.add(op.rel);
        this.reportOpEnd(op, true);
      } catch (e) {
        const msg = e?.message || String(e);
        this.logWarn(`Task failed (conflict ${op.rel}): ${msg}`);
        this.reportOpEnd(op, false, msg);
      }
    }

    // Deletes
    for (const op of rDeletes) {
      if (this.currentRun?.canceled) break;
      this.reportOpStart(op);
      try {
        await this.ydDelete(op.abs, false);
        succeededRels.add(op.rel);
        succeededRemoteDeletes.add(op.rel);
        this.reportOpEnd(op, true);
      }
      catch (e) { const msg = e?.message || String(e); this.logWarn(`Delete remote failed for ${op.abs}: ${msg}`); this.reportOpEnd(op, false, msg); }
    }
    for (const op of lDeletes) {
      if (this.currentRun?.canceled) break;
      this.reportOpStart(op);
      try {
        await this.app.vault.delete(op.tfile);
        succeededRels.add(op.rel);
        this.reportOpEnd(op, true);
      }
      catch (e) { const msg = e?.message || String(e); this.logWarn(`Delete local failed for ${op.tfile?.path}: ${msg}`); this.reportOpEnd(op, false, msg); }
    }

    const incompleteRels = new Set();
    for (const rel of plannedRels) {
      if (!succeededRels.has(rel)) incompleteRels.add(rel);
    }

    // Update index — use targeted metadata refresh for small change sets instead of full cloud rescan
    const prevIndexFiles = (this.index && this.index.files) ? this.index.files : {};
    const localAfter = this.listLocalFilesInScope();
    let remoteMap = null;

    if (remoteMapFromPlan && succeededRemoteOps.length <= TARGETED_REFRESH_MAX) {
      const updated = new Map(remoteMapFromPlan);
      for (const rel of succeededRemoteDeletes) updated.delete(rel);
      for (const rel of movedFromRels) updated.delete(rel);

      let targetedOk = true;
      if (succeededRemoteOps.length > 0) {
        const metas = await Promise.all(
          succeededRemoteOps.map((op) =>
            this.ydGetFileMeta(op.toAbs, op.rel).catch(() => null),
          ),
        );
        for (let i = 0; i < succeededRemoteOps.length; i++) {
          const meta = metas[i];
          if (!meta) {
            targetedOk = false;
            break;
          }
          if (this.allowRemoteItem(meta)) updated.set(meta.rel, meta);
        }
      }
      if (targetedOk) remoteMap = updated;
    }

    if (!remoteMap) {
      const remoteRoot = this.getRemoteBase();
      const remoteAfter = await this.ydListFolderRecursive(remoteRoot || '/');
      const filteredRemoteAfter = (remoteAfter || []).filter((item) => this.allowRemoteItem(item));
      remoteMap = new Map(filteredRemoteAfter.map((x) => [x.rel, x]));
    }
    const newIndex = {};
    for (const loc of localAfter) {
      if (incompleteRels.has(loc.rel)) {
        // Preserve previous index state for failed/canceled ops so they are retried next sync
        if (prevIndexFiles[loc.rel]) newIndex[loc.rel] = prevIndexFiles[loc.rel];
        continue;
      }
      const rem = remoteMap.get(loc.rel);
      newIndex[loc.rel] = {
        localMtime: loc.mtime,
        localSize: loc.size,
        remoteModified: rem ? new Date(rem.modified).getTime() : 0,
        remoteRevision: rem ? rem.revision : undefined,
      };
    }
    // Preserve previous index entry for failed/canceled remote-delete so it is not re-downloaded
    for (const op of rDeletes) {
      if (incompleteRels.has(op.rel) && prevIndexFiles[op.rel] && !newIndex[op.rel]) {
        newIndex[op.rel] = prevIndexFiles[op.rel];
      }
    }
    this.index.files = newIndex;
    this.index.lastSyncAt = nowIso();
    await this.saveSettings();
  }

  async runWithConcurrency(items, limit, task) {
    let i = 0;
    const workers = Array.from({ length: Math.max(1, limit | 0) }, async () => {
      while (true) {
        const idx = i++;
        if (idx >= items.length) return;
        const it = items[idx];
        if (this.currentRun?.canceled) return;
        try {
          this.reportOpStart(it);
          await task(it);
          this.reportOpEnd(it, true);
        } catch (e) {
          const ctx = `${it?.type || 'task'}${it?.rel ? ` ${it.rel}` : ''}` + (it?.toAbs ? ` -> ${it.toAbs}` : '') + (it?.fromAbs ? ` <- ${it.fromAbs}` : '');
          const msg = e?.message || String(e);
          this.logWarn(`Task failed (${ctx}): ${msg}`);
          this.reportOpEnd(it, false, msg);
        }
      }
    });
    await Promise.all(workers);
  }

  async uploadLocalFile(rel, tfile, toAbs) {
    // Ensure remote parent folder exists
    const lastSlash = toAbs.lastIndexOf('/');
    if (lastSlash > 0) {
      const parent = toAbs.slice(0, lastSlash) || toAbs;
      await this.ydEnsureFolder(parent).catch(() => { });
    }
    const href = await this.ydGetUploadHref(toAbs, true);
    const data = await this.app.vault.readBinary(tfile);
    await this.http('PUT', href, { body: data, contentType: 'application/octet-stream' });
    this.logInfo(`Uploaded: ${rel}`);
  }

  async downloadRemoteFile(fromAbs, toRel, remoteMeta) {
    const targetPath = this.fromLocalRel(toRel);
    const size = Number(remoteMeta?.size);
    if (!Number.isFinite(size) || size < 0) {
      this.logWarn(`Download skipped ${toRel}: remote size missing/invalid`);
      return;
    }
    if (size === 0) {
      await this.writeBufferToVault(targetPath, new Uint8Array(0));
      this.logInfo(`Downloaded (empty file): ${toRel}`);
      return;
    }

    const href = await this.ydGetDownloadHref(fromAbs);
    this.logInfo(`Download start ${toRel}: remote=${fromAbs}, size=${size}, chunk=${MOBILE_DOWNLOAD_CHUNK_BYTES}, mode=chunked`);

    let offset = 0;
    let got = 0;
    let chunks = 0;
    const targetBuf = new Uint8Array(size);
    while (offset < size) {

      const end = Math.min(size - 1, offset + MOBILE_DOWNLOAD_CHUNK_BYTES - 1);
      const chunkUrl = `${href}${href.includes('?') ? '&' : '?'}_t=${Date.now()}`;

      const resObj = await this.http('GET', chunkUrl, {
        headers: { Range: `bytes=${offset}-${end}` },
        returnHeaders: true
      }, true);

      const bin = resObj.body;
      const headers = resObj.headers || {};
      const status = resObj.status;
      const arr = new Uint8Array(bin || []);

      if (!arr.length) break;

      const contentRange = headers['content-range'] || headers['Content-Range'];
      this.logInfo(`Chunk ${chunks + 1} range request: ${offset}-${end}, received len: ${arr.length}, status: ${status ?? 'n/a'}, content-range: ${contentRange || '(missing)'}`);

      const remaining = size - got;
      if (arr.length > remaining) {
        this.logWarn(`Chunk too large for ${toRel}: received=${arr.length}, remaining=${remaining}, total=${size}`);
        throw new Error(`Chunk exceeds expected size for ${toRel}`);
      }

      targetBuf.set(arr, got);

      got += arr.length;
      offset += arr.length;
      chunks++;

      if (got >= size) break;
    }
    if (got !== size) {
      this.logWarn(`Size mismatch after chunked buffer: got ${got}, expected ${size}`);
      throw new Error(`Chunked download incomplete for ${toRel}`);
    }
    this.logInfo(`Downloaded (chunked) ${toRel}: ${Math.round(targetBuf.length / MB)}MB in ${chunks} chunks (bytes=${targetBuf.length}, expected=${size})`);

    if (targetBuf.length) {
      await this.writeBufferToVault(targetPath, targetBuf);
      this.logInfo(`Downloaded (vault write) ${toRel}: size=${targetBuf.length}, expected=${size}`);
      if (targetBuf.length !== size) {
        this.logWarn(`Size mismatch after vault write: got ${targetBuf.length}, expected=${size}`);
      }
    }
    this.logInfo(`Downloaded: ${toRel}`);
  }

  async ensureFolderForPath(path) {
    const parts = path.split('/');
    parts.pop();
    let cur = '';
    for (const p of parts) {
      cur = pathJoin(cur, p);
      if (!cur) continue;
      const f = this.app.vault.getAbstractFileByPath(cur);
      if (!f) await this.app.vault.createFolder(cur);
    }
  }

  async writeBufferToVault(targetPath, buffer) {
    const existing = this.app.vault.getAbstractFileByPath(targetPath);
    const adapter = this.app?.vault?.adapter;
    const canWrite = adapter && typeof adapter.writeBinary === 'function';
    const existingType = existing ? (existing instanceof TFile ? 'file' : existing instanceof TFolder ? 'folder' : 'other') : 'none';
    this.logInfo(`writeBufferToVault: target=${targetPath}, existing=${existingType}, bytes=${buffer?.length ?? 0}, adapterWrite=${canWrite ? 'yes' : 'no'}`);

    if (!canWrite) throw new Error('Vault adapter.writeBinary unavailable');

    let pathToWrite = targetPath;
    if (existing && existing instanceof TFolder) {
      const filename = targetPath.split('/').pop();
      pathToWrite = pathJoin(targetPath, filename);
    }

    try { await this.ensureFolderForPath(pathToWrite); } catch (_) { }

    this.logInfo(`writeBufferToVault1: adapter write ${pathToWrite}`);
    await adapter.writeBinary(pathToWrite, buffer);
    this.logInfo(`writeBufferToVault2: adapter write ${pathToWrite}`);
  }

  async resolveConflictByDuplication(rel, localTFile, remoteMeta) {
    this.logInfo(`resolveConflictByDuplication start: ${rel}`);
    // Read remote and local, create conflict files side by side.
    const ts = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    const ext = getExt(rel);
    const base = ext ? rel.slice(0, -(ext.length + 1)) : rel;
    const suffixLocal = ` (conflict ${ts} local)`;
    const suffixRemote = ` (conflict ${ts} remote)`;
    const conflictLocal = `${base}${suffixLocal}${ext ? '.' + ext : ''}`;
    const conflictRemote = `${base}${suffixRemote}${ext ? '.' + ext : ''}`;

    const remoteHref = await this.ydGetDownloadHref(remoteMeta.path);
    const remoteBuf = await this.http('GET', remoteHref, {}, true);
    const localIsBinary = !(getExt(rel).toLowerCase() === 'md');

    const localConflictPath = this.fromLocalRel(conflictLocal);
    const remoteConflictPath = this.fromLocalRel(conflictRemote);
    await this.ensureFolderForPath(localConflictPath);
    await this.ensureFolderForPath(remoteConflictPath);

    if (localIsBinary) {
      // Binary: duplicate as-is via writeBufferToVault
      const localBuf = await this.app.vault.readBinary(localTFile).catch(() => new Uint8Array());
      await this.ensureFolderForPath(localConflictPath);
      await this.ensureFolderForPath(remoteConflictPath);
      await this.writeBufferToVault(localConflictPath, localBuf);
      await this.writeBufferToVault(remoteConflictPath, remoteBuf);
    } else {
      // Markdown: store as text
      let remoteText = '';
      try { remoteText = new TextDecoder('utf-8').decode(remoteBuf); } catch { remoteText = ''; }
      let localText = '';
      try { localText = await this.app.vault.read(localTFile); } catch { localText = ''; }
      await this.app.vault.create(localConflictPath, localText).catch(async () => {
        const f = this.app.vault.getAbstractFileByPath(localConflictPath);
        if (f) await this.app.vault.modify(f, localText);
      });
      await this.app.vault.create(remoteConflictPath, remoteText).catch(async () => {
        const f = this.app.vault.getAbstractFileByPath(remoteConflictPath);
        if (f) await this.app.vault.modify(f, remoteText);
      });
    }
    this.logWarn(`Conflict -> duplicated: ${conflictLocal}, ${conflictRemote}`);
    this.logInfo(`resolveConflictByDuplication done: ${rel}`);
  }
}

module.exports = YandexDiskSyncPlugin;
module.exports.helpers = {
  globToRegExp,
  pathJoin,
  createEmptyIndex,
  sanitizeIndexForHash,
  computeBufferSha256,
  computeIndexHash,
  normalizeRelPath,
  validateCrossOsPath,
  crc32,
  buildZipArchive,
};
module.exports.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
