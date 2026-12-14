"""공통 유틸 — 파일 저장(경로 안전), 한글 초성, 이미지 썸네일, 시간."""
from __future__ import annotations

import hashlib
import re
import shutil
import unicodedata
import uuid
from datetime import datetime
from pathlib import Path

from fastapi.responses import Response

from . import config

# ── 시간 ──────────────────────────────────────
def now_iso() -> str:
    return datetime.now().replace(microsecond=0).isoformat()


# ── 기념일 D-Day 계산 ──────────────────────────
def dday_info(date_str: str, recurring: bool, today: "date | None" = None) -> dict:
    """기념일 D-Day 계산.

    반환: {"dday": 표시문자열, "days": 정수(부호포함), "next_date": 다음(또는 해당) 날짜 ISO,
           "diff": today→날짜 일수(과거면 음수), "recurring": bool}

    - recurring(매년): 오늘과 같은 월/일이면 'D-Day', 이전이면 'D-{n}', 지난 뒤에는 다음 해까지
      세어 다시 'D-{n}'(예: 다음날 D-365). 항상 다음 기념일까지 카운트다운.
    - 1회성: 미래면 'D-{n}', 과거면 지난 날수만큼 'D+{n}'(예: 태어난 날 D+2351).
    """
    from datetime import date as _date, timedelta as _td
    today = today or _date.today()
    try:
        base = _date.fromisoformat((date_str or "")[:10])
    except Exception:
        return {"dday": "", "days": None, "next_date": None, "diff": None, "recurring": bool(recurring)}

    def _safe_ymd(y, m, d):
        # 2/29 등 존재하지 않는 날짜는 그 달 마지막 날로 보정
        import calendar as _cal
        last = _cal.monthrange(y, m)[1]
        return _date(y, m, min(d, last))

    if recurring:
        occ = _safe_ymd(today.year, base.month, base.day)
        if occ < today:
            occ = _safe_ymd(today.year + 1, base.month, base.day)
        diff = (occ - today).days
        label = "D-Day" if diff == 0 else f"D-{diff}"
        return {"dday": label, "days": diff, "next_date": occ.isoformat(),
                "diff": (base - today).days, "recurring": True}
    else:
        diff = (base - today).days
        if diff >= 0:
            label = "D-Day" if diff == 0 else f"D-{diff}"
        else:
            label = f"D+{-diff}"
        return {"dday": label, "days": diff, "next_date": base.isoformat(),
                "diff": diff, "recurring": False}


# ── 경로 안전 ─────────────────────────────────
_SAFE = re.compile(r"[^0-9A-Za-z가-힣._-]+")


def safe_name(name: str) -> str:
    """파일명 정리(NFC + 위험문자 제거). 경로 이탈 차단."""
    name = unicodedata.normalize("NFC", name or "file")
    name = _SAFE.sub("_", Path(name).name).strip("._") or "file"
    return name[:120]


def rel_dir(module: str, *parts: str) -> str:
    """data/files 기준 상대 폴더(모듈별). parts는 안전화 후 결합."""
    seg = [module] + [safe_name(str(p)) for p in parts if p is not None and str(p) != ""]
    return "/".join(seg)


def abs_path(rel: str) -> Path:
    """상대경로 → 절대경로. data/files 밖으로 나가면 예외."""
    p = (config.FILES_DIR / rel).resolve()
    base = config.FILES_DIR.resolve()
    if base not in p.parents and p != base:
        raise ValueError("경로 이탈 차단")
    return p


def save_upload(module: str, filename: str, data: bytes, *parts: str) -> dict:
    """업로드 바이트를 data/files/<module>/... 에 저장. 메타 반환."""
    d = rel_dir(module, *parts)
    folder = config.FILES_DIR / d
    folder.mkdir(parents=True, exist_ok=True)
    uid = uuid.uuid4().hex[:8]
    fname = f"{uid}_{safe_name(filename)}"
    fp = folder / fname
    fp.write_bytes(data)
    rel = f"{d}/{fname}"
    return {
        "rel_path": rel,
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "mime": guess_mime(filename),
    }


def guess_mime(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    return {
        ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
        ".webp": "image/webp", ".gif": "image/gif", ".heic": "image/heic",
        ".webm": "audio/webm", ".m4a": "audio/mp4", ".wav": "audio/wav",
        ".mp3": "audio/mpeg", ".pdf": "application/pdf",
    }.get(ext, "application/octet-stream")


def make_thumb(data: bytes, max_side: int = 480) -> bytes | None:
    try:
        import io
        from PIL import Image
        img = Image.open(io.BytesIO(data))
        img = img.convert("RGB")
        img.thumbnail((max_side, max_side))
        out = io.BytesIO()
        img.save(out, format="JPEG", quality=82)
        return out.getvalue()
    except Exception:
        return None


def delete_file(rel: str) -> bool:
    """상대경로 파일을 삭제(data/files 밖이면 예외). 성공 여부 반환."""
    try:
        fp = abs_path(rel)
    except ValueError:
        return False
    try:
        if fp.exists():
            fp.unlink()
        return True
    except OSError:
        return False


def delete_dir(rel: str) -> bool:
    """상대경로 **폴더**를 재귀 삭제(data/files 밖이면 예외). 성공 여부 반환."""
    try:
        fp = abs_path(rel)
    except ValueError:
        return False
    try:
        if fp.is_dir():
            shutil.rmtree(fp)
        return True
    except OSError:
        return False


# ── 한글 초성(모듈 9 통합 검색) ───────────────────
_CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"


def to_chosung(text: str) -> str:
    """한글 음절 → 초성 문자열. 비한글은 그대로."""
    out = []
    for ch in text or "":
        code = ord(ch)
        if 0xAC00 <= code <= 0xD7A3:
            out.append(_CHO[(code - 0xAC00) // 588])
        else:
            out.append(ch)
    return "".join(out)


def match_query(text: str, q: str) -> bool:
    """본문 text가 질의 q와 매칭(일반 부분일치 + 초성 일치)."""
    if not q:
        return True
    t = unicodedata.normalize("NFC", text or "")
    qn = unicodedata.normalize("NFC", q)
    if qn.lower() in t.lower():
        return True
    # 초성 매칭: 질의가 초성/자모이거나, 초성 변환 결과에 포함
    return qn in to_chosung(t)


# ── 파일 응답(바이트 기반) ─────────────────────
def file_response(rel: str, mime: str | None = None, filename: str | None = None) -> Response:
    """파일 바이트를 읽어 명시적 Content-Length로 응답한다.

    FileResponse(stat 기반)는 일부 파일시스템에서 크기를 잘못 보고해
    다운로드가 깨질 수 있어, 실제 바이트 길이를 명시한다.
    """
    fp = abs_path(rel)
    if not fp.exists():
        raise FileNotFoundError(rel)
    data = fp.read_bytes()
    headers = {"Content-Length": str(len(data))}
    if filename:
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    return Response(content=data, media_type=mime or guess_mime(fp.name), headers=headers)
