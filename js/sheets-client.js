/**
 * Client penghubung ke Backend Lokal Python (Direct Google Sheets API - tanpa kode di Sheet bos)
 * dengan fallback kompatibel ke Google Apps Script jika dijalankan statis.
 */

export class SheetsClient {
  constructor(getSettingsFn) {
    this.getSettings = getSettingsFn;
    this.isLocalPython = false;
    this.localInfo = null;
  }

  async detectLocalBackend() {
    try {
      const res = await fetch('/api/info', { method: 'GET' });
      if (!res.ok) return null;
      const data = await res.json();
      if (data && data.localPython) {
        this.isLocalPython = true;
        this.localInfo = data;
        return data;
      }
    } catch {
      // Berjalan secara statis (bukan server Python)
    }
    this.isLocalPython = false;
    this.localInfo = null;
    return null;
  }

  async _localFetch(path, options = {}) {
    const res = await fetch(path, options);
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || data.detail || `Error HTTP ${res.status} dari server Python.`);
    }
    return data;
  }

  _requireAppsScriptConfig() {
    const s = this.getSettings();
    const url = (s.webAppUrl || '').trim();
    const token = (s.appToken || '').trim();
    if (!url) {
      throw new Error('Google Sheet belum terhubung. Buka tab Atur untuk Login Google atau isi URL Apps Script.');
    }
    if (!url.startsWith('https://script.google.com/')) {
      throw new Error('URL Web App harus berawalan https://script.google.com/...');
    }
    if (!token) {
      throw new Error('APP_TOKEN belum diisi di tab Atur.');
    }
    return { url, token };
  }

  async _gasGet(action, extraParams = {}) {
    const { url, token } = this._requireAppsScriptConfig();
    const qs = new URLSearchParams({ action, token, ...extraParams });
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetch(`${url}${sep}${qs.toString()}`, {
      method: 'GET',
      redirect: 'follow'
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} saat menghubungi Google Apps Script.`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Terjadi kesalahan pada Google Apps Script.');
    return data;
  }

  async _gasPost(action, payload = {}) {
    const { url, token } = this._requireAppsScriptConfig();
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token, ...payload }),
      redirect: 'follow'
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} saat mengirim data ke Google Sheets.`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Gagal memproses permintaan di Google Apps Script.');
    return data;
  }

  async ping() {
    if (this.isLocalPython) {
      const info = await this.detectLocalBackend();
      const connected = info?.googleAuth?.oauthConnected || info?.googleAuth?.hasAppsScriptFallback;
      if (!connected) {
        throw new Error('Server Python aktif, tetapi belum login Google. Klik "Login Google (Tanpa Kode di Sheet)" di tab Atur.');
      }
      const modeLabel = info.googleAuth.oauthConnected ? 'Google OAuth Langsung' : 'Apps Script Cadangan';
      return {
        ok: true,
        message: `Terhubung ke sheet "${info.targetSheet}" via ${modeLabel}.`,
        hasGeminiProxy: info.hasGeminiKey
      };
    }
    return this._gasGet('ping');
  }

  getEntries(limit = 80, tanggal = '') {
    if (this.isLocalPython) {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (tanggal) qs.set('tanggal', tanggal);
      return this._localFetch(`/api/entries?${qs.toString()}`);
    }
    const params = { limit: String(limit) };
    if (tanggal) params.tanggal = tanggal;
    return this._gasGet('getEntries', params);
  }

  getShiftSchedule() {
    if (this.isLocalPython) {
      return this._localFetch('/api/schedule');
    }
    return this._gasGet('getShiftSchedule');
  }

  saveEntries({ tanggal, mode, items }) {
    if (this.isLocalPython) {
      return this._localFetch('/api/entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tanggal, mode, items })
      });
    }
    return this._gasPost('saveEntries', { tanggal, mode, items });
  }

  updateStatus({ rowNumber, status, realisasi, catatan }) {
    if (this.isLocalPython) {
      return this._localFetch('/api/entries/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rowNumber, status, realisasi, catatan })
      });
    }
    return this._gasPost('updateStatus', { rowNumber, status, realisasi, catatan });
  }

  refineWithAiProxy({ prompt, model }) {
    if (this.isLocalPython) {
      return this._localFetch('/api/ai/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, model })
      });
    }
    return this._gasPost('refineWithAi', { prompt, model });
  }

  transcribeAudioWithAi({ blob, shiftInfo, includeIsoma, defaultStatus, slotMode = '7_slots' }) {
    if (!this.isLocalPython) {
      throw new Error('Perekaman audio langsung ke AI memerlukan server Python lokal.');
    }
    const form = new FormData();
    form.append('audio', blob, 'voice.webm');
    form.append('shiftInfo', JSON.stringify(shiftInfo));
    form.append('includeIsoma', String(includeIsoma));
    form.append('defaultStatus', defaultStatus || 'Done');
    form.append('slotMode', slotMode || '7_slots');
    return this._localFetch('/api/ai/audio', {
      method: 'POST',
      body: form
    });
  }

  triggerLocalGoogleLogin() {
    return this._localFetch('/api/google/login', { method: 'POST' });
  }

  saveLocalServerSettings(payload) {
    return this._localFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  }

  getLocalServerSettings() {
    return this._localFetch('/api/settings');
  }

  getCategories() {
    if (!this.isLocalPython) return Promise.resolve({ ok: false, categories: [] });
    return this._localFetch('/api/categories');
  }

  upsertCategory({ name, keywords = null, source = 'user', incrementUsage = false }) {
    if (!this.isLocalPython) return Promise.resolve({ ok: false });
    return this._localFetch('/api/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, keywords, source, incrementUsage })
    });
  }

  registerCategoriesBatch({ items, source = 'ai' }) {
    if (!this.isLocalPython) return Promise.resolve({ ok: false });
    return this._localFetch('/api/categories/register-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items, source })
    });
  }

  syncCategoriesFromSheet() {
    if (!this.isLocalPython) return Promise.resolve({ ok: false });
    return this._localFetch('/api/categories/sync-sheet', { method: 'POST' });
  }

  updateCategory(catId, { name, keywords = null }) {
    if (!this.isLocalPython) return Promise.resolve({ ok: false });
    return this._localFetch(`/api/categories/${encodeURIComponent(catId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, keywords })
    });
  }

  deleteCategory(catId) {
    if (!this.isLocalPython) return Promise.resolve({ ok: false });
    return this._localFetch(`/api/categories/${encodeURIComponent(catId)}`, {
      method: 'DELETE'
    });
  }
}
