"""앱 설정 — 경로·포트. 비밀값은 여기 두지 않는다(secrets/).

roadmap 원칙 5: 환경 의존 값(IP·키)은 저장소에 두지 않는다.
"""
from __future__ import annotations

import os
from pathlib import Path

# 프로젝트 루트 = app/ 의 부모
ROOT = Path(__file__).resolve().parent.parent

DATA_DIR = ROOT / "data"
FILES_DIR = DATA_DIR / "files"          # 첨부 파일(그림·음성·문서) — 경로만 DB
EXPORTS_DIR = DATA_DIR / "exports"      # 앨범 PDF 등 산출물(재생성 가능)
SECRETS_DIR = DATA_DIR / "secrets"       # 실제 비밀값(구글 설정·토큰) — git 제외
CERTS_DIR = DATA_DIR / "certs"           # 자체 서명 TLS 인증서 — git 제외

DB_PATH = DATA_DIR / "portal.db"
STATIC_DIR = Path(__file__).resolve().parent / "static"

# 서버 (LAN 전용 — 외부 노출 안 함, roadmap §3)
HOST = os.environ.get("PORTAL_HOST", "127.0.0.1")
PORT = int(os.environ.get("PORTAL_PORT", "8788"))

# HTTPS(자체 서명) 사용 여부 — PORTAL_SSL=1 이면 켠다(모바일 마이크 대응)
SSL_ENABLED = os.environ.get("PORTAL_SSL", "0") == "1"

# QR/딥링크 생성용 베이스 URL (내부 IP 또는 호스트명 — 미정이므로 env로 주입 가능)
_SCHEME = "https" if SSL_ENABLED else "http"
BASE_URL = os.environ.get("PORTAL_BASE_URL", f"{_SCHEME}://{HOST}:{PORT}")

# LLM/STT 자격증명 파일 (data/secrets, git 제외)
CRED_FILE = SECRETS_DIR / "_cred_api.txt"
# 사용자가 직접 키를 채우는 JSON 파일. 두 위치 모두 확인(앞이 우선):
#   data/secrets/_cred_key.json  (표준)  /  secrets/_cred_key.json  (루트 secrets)
KEYS_FILE = SECRETS_DIR / "_cred_key.json"
ROOT_SECRETS_DIR = ROOT / "secrets"


def load_keys() -> dict:
    """_cred_key.json 을 읽는다. 두 위치(data/secrets, 루트 secrets)를 **빈 값은 무시하고 병합**.

    섹션별·키별로 비어있지 않은 값만 반영한다(data/secrets 우선). 없으면 빈 dict.
    """
    import json as _json
    out: dict = {}
    for p in (ROOT_SECRETS_DIR / "_cred_key.json", KEYS_FILE):   # 뒤( data/secrets )가 우선
        try:
            if not p.exists():
                continue
            data = _json.loads(p.read_text(encoding="utf-8")) or {}
        except Exception:  # noqa: BLE001
            continue
        for sec, vals in data.items():
            if not isinstance(vals, dict):
                if vals not in ("", None):
                    out[sec] = vals
                continue
            cur = out.setdefault(sec, {})
            for k, v in vals.items():
                if v not in ("", None):
                    cur[k] = v
    return out

# 구글 캘린더 연동 (git 제외) — 명시 지정 방식
GOOGLE_CRED_FILE = SECRETS_DIR / "google_calendar.json"   # client_id/secret + calendar_ids
GOOGLE_TOKEN_FILE = SECRETS_DIR / "google_token.json"     # OAuth 토큰(자동 생성)
OAUTH_REDIRECT = BASE_URL.rstrip("/") + "/api/v1/calendar/oauth/callback"
GOOGLE_TZ = os.environ.get("PORTAL_TZ", "Asia/Seoul")     # 구글 이벤트 시간대

# 모듈 첨부 하위 폴더
FILES_SUBDIRS = [
    "calendar", "diary-kid", "diary-parents", "english", "notes", "board", "misc",
]


def ensure_dirs() -> None:
    for d in (DATA_DIR, FILES_DIR, EXPORTS_DIR, SECRETS_DIR, CERTS_DIR):
        d.mkdir(parents=True, exist_ok=True)
    for sub in FILES_SUBDIRS:
        (FILES_DIR / sub).mkdir(parents=True, exist_ok=True)
