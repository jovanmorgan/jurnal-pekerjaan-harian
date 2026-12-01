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
} from './config.js?v=20261127d';
import {
  applyRowTimeEdit,
  distributeWorkflowTimes,
  formatDotRange,
  getDurationLabel,
  getShiftInfoForDate,
  getTodayIsoWita,
  minutesToInputTime,
  parseJamRange,
  timeToMinutes
} from './shift-engine.js?v=20261127d';
import { AudioRecorderEngine, VoiceEngine } from './voice-engine.js?v=20261127d';
import { SheetsClient } from './sheets-client.js?v=20261127d';
import { generateWorkflow, normalizeWorkflowItems, refineInputText } from './ai-refiner.js?v=20261127d';
import {
  buildCategoryRecord,
  cleanCategoryName,
  loadLocalCategories,
  matchCategoryBySubject,
  resolveItemsWithCategories,
  saveLocalCategories
} from './category-engine.js?v=20261127d';

const state = {
  settings: loadSettings(),
  selectedDate: getTodayIsoWita(),
  overrideShift: 'AUTO',
  includeIsoma: true,
  defaultStatus: 'Done',
  slotMode: 'flexible',
  transcript: '',
  rawTranscriptBackup: '',
  lastRefinedText: '',
  interimText: '',
  workflowItems: [],
  categories: loadLocalCategories(),
  categorySearch: '',
  editingCategoryId: null,
  lastEngineLabel: '',
  sheetEntries: [],
  activeTab: 'voice', // 'voice' | 'workflow' | 'categories' | 'sheet' | 'settings'
  editingTimeIdx: null,
  isRefiningInput: false,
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

function autoResizeEl(el, minHeightPx = 0) {
  if (!el) return;
  el.style.height = 'auto';
  const next = Math.max(minHeightPx, el.scrollHeight);
  if (next > 0) {
    el.style.height = `${next}px`;
  }
}

function autoResizeWorkflowInputs() {
  document.querySelectorAll('#workflowTbody .wf-autogrow').forEach((el) => {
    autoResizeEl(el, 44);
  });
}

function updateTranscriptUiState() {
  const restoreBtn = $('btnRestoreRawTranscript');
  const noticeEl = $('refinedInputNotice');
  const hasBackup = Boolean(state.rawTranscriptBackup && state.rawTranscriptBackup.trim() && state.rawTranscriptBackup.trim() !== state.transcript.trim());
  const isRefined = Boolean(state.lastRefinedText && state.transcript.trim() === state.lastRefinedText.trim());

  if (restoreBtn) restoreBtn.classList.toggle('hidden', !hasBackup);
  if (noticeEl) noticeEl.classList.toggle('hidden', !isRefined);

  const srcBox = $('workflowSourceBox');
  const srcText = $('workflowSourceText');
  if (srcBox && srcText) {
    const displaySrc = (state.transcript || '').trim();
    srcBox.classList.toggle('hidden', !displaySrc || !state.workflowItems.length);
    srcText.textContent = displaySrc;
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
    let connected = Boolean(state.settings.webAppUrl && state.settings.appToken);
    let label = 'Sheet: Jovan';
    if (sheetsClient.isLocalPython && sheetsClient.localInfo) {
      const ga = sheetsClient.localInfo.googleAuth || {};
      connected = Boolean(ga.oauthConnected || ga.hasAppsScriptFallback);
      label = ga.oauthConnected ? 'Sheet: Jovan (OAuth)' : (ga.hasAppsScriptFallback ? 'Sheet: Jovan (GAS)' : 'Perlu Login Google');
    }
    if (connected) {
      connPill.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-pointer';
      connPill.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-500"></span> ${escapeHtml(label)}`;
    } else {
      connPill.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200 cursor-pointer';
      connPill.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-500"></span> ${escapeHtml(sheetsClient.isLocalPython ? 'Perlu Login Google' : 'Belum Konek Sheet')}`;
    }
  }

  // Update AI Status Banner
  const aiBanner = $('aiVoiceStatusBanner');
  const aiText = $('aiVoiceStatusText');
  const aiBtn = $('btnGoToAiSettings');
  if (aiBanner && aiText) {
    const hasGemini = Boolean((state.settings.geminiApiKey || '').trim()) || Boolean(sheetsClient.localInfo?.hasGeminiKey);
    const aiDisabled = state.settings.aiMode === 'local';
    if (hasGemini && !aiDisabled) {
      aiBanner.className = 'flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs text-emerald-900';
      aiText.innerHTML = '<strong>Gemini AI AKTIF:</strong> Setiap kata yang Anda ucapkan/ketik dicek AI dulu dan dirangkai spesifik sesuai job desk SIM Bank Bali.';
      if (aiBtn) aiBtn.classList.add('hidden');
    } else {
      aiBanner.className = 'flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2 text-xs text-amber-900';
      aiText.innerHTML = '<strong>Gemini AI Belum Aktif (Pakai Parser Lokal):</strong> Untuk hasil AI yang paling berbobot &amp; cek konteks penuh, masukkan Gemini API Key di tab Atur.';
      if (aiBtn) aiBtn.classList.remove('hidden');
    }
  }
}

/* ==================== TAB NAVIGATION ==================== */

function switchTab(tabName) {
  state.activeTab = tabName;
  const tabs = ['voice', 'workflow', 'categories', 'sheet', 'settings'];
  for (const t of tabs) {
    const panel = $(`panel-${t}`);
    const btn = $(`tabBtn-${t}`);
    if (panel) panel.classList.toggle('hidden', t !== tabName);
    if (btn) {
      if (t === tabName) {
        btn.className = 'flex flex-col sm:flex-row items-center justify-center gap-1 px-2 py-2 rounded-xl text-[11px] sm:text-sm font-bold bg-slate-900 text-white shadow-sm transition';
      } else {
        btn.className = 'flex flex-col sm:flex-row items-center justify-center gap-1 px-2 py-2 rounded-xl text-[11px] sm:text-sm font-semibold text-slate-600 hover:bg-slate-100 transition';
      }
    }
  }

  const canLoadSheet = sheetsClient.isLocalPython || Boolean(state.settings.webAppUrl && state.settings.appToken);
  if (tabName === 'sheet' && state.sheetEntries.length === 0 && canLoadSheet) {
    fetchSheetHistory();
  }
  if (tabName === 'categories') {
    renderCategoriesPanel();
  }
  if (tabName === 'workflow') {
    requestAnimationFrame(autoResizeWorkflowInputs);
  }
  if (tabName === 'voice') {
    requestAnimationFrame(() => autoResizeEl($('transcriptInput'), 130));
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

const audioRecorder = new AudioRecorderEngine({
  onStateChange: (recording) => {
    const btn = $('btnToggleAudioRec');
    const eq = $('voiceEq');
    const eqText = $('voiceEqText');
    const label = $('audioRecBtnLabel');
    if (btn) {
      btn.classList.toggle('mic-recording', recording);
      btn.classList.toggle('bg-rose-600', recording);
      btn.classList.toggle('hover:bg-rose-700', recording);
      btn.classList.toggle('bg-indigo-600', !recording);
      btn.classList.toggle('hover:bg-indigo-700', !recording);
    }
    if (eq) eq.classList.toggle('hidden', !recording);
    if (eqText) {
      eqText.textContent = recording
        ? 'Merekam audio HP... bicara santai lalu klik Stop untuk proses AI'
        : 'Mikrofon aktif (Bahasa Indonesia)... silakan bicara';
    }
    if (label) label.textContent = recording ? 'Stop & Proses Audio' : 'Rekam Audio HP (AI)';
  },
  onAudioReady: async (blob) => {
    const btn = $('btnToggleAudioRec');
    const orig = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span> Mengubah Suara ke Alur...';
    }
    try {
      const shiftInfo = getCurrentShiftInfo();
      const res = await sheetsClient.transcribeAudioWithAi({
        blob,
        shiftInfo,
        includeIsoma: state.includeIsoma,
        defaultStatus: state.defaultStatus,
        slotMode: state.slotMode
      });
      if (res.transcript) {
        const cur = ($('transcriptInput').value || '').trim();
        const combined = cur ? `${cur}\n${res.transcript}` : res.transcript;
        $('transcriptInput').value = combined;
        state.transcript = combined;
        state.lastRefinedText = combined;
        autoResizeEl($('transcriptInput'), 130);
      }
      if (Array.isArray(res.items) && res.items.length > 0) {
        const normalized = normalizeWorkflowItems(res.items, state.defaultStatus);
        if (Array.isArray(res.categories) && res.categories.length > 0) {
          state.categories = res.categories;
          saveLocalCategories(res.categories);
          state.workflowItems = normalized;
        } else {
          const resolved = resolveItemsWithCategories(normalized, state.categories, { source: 'ai', autoCreateNew: true });
          state.workflowItems = resolved.items;
          state.categories = resolved.categories;
        }
        state.lastEngineLabel = `Gemini Audio (${res.model || 'gemini-2.5-flash'})`;
        persistDraft();
        renderCategoriesPanel();
        renderWorkflowTable();
        updateTranscriptUiState();
        switchTab('workflow');
        showToast(`Suara diproses! ${state.workflowItems.length} baris alur kerja siap.`, 'success');
      } else {
        persistDraft();
        updateTranscriptUiState();
        showToast('Suara ditranskripsikan ke kotak teks. Klik 2. Buat Tabel RKH.', 'info');
      }
    } catch (err) {
      showToast(err.message || 'Gagal memproses rekaman audio.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = orig;
      }
      refreshIcons();
    }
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
    slotMode: state.slotMode,
    transcript: state.transcript,
    rawTranscriptBackup: state.rawTranscriptBackup,
    lastRefinedText: state.lastRefinedText,
    workflowItems: state.workflowItems
  });
}

async function handleRefineInputOnly() {
  const text = ($('transcriptInput').value || '').trim();
  state.transcript = text;
  if (!text) {
    showToast('Ketik atau rekam pekerjaan harianmu dulu ya.', 'warning');
    return;
  }

  if (voiceEngine.isListening) {
    voiceEngine.stop();
  }

  const btn = $('btnRefineInputAi');
  const originalHtml = btn.innerHTML;
  state.isRefiningInput = true;
  btn.disabled = true;
  btn.innerHTML = '<span class="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span> Merapikan ke Input...';

  try {
    const shiftInfo = getCurrentShiftInfo();
    const { refinedText, engineLabel } = await refineInputText({
      transcript: text,
      shiftInfo,
      settings: state.settings,
      sheetsClient
    });

    if (!state.rawTranscriptBackup) {
      state.rawTranscriptBackup = text;
    }
    state.transcript = refinedText;
    state.lastRefinedText = refinedText;
    const inputEl = $('transcriptInput');
    inputEl.value = refinedText;
    inputEl.classList.add('ring-2', 'ring-emerald-400', 'border-emerald-500');
    setTimeout(() => {
      inputEl.classList.remove('ring-2', 'ring-emerald-400', 'border-emerald-500');
    }, 1600);
    autoResizeEl(inputEl, 130);
    updateTranscriptUiState();
    persistDraft();
    showToast(`Poin penting siap di kotak input (${engineLabel}). Silakan cek/edit lalu klik 2. Buat Tabel RKH.`, 'success');
  } catch (err) {
    showToast(err.message || 'Gagal merapikan teks ke input.', 'error');
  } finally {
    state.isRefiningInput = false;
    btn.disabled = false;
    btn.innerHTML = originalHtml;
    refreshIcons();
  }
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
  btn.innerHTML = '<span class="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span> Memproses AI &amp; Tabel...';

  try {
    const shiftInfo = getCurrentShiftInfo();
    const alreadyRefined = Boolean(state.lastRefinedText && text === state.lastRefinedText);
    const { items, categories, newlyCreatedCategories, refinedText, engineLabel } = await generateWorkflow({
      transcript: text,
      shiftInfo,
      includeIsoma: state.includeIsoma,
      defaultStatus: state.defaultStatus,
      slotMode: state.slotMode,
      settings: state.settings,
      sheetsClient,
      categories: state.categories
    });

    if (Array.isArray(categories)) {
      state.categories = categories;
      if (sheetsClient.isLocalPython) {
        sheetsClient.registerCategoriesBatch({ items, source: 'ai' })
          .then((srvRes) => {
            if (srvRes?.categories) {
              state.categories = srvRes.categories;
              saveLocalCategories(srvRes.categories);
              renderCategoriesPanel();
            }
          })
          .catch(() => {});
      }
    }

    // Masukkan hasil generate kembali ke kotak input agar user bisa melihat & mengedit poin penting yang dipakai
    if (!alreadyRefined && refinedText) {
      state.rawTranscriptBackup = text;
      state.transcript = refinedText;
      state.lastRefinedText = refinedText;
      $('transcriptInput').value = refinedText;
      autoResizeEl($('transcriptInput'), 130);
    }

    state.workflowItems = items;
    state.lastEngineLabel = engineLabel;
    persistDraft();
    renderCategoriesPanel();
    renderWorkflowTable();
    updateTranscriptUiState();
    switchTab('workflow');
    const newCatNote = newlyCreatedCategories?.length ? ` (${newlyCreatedCategories.length} kategori baru disimpan)` : '';
    showToast(`Selesai! Poin input dirapikan & ${items.length} baris RKH siap${newCatNote} (${engineLabel}).`, 'success');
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
    updateTranscriptUiState();
    return;
  }

  if (emptyBox) emptyBox.classList.add('hidden');
  if (tableWrap) tableWrap.classList.remove('hidden');

  const shiftInfo = getCurrentShiftInfo();

  const sortedCats = [...(state.categories || [])].sort((a, b) =>
    (b.usageCount || 0) - (a.usageCount || 0) || String(a.name || '').localeCompare(String(b.name || ''))
  );

  tbody.innerHTML = state.workflowItems.map((item, idx) => {
    const durLabel = getDurationLabel(item.jam);
    const jamDisplay = item.jam ? escapeHtml(item.jam) : 'Atur Jam';

    if (item.isIsoma) {
      return `
        <tr class="bg-slate-200/80 border-b border-slate-300 text-xs">
          <td class="px-2 py-2.5 text-center font-bold text-slate-700">${idx + 1}</td>
          <td class="px-2 py-2.5 text-center text-slate-600 font-medium whitespace-nowrap">${escapeHtml(shiftInfo.sheetDate)}</td>
          <td class="px-2 py-2 text-center">
            <button type="button" data-idx="${idx}" title="Klik untuk ubah jam ISOMA"
              class="wf-time-btn inline-flex flex-col items-center justify-center px-2.5 py-1 rounded-xl bg-white hover:bg-sky-50 border border-slate-300 hover:border-sky-400 transition cursor-pointer">
              <span class="font-mono-time text-xs font-bold text-slate-800">${jamDisplay}</span>
              ${durLabel ? `<span class="text-[10px] font-semibold text-slate-500">${durLabel} • klik edit</span>` : ''}
            </button>
          </td>
          <td colspan="4" class="px-3 py-2.5 text-center font-bold tracking-wider text-slate-700">
            ISOMA (Istirahat, Sholat, Makan)
          </td>
          <td class="px-2 py-2.5 text-center text-slate-500">-</td>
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
      ? 'bg-[#00b050] text-slate-950'
      : item.status === 'In Progress'
        ? 'bg-amber-400 text-slate-950'
        : 'bg-rose-500 text-white';

    return `
      <tr class="bg-white hover:bg-slate-50/80 border-b border-slate-200 text-xs align-top">
        <td class="px-2 py-2.5 text-center font-bold text-slate-600 pt-3">${idx + 1}</td>
        <td class="px-2 py-2.5 text-center text-sky-800 bg-sky-50/70 font-semibold whitespace-nowrap pt-3">${escapeHtml(shiftInfo.sheetDate)}</td>
        <td class="px-2 py-2 text-center">
          <button type="button" data-idx="${idx}" title="Klik untuk modifikasi jam baris ini"
            class="wf-time-btn w-full min-w-[104px] inline-flex flex-col items-center justify-center px-2.5 py-1.5 rounded-xl bg-sky-50/80 hover:bg-sky-100 border border-sky-200 hover:border-sky-400 transition cursor-pointer">
            <span class="font-mono-time text-xs font-bold text-sky-900">${jamDisplay}</span>
            <span class="text-[10px] font-semibold text-sky-600">${durLabel ? `${durLabel} • ubah` : 'klik atur'}</span>
          </button>
        </td>
        <td class="px-2 py-2 min-w-[205px] space-y-1.5">
          <textarea rows="2" data-idx="${idx}" data-field="aktivitas" placeholder="Kategori / subjek aktivitas"
            class="wf-input wf-autogrow w-full font-semibold text-slate-800 bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 leading-snug focus:bg-white focus:border-sky-500 outline-none resize-none overflow-hidden">${escapeHtml(item.aktivitas)}</textarea>
          <div class="flex flex-wrap items-center gap-1.5">
            ${item.categoryStatus === 'new'
              ? '<span class="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">★ Kategori Baru</span>'
              : '<span class="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">✓ Kategori Tersimpan</span>'}
            <select data-idx="${idx}" class="wf-cat-pick flex-1 min-w-[110px] text-[10px] font-semibold bg-white border border-slate-200 rounded-md px-1.5 py-0.5 text-slate-600 focus:border-indigo-400 outline-none">
              <option value="">Pilih kategori...</option>
              ${sortedCats.map(c => `<option value="${escapeHtml(c.name)}" ${c.name.toLowerCase() === String(item.aktivitas || '').trim().toLowerCase() ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
            </select>
          </div>
        </td>
        <td class="px-2 py-2 min-w-[275px]">
          <textarea rows="2" data-idx="${idx}" data-field="uraian" placeholder="Uraian singkat & jelas"
            class="wf-input wf-autogrow w-full text-slate-700 bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 leading-snug focus:bg-white focus:border-sky-500 outline-none resize-none overflow-hidden">${escapeHtml(item.uraian)}</textarea>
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
            class="wf-input rounded-full px-3 py-1.5 text-xs font-bold cursor-pointer shadow-sm ${statusClass}">
            <option value="Done" ${item.status === 'Done' ? 'selected' : ''} class="bg-white text-slate-900">Done</option>
            <option value="In Progress" ${item.status === 'In Progress' ? 'selected' : ''} class="bg-white text-slate-900">In Progress</option>
            <option value="Pending" ${item.status === 'Pending' ? 'selected' : ''} class="bg-white text-slate-900">Pending</option>
          </select>
        </td>
        <td class="px-2 py-2 min-w-[165px]">
          <textarea rows="2" data-idx="${idx}" data-field="catatan" placeholder="Catatan penting (opsional)"
            class="wf-input wf-autogrow w-full text-xs text-slate-700 bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 leading-snug focus:bg-white focus:border-amber-500 outline-none resize-none overflow-hidden">${escapeHtml(item.catatan || '')}</textarea>
        </td>
        <td class="px-2 py-2 text-right whitespace-nowrap">
          <button type="button" data-action="up" data-idx="${idx}" title="Naik" class="wf-action p-1 text-slate-500 hover:text-slate-900">↑</button>
          <button type="button" data-action="down" data-idx="${idx}" title="Turun" class="wf-action p-1 text-slate-500 hover:text-slate-900">↓</button>
          <button type="button" data-action="delete" data-idx="${idx}" title="Hapus" class="wf-action p-1 text-rose-500 hover:text-rose-700 font-bold">✕</button>
        </td>
      </tr>
    `;
  }).join('');

  updateTranscriptUiState();
  requestAnimationFrame(autoResizeWorkflowInputs);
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

/* ==================== CLICK-TO-EDIT JAM PER BARIS ==================== */

function openTimeEditModal(idx) {
  const item = state.workflowItems[idx];
  if (!item) return;

  state.editingTimeIdx = idx;
  const shiftInfo = getCurrentShiftInfo();
  const parsed = parseJamRange(item.jam);
  const fallbackStart = timeToMinutes(shiftInfo.start) ?? 480;
  const startMin = parsed ? parsed.startMin : fallbackStart;
  const endMin = parsed && parsed.endMin > startMin ? parsed.endMin : Math.min(23 * 60 + 59, startMin + 60);

  $('timeModalTaskTitle').textContent = item.isIsoma
    ? `Baris ${idx + 1}: ISOMA (Istirahat)`
    : `Baris ${idx + 1}: ${item.aktivitas || 'Aktivitas harian'}`;
  $('modalStartTime').value = minutesToInputTime(startMin);
  $('modalEndTime').value = minutesToInputTime(endMin);
  $('btnSplitRowTime').classList.toggle('hidden', Boolean(item.isIsoma));

  updateTimeModalDuration();
  $('timeEditModal').classList.remove('hidden');
}

function closeTimeEditModal() {
  state.editingTimeIdx = null;
  $('timeEditModal').classList.add('hidden');
}

function updateTimeModalDuration() {
  const s = timeToMinutes($('modalStartTime').value);
  const e = timeToMinutes($('modalEndTime').value);
  const preview = $('modalDurationPreview');
  if (s === null || e === null || e <= s) {
    preview.textContent = 'Jam selesai harus lebih besar dari jam mulai';
    preview.className = 'font-mono-time text-rose-600 font-bold';
    return;
  }
  const diff = e - s;
  const h = Math.floor(diff / 60);
  const m = diff % 60;
  const label = h > 0 && m > 0 ? `${h} jam ${m} menit` : (h > 0 ? `${h} jam` : `${m} menit`);
  preview.textContent = label;
  preview.className = 'font-mono-time text-sky-700 font-bold';
}

function nudgeModalTime(targetField, deltaMin) {
  const input = targetField === 'start' ? $('modalStartTime') : $('modalEndTime');
  const cur = timeToMinutes(input.value);
  if (cur === null) return;
  const next = Math.max(0, Math.min(23 * 60 + 59, cur + deltaMin));
  input.value = minutesToInputTime(next);
  updateTimeModalDuration();
}

function applyTimeModal() {
  const idx = state.editingTimeIdx;
  if (idx === null || !state.workflowItems[idx]) return;

  const s = timeToMinutes($('modalStartTime').value);
  const e = timeToMinutes($('modalEndTime').value);
  if (s === null || e === null || e <= s) {
    showToast('Jam selesai harus lebih akhir daripada jam mulai.', 'warning');
    return;
  }

  const cascade = $('modalCascadeCheck').checked;
  state.workflowItems = applyRowTimeEdit(state.workflowItems, idx, s, e, cascade);
  persistDraft();
  renderWorkflowTable();
  closeTimeEditModal();
  showToast(`Jam baris ${idx + 1} diperbarui (${formatDotRange(s, e)}).`, 'success');
}

function splitRowFromTimeModal() {
  const idx = state.editingTimeIdx;
  const item = idx !== null ? state.workflowItems[idx] : null;
  if (!item || item.isIsoma) return;

  const s = timeToMinutes($('modalStartTime').value);
  const e = timeToMinutes($('modalEndTime').value);
  if (s === null || e === null || (e - s) < 20) {
    showToast('Durasi minimal 20 menit untuk dipecah menjadi 2 baris.', 'warning');
    return;
  }

  const mid = Math.round(((s + e) / 2) / 5) * 5;
  const firstPart = { ...item, jam: formatDotRange(s, mid) };
  const secondPart = { ...item, jam: formatDotRange(mid, e) };

  state.workflowItems.splice(idx, 1, firstPart, secondPart);
  persistDraft();
  renderWorkflowTable();
  closeTimeEditModal();
  showToast(`Baris ${idx + 1} dipecah menjadi 2 slot (${firstPart.jam} & ${secondPart.jam}).`, 'success');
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
    // Simpan / perbarui kategori aktivitas dari baris final yang dikirim ke Sheet
    const resolvedFinal = resolveItemsWithCategories(state.workflowItems, state.categories, {
      source: 'sheet',
      autoCreateNew: true
    });
    state.categories = resolvedFinal.categories;
    if (sheetsClient.isLocalPython) {
      sheetsClient.registerCategoriesBatch({ items: state.workflowItems, source: 'sheet' })
        .then((srvRes) => {
          if (srvRes?.categories) {
            state.categories = srvRes.categories;
            saveLocalCategories(srvRes.categories);
            renderCategoriesPanel();
          }
        })
        .catch(() => {});
    }
    renderCategoriesPanel();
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
      const notePart = it.catatan ? ` | Catatan: ${it.catatan}` : '';
      lines.push(`${idx + 1}. [${it.jam}] *${it.aktivitas}* - ${it.uraian} (${it.status})${notePart}`);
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
  if (!sheetsClient.isLocalPython && (!state.settings.webAppUrl || !state.settings.appToken)) {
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
    tbody.innerHTML = '<tr><td colspan="8" class="text-center py-8 text-slate-400 text-xs">Belum ada data ditemukan pada sheet Jovan.</td></tr>';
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
          <td colspan="5" class="px-3 py-2 text-center font-bold text-slate-600">ISOMA</td>
        </tr>
      `;
    }

    const isProg = entry.status === 'In Progress' || entry.status === 'Progres';
    const statusBadge = entry.status === 'Done'
      ? 'bg-[#00b050] text-slate-950'
      : isProg
        ? 'bg-amber-400 text-slate-950'
        : 'bg-rose-500 text-white';

    return `
      <tr class="bg-white hover:bg-slate-50 border-b border-slate-200 text-xs align-top">
        <td class="px-2 py-2 text-center font-semibold text-slate-600">${entry.no}</td>
        <td class="px-2 py-2 text-center bg-sky-50/60 font-semibold text-sky-900 whitespace-nowrap">${escapeHtml(entry.tanggal)}</td>
        <td class="px-2 py-2 text-center font-mono-time text-slate-700 whitespace-nowrap">${escapeHtml(entry.jam)}</td>
        <td class="px-2 py-2 min-w-[180px] font-semibold text-slate-800 whitespace-pre-line break-words leading-snug">${escapeHtml(entry.aktivitas)}</td>
        <td class="px-2 py-2 min-w-[260px] text-slate-600 whitespace-pre-line break-words leading-snug">${escapeHtml(entry.uraian)}</td>
        <td class="px-2 py-2 min-w-[160px] text-slate-600 whitespace-pre-line break-words leading-snug">${escapeHtml(entry.catatan || '-')}</td>
        <td class="px-2 py-2 text-center whitespace-nowrap">${escapeHtml(entry.realisasi || '-')}</td>
        <td class="px-2 py-2 text-center">
          <select data-row="${entry.rowNumber}" class="sheet-status-select rounded-full px-3 py-1 text-[11px] font-bold cursor-pointer shadow-sm ${statusBadge}">
            <option value="Done" ${entry.status === 'Done' ? 'selected' : ''} class="bg-white text-slate-900">Done</option>
            <option value="In Progress" ${isProg ? 'selected' : ''} class="bg-white text-slate-900">In Progress</option>
            <option value="Pending" ${entry.status === 'Pending' ? 'selected' : ''} class="bg-white text-slate-900">Pending</option>
          </select>
        </td>
      </tr>
    `;
  }).join('');
}

/* ==================== CATEGORIES TAB (FOKUS SUBJEK) ==================== */

async function syncCategoriesFromBackend() {
  if (!sheetsClient.isLocalPython) {
    renderCategoriesPanel();
    return;
  }
  try {
    const res = await sheetsClient.getCategories();
    if (res?.ok && Array.isArray(res.categories)) {
      state.categories = res.categories;
      saveLocalCategories(res.categories);
      renderCategoriesPanel();
      if (state.workflowItems.length) {
        renderWorkflowTable();
      }
    }
  } catch {
    renderCategoriesPanel();
  }
}

function renderCategoriesPanel() {
  const countBadge = $('categoryCountBadge');
  const summaryLabel = $('categorySummaryLabel');
  const container = $('categoriesListContainer');
  const cats = Array.isArray(state.categories) ? state.categories : [];

  if (countBadge) countBadge.textContent = cats.length;

  const q = (state.categorySearch || '').trim().toLowerCase();
  const sorted = [...cats]
    .filter(c => {
      if (!q) return true;
      return String(c.name || '').toLowerCase().includes(q)
        || String(c.subject || '').toLowerCase().includes(q)
        || (c.keywords || []).some(k => String(k).toLowerCase().includes(q));
    })
    .sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0) || String(a.name || '').localeCompare(String(b.name || '')));

  if (summaryLabel) {
    summaryLabel.textContent = q
      ? `Menampilkan ${sorted.length} dari ${cats.length} kategori`
      : `${cats.length} kategori tersimpan rapi`;
  }

  if (!container) return;
  if (!sorted.length) {
    container.innerHTML = '<div class="sm:col-span-2 text-center py-8 text-xs text-slate-400 border-2 border-dashed border-slate-200 rounded-2xl">Belum ada kategori yang cocok dengan pencarian.</div>';
    return;
  }

  container.innerHTML = sorted.map((cat) => {
    const kws = (cat.keywords || []).slice(0, 6);
    const sourceBadge = cat.source === 'user'
      ? '<span class="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold">Manual</span>'
      : cat.source === 'sheet'
        ? '<span class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold">Sheet</span>'
        : cat.source === 'ai'
          ? '<span class="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 font-semibold">AI</span>'
          : '<span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold">Bawaan</span>';

    return `
      <div class="p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-indigo-300 shadow-sm flex flex-col justify-between gap-2.5 transition">
        <div class="flex items-start justify-between gap-2">
          <div class="space-y-1 min-w-0">
            <h3 class="text-sm font-bold text-slate-900 break-words">${escapeHtml(cat.name)}</h3>
            <p class="text-[11px] text-slate-500">Subjek inti: <code class="bg-slate-100 px-1.5 py-0.5 rounded text-slate-700">${escapeHtml(cat.subject || '-')}</code></p>
          </div>
          <div class="flex items-center gap-1 shrink-0 text-[10px]">
            ${sourceBadge}
            <span class="px-1.5 py-0.5 rounded bg-slate-900 text-white font-bold">${Number(cat.usageCount || 0)}x</span>
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <div class="flex flex-wrap gap-1">
            ${kws.map(k => `<span class="px-1.5 py-0.5 rounded-md bg-slate-100 text-[10px] text-slate-600">${escapeHtml(k)}</span>`).join('')}
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" data-action="edit" data-id="${escapeHtml(cat.id)}"
              class="cat-action-btn px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700">Edit</button>
            <button type="button" data-action="delete" data-id="${escapeHtml(cat.id)}"
              class="cat-action-btn px-2 py-1 rounded-lg text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700">Hapus</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

async function handleAddCategory(e) {
  e.preventDefault();
  const rawName = ($('newCategoryNameInput')?.value || '').trim();
  if (!rawName) {
    showToast('Masukkan nama kategori aktivitas dulu.', 'warning');
    return;
  }
  const cleanName = cleanCategoryName(rawName);
  const rawKw = ($('newCategoryKeywordsInput')?.value || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);

  if (sheetsClient.isLocalPython) {
    try {
      const res = await sheetsClient.upsertCategory({ name: cleanName, keywords: rawKw, source: 'user', incrementUsage: false });
      if (res?.categories) {
        state.categories = res.categories;
        saveLocalCategories(res.categories);
      }
      showToast(res?.created ? `Kategori baru "${cleanName}" disimpan.` : `Kategori "${cleanName}" diperbarui.`, 'success');
    } catch (err) {
      showToast(err.message || 'Gagal menyimpan kategori.', 'error');
      return;
    }
  } else {
    const existing = state.categories.find(c => c.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) {
      existing.keywords = [...new Set([...(existing.keywords || []), ...rawKw])];
      showToast(`Kategori "${existing.name}" diperbarui.`, 'success');
    } else {
      state.categories.push(buildCategoryRecord(cleanName, { source: 'user', keywords: rawKw, usageCount: 0 }));
      showToast(`Kategori baru "${cleanName}" disimpan.`, 'success');
    }
    saveLocalCategories(state.categories);
  }

  $('newCategoryNameInput').value = '';
  $('newCategoryKeywordsInput').value = '';
  renderCategoriesPanel();
  if (state.workflowItems.length) renderWorkflowTable();
}

function openCategoryEditModal(catId) {
  const cat = state.categories.find(c => c.id === catId);
  if (!cat) return;
  state.editingCategoryId = catId;
  $('editCategoryNameInput').value = cat.name || '';
  $('editCategoryKeywordsInput').value = (cat.keywords || []).join(', ');
  $('categoryEditModal').classList.remove('hidden');
}

function closeCategoryEditModal() {
  state.editingCategoryId = null;
  $('categoryEditModal').classList.add('hidden');
}

async function saveCategoryEditModal() {
  const catId = state.editingCategoryId;
  if (!catId) return;
  const rawName = ($('editCategoryNameInput').value || '').trim();
  if (!rawName) {
    showToast('Nama kategori tidak boleh kosong.', 'warning');
    return;
  }
  const cleanName = cleanCategoryName(rawName);
  const kws = ($('editCategoryKeywordsInput').value || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);

  if (sheetsClient.isLocalPython) {
    try {
      const res = await sheetsClient.updateCategory(catId, { name: cleanName, keywords: kws });
      if (res?.categories) {
        state.categories = res.categories;
        saveLocalCategories(res.categories);
      }
    } catch (err) {
      showToast(err.message || 'Gagal memperbarui kategori.', 'error');
      return;
    }
  } else {
    const idx = state.categories.findIndex(c => c.id === catId);
    if (idx !== -1) {
      const prev = state.categories[idx];
      state.categories[idx] = buildCategoryRecord(cleanName, {
        id: prev.id,
        source: prev.source || 'user',
        keywords: kws,
        usageCount: prev.usageCount || 0
      });
      saveLocalCategories(state.categories);
    }
  }

  closeCategoryEditModal();
  renderCategoriesPanel();
  if (state.workflowItems.length) renderWorkflowTable();
  showToast(`Kategori diperbarui menjadi "${cleanName}".`, 'success');
}

async function handleDeleteCategory(catId) {
  const cat = state.categories.find(c => c.id === catId);
  if (!cat) return;
  if (sheetsClient.isLocalPython) {
    try {
      const res = await sheetsClient.deleteCategory(catId);
      if (res?.categories) {
        state.categories = res.categories;
        saveLocalCategories(res.categories);
      }
    } catch (err) {
      showToast(err.message || 'Gagal menghapus kategori.', 'error');
      return;
    }
  } else {
    state.categories = state.categories.filter(c => c.id !== catId);
    saveLocalCategories(state.categories);
  }
  renderCategoriesPanel();
  if (state.workflowItems.length) renderWorkflowTable();
  showToast(`Kategori "${cat.name}" dihapus.`, 'info');
}

async function handleSyncCategoriesFromSheet() {
  const btn = $('btnSyncCategoriesFromSheet');
  const orig = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<span class="inline-block w-3.5 h-3.5 border-2 border-emerald-700 border-t-transparent rounded-full animate-spin"></span> Mempelajari Sheet...';
  try {
    if (sheetsClient.isLocalPython) {
      const res = await sheetsClient.syncCategoriesFromSheet();
      if (res?.categories) {
        state.categories = res.categories;
        saveLocalCategories(res.categories);
      }
      showToast(`Sinkron selesai! +${res.createdCount || 0} kategori baru, ${res.updatedCount || 0} dicocokkan dari Sheet Jovan.`, 'success');
    } else {
      const res = await sheetsClient.getEntries(300, '');
      const entries = res.entries || [];
      const resolved = resolveItemsWithCategories(entries, state.categories, { source: 'sheet', autoCreateNew: true });
      state.categories = resolved.categories;
      showToast(`Sinkron selesai! +${resolved.newlyCreated.length} kategori baru dipelajari dari Sheet Jovan.`, 'success');
    }
    renderCategoriesPanel();
    if (state.workflowItems.length) renderWorkflowTable();
  } catch (err) {
    showToast(err.message || 'Gagal mempelajari kategori dari Sheet Jovan.', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = orig;
    refreshIcons();
  }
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

async function handleSaveSettings(e) {
  if (e && typeof e.preventDefault === 'function') e.preventDefault();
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

  if (sheetsClient.isLocalPython) {
    try {
      await sheetsClient.saveLocalServerSettings({
        gemini_api_key: next.geminiApiKey || null,
        gemini_model: next.geminiModel,
        apps_script_url: next.webAppUrl,
        apps_script_token: next.appToken || null,
        shift2_isoma_start: next.shift2IsomaStart,
        shift2_isoma_end: next.shift2IsomaEnd,
        schedule_days: next.scheduleDays
      });
      await refreshLocalPythonUi();
      showToast('Pengaturan disimpan di server Python lokal (berlaku untuk Laptop & HP).', 'success');
    } catch (err) {
      showToast('Tersimpan di browser, namun gagal simpan ke server Python: ' + (err.message || err), 'warning');
    }
  } else {
    showToast('Pengaturan disimpan di browser ini.', 'success');
  }
  renderShiftBanner();
  await syncCategoriesFromBackend();
}

async function refreshLocalPythonUi() {
  const info = await sheetsClient.detectLocalBackend();
  if (!info) return;

  const isLocalHost = window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';
  const qrBtn = $('btnToggleQrCard');
  const qrCard = $('qrConnectCard');
  const qrHpUrl = $('qrHpUrlLabel');
  const audioBtn = $('btnToggleAudioRec');
  const localCard = $('localGoogleAuthCard');

  if (qrBtn) qrBtn.classList.remove('hidden');
  if (qrHpUrl) qrHpUrl.textContent = info.hpUrl || '';
  if (qrCard && isLocalHost) qrCard.classList.remove('hidden');
  if (audioBtn) audioBtn.classList.remove('hidden');
  if (localCard) localCard.classList.remove('hidden');
  $('appsScriptSettingsBlock')?.classList.add('hidden');
  $('btnCopySetupLink')?.classList.add('hidden');

  const ga = info.googleAuth || {};
  const badge = $('googleOauthBadge');
  const statusText = $('googleOauthStatusText');
  if (badge) {
    if (ga.oauthConnected) {
      badge.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-600 text-white';
      badge.textContent = 'Terhubung (OAuth Langsung)';
    } else if (ga.hasCredentialsFile) {
      badge.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 text-sky-800';
      badge.textContent = 'Siap Login Google';
    } else {
      badge.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800';
      badge.textContent = 'Menunggu credentials.json';
    }
  }
  if (statusText) {
    if (ga.oauthConnected) {
      statusText.innerHTML = 'Akun Google Anda <strong>sudah terhubung langsung</strong> ke sheet <strong>Jovan</strong> (tanpa kode Apps Script di Google Sheet bos).';
    } else if (ga.hasCredentialsFile) {
      statusText.innerHTML = 'File <code>credentials.json</code> sudah terdeteksi! Klik <strong>Login Akun Google (OAuth)</strong> di bawah untuk memberi izin sekali.';
    } else {
      statusText.innerHTML = 'Untuk koneksi <strong>tanpa menaruh kode apa pun di Google Sheet bos</strong>, unduh file OAuth Desktop <code>credentials.json</code> dari Google Cloud Console Anda dan simpan ke folder aplikasi ini, lalu klik Login.';
    }
  }

  try {
    const srvCfg = await sheetsClient.getLocalServerSettings();
    if (srvCfg.geminiModel && !$('setGeminiModel').value) {
      $('setGeminiModel').value = srvCfg.geminiModel;
    }
    if (srvCfg.hasGeminiKey && !$('setGeminiKey').placeholder.includes('Sudah')) {
      $('setGeminiKey').placeholder = `Sudah tersimpan di server (${srvCfg.geminiKeyMasked}) - isi untuk ganti`;
    }
    if (srvCfg.appsScriptUrl && !$('setWebAppUrl').value) {
      $('setWebAppUrl').value = srvCfg.appsScriptUrl;
    }
  } catch {
    // Abaikan
  }

  renderShiftBanner();
  await syncCategoriesFromBackend();
}

async function handleGoogleOauthLogin() {
  const btn = $('btnGoogleOauthLogin');
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Membuka Login Google...';
  try {
    const res = await sheetsClient.triggerLocalGoogleLogin();
    await refreshLocalPythonUi();
    showToast(res.message || 'Login Google berhasil!', 'success');
  } catch (err) {
    showToast(err.message || 'Gagal login Google.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

async function handleTestConnection() {
  await handleSaveSettings(new Event('submit'));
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

async function init() {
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
    if (draft.slotMode) state.slotMode = draft.slotMode;
    if (draft.transcript) state.transcript = draft.transcript;
    if (draft.rawTranscriptBackup) state.rawTranscriptBackup = draft.rawTranscriptBackup;
    if (draft.lastRefinedText) state.lastRefinedText = draft.lastRefinedText;
    if (Array.isArray(draft.workflowItems)) state.workflowItems = draft.workflowItems;
  } else {
    state.selectedDate = todayIso;
    state.overrideShift = 'AUTO';
  }

  // Set UI initial values
  $('inputDate').value = state.selectedDate;
  $('overrideShiftSelect').value = state.overrideShift;
  $('toggleIsoma').checked = state.includeIsoma;
  $('slotModeSelect').value = state.slotMode;
  $('defaultStatusSelect').value = state.defaultStatus;
  $('transcriptInput').value = state.transcript;

  populateSettingsForm();
  renderShiftBanner();
  renderCategoriesPanel();
  renderWorkflowTable();
  updateTranscriptUiState();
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
  $('tabBtn-categories').addEventListener('click', () => switchTab('categories'));
  $('tabBtn-sheet').addEventListener('click', () => switchTab('sheet'));
  $('tabBtn-settings').addEventListener('click', () => switchTab('settings'));
  $('connectionStatusPill').addEventListener('click', () => switchTab('settings'));
  $('btnGoToAiSettings')?.addEventListener('click', () => switchTab('settings'));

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

  $('slotModeSelect').addEventListener('change', (e) => {
    state.slotMode = e.target.value;
    persistDraft();
  });

  $('defaultStatusSelect').addEventListener('change', (e) => {
    state.defaultStatus = e.target.value;
  });

  // Event listeners - Voice & Transcript
  $('btnToggleMic').addEventListener('click', () => voiceEngine.toggle());
  const audioRecBtn = $('btnToggleAudioRec');
  if (audioRecBtn) {
    audioRecBtn.addEventListener('click', () => audioRecorder.toggle());
  }
  const toggleQrBtn = $('btnToggleQrCard');
  if (toggleQrBtn) {
    toggleQrBtn.addEventListener('click', () => $('qrConnectCard')?.classList.toggle('hidden'));
  }
  const closeQrBtn = $('btnCloseQrCard');
  if (closeQrBtn) {
    closeQrBtn.addEventListener('click', () => $('qrConnectCard')?.classList.add('hidden'));
  }
  $('transcriptInput').addEventListener('input', (e) => {
    state.transcript = e.target.value;
    autoResizeEl(e.target, 130);
    updateTranscriptUiState();
    persistDraft();
  });

  $('btnRestoreRawTranscript')?.addEventListener('click', () => {
    if (!state.rawTranscriptBackup) return;
    state.transcript = state.rawTranscriptBackup;
    state.lastRefinedText = '';
    $('transcriptInput').value = state.transcript;
    autoResizeEl($('transcriptInput'), 130);
    updateTranscriptUiState();
    persistDraft();
    showToast('Teks mentah asli dikembalikan ke kotak input.', 'info');
  });

  $('btnClearTranscript').addEventListener('click', () => {
    $('transcriptInput').value = '';
    state.transcript = '';
    state.rawTranscriptBackup = '';
    state.lastRefinedText = '';
    autoResizeEl($('transcriptInput'), 130);
    updateTranscriptUiState();
    persistDraft();
  });

  $('btnSampleVoice').addEventListener('click', () => {
    const sample = 'Jadi saya dari pagi melakukan pengecekan stok simcard dan melakukan top up box untuk dipakai di simbank, lalu saya melakukan pengecekan kuota simbank pada rak 3 agar jika kuotanya di atas 400 GB bisa dipakai lagi di simbank rak 2, selanjutnya saya melakukan pemasangan simcard pada simbank di rak 2, setelah melakukan pemasangan saya mengecek lagi apakah sudah sesuai total di simbank dan di list data sheet, lalu meregistrasinya.';
    $('transcriptInput').value = sample;
    state.transcript = sample;
    state.rawTranscriptBackup = '';
    state.lastRefinedText = '';
    autoResizeEl($('transcriptInput'), 130);
    updateTranscriptUiState();
    persistDraft();
    showToast('Contoh catatan dimasukkan. Klik 1. Generate AI ke Input atau 2. Buat Tabel RKH!', 'info');
  });

  $('btnRefineInputAi')?.addEventListener('click', handleRefineInputOnly);
  $('btnGenerateWorkflow').addEventListener('click', handleGenerateWorkflow);
  $('btnBackToVoiceInput')?.addEventListener('click', () => switchTab('voice'));

  // Event listeners - Workflow Table Delegation
  $('workflowTbody').addEventListener('input', (e) => {
    const target = e.target;
    if (!target.classList.contains('wf-input')) return;
    if (target.classList.contains('wf-autogrow')) {
      autoResizeEl(target, 44);
    }
    const idx = parseInt(target.dataset.idx, 10);
    const field = target.dataset.field;
    if (Number.isNaN(idx) || !state.workflowItems[idx]) return;

    state.workflowItems[idx][field] = target.value;
    if (field === 'aktivitas') {
      const { category } = matchCategoryBySubject(target.value, state.workflowItems[idx].uraian || '', state.categories);
      state.workflowItems[idx].categoryStatus = category && category.name.toLowerCase() === target.value.trim().toLowerCase()
        ? 'existing'
        : 'new';
    }
    if (field === 'status') {
      // Update warna dropdown langsung & realisasi default jika masih default
      if (target.value === 'Done' && (!state.workflowItems[idx].realisasi || state.workflowItems[idx].realisasi === 'Proses' || state.workflowItems[idx].realisasi === 'Belum')) {
        state.workflowItems[idx].realisasi = 'Selesai';
      }
      renderWorkflowTable();
    }
    persistDraft();
  });

  $('workflowTbody').addEventListener('change', (e) => {
    const sel = e.target;
    if (!sel.classList.contains('wf-cat-pick')) return;
    const idx = parseInt(sel.dataset.idx, 10);
    const chosen = sel.value;
    if (Number.isNaN(idx) || !state.workflowItems[idx] || !chosen) return;
    const foundCat = state.categories.find(c => c.name === chosen);
    state.workflowItems[idx].aktivitas = chosen;
    state.workflowItems[idx].categoryId = foundCat?.id || '';
    state.workflowItems[idx].categoryStatus = 'existing';
    persistDraft();
    renderWorkflowTable();
    showToast(`Kategori baris ${idx + 1} diubah ke "${chosen}".`, 'info');
  });

  $('workflowTbody').addEventListener('click', (e) => {
    const timeBtn = e.target.closest('.wf-time-btn');
    if (timeBtn) {
      const idx = parseInt(timeBtn.dataset.idx, 10);
      if (!Number.isNaN(idx)) openTimeEditModal(idx);
      return;
    }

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

  // Event listeners - Modal Edit Jam
  $('btnCloseTimeModal').addEventListener('click', closeTimeEditModal);
  $('btnCancelTimeModal').addEventListener('click', closeTimeEditModal);
  $('btnApplyTimeModal').addEventListener('click', applyTimeModal);
  $('btnSplitRowTime').addEventListener('click', splitRowFromTimeModal);
  $('modalStartTime').addEventListener('input', updateTimeModalDuration);
  $('modalEndTime').addEventListener('input', updateTimeModalDuration);
  $('timeEditModal').addEventListener('click', (e) => {
    if (e.target === $('timeEditModal')) closeTimeEditModal();
  });
  document.querySelectorAll('.time-nudge-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [field, delta] = String(btn.dataset.nudge || '').split(':');
      nudgeModalTime(field, parseInt(delta, 10) || 0);
    });
  });

  $('btnAddRow').addEventListener('click', () => addManualWorkflowRow(false));
  $('btnAddIsoma').addEventListener('click', () => addManualWorkflowRow(true));
  $('btnRecalcTimes').addEventListener('click', handleRecalculateTimes);
  $('btnCopyWa').addEventListener('click', handleCopyWhatsAppSummary);
  $('btnPushToSheet').addEventListener('click', handleSaveToGoogleSheet);

  // Event listeners - Categories Management
  $('addCategoryForm')?.addEventListener('submit', handleAddCategory);
  $('btnSyncCategoriesFromSheet')?.addEventListener('click', handleSyncCategoriesFromSheet);
  $('categorySearchInput')?.addEventListener('input', (e) => {
    state.categorySearch = e.target.value;
    renderCategoriesPanel();
  });
  $('categoriesListContainer')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.cat-action-btn');
    if (!btn) return;
    const catId = btn.dataset.id;
    const action = btn.dataset.action;
    if (action === 'edit') openCategoryEditModal(catId);
    if (action === 'delete') handleDeleteCategory(catId);
  });
  $('btnCloseCategoryModal')?.addEventListener('click', closeCategoryEditModal);
  $('btnCancelCategoryModal')?.addEventListener('click', closeCategoryEditModal);
  $('btnSaveCategoryModal')?.addEventListener('click', saveCategoryEditModal);
  $('categoryEditModal')?.addEventListener('click', (e) => {
    if (e.target === $('categoryEditModal')) closeCategoryEditModal();
  });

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
  const oauthBtn = $('btnGoogleOauthLogin');
  if (oauthBtn) oauthBtn.addEventListener('click', handleGoogleOauthLogin);
  const localPingBtn = $('btnLocalPingTest');
  if (localPingBtn) localPingBtn.addEventListener('click', handleTestConnection);

  await refreshLocalPythonUi();
  refreshIcons();
}

document.addEventListener('DOMContentLoaded', init);
