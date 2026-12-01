"""
Konfigurasi lokal, deteksi IP LAN/Wi-Fi, manajemen pengaturan lokal (tanpa bocor ke Git),
serta pembuat sertifikat SSL self-signed untuk akses mikrofon HP lewat HTTPS lokal.
"""

from __future__ import annotations

import ipaddress
import json
import os
import socket
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

CONFIG_FILE = BASE_DIR / "local_config.json"
CREDENTIALS_FILE = BASE_DIR / "credentials.json"
TOKEN_FILE = BASE_DIR / "token.json"
CERTS_DIR = BASE_DIR / ".certs"
CERT_FILE = CERTS_DIR / "cert.pem"
KEY_FILE = CERTS_DIR / "key.pem"

TARGET_SPREADSHEET_ID = "1OjPVHwbHFZ87wUo0qhcoHV3NEepKE0ON4dsuBVxRZBo"
ALLOWED_SHEET_NAME = "Jovan"
SCHEDULE_SPREADSHEET_ID = "1Qj4IsihWPU-jHHf75NzazLtV9STKITStc-EW0I8lo-s"

DEFAULT_LOCAL_CONFIG: Dict[str, Any] = {
    "gemini_api_key": os.getenv("GEMINI_API_KEY", ""),
    "gemini_model": os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
    "apps_script_url": os.getenv("APPS_SCRIPT_URL", ""),
    "apps_script_token": os.getenv("APPS_SCRIPT_TOKEN", ""),
    "shift2_isoma_start": "18:00",
    "shift2_isoma_end": "19:00",
    "schedule_days": {
        "1": "SHIFT 2",
        "2": "SHIFT 2",
        "3": "SHIFT 2",
        "4": "SHIFT 1",
        "5": "SHIFT 1",
        "6": "SHIFT 1",
        "0": "LIBUR",
    },
}


def load_local_config() -> Dict[str, Any]:
    cfg = json.loads(json.dumps(DEFAULT_LOCAL_CONFIG))
    if CONFIG_FILE.exists():
        try:
            data = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                for k, v in data.items():
                    if k == "schedule_days" and isinstance(v, dict):
                        cfg["schedule_days"].update(v)
                    elif v is not None:
                        cfg[k] = v
        except Exception:
            pass
    # Fallback ke env jika di JSON kosong
    if not cfg.get("gemini_api_key") and os.getenv("GEMINI_API_KEY"):
        cfg["gemini_api_key"] = os.getenv("GEMINI_API_KEY", "")
    return cfg


def save_local_config(updates: Dict[str, Any]) -> Dict[str, Any]:
    cfg = load_local_config()
    for k, v in updates.items():
        if k == "schedule_days" and isinstance(v, dict):
            cfg["schedule_days"].update({str(dk): dv for dk, dv in v.items()})
        elif v is not None:
            cfg[k] = v
    CONFIG_FILE.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
    return cfg


def get_lan_ip() -> str:
    """Mendeteksi IP Wi-Fi/LAN lokal PC agar HP bisa mengakses lewat jaringan yang sama."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
        if ip and not ip.startswith("127."):
            return ip
    except Exception:
        pass
    finally:
        sock.close()

    try:
        hostname_ip = socket.gethostbyname(socket.gethostname())
        if hostname_ip and not hostname_ip.startswith("127."):
            return hostname_ip
    except Exception:
        pass
    return "127.0.0.1"


def ensure_https_cert(lan_ip: str) -> tuple[Path, Path]:
    """
    Membuat sertifikat SSL self-signed lokal (.certs/cert.pem & key.pem)
    agar browser HP mengizinkan akses mikrofon saat dibuka via IP LAN.
    Jika IP LAN berubah, sertifikat otomatis diperbarui.
    """
    CERTS_DIR.mkdir(parents=True, exist_ok=True)
    ip_marker = CERTS_DIR / "last_ip.txt"
    prev_ip = ip_marker.read_text(encoding="utf-8").strip() if ip_marker.exists() else ""

    if CERT_FILE.exists() and KEY_FILE.exists() and prev_ip == lan_ip:
        return CERT_FILE, KEY_FILE

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    subject = issuer = x509.Name([
        x509.NameAttribute(NameOID.COUNTRY_NAME, "ID"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "RKH VoiceFlow Local"),
        x509.NameAttribute(NameOID.COMMON_NAME, lan_ip),
    ])

    san_entries = [
        x509.DNSName("localhost"),
        x509.IPAddress(ipaddress.ip_address("127.0.0.1")),
    ]
    try:
        parsed_lan = ipaddress.ip_address(lan_ip)
        if lan_ip != "127.0.0.1":
            san_entries.append(x509.IPAddress(parsed_lan))
    except ValueError:
        pass

    now = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=825))
        .add_extension(x509.SubjectAlternativeName(san_entries), critical=False)
        .sign(key, hashes.SHA256())
    )

    KEY_FILE.write_bytes(
        key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.TraditionalOpenSSL,
            encryption_algorithm=serialization.NoEncryption(),
        )
    )
    CERT_FILE.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    ip_marker.write_text(lan_ip, encoding="utf-8")
    return CERT_FILE, KEY_FILE
