"""모듈 6 — 영어 수업 도구 (snap2read_v2 재사용 + 채점·게이미피케이션).

MVP: 시리즈>책>페이지 트리 저장 + 텍스트/번역 + 단어장 + 게이미피케이션.
OCR/TTS/STT/LLM 실제 연동은 후속 단계(여기서는 저장/조회 골격 + LLM 설정).
"""
from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException

from .. import config, db, llm, utils

router = APIRouter(prefix="/api/v1/english", tags=["english"])


# ── 트리: 시리즈/책/페이지 ────────────────────────
@router.get("/series")
def list_series():
    return {"series": [dict(r) for r in db.query("SELECT * FROM english_series ORDER BY name")]}


@router.post("/series")
def create_series(payload: dict):
    with db.tx() as c:
        cur = c.execute("INSERT INTO english_series(name) VALUES (?)", (payload.get("name", ""),))
        return {"id": cur.lastrowid}


@router.get("/books")
def list_books(series_id: int | None = None):
    if series_id:
        rows = db.query("SELECT * FROM english_books WHERE series_id=? ORDER BY name", (series_id,))
    else:
        rows = db.query("SELECT * FROM english_books ORDER BY name")
    return {"books": [dict(r) for r in rows]}


@router.post("/books")
def create_book(payload: dict):
    with db.tx() as c:
        cur = c.execute("INSERT INTO english_books(series_id, name) VALUES (?,?)",
                        (payload.get("series_id"), payload.get("name", "")))
        return {"id": cur.lastrowid}


@router.get("/pages")
def list_pages(book_id: int | None = None):
    if book_id:
        rows = db.query("SELECT * FROM english_pages WHERE book_id=? ORDER BY page_no", (book_id,))
    else:
        rows = db.query("SELECT * FROM english_pages ORDER BY id")
    return {"pages": [dict(r) for r in rows]}


@router.post("/pages")
def create_page(payload: dict):
    done = payload.get("book_id")
    with db.tx() as c:
        cur = c.execute(
            "INSERT INTO english_pages(book_id, page_no, ocr_text, translation, audio_path, created_at) "
            "VALUES (?,?,?,?,?,?)",
            (payload.get("book_id"), payload.get("page_no"), payload.get("ocr_text", ""),
             payload.get("translation", ""), payload.get("audio_path"), utils.now_iso()))
    # 페이지 1건 = 학습 1세션으로 간주해 게이미피케이션 갱신(간단 규칙)
    _bump_gamification(payload.get("profile_id"))
    return {"id": cur.lastrowid}


@router.get("/pages/{pid}/audio")
def get_page_audio(pid: int, rate: float = 1.0):
    """페이지 TTS 음성 서빙. 아직 없으면 404(프론트에서 비활성)."""
    row = db.query_one("SELECT audio_path FROM english_pages WHERE id=?", (pid,))
    if not row or not row["audio_path"]:
        raise HTTPException(404, "audio not found")
    try:
        return utils.file_response(row["audio_path"], "audio/mpeg")
    except FileNotFoundError:
        raise HTTPException(404, "file missing")


@router.get("/pages/{pid}/image")
def get_page_image(pid: int):
    """페이지 대표 이미지(썬네일·본문). 아직 없으면 404."""
    row = db.query_one("SELECT image_path FROM english_pages WHERE id=?", (pid,))
    if not row or not row["image_path"]:
        raise HTTPException(404, "image not found")
    try:
        return utils.file_response(row["image_path"])
    except FileNotFoundError:
        raise HTTPException(404, "file missing")


@router.patch("/pages/{pid}")
def update_page(pid: int, payload: dict):
    sets, params = [], []
    for f in ["ocr_text", "translation", "page_no"]:
        if f in payload:
            sets.append(f"{f} = ?"); params.append(payload[f])
    if sets:
        params.append(pid)
        with db.tx() as c:
            c.execute(f"UPDATE english_pages SET {', '.join(sets)} WHERE id = ?", tuple(params))
    return {"ok": True}


# ── 단어 사전 검색(한글→한영 / 영어→영한·영영) ────
@router.get("/dict")
def dict_lookup(q: str = ""):
    """단어 사전. 한글이면 LLM(한→영), 영어면 LLM(영→한) + dictionaryapi.dev(영영 보강)."""
    q = (q or "").strip()
    if not q:
        raise HTTPException(400, "검색어를 입력하세요")
    out = {"term": q, "entries": [], "en_defs": [], "source": []}
    if llm.has_korean(q):
        # 한글 → 한영(LLM)
        r = llm.lookup(q)
        if r.get("ok"):
            out["entries"] = r.get("entries", [])
            out["source"].append("llm")
        else:
            out["llm_reason"] = r.get("reason")
    else:
        # 영어 → 영한(LLM)
        r = llm.lookup(q)
        if r.get("ok"):
            out["entries"] = r.get("entries", [])
            out["source"].append("llm")
        else:
            out["llm_reason"] = r.get("reason")
        # 영어 → 영영(무료 사전 API, 보강)
        out["en_defs"] = _en_dict(q)
        if out["en_defs"]:
            out["source"].append("dictionaryapi")
    return out


def _en_dict(word: str) -> list:
    """dictionaryapi.dev 영영 정의·발음. 실패하면 빈 목록."""
    import httpx
    try:
        with httpx.Client(timeout=httpx.Timeout(6.0, connect=4.0)) as c:
            r = c.get(f"https://api.dictionaryapi.dev/api/v2/entries/en/{word}")
            if r.status_code != 200:
                return []
            data = r.json()
        defs = []
        for item in data[:2]:
            for m in item.get("meanings", [])[:3]:
                defs.append({
                    "pos": m.get("partOfSpeech", ""),
                    "definition": (m.get("definitions") or [{}])[0].get("definition", ""),
                    "example": (m.get("definitions") or [{}])[0].get("example", ""),
                })
        return defs
    except Exception:  # noqa: BLE001
        return []


@router.get("/vocabulary/{vid}/detail")
def vocab_detail(vid: int, refresh: int = 0):
    """단어장 항목의 영영·영한 상세. 없으면 지금 수집해 저장한다(캐시)."""
    row = db.query_one("SELECT * FROM english_vocabulary WHERE id=?", (vid,))
    if not row:
        raise HTTPException(404, "not found")
    word = row["word"] or ""
    meanings = json.loads(row["meanings"] or "[]")
    en_defs = json.loads(row["en_defs"] or "[]")
    if (not en_defs) or refresh:
        en = _en_dict(word)          # 영영(dictionaryapi, 보강)
        if en:
            en_defs = en
    if (not meanings) or refresh:
        r = llm.lookup(word)         # 영한(LLM)
        if r.get("ok"):
            for e in r.get("entries", []):
                meanings.append({"meaning": e.get("meaning_ko", ""),
                                 "example_en": e.get("example_en", ""),
                                 "example_ko": e.get("example_ko", ""),
                                 "pos": e.get("pos", "")})
    with db.tx() as c:
        c.execute("UPDATE english_vocabulary SET meanings=?, en_defs=? WHERE id=?",
                  (json.dumps(meanings, ensure_ascii=False), json.dumps(en_defs, ensure_ascii=False), vid))
    return {"word": word, "meanings": meanings, "en_defs": en_defs}


# ── 단어장(모듈 8 연동은 노트 쪽 append로) ─────────
@router.get("/vocabulary")
def list_vocab(profile_id: int | None = None):
    if profile_id:
        rows = db.query("SELECT * FROM english_vocabulary WHERE profile_id=? ORDER BY created_at DESC", (profile_id,))
    else:
        rows = db.query("SELECT * FROM english_vocabulary ORDER BY created_at DESC")
    return {"vocabulary": [dict(r) for r in rows]}


@router.post("/vocabulary")
def add_vocab(payload: dict):
    with db.tx() as c:
        cur = c.execute(
            "INSERT INTO english_vocabulary(profile_id, word, meaning, meanings, en_defs, page_id, created_at) "
            "VALUES (?,?,?,?,?,?,?)",
            (payload.get("profile_id"), payload.get("word", ""), payload.get("meaning", ""),
             json.dumps(payload.get("meanings") or [], ensure_ascii=False),
             json.dumps(payload.get("en_defs") or [], ensure_ascii=False),
             payload.get("page_id"), utils.now_iso()))
    return {"id": cur.lastrowid}


# ── 게이미피케이션 ───────────────────────────────
def _bump_gamification(profile_id):
    if not profile_id:
        return
    with db.tx() as c:
        row = c.execute("SELECT * FROM gamification WHERE profile_id=?", (profile_id,)).fetchone()
        if row is None:
            c.execute("INSERT INTO gamification(profile_id, streak_current, streak_best, level, points, updated_at) "
                      "VALUES (?,?,?,?,?,?)", (profile_id, 1, 1, 1, 10, utils.now_iso()))
        else:
            pts = (row["points"] or 0) + 10
            level = 1 + pts // 100
            c.execute("UPDATE gamification SET points=?, level=?, updated_at=? WHERE profile_id=?",
                      (pts, level, utils.now_iso(), profile_id))


@router.get("/gamification")
def gamification(profile: int | None = None):
    if profile:
        row = db.query_one("SELECT * FROM gamification WHERE profile_id=?", (profile,))
        return dict(row) if row else {"profile_id": profile, "streak_current": 0, "level": 1, "points": 0}
    return {"all": [dict(r) for r in db.query("SELECT * FROM gamification")]}


# ── LLM/STT 공급자 설정 (설정창) ──────────────────
@router.get("/settings/llm")
def get_llm_settings():
    row = db.query_one("SELECT value FROM settings WHERE key='llm'")
    import json
    val = json.loads(row["value"]) if row else {}
    cred_exists = config.CRED_FILE.exists()
    return {"settings": val, "cred_file": str(config.CRED_FILE), "cred_present": cred_exists}


@router.put("/settings/llm")
def put_llm_settings(payload: dict):
    import json
    with db.tx() as c:
        c.execute("INSERT INTO settings(key, value) VALUES('llm', ?) "
                  "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (json.dumps(payload, ensure_ascii=False),))
    return {"ok": True}
