/**
 * ============================================================================
 * RKH VOICEFLOW - GOOGLE APPS SCRIPT BACKEND (KHUSUS SHEET "JOVAN")
 * ============================================================================
 * Spreadsheet Target : RKH GST Denpasar (1OjPVHwbHFZ87wUo0qhcoHV3NEepKE0ON4dsuBVxRZBo)
 * Sheet Diizinkan    : HANYA "Jovan" (Sheet lain seperti Omi, Felix, Novi, Elga, Amin TIDAK AKAN DISENTUH)
 * Spreadsheet Jadwal : jadwal shift (1Qj4IsihWPU-jHHf75NzazLtV9STKITStc-EW0I8lo-s) [READ-ONLY]
 *
 * Cara Deploy:
 * 1. Buka Google Sheet "RKH GST Denpasar" -> menu Ekstensi -> Apps Script.
 * 2. Hapus kode lama, tempel seluruh isi file Code.gs ini, lalu Simpan (Ctrl+S).
 * 3. Jalankan fungsi `setupAwal()` sekali dari editor Apps Script untuk mengatur Token Keamanan
 *    (atau set Script Properties: APP_TOKEN dan opsional GEMINI_API_KEY).
 * 4. Klik "Terapkan" (Deploy) -> "Deployment baru" -> Jenis: "Aplikasi web" (Web App).
 *    - Jalankan sebagai (Execute as): Saya (Me)
 *    - Yang memiliki akses (Who has access): Siapa saja (Anyone)
 * 5. Salin URL Web App yang muncul dan masukkan ke menu Pengaturan di aplikasi web GitHub Pages.
 */

const CONFIG = {
  TARGET_SPREADSHEET_ID: '1OjPVHwbHFZ87wUo0qhcoHV3NEepKE0ON4dsuBVxRZBo',
  ALLOWED_SHEET_NAME: 'Jovan',
  SCHEDULE_SPREADSHEET_ID: '1Qj4IsihWPU-jHHf75NzazLtV9STKITStc-EW0I8lo-s',
  TIMEZONE: 'Asia/Makassar',
  HEADER_ROWS: 2, // Baris 1 = Banner GST, Baris 2 = Header Kolom (No..Catatan)
  DEFAULT_GEMINI_MODEL: 'gemini-2.5-flash'
};

/**
 * Jalankan fungsi ini SATU KALI secara manual dari Editor Apps Script
 * untuk menginisialisasi APP_TOKEN jika belum ada.
 * Anda bisa mengganti nilai token di Script Properties kapan saja:
 * Project Settings (Ikon Roda Gigi) -> Script Properties.
 */
function setupAwal() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('APP_TOKEN');
  if (!token) {
    token = 'jovan-rkh-' + Utilities.getUuid().slice(0, 8);
    props.setProperty('APP_TOKEN', token);
  }
  const sheet = getJovanSheet_();
  Logger.log('Setup berhasil! Sheet terhubung: ' + sheet.getName());
  Logger.log('APP_TOKEN Anda: ' + token);
  Logger.log('Simpan APP_TOKEN ini untuk dimasukkan ke Pengaturan Web App.');
  return { ok: true, sheet: sheet.getName(), token: token };
}

/**
 * Endpoint GET untuk ping, membaca data RKH Jovan, dan membaca jadwal shift Jovan.
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const action = params.action || 'ping';

    if (!isAuthorized_(params.token)) {
      return jsonResponse_({ ok: false, error: 'Token tidak valid atau belum diatur.' });
    }

    if (action === 'ping') {
      const sheet = getJovanSheet_();
      return jsonResponse_({
        ok: true,
        message: 'Terhubung ke sheet "' + sheet.getName() + '" pada RKH GST Denpasar.',
        sheetName: sheet.getName(),
        hasGeminiProxy: Boolean(PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY')),
        serverTime: Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss')
      });
    }

    if (action === 'getEntries') {
      const limit = Math.min(Math.max(parseInt(params.limit || '60', 10) || 60, 1), 300);
      const dateFilter = (params.tanggal || '').trim();
      const entries = readJovanEntries_(limit, dateFilter);
      return jsonResponse_({ ok: true, sheetName: CONFIG.ALLOWED_SHEET_NAME, entries: entries });
    }

    if (action === 'getShiftSchedule') {
      const schedule = readJovanShiftSchedule_();
      return jsonResponse_({ ok: true, schedule: schedule });
    }

    return jsonResponse_({ ok: false, error: 'Aksi GET tidak dikenal: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}

/**
 * Endpoint POST untuk menulis data ke sheet Jovan, update status, atau proxy Gemini AI.
 * Menggunakan text/plain dari frontend agar bebas CORS preflight.
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  let lockAcquired = false;

  try {
    const rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const payload = JSON.parse(rawBody);

    if (!isAuthorized_(payload.token)) {
      return jsonResponse_({ ok: false, error: 'Token tidak valid. Periksa APP_TOKEN di Pengaturan.' });
    }

    const action = payload.action || '';

    // Proxy AI tidak perlu lock spreadsheet
    if (action === 'refineWithAi') {
      const refined = callGeminiProxy_(payload);
      return jsonResponse_({ ok: true, items: refined.items, source: 'apps-script-gemini' });
    }

    // Operasi tulis ke sheet Jovan wajib memakai LockService
    lockAcquired = lock.tryLock(15000);
    if (!lockAcquired) {
      return jsonResponse_({ ok: false, error: 'Sheet sedang sibuk diakses. Silakan coba beberapa detik lagi.' });
    }

    if (action === 'saveEntries') {
      const result = saveJovanEntries_(payload);
      return jsonResponse_(result);
    }

    if (action === 'updateStatus') {
      const result = updateJovanRowStatus_(payload);
      return jsonResponse_(result);
    }

    if (action === 'deleteDateBlock') {
      const result = deleteJovanDateBlock_(payload.tanggal);
      return jsonResponse_(result);
    }

    return jsonResponse_({ ok: false, error: 'Aksi POST tidak dikenal: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? err.message : String(err) });
  } finally {
    if (lockAcquired) {
      lock.releaseLock();
    }
  }
}

/**
 * STRICT ISOLATION GUARD:
 * Hanya mengizinkan akses ke sheet bernama "Jovan".
 * Tidak akan pernah menyentuh sheet Omi, Felix, Novi, Elga, atau Amin.
 */
function getJovanSheet_() {
  let ss;
  try {
    ss = SpreadsheetApp.openById(CONFIG.TARGET_SPREADSHEET_ID);
  } catch (e) {
    ss = SpreadsheetApp.getActiveSpreadsheet();
  }

  if (!ss) {
    throw new Error('Spreadsheet RKH GST Denpasar tidak dapat dibuka.');
  }

  const sheet = ss.getSheetByName(CONFIG.ALLOWED_SHEET_NAME);
  if (!sheet) {
    throw new Error('Sheet "' + CONFIG.ALLOWED_SHEET_NAME + '" tidak ditemukan. Operasi dibatalkan demi keamanan shift lain.');
  }
  if (sheet.getName() !== CONFIG.ALLOWED_SHEET_NAME) {
    throw new Error('Pelanggaran isolasi sheet. Hanya sheet Jovan yang diizinkan.');
  }
  return sheet;
}

/**
 * Validasi token keamanan dari Script Properties.
 * Jika APP_TOKEN belum pernah diset di Script Properties, lakukan auto-init atau tolak.
 */
function isAuthorized_(incomingToken) {
  const props = PropertiesService.getScriptProperties();
  const savedToken = props.getProperty('APP_TOKEN');
  if (!savedToken) {
    // Jika user lupa menjalankan setupAwal(), izinkan hanya jika belum ada token?
    // Demi keamanan, tolak dan beri petunjuk jelas agar user menjalankan setupAwal() atau set APP_TOKEN.
    throw new Error('APP_TOKEN belum diset di Apps Script. Jalankan fungsi setupAwal() di Editor Apps Script terlebih dahulu.');
  }
  return String(incomingToken || '').trim() === String(savedToken).trim();
}

/**
 * Membaca data terbaru dari sheet Jovan (mengatasi sel Tanggal yang di-merge vertikal).
 */
function readJovanEntries_(limit, dateFilter) {
  const sheet = getJovanSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow <= CONFIG.HEADER_ROWS) {
    return [];
  }

  const numRows = lastRow - CONFIG.HEADER_ROWS;
  const range = sheet.getRange(CONFIG.HEADER_ROWS + 1, 1, numRows, 10);
  const values = range.getValues();
  const displayValues = range.getDisplayValues();
  const entries = [];
  let currentTanggal = '';

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const disp = displayValues[i];
    const rowNumber = CONFIG.HEADER_ROWS + 1 + i;

    const rawNo = row[0];
    const dispTanggal = String(disp[1] || '').trim();
    const rawJam = String(disp[2] || row[2] || '').trim();
    const rawAktivitas = String(row[3] || '').trim();
    const rawUraian = String(row[4] || '').trim();
    const rawPic = String(row[5] || '').trim();
    const rawTarget = String(disp[6] || row[6] || '').trim();
    const rawRealisasi = String(row[7] || '').trim();
    const rawStatus = String(row[8] || '').trim();
    const rawCatatan = String(row[9] || '').trim();

    if (dispTanggal !== '') {
      currentTanggal = dispTanggal;
    }

    // Lewati baris yang benar-benar kosong di akhir
    const isEmptyRow = !rawNo && !rawJam && !rawAktivitas && !rawUraian && !rawTarget;
    if (isEmptyRow) {
      continue;
    }

    const isIsoma = rawTarget.toUpperCase() === 'ISOMA' ||
      rawAktivitas.toUpperCase() === 'ISOMA' ||
      rawUraian.toUpperCase() === 'ISOMA';

    if (dateFilter && currentTanggal !== dateFilter) {
      continue;
    }

    entries.push({
      rowNumber: rowNumber,
      no: rawNo === '' ? (entries.length + 1) : rawNo,
      tanggal: currentTanggal,
      jam: rawJam,
      aktivitas: isIsoma ? 'ISOMA' : rawAktivitas,
      uraian: isIsoma ? '' : rawUraian,
      pic: isIsoma ? '' : (rawPic || 'Jovan'),
      target: rawTarget,
      realisasi: rawRealisasi,
      status: rawStatus,
      catatan: rawCatatan,
      isIsoma: isIsoma
    });
  }

  if (entries.length > limit) {
    return entries.slice(entries.length - limit);
  }
  return entries;
}

/**
 * Menyimpan daftar aktivitas harian ke sheet Jovan dengan format persis seperti template RKH GST Denpasar:
 * - Kolom B (Tanggal) di-merge vertikal untuk satu tanggal dan diberi warna biru lembut (#9bc2e6)
 * - Baris ISOMA diberi warna abu-abu (#bfbfbf) pada kolom D..J dan tulisan "ISOMA" di kolom G
 * - Kolom I (Status) diberi dropdown & warna hijau untuk "Done"
 */
function saveJovanEntries_(payload) {
  const sheet = getJovanSheet_();
  const tanggal = sanitizeText_(payload.tanggal, 30);
  const mode = payload.mode === 'replace_date' ? 'replace_date' : 'append';
  const items = Array.isArray(payload.items) ? payload.items : [];

  if (!tanggal) {
    throw new Error('Tanggal wajib diisi.');
  }
  if (items.length === 0) {
    throw new Error('Tidak ada baris aktivitas untuk disimpan.');
  }

  // Jika mode replace_date, hapus dulu blok tanggal yang sama agar tidak dobel
  if (mode === 'replace_date') {
    deleteDateRowsInternal_(sheet, tanggal);
  }

  // Hitung baris mulai tulis setelah baris terakhir yang terisi
  let lastFilledRow = findLastContentRow_(sheet);

  // Jika mode append dan tanggal sudah ada di blok terakhir secara berurutan, lanjutkan tanpa jarak baris
  let startingNo = 1;
  let isContiguousSameDate = false;
  if (mode === 'append') {
    const existingSameDate = findDateRowBlock_(sheet, tanggal);
    if (existingSameDate.rows.length > 0) {
      startingNo = existingSameDate.rows.length + 1;
      const minEx = existingSameDate.rows[0];
      const maxEx = existingSameDate.rows[existingSameDate.rows.length - 1];
      isContiguousSameDate = (maxEx === lastFilledRow && (maxEx - minEx + 1) === existingSameDate.rows.length);
    }
  }

  let startRow;
  let spacerRow = null;
  if (lastFilledRow <= CONFIG.HEADER_ROWS) {
    startRow = CONFIG.HEADER_ROWS + 1;
  } else if (isContiguousSameDate) {
    startRow = lastFilledRow + 1;
  } else {
    // Beri jarak 1 baris kosong sebelum blok penginputan data baru
    spacerRow = lastFilledRow + 1;
    startRow = lastFilledRow + 2;
  }

  const rowsData = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i] || {};
    const isIsoma = Boolean(item.isIsoma);
    const jam = sanitizeText_(item.jam, 40);

    if (isIsoma) {
      rowsData.push([
        startingNo + i,
        i === 0 ? tanggal : '',
        jam || '12.00-13.00',
        '',
        '',
        '',
        'ISOMA',
        '',
        '',
        ''
      ]);
    } else {
      rowsData.push([
        startingNo + i,
        i === 0 ? tanggal : '',
        jam,
        sanitizeText_(item.aktivitas, 300, true),
        sanitizeText_(item.uraian, 1500, true),
        'Jovan', // PIC selalu dikunci ke Jovan
        sanitizeText_(item.target || '100%', 30),
        sanitizeText_(item.realisasi || 'Selesai', 60),
        normalizeStatus_(item.status),
        sanitizeText_(item.catatan || '', 1000, true)
      ]);
    }
  }

  // Jika ada baris jarak (spacer), pastikan benar-benar kosong & bersih dari format/border lama
  if (spacerRow !== null) {
    sheet.getRange(spacerRow, 1, 1, 10)
      .breakApart()
      .clearContent()
      .clearFormat()
      .clearDataValidations();
  }

  const numRows = rowsData.length;
  const writeRange = sheet.getRange(startRow, 1, numRows, 10);

  // Pastikan format kolom Tanggal sebagai text/date rapi & tulis nilai
  sheet.getRange(startRow, 2, numRows, 1).setNumberFormat('@');
  writeRange.setValues(rowsData);

  // Terapkan styling dasar seragam
  writeRange
    .setFontFamily('Arial')
    .setFontSize(10)
    .setFontColor('#000000')
    .setVerticalAlignment('middle')
    .setBorder(true, true, true, true, true, true, '#000000', SpreadsheetApp.BorderStyle.SOLID);

  // Alignment per kolom
  sheet.getRange(startRow, 1, numRows, 1).setHorizontalAlignment('center'); // No
  sheet.getRange(startRow, 2, numRows, 1).setHorizontalAlignment('center'); // Tanggal
  sheet.getRange(startRow, 3, numRows, 1).setHorizontalAlignment('center'); // Jam
  sheet.getRange(startRow, 4, numRows, 1).setHorizontalAlignment('left').setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP); // Aktivitas
  sheet.getRange(startRow, 5, numRows, 1).setHorizontalAlignment('left').setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP); // Uraian
  sheet.getRange(startRow, 6, numRows, 1).setHorizontalAlignment('center'); // PIC
  sheet.getRange(startRow, 7, numRows, 1).setHorizontalAlignment('center'); // Target
  sheet.getRange(startRow, 8, numRows, 1).setHorizontalAlignment('center'); // Realisasi
  sheet.getRange(startRow, 9, numRows, 1).setHorizontalAlignment('center'); // Status
  sheet.getRange(startRow, 10, numRows, 1).setHorizontalAlignment('left').setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP); // Catatan

  // Data validation dropdown untuk kolom Status (hanya baris non-ISOMA)
  const statusRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(['Done', 'In Progress', 'Pending'], true)
    .setAllowInvalid(true)
    .build();

  // Styling per baris (ISOMA abu-abu vs Aktivitas normal + Status warna)
  for (let i = 0; i < numRows; i++) {
    const r = startRow + i;
    const isIsoma = Boolean(items[i] && items[i].isIsoma);
    if (isIsoma) {
      sheet.getRange(r, 1, 1, 1).setBackground('#ffffff');
      sheet.getRange(r, 3, 1, 1).setBackground('#ffffff');
      sheet.getRange(r, 4, 1, 7).setBackground('#bfbfbf');
      sheet.getRange(r, 7, 1, 1).setHorizontalAlignment('center').setFontWeight('normal');
      sheet.getRange(r, 9, 1, 1).clearDataValidations();
    } else {
      sheet.getRange(r, 1, 1, 1).setBackground('#ffffff');
      sheet.getRange(r, 3, 1, 8).setBackground('#ffffff');
      const statusCell = sheet.getRange(r, 9);
      statusCell.setDataValidation(statusRule);
      applyStatusColor_(statusCell, normalizeStatus_(items[i].status));
    }
  }

  // Merge kolom Tanggal (B) untuk blok tanggal yang baru ditulis (atau gabung jika append pada tanggal terakhir yang sama)
  mergeTanggalBlock_(sheet, tanggal, startRow, numRows, mode);

  // Auto-fit tinggi baris agar teks panjang / multi-baris di Aktivitas, Uraian, & Catatan terlihat utuh
  adjustRowHeightsForWrap_(sheet, startRow, numRows, rowsData, items);

  return {
    ok: true,
    sheetName: CONFIG.ALLOWED_SHEET_NAME,
    tanggal: tanggal,
    mode: mode,
    savedCount: numRows,
    startRow: startRow,
    endRow: startRow + numRows - 1
  };
}

/**
 * Update status dan realisasi satu baris pada sheet Jovan.
 */
function updateJovanRowStatus_(payload) {
  const sheet = getJovanSheet_();
  const rowNumber = parseInt(payload.rowNumber, 10);
  if (!rowNumber || rowNumber <= CONFIG.HEADER_ROWS || rowNumber > sheet.getLastRow()) {
    throw new Error('Nomor baris tidak valid: ' + payload.rowNumber);
  }

  const status = normalizeStatus_(payload.status);
  const realisasi = payload.realisasi !== undefined
    ? sanitizeText_(payload.realisasi, 60)
    : (status === 'Done' ? 'Selesai' : status === 'In Progress' ? 'Proses' : 'Belum');

  sheet.getRange(rowNumber, 8).setValue(realisasi);
  const statusCell = sheet.getRange(rowNumber, 9);
  statusCell.setValue(status);
  applyStatusColor_(statusCell, status);

  if (payload.catatan !== undefined) {
    const cleanCatatan = sanitizeText_(payload.catatan, 1000, true);
    sheet.getRange(rowNumber, 10).setValue(cleanCatatan).setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);
    const rowVals = sheet.getRange(rowNumber, 1, 1, 10).getValues();
    adjustRowHeightsForWrap_(sheet, rowNumber, 1, rowVals, [{ isIsoma: false }]);
  }

  return {
    ok: true,
    rowNumber: rowNumber,
    status: status,
    realisasi: realisasi
  };
}

/**
 * Menghapus blok baris untuk tanggal tertentu di sheet Jovan.
 */
function deleteJovanDateBlock_(tanggal) {
  const sheet = getJovanSheet_();
  const cleanDate = sanitizeText_(tanggal, 30);
  if (!cleanDate) {
    throw new Error('Tanggal wajib diisi untuk menghapus blok.');
  }
  const deletedCount = deleteDateRowsInternal_(sheet, cleanDate);
  return { ok: true, tanggal: cleanDate, deletedCount: deletedCount };
}

/**
 * Membaca jadwal shift JOVAN secara read-only dari spreadsheet jadwal shift.
 */
function readJovanShiftSchedule_() {
  try {
    const ss = SpreadsheetApp.openById(CONFIG.SCHEDULE_SPREADSHEET_ID);
    const sheet = ss.getSheets()[0];
    const data = sheet.getDataRange().getValues();
    let jovanRow = null;

    for (let i = 0; i < data.length; i++) {
      const name = String(data[i][0] || '').trim().toUpperCase();
      if (name === 'JOVAN') {
        jovanRow = data[i];
        break;
      }
    }

    if (!jovanRow) {
      return { found: false, message: 'Baris JOVAN tidak ditemukan di sheet jadwal shift.' };
    }

    return {
      found: true,
      days: {
        1: String(jovanRow[1] || 'SHIFT 2').trim().toUpperCase(), // Senin
        2: String(jovanRow[2] || 'SHIFT 2').trim().toUpperCase(), // Selasa
        3: String(jovanRow[3] || 'SHIFT 2').trim().toUpperCase(), // Rabu
        4: String(jovanRow[4] || 'SHIFT 1').trim().toUpperCase(), // Kamis
        5: String(jovanRow[5] || 'SHIFT 1').trim().toUpperCase(), // Jumat
        6: String(jovanRow[6] || 'SHIFT 1').trim().toUpperCase(), // Sabtu
        0: String(jovanRow[7] || 'LIBUR').trim().toUpperCase()    // Minggu
      }
    };
  } catch (err) {
    return {
      found: false,
      message: 'Tidak bisa membaca spreadsheet jadwal shift eksternal (izin/akses). Menggunakan jadwal lokal bawaan.'
    };
  }
}

/**
 * Opsional: Proxy panggilan Gemini API dari Apps Script sehingga GEMINI_API_KEY
 * tidak perlu disimpan di browser atau GitHub.
 */
function callGeminiProxy_(payload) {
  const props = PropertiesService.getScriptProperties();
  const apiKey = props.getProperty('GEMINI_API_KEY');
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum diset di Script Properties Apps Script.');
  }

  const model = sanitizeText_(payload.model || CONFIG.DEFAULT_GEMINI_MODEL, 60);
  const promptText = String(payload.prompt || '');
  if (!promptText) {
    throw new Error('Prompt AI kosong.');
  }

  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(apiKey);

  const reqBody = {
    contents: [{ parts: [{ text: promptText }] }],
    generationConfig: {
      temperature: 0.35,
      responseMimeType: 'application/json'
    }
  };

  const response = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(reqBody),
    muteHttpExceptions: true
  });

  const code = response.getResponseCode();
  const body = response.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('Gemini API error (' + code + '): ' + body.slice(0, 300));
  }

  const parsed = JSON.parse(body);
  const rawText = parsed &&
    parsed.candidates &&
    parsed.candidates[0] &&
    parsed.candidates[0].content &&
    parsed.candidates[0].content.parts &&
    parsed.candidates[0].content.parts[0] &&
    parsed.candidates[0].content.parts[0].text;

  if (!rawText) {
    throw new Error('Respons Gemini tidak berisi teks.');
  }

  const cleanJson = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const data = JSON.parse(cleanJson);
  const items = Array.isArray(data) ? data : (Array.isArray(data.items) ? data.items : []);
  return { items: items };
}

/* ==================== HELPER INTERNAL ==================== */

function findLastContentRow_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= CONFIG.HEADER_ROWS) return CONFIG.HEADER_ROWS;

  const vals = sheet.getRange(CONFIG.HEADER_ROWS + 1, 1, lastRow - CONFIG.HEADER_ROWS, 10).getValues();
  for (let i = vals.length - 1; i >= 0; i--) {
    const row = vals[i];
    const hasContent = row.some(function(cell) {
      return cell !== '' && cell !== null && cell !== undefined;
    });
    if (hasContent) {
      return CONFIG.HEADER_ROWS + 1 + i;
    }
  }
  return CONFIG.HEADER_ROWS;
}

function findDateRowBlock_(sheet, targetTanggal) {
  const lastRow = findLastContentRow_(sheet);
  if (lastRow <= CONFIG.HEADER_ROWS) return { rows: [] };

  const numRows = lastRow - CONFIG.HEADER_ROWS;
  const range = sheet.getRange(CONFIG.HEADER_ROWS + 1, 1, numRows, 7);
  const values = range.getValues();
  const displayValues = range.getDisplayValues();
  let currentTanggal = '';
  const matchedRows = [];

  for (let i = 0; i < values.length; i++) {
    const rowNum = CONFIG.HEADER_ROWS + 1 + i;
    const dispTanggal = String(displayValues[i][1] || '').trim();
    if (dispTanggal !== '') {
      currentTanggal = dispTanggal;
    }
    const hasAny = values[i][0] || values[i][2] || values[i][3] || values[i][4] || values[i][6];
    if (hasAny && currentTanggal === targetTanggal) {
      matchedRows.push(rowNum);
    }
  }
  return { rows: matchedRows };
}

function deleteDateRowsInternal_(sheet, targetTanggal) {
  const block = findDateRowBlock_(sheet, targetTanggal);
  if (block.rows.length === 0) return 0;

  // Pisahkan dulu merge di kolom B agar deleteRows tidak merusak baris lain
  const firstRow = block.rows[0];
  const lastRow = block.rows[block.rows.length - 1];
  sheet.getRange(firstRow, 2, lastRow - firstRow + 1, 1).breakApart();

  // Hapus dari bawah ke atas
  for (let i = block.rows.length - 1; i >= 0; i--) {
    sheet.deleteRow(block.rows[i]);
  }
  return block.rows.length;
}

function mergeTanggalBlock_(sheet, tanggal, startRow, numRows, mode) {
  let mergeStart = startRow;
  let mergeCount = numRows;

  if (mode === 'append') {
    const existing = findDateRowBlock_(sheet, tanggal);
    if (existing.rows.length > numRows) {
      // Cek apakah barisnya berurutan langsung di atas startRow
      const minExisting = existing.rows[0];
      const maxExisting = existing.rows[existing.rows.length - 1];
      if (maxExisting === startRow + numRows - 1 && (maxExisting - minExisting + 1) === existing.rows.length) {
        mergeStart = minExisting;
        mergeCount = existing.rows.length;
      }
    }
  }

  const tanggalRange = sheet.getRange(mergeStart, 2, mergeCount, 1);
  tanggalRange.breakApart();
  if (mergeCount > 1) {
    sheet.getRange(mergeStart + 1, 2, mergeCount - 1, 1).clearContent();
  }
  sheet.getRange(mergeStart, 2).setNumberFormat('@').setValue(tanggal);
  if (mergeCount > 1) {
    tanggalRange.mergeVertically();
  }
  tanggalRange
    .setBackground('#9bc2e6')
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle')
    .setFontWeight('normal')
    .setBorder(true, true, true, true, true, true, '#000000', SpreadsheetApp.BorderStyle.SOLID);
}

function applyStatusColor_(cell, status) {
  if (status === 'Done') {
    cell.setBackground('#00b050').setFontColor('#000000').setFontWeight('bold');
  } else if (status === 'In Progress') {
    cell.setBackground('#fbbf24').setFontColor('#000000').setFontWeight('bold');
  } else {
    cell.setBackground('#f87171').setFontColor('#ffffff').setFontWeight('bold');
  }
}

function normalizeStatus_(val) {
  const s = String(val || '').trim().toLowerCase();
  if (s === 'in progress' || s === 'progress' || s === 'proses' || s === 'ongoing') return 'In Progress';
  if (s === 'pending' || s === 'belum' || s === 'todo') return 'Pending';
  return 'Done';
}

function formatSheetDate_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, CONFIG.TIMEZONE, 'dd-MMM-yy');
  }
  return String(val || '').trim();
}

function countWrappedLines_(text, colPixelWidth) {
  const s = String(text || '').trim();
  if (!s) return 1;
  const usablePx = Math.max(48, (colPixelWidth || 265) - 10);
  const charsPerLine = Math.max(10, Math.floor(usablePx / 7.2));
  const paras = s.split('\n');
  let totalLines = 0;

  for (let pIdx = 0; pIdx < paras.length; pIdx++) {
    const p = paras[pIdx].trim();
    if (!p) {
      totalLines += 1;
      continue;
    }
    const words = p.split(/\s+/);
    let lineLen = 0;
    let linesForPara = 1;
    for (let wIdx = 0; wIdx < words.length; wIdx++) {
      const w = words[wIdx];
      if (w.length > charsPerLine) {
        if (lineLen > 0) {
          linesForPara += 1;
          lineLen = 0;
        }
        const extra = Math.ceil(w.length / charsPerLine);
        linesForPara += Math.max(0, extra - 1);
        lineLen = w.length % charsPerLine || charsPerLine;
      } else if (lineLen === 0) {
        lineLen = w.length;
      } else if (lineLen + 1 + w.length <= charsPerLine) {
        lineLen += 1 + w.length;
      } else {
        linesForPara += 1;
        lineLen = w.length;
      }
    }
    totalLines += linesForPara;
  }
  return Math.max(1, totalLines);
}

function adjustRowHeightsForWrap_(sheet, startRow, numRows, rowsData, items) {
  try {
    sheet.autoResizeRows(startRow, numRows);
  } catch (e) {
    // Abaikan jika autoResizeRows gagal, lanjut fallback estimasi
  }
  const widthD = sheet.getColumnWidth(4) || 265;
  const widthE = sheet.getColumnWidth(5) || 413;
  const widthJ = sheet.getColumnWidth(10) || 265;

  for (let i = 0; i < numRows; i++) {
    const r = startRow + i;
    const isIsoma = Boolean(items && items[i] && items[i].isIsoma);
    const row = rowsData && rowsData[i] ? rowsData[i] : [];
    let estPx = 24;
    if (!isIsoma) {
      const linesD = countWrappedLines_(row[3], widthD);
      const linesE = countWrappedLines_(row[4], widthE);
      const linesJ = countWrappedLines_(row[9], widthJ);
      const maxLines = Math.max(1, linesD, linesE, linesJ);
      if (maxLines > 1) {
        estPx = Math.max(24, Math.ceil(maxLines * 19 + 8));
      }
    }
    const curPx = sheet.getRowHeight(r) || 0;
    if (curPx < estPx) {
      sheet.setRowHeight(r, estPx);
    }
  }
}

function sanitizeText_(val, maxLen, preserveNewlines) {
  const raw = String(val || '');
  if (!preserveNewlines) {
    const str = raw.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    return str.length > maxLen ? str.slice(0, maxLen) : str;
  }
  const lines = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').map(function(line) {
    return line.replace(/\s+/g, ' ').trim();
  });
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  const compact = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] || (compact.length && compact[compact.length - 1] !== '')) {
      compact.push(lines[i]);
    }
  }
  const str = compact.join('\n').trim();
  return str.length > maxLen ? str.slice(0, maxLen) : str;
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
