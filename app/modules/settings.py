"""설정 모듈 — 모듈별 옵션.

- 캘린더: 구글 동기화 주기 `sync_minutes`(google_calendar.json). 5~120분, 5분 단위.
- 게시판: 작성자 이름 목록 `board_authors`(JSON). 게시판 글쓰기 드롭다운에 사용.
"""
from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException

from .. import db, gcal

router = APIRouter(prefix="/api/v1/settings", tags=["settings"])

DEFAULT_BOARD_AUTHORS = ["엄마", "아빠", "시연"]


def _get(key: str, default: str | None = None) -> str | None:
    row = db.query_one("SELECT value FROM settings WHERE key=?", (key,))
    return row["value"] if row else default


def _set(key: str, value: str) -> None:
    with db.tx() as c:
        c.execute("INSERT INTO settings(key,value) VALUES(?,?) "
                  "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))


def board_authors() -> list:
    raw = _get("board_authors")
    if not raw:
        return list(DEFAULT_BOARD_AUTHORS)
    try:
        val = json.loads(raw)
        return [str(x) for x in val] if isinstance(val, list) and val else list(DEFAULT_BOARD_AUTHORS)
    except Exception:  # noqa: BLE001
        return list(DEFAULT_BOARD_AUTHORS)


def sync_minutes() -> int:
    cfg = gcal.load_config()
    return int(cfg.get("sync_minutes", 10) or 0)


def _lh(key: str) -> float:
    try:
        return float(_get(key) or 1.6)
    except Exception:  # noqa: BLE001
        return 1.6


def pa_line_height() -> float:
    return _lh("pa_line_height")


def bd_line_height() -> float:
    return _lh("bd_line_height")


@router.get("")
def get_settings():
    """설정 조회(비밀값 아님). 게시판·동기화 등 프론트가 읽는다."""
    return {"sync_minutes": sync_minutes(), "board_authors": board_authors(),
            "pa_line_height": pa_line_height(), "bd_line_height": bd_line_height()}


@router.put("")
def update_settings(payload: dict):
    """설정 변경."""
    changed: dict = {}

    if "sync_minutes" in payload:
        m = int(payload["sync_minutes"] or 0)
        if m < 5 or m > 120 or m % 5 != 0:
            raise HTTPException(400, "동기화 시간은 5~120분, 5분 단위여야 합니다")
        cfg = gcal.load_config()
        cfg["sync_minutes"] = m
        gcal.save_config(cfg)
        changed["sync_minutes"] = m

    if "board_authors" in payload:
        authors = [str(a).strip() for a in (payload["board_authors"] or []) if str(a).strip()]
        if not authors:
            raise HTTPException(400, "작성자 이름을 하나 이상 입력하세요")
        _set("board_authors", json.dumps(authors, ensure_ascii=False))
        changed["board_authors"] = authors

    for key in ("pa_line_height", "bd_line_height"):
        if key in payload:
            try:
                v = round(float(payload[key]), 2)
            except Exception:  # noqa: BLE001
                raise HTTPException(400, "줄간격 값이 올바르지 않습니다")
            if v < 1.0 or v > 3.0:
                raise HTTPException(400, "줄간격은 1.0~3.0 입니다")
            _set(key, str(v))
            changed[key] = v

    return {"ok": True, "changed": changed}
