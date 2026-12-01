"""
RKH VoiceFlow — Local Python Server (Laptop + QR Code HP via HTTPS Lokal)
Menjalankan server FastAPI lokal tanpa Vercel dan tanpa perlu menaruh kode di Google Sheet bos.
"""

from __future__ import annotations

import asyncio
import io
import json
import os
import socket
import sys
import webbrowser
from pathlib import Path
from typing import Any, Dict, List, Optional

import qrcode
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from py_backend.ai_service import refine_text_with_gemini, transcribe_and_refine_audio
from py_backend.category_store import (
    delete_category,
    load_categories,
    register_batch,
    update_category,
    upsert_category,
)
from py_backend.config_store import (
    ALLOWED_SHEET_NAME,
    BASE_DIR,
    TARGET_SPREADSHEET_ID,
    ensure_https_cert,
    get_lan_ip,
    load_local_config,
    save_local_config,
)
from py_backend.sheets_api import (
    get_google_auth_status,
    read_entries,
    read_shift_schedule,
    run_oauth_login,
    save_entries,
    update_row_status,
)

HTTP_PORT = int(os.getenv("RKH_HTTP_PORT", "38420"))
HTTPS_PORT = int(os.getenv("RKH_HTTPS_PORT", "38443"))
ACTIVE_HTTP_PORT = HTTP_PORT
ACTIVE_HTTPS_PORT = HTTPS_PORT

app = FastAPI(title="RKH VoiceFlow Local (Jovan)", docs_url=None, redoc_url=None)


@app.middleware("http")
async def disable_static_cache(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path or ""
    if path == "/" or path.endswith((".html", ".js", ".css")) or path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
    return response


class SaveEntriesRequest(BaseModel):
    tanggal: str
    mode: str = "append"
    items: List[Dict[str, Any]]


class UpdateStatusRequest(BaseModel):
    rowNumber: int
    status: str
    realisasi: Optional[str] = None
    catatan: Optional[str] = None


class RefineAiRequest(BaseModel):
    prompt: str
    model: Optional[str] = ""


class CategoryUpsertRequest(BaseModel):
    name: str
    keywords: Optional[List[str]] = None
    source: Optional[str] = "user"
    incrementUsage: Optional[bool] = False


class CategoryBatchRequest(BaseModel):
    items: List[Any]
    source: Optional[str] = "ai"


class CategoryUpdateRequest(BaseModel):
    name: str
    keywords: Optional[List[str]] = None


class LocalSettingsRequest(BaseModel):
    gemini_api_key: Optional[str] = None
    gemini_model: Optional[str] = None
    apps_script_url: Optional[str] = None
    apps_script_token: Optional[str] = None
    shift2_isoma_start: Optional[str] = None
    shift2_isoma_end: Optional[str] = None
    schedule_days: Optional[Dict[str, str]] = None


def _hp_url() -> str:
    return f"https://{get_lan_ip()}:{ACTIVE_HTTPS_PORT}"


@app.get("/api/info")
def api_info() -> Dict[str, Any]:
    cfg = load_local_config()
    auth = get_google_auth_status()
    lan_ip = get_lan_ip()
    return {
        "ok": True,
        "localPython": True,
        "targetSpreadsheetId": TARGET_SPREADSHEET_ID,
        "targetSheet": ALLOWED_SHEET_NAME,
        "laptopUrl": f"http://127.0.0.1:{ACTIVE_HTTP_PORT}",
        "hpUrl": f"https://{lan_ip}:{ACTIVE_HTTPS_PORT}",
        "lanIp": lan_ip,
        "hasGeminiKey": bool(str(cfg.get("gemini_api_key") or "").strip()),
        "geminiModel": cfg.get("gemini_model") or "gemini-2.5-flash",
        "googleAuth": auth,
    }


@app.get("/api/qr.png")
def api_qr_png() -> Response:
    qr = qrcode.QRCode(border=2, box_size=8)
    qr.add_data(_hp_url())
    qr.make(fit=True)
    img = qr.make_image(fill_color="#0f172a", back_color="#ffffff")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return Response(content=buf.getvalue(), media_type="image/png")


@app.get("/api/settings")
def api_get_settings() -> Dict[str, Any]:
    cfg = load_local_config()
    key = str(cfg.get("gemini_api_key") or "")
    masked = f"...{key[-6:]}" if len(key) > 6 else ("(terisi)" if key else "")
    return {
        "ok": True,
        "hasGeminiKey": bool(key),
        "geminiKeyMasked": masked,
        "geminiModel": cfg.get("gemini_model") or "gemini-2.5-flash",
        "hasAppsScript": bool(cfg.get("apps_script_url") and cfg.get("apps_script_token")),
        "appsScriptUrl": cfg.get("apps_script_url") or "",
        "shift2IsomaStart": cfg.get("shift2_isoma_start") or "18:00",
        "shift2IsomaEnd": cfg.get("shift2_isoma_end") or "19:00",
        "scheduleDays": cfg.get("schedule_days") or {},
    }


@app.post("/api/settings")
def api_save_settings(req: LocalSettingsRequest) -> Dict[str, Any]:
    updates: Dict[str, Any] = {}
    if req.gemini_api_key is not None and req.gemini_api_key.strip() != "":
        updates["gemini_api_key"] = req.gemini_api_key.strip()
    if req.gemini_model is not None and req.gemini_model.strip() != "":
        updates["gemini_model"] = req.gemini_model.strip()
    if req.apps_script_url is not None:
        updates["apps_script_url"] = req.apps_script_url.strip()
    if req.apps_script_token is not None and req.apps_script_token.strip() != "":
        updates["apps_script_token"] = req.apps_script_token.strip()
    if req.shift2_isoma_start is not None:
        updates["shift2_isoma_start"] = req.shift2_isoma_start
    if req.shift2_isoma_end is not None:
        updates["shift2_isoma_end"] = req.shift2_isoma_end
    if req.schedule_days is not None:
        updates["schedule_days"] = req.schedule_days

    save_local_config(updates)
    return {"ok": True, "message": "Pengaturan lokal tersimpan di PC ini."}


@app.post("/api/google/login")
def api_google_login() -> JSONResponse:
    try:
        res = run_oauth_login()
        return JSONResponse(res)
    except Exception as err:
        return JSONResponse({"ok": False, "error": str(err)}, status_code=400)


@app.get("/api/entries")
def api_get_entries(limit: int = 80, tanggal: str = "") -> JSONResponse:
    try:
        return JSONResponse(read_entries(limit=limit, tanggal_filter=tanggal.strip()))
    except Exception as err:
        return JSONResponse({"ok": False, "error": str(err)}, status_code=400)


@app.post("/api/entries")
def api_save_entries(req: SaveEntriesRequest) -> JSONResponse:
    try:
        res = save_entries(tanggal=req.tanggal, mode=req.mode, items=req.items)
        return JSONResponse(res)
    except Exception as err:
        return JSONResponse({"ok": False, "error": str(err)}, status_code=400)


@app.post("/api/entries/status")
def api_update_status(req: UpdateStatusRequest) -> JSONResponse:
    try:
        res = update_row_status(
            row_number=req.rowNumber,
            status=req.status,
            realisasi=req.realisasi,
            catatan=req.catatan,
        )
        return JSONResponse(res)
    except Exception as err:
        return JSONResponse({"ok": False, "error": str(err)}, status_code=400)


@app.get("/api/schedule")
def api_get_schedule() -> JSONResponse:
    try:
        return JSONResponse(read_shift_schedule())
    except Exception as err:
        return JSONResponse({"ok": False, "error": str(err)}, status_code=400)


@app.post("/api/ai/refine")
def api_ai_refine(req: RefineAiRequest) -> JSONResponse:
    try:
        return JSONResponse(refine_text_with_gemini(req.prompt, req.model or ""))
    except Exception as err:
        return JSONResponse({"ok": False, "error": str(err)}, status_code=400)


@app.get("/api/categories")
def api_get_categories() -> Dict[str, Any]:
    return {"ok": True, "categories": load_categories()}


@app.post("/api/categories")
def api_upsert_category(req: CategoryUpsertRequest) -> JSONResponse:
    try:
        res = upsert_category(
            name=req.name,
            keywords=req.keywords,
            source=req.source or "user",
            increment_usage=bool(req.incrementUsage),
        )
        return JSONResponse({"ok": True, **res, "categories": load_categories()})
    except Exception as err:
        return JSONResponse({"ok": False, "error": str(err)}, status_code=400)


@app.post("/api/categories/register-batch")
def api_register_categories_batch(req: CategoryBatchRequest) -> JSONResponse:
    try:
        res = register_batch(req.items, source=req.source or "ai")
        return JSONResponse(res)
    except Exception as err:
        return JSONResponse({"ok": False, "error": str(err)}, status_code=400)


@app.post("/api/categories/sync-sheet")
def api_sync_categories_from_sheet() -> JSONResponse:
    try:
        sheet_data = read_entries(limit=300, tanggal_filter="")
        entries = sheet_data.get("entries") or []
        res = register_batch(entries, source="sheet")
        return JSONResponse(res)
    except Exception as err:
        return JSONResponse({"ok": False, "error": str(err)}, status_code=400)


@app.put("/api/categories/{cat_id}")
def api_update_category(cat_id: str, req: CategoryUpdateRequest) -> JSONResponse:
    try:
        updated = update_category(cat_id=cat_id, name=req.name, keywords=req.keywords)
        return JSONResponse({"ok": True, "category": updated, "categories": load_categories()})
    except Exception as err:
        return JSONResponse({"ok": False, "error": str(err)}, status_code=400)


@app.delete("/api/categories/{cat_id}")
def api_delete_category(cat_id: str) -> JSONResponse:
    try:
        cats = delete_category(cat_id)
        return JSONResponse({"ok": True, "categories": cats})
    except Exception as err:
        return JSONResponse({"ok": False, "error": str(err)}, status_code=400)


@app.post("/api/ai/audio")
async def api_ai_audio(
    audio: UploadFile = File(...),
    shiftInfo: str = Form(...),
    includeIsoma: str = Form("true"),
    defaultStatus: str = Form("Done"),
    slotMode: str = Form("7_slots"),
) -> JSONResponse:
    try:
        raw_bytes = await audio.read()
        if not raw_bytes:
            raise HTTPException(status_code=400, detail="File rekaman audio kosong.")
        shift_dict = json.loads(shiftInfo)
        inc_isoma = includeIsoma.lower() == "true"
        res = transcribe_and_refine_audio(
            audio_bytes=raw_bytes,
            mime_type=audio.content_type or "audio/webm",
            shift_info=shift_dict,
            include_isoma=inc_isoma,
            default_status=defaultStatus,
            slot_mode=slotMode,
        )
        return JSONResponse(res)
    except Exception as err:
        return JSONResponse({"ok": False, "error": str(err)}, status_code=400)


# Static files frontend (CSS, JS, manifest, index)
app.mount("/css", StaticFiles(directory=str(BASE_DIR / "css")), name="css")
app.mount("/js", StaticFiles(directory=str(BASE_DIR / "js")), name="js")


@app.get("/manifest.json")
def serve_manifest() -> FileResponse:
    return FileResponse(BASE_DIR / "manifest.json", media_type="application/manifest+json")


@app.get("/")
def serve_index() -> FileResponse:
    return FileResponse(BASE_DIR / "index.html", media_type="text/html")


def _pick_available_port(preferred_port: int, host: str = "127.0.0.1") -> int:
    """Pakai port unik utama; jika kebetulan terpakai aplikasi lain, geser ke port bebas berikutnya."""
    for candidate in range(preferred_port, preferred_port + 50):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind((host, candidate))
                return candidate
            except OSError:
                continue
    return preferred_port


def _print_startup_banner(lan_ip: str) -> None:
    hp_url = f"https://{lan_ip}:{ACTIVE_HTTPS_PORT}"
    print("\n" + "=" * 64)
    print("  RKH VOICEFLOW LOKAL (PYTHON) — KHUSUS SHEET JOVAN")
    print("=" * 64)
    print(f"  [Laptop] : http://127.0.0.1:{ACTIVE_HTTP_PORT}")
    print(f"  [HP URL] : {hp_url}  (Pastikan 1 Wi-Fi)")
    print("-" * 64)
    print("  Scan QR Code di bawah ini dari kamera HP / Google Lens:")
    qr = qrcode.QRCode(border=1)
    qr.add_data(hp_url)
    qr.make(fit=True)
    qr.print_ascii(invert=True)
    print("-" * 64)
    print("  Catatan HP: Jika muncul peringatan sertifikat lokal,")
    print("  ketuk 'Lanjutan / Advanced' -> 'Lanjutkan ke situs (Proceed)'.")
    print("  Tekan Ctrl+C untuk mematikan server.")
    print("=" * 64 + "\n")


async def run_dual_servers(auto_open: bool = False) -> None:
    global ACTIVE_HTTP_PORT, ACTIVE_HTTPS_PORT
    ACTIVE_HTTP_PORT = _pick_available_port(HTTP_PORT, "127.0.0.1")
    ACTIVE_HTTPS_PORT = _pick_available_port(HTTPS_PORT, "0.0.0.0")

    lan_ip = get_lan_ip()
    cert_file, key_file = ensure_https_cert(lan_ip)
    _print_startup_banner(lan_ip)

    if auto_open:
        loop = asyncio.get_running_loop()
        loop.call_later(0.8, lambda: webbrowser.open(f"http://127.0.0.1:{ACTIVE_HTTP_PORT}"))

    cfg_http = uvicorn.Config(
        app,
        host="127.0.0.1",
        port=ACTIVE_HTTP_PORT,
        log_level="warning",
    )
    cfg_https = uvicorn.Config(
        app,
        host="0.0.0.0",
        port=ACTIVE_HTTPS_PORT,
        ssl_certfile=str(cert_file),
        ssl_keyfile=str(key_file),
        log_level="warning",
    )
    srv_http = uvicorn.Server(cfg_http)
    srv_https = uvicorn.Server(cfg_https)
    await asyncio.gather(srv_http.serve(), srv_https.serve())


if __name__ == "__main__":
    try:
        should_open = "--open" in sys.argv
        asyncio.run(run_dual_servers(auto_open=should_open))
    except KeyboardInterrupt:
        print("\nServer RKH VoiceFlow dimatikan.")
