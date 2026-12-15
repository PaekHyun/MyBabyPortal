"""설정 모듈 — 모듈별 옵션.

- 캘린더: 구글 동기화 주기 `sync_minutes`(google_calendar.json). 5~120분, 5분 단위.
- 게시판: 작성자 이름 목록 `board_authors`(JSON). 게시판 글쓰기 드롭다운에 사용.
"""
from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException

from .. import config, db, gcal, llm, ocr

router = APIRouter(prefix="/api/v1/settings", tags=["settings"])

DEFAULT_BOARD_AUTHORS = ["엄마", "아빠", "시연"]


def _get(key: str, default: str | None = None) -> str | None:
    row = db.query_one("SELECT value FROM settings WHERE key=?", (key,))
    return row["value"] if row else default


def _set(key: str, value: str) -> None:
    with db.tx() as c:
        c.execute("INSERT INTO settings(key,value) VALUES(?,?) "
                  "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))


def en_tts_voice() -> str:
    return _get("en_tts_voice", "female") or "female"


def en_tts_rate() -> float:
    """TTS **기준속도**(mp3 생성 속도). 학습 화면 기본 재생은 이보다 느린 1.0× = (1.0/기준)."""
    try:
        return float(_get("en_tts_rate", "1.25"))
    except Exception:  # noqa: BLE001
        return 1.25


def _has(mod: str) -> bool:
    import importlib.util
    try:
        return importlib.util.find_spec(mod) is not None
    except Exception:  # noqa: BLE001
        return False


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


def en_line_height() -> float:
    return _lh_en("en_line_height", 1.8)


def en_ko_line_height() -> float:
    return _lh_en("en_ko_line_height", 1.8)


def _lh_en(key: str, default: float) -> float:
    try:
        return float(_get(key) or default)
    except Exception:  # noqa: BLE001
        return default


def en_ko_font_size() -> int:
    """번역(한글) 글자 크기(px) — 기본 22, 14~40 클램프."""
    try:
        v = int(float(_get("en_ko_font_size") or 22))
    except Exception:  # noqa: BLE001
        v = 22
    return max(14, min(40, v))


# ── 영어 음성(말하기 평가) 설정 ──────────────────
def english_pron_engine() -> str:
    """발음평가 엔진: 'none' | 'azure'(Azure Speech·월 5시간 무료).

    Azure 키가 있으면(설정 화면 or _cred_key.json ) 엔진을 azure 로 본다.
    on/off 는 '말하기 평가 사용' 체크박스(english_speaking_enabled)로 제어한다.
    """
    f = config.load_keys().get("azure_speech") or {}
    if _get("azure_speech_key") or f.get("key"):
        return "azure"
    v = (_get("english_pron_engine") or "none").lower()
    return v if v in ("none", "azure") else "none"


def azure_region() -> str:
    f = config.load_keys().get("azure_speech") or {}
    return _get("azure_speech_region") or f.get("region") or ""


def _azure_key() -> str:
    f = config.load_keys().get("azure_speech") or {}
    return _get("azure_speech_key") or f.get("key") or ""


def speaking_available() -> bool:
    """발음 API 키가 설정되어 말하기 평가를 쓸 수 있는 상태인가."""
    return english_pron_engine() == "azure" and bool(_azure_key())


def speaking_enabled() -> bool:
    return (_get("english_speaking_enabled") or "0") == "1"


def en_wrap_pages() -> bool:
    """학습 페이지 끝에서 다음/이전으로 넘길지(wrap) — 기본 0(끝에서 disable)."""
    return (_get("en_wrap_pages") or "0") == "1"


def _llm_scope_view(scope: str) -> dict:
    """용도별(read/picture) 1·2·3순위 LLM 표시용 (GET /settings)."""
    from .. import llm
    out = {}
    for n in (1, 2, 3):
        s = "" if n == 1 else str(n)
        c = llm._stage_cfg(n, scope)
        out[f"llm_{scope}_engine{s}"] = c["engine"]
        out[f"llm_{scope}_key_set{s}"] = bool(c["api_key"])
        out[f"llm_{scope}_base_url{s}"] = c["base_url"]
        out[f"llm_{scope}_model{s}"] = c["model"]
    return out


@router.get("")
def get_settings():
    """설정 조회(비밀값은 제외 — 키는 존재 여부만). 프론트 공용."""
    return {"sync_minutes": sync_minutes(), "board_authors": board_authors(),
            "pa_line_height": pa_line_height(), "bd_line_height": bd_line_height(),
            "en_line_height": en_line_height(), "en_ko_line_height": en_ko_line_height(),
            "en_ko_font_size": en_ko_font_size(),
            "en_tts_voice": en_tts_voice(), "en_tts_rate": en_tts_rate(),
            "en_wrap_pages": en_wrap_pages(),
            "english_pron_engine": english_pron_engine(),
            "azure_speech_region": azure_region(),
            "azure_key_set": bool(_azure_key()),
            "speaking_available": speaking_available(),
            "speaking_enabled": speaking_enabled(),
            "english_llm_engine": llm.llm_config()["engine"],
            "llm_key_set": bool(llm.llm_config()["api_key"]),
            "llm_base_url": llm.llm_config()["base_url"],
            "llm_model": llm.llm_config()["model"],
            "llm_engine2": llm._stage_cfg(2)["engine"], "llm_key_set2": bool(llm._stage_cfg(2)["api_key"]),
            "llm_base_url2": llm._stage_cfg(2)["base_url"], "llm_model2": llm._stage_cfg(2)["model"],
            "llm_engine3": llm._stage_cfg(3)["engine"], "llm_key_set3": bool(llm._stage_cfg(3)["api_key"]),
            "llm_base_url3": llm._stage_cfg(3)["base_url"], "llm_model3": llm._stage_cfg(3)["model"],
            **_llm_scope_view("read"), **_llm_scope_view("picture"),
            "llm_available": llm.is_available(),
            "ocr_paddle": _has("paddleocr")}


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

    for key in ("pa_line_height", "bd_line_height", "en_line_height", "en_ko_line_height"):
        if key in payload:
            try:
                v = round(float(payload[key]), 2)
            except Exception:  # noqa: BLE001
                raise HTTPException(400, "줄간격 값이 올바르지 않습니다")
            if v < 1.0 or v > 3.0:
                raise HTTPException(400, "줄간격은 1.0~3.0 입니다")
            _set(key, str(v))
            changed[key] = v

    if "en_ko_font_size" in payload:
        try:
            v = int(float(payload["en_ko_font_size"]))
        except Exception:  # noqa: BLE001
            raise HTTPException(400, "글자 크기가 올바르지 않습니다")
        v = max(14, min(40, v))
        _set("en_ko_font_size", str(v))
        changed["en_ko_font_size"] = v

    if "en_wrap_pages" in payload:
        _set("en_wrap_pages", "1" if payload["en_wrap_pages"] in (True, "1", 1, "true") else "0")
        changed["en_wrap_pages"] = en_wrap_pages()
    # 영어 — LLM(사전·번역) 엔진·키
    if "en_tts_voice" in payload:
        v = str(payload["en_tts_voice"] or "female").lower()
        if v not in ("female", "male"):
            raise HTTPException(400, "TTS 음성은 female/male")
        _set("en_tts_voice", v); changed["en_tts_voice"] = v
    if "en_tts_rate" in payload:
        try:
            r = max(0.5, min(2.0, float(payload["en_tts_rate"])))
            _set("en_tts_rate", str(r)); changed["en_tts_rate"] = r
        except Exception:  # noqa: BLE001
            raise HTTPException(400, "TTS 속도가 올바르지 않습니다")
    # 영어 — LLM(사전·번역) 엔진·키 (공통 1·2·3 + 용도별 read/picture \u00d7 1·2·3)
    for scope in ("", "_read", "_picture"):
      for sfx in ("", "2", "3"):
        ek = ("llm" + scope + "_engine" + sfx) if scope else ("english_llm_engine" + sfx)
        if scope:
            ek = "llm" + scope + "_engine" + sfx
        if ek in payload:
            eng = str(payload[ek] or "none").lower()
            if eng not in ("none", "groq", "openai", "gemini", "ollama"):
                raise HTTPException(400, "지원하지 않는 LLM 엔진입니다")
            _set(ek, eng)
            changed[ek] = eng
        kk = ("llm" + scope + "_api_key" + sfx) if scope else ("llm_api_key" + sfx)
        if str(payload.get(kk) or "").strip():
            _set(kk, str(payload[kk]).strip())
            changed["llm_key_set" + (scope or "") + sfx] = True
        for fld in ("model", "base_url"):
            fk = ("llm" + scope + "_" + fld + sfx) if scope else ("llm_" + fld + sfx)
            if fk in payload:
                _set(fk, str(payload[fk] or "").strip())
                changed[fk] = True


    # 영어 — 발음평가 엔진(Azure Speech Pronunciation)
    if "english_pron_engine" in payload:
        eng = str(payload["english_pron_engine"] or "none").lower()
        if eng not in ("none", "azure"):
            raise HTTPException(400, "발음평가 엔진은 none/azure 중 하나여야 합니다")
        _set("english_pron_engine", eng)
        changed["english_pron_engine"] = eng
    if "azure_speech_region" in payload:
        _set("azure_speech_region", str(payload["azure_speech_region"] or "").strip())
        changed["azure_speech_region"] = True
    if payload.get("azure_speech_key"):        # 빈 값이면 기존 키 유지
        _set("azure_speech_key", str(payload["azure_speech_key"]).strip())
        changed["azure_key_set"] = True
    # 말하기 평가 사용 여부 — 키가 없으면 켤 수 없다
    if "english_speaking_enabled" in payload:
        want = 1 if payload["english_speaking_enabled"] else 0
        if want and not speaking_available():
            raise HTTPException(400, "발음 API 키/엔진이 설정되지 않아 말하기 평가를 켤 수 없습니다")
        _set("english_speaking_enabled", "1" if want else "0")
        changed["english_speaking_enabled"] = bool(want)

    return {"ok": True, "changed": changed}
