"""
Penyimpanan & Mesin Pencocokan Kategori Aktivitas Berbasis Subjek (Python Backend).
Menyimpan daftar kategori aktivitas secara rapi di `activity_categories.json` agar
aktivitas yang subjeknya sama/mirip memakai kategori lama, dan yang subjeknya berbeda
otomatis membuat kategori baru yang rapi.
"""

from __future__ import annotations

import json
import re
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .config_store import BASE_DIR

CATEGORIES_FILE = BASE_DIR / "activity_categories.json"
_CAT_LOCK = threading.Lock()

# Peta perbaikan typo umum suara/ketikan
_TYPO_RULES: List[Tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bril+od\b|\brelod\b|\brilot\b", re.I), "reload"),
    (re.compile(r"\bkouta\b|\bkuwota\b", re.I), "kuota"),
    (re.compile(r"\bpencambuatan\b|\bpencambutan\b", re.I), "pencabutan"),
    (re.compile(r"\bmemlakukan\b|\bmelakukann\b|\bmelakukn\b", re.I), "melakukan"),
    (re.compile(r"\bmengcek\b|\bmengecekk\b", re.I), "mengecek"),
    (re.compile(r"\bdisimbank\b", re.I), "di simbank"),
    (re.compile(r"\bdisheet\b", re.I), "di sheet"),
    (re.compile(r"\bsim\s*card\b|\bsimkat\b", re.I), "simcard"),
    (re.compile(r"\bsim\s*bank\b|\bsimben\b", re.I), "simbank"),
    (re.compile(r"\btop\s*ap\b|\btopup\b", re.I), "top up"),
    (re.compile(r"\bngopek\b|\bmengopek\b", re.I), "mengopek"),
    (re.compile(r"\b(?<!bms\.)u\s*cloud\s*link\b|\byuklodlink\b", re.I), "uCloudlink"),
    (re.compile(r"\bandetected\b|\bantidetected\b", re.I), "undetected"),
]

# Daftar kategori awal yang bersih dari operasional Jovan (GST Denpasar)
DEFAULT_STARTER_CATEGORIES: List[Dict[str, Any]] = [
    {
        "id": "cat-kopekin-box-simcard",
        "name": "Kopekin box simcard",
        "keywords": ["kopek", "mengopek", "box", "simcard"],
        "source": "default",
    },
    {
        "id": "cat-menyiapkan-list-top-up",
        "name": "Menyiapkan list top up",
        "keywords": ["siapkan", "list", "daftar", "top up"],
        "source": "default",
    },
    {
        "id": "cat-cek-stok-top-up-box",
        "name": "Cek stok & top up box",
        "keywords": ["cek", "stok", "top up", "box", "simcard"],
        "source": "default",
    },
    {
        "id": "cat-pengecekan-kuota-simbank",
        "name": "Pengecekan kuota simbank",
        "keywords": ["cek", "pengecekan", "kuota", "simbank", "burn"],
        "source": "default",
    },
    {
        "id": "cat-pencabutan-simcard",
        "name": "Pencabutan simcard",
        "keywords": ["cabut", "mencabut", "pencabutan", "unmounting", "simcard", "kartu"],
        "source": "default",
    },
    {
        "id": "cat-pemasangan-simcard",
        "name": "Pemasangan simcard",
        "keywords": ["pasang", "memasang", "pemasangan", "mounting", "simcard", "kartu"],
        "source": "default",
    },
    {
        "id": "cat-cek-kesesuaian-simbank-sheet",
        "name": "Cek kesesuaian simbank & sheet",
        "keywords": ["sesuai", "kesesuaian", "cocok", "cross-check", "simbank", "sheet"],
        "source": "default",
    },
    {
        "id": "cat-registrasi-simcard",
        "name": "Registrasi simcard",
        "keywords": ["registrasi", "meregistrasi", "daftar", "simcard", "kartu"],
        "source": "default",
    },
    {
        "id": "cat-sortir-simcard-cangkang",
        "name": "Sortir simcard ke cangkang",
        "keywords": ["sortir", "menyortir", "cangkang", "iccid", "msisdn"],
        "source": "default",
    },
    {
        "id": "cat-monitoring-ucloudlink-bms",
        "name": "Monitoring uCloudlink BMS",
        "keywords": ["monitoring", "memantau", "pantau", "bms", "ucloudlink"],
        "source": "default",
    },
    {
        "id": "cat-troubleshooting-chip-undetected",
        "name": "Troubleshooting chip undetected",
        "keywords": ["troubleshoot", "undetected", "error", "kuningan", "contact cleaner"],
        "source": "default",
    },
    {
        "id": "cat-perawatan-5r-ruang-simbank",
        "name": "Perawatan & 5R ruang simbank",
        "keywords": ["5r", "bersihkan", "kebersihan", "perawatan", "ruang", "simbank"],
        "source": "default",
    },
    {
        "id": "cat-handover-shift",
        "name": "Handover shift",
        "keywords": ["handover", "serah terima", "shift"],
        "source": "default",
    },
    {
        "id": "cat-rekap-laporan-harian",
        "name": "Rekap laporan harian",
        "keywords": ["rekap", "laporan", "harian", "rkh"],
        "source": "default",
    },
]

_ACTION_MAP: Dict[str, str] = {
    "pasang": "pasang",
    "memasang": "pasang",
    "pemasangan": "pasang",
    "dipasang": "pasang",
    "mounting": "pasang",
    "instal": "pasang",
    "instalasi": "pasang",
    "menginstal": "pasang",
    "install": "pasang",
    "cabut": "cabut",
    "mencabut": "cabut",
    "pencabutan": "cabut",
    "dicabut": "cabut",
    "unmounting": "cabut",
    "cek": "cek",
    "mengecek": "cek",
    "pengecekan": "cek",
    "dicek": "cek",
    "periksa": "cek",
    "memeriksa": "cek",
    "pemeriksaan": "cek",
    "validasi": "cek",
    "sesuai": "crosscheck",
    "kesesuaian": "crosscheck",
    "cocok": "crosscheck",
    "mencocokkan": "crosscheck",
    "pencocokan": "crosscheck",
    "crosscheck": "crosscheck",
    "cross": "crosscheck",
    "rekonsiliasi": "crosscheck",
    "registrasi": "registrasi",
    "meregistrasi": "registrasi",
    "register": "registrasi",
    "kopek": "kopek",
    "mengopek": "kopek",
    "kopekin": "kopek",
    "siap": "siapkan",
    "siapin": "siapkan",
    "menyiapkan": "siapkan",
    "penyiapan": "siapkan",
    "buat": "siapkan",
    "membuat": "siapkan",
    "pembuatan": "siapkan",
    "bikin": "siapkan",
    "topup": "topup",
    "sortir": "sortir",
    "menyortir": "sortir",
    "penyortiran": "sortir",
    "data": "data",
    "mendata": "data",
    "pendataan": "data",
    "input": "data",
    "menginput": "data",
    "monitoring": "monitoring",
    "pantau": "monitoring",
    "memantau": "monitoring",
    "pemantauan": "monitoring",
    "troubleshoot": "troubleshoot",
    "troubleshooting": "troubleshoot",
    "perbaiki": "troubleshoot",
    "memperbaiki": "troubleshoot",
    "perbaikan": "troubleshoot",
    "bersih": "perawatan",
    "bersihkan": "perawatan",
    "membersihkan": "perawatan",
    "pembersihan": "perawatan",
    "perawatan": "perawatan",
    "rawat": "perawatan",
    "rapikan": "perawatan",
    "merapikan": "perawatan",
    "penataan": "perawatan",
    "5r": "perawatan",
    "handover": "handover",
    "serah": "handover",
    "rekap": "rekap",
    "merekap": "rekap",
    "pindah": "pindah",
    "memindahkan": "pindah",
    "pemindahan": "pindah",
    "ganti": "ganti",
    "mengganti": "ganti",
    "penggantian": "ganti",
    "uji": "uji",
    "menguji": "uji",
    "pengujian": "uji",
    "tes": "uji",
    "mengetes": "uji",
    "kirim": "kirim",
    "mengirim": "kirim",
    "pengiriman": "kirim",
    "packing": "kirim",
    "rapat": "rapat",
    "meeting": "rapat",
    "briefing": "rapat",
    "koordinasi": "rapat",
}

_STOPWORDS = {
    "di", "ke", "dari", "pada", "untuk", "buat", "agar", "supaya", "karena",
    "sehingga", "biar", "yang", "dan", "atau", "serta", "dengan", "oleh",
    "sebagai", "dalam", "tentang", "apakah", "sudah", "telah", "sedang",
    "akan", "bisa", "dapat", "masih", "lagi", "juga", "pun", "nya", "itu",
    "ini", "ulang", "kembali", "melakukan", "membantu", "bantu", "secara",
    "bali", "rak", "slot", "nomor", "bagian", "area", "unit", "total",
    "terpasang", "dipakai", "digunakan", "jika", "kalau", "bila", "saat",
    "sembari", "sambil", "menunggu", "reload", "hari", "harian",
    "pagi", "siang", "sore", "malam", "paginya", "siangnya", "sorenya", "malamnya",
}

_OBJECT_SYNONYMS = {
    "kartu": "simcard",
    "simkat": "simcard",
    "sim": "simcard",
    "ucloudlink": "bms",
    "daftar": "list",
}

_WEAK_TITLE_RE = re.compile(
    r"^(?:aktivitas|aktivitas harian|kegiatan|pekerjaan|tugas|melakukan pekerjaan|pekerjaan harian|"
    r"setelah\s+melakukan.*|sesudah\s+melakukan.*|habis\s+melakukan.*)$",
    re.I,
)


def _now_iso() -> str:
    return datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")


def _fix_typos(text: str) -> str:
    out = str(text or "").strip()
    for pat, rep in _TYPO_RULES:
        out = pat.sub(rep, out)
    return re.sub(r"\s+", " ", out).strip()


def _strip_temporal_lead_in(text: str) -> str:
    out = str(text or "").strip()
    out = re.sub(
        r"^(?:(?:setelah|sesudah|habis)\s+(?:melakukan|selesai|istirahat|isoma)\s+"
        r"(?:pemasangan|pencabutan|pengecekan|top\s*up|registrasi|sortir|kopek|pekerjaan|isoma)?\s*,?\s*)",
        "",
        out,
        flags=re.I,
    )
    out = re.sub(
        r"^(?:(?:lalu|terus|kemudian|habis itu|setelah itu|sesudah itu|selanjutnya|berikutnya|dan terakhir)\b[\s,]*)+",
        "",
        out,
        flags=re.I,
    )
    out = re.sub(
        r"^(?:(?:tadi|pada|di|dari)\s+)?(?:pagi|siang|sore|malam)(?:nya|\s+ini)?(?:\s+(?:saya|aku))?\b[\s,]*",
        "",
        out,
        flags=re.I,
    )
    return out.strip()


def _strip_incidental_details(text: str) -> str:
    out = _fix_typos(_strip_temporal_lead_in(text))
    out = re.sub(r"\([^)]*\)", " ", out)
    out = re.sub(r"\bB\d[A-Z0-9]{4,}\b", " ", out, flags=re.I)
    out = re.sub(r"\brak\s*\d+(?:\s*bali)?\b", " ", out, flags=re.I)
    out = re.sub(r"\b\d+\s*-\s*\d+\b", " ", out)
    out = re.sub(r"\b\d+\s*(?:GB|MB|KB)\b", " ", out, flags=re.I)
    out = re.sub(r"\s+\b(?:agar|supaya|karena|sehingga|biar|sembari|sambil|untuk\s+dipakai|untuk\s+digunakan)\b.*$", "", out, flags=re.I)
    return re.sub(r"\s+", " ", out).strip()


def extract_subject_profile(text: str) -> Dict[str, Any]:
    """Mengekstrak subjek inti aktivitas: { actions: set, objects: set, tokens: list, subjectKey: str }."""
    cleaned = _strip_incidental_details(text).lower()
    cleaned = re.sub(r"\btop\s+up\b", "topup", cleaned)
    cleaned = re.sub(r"\bcross[\s-]+check\b", "crosscheck", cleaned)
    cleaned = re.sub(r"\bserah\s+terima\b", "handover", cleaned)
    cleaned = re.sub(r"[^a-z0-9\s]", " ", cleaned)

    actions: set[str] = set()
    objects: set[str] = set()

    for raw_tok in cleaned.split():
        if not raw_tok or raw_tok.isdigit():
            continue
        if raw_tok in _ACTION_MAP:
            act = _ACTION_MAP[raw_tok]
            actions.add(act)
            if act in {"topup", "crosscheck", "handover"}:
                objects.add(act)
            continue
        if raw_tok in _STOPWORDS:
            continue
        norm_obj = _OBJECT_SYNONYMS.get(raw_tok, raw_tok)
        if norm_obj not in _STOPWORDS and len(norm_obj) >= 2:
            objects.add(norm_obj)

    # Jika ada 'chip' bersama 'undetected'/'kuningan', pertahankan 'chip'; jika umum, anggap dekat simcard
    if "chip" in objects and "undetected" not in objects and "kuningan" not in objects:
        objects.discard("chip")
        objects.add("simcard")

    # Dalam kalimat "memasang/mencabut simcard di simbank", simcard adalah objek subjek utama (bukan simbank)
    if ("pasang" in actions or "cabut" in actions) and "simcard" in objects and "simbank" in objects and "kuota" not in objects:
        objects.discard("simbank")

    ordered = sorted(actions) + sorted(objects - actions)
    return {
        "actions": actions,
        "objects": objects,
        "all_tokens": actions | objects,
        "subjectKey": " ".join(ordered),
    }


def _score_profiles(inp: Dict[str, Any], cat: Dict[str, Any]) -> float:
    inp_act: set[str] = inp["actions"]
    cat_act: set[str] = cat["actions"]
    inp_obj: set[str] = inp["objects"]
    cat_obj: set[str] = cat["objects"]

    if not inp["all_tokens"] or not cat["all_tokens"]:
        return 0.0

    # Guard ketat: jika kedua pihak punya aksi yang jelas tapi tidak beririsan sama sekali -> beda subjek
    if inp_act and cat_act:
        act_inter = inp_act & cat_act
        # Cek kesesuaian & cek kuota: 'cek' cocok dengan 'crosscheck' hanya jika objeknya juga cocok
        compatible_cross = (
            ("cek" in inp_act and "crosscheck" in cat_act)
            or ("crosscheck" in inp_act and "cek" in cat_act)
        )
        if not act_inter and not compatible_cross:
            return 0.0

    # Guard: jika objek inti berbeda tegas (mis. 'kuota' vs 'stok', 'box' vs 'list', 'cangkang' vs 'simbank')
    if inp_obj and cat_obj:
        obj_inter = inp_obj & cat_obj
        if not obj_inter:
            return 0.0
        obj_union = inp_obj | cat_obj
        obj_jaccard = len(obj_inter) / len(obj_union)
        obj_containment = len(obj_inter) / min(len(inp_obj), len(cat_obj))
    else:
        obj_jaccard = 0.0
        obj_containment = 0.0

    if inp_act and cat_act:
        act_inter = inp_act & cat_act
        act_union = inp_act | cat_act
        act_score = len(act_inter) / len(act_union)
        if not act_inter and (("cek" in inp_act and "crosscheck" in cat_act) or ("crosscheck" in inp_act and "cek" in cat_act)):
            act_score = 0.65
    elif not inp_act and not cat_act:
        act_score = 0.75
    else:
        act_score = 0.35

    # Bobot: objek & aksi seimbang, plus bonus bila subjectKey sama persis
    if inp["subjectKey"] == cat["subjectKey"]:
        return 1.0

    return (0.45 * act_score) + (0.40 * obj_jaccard) + (0.15 * obj_containment)


def clean_category_name(raw_name: str, fallback_uraian: str = "") -> str:
    """Membersihkan nama kategori baru agar fokus pada subjek (2-5 kata, bebas frasa sambung/rak)."""
    candidate = _strip_incidental_details(raw_name)
    words = [w for w in candidate.split() if w]
    trailing_stop = {"di", "ke", "dari", "pada", "untuk", "yang", "dan", "atau", "dengan", "rak", "area"}
    while len(words) > 2 and words[-1].lower().strip(".,;:") in trailing_stop:
        words.pop()

    cleaned = " ".join(words).strip(".,;: ")
    if not cleaned or _WEAK_TITLE_RE.match(cleaned):
        alt = _strip_incidental_details(fallback_uraian)
        alt_words = [w for w in alt.split() if w][:5]
        while len(alt_words) > 2 and alt_words[-1].lower().strip(".,;:") in trailing_stop:
            alt_words.pop()
        cleaned = " ".join(alt_words).strip(".,;: ")

    if not cleaned:
        return "Aktivitas operasional"
    return cleaned[0].upper() + cleaned[1:]


def _build_category_record(name: str, source: str = "auto", keywords: Optional[List[str]] = None, usage_count: int = 1, cat_id: Optional[str] = None) -> Dict[str, Any]:
    clean_name = clean_category_name(name)
    prof = extract_subject_profile(clean_name)
    kw = list(dict.fromkeys([*(keywords or []), *sorted(prof["all_tokens"])]))
    return {
        "id": cat_id or f"cat-{uuid.uuid4().hex[:10]}",
        "name": clean_name,
        "subject": prof["subjectKey"] or clean_name.lower(),
        "keywords": kw,
        "usageCount": max(0, int(usage_count)),
        "lastUsedAt": _now_iso(),
        "source": source,
    }


def _ensure_store_unlocked() -> Dict[str, Any]:
    if CATEGORIES_FILE.exists():
        try:
            data = json.loads(CATEGORIES_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("categories"), list):
                return data
        except Exception:
            pass

    starter = [
        _build_category_record(
            item["name"],
            source=item.get("source", "default"),
            keywords=item.get("keywords"),
            usage_count=0,
            cat_id=item["id"],
        )
        for item in DEFAULT_STARTER_CATEGORIES
    ]
    payload = {"version": 1, "updatedAt": _now_iso(), "categories": starter}
    CATEGORIES_FILE.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    return payload


def _save_store_unlocked(data: Dict[str, Any]) -> None:
    data["updatedAt"] = _now_iso()
    CATEGORIES_FILE.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def load_categories() -> List[Dict[str, Any]]:
    with _CAT_LOCK:
        data = _ensure_store_unlocked()
        return list(data.get("categories", []))


def match_category_by_subject(raw_aktivitas: str, uraian: str = "", categories: Optional[List[Dict[str, Any]]] = None) -> Tuple[Optional[Dict[str, Any]], float]:
    cats = categories if categories is not None else load_categories()
    raw_clean = _fix_typos(raw_aktivitas).strip()
    raw_lower = raw_clean.lower()

    # 1. Cek persis nama kategori
    for cat in cats:
        if cat["name"].strip().lower() == raw_lower:
            return cat, 1.0

    # 2. Ekstrak subjek dari aktivitas & uraian
    is_weak = not raw_clean or bool(_WEAK_TITLE_RE.match(raw_clean))
    prof_title = extract_subject_profile(raw_clean)
    prof_uraian = extract_subject_profile(uraian) if uraian else {"actions": set(), "objects": set(), "all_tokens": set(), "subjectKey": ""}

    # Fokus pada subjek utama: jika judul lemah pakai uraian; jika tidak gabungkan judul + uraian secara cerdas
    if is_weak:
        target_prof = prof_uraian
    elif prof_title["actions"] and prof_title["objects"]:
        target_prof = prof_title
    else:
        target_prof = {
            "actions": prof_title["actions"] or prof_uraian["actions"],
            "objects": prof_title["objects"] | prof_uraian["objects"],
            "all_tokens": prof_title["all_tokens"] | prof_uraian["all_tokens"],
            "subjectKey": " ".join(sorted(prof_title["actions"] | prof_uraian["actions"]) + sorted((prof_title["objects"] | prof_uraian["objects"]) - (prof_title["actions"] | prof_uraian["actions"]))),
        }

    best_cat: Optional[Dict[str, Any]] = None
    best_score = 0.0
    for cat in cats:
        cat_prof = extract_subject_profile(cat["name"])
        score = _score_profiles(target_prof, cat_prof)
        # Cek juga kecocokan terhadap uraian langsung bila judul agak ambigu
        if not is_weak and uraian:
            score_u = _score_profiles(prof_uraian, cat_prof)
            if score_u > score and (not prof_title["actions"] or not cat_prof["actions"] or (prof_title["actions"] & cat_prof["actions"])):
                score = score_u
        if score > best_score:
            best_score = score
            best_cat = cat

    if best_cat and best_score >= 0.72:
        return best_cat, best_score
    return None, best_score


def resolve_and_save_items(items: List[Dict[str, Any]], source: str = "ai") -> List[Dict[str, Any]]:
    """Mencocokkan item ke kategori lama berdasarkan subjek, atau membuat & menyimpan kategori baru jika berbeda."""
    if not items:
        return items

    with _CAT_LOCK:
        store = _ensure_store_unlocked()
        cats: List[Dict[str, Any]] = store["categories"]
        changed = False
        resolved: List[Dict[str, Any]] = []

        for item in items:
            if item.get("isIsoma"):
                resolved.append(item)
                continue

            raw_akt = str(item.get("aktivitas") or "").strip()
            uraian = str(item.get("uraian") or "").strip()
            matched, _score = match_category_by_subject(raw_akt, uraian, cats)

            next_item = dict(item)
            if matched:
                next_item["aktivitas"] = matched["name"]
                next_item["categoryId"] = matched["id"]
                next_item["categoryStatus"] = "existing"
                matched["usageCount"] = int(matched.get("usageCount", 0)) + 1
                matched["lastUsedAt"] = _now_iso()
                changed = True
            else:
                new_name = clean_category_name(raw_akt, uraian)
                new_cat = _build_category_record(new_name, source=source, usage_count=1)
                cats.append(new_cat)
                next_item["aktivitas"] = new_cat["name"]
                next_item["categoryId"] = new_cat["id"]
                next_item["categoryStatus"] = "new"
                changed = True

            resolved.append(next_item)

        if changed:
            _save_store_unlocked(store)
        return resolved


def upsert_category(name: str, keywords: Optional[List[str]] = None, source: str = "user", increment_usage: bool = False) -> Dict[str, Any]:
    clean_name = clean_category_name(name)
    with _CAT_LOCK:
        store = _ensure_store_unlocked()
        cats: List[Dict[str, Any]] = store["categories"]
        for cat in cats:
            if cat["name"].strip().lower() == clean_name.lower():
                if keywords:
                    cat["keywords"] = list(dict.fromkeys([*cat.get("keywords", []), *keywords]))
                if increment_usage:
                    cat["usageCount"] = int(cat.get("usageCount", 0)) + 1
                cat["lastUsedAt"] = _now_iso()
                _save_store_unlocked(store)
                return {"category": cat, "created": False}

        new_cat = _build_category_record(clean_name, source=source, keywords=keywords, usage_count=1 if increment_usage else 0)
        cats.append(new_cat)
        _save_store_unlocked(store)
        return {"category": new_cat, "created": True}


def register_batch(names_or_items: List[Any], source: str = "sheet") -> Dict[str, Any]:
    created_count = 0
    updated_count = 0
    with _CAT_LOCK:
        store = _ensure_store_unlocked()
        cats: List[Dict[str, Any]] = store["categories"]

        for entry in names_or_items:
            if isinstance(entry, dict):
                if entry.get("isIsoma"):
                    continue
                raw_name = str(entry.get("aktivitas") or entry.get("name") or "").strip()
                uraian = str(entry.get("uraian") or "").strip()
            else:
                raw_name = str(entry or "").strip()
                uraian = ""

            if not raw_name or raw_name.upper() == "ISOMA":
                continue

            matched, _ = match_category_by_subject(raw_name, uraian, cats)
            if matched:
                matched["usageCount"] = int(matched.get("usageCount", 0)) + 1
                matched["lastUsedAt"] = _now_iso()
                updated_count += 1
            else:
                clean_name = clean_category_name(raw_name, uraian)
                if clean_name and not _WEAK_TITLE_RE.match(clean_name):
                    cats.append(_build_category_record(clean_name, source=source, usage_count=1))
                    created_count += 1

        _save_store_unlocked(store)
        return {"ok": True, "createdCount": created_count, "updatedCount": updated_count, "categories": cats}


def update_category(cat_id: str, name: str, keywords: Optional[List[str]] = None) -> Dict[str, Any]:
    clean_name = clean_category_name(name)
    with _CAT_LOCK:
        store = _ensure_store_unlocked()
        cats: List[Dict[str, Any]] = store["categories"]
        for cat in cats:
            if cat["id"] == cat_id:
                prof = extract_subject_profile(clean_name)
                cat["name"] = clean_name
                cat["subject"] = prof["subjectKey"] or clean_name.lower()
                if keywords is not None:
                    cat["keywords"] = list(dict.fromkeys([k.strip().lower() for k in keywords if k.strip()] + sorted(prof["all_tokens"])))
                else:
                    cat["keywords"] = list(dict.fromkeys(sorted(prof["all_tokens"])))
                cat["lastUsedAt"] = _now_iso()
                _save_store_unlocked(store)
                return cat
    raise RuntimeError("Kategori tidak ditemukan.")


def delete_category(cat_id: str) -> List[Dict[str, Any]]:
    with _CAT_LOCK:
        store = _ensure_store_unlocked()
        before = len(store["categories"])
        store["categories"] = [c for c in store["categories"] if c["id"] != cat_id]
        if len(store["categories"]) == before:
            raise RuntimeError("Kategori tidak ditemukan.")
        _save_store_unlocked(store)
        return list(store["categories"])
