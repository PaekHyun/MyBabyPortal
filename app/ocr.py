"""OCR — 책 사진에서 영어 텍스트 추출. **PaddleOCR 전용**.

- GPU/CPU는 **설치 시** 선택한다: CPU=`paddlepaddle`, GPU=`paddlepaddle-gpu`(동시 설치 불가).
- 미설치면 OCR 불가(그림만 저장). 설치 안내는 SETUP.md §12 / requirements.txt 참고.
- 모델은 **프로세스당 1회만 로드**(캐시)한다. 매 요청마다 재로딩하지 않는다.
- 참조 구현: snap2read_v2/server.py 의 _ocr_paddle()/ocr_image().
"""
from __future__ import annotations

import os
import re
import textwrap
import threading
import logging

# PaddleOCR 3.x: 매 호출마다 모델 소스 연결 체크로 수 초 지연 → 생략(캐시된 모델 사용)
os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

# PaddleX/PaddleOCR 잡음 로그 억제('Model files already exist ...' 등 INFO).
# 이 메시지는 "다운로드"가 아니라 "이미 있음 → 캐시 사용" 안내일 뿐이다.
# 레벨을 WARNING 으로 올리고, 해당 문구는 필터로도 차단한다.
for _n in ("paddlex", "paddleocr", "ppocr", "paddle"):
    logging.getLogger(_n).setLevel(logging.WARNING)


class _PaddleNoise(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        m = record.getMessage()
        return not ("Model files already exist" in m or "To redownload" in m)


for _n in ("paddlex", "paddleocr", "ppocr"):
    logging.getLogger(_n).addFilter(_PaddleNoise())

# 프로세스당 1회 생성한 PaddleOCR 엔진 캐시(lang 별). 동시 요청 시 중복 로딩 방지 락.
_ENGINES: dict = {}
_LOCK = threading.Lock()


def merge_lines(raw: str, width: int = 88) -> str:
    """OCR이 조각조각 잡은 줄들을 자연스러운 문장으로 병합.

    - 조각들을 공백으로 이어 붙인다.
    - 문장 끝(.!?) 뒤에 따옴표/대문자가 오면 문단을 나눈다.
    - 각 문단을 width(기본 88자)에 맞춰 단어 단위로 줄바꿈.
    """
    lines = [ln.strip() for ln in (raw or "").splitlines() if ln.strip()]
    if not lines:
        return ""
    text = re.sub(r"\s+", " ", " ".join(lines))
    # 문장 경계: .!? (+닫는 따옴표) 뒤에 공백+["'A-Z] → 문단 분리
    text = re.sub(r'([.!?]["\u201d]?)\s+(?=["\'A-Z])', r"\1\n", text)
    out = []
    for para in text.split("\n"):
        para = para.strip()
        if para:
            out.append("\n".join(textwrap.wrap(para, width=width)))
    return "\n".join(out)


def _get_engine(lang: str = "en"):
    """PaddleOCR 엔진을 lang 별로 1회만 생성해 재사용(모델 재로딩 방지)."""
    if lang in _ENGINES:
        return _ENGINES[lang]
    with _LOCK:
        if lang in _ENGINES:            # 다른 스레드가 먼저 만들었으면 재사용
            return _ENGINES[lang]
        from paddleocr import PaddleOCR
        eng = PaddleOCR(use_textline_orientation=True, lang=lang, use_doc_unwarping=False, enable_mkldnn=False)
        _ENGINES[lang] = eng
        return eng


def _ocr_paddle(path: str, lang: str = "en") -> str:
    eng = _get_engine(lang)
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
    """사진 → 텍스트(PaddleOCR). 줄들을 자연스러운 문장으로 병합해 반환."""
    txt = _ocr_paddle(path, "en" if lang.startswith("eng") else lang)
    return merge_lines(txt or "")
