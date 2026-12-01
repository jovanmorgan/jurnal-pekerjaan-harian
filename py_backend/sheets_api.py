"""
Google Sheets API v4 Client (Khusus Tab "Jovan" - TANPA perlu menaruh kode di Google Sheet bos).
Mendukung login OAuth2 akun Google pribadi Jovan (credentials.json -> token.json)
serta fallback opsional ke Apps Script Web App jika credentials.json belum disiapkan.
"""

from __future__ import annotations

import math
import textwrap
import threading
from typing import Any, Dict, List, Optional, Tuple

import requests
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build

from .config_store import (
    ALLOWED_SHEET_NAME,
    CREDENTIALS_FILE,
    SCHEDULE_SPREADSHEET_ID,
    TARGET_SPREADSHEET_ID,
    TOKEN_FILE,
    load_local_config,
)

SCOPES = ["https://www.googleapis.com/auth/spreadsheets"]
HEADER_ROWS = 2
_WRITE_LOCK = threading.Lock()


def _hex_to_rgb(hex_color: str) -> Dict[str, float]:
    h = hex_color.lstrip("#")
    return {
        "red": int(h[0:2], 16) / 255.0,
        "green": int(h[2:4], 16) / 255.0,
        "blue": int(h[4:6], 16) / 255.0,
    }


def _normalize_status(val: str) -> str:
    s = str(val or "").strip().lower()
    if s in {"in progress", "progress", "progres", "proses", "ongoing"}:
        return "In Progress"
    if s in {"pending", "belum", "todo"}:
        return "Pending"
    return "Done"


def _sanitize_text(val: Any, max_len: int, preserve_newlines: bool = False) -> str:
    raw = str(val or "")
    if not preserve_newlines:
        s = " ".join(raw.replace("\r", " ").replace("\n", " ").split()).strip()
        return s[:max_len] if len(s) > max_len else s

    normalized = raw.replace("\r\n", "\n").replace("\r", "\n")
    lines = [" ".join(line.split()) for line in normalized.split("\n")]
    while lines and not lines[0]:
        lines.pop(0)
    while lines and not lines[-1]:
        lines.pop()
    compact_lines: List[str] = []
    for line in lines:
        if line or (compact_lines and compact_lines[-1] != ""):
            compact_lines.append(line)
    s = "\n".join(compact_lines).strip()
    return s[:max_len] if len(s) > max_len else s


DEFAULT_TEXT_COL_WIDTHS: Dict[int, int] = {
    3: 265,  # D: Aktivitas
    4: 413,  # E: Uraian
    9: 265,  # J: Catatan
}


def _count_wrapped_lines(text: str, col_pixel_width: int) -> int:
    s = str(text or "").strip()
    if not s:
        return 1
    usable_px = max(48, int(col_pixel_width) - 10)
    chars_per_line = max(10, int(usable_px / 7.2))
    total_lines = 0
    for para in s.split("\n"):
        p = para.strip()
        if not p:
            total_lines += 1
            continue
        wrapped = textwrap.wrap(
            p,
            width=chars_per_line,
            break_long_words=True,
            break_on_hyphens=False,
        )
        total_lines += max(1, len(wrapped))
    return max(1, total_lines)


def _estimate_row_height_px(
    aktivitas: str,
    uraian: str,
    catatan: str,
    col_widths: Dict[int, int],
    is_isoma: bool = False,
) -> int:
    if is_isoma:
        return 24
    lines_d = _count_wrapped_lines(aktivitas, col_widths.get(3, DEFAULT_TEXT_COL_WIDTHS[3]))
    lines_e = _count_wrapped_lines(uraian, col_widths.get(4, DEFAULT_TEXT_COL_WIDTHS[4]))
    lines_j = _count_wrapped_lines(catatan, col_widths.get(9, DEFAULT_TEXT_COL_WIDTHS[9]))
    max_lines = max(1, lines_d, lines_e, lines_j)
    if max_lines <= 1:
        return 24
    return max(24, int(math.ceil(max_lines * 19 + 8)))


def _fetch_sheet_dimensions(
    service,
    start_row: int,
    end_row: int,
) -> Tuple[Dict[int, int], Dict[int, int]]:
    """Membaca lebar kolom A..J dan tinggi baris aktual start_row..end_row dari Google Sheet."""
    col_widths = dict(DEFAULT_TEXT_COL_WIDTHS)
    row_heights: Dict[int, int] = {}
    try:
        meta = (
            service.spreadsheets()
            .get(
                spreadsheetId=TARGET_SPREADSHEET_ID,
                ranges=[f"'{ALLOWED_SHEET_NAME}'!A{start_row}:J{end_row}"],
                fields="sheets(data(columnMetadata(pixelSize),rowMetadata(pixelSize)))",
            )
            .execute()
        )
        data = meta.get("sheets", [{}])[0].get("data", [{}])[0]
        for idx, cm in enumerate(data.get("columnMetadata", [])):
            px = cm.get("pixelSize")
            if isinstance(px, (int, float)) and px > 0:
                col_widths[idx] = int(px)
        for offset, rm in enumerate(data.get("rowMetadata", [])):
            px = rm.get("pixelSize")
            if isinstance(px, (int, float)) and px > 0:
                row_heights[start_row + offset] = int(px)
    except Exception:
        pass
    return col_widths, row_heights


def _ensure_min_row_heights(
    service,
    sheet_id: int,
    start_row: int,
    row_specs: List[Tuple[str, str, str, bool]],
) -> None:
    """Memastikan setiap baris cukup tinggi agar seluruh teks Aktivitas, Uraian, dan Catatan terlihat utuh."""
    if not row_specs:
        return
    end_row = start_row + len(row_specs) - 1
    col_widths, actual_heights = _fetch_sheet_dimensions(service, start_row, end_row)
    adjust_requests: List[Dict[str, Any]] = []
    for offset, (akt, ura, cat, is_isoma) in enumerate(row_specs):
        row_num = start_row + offset
        est_px = _estimate_row_height_px(akt, ura, cat, col_widths, is_isoma=is_isoma)
        cur_px = actual_heights.get(row_num, 0)
        if cur_px < est_px:
            adjust_requests.append({
                "updateDimensionProperties": {
                    "range": {
                        "sheetId": sheet_id,
                        "dimension": "ROWS",
                        "startIndex": row_num - 1,
                        "endIndex": row_num,
                    },
                    "properties": {"pixelSize": est_px},
                    "fields": "pixelSize",
                }
            })
    if adjust_requests:
        service.spreadsheets().batchUpdate(
            spreadsheetId=TARGET_SPREADSHEET_ID,
            body={"requests": adjust_requests},
        ).execute()


def get_google_auth_status() -> Dict[str, Any]:
    cfg = load_local_config()
    has_creds_file = CREDENTIALS_FILE.exists()
    has_token_file = TOKEN_FILE.exists()
    token_valid = False
    if has_token_file:
        try:
            creds = Credentials.from_authorized_user_file(str(TOKEN_FILE), SCOPES)
            token_valid = bool(creds and (creds.valid or creds.refresh_token))
        except Exception:
            token_valid = False

    has_apps_script = bool(cfg.get("apps_script_url") and cfg.get("apps_script_token"))
    active_mode = "oauth_direct" if token_valid else ("apps_script_fallback" if has_apps_script else "unconfigured")

    return {
        "hasCredentialsFile": has_creds_file,
        "hasTokenFile": has_token_file,
        "oauthConnected": token_valid,
        "hasAppsScriptFallback": has_apps_script,
        "activeMode": active_mode,
        "targetSheet": ALLOWED_SHEET_NAME,
    }


def run_oauth_login() -> Dict[str, Any]:
    """Memicu login Google OAuth2 Desktop sekali di laptop dan menyimpan token.json."""
    if not CREDENTIALS_FILE.exists():
        raise RuntimeError(
            "File credentials.json belum ditemukan di folder proyek. "
            "Unduh OAuth Client ID (Desktop App) dari Google Cloud Console Anda dan simpan sebagai credentials.json."
        )

    creds: Optional[Credentials] = None
    if TOKEN_FILE.exists():
        try:
            creds = Credentials.from_authorized_user_file(str(TOKEN_FILE), SCOPES)
        except Exception:
            creds = None

    if creds and creds.expired and creds.refresh_token:
        creds.refresh(Request())
    elif not creds or not creds.valid:
        flow = InstalledAppFlow.from_client_secrets_file(str(CREDENTIALS_FILE), SCOPES)
        callback_port = 38425 if flow.client_type == "web" else 0
        creds = flow.run_local_server(port=callback_port, open_browser=True)

    TOKEN_FILE.write_text(creds.to_json(), encoding="utf-8")
    sheet_id = _get_jovan_sheet_id(_build_service(creds))
    return {
        "ok": True,
        "message": f'Login Google berhasil! Terhubung langsung ke sheet "{ALLOWED_SHEET_NAME}" (sheetId={sheet_id}) tanpa kode di Google Sheet.',
        "sheetId": sheet_id,
    }


def _get_credentials_or_none() -> Optional[Credentials]:
    if not TOKEN_FILE.exists():
        return None
    creds = Credentials.from_authorized_user_file(str(TOKEN_FILE), SCOPES)
    if creds and creds.expired and creds.refresh_token:
        creds.refresh(Request())
        TOKEN_FILE.write_text(creds.to_json(), encoding="utf-8")
    if creds and creds.valid:
        return creds
    return None


def _build_service(creds: Credentials):
    return build("sheets", "v4", credentials=creds, cache_discovery=False)


def _get_jovan_sheet_id(service) -> int:
    """
    STRICT ISOLATION GUARD:
    Hanya mengambil sheetId dari tab bernama persis 'Jovan'.
    Tab lain (Omi, Felix, Novi, Elga, Amin) tidak pernah disentuh.
    """
    meta = (
        service.spreadsheets()
        .get(spreadsheetId=TARGET_SPREADSHEET_ID, fields="sheets(properties(sheetId,title))")
        .execute()
    )
    for sh in meta.get("sheets", []):
        props = sh.get("properties", {})
        if props.get("title") == ALLOWED_SHEET_NAME:
            return int(props["sheetId"])
    raise RuntimeError(f'Sheet "{ALLOWED_SHEET_NAME}" tidak ditemukan di spreadsheet target.')


def _read_raw_jovan_rows(service) -> List[List[str]]:
    res = (
        service.spreadsheets()
        .values()
        .get(
            spreadsheetId=TARGET_SPREADSHEET_ID,
            range=f"'{ALLOWED_SHEET_NAME}'!A3:J2000",
            valueRenderOption="FORMATTED_VALUE",
        )
        .execute()
    )
    return res.get("values", [])


def _find_last_content_row(raw_rows: List[List[str]]) -> int:
    for i in range(len(raw_rows) - 1, -1, -1):
        row = raw_rows[i]
        if any(str(c).strip() != "" for c in row):
            return HEADER_ROWS + 1 + i
    return HEADER_ROWS


def _find_date_rows(raw_rows: List[List[str]], target_tanggal: str) -> List[int]:
    current_tanggal = ""
    matched: List[int] = []
    for i, row in enumerate(raw_rows):
        padded = row + [""] * (10 - len(row))
        disp_tgl = str(padded[1]).strip()
        if disp_tgl:
            current_tanggal = disp_tgl
        has_any = any(str(padded[idx]).strip() != "" for idx in (0, 2, 3, 4, 6))
        if has_any and current_tanggal == target_tanggal:
            matched.append(HEADER_ROWS + 1 + i)
    return matched


def _cell_border() -> Dict[str, Any]:
    side = {"style": "SOLID", "width": 1, "color": _hex_to_rgb("#000000")}
    return {"top": side, "bottom": side, "left": side, "right": side}


def _status_style(status: str) -> Tuple[str, str]:
    if status == "Done":
        return "#00b050", "#000000"
    if status == "In Progress":
        return "#fbbf24", "#000000"
    return "#f87171", "#ffffff"


def _inspect_status_template(service) -> Tuple[bool, bool, str]:
    """Memeriksa gaya chip dropdown pada sel I3 agar tombol Done baru identik dengan baris di atas."""
    try:
        tpl_meta = (
            service.spreadsheets()
            .get(
                spreadsheetId=TARGET_SPREADSHEET_ID,
                ranges=[f"'{ALLOWED_SHEET_NAME}'!I3"],
                fields="sheets(data(rowData(values(dataValidation,userEnteredFormat.backgroundColor))))",
            )
            .execute()
        )
        tpl_cell = (
            tpl_meta.get("sheets", [{}])[0]
            .get("data", [{}])[0]
            .get("rowData", [{}])[0]
            .get("values", [{}])[0]
        )
        dv = tpl_cell.get("dataValidation")
        if not dv:
            return False, False, "In Progress"

        vals = [
            str(v.get("userEnteredValue", "")).strip()
            for v in dv.get("condition", {}).get("values", [])
        ]
        progress_label = "Progres" if "Progres" in vals else "In Progress"
        bg = tpl_cell.get("userEnteredFormat", {}).get("backgroundColor", {})
        is_white_bg = (bg.get("red", 1.0) > 0.92 and bg.get("green", 1.0) > 0.92 and bg.get("blue", 1.0) > 0.92)
        return True, (is_white_bg or not bg), progress_label
    except Exception:
        return False, False, "In Progress"


def _apps_script_fallback_get(action: str, params: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    cfg = load_local_config()
    url = str(cfg.get("apps_script_url") or "").strip()
    token = str(cfg.get("apps_script_token") or "").strip()
    if not url or not token:
        raise RuntimeError(
            "Google Sheet belum terhubung. Letakkan credentials.json lalu klik Login Google di tab Atur (atau isi URL Apps Script sebagai cadangan)."
        )
    q = {"action": action, "token": token, **(params or {})}
    resp = requests.get(url, params=q, timeout=25)
    resp.raise_for_status()
    data = resp.json()
    if not data.get("ok"):
        raise RuntimeError(data.get("error") or "Gagal memanggil Apps Script.")
    return data


def _apps_script_fallback_post(action: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    cfg = load_local_config()
    url = str(cfg.get("apps_script_url") or "").strip()
    token = str(cfg.get("apps_script_token") or "").strip()
    if not url or not token:
        raise RuntimeError(
            "Google Sheet belum terhubung. Letakkan credentials.json lalu klik Login Google di tab Atur."
        )
    resp = requests.post(
        url,
        headers={"Content-Type": "text/plain;charset=utf-8"},
        json={"action": action, "token": token, **payload},
        timeout=30,
    )
    resp.raise_for_status()
    data = resp.json()
    if not data.get("ok"):
        raise RuntimeError(data.get("error") or "Gagal menulis ke Apps Script.")
    return data


def read_entries(limit: int = 80, tanggal_filter: str = "") -> Dict[str, Any]:
    creds = _get_credentials_or_none()
    if not creds:
        return _apps_script_fallback_get("getEntries", {"limit": str(limit), "tanggal": tanggal_filter})

    service = _build_service(creds)
    _get_jovan_sheet_id(service)  # Pastikan sheet Jovan valid
    raw_rows = _read_raw_jovan_rows(service)

    entries: List[Dict[str, Any]] = []
    current_tanggal = ""

    for i, row in enumerate(raw_rows):
        padded = row + [""] * (10 - len(row))
        row_num = HEADER_ROWS + 1 + i
        raw_no = str(padded[0]).strip()
        disp_tgl = str(padded[1]).strip()
        jam = str(padded[2]).strip()
        aktivitas = str(padded[3]).strip()
        uraian = str(padded[4]).strip()
        pic = str(padded[5]).strip()
        target = str(padded[6]).strip()
        realisasi = str(padded[7]).strip()
        status = str(padded[8]).strip()
        catatan = str(padded[9]).strip()

        if disp_tgl:
            current_tanggal = disp_tgl

        if not any([raw_no, jam, aktivitas, uraian, target]):
            continue

        is_isoma = (
            target.upper() == "ISOMA"
            or aktivitas.upper() == "ISOMA"
            or uraian.upper() == "ISOMA"
        )

        if tanggal_filter and current_tanggal != tanggal_filter:
            continue

        entries.append({
            "rowNumber": row_num,
            "no": raw_no or str(len(entries) + 1),
            "tanggal": current_tanggal,
            "jam": jam,
            "aktivitas": "ISOMA" if is_isoma else aktivitas,
            "uraian": "" if is_isoma else uraian,
            "pic": "" if is_isoma else (pic or "Jovan"),
            "target": target,
            "realisasi": realisasi,
            "status": status,
            "catatan": catatan,
            "isIsoma": is_isoma,
        })

    if len(entries) > limit:
        entries = entries[-limit:]

    return {"ok": True, "sheetName": ALLOWED_SHEET_NAME, "entries": entries, "via": "oauth_direct"}


def save_entries(tanggal: str, mode: str, items: List[Dict[str, Any]]) -> Dict[str, Any]:
    clean_tanggal = _sanitize_text(tanggal, 30)
    if not clean_tanggal:
        raise RuntimeError("Tanggal wajib diisi.")
    if not items:
        raise RuntimeError("Tidak ada baris aktivitas untuk disimpan.")

    creds = _get_credentials_or_none()
    if not creds:
        return _apps_script_fallback_post("saveEntries", {
            "tanggal": clean_tanggal,
            "mode": mode,
            "items": items,
        })

    with _WRITE_LOCK:
        service = _build_service(creds)
        sheet_id = _get_jovan_sheet_id(service)
        raw_rows = _read_raw_jovan_rows(service)

        # Jika mode replace_date, unmerge kolom B pada blok tanggal tsb lalu hapus barisnya
        if mode == "replace_date":
            matched_rows = _find_date_rows(raw_rows, clean_tanggal)
            if matched_rows:
                first_r = matched_rows[0]
                last_r = matched_rows[-1]
                del_requests: List[Dict[str, Any]] = [
                    {
                        "unmergeCells": {
                            "range": {
                                "sheetId": sheet_id,
                                "startRowIndex": first_r - 1,
                                "endRowIndex": last_r,
                                "startColumnIndex": 1,
                                "endColumnIndex": 2,
                            }
                        }
                    }
                ]
                # Hapus dari bawah ke atas (atau slice berurutan jika contiguous)
                for r in sorted(matched_rows, reverse=True):
                    del_requests.append({
                        "deleteDimension": {
                            "range": {
                                "sheetId": sheet_id,
                                "dimension": "ROWS",
                                "startIndex": r - 1,
                                "endIndex": r,
                            }
                        }
                    })
                service.spreadsheets().batchUpdate(
                    spreadsheetId=TARGET_SPREADSHEET_ID,
                    body={"requests": del_requests},
                ).execute()
                raw_rows = _read_raw_jovan_rows(service)

        last_filled_row = _find_last_content_row(raw_rows)

        starting_no = 1
        existing_same_date = _find_date_rows(raw_rows, clean_tanggal) if mode == "append" else []
        is_contiguous_same_date = bool(
            existing_same_date
            and existing_same_date[-1] == last_filled_row
            and (existing_same_date[-1] - existing_same_date[0] + 1) == len(existing_same_date)
        )
        if existing_same_date:
            starting_no = len(existing_same_date) + 1

        spacer_row: Optional[int] = None
        if last_filled_row <= HEADER_ROWS:
            start_row = HEADER_ROWS + 1
        elif is_contiguous_same_date:
            # Lanjutkan blok tanggal yang sama tanpa jarak baris agar tetap menyatu
            start_row = last_filled_row + 1
        else:
            # Beri jarak 1 baris kosong sebelum blok penginputan data baru
            spacer_row = last_filled_row + 1
            start_row = last_filled_row + 2

        # Cek gaya dropdown Status pada sel template I3 lebih dulu agar tombol Done & opsi dropdown identik
        has_template_validation = False
        template_uses_chip = False
        progress_label = "In Progress"
        if start_row > 3:
            has_template_validation, template_uses_chip, progress_label = _inspect_status_template(service)

        values_to_write: List[List[Any]] = []
        normalized_items: List[Dict[str, Any]] = []
        row_specs: List[Tuple[str, str, str, bool]] = []
        for idx, item in enumerate(items):
            is_isoma = bool(item.get("isIsoma"))
            jam = _sanitize_text(item.get("jam", ""), 40)
            if is_isoma:
                row_vals = [
                    starting_no + idx,
                    clean_tanggal if idx == 0 else "",
                    jam or "12.00-13.00",
                    "",
                    "",
                    "",
                    "ISOMA",
                    "",
                    "",
                    "",
                ]
                normalized_items.append({"isIsoma": True})
                row_specs.append(("", "", "", True))
            else:
                st = _normalize_status(item.get("status", "Done"))
                sheet_st = progress_label if st == "In Progress" else st
                akt_text = _sanitize_text(item.get("aktivitas", ""), 300, preserve_newlines=True)
                ura_text = _sanitize_text(item.get("uraian", ""), 1500, preserve_newlines=True)
                cat_text = _sanitize_text(item.get("catatan") or "", 1000, preserve_newlines=True)
                row_vals = [
                    starting_no + idx,
                    clean_tanggal if idx == 0 else "",
                    jam,
                    akt_text,
                    ura_text,
                    "Jovan",
                    _sanitize_text(item.get("target") or "100%", 30),
                    _sanitize_text(item.get("realisasi") or "Selesai", 60),
                    sheet_st,
                    cat_text,
                ]
                normalized_items.append({"isIsoma": False, "status": st})
                row_specs.append((akt_text, ura_text, cat_text, False))
            values_to_write.append(row_vals)

        num_rows = len(values_to_write)
        end_row = start_row + num_rows - 1

        # Jika ada baris jarak (spacer), pastikan benar-benar kosong & bersih dari format/border lama
        if spacer_row is not None:
            service.spreadsheets().values().clear(
                spreadsheetId=TARGET_SPREADSHEET_ID,
                range=f"'{ALLOWED_SHEET_NAME}'!A{spacer_row}:J{spacer_row}",
            ).execute()

        # Tulis data sebagai RAW agar string tanggal dan dropdown tetap presisi
        service.spreadsheets().values().update(
            spreadsheetId=TARGET_SPREADSHEET_ID,
            range=f"'{ALLOWED_SHEET_NAME}'!A{start_row}:J{end_row}",
            valueInputOption="RAW",
            body={"values": values_to_write},
        ).execute()

        # Bangun batchUpdate formatting persis seperti template RKH GST Denpasar
        requests_batch: List[Dict[str, Any]] = []
        borders = _cell_border()

        if spacer_row is not None:
            spacer_range = {
                "sheetId": sheet_id,
                "startRowIndex": spacer_row - 1,
                "endRowIndex": spacer_row,
                "startColumnIndex": 0,
                "endColumnIndex": 10,
            }
            requests_batch.extend([
                {"unmergeCells": {"range": spacer_range}},
                {
                    "repeatCell": {
                        "range": spacer_range,
                        "cell": {},
                        "fields": "userEnteredFormat(backgroundColor,borders)",
                    }
                },
                {
                    "setDataValidation": {
                        "range": spacer_range,
                        "rule": None,
                    }
                },
            ])

        # 1. Base styling seluruh baris baru (font Arial 10, tengah vertikal, border)
        requests_batch.append({
            "repeatCell": {
                "range": {
                    "sheetId": sheet_id,
                    "startRowIndex": start_row - 1,
                    "endRowIndex": end_row,
                    "startColumnIndex": 0,
                    "endColumnIndex": 10,
                },
                "cell": {
                    "userEnteredFormat": {
                        "backgroundColor": _hex_to_rgb("#ffffff"),
                        "verticalAlignment": "MIDDLE",
                        "textFormat": {"fontFamily": "Arial", "fontSize": 10, "bold": False, "foregroundColor": _hex_to_rgb("#000000")},
                        "borders": borders,
                    }
                },
                "fields": "userEnteredFormat(backgroundColor,verticalAlignment,textFormat,borders)",
            }
        })

        # 2. Horizontal alignment & wrap per kolom
        center_cols = [0, 1, 2, 5, 6, 7, 8]
        for col_idx in center_cols:
            requests_batch.append({
                "repeatCell": {
                    "range": {
                        "sheetId": sheet_id,
                        "startRowIndex": start_row - 1,
                        "endRowIndex": end_row,
                        "startColumnIndex": col_idx,
                        "endColumnIndex": col_idx + 1,
                    },
                    "cell": {"userEnteredFormat": {"horizontalAlignment": "CENTER"}},
                    "fields": "userEnteredFormat.horizontalAlignment",
                }
            })

        for col_idx in [3, 4, 9]:
            requests_batch.append({
                "repeatCell": {
                    "range": {
                        "sheetId": sheet_id,
                        "startRowIndex": start_row - 1,
                        "endRowIndex": end_row,
                        "startColumnIndex": col_idx,
                        "endColumnIndex": col_idx + 1,
                    },
                    "cell": {"userEnteredFormat": {"horizontalAlignment": "LEFT", "wrapStrategy": "WRAP"}},
                    "fields": "userEnteredFormat(horizontalAlignment,wrapStrategy)",
                }
            })

        # 3. Styling per baris (ISOMA abu-abu vs Status warna + dropdown)
        for i, norm in enumerate(normalized_items):
            r_idx = (start_row - 1) + i
            if norm["isIsoma"]:
                requests_batch.append({
                    "repeatCell": {
                        "range": {
                            "sheetId": sheet_id,
                            "startRowIndex": r_idx,
                            "endRowIndex": r_idx + 1,
                            "startColumnIndex": 3,
                            "endColumnIndex": 10,
                        },
                        "cell": {"userEnteredFormat": {"backgroundColor": _hex_to_rgb("#bfbfbf")}},
                        "fields": "userEnteredFormat.backgroundColor",
                    }
                })
                requests_batch.append({
                    "setDataValidation": {
                        "range": {
                            "sheetId": sheet_id,
                            "startRowIndex": r_idx,
                            "endRowIndex": r_idx + 1,
                            "startColumnIndex": 8,
                            "endColumnIndex": 9,
                        },
                        "rule": None,
                    }
                })
            else:
                if has_template_validation:
                    requests_batch.append({
                        "copyPaste": {
                            "source": {
                                "sheetId": sheet_id,
                                "startRowIndex": 2,
                                "endRowIndex": 3,
                                "startColumnIndex": 8,
                                "endColumnIndex": 9,
                            },
                            "destination": {
                                "sheetId": sheet_id,
                                "startRowIndex": r_idx,
                                "endRowIndex": r_idx + 1,
                                "startColumnIndex": 8,
                                "endColumnIndex": 9,
                            },
                            "pasteType": "PASTE_DATA_VALIDATION",
                            "pasteOrientation": "NORMAL",
                        }
                    })
                    if not template_uses_chip:
                        bg_hex, fg_hex = _status_style(norm["status"])
                        requests_batch.append({
                            "repeatCell": {
                                "range": {
                                    "sheetId": sheet_id,
                                    "startRowIndex": r_idx,
                                    "endRowIndex": r_idx + 1,
                                    "startColumnIndex": 8,
                                    "endColumnIndex": 9,
                                },
                                "cell": {
                                    "userEnteredFormat": {
                                        "backgroundColor": _hex_to_rgb(bg_hex),
                                        "textFormat": {"bold": True, "foregroundColor": _hex_to_rgb(fg_hex)},
                                    }
                                },
                                "fields": "userEnteredFormat(backgroundColor,textFormat)",
                            }
                        })
                else:
                    bg_hex, fg_hex = _status_style(norm["status"])
                    requests_batch.append({
                        "repeatCell": {
                            "range": {
                                "sheetId": sheet_id,
                                "startRowIndex": r_idx,
                                "endRowIndex": r_idx + 1,
                                "startColumnIndex": 8,
                                "endColumnIndex": 9,
                            },
                            "cell": {
                                "userEnteredFormat": {
                                    "backgroundColor": _hex_to_rgb(bg_hex),
                                    "textFormat": {"bold": True, "foregroundColor": _hex_to_rgb(fg_hex)},
                                }
                            },
                            "fields": "userEnteredFormat(backgroundColor,textFormat)",
                        }
                    })
                    requests_batch.append({
                        "setDataValidation": {
                            "range": {
                                "sheetId": sheet_id,
                                "startRowIndex": r_idx,
                                "endRowIndex": r_idx + 1,
                                "startColumnIndex": 8,
                                "endColumnIndex": 9,
                            },
                            "rule": {
                                "condition": {
                                    "type": "ONE_OF_LIST",
                                    "values": [
                                        {"userEnteredValue": "Done"},
                                        {"userEnteredValue": "In Progress"},
                                        {"userEnteredValue": "Pending"},
                                    ],
                                },
                                "showCustomUi": True,
                                "strict": False,
                            },
                        }
                    })

        # 4. Merge kolom Tanggal (B) & warna biru lembut #9bc2e6
        merge_start = start_row
        merge_end = end_row
        if mode == "append" and existing_same_date:
            min_ex = existing_same_date[0]
            max_ex = existing_same_date[-1]
            if max_ex == start_row - 1 and (max_ex - min_ex + 1) == len(existing_same_date):
                merge_start = min_ex
                # Bersihkan isi kolom B selain sel paling atas sebelum merge ulang
                service.spreadsheets().values().clear(
                    spreadsheetId=TARGET_SPREADSHEET_ID,
                    range=f"'{ALLOWED_SHEET_NAME}'!B{merge_start + 1}:B{merge_end}",
                ).execute()

        requests_batch.append({
            "unmergeCells": {
                "range": {
                    "sheetId": sheet_id,
                    "startRowIndex": merge_start - 1,
                    "endRowIndex": merge_end,
                    "startColumnIndex": 1,
                    "endColumnIndex": 2,
                }
            }
        })
        if merge_end > merge_start:
            requests_batch.append({
                "mergeCells": {
                    "range": {
                        "sheetId": sheet_id,
                        "startRowIndex": merge_start - 1,
                        "endRowIndex": merge_end,
                        "startColumnIndex": 1,
                        "endColumnIndex": 2,
                    },
                    "mergeType": "MERGE_ALL",
                }
            })

        requests_batch.append({
            "repeatCell": {
                "range": {
                    "sheetId": sheet_id,
                    "startRowIndex": merge_start - 1,
                    "endRowIndex": merge_end,
                    "startColumnIndex": 1,
                    "endColumnIndex": 2,
                },
                "cell": {
                    "userEnteredFormat": {
                        "backgroundColor": _hex_to_rgb("#9bc2e6"),
                        "horizontalAlignment": "CENTER",
                        "verticalAlignment": "MIDDLE",
                        "numberFormat": {"type": "TEXT", "pattern": "@"},
                        "borders": borders,
                    }
                },
                "fields": "userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,numberFormat,borders)",
            }
        })

        # 5. Auto-fit tinggi baris agar teks panjang / multi-baris di Aktivitas, Uraian, & Catatan terlihat utuh
        requests_batch.append({
            "autoResizeDimensions": {
                "dimensions": {
                    "sheetId": sheet_id,
                    "dimension": "ROWS",
                    "startIndex": start_row - 1,
                    "endIndex": end_row,
                }
            }
        })

        service.spreadsheets().batchUpdate(
            spreadsheetId=TARGET_SPREADSHEET_ID,
            body={"requests": requests_batch},
        ).execute()

        _ensure_min_row_heights(service, sheet_id, start_row, row_specs)

        return {
            "ok": True,
            "sheetName": ALLOWED_SHEET_NAME,
            "tanggal": clean_tanggal,
            "mode": mode,
            "savedCount": num_rows,
            "startRow": start_row,
            "endRow": end_row,
            "via": "oauth_direct",
        }


def update_row_status(row_number: int, status: str, realisasi: Optional[str] = None, catatan: Optional[str] = None) -> Dict[str, Any]:
    creds = _get_credentials_or_none()
    if not creds:
        payload: Dict[str, Any] = {"rowNumber": row_number, "status": status}
        if realisasi is not None:
            payload["realisasi"] = realisasi
        if catatan is not None:
            payload["catatan"] = catatan
        return _apps_script_fallback_post("updateStatus", payload)

    if row_number <= HEADER_ROWS:
        raise RuntimeError(f"Nomor baris tidak valid: {row_number}")

    st = _normalize_status(status)
    real_val = (
        _sanitize_text(realisasi, 60)
        if realisasi is not None
        else ("Selesai" if st == "Done" else ("Proses" if st == "In Progress" else "Belum"))
    )

    with _WRITE_LOCK:
        service = _build_service(creds)
        sheet_id = _get_jovan_sheet_id(service)
        has_tpl, uses_chip, progress_label = _inspect_status_template(service)
        sheet_st = progress_label if st == "In Progress" else st

        service.spreadsheets().values().update(
            spreadsheetId=TARGET_SPREADSHEET_ID,
            range=f"'{ALLOWED_SHEET_NAME}'!H{row_number}:I{row_number}",
            valueInputOption="RAW",
            body={"values": [[real_val, sheet_st]]},
        ).execute()

        if catatan is not None:
            clean_catatan = _sanitize_text(catatan, 1000, preserve_newlines=True)
            service.spreadsheets().values().update(
                spreadsheetId=TARGET_SPREADSHEET_ID,
                range=f"'{ALLOWED_SHEET_NAME}'!J{row_number}",
                valueInputOption="RAW",
                body={"values": [[clean_catatan]]},
            ).execute()
            service.spreadsheets().batchUpdate(
                spreadsheetId=TARGET_SPREADSHEET_ID,
                body={
                    "requests": [
                        {
                            "repeatCell": {
                                "range": {
                                    "sheetId": sheet_id,
                                    "startRowIndex": row_number - 1,
                                    "endRowIndex": row_number,
                                    "startColumnIndex": 9,
                                    "endColumnIndex": 10,
                                },
                                "cell": {"userEnteredFormat": {"horizontalAlignment": "LEFT", "wrapStrategy": "WRAP"}},
                                "fields": "userEnteredFormat(horizontalAlignment,wrapStrategy)",
                            }
                        },
                        {
                            "autoResizeDimensions": {
                                "dimensions": {
                                    "sheetId": sheet_id,
                                    "dimension": "ROWS",
                                    "startIndex": row_number - 1,
                                    "endIndex": row_number,
                                }
                            }
                        },
                    ]
                },
            ).execute()
            row_res = (
                service.spreadsheets()
                .values()
                .get(
                    spreadsheetId=TARGET_SPREADSHEET_ID,
                    range=f"'{ALLOWED_SHEET_NAME}'!D{row_number}:J{row_number}",
                    valueRenderOption="FORMATTED_VALUE",
                )
                .execute()
            )
            row_vals = (row_res.get("values") or [[]])[0]
            padded_dj = row_vals + [""] * (7 - len(row_vals))
            _ensure_min_row_heights(
                service,
                sheet_id,
                row_number,
                [(str(padded_dj[0]), str(padded_dj[1]), clean_catatan, False)],
            )

        if has_tpl and uses_chip:
            service.spreadsheets().batchUpdate(
                spreadsheetId=TARGET_SPREADSHEET_ID,
                body={
                    "requests": [
                        {
                            "copyPaste": {
                                "source": {
                                    "sheetId": sheet_id,
                                    "startRowIndex": 2,
                                    "endRowIndex": 3,
                                    "startColumnIndex": 8,
                                    "endColumnIndex": 9,
                                },
                                "destination": {
                                    "sheetId": sheet_id,
                                    "startRowIndex": row_number - 1,
                                    "endRowIndex": row_number,
                                    "startColumnIndex": 8,
                                    "endColumnIndex": 9,
                                },
                                "pasteType": "PASTE_DATA_VALIDATION",
                                "pasteOrientation": "NORMAL",
                            }
                        }
                    ]
                },
            ).execute()
        else:
            bg_hex, fg_hex = _status_style(st)
            service.spreadsheets().batchUpdate(
                spreadsheetId=TARGET_SPREADSHEET_ID,
                body={
                    "requests": [
                        {
                            "repeatCell": {
                                "range": {
                                    "sheetId": sheet_id,
                                    "startRowIndex": row_number - 1,
                                    "endRowIndex": row_number,
                                    "startColumnIndex": 8,
                                    "endColumnIndex": 9,
                                },
                                "cell": {
                                    "userEnteredFormat": {
                                        "backgroundColor": _hex_to_rgb(bg_hex),
                                        "textFormat": {"bold": True, "foregroundColor": _hex_to_rgb(fg_hex)},
                                    }
                                },
                                "fields": "userEnteredFormat(backgroundColor,textFormat)",
                            }
                        }
                    ]
                },
            ).execute()

        return {"ok": True, "rowNumber": row_number, "status": sheet_st, "realisasi": real_val}


def read_shift_schedule() -> Dict[str, Any]:
    creds = _get_credentials_or_none()
    if not creds:
        return _apps_script_fallback_get("getShiftSchedule")

    service = _build_service(creds)
    try:
        meta = service.spreadsheets().get(
            spreadsheetId=SCHEDULE_SPREADSHEET_ID,
            fields="sheets(properties(title))",
        ).execute()
        first_title = meta["sheets"][0]["properties"]["title"]
        res = service.spreadsheets().values().get(
            spreadsheetId=SCHEDULE_SPREADSHEET_ID,
            range=f"'{first_title}'!A1:H20",
            valueRenderOption="FORMATTED_VALUE",
        ).execute()
        rows = res.get("values", [])
        for row in rows:
            if row and str(row[0]).strip().upper() == "JOVAN":
                padded = row + [""] * (8 - len(row))
                return {
                    "ok": True,
                    "schedule": {
                        "found": True,
                        "days": {
                            "1": str(padded[1] or "SHIFT 2").strip().upper(),
                            "2": str(padded[2] or "SHIFT 2").strip().upper(),
                            "3": str(padded[3] or "SHIFT 2").strip().upper(),
                            "4": str(padded[4] or "SHIFT 1").strip().upper(),
                            "5": str(padded[5] or "SHIFT 1").strip().upper(),
                            "6": str(padded[6] or "SHIFT 1").strip().upper(),
                            "0": str(padded[7] or "LIBUR").strip().upper(),
                        },
                    },
                }
        return {"ok": True, "schedule": {"found": False, "message": "Baris JOVAN tidak ditemukan."}}
    except Exception as err:
        return {"ok": True, "schedule": {"found": False, "message": f"Gagal membaca jadwal eksternal: {err}"}}
