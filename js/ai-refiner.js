/**
 * AI Refiner & Natural Indonesian Workflow Generator
 * Mengubah catatan suara mentah menjadi alur kerja RKH harian yang singkat, rapi,
 * dan alami seperti tulisan manual Jovan (bukan bahasa kaku ala AI).
 */

import { distributeWorkflowTimes, formatDotRange, minutesToDotTime, timeToMinutes } from './shift-engine.js';

const TYPO_MAP = [
  [/\bril+od\b|\brelod\b|\brilot\b/gi, 'reload'],
  [/\bkouta\b|\bkuwota\b/gi, 'kuota'],
  [/\bpencambutan\b/gi, 'pencabutan'],
  [/\bsim\s*card\b|\bsimkat\b/gi, 'simcard'],
  [/\bsim\s*bank\b|\bsimben\b/gi, 'simbank'],
  [/\btop\s*ap\b|\btopup\b/gi, 'top up'],
  [/\bngopek\b|\bmengopek\b/gi, 'mengopek'],
  [/\bcek\s*list\b/gi, 'cek list'],
  [/\bisomah\b|\bi\s*soma\b/gi, 'ISOMA']
];

function fixCommonSpeechTypos(text) {
  let out = String(text || '').trim();
  for (const [pattern, replacement] of TYPO_MAP) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s+/g, ' ').trim();
}

function capitalizeFirst(str) {
  const s = String(str || '').trim();
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Menyusun prompt Gemini yang menghasilkan bahasa operasional ringkas & natural.
 */
export function buildRefinementPrompt({ transcript, shiftInfo, includeIsoma, defaultStatus }) {
  const isomaRule = includeIsoma
    ? `Sisipkan tepat 1 baris ISOMA (isIsoma: true, jam: "${shiftInfo.isomaStart.replace(':', '.')}-${shiftInfo.isomaEnd.replace(':', '.')}", aktivitas: "ISOMA", uraian: "", target: "ISOMA", realisasi: "", status: "", catatan: "") pada posisi waktu yang sesuai.`
    : 'Jangan sisipkan baris ISOMA.';

  return `Kamu adalah asisten pribadi Jovan (PIC: Jovan, tim GST Denpasar) untuk merapikan catatan suara pekerjaan harian menjadi baris tabel RKH.

DATA SHIFT HARI INI:
- Hari & Tanggal: ${shiftInfo.dayName}, ${shiftInfo.sheetDate}
- Jenis Shift: ${shiftInfo.activeType} (${shiftInfo.start.replace(':', '.')} - ${shiftInfo.end.replace(':', '.')})
- Jam ISOMA: ${shiftInfo.isomaStart.replace(':', '.')} - ${shiftInfo.isomaEnd.replace(':', '.')}
- Status Default: ${defaultStatus || 'Done'}

ATURAN GAYA BAHASA (WAJIB DIPATUHI):
1. Buat kalimat SINGKAT, PADAT, dan NATURAL seperti ketikan manusia di lapangan (bukan gaya AI).
2. DILARANG KERAS memakai kata klise AI seperti: "melakukan optimalisasi", "secara komprehensif", "memastikan kelancaran operasional", "koordinasi sinergis", "efisiensi", "mengimplementasikan", "secara terstruktur".
3. Perbaiki typo ejaan suara (contoh: rillod -> reload, kouta -> kuota, pencambutan -> pencabutan, simben -> simbank).
4. Contoh gaya penulisan asli Jovan:
   - Aktivitas: "Kopekin box simcard" | Uraian: "Membantu mengopek box simcard sembari menunggu reload"
   - Aktivitas: "Menyiapkan list top up" | Uraian: "Membuat list top up harian untuk digunakan pada simbank"
   - Aktivitas: "Membuat list dan pengecekan simbank" | Uraian: "Membuat list dan pengecekan kuota burn Bali November"
   - Aktivitas: "Pencabutan simcard" | Uraian: "Mencabut simcard pada simbank B3IDDCM007 rak 2 Bali (0-299)"
   - Aktivitas: "Pemasangan simcard" | Uraian: "Memasang simcard pada simbank B3IDDCM007 rak 2 Bali (299-700)"
5. "aktivitas" cukup 2 sampai 6 kata inti. "uraian" cukup 1 kalimat pendek yang jelas dan spesifik (pertahankan kode rak/simbank/angka jika disebut).
6. Format jam wajib memakai tanda titik dan tanda hubung tanpa spasi, contoh: "08.00-10.30".
7. Susun alur kerja berurutan dari awal shift (${shiftInfo.start.replace(':', '.')}) sampai akhir shift (${shiftInfo.end.replace(':', '.')}) secara masuk akal. Jika pembicara menyebut jam tertentu, patuhi jam tersebut.
8. ${isomaRule}

CATATAN SUARA JOVAN:
"""
${transcript}
"""

Keluarkan JSON valid berupa object {"items": [...]} dengan setiap item memiliki properti persis:
{
  "jam": "08.00-10.30",
  "aktivitas": "string singkat",
  "uraian": "string 1 kalimat natural",
  "target": "100%",
  "realisasi": "Selesai",
  "status": "${defaultStatus || 'Done'}",
  "catatan": "",
  "isIsoma": false
}`;
}

/**
 * Normalisasi hasil array item dari AI maupun parser lokal.
 */
export function normalizeWorkflowItems(rawItems, defaultStatus = 'Done') {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .filter(Boolean)
    .map((item) => {
      const isIsoma = Boolean(
        item.isIsoma ||
        String(item.target || '').toUpperCase() === 'ISOMA' ||
        String(item.aktivitas || '').toUpperCase() === 'ISOMA'
      );

      if (isIsoma) {
        return {
          jam: String(item.jam || '12.00-13.00').replace(/:/g, '.').trim(),
          aktivitas: 'ISOMA',
          uraian: '',
          target: 'ISOMA',
          realisasi: '',
          status: '',
          catatan: '',
          isIsoma: true
        };
      }

      const status = ['Done', 'In Progress', 'Pending'].includes(item.status)
        ? item.status
        : defaultStatus;

      const defaultReal = status === 'Done' ? 'Selesai' : (status === 'In Progress' ? 'Proses' : 'Belum');

      return {
        jam: String(item.jam || '').replace(/:/g, '.').replace(/\s*-\s*/g, '-').trim(),
        aktivitas: capitalizeFirst(fixCommonSpeechTypos(item.aktivitas || 'Aktivitas harian')),
        uraian: capitalizeFirst(fixCommonSpeechTypos(item.uraian || item.aktivitas || '')),
        target: String(item.target || '100%').trim(),
        realisasi: String(item.realisasi || defaultReal).trim(),
        status,
        catatan: String(item.catatan || '').trim(),
        isIsoma: false
      };
    })
    .filter(item => item.isIsoma || item.aktivitas || item.uraian);
}

/**
 * Ekstraksi jam dari teks Indonesia sederhana (misal: "jam 8 sampai setengah 11", "08.00-10.30").
 */
function parseIndonesianTimeHint(clause, shiftStartMin) {
  // Pola eksplisit 08.00-10.30 atau 08:00 - 10:30
  const explicitRange = clause.match(/(\d{1,2})[:.](\d{2})\s*(?:-|sampai|s\/d|sd|hingga)\s*(\d{1,2})[:.](\d{2})/i);
  if (explicitRange) {
    const s = parseInt(explicitRange[1], 10) * 60 + parseInt(explicitRange[2], 10);
    const e = parseInt(explicitRange[3], 10) * 60 + parseInt(explicitRange[4], 10);
    const cleaned = clause.replace(explicitRange[0], '').replace(/\b(dari|jam|pukul)\b/gi, '').trim();
    return { startMin: s, endMin: e, cleaned };
  }

  // Pola lisan: "jam 8 sampai jam 10" / "jam setengah 11 sampai setengah 12"
  const spokenRange = clause.match(/(?:jam|pukul)\s*(setengah\s*)?(\d{1,2})(?:[:.](\d{2}))?\s*(?:sampai|sampe|hingga|-)\s*(?:jam|pukul)?\s*(setengah\s*)?(\d{1,2})(?:[:.](\d{2}))?/i);
  if (spokenRange) {
    const startHalf = Boolean(spokenRange[1]);
    let sh = parseInt(spokenRange[2], 10);
    const sm = startHalf ? 30 : (spokenRange[3] ? parseInt(spokenRange[3], 10) : 0);
    if (startHalf) sh = sh - 1;

    const endHalf = Boolean(spokenRange[4]);
    let eh = parseInt(spokenRange[5], 10);
    const em = endHalf ? 30 : (spokenRange[6] ? parseInt(spokenRange[6], 10) : 0);
    if (endHalf) eh = eh - 1;

    // Penyesuaian 12-jam berdasarkan jam shift (misal jam 1 pada shift 1 = 13:00, jam 8 pada shift 2 = 20:00)
    const shiftStartHour = Math.floor(shiftStartMin / 60);
    if (sh < shiftStartHour && sh <= 11) sh += 12;
    if (eh < sh && eh <= 11) eh += 12;

    const cleaned = clause.replace(spokenRange[0], '').trim();
    return { startMin: sh * 60 + sm, endMin: eh * 60 + em, cleaned };
  }

  return { startMin: null, endMin: null, cleaned: clause };
}

/**
 * Membuat judul singkat "Aktivitas" (2-5 kata) dari sebuah kalimat uraian.
 */
function deriveShortActivityTitle(sentence) {
  const s = fixCommonSpeechTypos(sentence)
    .replace(/^(?:(?:tadi|pagi|siang|sore|malam|terus|lalu|kemudian|habis itu|setelah itu|awalnya|pertama|terakhir|saya|aku)\b[\s,]*)*/gi, '')
    .trim();

  const lower = s.toLowerCase();
  if (lower.includes('cabut') && lower.includes('simcard')) return 'Pencabutan simcard';
  if (lower.includes('pasang') && lower.includes('simcard')) return 'Pemasangan simcard';
  if ((lower.includes('opek') || lower.includes('buka')) && lower.includes('box')) return 'Kopekin box simcard';
  if (lower.includes('list') && lower.includes('top up')) return 'Menyiapkan list top up';
  if (lower.includes('list') && lower.includes('simbank')) return 'Membuat list dan pengecekan simbank';
  if (lower.includes('cek') && lower.includes('simbank')) return 'Pengecekan simbank';
  if (lower.includes('burn') && lower.includes('kuota')) return 'Pengecekan kuota burn';
  if (lower.includes('reload')) return 'Proses reload kartu';
  if (lower.includes('laporan') || lower.includes('rekap')) return 'Rekap laporan harian';
  if (lower.includes('serah terima') || lower.includes('handover')) return 'Handover shift';

  // Ambil 4-5 kata pertama tanpa tanda baca
  const words = s.replace(/[.,;!?]+$/g, '').split(/\s+/).filter(Boolean);
  return capitalizeFirst(words.slice(0, Math.min(5, words.length)).join(' ')) || 'Aktivitas harian';
}

/**
 * Parser Lokal Pintar (bekerja 100% offline / tanpa Gemini API Key).
 */
export function localFallbackRefine({ transcript, shiftInfo, includeIsoma, defaultStatus = 'Done' }) {
  const cleanedTranscript = fixCommonSpeechTypos(transcript);
  if (!cleanedTranscript) return [];

  // Pecah berdasarkan pemisah alami kalimat lisan Indonesia
  const rawClauses = cleanedTranscript
    .split(/(?:\n+|(?<=[.!?])\s+|\s*;\s*|\b(?:lalu|terus|kemudian|habis itu|setelah itu|selanjutnya|dan terakhir)\b)/i)
    .map(c => c.replace(/^[,.\s-]+|[,.\s-]+$/g, '').trim())
    .filter(c => c.length >= 3);

  const shiftStartMin = timeToMinutes(shiftInfo.start) ?? 480;

  const parsedItems = [];
  let hasAnyExplicitRange = false;

  for (const clause of rawClauses) {
    // Abaikan kalau user cuma bilang isoma/istirahat
    if (/^(isoma|istirahat|makan siang|makan malam)$/i.test(clause)) {
      continue;
    }

    const { startMin, endMin, cleaned } = parseIndonesianTimeHint(clause, shiftStartMin);
    const uraianClean = capitalizeFirst(
      cleaned.replace(/^(?:(?:tadi|pagi|siang|sore|malam|saya|aku)\b[\s,]*)*/gi, '').trim() || clause
    );

    let jamStr = '';
    if (startMin !== null && endMin !== null && endMin > startMin) {
      jamStr = formatDotRange(startMin, endMin);
      hasAnyExplicitRange = true;
    }

    parsedItems.push({
      jam: jamStr,
      aktivitas: deriveShortActivityTitle(uraianClean),
      uraian: uraianClean,
      target: '100%',
      realisasi: defaultStatus === 'Done' ? 'Selesai' : (defaultStatus === 'In Progress' ? 'Proses' : 'Belum'),
      status: defaultStatus,
      catatan: '',
      isIsoma: false
    });
  }

  if (parsedItems.length === 0) {
    parsedItems.push({
      jam: '',
      aktivitas: deriveShortActivityTitle(cleanedTranscript),
      uraian: capitalizeFirst(cleanedTranscript),
      target: '100%',
      realisasi: defaultStatus === 'Done' ? 'Selesai' : 'Proses',
      status: defaultStatus,
      catatan: '',
      isIsoma: false
    });
  }

  // Jika ada sebagian item yang punya jam eksplisit dan sebagian belum, pertahankan jam eksplisit
  if (hasAnyExplicitRange) {
    const shiftStart = timeToMinutes(shiftInfo.start) ?? 480;
    const shiftEnd = timeToMinutes(shiftInfo.end) ?? 960;
    const isomaS = timeToMinutes(shiftInfo.isomaStart) ?? 720;
    const isomaE = timeToMinutes(shiftInfo.isomaEnd) ?? 780;
    const hasIsomaInShift = includeIsoma && isomaS > shiftStart && isomaE < shiftEnd;

    let cursor = shiftStart;
    const result = [];
    let isomaInserted = false;

    for (let i = 0; i < parsedItems.length; i++) {
      const it = parsedItems[i];
      if (it.jam) {
        const [sStr, eStr] = it.jam.split('-');
        const sMin = timeToMinutes(sStr) ?? cursor;
        const eMin = timeToMinutes(eStr) ?? Math.min(shiftEnd, sMin + 60);
        if (hasIsomaInShift && !isomaInserted && sMin >= isomaS) {
          result.push({
            jam: `${minutesToDotTime(isomaS)}-${minutesToDotTime(isomaE)}`,
            aktivitas: 'ISOMA', uraian: '', target: 'ISOMA', realisasi: '', status: '', catatan: '', isIsoma: true
          });
          isomaInserted = true;
        }
        result.push(it);
        cursor = Math.max(cursor, eMin);
      } else {
        // Hitung berapa item berturut-turut yang belum punya jam sampai item ber-jam berikutnya atau akhir shift
        let nextAnchoredIdx = parsedItems.findIndex((x, idx) => idx > i && Boolean(x.jam));
        let gapEnd = shiftEnd;
        if (nextAnchoredIdx !== -1) {
          gapEnd = timeToMinutes(parsedItems[nextAnchoredIdx].jam.split('-')[0]) ?? shiftEnd;
        } else {
          nextAnchoredIdx = parsedItems.length;
        }

        const gapCount = nextAnchoredIdx - i;
        const gapSubItems = parsedItems.slice(i, nextAnchoredIdx);
        const virtualShift = {
          ...shiftInfo,
          start: `${String(Math.floor(cursor / 60)).padStart(2, '0')}:${String(cursor % 60).padStart(2, '0')}`,
          end: `${String(Math.floor(gapEnd / 60)).padStart(2, '0')}:${String(gapEnd % 60).padStart(2, '0')}`
        };

        const filledGap = distributeWorkflowTimes(gapSubItems, virtualShift, hasIsomaInShift && !isomaInserted);
        for (const g of filledGap) {
          if (g.isIsoma) isomaInserted = true;
          result.push(g);
        }
        cursor = Math.max(cursor, gapEnd);
        i += gapCount - 1;
      }
    }

    if (hasIsomaInShift && !isomaInserted && cursor <= isomaS) {
      result.push({
        jam: `${minutesToDotTime(isomaS)}-${minutesToDotTime(isomaE)}`,
        aktivitas: 'ISOMA', uraian: '', target: 'ISOMA', realisasi: '', status: '', catatan: '', isIsoma: true
      });
    }

    return normalizeWorkflowItems(result, defaultStatus);
  }

  const distributed = distributeWorkflowTimes(parsedItems, shiftInfo, includeIsoma);
  return normalizeWorkflowItems(distributed, defaultStatus);
}

/**
 * Memanggil Gemini API langsung dari browser menggunakan API key milik user.
 */
async function callGeminiDirect({ apiKey, model, prompt }) {
  const safeModel = model || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(safeModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.35,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!rawText) {
    throw new Error('Gemini tidak mengembalikan output.');
  }

  const cleanJson = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleanJson);
  return Array.isArray(parsed) ? parsed : (parsed.items || []);
}

/**
 * Entry point utama untuk generate alur kerja dari teks/suara.
 */
export async function generateWorkflow({
  transcript,
  shiftInfo,
  includeIsoma,
  defaultStatus,
  settings,
  sheetsClient
}) {
  const cleanText = String(transcript || '').trim();
  if (!cleanText) {
    throw new Error('Catatan suara/teks masih kosong. Silakan rekam atau ketik pekerjaan dulu.');
  }

  const mode = settings.aiMode || 'auto';
  const prompt = buildRefinementPrompt({
    transcript: cleanText,
    shiftInfo,
    includeIsoma,
    defaultStatus
  });

  // 1. Paksa mode lokal jika dipilih
  if (mode === 'local') {
    return {
      items: localFallbackRefine({ transcript: cleanText, shiftInfo, includeIsoma, defaultStatus }),
      engineLabel: 'Parser Lokal Cepat (Tanpa AI)'
    };
  }

  // 2. Coba Gemini Direct jika key ada di browser & mode direct/auto
  const hasDirectKey = Boolean((settings.geminiApiKey || '').trim());
  const hasWebApp = Boolean((settings.webAppUrl || '').trim() && (settings.appToken || '').trim());

  if (mode === 'direct' || (mode === 'auto' && hasDirectKey)) {
    if (!hasDirectKey) {
      throw new Error('Gemini API Key belum diisi di Pengaturan.');
    }
    try {
      const rawItems = await callGeminiDirect({
        apiKey: settings.geminiApiKey.trim(),
        model: settings.geminiModel || 'gemini-2.5-flash',
        prompt
      });
      return {
        items: normalizeWorkflowItems(rawItems, defaultStatus),
        engineLabel: `Gemini AI (${settings.geminiModel || 'gemini-2.5-flash'})`
      };
    } catch (err) {
      if (mode === 'direct') throw err;
      // Di mode auto, fallback ke proxy atau lokal
    }
  }

  // 3. Coba Proxy Apps Script jika mode proxy/auto
  if ((mode === 'proxy' || mode === 'auto') && hasWebApp && sheetsClient) {
    try {
      const res = await sheetsClient.refineWithAiProxy({
        prompt,
        model: settings.geminiModel || 'gemini-2.5-flash'
      });
      if (Array.isArray(res.items) && res.items.length > 0) {
        return {
          items: normalizeWorkflowItems(res.items, defaultStatus),
          engineLabel: 'Gemini AI (via Apps Script Proxy)'
        };
      }
    } catch (err) {
      if (mode === 'proxy') throw err;
      // Di mode auto, lanjut ke parser lokal
    }
  }

  // 4. Fallback cerdas lokal
  return {
    items: localFallbackRefine({ transcript: cleanText, shiftInfo, includeIsoma, defaultStatus }),
    engineLabel: 'Parser Lokal Cerdas (Siap Pakai)'
  };
}
