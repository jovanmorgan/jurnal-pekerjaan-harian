/**
 * Mesin Kategori Aktivitas Berbasis Subjek - RKH VoiceFlow (Jovan - GST Denpasar)
 * Menyimpan daftar kategori aktivitas secara rapi, memfokuskan pencocokan pada
 * SUBJEK AKTIVITAS (tindakan inti + objek utama), memakai kategori lama jika sama/mirip,
 * dan membuat serta menyimpan kategori baru jika subjeknya berbeda.
 */

const CATEGORY_STORAGE_KEY = 'rkh_jovan_categories_v1';

const TYPO_RULES = [
  [/\bril+od\b|\brelod\b|\brilot\b/gi, 'reload'],
  [/\bkouta\b|\bkuwota\b/gi, 'kuota'],
  [/\bpencambuatan\b|\bpencambutan\b/gi, 'pencabutan'],
  [/\bmemlakukan\b|\bmelakukann\b|\bmelakukn\b/gi, 'melakukan'],
  [/\bmengcek\b|\bmengecekk\b/gi, 'mengecek'],
  [/\bdisimbank\b/gi, 'di simbank'],
  [/\bdisheet\b/gi, 'di sheet'],
  [/\bsim\s*card\b|\bsimkat\b/gi, 'simcard'],
  [/\bsim\s*bank\b|\bsimben\b/gi, 'simbank'],
  [/\btop\s*ap\b|\btopup\b/gi, 'top up'],
  [/\bngopek\b|\bmengopek\b/gi, 'mengopek'],
  [/\b(?<!bms\.)u\s*cloud\s*link\b|\byuklodlink\b/gi, 'uCloudlink'],
  [/\bandetected\b|\bantidetected\b/gi, 'undetected']
];

export const DEFAULT_STARTER_CATEGORIES = [
  { id: 'cat-kopekin-box-simcard', name: 'Kopekin box simcard', keywords: ['kopek', 'mengopek', 'box', 'simcard'], source: 'default' },
  { id: 'cat-menyiapkan-list-top-up', name: 'Menyiapkan list top up', keywords: ['siapkan', 'list', 'daftar', 'top up'], source: 'default' },
  { id: 'cat-cek-stok-top-up-box', name: 'Cek stok & top up box', keywords: ['cek', 'stok', 'top up', 'box', 'simcard'], source: 'default' },
  { id: 'cat-pengecekan-kuota-simbank', name: 'Pengecekan kuota simbank', keywords: ['cek', 'pengecekan', 'kuota', 'simbank', 'burn'], source: 'default' },
  { id: 'cat-pencabutan-simcard', name: 'Pencabutan simcard', keywords: ['cabut', 'mencabut', 'pencabutan', 'unmounting', 'simcard', 'kartu'], source: 'default' },
  { id: 'cat-pemasangan-simcard', name: 'Pemasangan simcard', keywords: ['pasang', 'memasang', 'pemasangan', 'mounting', 'simcard', 'kartu'], source: 'default' },
  { id: 'cat-cek-kesesuaian-simbank-sheet', name: 'Cek kesesuaian simbank & sheet', keywords: ['sesuai', 'kesesuaian', 'cocok', 'cross-check', 'simbank', 'sheet'], source: 'default' },
  { id: 'cat-registrasi-simcard', name: 'Registrasi simcard', keywords: ['registrasi', 'meregistrasi', 'daftar', 'simcard', 'kartu'], source: 'default' },
  { id: 'cat-sortir-simcard-cangkang', name: 'Sortir simcard ke cangkang', keywords: ['sortir', 'menyortir', 'cangkang', 'iccid', 'msisdn'], source: 'default' },
  { id: 'cat-monitoring-ucloudlink-bms', name: 'Monitoring uCloudlink BMS', keywords: ['monitoring', 'memantau', 'pantau', 'bms', 'ucloudlink'], source: 'default' },
  { id: 'cat-troubleshooting-chip-undetected', name: 'Troubleshooting chip undetected', keywords: ['troubleshoot', 'undetected', 'error', 'kuningan', 'contact cleaner'], source: 'default' },
  { id: 'cat-perawatan-5r-ruang-simbank', name: 'Perawatan & 5R ruang simbank', keywords: ['5r', 'bersihkan', 'kebersihan', 'perawatan', 'ruang', 'simbank'], source: 'default' },
  { id: 'cat-handover-shift', name: 'Handover shift', keywords: ['handover', 'serah terima', 'shift'], source: 'default' },
  { id: 'cat-rekap-laporan-harian', name: 'Rekap laporan harian', keywords: ['rekap', 'laporan', 'harian', 'rkh'], source: 'default' }
];

const ACTION_MAP = {
  pasang: 'pasang', memasang: 'pasang', pemasangan: 'pasang', dipasang: 'pasang', mounting: 'pasang',
  instal: 'pasang', instalasi: 'pasang', menginstal: 'pasang', install: 'pasang',
  cabut: 'cabut', mencabut: 'cabut', pencabutan: 'cabut', dicabut: 'cabut', unmounting: 'cabut',
  cek: 'cek', mengecek: 'cek', pengecekan: 'cek', dicek: 'cek', periksa: 'cek', memeriksa: 'cek', pemeriksaan: 'cek', validasi: 'cek',
  sesuai: 'crosscheck', kesesuaian: 'crosscheck', cocok: 'crosscheck', mencocokkan: 'crosscheck', pencocokan: 'crosscheck', crosscheck: 'crosscheck', cross: 'crosscheck', rekonsiliasi: 'crosscheck',
  registrasi: 'registrasi', meregistrasi: 'registrasi', register: 'registrasi',
  kopek: 'kopek', mengopek: 'kopek', kopekin: 'kopek',
  siap: 'siapkan', siapin: 'siapkan', menyiapkan: 'siapkan', penyiapan: 'siapkan', buat: 'siapkan', membuat: 'siapkan', pembuatan: 'siapkan', bikin: 'siapkan',
  topup: 'topup',
  sortir: 'sortir', menyortir: 'sortir', penyortiran: 'sortir',
  data: 'data', mendata: 'data', pendataan: 'data', input: 'data', menginput: 'data',
  monitoring: 'monitoring', pantau: 'monitoring', memantau: 'monitoring', pemantauan: 'monitoring',
  troubleshoot: 'troubleshoot', troubleshooting: 'troubleshoot', perbaiki: 'troubleshoot', memperbaiki: 'troubleshoot', perbaikan: 'troubleshoot',
  bersih: 'perawatan', bersihkan: 'perawatan', membersihkan: 'perawatan', pembersihan: 'perawatan', perawatan: 'perawatan', rawat: 'perawatan', rapikan: 'perawatan', merapikan: 'perawatan', penataan: 'perawatan', '5r': 'perawatan',
  handover: 'handover', serah: 'handover',
  rekap: 'rekap', merekap: 'rekap',
  pindah: 'pindah', memindahkan: 'pindah', pemindahan: 'pindah',
  ganti: 'ganti', mengganti: 'ganti', penggantian: 'ganti',
  uji: 'uji', menguji: 'uji', pengujian: 'uji', tes: 'uji', mengetes: 'uji',
  kirim: 'kirim', mengirim: 'kirim', pengiriman: 'kirim', packing: 'kirim',
  rapat: 'rapat', meeting: 'rapat', briefing: 'rapat', koordinasi: 'rapat'
};

const STOPWORDS = new Set([
  'di', 'ke', 'dari', 'pada', 'untuk', 'buat', 'agar', 'supaya', 'karena',
  'sehingga', 'biar', 'yang', 'dan', 'atau', 'serta', 'dengan', 'oleh',
  'sebagai', 'dalam', 'tentang', 'apakah', 'sudah', 'telah', 'sedang',
  'akan', 'bisa', 'dapat', 'masih', 'lagi', 'juga', 'pun', 'nya', 'itu',
  'ini', 'ulang', 'kembali', 'melakukan', 'membantu', 'bantu', 'secara',
  'bali', 'rak', 'slot', 'nomor', 'bagian', 'area', 'unit', 'total',
  'terpasang', 'dipakai', 'digunakan', 'jika', 'kalau', 'bila', 'saat',
  'sembari', 'sambil', 'menunggu', 'reload', 'hari', 'harian',
  'pagi', 'siang', 'sore', 'malam', 'paginya', 'siangnya', 'sorenya', 'malamnya'
]);

const OBJECT_SYNONYMS = {
  kartu: 'simcard',
  simkat: 'simcard',
  sim: 'simcard',
  ucloudlink: 'bms',
  daftar: 'list'
};

const WEAK_TITLE_RE = /^(?:aktivitas|aktivitas harian|kegiatan|pekerjaan|tugas|melakukan pekerjaan|pekerjaan harian|setelah\s+melakukan.*|sesudah\s+melakukan.*|habis\s+melakukan.*)$/i;

function fixTypos(text) {
  let out = String(text || '').trim();
  for (const [pat, rep] of TYPO_RULES) {
    out = out.replace(pat, rep);
  }
  return out.replace(/\s+/g, ' ').trim();
}

function stripTemporalLeadIn(text) {
  return String(text || '')
    .trim()
    .replace(/^(?:(?:setelah|sesudah|habis)\s+(?:melakukan|selesai|istirahat|isoma)\s+(?:pemasangan|pencabutan|pengecekan|top\s*up|registrasi|sortir|kopek|pekerjaan|isoma)?\s*,?\s*)/i, '')
    .replace(/^(?:(?:lalu|terus|kemudian|habis itu|setelah itu|sesudah itu|selanjutnya|berikutnya|dan terakhir)\b[\s,]*)+/gi, '')
    .replace(/^(?:(?:tadi|pada|di|dari)\s+)?(?:pagi|siang|sore|malam)(?:nya|\s+ini)?(?:\s+(?:saya|aku))?\b[\s,]*/i, '')
    .trim();
}

function stripIncidentalDetails(text) {
  return fixTypos(stripTemporalLeadIn(text))
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bB\d[A-Z0-9]{4,}\b/gi, ' ')
    .replace(/\brak\s*\d+(?:\s*bali)?\b/gi, ' ')
    .replace(/\b\d+\s*-\s*\d+\b/g, ' ')
    .replace(/\b\d+\s*(?:GB|MB|KB)\b/gi, ' ')
    .replace(/\s+\b(?:agar|supaya|karena|sehingga|biar|sembari|sambil|untuk\s+dipakai|untuk\s+digunakan)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractSubjectProfile(text) {
  const cleaned = stripIncidentalDetails(text)
    .toLowerCase()
    .replace(/\btop\s+up\b/g, 'topup')
    .replace(/\bcross[\s-]+check\b/g, 'crosscheck')
    .replace(/\bserah\s+terima\b/g, 'handover')
    .replace(/[^a-z0-9\s]/g, ' ');

  const actions = new Set();
  const objects = new Set();

  for (const tok of cleaned.split(/\s+/)) {
    if (!tok || /^\d+$/.test(tok)) continue;
    if (ACTION_MAP[tok]) {
      const act = ACTION_MAP[tok];
      actions.add(act);
      if (act === 'topup' || act === 'crosscheck' || act === 'handover') {
        objects.add(act);
      }
      continue;
    }
    if (STOPWORDS.has(tok)) continue;
    const normObj = OBJECT_SYNONYMS[tok] || tok;
    if (!STOPWORDS.has(normObj) && normObj.length >= 2) {
      objects.add(normObj);
    }
  }

  if (objects.has('chip') && !objects.has('undetected') && !objects.has('kuningan')) {
    objects.delete('chip');
    objects.add('simcard');
  }

  if ((actions.has('pasang') || actions.has('cabut')) && objects.has('simcard') && objects.has('simbank') && !objects.has('kuota')) {
    objects.delete('simbank');
  }

  const allTokens = new Set([...actions, ...objects]);
  const ordered = [...[...actions].sort(), ...[...objects].filter(o => !actions.has(o)).sort()];
  return {
    actions,
    objects,
    allTokens,
    subjectKey: ordered.join(' ')
  };
}

function scoreProfiles(inp, cat) {
  if (!inp.allTokens.size || !cat.allTokens.size) return 0;

  if (inp.actions.size && cat.actions.size) {
    const actInter = [...inp.actions].filter(a => cat.actions.has(a));
    const compatibleCross =
      (inp.actions.has('cek') && cat.actions.has('crosscheck')) ||
      (inp.actions.has('crosscheck') && cat.actions.has('cek'));
    if (actInter.length === 0 && !compatibleCross) {
      return 0;
    }
  }

  let objJaccard = 0;
  let objContainment = 0;
  if (inp.objects.size && cat.objects.size) {
    const objInter = [...inp.objects].filter(o => cat.objects.has(o));
    if (objInter.length === 0) return 0;
    const objUnion = new Set([...inp.objects, ...cat.objects]);
    objJaccard = objInter.length / objUnion.size;
    objContainment = objInter.length / Math.min(inp.objects.size, cat.objects.size);
  }

  let actScore = 0.35;
  if (inp.actions.size && cat.actions.size) {
    const actInter = [...inp.actions].filter(a => cat.actions.has(a));
    const actUnion = new Set([...inp.actions, ...cat.actions]);
    actScore = actInter.length / actUnion.size;
    if (actInter.length === 0 && ((inp.actions.has('cek') && cat.actions.has('crosscheck')) || (inp.actions.has('crosscheck') && cat.actions.has('cek')))) {
      actScore = 0.65;
    }
  } else if (!inp.actions.size && !cat.actions.size) {
    actScore = 0.75;
  }

  if (inp.subjectKey && inp.subjectKey === cat.subjectKey) {
    return 1.0;
  }

  return (0.45 * actScore) + (0.40 * objJaccard) + (0.15 * objContainment);
}

export function cleanCategoryName(rawName, fallbackUraian = '') {
  const trailingStop = new Set(['di', 'ke', 'dari', 'pada', 'untuk', 'yang', 'dan', 'atau', 'dengan', 'rak', 'area']);
  const trimWords = (str) => {
    const words = stripIncidentalDetails(str).split(/\s+/).filter(Boolean);
    while (words.length > 2 && trailingStop.has(words[words.length - 1].toLowerCase().replace(/[.,;:]+$/g, ''))) {
      words.pop();
    }
    return words.join(' ').replace(/^[.,;:\s]+|[.,;:\s]+$/g, '');
  };

  let cleaned = trimWords(rawName);
  if (!cleaned || WEAK_TITLE_RE.test(cleaned)) {
    const altWords = stripIncidentalDetails(fallbackUraian).split(/\s+/).filter(Boolean).slice(0, 5);
    while (altWords.length > 2 && trailingStop.has(altWords[altWords.length - 1].toLowerCase().replace(/[.,;:]+$/g, ''))) {
      altWords.pop();
    }
    cleaned = altWords.join(' ').replace(/^[.,;:\s]+|[.,;:\s]+$/g, '');
  }

  if (!cleaned) return 'Aktivitas operasional';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function buildCategoryRecord(name, { source = 'auto', keywords = [], usageCount = 1, id = null } = {}) {
  const cleanName = cleanCategoryName(name);
  const prof = extractSubjectProfile(cleanName);
  const mergedKw = [...new Set([...keywords.map(k => String(k).trim().toLowerCase()).filter(Boolean), ...[...prof.allTokens].sort()])];
  return {
    id: id || `cat-${Math.random().toString(36).slice(2, 10)}`,
    name: cleanName,
    subject: prof.subjectKey || cleanName.toLowerCase(),
    keywords: mergedKw,
    usageCount: Math.max(0, Number(usageCount) || 0),
    lastUsedAt: new Date().toISOString(),
    source
  };
}

export function loadLocalCategories() {
  try {
    const raw = localStorage.getItem(CATEGORY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Abaikan error parse storage
  }
  const starter = DEFAULT_STARTER_CATEGORIES.map(item =>
    buildCategoryRecord(item.name, { id: item.id, source: item.source, keywords: item.keywords, usageCount: 0 })
  );
  saveLocalCategories(starter);
  return starter;
}

export function saveLocalCategories(categories) {
  try {
    localStorage.setItem(CATEGORY_STORAGE_KEY, JSON.stringify(categories || []));
  } catch {
    // Abaikan jika storage penuh
  }
}

export function matchCategoryBySubject(rawAktivitas, uraian = '', categories = null) {
  const cats = Array.isArray(categories) ? categories : loadLocalCategories();
  const rawClean = fixTypos(rawAktivitas || '').trim();
  const rawLower = rawClean.toLowerCase();

  for (const cat of cats) {
    if (String(cat.name || '').trim().toLowerCase() === rawLower) {
      return { category: cat, score: 1.0 };
    }
  }

  const isWeak = !rawClean || WEAK_TITLE_RE.test(rawClean);
  const profTitle = extractSubjectProfile(rawClean);
  const profUraian = uraian ? extractSubjectProfile(uraian) : { actions: new Set(), objects: new Set(), allTokens: new Set(), subjectKey: '' };

  let targetProf;
  if (isWeak) {
    targetProf = profUraian;
  } else if (profTitle.actions.size && profTitle.objects.size) {
    targetProf = profTitle;
  } else {
    const actions = profTitle.actions.size ? profTitle.actions : profUraian.actions;
    const objects = new Set([...profTitle.objects, ...profUraian.objects]);
    const allTokens = new Set([...actions, ...objects]);
    const ordered = [...[...actions].sort(), ...[...objects].filter(o => !actions.has(o)).sort()];
    targetProf = { actions, objects, allTokens, subjectKey: ordered.join(' ') };
  }

  let bestCat = null;
  let bestScore = 0;

  for (const cat of cats) {
    const catProf = extractSubjectProfile(cat.name);
    let score = scoreProfiles(targetProf, catProf);
    if (!isWeak && uraian) {
      const scoreU = scoreProfiles(profUraian, catProf);
      const actionCompatible = !profTitle.actions.size || !catProf.actions.size || [...profTitle.actions].some(a => catProf.actions.has(a));
      if (scoreU > score && actionCompatible) {
        score = scoreU;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestCat = cat;
    }
  }

  if (bestCat && bestScore >= 0.72) {
    return { category: bestCat, score: bestScore };
  }
  return { category: null, score: bestScore };
}

/**
 * Mencocokkan daftar item RKH ke kategori yang ada berdasarkan subjeknya.
 * Jika subjek sama/mirip -> pakai kategori lama.
 * Jika subjek berbeda -> buat kategori baru dan kembalikan daftar kategori terbaru.
 */
export function resolveItemsWithCategories(items, currentCategories, { source = 'ai', autoCreateNew = true } = {}) {
  const cats = Array.isArray(currentCategories)
    ? currentCategories.map(c => ({ ...c, keywords: [...(c.keywords || [])] }))
    : loadLocalCategories();
  const newlyCreated = [];

  const resolvedItems = (items || []).map((item) => {
    if (!item || item.isIsoma) return item;

    const rawAkt = String(item.aktivitas || '').trim();
    const uraian = String(item.uraian || '').trim();
    const { category } = matchCategoryBySubject(rawAkt, uraian, cats);

    if (category) {
      category.usageCount = (Number(category.usageCount) || 0) + 1;
      category.lastUsedAt = new Date().toISOString();
      return {
        ...item,
        aktivitas: category.name,
        categoryId: category.id,
        categoryStatus: 'existing'
      };
    }

    const newName = cleanCategoryName(rawAkt, uraian);
    if (autoCreateNew) {
      const newCat = buildCategoryRecord(newName, { source, usageCount: 1 });
      cats.push(newCat);
      newlyCreated.push(newCat);
      return {
        ...item,
        aktivitas: newCat.name,
        categoryId: newCat.id,
        categoryStatus: 'new'
      };
    }

    return {
      ...item,
      aktivitas: newName,
      categoryId: '',
      categoryStatus: 'new'
    };
  });

  saveLocalCategories(cats);
  return { items: resolvedItems, categories: cats, newlyCreated };
}
