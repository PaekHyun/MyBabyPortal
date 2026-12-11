"""OCR — 책 사진에서 영어 텍스트 추출.

- 엔진: PaddleOCR(있으면) → Tesseract(폴백). 둘 다 없으면 예외.
- 참조 구현: snap2read_v2/server.py 의 ocr_image() 를 포털용으로 단순화.
"""
from __future__ import annotations

import os
import shutil

from . import db

from PIL import Image, ImageOps


def engine_mode() -> str:
    """설정된 OCR 엔진: auto(기본) / paddle / tesseract."""
    try:
        row = db.query_one("SELECT value FROM settings WHERE key='ocr_engine'")
        v = (row["value"] if row else "auto") or "auto"
    except Exception:  # noqa: BLE001
        v = "auto"
    return v if v in ("auto", "paddle", "tesseract") else "auto"


def _tesseract_cmd() -> str | None:
    cands = [shutil.which("tesseract"),
             r"C:\Program Files\Tesseract-OCR\tesseract.exe",
             r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe"]
    for p in cands:
        if p and os.path.isfile(p):
            return p
    return None


def _ocr_tesseract(path: str, lang: str = "eng") -> str:
    import pytesseract
    cmd = _tesseract_cmd()
    if not cmd:
        raise RuntimeError("Tesseract 실행파일을 찾을 수 없습니다")
    pytesseract.pytesseract.tesseract_cmd = cmd
    img = Image.open(path)
    img = ImageOps.exif_transpose(img).convert("L")     # 회전 보정 + 회색조
    w, h = img.size
    if max(w, h) < 1600:                                # 저해상도 업스케일
        k = 1600 / max(w, h)
        img = img.resize((int(w * k), int(h * k)), Image.LANCZOS)
    img = ImageOps.autocontrast(img)
    return pytesseract.image_to_string(img, lang=lang, config="--oem 1 --psm 6").strip()


def _ocr_paddle(path: str, lang: str = "en") -> str:
    from paddleocr import PaddleOCR
    eng = PaddleOCR(use_textline_orientation=True, lang=lang, use_doc_unwarping=False, enable_mkldnn=False)
    try:
        result = eng.predict(path)
        lines = []
        for res in result or []:
            try:
                lines.extend(res["rec_texts"])
            except Exception:  # noqa: BLE001
                pass
        return "\n".join(lines).strip()
    except AttributeError:
        result = eng.ocr(path, cls=True)
        return "\n".join(it[1][0] for page in (result or []) for it in (page or []) if it).strip()


def available() -> bool:
    try:
        import pytesseract  # noqa: F401
        if _tesseract_cmd():
            return True
    except Exception:  # noqa: BLE001
        pass
    try:
        import paddleocr  # noqa: F401
        return True
    except Exception:  # noqa: BLE001
        return False


def ocr_image(path: str, lang: str = "eng") -> str:
    """사진 → 텍스트. 설정(ocr_engine)에 따라 Paddle/Tesseract 선택, 기본은 Paddle→Tesseract."""
    mode = engine_mode()
    if mode == "tesseract":
        return _ocr_tesseract(path, lang)
    if mode == "paddle":
        return _ocr_paddle(path, "en" if lang.startswith("eng") else lang)
    try:
        return _ocr_paddle(path, "en" if lang.startswith("eng") else lang)
    except Exception:  # noqa: BLE001
        return _ocr_tesseract(path, lang)
