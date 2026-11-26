/**
 * Client penghubung langsung dari GitHub Pages ke Google Apps Script Web App (khusus sheet Jovan).
 */

export class SheetsClient {
  constructor(getSettingsFn) {
    this.getSettings = getSettingsFn;
  }

  _requireConfig() {
    const s = this.getSettings();
    const url = (s.webAppUrl || '').trim();
    const token = (s.appToken || '').trim();
    if (!url) {
      throw new Error('URL Web App Apps Script belum diisi. Buka tab Pengaturan terlebih dahulu.');
    }
    if (!url.startsWith('https://script.google.com/')) {
      throw new Error('URL Web App harus berawalan https://script.google.com/...');
    }
    if (!token) {
      throw new Error('APP_TOKEN belum diisi di tab Pengaturan.');
    }
    return { url, token };
  }

  async _get(action, extraParams = {}) {
    const { url, token } = this._requireConfig();
    const qs = new URLSearchParams({ action, token, ...extraParams });
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetch(`${url}${sep}${qs.toString()}`, {
      method: 'GET',
      redirect: 'follow'
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} saat menghubungi Google Apps Script.`);
    }
    const data = await res.json();
    if (!data.ok) {
      throw new Error(data.error || 'Terjadi kesalahan pada Google Apps Script.');
    }
    return data;
  }

  async _post(action, payload = {}) {
    const { url, token } = this._requireConfig();
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify({ action, token, ...payload }),
      redirect: 'follow'
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} saat mengirim data ke Google Sheets.`);
    }
    const data = await res.json();
    if (!data.ok) {
      throw new Error(data.error || 'Gagal memproses permintaan di Google Apps Script.');
    }
    return data;
  }

  ping() {
    return this._get('ping');
  }

  getEntries(limit = 60, tanggal = '') {
    const params = { limit: String(limit) };
    if (tanggal) params.tanggal = tanggal;
    return this._get('getEntries', params);
  }

  getShiftSchedule() {
    return this._get('getShiftSchedule');
  }

  saveEntries({ tanggal, mode, items }) {
    return this._post('saveEntries', { tanggal, mode, items });
  }

  updateStatus({ rowNumber, status, realisasi, catatan }) {
    return this._post('updateStatus', { rowNumber, status, realisasi, catatan });
  }

  deleteDateBlock(tanggal) {
    return this._post('deleteDateBlock', { tanggal });
  }

  refineWithAiProxy({ prompt, model }) {
    return this._post('refineWithAi', { prompt, model });
  }
}
