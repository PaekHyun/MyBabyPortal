"""모듈 6 — 영어 수업 도구 (snap2read_v2 재사용 + 채점·게이미피케이션).

MVP: 시리즈>책>페이지 트리 저장 + 텍스트/번역 + 단어장 + 게이미피케이션.
OCR/TTS/STT/LLM 실제 연동은 후속 단계(여기서는 저장/조회 골격 + LLM 설정).
"""
from __future__ import annotations

import asyncio
import json
import os

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse

from .. import config, db, llm, ocr, utils
from . import settings

router = APIRouter(prefix="/api/v1/english", tags=["english"])


# ── 트리: 시리즈/책/페이지 ────────────────────────
@router.get("/series")
def list_series(kind: str | None = None):
    sql = "SELECT * FROM english_series"; params: list = []
    if kind:
        sql += " WHERE COALESCE(kind,'read')=?"; params.append(kind)
    return {"series": [dict(r) for r in db.query(sql + " ORDER BY name", tuple(params))]}


@router.post("/series")
def create_series(payload: dict):
    """시리즈 추가 — 빈 이름·같은 kind 내 중복 이름은 400으로 차단."""
    kind = str(payload.get("kind") or "read").lower()
    name = str(payload.get("name") or "").strip()
    if not name:
        raise HTTPException(400, "이름을 입력하세요")
    if db.query_one("SELECT id FROM english_series WHERE name=? AND COALESCE(kind,'read')=?", (name, kind)):
        raise HTTPException(400, f"'{name}' 시리즈는 이미 있어요")
    with db.tx() as c:
        cur = c.execute("INSERT INTO english_series(name, kind) VALUES (?,?)", (name, kind))
        return {"id": cur.lastrowid}


def _delete_book(book_id: int) -> None:
    """책과 그 페이지(이미지·TTS·캐시) + 책 폴더까지 삭제."""
    b = db.query_one("SELECT series_id, kind FROM english_books WHERE id=?", (book_id,))
    for pg in db.query("SELECT id, image_path, audio_path FROM english_pages WHERE book_id=?", (book_id,)):
        for rel in (pg["image_path"], pg["audio_path"]):
            if rel:
                try:
                    utils.delete_file(rel)
                except Exception:  # noqa: BLE001
                    pass
        for ph in db.query("SELECT audio_path FROM english_phrase_cache WHERE page_id=?", (pg["id"],)):
            if ph["audio_path"]:
                try:
                    utils.delete_file(ph["audio_path"])
                except Exception:  # noqa: BLE001
                    pass
        with db.tx() as c:
            c.execute("DELETE FROM english_phrase_cache WHERE page_id=?", (pg["id"],))
            c.execute("UPDATE english_vocabulary SET page_id=NULL WHERE page_id=?", (pg["id"],))
    with db.tx() as c:
        c.execute("DELETE FROM english_pages WHERE book_id=?", (book_id,))
        c.execute("DELETE FROM english_books WHERE id=?", (book_id,))
    # 책 폴더 통째 삭제(data/files/english/{따라읽기|그림보고말하기}/{시리즈ID}/{책ID})
    if b:
        label = "그림보고말하기" if (b["kind"] == "picture") else "따라읽기"
        try:
            utils.delete_dir(utils.rel_dir("english", label, str(b["series_id"] or 0), str(book_id)))
        except Exception:  # noqa: BLE001
            pass


@router.delete("/books/{book_id}")
def delete_book(book_id: int):
    if not db.query_one("SELECT id FROM english_books WHERE id=?", (book_id,)):
        raise HTTPException(404, "book not found")
    _delete_book(book_id)
    return {"ok": True}


@router.delete("/series/{sid}")
def delete_series(sid: int):
    """시리즈와 그 책·페이지를 모두 삭제."""
    for b in db.query("SELECT id FROM english_books WHERE series_id=?", (sid,)):
        _delete_book(b["id"])
    with db.tx() as c:
        c.execute("DELETE FROM english_series WHERE id=?", (sid,))
    return {"ok": True}


@router.get("/books")
def list_books(series_id: int | None = None, kind: str | None = None):
    sql = "SELECT * FROM english_books"; params: list = []
    if series_id:
        sql += " WHERE series_id=?"; params.append(series_id)
    if kind:
        sql += (" AND" if series_id else " WHERE") + " kind=?"; params.append(kind)
    return {"books": [dict(r) for r in db.query(sql + " ORDER BY name", tuple(params))]}


@router.post("/books")
def create_book(payload: dict):
    """책 추가 — 빈 이름·같은 시리즈 내 중복 이름·없는 시리즈는 400으로 차단."""
    name = str(payload.get("name") or "").strip()
    if not name:
        raise HTTPException(400, "이름을 입력하세요")
    raw_sid = payload.get("series_id")
    if raw_sid is None:
        raise HTTPException(400, "시리즈를 선택하세요")
    try:
        sid = int(raw_sid)
    except (TypeError, ValueError):
        raise HTTPException(400, "시리즈를 선택하세요")
    if not db.query_one("SELECT id FROM english_series WHERE id=?", (sid,)):
        raise HTTPException(400, "시리즈가 없습니다 — 시리즈를 먼저 추가하세요")
    if db.query_one("SELECT id FROM english_books WHERE series_id=? AND name=?", (sid, name)):
        raise HTTPException(400, f"'{name}' 책은 같은 시리즈에 이미 있어요")
    kind = str(payload.get("kind") or "read").lower()
    with db.tx() as c:
        cur = c.execute("INSERT INTO english_books(series_id, name, kind) VALUES (?,?,?)",
                        (sid, name, kind))
        return {"id": cur.lastrowid}


@router.patch("/books/{book_id}")
def rename_book(book_id: int, payload: dict):
    """책 이름 수정 — 같은 시리즈 내 중복 이름은 400(자기 자신으로의 변경은 허용)."""
    name = str(payload.get("name") or "").strip()
    if not name:
        raise HTTPException(400, "이름을 입력하세요")
    row = db.query_one("SELECT series_id FROM english_books WHERE id=?", (book_id,))
    if not row:
        raise HTTPException(404, "book not found")
    if db.query_one("SELECT id FROM english_books WHERE series_id=? AND name=? AND id<>?",
                    (row["series_id"], name, book_id)):
        raise HTTPException(400, f"'{name}' 책은 같은 시리즈에 이미 있어요")
    with db.tx() as c:
        c.execute("UPDATE english_books SET name=? WHERE id=?", (name, book_id))
    return {"ok": True}


@router.patch("/series/{sid}")
def rename_series(sid: int, payload: dict):
    """시리즈 이름 수정 — 같은 kind 내 중복 이름은 400(자기 자신으로의 변경은 허용)."""
    name = str(payload.get("name") or "").strip()
    if not name:
        raise HTTPException(400, "이름을 입력하세요")
    row = db.query_one("SELECT kind FROM english_series WHERE id=?", (sid,))
    if not row:
        raise HTTPException(404, "series not found")
    if db.query_one("SELECT id FROM english_series WHERE name=? AND COALESCE(kind,'read')=? AND id<>?",
                    (name, row["kind"] or "read", sid)):
        raise HTTPException(400, f"'{name}' 시리즈는 이미 있어요")
    with db.tx() as c:
        c.execute("UPDATE english_series SET name=? WHERE id=?", (name, sid))
    return {"ok": True}


_TTS_TIMEOUT = 60   # edge-tts 네트워크 합성 제한(초) — 초과 시 TimeoutError → False(프론트 브라우저 TTS 폴백)


def _tts_edge_sync(text: str, out_path: str, voice: str = "en-US-AriaNeural", rate: str = "+0%") -> bool:
    """서버 TTS(edge-tts, mp3). 미설치/실패/타임아웃 시 False → 프론트가 브라우저 TTS 로 대체.

    주의: async 엔드포인트(업로드)에서 호출되면 이미 이벤트 루프가 돌고 있어
    asyncio.run() 이 실패한다. 그 경우 별도 스레드의 새 루프에서 실행한다.
    네트워크가 멈춰도 _TTS_TIMEOUT(초) 후 포기한다(무한 대기 방지).
    """
    t = (text or "").strip()
    if not t:
        return False
    try:
        import edge_tts
    except Exception as e:  # noqa: BLE001
        print(f"[tts] edge-tts 없음: {type(e).__name__}: {e} — pip install edge-tts")
        return False

    async def _run():
        await edge_tts.Communicate(t, voice, rate=rate).save(out_path)

    try:
        try:
            asyncio.get_running_loop()                   # 실행 중 루프가 있으면(async 엔드포인트)
            import concurrent.futures
            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as ex:
                ex.submit(lambda: asyncio.run(asyncio.wait_for(_run(), timeout=_TTS_TIMEOUT))).result()
        except RuntimeError:
            asyncio.run(asyncio.wait_for(_run(), timeout=_TTS_TIMEOUT))   # 루프 없음(일반 스레드)
        size = os.path.getsize(out_path)
        return size > 1000
    except asyncio.TimeoutError:
        print(f"[tts] 합성 타임아웃({_TTS_TIMEOUT}s) — 네트워크 상태 확인: {out_path}")
        try:
            os.remove(out_path)
        except OSError:
            pass
        return False
    except Exception as e:  # noqa: BLE001
        print(f"[tts] 합성 실패: {type(e).__name__}: {e}")
        try:
            os.remove(out_path)
        except OSError:
            pass
        return False


@router.post("/books/{book_id}/images")
async def upload_book_images(book_id: int, files: list[UploadFile] = File(...), describe: bool = False):
    """책에 그림 여러 장을 업로드 → 페이지로 추가. **파일명 순서대로** page_no 부여.

    그림 보고 말하기(picture) 자료용. 학습 트리에는 원본 파일명으로 표시된다.
    describe=true 이면 업로드 후 각 페이지의 단계를(설정된 사용 단계 수만큼) LLM으로 미리 생성·저장.
    """
    b = db.query_one("SELECT * FROM english_books WHERE id=?", (book_id,))
    if not b:
        raise HTTPException(404, "book not found")
    kind = b["kind"] or "read"
    label = "그림보고말하기" if kind == "picture" else "따라읽기"
    sid = b["series_id"] or 0
    # 파일명 순 정렬(대소문자 무시)
    parts = []
    for uf in files:
        data = await uf.read()
        parts.append((uf.filename or "img.jpg", data))
    parts.sort(key=lambda x: x[0].lower())
    base = db.query_one("SELECT MAX(page_no) AS m FROM english_pages WHERE book_id=?", (book_id,))
    n = (base["m"] or 0) if base else 0
    saved = []
    for fname, data in parts:
        n += 1
        meta = utils.save_upload("english", fname, data, label, str(sid), str(book_id), "img")
        with db.tx() as c:
            cur = c.execute(
                "INSERT INTO english_pages(book_id, page_no, orig_name, image_path, kind, created_at) "
                "VALUES (?,?,?,?,?,?)",
                (book_id, n, utils.safe_name(fname), meta["rel_path"], kind, utils.now_iso()))
            saved.append({"id": cur.lastrowid, "page_no": n, "orig_name": utils.safe_name(fname)})
    # 무거운 처리(OCR·LLM·TTS)는 별도 스레드에서 실행 — 이벤트 루프가 비어 있어 서버 전체가 멈추지 않는다
    for s in saved:
        s.update(await asyncio.to_thread(_process_page, int(s["id"]), kind, describe))
    return {"ok": True, "added": len(saved), "pages": saved, "described": bool(describe), "kind": kind}


@router.get("/pages")
def list_pages(book_id: int | None = None, kind: str | None = None):
    sql = "SELECT * FROM english_pages"; params: list = []
    if book_id:
        sql += " WHERE book_id=?"; params.append(book_id)
    if kind:
        sql += (" AND" if book_id else " WHERE") + " kind=?"; params.append(kind)
    return {"pages": [dict(r) for r in db.query(sql + " ORDER BY id", tuple(params))]}


@router.post("/pages")
def create_page(payload: dict):
    with db.tx() as c:
        cur = c.execute(
            "INSERT INTO english_pages(book_id, page_no, ocr_text, translation, audio_path, kind, text_en, text_ko, created_at) "
            "VALUES (?,?,?,?,?,?,?,?,?)",
            (payload.get("book_id"), payload.get("page_no"), payload.get("ocr_text", ""),
             payload.get("translation", ""), payload.get("audio_path"), payload.get("kind", "read"),
             payload.get("text_en", ""), payload.get("text_ko", ""), utils.now_iso()))
        pid = cur.lastrowid
    _bump_gamification(payload.get("profile_id"))
    return {"id": pid}


def _gen_level(page_id: int, level: int, step: str = "all", force: bool = False) -> dict | None:
    """한 단계 생성·저장. step: all(텍스트+mp3) | text(텍스트만) | tts(기존 텍스트로 mp3 재합성)
    | trans(기존 텍스트를 한국어로 번역 — 비전/TTS 호출 없음).
    force=True: 이미 있는 단계도 다시 생성해 덮어씀(tts·trans는 해당 단계만 재정비). 실패 시 기존 값 유지."""
    row = db.query_one("SELECT * FROM english_pages WHERE id=?", (page_id,))
    if not row:
        return None
    cached = db.query_one("SELECT * FROM english_phrase_cache WHERE page_id=? AND level=?", (page_id, level))
    has_cached_text = bool(cached and cached["text_en"])
    if step == "trans":
        # 번역 단계: 기존 text_en을 한국어로 번역해 저장 (비전·TTS 호출 없음, mp3 불변)
        if not has_cached_text:
            return {"level": level, "ok": False, "reason": "단계 텍스트 없음 — '글자로 읽어주기' 먼저 실행"}
        txt_en, audio = cached["text_en"], cached["audio_path"]
        if cached["text_ko"] and not force:
            return {"level": level, "text_en": txt_en, "text_ko": cached["text_ko"],
                    "audio": bool(audio), "cached": True, "trans": True}
        ko = llm.translate_en_to_ko(txt_en, prompt=settings.pic_trans_prompt())
        if ko:
            with db.tx() as c:
                c.execute("UPDATE english_phrase_cache SET text_ko=? WHERE page_id=? AND level=?",
                          (ko, page_id, level))
                c.execute("UPDATE english_pages SET text_ko=? WHERE id=?", (ko, page_id))
            return {"level": level, "text_en": txt_en, "text_ko": ko,
                    "audio": bool(audio), "cached": False, "trans": True}
        return {"level": level, "text_en": txt_en, "text_ko": cached["text_ko"] or "",
                "audio": bool(audio), "cached": True, "ok": False,
                "reason": "번역 실패(LLM 미설정/오류) — 기존 값 유지"}
    if step in ("all", "text") and (force or not has_cached_text):
        img_abs = None
        if row["image_path"]:
            try:
                img_abs = str(utils.abs_path(row["image_path"]))
            except Exception:  # noqa: BLE001
                img_abs = None
        r = llm.describe_picture("", level, image_path=img_abs)
        if not r.get("ok"):
            return {"level": level, "ok": False, "reason": r.get("reason", "error")}
        txt_en, txt_ko, audio, cached_flag = r["text_en"], r["text_ko"], None, False
        with db.tx() as c:
            c.execute("INSERT INTO english_phrase_cache(page_id, level, text_en, text_ko, created_at) "
                      "VALUES (?,?,?,?,?) ON CONFLICT(page_id, level) DO UPDATE SET text_en=excluded.text_en, "
                      "text_ko=excluded.text_ko",
                      (page_id, level, txt_en, txt_ko, utils.now_iso()))
            c.execute("UPDATE english_pages SET text_en=?, text_ko=? WHERE id=?", (txt_en, txt_ko, page_id))
    elif has_cached_text:
        txt_en, txt_ko, audio = cached["text_en"], cached["text_ko"], cached["audio_path"]
        cached_flag = True
    else:
        return {"level": level, "ok": False, "reason": "단계 텍스트 없음 — '글자로 읽어주기' 먼저 실행"}
    # ── 단계별 TTS mp3 생성 — 따라읽기와 동일 기준속도(en_tts_rate). tts step: 기존 mp3 있어도 재합성 ──
    if step != "text" and txt_en and (step == "tts" or not audio):
        bk = db.query_one("SELECT series_id, kind FROM english_books WHERE id=?", (row["book_id"],))
        sid = (bk["series_id"] if bk else 0) or 0
        meta = utils.save_upload("english", f"p{page_id}_L{level}.mp3", b"",
                                 "그림보고말하기", str(sid), str(row["book_id"] or 0), "tts")
        if _tts_edge_sync(txt_en, str(utils.abs_path(meta["rel_path"])),
                          voice=_tts_voice_name(), rate=_tts_rate_str()):
            with db.tx() as c:
                c.execute("UPDATE english_phrase_cache SET audio_path=? WHERE page_id=? AND level=?",
                          (meta["rel_path"], page_id, level))
            audio = meta["rel_path"]
        elif force and not audio:
            # force로 텍스트가 새로 만들어졌는데 합성 실패 → 오래된 mp3는 새 텍스트와 불일치 → 비운다
            with db.tx() as c:
                c.execute("UPDATE english_phrase_cache SET audio_path=NULL WHERE page_id=? AND level=?",
                          (page_id, level))
    return {"level": level, "text_en": txt_en, "text_ko": txt_ko, "audio": bool(audio), "cached": cached_flag}


def _gen_levels(page_id: int, levels=None, step: str = "all", force: bool = False) -> list:
    """단계별 생성. levels=None → 설정된 사용 단계 수만큼(설정→영어→그림 단계 프롬프트)."""
    if levels is None:
        levels = range(1, settings.pic_level_count() + 1)
    return [x for x in (_gen_level(page_id, lv, step, force) for lv in levels) if x]


@router.post("/pages/{pid}/describe-all")
def describe_all(pid: int, step: str = "all", force: bool = False):
    """AI로 읽어주기: step=all(통합 텍스트+mp3) | text(글자만) | tts(기존 텍스트로 mp3 재합성)
    | trans(기존 텍스트를 한국어로 번역).
    force=true: 이미 있는 단계도 다시 생성해 덮어쓰기(LLM/TTS 실패 시 기존 값 유지)."""
    if not db.query_one("SELECT id FROM english_pages WHERE id=?", (pid,)):
        raise HTTPException(404, "page not found")
    step = step if step in ("all", "text", "tts", "trans") else "all"
    out = _gen_levels(pid, step=step, force=force)
    ok = sum(1 for x in out if x.get("text_en"))
    aud = sum(1 for x in out if x.get("audio"))
    tr = sum(1 for x in out if x.get("trans"))
    return {"ok": True, "step": step, "force": force, "levels": out, "done": ok, "audio": aud, "trans": tr}


def _tts_voice_name() -> str:
    return "en-US-GuyNeural" if settings.en_tts_voice() == "male" else "en-US-AriaNeural"


def _tts_rate_str() -> str:
    pct = int(round((settings.en_tts_rate() - 1) * 100))
    return f"{pct:+d}%"


def _regen_tts(row, en: str) -> bool:
    """기존 영어 텍스트로 페이지 TTS mp3 를 다시 만들어 audio_path 에 저장."""
    bk = db.query_one("SELECT series_id, kind FROM english_books WHERE id=?", (row["book_id"],))
    k2 = row["kind"] or (bk["kind"] if bk else "read") or "read"
    label = "그림보고말하기" if k2 == "picture" else "따라읽기"
    sid = (bk["series_id"] if bk else 0) or 0
    meta = utils.save_upload("english", f"p{row['id']}.mp3", b"", label, str(sid), str(row["book_id"] or 0), "tts")
    ap = str(utils.abs_path(meta["rel_path"]))
    if _tts_edge_sync(en, ap, voice=_tts_voice_name(), rate=_tts_rate_str()):
        with db.tx() as c:
            c.execute("UPDATE english_pages SET audio_path=? WHERE id=?", (meta["rel_path"], row["id"]))
        return True
    return False


def _process_page(pid: int, kind: str = "read", describe: bool = False, force: bool = False, step: str = "all") -> dict:
    """페이지 후처리.

    - read(따라 읽기): OCR(영어 추출) → LLM 번역(영→한) → TTS 서버 생성(있으면).
      force=True 면 번역·TTS를 다시 생성(텍스트 수정 후).
      step: "all"(전체) | "ocr"(이미지에서 영어 재추출만 — 번역·TTS는 그대로, 그 이후는 번역/TTS 재처리나 'all'로)
            | "translate"(기존 영어로 번역만 재생성) | "tts"(기존 영어로 mp3만 재생성).
      번역·TTS 실패 시 기존 값은 지우지 않는다. OCR 실패·빈 결과도 기존 값 유지(비파괴).
    - picture(그림): describe=true 면 1~5단계 AI 설명 생성.
    """
    row = db.query_one("SELECT * FROM english_pages WHERE id=?", (pid,))
    if not row:
        return {"id": pid, "ok": False}
    out: dict = {"id": pid}
    print(f"[proc] 페이지 {pid} 처리 시작 (kind={kind}, step={step})")
    if step == "ocr" and kind != "read":
        return {"id": pid, "ok": False, "reason": "OCR 재처리는 따라 읽기 페이지 전용입니다"}
    if kind == "read":
        en_all = (row["ocr_text"] or row["text_en"] or "").strip()
        if step == "ocr":
            # OCR 재처리: 이미지에서 영어만 재추출 — 번역·TTS는 건드리지 않는다(비파괴).
            img = row["image_path"]
            if not img:
                return {"id": pid, "ok": False, "reason": "이미지 없음 — OCR 불가"}
            try:
                en = (ocr.ocr_image(str(utils.abs_path(img))) or "").strip()
            except Exception as e:  # noqa: BLE001
                return {"id": pid, "ok": False,
                        "reason": f"OCR 실패({type(e).__name__}) — 기존 값 유지",
                        "ocr_error": f"{type(e).__name__}: {e}"}
            if not en:
                return {"id": pid, "ok": False, "reason": "OCR 결과 없음 — 기존 값 유지"}
            with db.tx() as c:
                c.execute("UPDATE english_pages SET ocr_text=?, text_en=? WHERE id=?", (en, en, pid))
            return {"id": pid, "ok": True, "ocr_text": en}
        if step == "translate":
            if not en_all:
                return {"id": pid, "ok": False, "reason": "영어 텍스트 없음(OCR 먼저)"}
            ko = llm.translate_en_to_ko(en_all, prompt=settings.read_trans_prompt())
            if not ko:
                return {"id": pid, "ok": False, "reason": "번역 실패(LLM 설정 확인) — 기존 번역 유지"}
            with db.tx() as c:
                c.execute("UPDATE english_pages SET translation=?, text_en=? WHERE id=?", (ko, en_all, pid))
            return {"id": pid, "ok": True, "translation": ko}
        if step == "tts":
            if not en_all:
                return {"id": pid, "ok": False, "reason": "영어 텍스트 없음(OCR 먼저)"}
            ok = _regen_tts(row, en_all)
            return {"id": pid, "ok": ok, **({} if ok else {"reason": "TTS 합성 실패(edge-tts 설치/네트워크 확인)"})}
        img = row["image_path"]
        en = "" if force else (row["ocr_text"] or "")
        if img and not en:
            print(f"[proc] p{pid} OCR 중…")
            try:
                en = ocr.ocr_image(str(utils.abs_path(img))) or ""
            except Exception as e:  # noqa: BLE001
                en = ""
                out["ocr_error"] = f"{type(e).__name__}: {e}"
                print(f"[ocr] 실패 page={pid}: {out['ocr_error']}")
        en = en or (row["ocr_text"] or "")
        ko = "" if force else (row["translation"] or "")
        if not ko and en:
            print(f"[proc] p{pid} 번역 중…")
            ko = llm.translate_en_to_ko(en, prompt=settings.read_trans_prompt())
        if force and not ko:
            ko = row["translation"] or ""   # 번역 실패 시 기존 번역 유지(지우지 않음)
        with db.tx() as c:
            c.execute("UPDATE english_pages SET ocr_text=?, text_en=?, translation=? WHERE id=?", (en, en, ko, pid))
        out.update({"ocr_text": en, "translation": ko})
        if en and (force or not row["audio_path"]):
            print(f"[proc] p{pid} TTS 합성 중…")
            out["audio"] = _regen_tts(row, en)
        out["ok"] = bool(en)
        if not en:
            out["reason"] = "영어 텍스트 없음(이미지 업로드·OCR 확인)"
    elif describe:
        _gen_levels(pid)
        out["described"] = True
    return out


@router.get("/describe")
def describe(page_id: int, level: int = 3):
    """그림 보고 말하기: (페이지×단계) AI 설명 + TTS mp3. 캐시 있으면 재사용."""
    row = db.query_one("SELECT * FROM english_pages WHERE id=?", (page_id,))
    if not row:
        raise HTTPException(404, "page not found")
    level = max(1, min(5, int(level)))
    res = _gen_level(page_id, level) or {}
    if not res.get("text_en"):
        return {"cached": False, "ok": False, "reason": res.get("reason", "error")}
    return {"cached": res.get("cached", False), "ok": True, "level": level,
            "text_en": res["text_en"], "text_ko": res["text_ko"], "audio": res.get("audio", False)}


@router.get("/pages/{pid}/levels")
def list_levels(pid: int):
    """그림 모드: 페이지의 1~5단계 설명·오디오 유무 목록."""
    rows = db.query("SELECT level, text_en, text_ko, audio_path FROM english_phrase_cache WHERE page_id=? ORDER BY level", (pid,))
    return {"levels": [
        {"level": r["level"], "text_en": r["text_en"], "text_ko": r["text_ko"],
         "has_audio": bool(r["audio_path"] and str(r["audio_path"]).strip())}
        for r in rows
    ]}


@router.get("/pic-status")
def pic_status(book_id: int):
    """그림 트리 상태 배지: 페이지별 텍스트/mp3 보유 단계 수(●◐○ 3단계 표시용)."""
    rows = db.query(
        "SELECT c.page_id AS page_id, "
        "SUM(CASE WHEN c.text_en IS NOT NULL AND TRIM(c.text_en) <> '' THEN 1 ELSE 0 END) AS n_text, "
        "SUM(CASE WHEN c.audio_path IS NOT NULL AND TRIM(c.audio_path) <> '' THEN 1 ELSE 0 END) AS n_audio "
        "FROM english_phrase_cache c JOIN english_pages p ON p.id = c.page_id "
        "WHERE p.book_id = ? GROUP BY c.page_id", (book_id,))
    return {"status": {str(r["page_id"]): {"text": r["n_text"] or 0, "audio": r["n_audio"] or 0} for r in rows}}


@router.get("/pages/{pid}/audio-level/{level}")
def get_level_audio(pid: int, level: int):
    """그림 단계별 TTS mp3 서빙."""
    row = db.query_one("SELECT audio_path FROM english_phrase_cache WHERE page_id=? AND level=?", (pid, level))
    if not row or not row["audio_path"]:
        raise HTTPException(404, "audio not found")
    try:
        return utils.file_response(row["audio_path"], "audio/mpeg")
    except FileNotFoundError:
        raise HTTPException(404, "file missing")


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


@router.post("/pages/{pid}/process")
def process_page(pid: int, force: bool = False, step: str = "all"):
    """페이지 수동 재처리 — read: OCR→번역→TTS / picture: 1~5단계 설명.

    force=텍스트 수정 후 재생성. step: all(전체) | ocr(이미지에서 영어 재추출만) | translate(번역만) | tts(TTS만).
    """
    row = db.query_one("SELECT kind FROM english_pages WHERE id=?", (pid,))
    if not row:
        raise HTTPException(404, "page not found")
    if step not in ("all", "ocr", "translate", "tts"):
        raise HTTPException(400, "step은 all|ocr|translate|tts 중 하나여야 합니다")
    return {"ok": True, "result": _process_page(pid, kind=row["kind"] or "read", describe=(row["kind"] == "picture"), force=force, step=step)}


@router.get("/pages/{pid}")
def get_page(pid: int):
    row = db.query_one("SELECT * FROM english_pages WHERE id=?", (pid,))
    if not row:
        raise HTTPException(404, "page not found")
    return {"page": dict(row)}


@router.delete("/pages/{pid}")
def delete_page(pid: int):
    """페이지(그림) 삭제 — 이미지·페이지 TTS·단계(1~5) TTS 파일 + DB 행."""
    row = db.query_one("SELECT image_path, audio_path FROM english_pages WHERE id=?", (pid,))
    if not row:
        raise HTTPException(404, "page not found")
    paths = [row["image_path"], row["audio_path"]]
    for ph in db.query("SELECT audio_path FROM english_phrase_cache WHERE page_id=?", (pid,)):
        paths.append(ph["audio_path"])
    for rel in paths:
        if rel:
            try:
                utils.delete_file(rel)
            except Exception:  # noqa: BLE001
                pass
    with db.tx() as c:
        c.execute("DELETE FROM english_phrase_cache WHERE page_id=?", (pid,))
        c.execute("UPDATE english_vocabulary SET page_id=NULL WHERE page_id=?", (pid,))
        c.execute("DELETE FROM english_pages WHERE id=?", (pid,))
    return {"ok": True}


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
