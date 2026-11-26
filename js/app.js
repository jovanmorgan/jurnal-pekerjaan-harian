/**
 * Main Application Controller - RKH VoiceFlow (Jovan - GST Denpasar)
 */

import {
  APP_CONSTANTS,
  DEFAULT_JOVAN_SCHEDULE,
  buildQuickSetupLink,
  loadDraft,
  loadSettings,
  saveDraft,
  saveSettings,
  tryImportSetupFromHash
} from './config.js';
import {
  distributeWorkflowTimes,
  getShiftInfoForDate,
  getTodayIsoWita
} from './shift-engine.js';
import { VoiceEngine } from './voice-engine.js';
import { SheetsClient } from './sheets-client.js';
import { generateWorkflow } from './ai-refiner.js';

const state = {
  settings: loadSettings(),
  selectedDate: getTodayIsoWita(),
  overrideShift: 'AUTO',
  includeIsoma: true,
  defaultStatus: 'Done',
  transcript: '',
  interimText: '',
  workflowItems: [],
  lastEngineLabel: '',
  sheetEntries: [],
  activeTab: 'voice', // 'voice' | 'workflow' | 'sheet' | 'settings'
  isGenerating: false,
  isSaving: false,
  isLoadingSheet: false
};

const sheetsClient = new SheetsClient(() => state.settings);

/* ==================== HELPER DOM & TOAST ==================== */

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'info') {
  const container = $('toastContainer');
  if (!container) return;

  const colors = {
    success: 'bg-emerald-600 text-white border-emerald-500',
    error: 'bg-rose-600 text-white border-rose-500',
    warning: 'bg-amber-500 text-slate-950 border-amber-400',
    info: 'bg-slate-800 text-white border-slate-700'
  };

  const toast = document.createElement('div');
  toast.className = `toast-enter px-4 py-3 rounded-xl border shadow-lg text-sm font-medium flex items-center gap-2 max-w-sm ${colors[type] || colors.info}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.2s ease';
    setTimeout(() => toast.remove(), 220);
  }, 3600);
}

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

/* ==================== SHIFT & HEADER RENDER ==================== */

function getCurrentShiftInfo() {
  return getShiftInfoForDate(state.selectedDate, state.settings, state.overrideShift);
}

function renderShiftBanner() {
  const info = getCurrentShiftInfo();
  const badgeEl = $('shiftBadge');
  const timeEl = $('shiftTimeLabel');
  const dateSheetEl = $('sheetDatePreview');
  const isomaEl = $('isomaRangeLabel');

  if (badgeEl) {
    if (info.activeType === 'SHIFT 1') {
      badgeEl.className = 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-sky-100 text-sky-800 border border-sky-200';
      badgeEl.textContent = `${info.dayName} • SHIFT 1`;
    } else if (info.activeType === 'SHIFT 2') {
      badgeEl.className = 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-indigo-100 text-indigo-800 border border-indigo-200';
      badgeEl.textContent = `${info.dayName} • SHIFT 2`;
    } else {
      badgeEl.className = 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-700 border border-rose-200';
      badgeEl.textContent = `${info.dayName} • LIBUR`;
    }
  }

  if (timeEl) {
    timeEl.textContent = info.isHoliday
      ? 'Jadwal Libur (bisa override ke Shift 1/2 jika lembur)'
      : `${info.start.replace(':', '.')} - ${info.end.replace(':', '.')} WITA`;
  }

  if (dateSheetEl) {
    dateSheetEl.textContent = info.sheetDate;
  }

  if (isomaEl) {
    isomaEl.textContent = `${info.isomaStart.replace(':', '.')}-${info.isomaEnd.replace(':', '.')}`;
  }

  // Update connection pill
  const connPill = $('connectionStatusPill');
  if (connPill) {
    const connected = Boolean(state.settings.webAppUrl && state.settings.appToken);
    if (connected) {
      connPill.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200';
      connPill.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-500"></span> Sheet: Jovan';
    } else {
      connPill.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200 cursor-pointer';
      connPill.innerHTML = '<span class="w-2 h-2 rounded-full bg-amber-500"></span> Belum Konek Sheet';
    }
  }
}

/* ==================== TAB NAVIGATION ==================== */

function switchTab(tabName) {
  state.activeTab = tabName;
  const tabs = ['voice', 'workflow', 'sheet', 'settings'];
  for (const t of tabs) {
    const panel = $(`panel-${t}`);
    const btn = $(`tabBtn-${t}`);
    if (panel) panel.classList.toggle('hidden', t !== tabName);
    if (btn) {
      if (t === tabName) {
        btn.className = 'flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-slate-900 text-white shadow-sm transition';
      } else {
        btn.className = 'flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-slate-600 hover:bg-slate-100 transition';
      }
    }
  }

  if (tabName === 'sheet' && state.sheetEntries.length === 0 && state.settings.webAppUrl && state.settings.appToken) {
    fetchSheetHistory();
  }
  refreshIcons();
}

/* ==================== VOICE ENGINE ==================== */

const voiceEngine = new VoiceEngine({
  onFinalChunk: (chunk) => {
    const current = ($('transcriptInput').value || '').trim();
    const updated = current ? `${current} ${chunk}` : chunk;
    $('transcriptInput').value = updated;
    state.transcript = updated;
    persistDraft();
  },
  onInterim: (interim) => {
    state.interimText = interim;
    const el = $('interimPreview');
    if (el) {
      if (interim) {
        el.textContent = `Mendengarkan: "${interim}"`;
        el.classList.remove('hidden');
      } else {
        el.textContent = '';
        el.classList.add('hidden');
      }
    }
  },
  onStateChange: (listening) => {
    const micBtn = $('btnToggleMic');
    const eq = $('voiceEq');
    const label = $('micBtnLabel');
    if (micBtn) {
      micBtn.classList.toggle('mic-recording', listening);
      micBtn.classList.toggle('bg-rose-600', listening);
      micBtn.classList.toggle('hover:bg-rose-700', listening);
      micBtn.classList.toggle('bg-sky-600', !listening);
      micBtn.classList.toggle('hover:bg-sky-700', !listening);
    }
    if (eq) eq.classList.toggle('hidden', !listening);
    if (label) label.textContent = listening ? 'Stop Rekam Suara' : 'Mulai Rekam Suara';
  },
  onError: (msg) => {
    showToast(msg, 'error');
  }
});

/* ==================== WORKFLOW GENERATION & EDITOR ==================== */

function persistDraft() {
  saveDraft({
    savedDay: getTodayIsoWita(),
    selectedDate: state.selectedDate,
    overrideShift: state.overrideShift,
    includeIsoma: state.includeIsoma,
    transcript: state.transcript,
    workflowItems: state.workflowItems
  });
}

async function handleGenerateWorkflow() {
  const text = ($('transcriptInput').value || '').trim();
  state.transcript = text;
  if (!text) {
    showToast('Rekam suara atau ketik aktivitas harianmu dulu ya.', 'warning');
    return;
  }

  if (voiceEngine.isListening) {
    voiceEngine.stop();
  }

  const btn = $('btnGenerateWorkflow');
  const originalHtml = btn.innerHTML;
  state.isGenerating = true;
  btn.disabled = true;
  btn.innerHTML = '<span class="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span> Menyusun Alur Kerja...';

  try {
    const shiftInfo = getCurrentShiftInfo();
    const { items, engineLabel } = await generateWorkflow({
      transcript: text,
      shiftInfo,
      includeIsoma: state.includeIsoma,
      defaultStatus: state.defaultStatus,
      settings: state.settings,
      sheetsClient
    });

    state.workflowItems = items;
    state.lastEngineLabel = engineLabel;
    persistDraft();
    renderWorkflowTable();
    switchTab('workflow');
    showToast(`Alur kerja siap (${items.length} baris) via ${engineLabel}`, 'success');
  } catch (err) {
    showToast(err.message || 'Gagal menyusun alur kerja.', 'error');
  } finally {
    state.isGenerating = false;
    btn.disabled = false;
    btn.innerHTML = originalHtml;
    refreshIcons();
  }
}

function renderWorkflowTable() {
  const tbody = $('workflowTbody');
  const emptyBox = $('workflowEmpty');
  const tableWrap = $('workflowTableWrap');
  const engineBadge = $('workflowEngineBadge');
  const countBadge = $('workflowCountBadge');

  if (countBadge) {
    countBadge.textContent = state.workflowItems.length;
  }

  if (engineBadge) {
    engineBadge.textContent = state.lastEngineLabel || 'Editor Manual';
  }

  if (!state.workflowItems.length) {
    if (emptyBox) emptyBox.classList.remove('hidden');
    if (tableWrap) tableWrap.classList.add('hidden');
    return;
  }

  if (emptyBox) emptyBox.classList.add('hidden');
  if (tableWrap) tableWrap.classList.remove('hidden');

  const shiftInfo = getCurrentShiftInfo();

  tbody.innerHTML = state.workflowItems.map((item, idx) => {
    if (item.isIsoma) {
      return `
        <tr class="bg-slate-200/80 border-b border-slate-300 text-xs">
          <td class="px-2 py-2.5 text-center font-bold text-slate-700">${idx + 1}</td>
          <td class="px-2 py-2.5 text-center text-slate-600 font-medium whitespace-nowrap">${escapeHtml(shiftInfo.sheetDate)}</td>
          <td class="px-2 py-2.5">
            <input type="text" data-idx="${idx}" data-field="jam" value="${escapeHtml(item.jam)}"
              class="wf-input w-24 text-center font-mono-time text-xs bg-white border border-slate-300 rounded-lg px-1.5 py-1" />
          </td>
          <td colspan="4" class="px-3 py-2.5 text-center font-bold tracking-wider text-slate-700">
            ISOMA (Istirahat, Sholat, Makan)
          </td>
          <td class="px-2 py-2.5 text-center text-slate-500">-</td>
          <td class="px-2 py-2.5 text-right whitespace-nowrap">
            <button type="button" data-action="up" data-idx="${idx}" title="Naik" class="wf-action p-1 text-slate-600 hover:text-slate-900">↑</button>
            <button type="button" data-action="down" data-idx="${idx}" title="Turun" class="wf-action p-1 text-slate-600 hover:text-slate-900">↓</button>
            <button type="button" data-action="delete" data-idx="${idx}" title="Hapus" class="wf-action p-1 text-rose-600 hover:text-rose-800 font-bold">✕</button>
          </td>
        </tr>
      `;
    }

    const statusClass = item.status === 'Done'
      ? 'bg-emerald-500 text-white'
      : item.status === 'In Progress'
        ? 'bg-amber-400 text-slate-900'
        : 'bg-rose-500 text-white';

    return `
      <tr class="bg-white hover:bg-slate-50/80 border-b border-slate-200 text-xs align-top">
        <td class="px-2 py-2.5 text-center font-bold text-slate-600 pt-3">${idx + 1}</td>
        <td class="px-2 py-2.5 text-center text-sky-800 bg-sky-50/70 font-semibold whitespace-nowrap pt-3">${escapeHtml(shiftInfo.sheetDate)}</td>
        <td class="px-2 py-2">
          <input type="text" data-idx="${idx}" data-field="jam" value="${escapeHtml(item.jam)}" placeholder="08.00-10.00"
            class="wf-input w-24 text-center font-mono-time text-xs bg-slate-50 border border-slate-300 rounded-lg px-1.5 py-1.5 focus:bg-white focus:border-sky-500 outline-none" />
        </td>
        <td class="px-2 py-2 min-w-[160px]">
          <input type="text" data-idx="${idx}" data-field="aktivitas" value="${escapeHtml(item.aktivitas)}" placeholder="Judul singkat aktivitas"
            class="wf-input w-full font-semibold text-slate-800 bg-slate-50 border border-slate-300 rounded-lg px-2 py-1.5 focus:bg-white focus:border-sky-500 outline-none" />
        </td>
        <td class="px-2 py-2 min-w-[230px]">
          <textarea rows="2" data-idx="${idx}" data-field="uraian" placeholder="Uraian singkat & jelas"
            class="wf-input w-full text-slate-700 bg-slate-50 border border-slate-300 rounded-lg px-2 py-1.5 focus:bg-white focus:border-sky-500 outline-none resize-y">${escapeHtml(item.uraian)}</textarea>
        </td>
        <td class="px-2 py-2 text-center">
          <input type="text" data-idx="${idx}" data-field="target" value="${escapeHtml(item.target)}"
            class="wf-input w-14 text-center bg-slate-50 border border-slate-300 rounded-lg px-1 py-1.5" />
        </td>
        <td class="px-2 py-2 text-center">
          <input type="text" data-idx="${idx}" data-field="realisasi" value="${escapeHtml(item.realisasi)}"
            class="wf-input w-20 text-center bg-slate-50 border border-slate-300 rounded-lg px-1.5 py-1.5" />
        </td>
        <td class="px-2 py-2 text-center">
          <select data-idx="${idx}" data-field="status"
            class="wf-input rounded-lg px-2 py-1.5 text-xs font-bold cursor-pointer ${statusClass}">
            <option value="Done" ${item.status === 'Done' ? 'selected' : ''} class="bg-white text-slate-900">Done</option>
            <option value="In Progress" ${item.status === 'In Progress' ? 'selected' : ''} class="bg-white text-slate-900">In Progress</option>
            <option value="Pending" ${item.status === 'Pending' ? 'selected' : ''} class="bg-white text-slate-900">Pending</option>
          </select>
        </td>
        <td class="px-2 py-2 text-right whitespace-nowrap">
          <button type="button" data-action="up" data-idx="${idx}" title="Naik" class="wf-action p-1 text-slate-500 hover:text-slate-900">↑</button>
          <button type="button" data-action="down" data-idx="${idx}" title="Turun" class="wf-action p-1 text-slate-500 hover:text-slate-900">↓</button>
          <button type="button" data-action="delete" data-idx="${idx}" title="Hapus" class="wf-action p-1 text-rose-500 hover:text-rose-700 font-bold">✕</button>
        </td>
      </tr>
    `;
  }).join('');
}

function addManualWorkflowRow(isIsoma = false) {
  const shiftInfo = getCurrentShiftInfo();
  if (isIsoma) {
    state.workflowItems.push({
      jam: `${shiftInfo.isomaStart.replace(':', '.')}-${shiftInfo.isomaEnd.replace(':', '.')}`,
      aktivitas: 'ISOMA',
      uraian: '',
      target: 'ISOMA',
      realisasi: '',
      status: '',
      catatan: '',
      isIsoma: true
    });
  } else {
    state.workflowItems.push({
      jam: '',
      aktivitas: '',
      uraian: '',
      target: '100%',
      realisasi: 'Selesai',
      status: state.defaultStatus,
      catatan: '',
      isIsoma: false
    });
  }
  persistDraft();
  renderWorkflowTable();
}

function handleRecalculateTimes() {
  if (!state.workflowItems.length) return;
  const shiftInfo = getCurrentShiftInfo();
  state.workflowItems = distributeWorkflowTimes(state.workflowItems, shiftInfo, state.includeIsoma);
  persistDraft();
  renderWorkflowTable();
  showToast('Jam alur kerja dirapikan ulang sesuai shift Jovan.', 'success');
}

async function handleSaveToGoogleSheet() {
  if (!state.workflowItems.length) {
    showToast('Belum ada baris aktivitas untuk dikirim.', 'warning');
    return;
  }

  const shiftInfo = getCurrentShiftInfo();

  // Pastikan setiap baris non-ISOMA terisi aktivitas/uraian dan jam rapi
  const hasMissingText = state.workflowItems.some(it => !it.isIsoma && !String(it.aktivitas || '').trim() && !String(it.uraian || '').trim());
  if (hasMissingText) {
    showToast('Ada baris kosong tanpa Aktivitas/Uraian. Lengkapi atau hapus baris kosong dulu.', 'warning');
    return;
  }
  const hasMissingTime = state.workflowItems.some(it => !String(it.jam || '').trim());
  if (hasMissingTime) {
    state.workflowItems = distributeWorkflowTimes(state.workflowItems, shiftInfo, state.includeIsoma);
    renderWorkflowTable();
    persistDraft();
  }

  const mode = $('saveModeSelect').value || 'append';
  const btn = $('btnPushToSheet');
  const origHtml = btn.innerHTML;

  state.isSaving = true;
  btn.disabled = true;
  btn.innerHTML = '<span class="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span> Mengirim ke Sheet Jovan...';

  try {
    const res = await sheetsClient.saveEntries({
      tanggal: shiftInfo.sheetDate,
      mode,
      items: state.workflowItems
    });
    showToast(`Berhasil! ${res.savedCount} baris tersimpan ke sheet "${res.sheetName}" (${res.tanggal}).`, 'success');
    await fetchSheetHistory();
  } catch (err) {
    showToast(err.message || 'Gagal menyimpan ke Google Sheets.', 'error');
  } finally {
    state.isSaving = false;
    btn.disabled = false;
    btn.innerHTML = origHtml;
    refreshIcons();
  }
}

function handleCopyWhatsAppSummary() {
  if (!state.workflowItems.length) {
    showToast('Belum ada alur kerja untuk disalin.', 'warning');
    return;
  }
  const info = getCurrentShiftInfo();
  const lines = [
    `*RKH Harian - ${APP_CONSTANTS.PIC_NAME}*`,
    `Tanggal: ${info.dayName}, ${info.sheetDate} (${info.activeType})`,
    ''
  ];

  state.workflowItems.forEach((it, idx) => {
    if (it.isIsoma) {
      lines.push(`${idx + 1}. [${it.jam}] ISOMA`);
    } else {
      lines.push(`${idx + 1}. [${it.jam}] *${it.aktivitas}* - ${it.uraian} (${it.status})`);
    }
  });

  navigator.clipboard.writeText(lines.join('\n'))
    .then(() => showToast('Ringkasan RKH disalin! Siap ditempel ke WhatsApp.', 'success'))
    .catch(() => showToast('Gagal menyalin ke clipboard.', 'error'));
}

/* ==================== SHEET HISTORY TAB ==================== */

async function fetchSheetHistory() {
  const statusEl = $('sheetHistoryStatus');
  const tbody = $('sheetHistoryTbody');
  if (!state.settings.webAppUrl || !state.settings.appToken) {
    if (statusEl) statusEl.textContent = 'Isi URL Web App & APP_TOKEN di Pengaturan untuk membaca sheet Jovan.';
    return;
  }

  state.isLoadingSheet = true;
  if (statusEl) statusEl.textContent = 'Memuat data terbaru dari sheet Jovan...';

  try {
    const filterDate = ($('sheetFilterDate')?.value || '').trim();
    const res = await sheetsClient.getEntries(80, filterDate);
    state.sheetEntries = res.entries || [];
    renderSheetHistory();
    if (statusEl) {
      statusEl.textContent = `Menampilkan ${state.sheetEntries.length} baris terakhir dari sheet "${res.sheetName}" (shift lain tidak tersentuh).`;
    }
  } catch (err) {
    if (statusEl) statusEl.textContent = 'Gagal memuat: ' + (err.message || err);
    if (tbody) tbody.innerHTML = '';
    showToast(err.message || 'Gagal membaca sheet Jovan.', 'error');
  } finally {
    state.isLoadingSheet = false;
  }
}

function renderSheetHistory() {
  const tbody = $('sheetHistoryTbody');
  if (!tbody) return;

  if (!state.sheetEntries.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="text-center py-8 text-slate-400 text-xs">Belum ada data ditemukan pada sheet Jovan.</td></tr>';
    return;
  }

  // Tampilkan terbaru di atas agar mudah dilihat
  const rows = [...state.sheetEntries].reverse();
  tbody.innerHTML = rows.map((entry) => {
    if (entry.isIsoma) {
      return `
        <tr class="bg-slate-200/75 border-b border-slate-300 text-xs">
          <td class="px-2 py-2 text-center text-slate-500">${entry.no}</td>
          <td class="px-2 py-2 text-center font-medium text-slate-600 whitespace-nowrap">${escapeHtml(entry.tanggal)}</td>
          <td class="px-2 py-2 text-center font-mono-time text-slate-600 whitespace-nowrap">${escapeHtml(entry.jam)}</td>
          <td colspan="4" class="px-3 py-2 text-center font-bold text-slate-600">ISOMA</td>
        </tr>
      `;
    }

    const statusBadge = entry.status === 'Done'
      ? 'bg-emerald-500 text-white'
      : entry.status === 'In Progress'
        ? 'bg-amber-400 text-slate-900'
        : 'bg-rose-500 text-white';

    return `
      <tr class="bg-white hover:bg-slate-50 border-b border-slate-200 text-xs">
        <td class="px-2 py-2 text-center font-semibold text-slate-600">${entry.no}</td>
        <td class="px-2 py-2 text-center bg-sky-50/60 font-semibold text-sky-900 whitespace-nowrap">${escapeHtml(entry.tanggal)}</td>
        <td class="px-2 py-2 text-center font-mono-time text-slate-700 whitespace-nowrap">${escapeHtml(entry.jam)}</td>
        <td class="px-2 py-2 font-semibold text-slate-800">${escapeHtml(entry.aktivitas)}</td>
        <td class="px-2 py-2 text-slate-600">${escapeHtml(entry.uraian)}</td>
        <td class="px-2 py-2 text-center whitespace-nowrap">${escapeHtml(entry.realisasi || '-')}</td>
        <td class="px-2 py-2 text-center">
          <select data-row="${entry.rowNumber}" class="sheet-status-select rounded-lg px-2 py-1 text-[11px] font-bold cursor-pointer ${statusBadge}">
            <option value="Done" ${entry.status === 'Done' ? 'selected' : ''} class="bg-white text-slate-900">Done</option>
            <option value="In Progress" ${entry.status === 'In Progress' ? 'selected' : ''} class="bg-white text-slate-900">In Progress</option>
            <option value="Pending" ${entry.status === 'Pending' ? 'selected' : ''} class="bg-white text-slate-900">Pending</option>
          </select>
        </td>
      </tr>
    `;
  }).join('');
}

/* ==================== SETTINGS TAB ==================== */

function populateSettingsForm() {
  const s = state.settings;
  $('setWebAppUrl').value = s.webAppUrl || '';
  $('setAppToken').value = s.appToken || '';
  $('setAiMode').value = s.aiMode || 'auto';
  $('setGeminiKey').value = s.geminiApiKey || '';
  $('setGeminiModel').value = s.geminiModel || 'gemini-2.5-flash';
  $('setShift2IsomaStart').value = s.shift2IsomaStart || '18:00';
  $('setShift2IsomaEnd').value = s.shift2IsomaEnd || '19:00';

  const dayIds = [1, 2, 3, 4, 5, 6, 0];
  for (const d of dayIds) {
    const el = $(`schedDay-${d}`);
    if (el) el.value = (s.scheduleDays && s.scheduleDays[d]) || DEFAULT_JOVAN_SCHEDULE.days[d];
  }
}

function handleSaveSettings(e) {
  e.preventDefault();
  const next = {
    webAppUrl: $('setWebAppUrl').value.trim(),
    appToken: $('setAppToken').value.trim(),
    aiMode: $('setAiMode').value,
    geminiApiKey: $('setGeminiKey').value.trim(),
    geminiModel: $('setGeminiModel').value.trim() || 'gemini-2.5-flash',
    shift2IsomaStart: $('setShift2IsomaStart').value || '18:00',
    shift2IsomaEnd: $('setShift2IsomaEnd').value || '19:00',
    scheduleDays: {
      1: $('schedDay-1').value,
      2: $('schedDay-2').value,
      3: $('schedDay-3').value,
      4: $('schedDay-4').value,
      5: $('schedDay-5').value,
      6: $('schedDay-6').value,
      0: $('schedDay-0').value
    }
  };
  state.settings = next;
  saveSettings(next);
  renderShiftBanner();
  showToast('Pengaturan disimpan di browser ini.', 'success');
}

async function handleTestConnection() {
  // Simpan sementara input form dulu
  handleSaveSettings(new Event('submit'));
  const btn = $('btnTestConnection');
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Menguji...';
  try {
    const res = await sheetsClient.ping();
    const aiStatus = res.hasGeminiProxy ? 'Gemini AI Proxy: AKTIF' : 'Gemini AI Proxy: belum diset (pakai Key Browser / Lokal)';
    showToast(`${res.message || 'Koneksi ke sheet Jovan berhasil!'} • ${aiStatus}`, 'success');
  } catch (err) {
    showToast(err.message || 'Koneksi gagal.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

async function handleSyncScheduleFromSheet() {
  try {
    const res = await sheetsClient.getShiftSchedule();
    if (res.schedule && res.schedule.found && res.schedule.days) {
      state.settings.scheduleDays = {
        ...state.settings.scheduleDays,
        ...res.schedule.days
      };
      saveSettings(state.settings);
      populateSettingsForm();
      renderShiftBanner();
      showToast('Jadwal shift JOVAN berhasil disinkronkan dari Google Sheet!', 'success');
    } else {
      showToast(res.schedule?.message || 'Jadwal tidak ditemukan, memakai jadwal lokal.', 'warning');
    }
  } catch (err) {
    showToast(err.message || 'Gagal sinkron jadwal.', 'error');
  }
}

function handleCopyQuickSetupLink() {
  handleSaveSettings(new Event('submit'));
  const link = buildQuickSetupLink(state.settings);
  navigator.clipboard.writeText(link)
    .then(() => showToast('Link setup cepat disalin! Buka link ini di HP agar langsung terhubung.', 'success'))
    .catch(() => showToast('Gagal menyalin link setup.', 'error'));
}

/* ==================== INIT & EVENT WIRING ==================== */

function init() {
  const imported = tryImportSetupFromHash();
  if (imported) {
    state.settings = loadSettings();
  }

  const todayIso = getTodayIsoWita();
  const draft = loadDraft();
  if (draft && draft.savedDay === todayIso) {
    if (draft.selectedDate) state.selectedDate = draft.selectedDate;
    if (draft.overrideShift) state.overrideShift = draft.overrideShift;
    if (typeof draft.includeIsoma === 'boolean') state.includeIsoma = draft.includeIsoma;
    if (draft.transcript) state.transcript = draft.transcript;
    if (Array.isArray(draft.workflowItems)) state.workflowItems = draft.workflowItems;
  } else {
    state.selectedDate = todayIso;
    state.overrideShift = 'AUTO';
  }

  // Set UI initial values
  $('inputDate').value = state.selectedDate;
  $('overrideShiftSelect').value = state.overrideShift;
  $('toggleIsoma').checked = state.includeIsoma;
  $('defaultStatusSelect').value = state.defaultStatus;
  $('transcriptInput').value = state.transcript;

  populateSettingsForm();
  renderShiftBanner();
  renderWorkflowTable();
  switchTab('voice');

  if (!voiceEngine.isSupported()) {
    const notice = $('speechUnsupportedNote');
    if (notice) notice.classList.remove('hidden');
  }

  if (imported) {
    showToast('Konfigurasi otomatis berhasil diimpor ke perangkat ini!', 'success');
  }

  // Event listeners - Tabs
  $('tabBtn-voice').addEventListener('click', () => switchTab('voice'));
  $('tabBtn-workflow').addEventListener('click', () => switchTab('workflow'));
  $('tabBtn-sheet').addEventListener('click', () => switchTab('sheet'));
  $('tabBtn-settings').addEventListener('click', () => switchTab('settings'));
  $('connectionStatusPill').addEventListener('click', () => switchTab('settings'));

  // Event listeners - Date & Shift Controls
  $('inputDate').addEventListener('change', (e) => {
    state.selectedDate = e.target.value || getTodayIsoWita();
    renderShiftBanner();
    renderWorkflowTable();
    persistDraft();
  });

  $('overrideShiftSelect').addEventListener('change', (e) => {
    state.overrideShift = e.target.value;
    renderShiftBanner();
    persistDraft();
  });

  $('toggleIsoma').addEventListener('change', (e) => {
    state.includeIsoma = e.target.checked;
    persistDraft();
  });

  $('defaultStatusSelect').addEventListener('change', (e) => {
    state.defaultStatus = e.target.value;
  });

  // Event listeners - Voice & Transcript
  $('btnToggleMic').addEventListener('click', () => voiceEngine.toggle());
  $('transcriptInput').addEventListener('input', (e) => {
    state.transcript = e.target.value;
    persistDraft();
  });

  $('btnClearTranscript').addEventListener('click', () => {
    $('transcriptInput').value = '';
    state.transcript = '';
    persistDraft();
  });

  $('btnSampleVoice').addEventListener('click', () => {
    const sample = 'Tadi pagi jam 8 sampai setengah 11 bantu ngopek box simcard sembari menunggu reload, terus sampai setengah 12 menyiapkan list top up harian buat simbank, habis itu bikin list sama cek kuota burn Bali November. Siang habis isoma jam 1 cabut simcard simbank B3IDDCM007 rak 2 Bali 0 sampai 299 lalu lanjut 299 sampai 700, terus jam 2 sampai jam 4 pasang lagi simcard di rak 2 Bali.';
    $('transcriptInput').value = sample;
    state.transcript = sample;
    persistDraft();
    showToast('Contoh catatan suara dimasukkan. Klik Generate Alur Kerja!', 'info');
  });

  $('btnGenerateWorkflow').addEventListener('click', handleGenerateWorkflow);

  // Event listeners - Workflow Table Delegation
  $('workflowTbody').addEventListener('input', (e) => {
    const target = e.target;
    if (!target.classList.contains('wf-input')) return;
    const idx = parseInt(target.dataset.idx, 10);
    const field = target.dataset.field;
    if (Number.isNaN(idx) || !state.workflowItems[idx]) return;

    state.workflowItems[idx][field] = target.value;
    if (field === 'status') {
      // Update warna dropdown langsung & realisasi default jika masih default
      if (target.value === 'Done' && (!state.workflowItems[idx].realisasi || state.workflowItems[idx].realisasi === 'Proses' || state.workflowItems[idx].realisasi === 'Belum')) {
        state.workflowItems[idx].realisasi = 'Selesai';
      }
      renderWorkflowTable();
    }
    persistDraft();
  });

  $('workflowTbody').addEventListener('click', (e) => {
    const btn = e.target.closest('.wf-action');
    if (!btn) return;
    const idx = parseInt(btn.dataset.idx, 10);
    const action = btn.dataset.action;
    if (Number.isNaN(idx) || !state.workflowItems[idx]) return;

    if (action === 'delete') {
      state.workflowItems.splice(idx, 1);
    } else if (action === 'up' && idx > 0) {
      const tmp = state.workflowItems[idx - 1];
      state.workflowItems[idx - 1] = state.workflowItems[idx];
      state.workflowItems[idx] = tmp;
    } else if (action === 'down' && idx < state.workflowItems.length - 1) {
      const tmp = state.workflowItems[idx + 1];
      state.workflowItems[idx + 1] = state.workflowItems[idx];
      state.workflowItems[idx] = tmp;
    }
    persistDraft();
    renderWorkflowTable();
  });

  $('btnAddRow').addEventListener('click', () => addManualWorkflowRow(false));
  $('btnAddIsoma').addEventListener('click', () => addManualWorkflowRow(true));
  $('btnRecalcTimes').addEventListener('click', handleRecalculateTimes);
  $('btnCopyWa').addEventListener('click', handleCopyWhatsAppSummary);
  $('btnPushToSheet').addEventListener('click', handleSaveToGoogleSheet);

  // Event listeners - Sheet History
  $('btnRefreshSheet').addEventListener('click', fetchSheetHistory);
  $('btnFilterToday').addEventListener('click', () => {
    $('sheetFilterDate').value = getCurrentShiftInfo().sheetDate;
    fetchSheetHistory();
  });
  $('btnClearSheetFilter').addEventListener('click', () => {
    $('sheetFilterDate').value = '';
    fetchSheetHistory();
  });

  $('sheetHistoryTbody').addEventListener('change', async (e) => {
    const sel = e.target;
    if (!sel.classList.contains('sheet-status-select')) return;
    const rowNumber = parseInt(sel.dataset.row, 10);
    const status = sel.value;
    try {
      await sheetsClient.updateStatus({ rowNumber, status });
      showToast(`Baris ${rowNumber} di sheet Jovan diperbarui menjadi ${status}.`, 'success');
      fetchSheetHistory();
    } catch (err) {
      showToast(err.message || 'Gagal memperbarui status.', 'error');
    }
  });

  // Event listeners - Settings
  $('settingsForm').addEventListener('submit', handleSaveSettings);
  $('btnTestConnection').addEventListener('click', handleTestConnection);
  $('btnSyncSchedule').addEventListener('click', handleSyncScheduleFromSheet);
  $('btnCopySetupLink').addEventListener('click', handleCopyQuickSetupLink);

  refreshIcons();
}

document.addEventListener('DOMContentLoaded', init);
