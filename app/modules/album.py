"""모듈 10 — 연간 앨범 내보내기 (지정 기간 → PDF).

reportlab로 표지 + 날짜별 페이지(텍스트 + 첨부 사진) 생성.
음성 QR·테마·미리보기는 후속 단계(여기선 기본 테마).
"""
from __future__ import annotations

import io
import os
import textwrap
import uuid

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from .. import config, db, utils

router = APIRouter(prefix="/api/v1/album", tags=["album"])

# 한글 폰트(있으면 사용)
_FONT_CANDIDATES = [
    "C:/Windows/Fonts/malgun.ttf", "C:/Windows/Fonts/gulim.ttc",
    "C:/Windows/Fonts/NanumGothic.ttf",
]


def _register_font():
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    for p in _FONT_CANDIDATES:
        if os.path.exists(p):
            try:
                pdfmetrics.registerFont(TTFont("KR", p))
                return "KR"
            except Exception:
                continue
    return "Helvetica"


def _video_frame_bytes(fp) -> bytes | None:
    """영상 파일에서 프레임 1장을 JPEG 바이트로 (중간 50% → 10% → 시작 순으로 시도).

    cv2 미설치·추출 실패 시 None — 앨범에서 영상은 건너뜀(기동 동작). opencv-python(requirements) 사용.
    """
    try:
        import cv2
    except Exception:
        return None
    cap = None
    try:
        cap = cv2.VideoCapture(str(fp))
        if not cap.isOpened():
            return None
        n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0)
        dur_ms = (n / fps * 1000.0) if (n > 0 and fps > 0) else 0.0
        for ratio in (0.5, 0.1, 0.0):
            if dur_ms > 0:
                cap.set(cv2.CAP_PROP_POS_MSEC, dur_ms * ratio)
            elif n > 0:
                cap.set(cv2.CAP_PROP_POS_FRAMES, int(n * ratio))
            ok, frame = cap.read()
            if ok and frame is not None:
                good, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
                if good:
                    return buf.tobytes()
        return None
    except Exception:
        return None
    finally:
        if cap is not None:
            try:
                cap.release()
            except Exception:
                pass


@router.post("/export")
def export(payload: dict):
    date_from = payload.get("date_from", "1900-01-01")
    date_to = payload.get("date_to", "2999-12-31")
    modules = payload.get("modules") or ["diary-kid", "diary-parents", "board"]

    from reportlab.lib.pagesizes import A4
    from reportlab.lib.units import mm
    from reportlab.pdfgen import canvas

    font = _register_font()
    buf = io.BytesIO()
    cv = canvas.Canvas(buf, pagesize=A4)
    w, h = A4
    y = h - 30 * mm

    cv.setFont(font, 24)
    cv.drawString(20 * mm, h - 40 * mm, "우리의 기록")
    cv.setFont(font, 12)
    cv.drawString(20 * mm, h - 52 * mm, f"{date_from} ~ {date_to}")
    cv.showPage()

    def newpage():
        cv.setFont(font, 11)
        return h - 25 * mm

    def ensure(space):
        """현재 y에서 space 확보 불가(하단 여백 40mm 기준) → 새 페이지.
        (구현은 space를 무시한 채 40mm만 검사 — 사진 하단이 종이 밖으로 잘리던 버그 수정, 2026-12-17)"""
        nonlocal y
        if y - space < 40 * mm:
            cv.showPage()
            y = newpage()

    def put_text(text, size=11, gap=6):
        nonlocal y
        cv.setFont(font, size)
        for raw in str(text or "").splitlines() or [""]:
            # 42자 ≈ 사용가능폭(170mm) — 긴 줄 오른쪽 잘림 방지(wrap), 90자 절삭은 제거
            for line in textwrap.wrap(raw, width=42) or [""]:
                ensure(gap * mm)
                cv.drawString(20 * mm, y, line)
                y -= gap * mm
        y -= 2 * mm

    def put_photo(rel):
        nonlocal y
        fp = utils.abs_path(rel)
        if not fp.exists():
            return
        try:
            from reportlab.lib.utils import ImageReader
            if utils.is_video(fp.name):
                # 영상: 프레임 1장(JPEG 바이트)으로 수록 — cv2 없으면 None → 건너뜀
                data = _video_frame_bytes(fp)
                if not data:
                    return
                img = ImageReader(io.BytesIO(data))
            else:
                img = ImageReader(str(fp))
            iw, ih = img.getSize()
            maxw = 80 * mm
            maxh = 60 * mm
            scale = min(maxw / iw, maxh / ih)
            ph = ih * scale
            ensure(ph + 4 * mm)   # 사진 높이+간격 확보 — 하단 잘림 방지
            cv.drawImage(img, 20 * mm, y - ph, width=iw * scale, height=ph)
            y -= ph + 4 * mm
        except Exception:
            pass

    if "diary-kid" in modules:
        rows = db.query("SELECT * FROM diary_kid_entries WHERE deleted_at IS NULL AND diary_date BETWEEN ? AND ? "
                        "ORDER BY diary_date", (date_from, date_to))
        if rows:
            put_text("[아이 일기]", 15); y -= 2
        for r in rows:
            put_text(f"{r['diary_date']}  {r['title'] or ''}")
            if r["note"]:
                put_text(r["note"], 10)
            # 크롭본 우선: 같은 그룹에 original+cropped가 있으면 cropped만 (앨범 중복 사진 방지, 2026-12-17)
            for m in db.query("SELECT rel_path FROM diary_kid_media m WHERE m.entry_id=? AND m.role IN ('cropped','original','video') "
                              "AND NOT EXISTS (SELECT 1 FROM diary_kid_media x WHERE x.entry_id=m.entry_id "
                              "AND x.group_id=m.group_id AND x.role='cropped' AND x.id<>m.id)",
                              (r["id"],)):
                put_photo(m["rel_path"])

    if "diary-parents" in modules:
        rows = db.query("SELECT * FROM diary_parents_entries WHERE deleted_at IS NULL AND diary_date BETWEEN ? AND ? "
                        "ORDER BY diary_date", (date_from, date_to))
        if rows:
            put_text("[엄마아빠 일기]", 15); y -= 2
        for r in rows:
            put_text(f"{r['diary_date']}  {r['author']}  {r['title'] or ''}")
            if r["body"]:
                put_text(r["body"], 10)
            for m in db.query("SELECT rel_path FROM diary_parents_media WHERE entry_id=? AND kind IN ('photo','video')", (r["id"],)):
                put_photo(m["rel_path"])

    if "board" in modules:
        rows = db.query("SELECT * FROM board_posts WHERE deleted_at IS NULL AND substr(posted_at,1,10) BETWEEN ? AND ? "
                        "ORDER BY posted_at", (date_from, date_to))
        if rows:
            put_text("[가족 게시판]", 15); y -= 2
        for r in rows:
            put_text(f"{r['posted_at'][:10]}  {r['author']}  {r['body']}")
            for m in db.query("SELECT rel_path FROM board_media WHERE post_id=?", (r["id"],)):
                put_photo(m["rel_path"])

    cv.showPage()
    cv.save()
    pdf = buf.getvalue()

    ts = utils.now_iso()[:19].replace("-", "").replace(":", "").replace("T", "-")
    rel = f"exports/연간앨범 내보내기 {ts}-{date_from}-{date_to}_Album.pdf"
    fp = config.FILES_DIR / rel
    fp.parent.mkdir(parents=True, exist_ok=True)
    fp.write_bytes(pdf)
    with db.tx() as c:
        cur = c.execute("INSERT INTO album_exports(date_from, date_to, modules, rel_path, bytes, status, created_at) "
                        "VALUES (?,?,?,?,?,?,?)",
                        (date_from, date_to, ",".join(modules), rel, len(pdf), "done", utils.now_iso()))
        eid = cur.lastrowid
    return {"id": eid, "rel_path": rel, "bytes": len(pdf)}


@router.get("/export/{eid}/download")
def download(eid: int):
    row = db.query_one("SELECT rel_path FROM album_exports WHERE id=?", (eid,))
    if not row:
        raise HTTPException(404, "export not found")
    try:
        return utils.file_response(row["rel_path"], "application/pdf", filename=os.path.basename(row["rel_path"]))
    except FileNotFoundError:
        raise HTTPException(404, "file missing")


@router.delete("/export/{eid}")
def delete_export(eid: int):
    """내보내기 이력 삭제 — PDF 파일 + 행 함께 삭제."""
    row = db.query_one("SELECT rel_path FROM album_exports WHERE id = ?", (eid,))
    if not row:
        raise HTTPException(404, "export not found")
    utils.delete_file(row["rel_path"])
    with db.tx() as c:
        c.execute("DELETE FROM album_exports WHERE id = ?", (eid,))
    return {"ok": True, "deleted": eid}


@router.get("/exports")
def list_exports():
    return {"exports": [dict(r) for r in db.query("SELECT * FROM album_exports ORDER BY created_at DESC LIMIT 50")]}
