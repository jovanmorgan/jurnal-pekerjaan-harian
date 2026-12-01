/**
 * AI Refiner & Faithful Indonesian Workflow Generator
 * Mengubah catatan suara/teks mentah menjadi poin pekerjaan penting yang akurat,
 * natural, bebas typo, dan 100% SETIA pada isi tulisan user (anti-halusinasi).
 */

import {
  distributeWorkflowTimes,
  formatDotRange,
  getSevenSlotTemplate,
  minutesToDotTime,
  timeToMinutes
} from './shift-engine.js?v=20261127d';
import {
  loadLocalCategories,
  resolveItemsWithCategories
} from './category-engine.js?v=20261127d';

const TYPO_MAP = [
  [/\bril+od\b|\brelod\b|\brilot\b/gi, 'reload'],
  [/\bkouta\b|\bkuwota\b/gi, 'kuota'],
  [/\bpencambutan\b/gi, 'pencabutan'],
  [/\bmemlakukan\b|\bmelakukann\b|\bmelakukn\b/gi, 'melakukan'],
  [/\bmengcek\b|\bmengecekk\b/gi, 'mengecek'],
  [/\bdisimbank\b/gi, 'di simbank'],
  [/\bdisheet\b/gi, 'di sheet'],
  [/\bdi\s+pakai\b/gi, 'dipakai'],
  [/\bdi\s+pasang\b/gi, 'dipasang'],
  [/\bdi\s+cabut\b/gi, 'dicabut'],
  [/\bdi\s+cek\b/gi, 'dicek'],
  [/\bkuota\s+nya\b/gi, 'kuotanya'],
  [/\bsimcard\s+nya\b/gi, 'simcard'],
  [/\bdata\s+sheet\s+nya\b/gi, 'data sheet'],
  [/(\d+)\s*gb\b/gi, '$1 GB'],
  [/(\d+)\s*mb\b/gi, '$1 MB'],
  [/\bsim\s*card\b|\bsimkat\b/gi, 'simcard'],
  [/\bsim\s*bank\b|\bsimben\b/gi, 'simbank'],
  [/\btop\s*ap\b|\btopup\b/gi, 'top up'],
  [/\bngopek\b|\bmengopek\b/gi, 'mengopek'],
  [/\bcek\s*list\b/gi, 'cek list'],
  [/\b(?<!bms\.)u\s*cloud\s*link\b|\byuklodlink\b/gi, 'uCloudlink'],
  [/\bicc\s*id\b/gi, 'ICCID'],
  [/\bmsis\s*dn\b/gi, 'MSISDN'],
  [/\bandetected\b|\bantidetected\b/gi, 'undetected'],
  [/\bisomah\b|\bi\s*soma\b/gi, 'ISOMA']
];

const BALI_SIMBANK_MAP = {
  1: { code: 'B3IDDCM006', dest: 'Sukabumi' },
  2: { code: 'B3IDDCM007', dest: 'Sukabumi' },
  3: { code: 'B3IDDCM008', dest: 'Sukabumi' },
  4: { code: 'B3IDDCM010', dest: 'Boyolali' }
};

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
 * Menambahkan kode unit SIM Bank Bali secara akurat HANYA pada nomor rak yang disebut
 * di kalimat itu sendiri (tidak pernah mencampur atau menukar Rak 2 vs Rak 3).
 */
function annotateBaliRacksInText(text) {
  return String(text || '').replace(
    /\brak\s*([1-4])(?:\s*bali)?(?:\s*\(?(B\d[A-Z0-9]{4,})\)?)?/gi,
    (full, numStr, existingCode) => {
      const rakNum = parseInt(numStr, 10);
      const mapped = BALI_SIMBANK_MAP[rakNum];
      if (!mapped) return full;
      const code = existingCode ? existingCode.toUpperCase() : mapped.code;
      return `rak ${rakNum} (${code})`;
    }
  );
}

/**
 * Membuang kata pembuka/pengisi obrolan tanpa menghapus isi pekerjaan nyata.
 */
function stripConversationalIntro(text) {
  return String(text || '')
    .replace(/\b(?:sehari-hari|biasanya|pekerjaan saya|tugas harian saya|kegiatan saya)\s+(?:saya\s+)?(?:adalah\s+)?(?:menangani|mengerjakan|mengurus|melakukan|berkaitan dengan)\s+(?:operasional\s+)?(?:simbank\s*)?(?:seperti\s+ini)?[,:\s-]*/gi, '')
    .replace(/^(?:(?:jadi|nah|oke|baik)\b[\s,]*)+/gi, '')
    .replace(/^(?:(?:saya|aku)\s+)?(?:(?:dari|tadi)\s+(?:pagi|siang|sore|malam)|pagi\s+ini|siang\s+ini|sore\s+ini|hari\s+ini|awalnya|pertama-tama|pertama)\b[\s,]*/gi, '')
    .trim();
}

/**
 * Memecah transkrip mentah maupun daftar bernomor menjadi klausa pekerjaan kronologis.
 */
function splitTranscriptIntoClauses(rawText) {
  const normalizedLines = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);

  // Jika input sudah berupa daftar poin bernomor/bullet hasil AI, pecah langsung per baris
  const looksLikeList = normalizedLines.length > 1 && normalizedLines.every(l => /^(?:\d+[.)]\s*|[-•*]\s*)/.test(l));
  if (looksLikeList) {
    return normalizedLines
      .map(l => fixCommonSpeechTypos(l.replace(/^(?:\d+[.)]\s*|[-•*]\s*)/, '').trim()))
      .filter(c => c.length >= 3);
  }

  const cleaned = fixCommonSpeechTypos(stripConversationalIntro(rawText));
  if (!cleaned) return [];

  return cleaned
    .split(/(?:\n+|(?<=[.!?])\s+|\s*;\s*|,\s*\b(?:lalu|terus|kemudian|habis itu|setelah itu|sesudah itu|selanjutnya|berikutnya|dan terakhir)\b\s*|\b(?:lalu|terus|kemudian|habis itu|setelah itu|sesudah itu|selanjutnya|berikutnya|dan terakhir)\b\s*|,\s*dan\s+(?=(?:(?:pagi|siang|sore|malam)(?:nya)?\s+)?(?:(?:saya|aku)\s+)?(?:melakukan|mengecek|memasang|mencabut|meregistrasi|membuat|menyiapkan|mengopek|memantau|mencocokkan|handover|serah\s+terima|rekap|monitoring|sortir|instalasi|menginstal|merapikan|membersihkan)\b)|,\s*(?=(?:setelah|sesudah|habis)\s+[a-z])|,\s*(?=(?:jam|pukul|bantu|membantu|mengopek|kopek|siapin|menyiapkan|penyiapan|membuat|buat|bikin|cek|mengecek|pengecekan|cabut|mencabut|pencabutan|pasang|memasang|pemasangan|sortir|menyortir|penyortiran|pendataan|memantau|mencocokkan|rekonsiliasi|reload|rekap|kirim|monitoring|list|update|rapikan|bersihkan|handover|registrasi|meregistrasi)\b))/i)
    .map(c => c.replace(/^[,.\s-]+|[,.\s-]+$/g, '').trim())
    .filter(c => c.length >= 3);
}

/**
 * Ekstraksi jam dari teks Indonesia sederhana (misal: "jam 8 sampai setengah 11", "08.00-10.30").
 */
function parseIndonesianTimeHint(clause, shiftStartMin) {
  const explicitRange = clause.match(/(\d{1,2})[:.](\d{2})\s*(?:-|sampai|s\/d|sd|hingga)\s*(\d{1,2})[:.](\d{2})/i);
  if (explicitRange) {
    const s = parseInt(explicitRange[1], 10) * 60 + parseInt(explicitRange[2], 10);
    const e = parseInt(explicitRange[3], 10) * 60 + parseInt(explicitRange[4], 10);
    const cleaned = clause.replace(explicitRange[0], '').replace(/\b(dari|jam|pukul)\b/gi, '').trim();
    return { startMin: s, endMin: e, cleaned };
  }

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

    const shiftStartHour = Math.floor(shiftStartMin / 60);
    if (sh < shiftStartHour && sh <= 11) sh += 12;
    if (eh < sh && eh <= 11) eh += 12;

    const cleaned = clause.replace(spokenRange[0], '').trim();
    return { startMin: sh * 60 + sm, endMin: eh * 60 + em, cleaned };
  }

  return { startMin: null, endMin: null, cleaned: clause };
}

const TRAILING_STOPWORDS = new Set([
  'di', 'ke', 'dari', 'pada', 'untuk', 'buat', 'agar', 'supaya', 'karena',
  'sehingga', 'biar', 'yang', 'dan', 'atau', 'serta', 'dengan', 'oleh',
  'sebagai', 'dalam', 'tentang', 'apakah', 'sudah', 'telah', 'sedang',
  'akan', 'bisa', 'dapat', 'masih', 'lagi', 'juga', 'pun', 'nya', 'rak'
]);

const VERB_NOMINALIZATION_MAP = [
  [/^melakukan\s+([a-z]+)\b/i, '$1'],
  [/^mengecek\b/i, 'Pengecekan'],
  [/^memeriksa\b/i, 'Pemeriksaan'],
  [/^memasang\b/i, 'Pemasangan'],
  [/^mencabut\b/i, 'Pencabutan'],
  [/^menyortir\b/i, 'Penyortiran'],
  [/^mendata\b/i, 'Pendataan'],
  [/^menginput\b/i, 'Input'],
  [/^membersihkan\b/i, 'Pembersihan'],
  [/^memindahkan\b/i, 'Pemindahan'],
  [/^memperbaiki\b/i, 'Perbaikan'],
  [/^meregistrasi\b/i, 'Registrasi'],
  [/^memantau\b/i, 'Monitoring'],
  [/^mencocokkan\b/i, 'Cross-check'],
  [/^membuat\b/i, 'Pembuatan'],
  [/^menyiapkan\b/i, 'Penyiapan'],
  [/^merapikan\b/i, 'Penataan'],
  [/^mengopek\b/i, 'Kopekin'],
  [/^merekap\b/i, 'Rekap'],
  [/^mengirim\b/i, 'Pengiriman'],
  [/^mengganti\b/i, 'Penggantian'],
  [/^menguji\b/i, 'Pengujian'],
  [/^mengetes\b/i, 'Pengujian'],
  [/^membantu\s+/i, '']
];

function trimTrailingStopwords(words) {
  const out = [...words];
  while (out.length > 2 && TRAILING_STOPWORDS.has(out[out.length - 1].toLowerCase().replace(/[.,;!?]+$/g, ''))) {
    out.pop();
  }
  return out;
}

/**
 * Mengambil frasa judul singkat (2-6 kata) yang JELAS, UTUH, dan SETIA pada isi klausa user.
 */
function deriveFaithfulTitle(cleanedClause, contextObj = 'simcard') {
  const lower = cleanedClause.toLowerCase();
  const rackMatches = [...cleanedClause.matchAll(/\brak\s*(\d+)/gi)].map(m => m[1]);
  const lastRack = rackMatches.length ? `rak ${rackMatches[rackMatches.length - 1]}` : '';
  const firstRack = rackMatches.length ? `rak ${rackMatches[0]}` : '';
  const objName = /\bsimcard\b/i.test(lower)
    ? 'simcard'
    : (/\bkartu\b/i.test(lower) ? 'kartu' : (/\bchip\b/i.test(lower) ? 'chip' : contextObj));

  // 1. Pola operasional spesifik yang fokus pada SUBJEK AKTIVITAS (detail rak/slot masuk ke uraian)
  if (/\b(?:cabut|mencabut|pencabutan)\b/i.test(lower) && /\b(?:pasang|memasang|pemasangan)\b/i.test(lower)) {
    return `Cabut & pasang ${objName}`;
  }
  if (/\b(?:registrasi|meregistrasi)\b/i.test(lower)) {
    return capitalizeFirst(`Registrasi ${objName}`);
  }
  if (/\b(?:sesuai|kesesuaian|cocok|mencocokkan|cross[\s-]*check)\b/i.test(lower) && (/\bsheet\b/i.test(lower) || /\bsimbank\b/i.test(lower))) {
    return /\bsimbank\b/i.test(lower) ? 'Cek kesesuaian simbank & sheet' : 'Cross-check fisik & sheet';
  }
  if (/\b(?:stok)\b/i.test(lower) && /\btop\s*up\b/i.test(lower)) {
    return /\bbox\b/i.test(lower) ? 'Cek stok & top up box' : `Cek stok & top up ${objName}`;
  }
  if (/\b(?:list|daftar)\b/i.test(lower) && /\btop\s*up\b/i.test(lower)) {
    return 'Menyiapkan list top up';
  }
  if (/\btop\s*up\b/i.test(lower)) {
    return /\bbox\b/i.test(lower) ? 'Top up box simcard' : `Top up ${objName}`;
  }
  if (/\b(?:kuota)\b/i.test(lower) && /\b(?:cek|mengecek|pengecekan|validasi|periksa|memeriksa)\b/i.test(lower)) {
    return /\bbms\b|\bucloudlink\b/i.test(lower) ? 'Cek kuota di uCloudlink BMS' : 'Pengecekan kuota simbank';
  }
  if (/\b(?:pasang|memasang|pemasangan|mounting)\b/i.test(lower) && /\b(?:simcard|kartu|chip)\b/i.test(lower)) {
    return `Pemasangan ${objName}`;
  }
  if (/\b(?:cabut|mencabut|pencabutan|unmounting)\b/i.test(lower) && /\b(?:simcard|kartu|chip)\b/i.test(lower)) {
    return `Pencabutan ${objName}`;
  }
  if (/\b(?:sortir|menyortir|penyortiran)\b/i.test(lower) && /\b(?:cangkang|iccid|msisdn)\b/i.test(lower)) {
    return `Sortir ${objName} ke cangkang`;
  }
  if (/\b(?:kopek|mengopek)\b/i.test(lower) && /\b(?:box|cangkang|kartu|simcard)\b/i.test(lower)) {
    return /\bbox\b/i.test(lower) ? 'Kopekin box simcard' : 'Kopekin cangkang kartu';
  }
  if (/\b(?:pendataan|mendata|input|menginput)\b/i.test(lower) && /\b(?:msisdn|iccid|sheet)\b/i.test(lower)) {
    return 'Pendataan MSISDN/ICCID sheet';
  }
  if (/\b(?:undetected|error|troubleshoot|contact cleaner|kuningan)\b/i.test(lower)) {
    return 'Troubleshooting chip undetected';
  }
  if (/\b(?:ucloudlink|bms)\b/i.test(lower)) {
    return 'Monitoring uCloudlink BMS';
  }
  if (/\b(?:5r|kebersihan|bersihkan|membersihkan)\b/i.test(lower) && /\b(?:ruang|area|simbank|rak)\b/i.test(lower)) {
    return 'Perawatan & 5R ruang simbank';
  }
  if (/\b(?:serah terima|handover)\b/i.test(lower)) {
    return 'Handover shift';
  }
  if (/\b(?:rekap|laporan)\b/i.test(lower)) {
    return 'Rekap laporan harian';
  }

  // 2. Ekstraktor linguistik umum (fokus subjek inti tanpa detail rak/slot/kata sambung)
  if (/\b(?:pindah|memindahkan|pemindahan)\b/i.test(lower) && rackMatches.length >= 2) {
    return `Pemindahan ${objName} antar rak`;
  }

  let core = cleanedClause
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bB\d[A-Z0-9]{4,}\b/gi, ' ')
    .replace(/\brak\s*\d+(?:\s*bali)?\b/gi, ' ')
    .replace(/^(?:(?:setelah|sesudah|habis)\s+(?:melakukan|selesai|istirahat|isoma)\s+(?:pemasangan|pencabutan|pengecekan|top\s*up|registrasi|sortir|kopek|pekerjaan|isoma)?\s*,?\s*)/i, '')
    .replace(/^(?:(?:setelah|sesudah|habis)\s+(?:melakukan|selesai)\s+\S+\s*,?\s*)/i, '')
    .replace(/\s+\b(?:agar|supaya|karena|sehingga|biar|sembari|sambil|apakah|untuk\s+dipakai|untuk\s+digunakan|untuk\s+dikirim|yang\s+sudah|yang\s+telah)\b.*$/i, '')
    .replace(/[.,;!?]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!core) {
    core = cleanedClause.replace(/\([^)]*\)/g, ' ').replace(/[.,;!?]+$/g, '').trim();
  }

  for (const [pattern, replacement] of VERB_NOMINALIZATION_MAP) {
    if (pattern.test(core)) {
      core = core.replace(pattern, replacement).trim();
      break;
    }
  }

  // Buang kata sambung internal ringan setelah kata kerja utama bila kalimat masih panjang
  let rawWords = core.split(/\s+/).filter(Boolean);
  if (rawWords.length > 5) {
    rawWords = rawWords.filter((w, i) => i === 0 || !/^(?:yang|telah|sudah|untuk|pada|secara)$/i.test(w));
  }

  // Ambil maksimal 5-6 kata, pastikan "rak <angka>" tidak terpecah
  let sliceLimit = Math.min(5, rawWords.length);
  if (rawWords[sliceLimit - 1]?.toLowerCase() === 'rak' && rawWords[sliceLimit]) {
    sliceLimit += 1;
  }
  const picked = trimTrailingStopwords(rawWords.slice(0, sliceLimit));
  return capitalizeFirst(picked.join(' ')) || 'Aktivitas harian';
}

/**
 * Penjaga kualitas judul Aktivitas agar tidak pernah asal-asalan, terlalu panjang,
 * atau terpotong di kata sambung (dipakai untuk output Gemini maupun lokal).
 */
function ensureCleanActivityTitle(rawTitle, uraian) {
  const title = fixCommonSpeechTypos(String(rawTitle || '').replace(/[.,;!?]+$/g, '').trim());
  const uraianClean = fixCommonSpeechTypos(String(uraian || '').trim());

  const words = title.split(/\s+/).filter(Boolean);
  const lastWord = (words[words.length - 1] || '').toLowerCase();
  const isGeneric = /^(?:aktivitas|aktivitas harian|kegiatan|pekerjaan|tugas|melakukan pekerjaan|pekerjaan harian)$/i.test(title);
  const isTooLong = words.length > 7;
  const endsBadly = words.length > 1 && TRAILING_STOPWORDS.has(lastWord);
  const sameAsLongUraian = uraianClean && title.toLowerCase() === uraianClean.toLowerCase() && words.length > 6;

  if (!title || isGeneric || isTooLong || endsBadly || sameAsLongUraian) {
    if (uraianClean) {
      return deriveFaithfulTitle(uraianClean);
    }
  }
  return capitalizeFirst(title) || 'Aktivitas harian';
}

/**
 * Mengambil catatan penting HANYA jika memang ada kondisi/syarat penting di tulisan user.
 */
function deriveFaithfulNote(clause) {
  const lower = clause.toLowerCase();

  // Tangkap syarat kuota nyata yang ditulis user, mis. "di atas 400 GB" -> "Kuota > 400 GB dipakai lagi ke rak 2"
  const quotaCond = clause.match(/(?:di\s*atas|lebih\s*dari|>|minimal|min)\s*(\d+\s*(?:GB|MB))/i);
  if (quotaCond) {
    const destRack = clause.match(/dipakai\s*(?:lagi\s*)?(?:di\s*)?(?:simbank\s*)?(rak\s*\d+)/i);
    return destRack
      ? `Syarat kuota > ${quotaCond[1]} untuk ${destRack[1].toLowerCase()}`
      : `Batas kuota > ${quotaCond[1]}`;
  }

  if (/\b(?:sesuai|kesesuaian|cocok|cross[\s-]*check)\b/i.test(lower) && /\bsheet\b/i.test(lower)) {
    return 'Pastikan jumlah fisik sama dengan sheet';
  }
  if (/\b(?:undetected|error|troubleshoot)\b/i.test(lower)) {
    return 'Cek kuningan chip & pin slot simbank';
  }
  if (/\b(?:bms|ucloudlink)\b/i.test(lower) && /\b(?:enable|kritis|10|backup)\b/i.test(lower)) {
    return 'Pantau BMS batas kritis <10 kartu enable';
  }
  if (/\b(?:cabut|pencabutan)\b/i.test(lower) && /\b(?:sortir|cangkang|iccid|msisdn)\b/i.test(lower)) {
    return 'Cocokkan ICCID/MSISDN dengan cangkang';
  }
  if (/\b(?:pasang|pemasangan)\b/i.test(lower) && /\bslot\b/i.test(lower)) {
    return 'Cross-check fisik vs urutan slot sheet';
  }
  return '';
}

/**
 * Merapikan 1 klausa tulisan user menjadi { aktivitas, uraian, catatan }
 * secara SETIA tanpa menukar fakta atau mengarang pekerjaan baru.
 */
function refineClauseFaithfully(rawClause, contextState) {
  let text = fixCommonSpeechTypos(rawClause)
    .replace(/^(?:(?:jadi|terus|lalu|kemudian|habis itu|setelah itu|sesudah itu|selanjutnya|berikutnya|dan terakhir)\b[\s,]*)*/gi, '')
    .replace(/^(?:(?:saya|aku)\s+)?(?:(?:dari|tadi|pada|di)\s+)?(?:pagi|siang|sore|malam)(?:nya|\s+ini)?\b[\s,]*/gi, '')
    .replace(/\b(?:saya|aku)\s+(?=(?:melakukan|mengecek|memasang|mencabut|membuat|menyiapkan|meregistrasi|mengopek|memantau|mencocokkan|menggunakan|memeriksa|menginstal|merapikan|membersihkan)\b)/gi, '')
    .replace(/\bapakah\s+sudah\s+sesuai\b/gi, 'kesesuaian')
    .replace(/\blagi\s+kesesuaian\b/gi, 'ulang kesesuaian')
    .replace(/\s+,/g, ',')
    .replace(/[.,;]+$/g, '')
    .trim();

  // Selesaikan akhiran "-nya" untuk klausa pendek lanjutan (mis. "meregistrasinya" -> "Melakukan registrasi simcard")
  const prevObj = contextState.lastObject || 'simcard';
  if (/^meregistrasi(?:nya)?$/i.test(text) || /^registrasi(?:nya)?$/i.test(text)) {
    text = `Melakukan registrasi ${prevObj} yang sudah terpasang`;
  } else {
    text = text.replace(/\b([a-z]{4,})nya\b/gi, (m, root) => {
      if (/^(?:kuota|total|jumlah|hasil|status|sistem|fisik)$/i.test(root)) return m;
      if (/^(?:registrasi|meregistrasi)$/i.test(root)) return `${root} ${prevObj}`;
      return m;
    });
  }

  // Perbarui objek konteks dari klausa ini untuk klausa berikutnya
  if (/\bsimcard\b/i.test(text)) contextState.lastObject = 'simcard';
  else if (/\bkartu\b/i.test(text)) contextState.lastObject = 'kartu';
  else if (/\bchip\b/i.test(text)) contextState.lastObject = 'chip';

  // Anotasi kode unit Bali secara tepat per rak yang benar-benar disebut di klausa ini
  const annotated = annotateBaliRacksInText(text);
  const uraian = capitalizeFirst(annotated);
  const aktivitas = deriveFaithfulTitle(annotated, contextState.lastObject || 'simcard');
  const catatan = deriveFaithfulNote(annotated);

  return { aktivitas, uraian, catatan };
}

/**
 * Mengubah daftar item menjadi teks poin bernomor rapi untuk dimasukkan kembali ke #transcriptInput.
 */
export function formatItemsToInputText(items) {
  const workItems = (items || []).filter(it => it && !it.isIsoma);
  if (!workItems.length) return '';
  return workItems
    .map((it, idx) => {
      const jamPrefix = it.jam ? `[${it.jam}] ` : '';
      const uraian = String(it.uraian || it.aktivitas || '').trim().replace(/\.+$/, '');
      const noteSuffix = it.catatan ? ` (Catatan: ${it.catatan})` : '';
      return `${idx + 1}. ${jamPrefix}${uraian}.${noteSuffix}`;
    })
    .join('\n');
}

/**
 * Prompt Gemini khusus Step 1: Merapikan tulisan mentah user menjadi daftar poin penting
 * yang siap dimasukkan kembali ke kotak input untuk ditinjau/diedit user.
 */
export function buildInputRefinementPrompt({ transcript, shiftInfo }) {
  return `Kamu adalah asisten pribadi Jovan (PIC: Jovan, tim GST Denpasar) untuk merapikan catatan suara/ketikan pekerjaan harian.

TUGAS UTAMA:
Baca catatan mentah Jovan di bawah, perbaiki typo/ejaan suara, buang kata basa-basi, dan ubah menjadi daftar poin pekerjaan PENTING yang ringkas, jelas, dan siap dimasukkan kembali ke kotak input.

ATURAN KESETIAAN DATA (WAJIB DIPATUHI - DILARANG MENGARANG):
1. WAJIB 100% SETIA pada isi tulisan Jovan. DILARANG mengarang pekerjaan baru, kode rak, atau angka slot (0-299/299-700) yang TIDAK ditulis Jovan.
2. Jika Jovan menyebut beberapa rak berbeda (misal rak 3 lalu rak 2), PERTAHANKAN masing-masing nomor rak di langkahnya sendiri. Jangan pernah menukar atau menyamakan nomor rak.
3. Pertahankan angka, syarat, dan detail penting yang ditulis Jovan (misal: "di atas 400 GB", "top up box", "cek kesesuaian total di simbank dan list data sheet", "registrasi").
4. Referensi kode unit Bali (tambahkan dalam kurung HANYA jika nomor rak tersebut disebut oleh Jovan):
   - Rak 1 = B3IDDCM006 | Rak 2 = B3IDDCM007 | Rak 3 = B3IDDCM008 | Rak 4 = B3IDDCM010.
5. Gunakan Bahasa Indonesia operasional yang natural & padat (hindari kata klise AI seperti "optimalisasi", "komprehensif", "sinergis").
6. Jika Jovan menyebut jam tertentu, pertahankan jam tersebut di awal poin.

INFO SHIFT: ${shiftInfo.dayName}, ${shiftInfo.sheetDate} (${shiftInfo.activeType} ${shiftInfo.start.replace(':', '.')}-${shiftInfo.end.replace(':', '.')})

CATATAN MENTAH JOVAN:
"""
${transcript}
"""

Keluarkan JSON valid:
{
  "refinedText": "1. Poin pekerjaan pertama...\n2. Poin pekerjaan kedua..."
}`;
}

/**
 * Menyusun prompt Gemini untuk menghasilkan BOTH refinedText (untuk kotak input) & items (untuk tabel RKH).
 */
export function buildRefinementPrompt({ transcript, shiftInfo, includeIsoma, defaultStatus, slotMode = 'flexible', categories = [] }) {
  const isomaRule = includeIsoma
    ? `Sisipkan tepat 1 baris ISOMA (isIsoma: true, jam: "${shiftInfo.isomaStart.replace(':', '.')}-${shiftInfo.isomaEnd.replace(':', '.')}", aktivitas: "ISOMA", uraian: "", target: "ISOMA", realisasi: "", status: "", catatan: "") pada posisi waktu yang sesuai.`
    : 'Jangan sisipkan baris ISOMA.';

  const catList = (Array.isArray(categories) && categories.length ? categories : loadLocalCategories())
    .slice(0, 60)
    .map(c => `- ${c.name}`)
    .join('\n');

  let slotInstruction = `7. Pecah setiap pekerjaan nyata yang ditulis Jovan menjadi baris tersendiri sesuai urutan kejadian (JANGAN menambah-nambahi pekerjaan fiktif), lalu bagi jamnya secara kronologis & nyambung dari ${shiftInfo.start.replace(':', '.')} sampai ${shiftInfo.end.replace(':', '.')} tanpa tumpang tindih. Patuhi jam jika disebut user.
8. ${isomaRule}`;

  if (slotMode === '7_slots') {
    const templateSlots = getSevenSlotTemplate(shiftInfo, includeIsoma);
    const slotListText = templateSlots
      .map((s, i) => `   ${i + 1}. ${s.jam}${s.isIsoma ? ' -> [ISOMA]' : ''}`)
      .join('\n');

    slotInstruction = `7. MODE 7 SLOT WAKTU BAKU:
   Susun menjadi ${templateSlots.length} baris mengikuti slot jam berikut:
${slotListText}
   - WAJIB tetap setia pada pekerjaan yang ditulis Jovan (pecah hanya dari pekerjaan yang benar-benar ditulis, DILARANG mengarang pekerjaan atau kode rak/slot fiktif).
8. ${isomaRule}`;
  }

  return `Kamu adalah asisten pribadi Jovan (PIC: Jovan, tim GST Denpasar) untuk merapikan catatan suara/teks pekerjaan harian menjadi poin penting & baris tabel RKH.

ATURAN KESETIAAN DATA (PALING PENTING - WAJIB DIPATUHI):
- WAJIB 100% SETIA PADA TULISAN JOVAN: Dilarang keras mengarang pekerjaan, kode rak, atau rentang slot (0-299/299-700) yang TIDAK ditulis oleh Jovan!
- Jika Jovan menyebut rak berbeda (misal rak 3 lalu rak 2), pertahankan masing-masing rak pada baris yang tepat — jangan pernah mencampur atau menukar rak 2 dan rak 3.
- Pertahankan semua angka, syarat, dan detail penting yang ditulis Jovan (misal: "di atas 400 GB", "top up box", "cek kesesuaian total di simbank dan list data sheet", "registrasi").

DAFTAR KATEGORI AKTIVITAS TERSIMPAN (FOKUS SUBJEK):
${catList}

ATURAN KATEGORI KOLOM "aktivitas" (WAJIB DIPATUHI):
- Kolom "aktivitas" berfungsi sebagai KATEGORI PEKERJAAN yang fokus pada SUBJEK UTAMA aktivitas (tindakan inti + objek utama).
- JANGAN masukkan kata penghubung waktu ("Setelah melakukan..."), JANGAN masukkan nomor slot (0-299/299-700), dan JANGAN masukkan nomor rak ke nama kategori jika subjek pekerjaannya sama (detail rak/slot/kuota cukup masuk ke "uraian" & "catatan").
- Periksa daftar kategori tersimpan di atas:
  * JIKA subjek aktivitasnya SAMA atau HAMPIR SAMA/MIRIP dengan salah satu kategori di atas -> WAJIB PAKAI PERSIS nama kategori lama tersebut!
  * JIKA subjek aktivitasnya BERBEDA (belum ada kategori yang cocok) -> BUAT nama kategori baru yang singkat (2-5 kata), rapi, jelas, dan fokus pada subjeknya agar tersimpan rapi untuk dipakai ulang di masa depan.

DATA SHIFT HARI INI:
- Hari & Tanggal: ${shiftInfo.dayName}, ${shiftInfo.sheetDate}
- Jenis Shift: ${shiftInfo.activeType} (${shiftInfo.start.replace(':', '.')} - ${shiftInfo.end.replace(':', '.')})
- Jam ISOMA: ${shiftInfo.isomaStart.replace(':', '.')} - ${shiftInfo.isomaEnd.replace(':', '.')}
- Status Default: ${defaultStatus || 'Done'}

REFERENSI KODE UNIT BALI (tambahkan di uraian HANYA jika nomor rak tersebut disebut oleh Jovan):
- Rak 1 Bali = B3IDDCM006 | Rak 2 Bali = B3IDDCM007 | Rak 3 Bali = B3IDDCM008 | Rak 4 Bali = B3IDDCM010.

ATURAN GAYA BAHASA:
1. Buat kalimat SINGKAT, PADAT, dan NATURAL seperti ketikan manusia di lapangan (bukan bahasa klise AI seperti "optimalisasi", "komprehensif", "sinergis", "efisiensi").
2. Perbaiki typo ejaan suara/ketik (contoh: memlakukan -> melakukan, rillod -> reload, kouta -> kuota, disimbank -> di simbank).
3. "aktivitas": Nama kategori singkat berbasis subjek (2-5 kata, mis. "Pengecekan kuota simbank", "Pemasangan simcard", "Cek kesesuaian simbank & sheet", "Registrasi simcard"). DILARANG judul umum ("Aktivitas harian"), DILARANG terpotong di kata sambung ("di", "yang", "untuk", "rak").
4. "uraian": 1 kalimat pendek yang jelas dan akurat sesuai apa yang ditulis Jovan termasuk detail rak/slot/syarat (DILARANG sama persis dengan "aktivitas").
5. "catatan": isi SINGKAT (3-8 kata) HANYA jika ada syarat/poin penting dari tulisan user (mis. "Kuota > 400 GB untuk Rak 2", "Pastikan total fisik sama dengan sheet"); jika tidak ada, isi "".
6. Format jam wajib memakai tanda titik dan tanda hubung tanpa spasi, contoh: "08.00-10.30".
${slotInstruction}

CATATAN JOVAN:
"""
${transcript}
"""

Keluarkan JSON valid berupa object:
{
  "refinedText": "1. Poin pekerjaan penting pertama...\n2. Poin pekerjaan penting kedua...",
  "items": [
    {
      "jam": "08.00-10.30",
      "aktivitas": "judul singkat 2-6 kata",
      "uraian": "1 kalimat jelas & akurat sesuai tulisan user",
      "target": "100%",
      "realisasi": "Selesai",
      "status": "${defaultStatus || 'Done'}",
      "catatan": "",
      "isIsoma": false
    }
  ]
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

      const cleanUraian = capitalizeFirst(fixCommonSpeechTypos(item.uraian || item.aktivitas || ''));
      const cleanAktivitas = ensureCleanActivityTitle(item.aktivitas, cleanUraian);

      return {
        jam: String(item.jam || '').replace(/:/g, '.').replace(/\s*-\s*/g, '-').trim(),
        aktivitas: cleanAktivitas,
        uraian: cleanUraian,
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
 * Menyesuaikan jumlah item ke pola 7 slot HANYA dari pekerjaan yang benar-benar ditulis user
 * (tanpa pernah menimpa tulisan user dengan template fiktif).
 */
function fitFaithfulItemsToSevenSlots({ parsedItems, shiftInfo, includeIsoma, defaultStatus }) {
  const slots = getSevenSlotTemplate(shiftInfo, includeIsoma);
  const workSlots = slots.filter(s => !s.isIsoma);
  const realDefault = defaultStatus === 'Done' ? 'Selesai' : (defaultStatus === 'In Progress' ? 'Proses' : 'Belum');

  if (parsedItems.length >= workSlots.length) {
    let idx = 0;
    const mapped = slots.map(slot => {
      if (slot.isIsoma) {
        return {
          jam: slot.jam,
          aktivitas: 'ISOMA', uraian: '', target: 'ISOMA', realisasi: '', status: '', catatan: '', isIsoma: true
        };
      }
      const src = parsedItems[idx++] || parsedItems[parsedItems.length - 1];
      return { ...src, jam: slot.jam, isIsoma: false };
    });
    return normalizeWorkflowItems(mapped, defaultStatus);
  }

  // Jika aktivitas nyata < 7, gunakan distribusi waktu fleksibel yang jujur tanpa mengarang pekerjaan baru
  return normalizeWorkflowItems(
    distributeWorkflowTimes(parsedItems, shiftInfo, includeIsoma),
    defaultStatus
  ).map(it => it.isIsoma ? it : { ...it, realisasi: it.realisasi || realDefault });
}

/**
 * Parser Lokal Setia (bekerja 100% offline / tanpa Gemini API Key).
 * Selalu mempertahankan seluruh poin penting yang ditulis user tanpa mengarang data lain.
 */
export function localFallbackRefine({ transcript, shiftInfo, includeIsoma, defaultStatus = 'Done', slotMode = 'flexible' }) {
  const rawClauses = splitTranscriptIntoClauses(transcript);
  if (rawClauses.length === 0) return [];

  const shiftStartMin = timeToMinutes(shiftInfo.start) ?? 480;
  const parsedItems = [];
  let hasAnyExplicitRange = false;
  const contextState = { lastObject: 'simcard' };

  for (const clause of rawClauses) {
    if (/^(isoma|istirahat|makan siang|makan malam)$/i.test(clause)) {
      continue;
    }

    // Jika baris sudah berbentuk "[08.00-10.30] Uraian... (Catatan: ...)", ekstrak catatan & jamnya
    let workingClause = clause;
    let extractedNote = '';
    const noteMatch = workingClause.match(/\s*\(Catatan:\s*([^)]+)\)\s*\.?$/i);
    if (noteMatch) {
      extractedNote = noteMatch[1].trim();
      workingClause = workingClause.slice(0, noteMatch.index).trim();
    }

    const bracketJamMatch = workingClause.match(/^\[(\d{1,2}[:.]\d{2}\s*-\s*\d{1,2}[:.]\d{2})\]\s*/);
    let jamStr = '';
    let cleanedText = workingClause;
    if (bracketJamMatch) {
      jamStr = bracketJamMatch[1].replace(/:/g, '.').replace(/\s*-\s*/g, '-');
      cleanedText = workingClause.slice(bracketJamMatch[0].length).trim();
      hasAnyExplicitRange = true;
    } else {
      const { startMin, endMin, cleaned } = parseIndonesianTimeHint(workingClause, shiftStartMin);
      cleanedText = cleaned;
      if (startMin !== null && endMin !== null && endMin > startMin) {
        jamStr = formatDotRange(startMin, endMin);
        hasAnyExplicitRange = true;
      }
    }

    const refined = refineClauseFaithfully(cleanedText || workingClause, contextState);

    parsedItems.push({
      jam: jamStr,
      aktivitas: refined.aktivitas,
      uraian: refined.uraian,
      target: '100%',
      realisasi: defaultStatus === 'Done' ? 'Selesai' : (defaultStatus === 'In Progress' ? 'Proses' : 'Belum'),
      status: defaultStatus,
      catatan: extractedNote || refined.catatan || '',
      isIsoma: false
    });
  }

  if (parsedItems.length === 0) {
    const refined = refineClauseFaithfully(transcript, contextState);
    parsedItems.push({
      jam: '',
      aktivitas: refined.aktivitas,
      uraian: refined.uraian,
      target: '100%',
      realisasi: defaultStatus === 'Done' ? 'Selesai' : 'Proses',
      status: defaultStatus,
      catatan: refined.catatan || '',
      isIsoma: false
    });
  }

  // Pertahankan jam eksplisit jika sebagian/semua sudah punya jam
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

  if (slotMode === '7_slots') {
    return fitFaithfulItemsToSevenSlots({ parsedItems, shiftInfo, includeIsoma, defaultStatus });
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
        temperature: 0.25,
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
  return JSON.parse(cleanJson);
}

/**
 * Step 1: Generate/rapikan tulisan mentah menjadi poin penting yang rapi
 * untuk dimasukkan kembali ke kotak input (#transcriptInput).
 */
export async function refineInputText({
  transcript,
  shiftInfo,
  settings,
  sheetsClient
}) {
  const cleanText = String(transcript || '').trim();
  if (!cleanText) {
    throw new Error('Catatan suara/teks masih kosong. Silakan rekam atau ketik pekerjaan dulu.');
  }

  const mode = settings.aiMode || 'auto';
  const prompt = buildInputRefinementPrompt({ transcript: cleanText, shiftInfo });

  if (mode !== 'local') {
    const hasDirectKey = Boolean((settings.geminiApiKey || '').trim());
    const localServerReadyForAi = sheetsClient?.isLocalPython && Boolean(sheetsClient.localInfo?.hasGeminiKey);
    const appsScriptReadyForAi = !sheetsClient?.isLocalPython && Boolean((settings.webAppUrl || '').trim() && (settings.appToken || '').trim());
    const hasProxyBackend = Boolean(localServerReadyForAi || appsScriptReadyForAi || (mode === 'proxy' && sheetsClient?.isLocalPython));

    if (mode === 'direct' || (mode === 'auto' && hasDirectKey)) {
      if (!hasDirectKey) throw new Error('Gemini API Key belum diisi di Pengaturan.');
      try {
        const parsed = await callGeminiDirect({
          apiKey: settings.geminiApiKey.trim(),
          model: settings.geminiModel || 'gemini-2.5-flash',
          prompt
        });
        const refinedText = String(parsed?.refinedText || parsed?.refined_text || '').trim();
        if (refinedText) {
          return {
            refinedText,
            engineLabel: `Gemini AI (${settings.geminiModel || 'gemini-2.5-flash'})`
          };
        }
      } catch (err) {
        if (mode === 'direct') throw err;
      }
    }

    if ((mode === 'proxy' || mode === 'auto') && hasProxyBackend && sheetsClient) {
      try {
        const res = await sheetsClient.refineWithAiProxy({
          prompt,
          model: settings.geminiModel || 'gemini-2.5-flash'
        });
        const refinedText = String(res?.refinedText || res?.refined_text || '').trim();
        if (refinedText) {
          return {
            refinedText,
            engineLabel: sheetsClient.isLocalPython ? 'Gemini AI (Server Python Lokal)' : 'Gemini AI (Apps Script)'
          };
        }
      } catch (err) {
        if (mode === 'proxy') throw err;
      }
    }
  }

  // Fallback lokal yang 100% setia pada tulisan user
  const localItems = localFallbackRefine({
    transcript: cleanText,
    shiftInfo,
    includeIsoma: false,
    defaultStatus: 'Done',
    slotMode: 'flexible'
  }).map(it => ({ ...it, jam: '' }));

  return {
    refinedText: formatItemsToInputText(localItems) || capitalizeFirst(fixCommonSpeechTypos(cleanText)),
    engineLabel: 'Perapih Lokal Setia (Tanpa API Key)'
  };
}

/**
 * Entry point utama untuk generate alur kerja + teks input yang sudah dirapikan AI.
 */
export async function generateWorkflow({
  transcript,
  shiftInfo,
  includeIsoma,
  defaultStatus,
  slotMode = 'flexible',
  settings,
  sheetsClient,
  categories = null
}) {
  const cleanText = String(transcript || '').trim();
  if (!cleanText) {
    throw new Error('Catatan suara/teks masih kosong. Silakan rekam atau ketik pekerjaan dulu.');
  }

  const activeCategories = Array.isArray(categories) && categories.length ? categories : loadLocalCategories();
  const mode = settings.aiMode || 'auto';
  const prompt = buildRefinementPrompt({
    transcript: cleanText,
    shiftInfo,
    includeIsoma,
    defaultStatus,
    slotMode,
    categories: activeCategories
  });

  const finalize = (rawItems, refinedText, engineLabel, source) => {
    const normalized = normalizeWorkflowItems(rawItems, defaultStatus);
    const resolved = resolveItemsWithCategories(normalized, activeCategories, {
      source,
      autoCreateNew: true
    });
    return {
      items: resolved.items,
      categories: resolved.categories,
      newlyCreatedCategories: resolved.newlyCreated,
      refinedText: refinedText || formatItemsToInputText(resolved.items),
      engineLabel
    };
  };

  // 1. Paksa mode lokal jika dipilih
  if (mode === 'local') {
    const items = localFallbackRefine({ transcript: cleanText, shiftInfo, includeIsoma, defaultStatus, slotMode });
    return finalize(items, '', 'Perapih Lokal Setia (Tanpa AI)', 'local');
  }

  // 2. Coba Gemini Direct jika key ada di browser & mode direct/auto
  const hasDirectKey = Boolean((settings.geminiApiKey || '').trim());
  const localServerReadyForAi = sheetsClient?.isLocalPython && Boolean(sheetsClient.localInfo?.hasGeminiKey);
  const appsScriptReadyForAi = !sheetsClient?.isLocalPython && Boolean((settings.webAppUrl || '').trim() && (settings.appToken || '').trim());
  const hasProxyBackend = Boolean(localServerReadyForAi || appsScriptReadyForAi || (mode === 'proxy' && sheetsClient?.isLocalPython));

  if (mode === 'direct' || (mode === 'auto' && hasDirectKey)) {
    if (!hasDirectKey) {
      throw new Error('Gemini API Key belum diisi di Pengaturan.');
    }
    try {
      const parsed = await callGeminiDirect({
        apiKey: settings.geminiApiKey.trim(),
        model: settings.geminiModel || 'gemini-2.5-flash',
        prompt
      });
      const rawItems = Array.isArray(parsed) ? parsed : (parsed.items || []);
      const refinedText = String(parsed?.refinedText || '').trim();
      return finalize(rawItems, refinedText, `Gemini AI (${settings.geminiModel || 'gemini-2.5-flash'})`, 'ai');
    } catch (err) {
      if (mode === 'direct') throw err;
    }
  }

  // 3. Coba Proxy Server Lokal Python atau Apps Script jika mode proxy/auto
  if ((mode === 'proxy' || mode === 'auto') && hasProxyBackend && sheetsClient) {
    try {
      const res = await sheetsClient.refineWithAiProxy({
        prompt,
        model: settings.geminiModel || 'gemini-2.5-flash'
      });
      if (Array.isArray(res.items) && res.items.length > 0) {
        const refinedText = String(res.refinedText || '').trim();
        const label = sheetsClient.isLocalPython ? 'Gemini AI (Server Python Lokal)' : 'Gemini AI (via Apps Script Proxy)';
        return finalize(res.items, refinedText, label, 'ai');
      }
    } catch (err) {
      if (mode === 'proxy') throw err;
    }
  }

  // 4. Fallback lokal setia
  const items = localFallbackRefine({ transcript: cleanText, shiftInfo, includeIsoma, defaultStatus, slotMode });
  return finalize(items, '', 'Perapih Lokal Setia (Siap Pakai)', 'local');
}
