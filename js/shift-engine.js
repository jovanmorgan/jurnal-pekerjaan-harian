/**
 * Shift Engine khusus jadwal kerja JOVAN (Denpasar / WITA).
 * Mengatur deteksi shift otomatis per hari, format tanggal RKH (dd-MMM-yy),
 * format jam (HH.MM-HH.MM), serta distribusi alur jam & jeda ISOMA.
 */

import { DEFAULT_JOVAN_SCHEDULE } from './config.js';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', "Jum'at", 'Sabtu'];

/**
 * Mengembalikan string tanggal hari ini (YYYY-MM-DD) dalam zona waktu Asia/Makassar (WITA).
 */
export function getTodayIsoWita() {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Makassar',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return formatter.format(new Date());
}

/**
 * Mengubah YYYY-MM-DD menjadi format tanggal Google Sheet Jovan (contoh: "27-Nov-26").
 */
export function formatToSheetDate(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dd = String(d).padStart(2, '0');
  const mmm = MONTHS_SHORT[m - 1] || 'Jan';
  const yy = String(y).slice(-2);
  return `${dd}-${mmm}-${yy}`;
}

/**
 * Mendapatkan indeks hari (0=Minggu .. 6=Sabtu) dari YYYY-MM-DD tanpa terpengaruh offset lokal.
 */
export function getDayIndexFromIso(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.getUTCDay();
}

export function getDayNameId(isoDate) {
  return DAYS_ID[getDayIndexFromIso(isoDate)] || '';
}

/**
 * Menentukan info shift Jovan untuk tanggal tertentu berdasarkan pengaturan jadwal.
 */
export function getShiftInfoForDate(isoDate, settings, overrideShift = 'AUTO') {
  const dayIndex = getDayIndexFromIso(isoDate);
  const dayName = DAYS_ID[dayIndex];
  const scheduledType = (settings.scheduleDays && settings.scheduleDays[dayIndex]) || DEFAULT_JOVAN_SCHEDULE.days[dayIndex] || 'SHIFT 1';
  const activeType = (overrideShift && overrideShift !== 'AUTO') ? overrideShift : scheduledType;

  const base = DEFAULT_JOVAN_SCHEDULE.shifts[activeType] || DEFAULT_JOVAN_SCHEDULE.shifts['SHIFT 1'];

  const isomaStart = activeType === 'SHIFT 2'
    ? (settings.shift2IsomaStart || base.isomaStart)
    : base.isomaStart;
  const isomaEnd = activeType === 'SHIFT 2'
    ? (settings.shift2IsomaEnd || base.isomaEnd)
    : base.isomaEnd;

  return {
    dayIndex,
    dayName,
    scheduledType,
    activeType,
    isHoliday: activeType === 'LIBUR',
    label: base.label,
    start: base.start,
    end: base.end,
    isomaStart,
    isomaEnd,
    sheetDate: formatToSheetDate(isoDate)
  };
}

/**
 * Konversi "08:00" atau "08.00" ke total menit sejak 00:00.
 */
export function timeToMinutes(str) {
  if (!str) return null;
  const match = String(str).trim().match(/(\d{1,2})[:.](\d{2})/);
  if (!match) return null;
  const hh = parseInt(match[1], 10);
  const mm = parseInt(match[2], 10);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

/**
 * Konversi menit ke format RKH Google Sheet dengan titik ("08.00").
 */
export function minutesToDotTime(totalMinutes) {
  const safe = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const hh = String(Math.floor(safe / 60)).padStart(2, '0');
  const mm = String(safe % 60).padStart(2, '0');
  return `${hh}.${mm}`;
}

export function formatDotRange(startMin, endMin) {
  return `${minutesToDotTime(startMin)}-${minutesToDotTime(endMin)}`;
}

/**
 * Merapikan slot waktu seluruh item agar kronologis mengikuti jam shift Jovan
 * dan menyisipkan/menjaga jeda ISOMA dengan rapi bila diaktifkan.
 */
export function distributeWorkflowTimes(items, shiftInfo, includeIsoma = true) {
  const workItems = items.filter(it => !it.isIsoma);
  if (workItems.length === 0) return [];

  const shiftStart = timeToMinutes(shiftInfo.start) ?? 480;
  const shiftEnd = timeToMinutes(shiftInfo.end) ?? 960;
  const isomaStart = timeToMinutes(shiftInfo.isomaStart) ?? 720;
  const isomaEnd = timeToMinutes(shiftInfo.isomaEnd) ?? 780;

  // Hitung total menit kerja tersedia (kurangi ISOMA jika termasuk dalam rentang shift)
  const hasIsomaInShift = includeIsoma && isomaStart > shiftStart && isomaEnd < shiftEnd;
  const isomaDuration = hasIsomaInShift ? (isomaEnd - isomaStart) : 0;
  const totalWorkMinutes = Math.max(60, (shiftEnd - shiftStart) - isomaDuration);

  // Bagi durasi dinamis agar tidak pernah melewati shiftEnd
  const stepUnit = workItems.length > 6 ? 10 : 15;

  let cursor = shiftStart;
  let isomaInserted = false;
  const result = [];

  for (let i = 0; i < workItems.length; i++) {
    const isLast = i === workItems.length - 1;
    const remainingItems = workItems.length - i;

    // Jika cursor sudah menyentuh atau melewati jam ISOMA dan belum disisipkan
    if (hasIsomaInShift && !isomaInserted && cursor >= isomaStart) {
      result.push({
        jam: formatDotRange(isomaStart, isomaEnd),
        aktivitas: 'ISOMA',
        uraian: '',
        target: 'ISOMA',
        realisasi: '',
        status: '',
        catatan: '',
        isIsoma: true
      });
      cursor = Math.max(cursor, isomaEnd);
      isomaInserted = true;
    }

    const remainingIsoma = (hasIsomaInShift && !isomaInserted && cursor < isomaStart) ? isomaDuration : 0;
    const remainingWorkMin = Math.max(remainingItems * 10, (shiftEnd - cursor) - remainingIsoma);
    const dynamicPerItem = remainingWorkMin / remainingItems;

    let dur = isLast
      ? Math.max(10, shiftEnd - cursor)
      : Math.max(stepUnit, Math.floor(dynamicPerItem / stepUnit) * stepUnit || stepUnit);

    // Jika item ini akan menabrak jam ISOMA, potong tepat sampai isomaStart jika cukup (>=20 menit),
    // atau geser ke setelah isomaEnd.
    if (hasIsomaInShift && !isomaInserted && cursor < isomaStart && (cursor + dur) > isomaStart) {
      const spaceBeforeIsoma = isomaStart - cursor;
      if (spaceBeforeIsoma >= 20) {
        dur = spaceBeforeIsoma;
      } else {
        result.push({
          jam: formatDotRange(isomaStart, isomaEnd),
          aktivitas: 'ISOMA',
          uraian: '',
          target: 'ISOMA',
          realisasi: '',
          status: '',
          catatan: '',
          isIsoma: true
        });
        cursor = isomaEnd;
        isomaInserted = true;
        if (isLast) dur = Math.max(10, shiftEnd - cursor);
      }
    }

    const endMin = isLast ? shiftEnd : Math.min(shiftEnd - (remainingItems - 1) * 10, cursor + dur);
    result.push({
      ...workItems[i],
      jam: formatDotRange(cursor, endMin),
      isIsoma: false
    });
    cursor = endMin;

    // Cek apakah tepat di isomaStart setelah item selesai
    if (hasIsomaInShift && !isomaInserted && cursor >= isomaStart && !isLast) {
      result.push({
        jam: formatDotRange(isomaStart, isomaEnd),
        aktivitas: 'ISOMA',
        uraian: '',
        target: 'ISOMA',
        realisasi: '',
        status: '',
        catatan: '',
        isIsoma: true
      });
      cursor = Math.max(cursor, isomaEnd);
      isomaInserted = true;
    }
  }

  return result;
}
