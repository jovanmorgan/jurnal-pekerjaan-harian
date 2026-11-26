/**
 * Konfigurasi global & penyimpanan lokal RKH VoiceFlow (Jovan - GST Denpasar).
 * Tidak ada rahasia/API key yang ditulis keras di sini agar aman di-hosting di GitHub publik.
 */

export const APP_CONSTANTS = {
  PIC_NAME: 'Jovan',
  SPREADSHEET_ID: '1OjPVHwbHFZ87wUo0qhcoHV3NEepKE0ON4dsuBVxRZBo',
  SPREADSHEET_URL: 'https://docs.google.com/spreadsheets/d/1OjPVHwbHFZ87wUo0qhcoHV3NEepKE0ON4dsuBVxRZBo/edit?gid=1338471299#gid=1338471299',
  SCHEDULE_SHEET_URL: 'https://docs.google.com/spreadsheets/d/1Qj4IsihWPU-jHHf75NzazLtV9STKITStc-EW0I8lo-s/edit?gid=0#gid=0',
  TARGET_SHEET_NAME: 'Jovan',
  TIMEZONE: 'Asia/Makassar',
  STORAGE_KEY: 'rkh_jovan_settings_v1',
  DRAFT_KEY: 'rkh_jovan_draft_v1'
};

export const DEFAULT_JOVAN_SCHEDULE = {
  // 0=Minggu, 1=Senin, 2=Selasa, 3=Rabu, 4=Kamis, 5=Jum'at, 6=Sabtu
  days: {
    1: 'SHIFT 2',
    2: 'SHIFT 2',
    3: 'SHIFT 2',
    4: 'SHIFT 1',
    5: 'SHIFT 1',
    6: 'SHIFT 1',
    0: 'LIBUR'
  },
  shifts: {
    'SHIFT 1': {
      label: 'Shift 1 (Pagi)',
      start: '08:00',
      end: '16:00',
      isomaStart: '12:00',
      isomaEnd: '13:00'
    },
    'SHIFT 2': {
      label: 'Shift 2 (Sore/Malam)',
      start: '15:00',
      end: '23:00',
      isomaStart: '18:00',
      isomaEnd: '19:00'
    },
    'LIBUR': {
      label: 'Libur',
      start: '08:00',
      end: '16:00',
      isomaStart: '12:00',
      isomaEnd: '13:00'
    }
  }
};

export const DEFAULT_SETTINGS = {
  webAppUrl: '',
  appToken: '',
  aiMode: 'auto', // 'auto' | 'proxy' | 'direct' | 'local'
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  shift2IsomaStart: '18:00',
  shift2IsomaEnd: '19:00',
  scheduleDays: { ...DEFAULT_JOVAN_SCHEDULE.days }
};

/**
 * Muat pengaturan dari localStorage secara aman.
 */
export function loadSettings() {
  try {
    const raw = localStorage.getItem(APP_CONSTANTS.STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_SETTINGS),
      ...parsed,
      scheduleDays: {
        ...DEFAULT_JOVAN_SCHEDULE.days,
        ...(parsed.scheduleDays || {})
      }
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

/**
 * Simpan pengaturan ke localStorage.
 */
export function saveSettings(settings) {
  localStorage.setItem(APP_CONSTANTS.STORAGE_KEY, JSON.stringify(settings));
}

/**
 * Muat/simpan draft lokal agar pekerjaan tidak hilang saat refresh.
 */
export function loadDraft() {
  try {
    const raw = localStorage.getItem(APP_CONSTANTS.DRAFT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveDraft(draft) {
  try {
    localStorage.setItem(APP_CONSTANTS.DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Abaikan jika storage penuh
  }
}

/**
 * Encode/Decode konfigurasi via URL Hash (#setup=...) untuk transfer cepat ke HP.
 */
export function buildQuickSetupLink(settings) {
  const minimal = {
    webAppUrl: settings.webAppUrl || '',
    appToken: settings.appToken || '',
    aiMode: settings.aiMode || 'auto',
    geminiApiKey: settings.geminiApiKey || '',
    geminiModel: settings.geminiModel || 'gemini-2.5-flash',
    shift2IsomaStart: settings.shift2IsomaStart || '18:00',
    shift2IsomaEnd: settings.shift2IsomaEnd || '19:00'
  };
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(minimal))));
  const baseUrl = window.location.origin + window.location.pathname;
  return `${baseUrl}#setup=${encoded}`;
}

export function tryImportSetupFromHash() {
  const hash = window.location.hash || '';
  if (!hash.startsWith('#setup=')) return false;
  try {
    const encoded = hash.slice('#setup='.length);
    const json = decodeURIComponent(escape(atob(encoded)));
    const imported = JSON.parse(json);
    const current = loadSettings();
    saveSettings({
      ...current,
      ...imported
    });
    // Bersihkan hash dari URL agar tidak terbuka di riwayat
    history.replaceState(null, '', window.location.pathname + window.location.search);
    return true;
  } catch {
    return false;
  }
}
