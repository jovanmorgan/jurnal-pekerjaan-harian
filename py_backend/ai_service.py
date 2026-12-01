"""
Layanan Gemini AI lokal (Python) untuk:
1. Merapikan catatan teks menjadi alur kerja RKH yang singkat & natural (bukan bahasa klise AI).
2. Mentranskripsi langsung rekaman suara audio dari HP (.webm / .mp4 / .ogg / .wav)
   sekaligus menyusun alur kerjanya dalam satu panggilan Gemini.
"""

from __future__ import annotations

import base64
import json
import re
from typing import Any, Dict, List

import requests

from .category_store import load_categories, resolve_and_save_items
from .config_store import load_local_config


def _clean_json_text(raw: str) -> str:
    txt = raw.strip()
    txt = re.sub(r"^```json\s*", "", txt, flags=re.IGNORECASE)
    txt = re.sub(r"```$", "", txt).strip()
    return txt


def refine_text_with_gemini(prompt: str, model_override: str = "") -> Dict[str, Any]:
    cfg = load_local_config()
    api_key = str(cfg.get("gemini_api_key") or "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY belum diisi di Pengaturan atau file .env.")

    model = (model_override or cfg.get("gemini_model") or "gemini-2.5-flash").strip()
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"

    resp = requests.post(
        url,
        json={
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.35,
                "responseMimeType": "application/json",
            },
        },
        timeout=45,
    )
    if resp.status_code < 200 or resp.status_code >= 300:
        raise RuntimeError(f"Gemini API error ({resp.status_code}): {resp.text[:300]}")

    data = resp.json()
    raw_text = (
        data.get("candidates", [{}])[0]
        .get("content", {})
        .get("parts", [{}])[0]
        .get("text", "")
    )
    if not raw_text:
        raise RuntimeError("Gemini tidak mengembalikan output teks.")

    parsed = json.loads(_clean_json_text(raw_text))
    if isinstance(parsed, list):
        items: List[Dict[str, Any]] = parsed
        refined_text = ""
    else:
        items = parsed.get("items", [])
        refined_text = str(parsed.get("refinedText") or "").strip()
    return {"ok": True, "items": items, "refinedText": refined_text, "model": model}


def transcribe_and_refine_audio(
    audio_bytes: bytes,
    mime_type: str,
    shift_info: Dict[str, Any],
    include_isoma: bool,
    default_status: str = "Done",
    slot_mode: str = "flexible",
) -> Dict[str, Any]:
    cfg = load_local_config()
    api_key = str(cfg.get("gemini_api_key") or "").strip()
    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY belum diisi. Masukkan API key Gemini Anda di tab Atur (Pengaturan) atau file .env agar rekaman audio HP bisa diproses AI."
        )

    model = (cfg.get("gemini_model") or "gemini-2.5-flash").strip()
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"

    start_dot = str(shift_info.get("start", "08:00")).replace(":", ".")
    end_dot = str(shift_info.get("end", "16:00")).replace(":", ".")
    isoma_start = str(shift_info.get("isomaStart", "12:00")).replace(":", ".")
    isoma_end = str(shift_info.get("isomaEnd", "13:00")).replace(":", ".")

    isoma_rule = (
        f'Sisipkan 1 baris ISOMA (isIsoma: true, jam: "{isoma_start}-{isoma_end}", aktivitas: "ISOMA", uraian: "", target: "ISOMA", realisasi: "", status: "", catatan: "") pada posisi jam istirahat.'
        if include_isoma
        else "Jangan sisipkan baris ISOMA."
    )

    is_shift2 = str(shift_info.get("activeType", "")).upper() == "SHIFT 2"
    seven_slots = (
        ["15.00-16.30", "16.30-17.30", "17.30-18.00", f"{isoma_start}-{isoma_end} [ISOMA]", "19.00-20.00", "20.00-21.00", "21.00-22.15", "22.15-23.00"]
        if is_shift2
        else ["08.00-10.30", "10.30-11.30", "11.30-11.50", f"{isoma_start}-{isoma_end} [ISOMA]", "13.00-13.15", "13.15-14.00", "14.00-15.40", "15.40-16.00"]
    )
    if not include_isoma:
        seven_slots = [s for s in seven_slots if "[ISOMA]" not in s]

    if slot_mode == "7_slots":
        slot_list = "\n".join(f"  {i + 1}. {s}" for i, s in enumerate(seven_slots))
        slot_instruction = (
            f"- MODE 7 SLOT WAKTU BAKU: Susun menjadi {len(seven_slots)} baris mengikuti slot jam berikut:\n{slot_list}\n"
            "- WAJIB tetap setia pada aktivitas yang diucapkan Jovan (jangan mengarang pekerjaan baru yang tidak diucapkan)."
        )
    else:
        slot_instruction = f"- Pecah setiap pekerjaan nyata yang diucapkan Jovan menjadi baris tersendiri sesuai urutan kejadian (JANGAN menambah-nambahi pekerjaan fiktif), lalu bagi jamnya secara kronologis & nyambung dalam rentang {start_dot}-{end_dot} tanpa tumpang tindih."

    categories = load_categories()
    cat_lines = "\n".join(f"  - {c['name']}" for c in categories[:60])

    instruction = f"""Dengarkan rekaman suara Jovan (PIC: Jovan, tim GST Denpasar) dalam Bahasa Indonesia, lalu:
1. Transkripsikan apa yang diucapkan menjadi poin-poin kerja penting yang rapi & bebas typo ke field "transcript".
2. Susun menjadi baris alur kerja RKH harian di field "items" dengan gaya SINGKAT, PADAT, dan NATURAL (bukan gaya kaku AI).

ATURAN KESETIAAN DATA (PALING PENTING - WAJIB DIPATUHI):
- WAJIB 100% SETIA PADA UCAPAN JOVAN: Dilarang keras mengarang aktivitas, kode rak, angka slot (0-299 / 299-700), atau detail yang TIDAK diucapkan!
- Jika Jovan menyebut beberapa rak berbeda (misal rak 3 lalu pindah ke rak 2), pertahankan masing-masing rak pada langkah yang sesuai — jangan pernah mencampur atau menukar nomor rak.
- Pertahankan angka/syarat spesifik yang diucapkan (misal > 400 GB, cross-check total simbank vs data sheet, registrasi, dll.).

DAFTAR KATEGORI AKTIVITAS TERSIMPAN (FOKUS SUBJEK):
{cat_lines}

ATURAN KATEGORI KOLOM "aktivitas" (WAJIB DIPATUHI):
- Fokus pada SUBJEK UTAMA aktivitas (tindakan inti + objek utama), TANPA kata penghubung ("Setelah melakukan..."), TANPA nomor rak/slot (detail rak/slot/kuota masuk ke kolom "uraian" & "catatan").
- Jika subjek aktivitasnya SAMA atau HAMPIR SAMA/MIRIP dengan salah satu kategori tersimpan di atas -> WAJIB PAKAI PERSIS nama kategori lama tersebut (jangan bikin variasi nama baru yang mirip!).
- Jika subjek aktivitasnya BERBEDA (belum ada yang cocok di daftar atas) -> BUAT nama kategori baru yang singkat (2-5 kata), rapi, dan jelas sesuai subjeknya agar tersimpan rapi untuk dipakai ulang nanti.

INFO SHIFT JOVAN:
- Hari & Tanggal: {shift_info.get('dayName', '')}, {shift_info.get('sheetDate', '')}
- Shift: {shift_info.get('activeType', 'SHIFT 1')} ({start_dot} - {end_dot})
- Status Default: {default_status}

REFERENSI KODE UNIT BALI (hanya tambahkan di uraian jika Jovan menyebut nomor rak tersebut):
- Rak 1 Bali = B3IDDCM006 | Rak 2 Bali = B3IDDCM007 | Rak 3 Bali = B3IDDCM008 | Rak 4 Bali = B3IDDCM010.

ATURAN PENULISAN:
- DILARANG memakai kata klise AI ("optimalisasi", "komprehensif", "kelancaran operasional", "koordinasi sinergis", "efisiensi").
- "aktivitas": Nama kategori singkat berbasis subjek (2-5 kata). DILARANG terpotong di kata sambung ("di", "yang", "untuk", "rak").
- "uraian": wajib 1 kalimat pendek yang jelas dan persis menggambarkan ucapan Jovan termasuk detail rak/slot/kuota (DILARANG sama persis dengan "aktivitas").
- Kolom "catatan": isi SINGKAT (3-8 kata) HANYA jika ada poin penting/syarat nyata dari ucapan (misal batas kuota >400 GB, cross-check sheet); jika tidak ada isi "".
{slot_instruction}
- Format jam wajib titik & strip tanpa spasi, contoh "08.00-10.30". Patuhi jam jika diucapkan oleh pembicara.
- {isoma_rule}

Keluarkan JSON valid dengan struktur:
{{
  "transcript": "1. Poin penting pertama...\n2. Poin penting kedua...",
  "items": [
    {{
      "jam": "08.00-10.30",
      "aktivitas": "judul singkat 2-6 kata",
      "uraian": "1 kalimat jelas sesuai ucapan",
      "target": "100%",
      "realisasi": "Selesai",
      "status": "{default_status}",
      "catatan": "",
      "isIsoma": false
    }}
  ]
}}"""

    clean_mime = (mime_type or "audio/webm").split(";")[0].strip()
    b64_audio = base64.b64encode(audio_bytes).decode("ascii")

    resp = requests.post(
        url,
        json={
            "contents": [
                {
                    "parts": [
                        {"text": instruction},
                        {"inline_data": {"mime_type": clean_mime, "data": b64_audio}},
                    ]
                }
            ],
            "generationConfig": {
                "temperature": 0.3,
                "responseMimeType": "application/json",
            },
        },
        timeout=60,
    )

    if resp.status_code < 200 or resp.status_code >= 300:
        raise RuntimeError(f"Gemini Audio API error ({resp.status_code}): {resp.text[:300]}")

    data = resp.json()
    raw_text = (
        data.get("candidates", [{}])[0]
        .get("content", {})
        .get("parts", [{}])[0]
        .get("text", "")
    )
    if not raw_text:
        raise RuntimeError("Gemini tidak mengembalikan transkrip audio.")

    parsed = json.loads(_clean_json_text(raw_text))
    resolved_items = resolve_and_save_items(parsed.get("items") or [], source="ai")
    return {
        "ok": True,
        "transcript": str(parsed.get("transcript") or "").strip(),
        "items": resolved_items,
        "categories": load_categories(),
        "model": model,
    }
