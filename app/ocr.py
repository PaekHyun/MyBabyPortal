"""OCR — 책 사진에서 영어 텍스트 추출. **PaddleOCR 전용**.

- GPU/CPU는 **설치 시** 선택한다: CPU=`paddlepaddle`, GPU=`paddlepaddle-gpu`(동시 설치 불가).
- 미설치면 OCR 불가(그림만 저장). 설치 안내는 SETUP.md §12 / requirements.txt 참고.
- 참조 구현: snap2read_v2/server.py 의 _ocr_paddle() 을 포털용으로 단순화.
"""
from __future__ import annotations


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
    """PaddleOCR 사용 가능 여부."""
    try:
        import paddleocr  # noqa: F401
        return True
    except Exception:  # noqa: BLE001
        return False


def ocr_image(path: str, lang: str = "eng") -> str:
    """사진 → 텍스트(PaddleOCR). 텍스트가 없으면 빈 문자열."""
    txt = _ocr_paddle(path, "en" if lang.startswith("eng") else lang)
    return (txt or "").strip()
