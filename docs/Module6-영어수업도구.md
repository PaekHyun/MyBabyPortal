# 모듈 6 — 아이 영어 수업 도구 앱 (snap2read_v2 재사용 + 채점·게이미피케이션) 개발 명세

> 출처: [roadmap.md](roadmap.md) §2.6 · §3 · §7 + 참조 구현 `../../../snap2read_v2` 를 기준으로 작성한 **개발 상세 문서**.
> 상태: 초안 (2026-12-07)
> 선행: P0(서버 골격) — 기존 `snap2read_v2` 자산 재사용
> 관련 실행 단계: **P6**

---

## 1. 목표와 핵심 원칙

- 책 페이지를 **사진 찍으면 OCR → 번역 → 읽어주기(TTS)** 하는 기존 앱(`../../../snap2read_v2`)을 **재사용**한다.
- 여기에 **말하기 채점(STT + 문법 교정)**, **게이미피케이션**(Streak·레벨·배지)을 확장한다.
- **LLM/STT 폴백 전략**(roadmap §2.6, §3): API 우선 → 로컬 폴백 → 없으면 "사용 불가" 메시지.
- 전역 원칙(roadmap §7): 파일이 진실의 원천 / 원본 보존 / 리소스당 기록자 하나 / 바이트·한국어 안전 / 비밀값은 저장소 제외(`_cred_api.txt` → `secrets/`).

---

## 2. 범위 (Scope)

| 포함 | 제외(현재) |
| --- | --- |
| 기존 기능 재사용: OCR·번역·TTS·텍스트 수정·트리 저장 | 외부 공개/멀티테넌트 |
| **STT(Groq Whisper → 로컬 Whisper)** | 실시간 통화형 회화 |
| **문법 교정 중심 채점** | 원어민 수준 발음 정밀 평가(발음 가이드는 v2, 보조 수준) |
| **LLM/STT 공급자 설정창**(무료 API Groq/Gemini·유료 API·로컬 LLM 선택) | 소셜 랭킹 |
| **나만의 단어장**(모듈 8 연동) | — |
| **게이미피케이션**(Streak/레벨/배지) | — |
| 그림 보고 말하기, 문장 수준 피드백(추후) | — |

---

## 3. 참조 구현 재사용 (`../../../snap2read_v2`)

### 3.1 이미 구현된 자산 (재사용)
| 기능 | 구현 위치/방식 |
| --- | --- |
| 서버 | `server.py`(FastAPI 계열 단일 서버, 정적 UI 포함) |
| OCR | **PaddleOCR PP-OCRv6 medium** (GPU, 50개 언어 단일 인식) |
| TTS | **edge-tts**(온라인, MP3) → 실패 시 **Windows SAPI**(오프라인, WAV) 폴백 |
| 번역 | Free API(Gemini→Groq) 또는 **로컬 Ollama(qwen3:14b/8b)** |
| 히스토리 트리 | **시리즈 > 책 > 페이지** 3단 트리, 정렬 버튼, 접힘 상태 영구 유지 |
| 텍스트 수정 | 화면에서 수정 → `🔁 다시 읽기`(수정본·새 음성 DB 저장) |
| 다중 파일 처리 | 자연 정렬 파이프라인(파일 N 번역 중 N+1 OCR+TTS) |
| 텍스트 직접 입력 | `POST /api/text` |
| 인증서/자동시작 | `generate_cert.py`, `register_autostart.ps1`, `run_server.ps1` |
| 의존성 | `requirements.txt`(fastapi, uvicorn, edge-tts, pytesseract, pillow, pywin32) |

> **재사용 원칙**: OCR/TTS/번역/트리/수정 로직은 **그대로 가져오되**, 포털 디자인·DB 저장 규칙(portal.db)에 맞게 연결한다. git 저장은 쓰지 않는다(roadmap §5.1 #9).

### 3.2 통합 방식
- 기존 `snap2read_v2`를 **포털 서브모듈**로 이식(코드 복사 or 패키지화)하되, 데이터는 포털 `data/portal.db`(접두어 `english_*`)·`data/files/english/`로 일원화.
- 기존 파일 기반 트리 저장 → DB로 이관(트리 = 시리즈/책/페이지 테이블).

---

## 4. STT / LLM 폴백 전략

### 4.1 STT (음성 → 텍스트): **Groq Whisper API 우선 → 로컬 Whisper 폴백**
- 1순위: **Groq Whisper**(무료 티어, 대형 모델, 빠름) — 키는 `_cred_api.txt`(`secrets/`).
- 2순위: **로컬 Whisper**(오프라인·프라이버시) — 예: `faster-whisper`/`whisper.cpp`.
- 둘 다 불가: "STT 사용 불가" 메시지.

### 4.2 LLM (번역·교정·가이드): **API → 로컬(qwen3 14b/8b) 폴백**
- 무료 API(예: Gemini/Groq) 또는 보유 유료 API → 모두 소진 시 **로컬 Ollama qwen3**.
- 로컬도 없으면 "사용 불가" 메시지.
- `_cred_api.txt`는 **비밀값** → `secrets/` + `.gitignore`(roadmap §2.6 경고).

### 4.3 자격증명 파일 규약 (권장)
```
secrets/_cred_api.txt   # git 제외
# 형식 예: PROVIDER=KEY  (줄 단위)
GROQ=xxxx
GEMINI=xxxx
# 유료 API(개인 키)도 동일 형식
OPENAI=xxxx
# 로컬: Ollama 엔드포인트(선택)
OLLAMA_URL=http://localhost:11434
```

### 4.4 LLM/STT 공급자 선택 — **설정창(확정)**
포털 설정 화면에서 사용할 엔진을 **직접 선택**한다(코드 수정 불필요).

| 선택지 | 옵션 | 비고 |
| --- | --- | --- |
| **무료 API** | **Groq** / **Gemini** (택1 또는 순서) | 무료 티어, 로컬 GPU 불필요 |
| **유료 API(개인 키)** | OpenAI·Anthropic 등 **직접 발급한 키** | `_cred_api.txt`에 저장(git 제외) |
| **로컬 LLM** | **qwen3:14b / qwen3:8b**(Ollama) 또는 로컬 GGUF | GPU 필요, 프라이버시 |
| **폴백 순서** | 위 선택지들의 **우선순위 지정** | 예: Groq → 로컬 qwen3 → 없으면 "사용 불가" |

- **키 입력/저장**: 설정창에서 입력 → `secrets/_cred_api.txt`(평문 로그 금지). 미입력 시 해당 옵션 비활성.
- **연결 테스트 버튼**: 선택한 엔진의 사용 가능 여부를 설정창에서 즉시 확인.
- **적용 범위**: 모듈 6(영어)뿐 아니라 **모듈 3의 AI 대화 가이드(vision)** 등 전역 LLM 소비처가 같은 설정을 공유한다.
- **STT도 동일 패턴**: Groq Whisper(무료) / 로컬 Whisper 중 선택.
- **로컬 LLM 리소스 관리(#3)**: 로컬 옵션 선택 시 **미사용 시 모델 언로드**(Ollama `keep_alive=0` 등) + **양자화 모델(Q4 등)** 권장, 여러 모듈이 GPU를 공유하므로 **동시 사용 직렬화**.

---

## 5. 말하기 채점 설계 (확장)

> 로드맵 §2.6 "추후 구현 희망": 발음 채점 v1, 그림 보고 말하기, 문장 수준 피드백.

### 5.1 흐름
1. (제시) 텍스트(영어 문장) 또는 **그림**을 화면에 보여준다.
2. 아이가 **말한다** → 브라우저 `MediaRecorder` 녹음 → 업로드.
3. **STT**(§4.1)로 텍스트화.
4. **채점**: 기준 문장과 비교 → **문법 교정 중심** 피드백.
   - 예: "he playing a soccer" → "He is playing soccer." (조동사/관사 교정)
   - 예: "he playing a baseball" → 틀린 부분 지적 + 한 단계 높은 표현 예시.
5. **LLM**(§4.2)으로 교정·설명·상위 예문 생성(문법 교정 중심).

### 5.2 채점 기준 (문법 교정 중심)
- 정답률이 아니라 **문법 오류 유형**(동사형, 관사, 전치사, 시제 등)을 짚어준다.
- **격려 우선** 톤, 한 번에 1~2개 핵심만(아동 대상).
- 결과 저장: `english_attempts`(문장, 인식 텍스트, 교정, 점수, 시간).

### 5.3 안전/품질
- 아동 음성/사진 외부 전송(API) 시 **로컬 우선** 기본, API는 설정·동의.
- 환각 억제, 부정적 표현 금지 프롬프트.

### 5.4 나만의 단어장 (모듈 8 연동)
- 페이지/문장에서 **모르는 단어를 선택 → 저장** → **모듈 8 노트의 '영어 단어장' 페이지**에 자동 누적.
- 저장 항목: 단어·뜻·출처(시리즈/책/페이지)·시각. 뜻은 사전 대신 **LLM/문맥 기반 설명**(선택).
- 데이터: `english_vocabulary`(§6). 모듈 8 노트와 **양방향 링크**.

### 5.5 발음 가이드 (v2, 보조)
- 채점은 **문법 교정 중심**을 유지하고, 발음은 **구체 팁**(예: "혀 위치를 조금 더 위로")을 **보조·격려 수준**으로 생성.
- 정밀 발음 평가 아님을 명시(§2). 아동 톤·비판 금지.

---

## 6. 게이미피케이션 설계

- **Streak(연속 학습 일수)**, **레벨(학습량 기반)**, **배지(마일스톤)**.
- 데이터: roadmap §2.6 — `data/portal.db`의 **`profiles`·`gamification` 테이블**(이름으로 구분).
- 이름별 구분(현재 아이 1명이지만 다른 사람도 사용 가능).
- 규칙(예): 하루 1세션 이상 시 Streak+1, 누적 학습량으로 레벨, 특정 조건 배지.
- 표시: 홈 화면(모듈 1)·영어 도구 내 진행 카드.

### 6.1 데이터 모델 (초안)
| 테이블 | 주요 컬럼 |
| --- | --- |
| `profiles` | id, name(NFC), kind(아이/부모), created_at |
| `gamification` | profile_id, streak_current, streak_best, level, points, updated_at |
| `english_series` | id, name |
| `english_books` | id, series_id, name |
| `english_pages` | id, book_id, page_no, ocr_text, translation, audio_path |
| `english_attempts` | id, profile_id, prompt_text, recognized_text, correction, score, created_at |
| `english_vocabulary` | id, profile_id, word, meaning, series_id, book_id, page_id, created_at |
| `llm_settings` | key(engine/order/keys_ref), value — 설정창 저장(키 자체는 `secrets/`) |
| `english_badges` | id, profile_id, badge_key, earned_at |

---

## 7. 백엔드 API 명세 (통합 후)

> 프리픽스 `/api/v1/english`. 오류: `{ "error": { "code", "message" } }`.

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| POST | `/pages` | 사진 업로드 → OCR(+선택 TTS·번역) |
| POST | `/text` | 텍스트 직접 입력(기존 `POST /api/text` 계승) |
| GET | `/series` `/books` `/pages` | 트리 조회(시리즈>책>페이지) |
| PATCH | `/pages/{id}` | 텍스트 수정 → TTS 재생성 |
| GET | `/pages/{id}/audio` | 음성 서빙 |
| POST | `/speak` | 말하기 녹음 업로드 → STT → 채점 |
| POST | `/vocabulary` · GET | 단어장 저장/조회(모듈 8 연동) |
| GET · PUT | `/settings/llm` | LLM/STT 공급자 선택·폴백 순서·연결 테스트(§4.4) |
| GET | `/gamification?profile=` | Streak/레벨/배지 |
| POST | `/badges/award` | (내부) 배지 지급 |

---

## 8. 프론트엔드 설계

- **재사용**: 기존 `snap2read_v2/static` UI를 포털 디자인에 맞게 조정.
- **트리**: 시리즈>책>페이지, 정렬 버튼 3개, 접힘 상태 유지.
- **페이지 뷰**: 원문(수정 가능) + 번역 + 🔊 재생 + MP3 저장.
- **말하기 모드**: 기준 문장/그림 표시 → 녹음 → 결과 카드(교정·격려·상위 표현).
- **게이미피케이션 카드**: Streak/레벨/배지.
- **설정창(LLM/STT 공급자)**: 무료 API(Groq/Gemini)·유료 API(개인 키)·로컬 LLM 선택 + 폴백 순서 + 연결 테스트(§4.4).
- **단어장**: 단어 선택 → 저장 → 모듈 8 노트 '영어 단어장'.
- **모바일 우선**, 한국어 UI.

---

## 9. 보안 · 프라이버시

- `_cred_api.txt` 등 비밀값은 `secrets/`(git 제외). 평문 로그 금지.
- 아동 음성·사진 외부 전송 여부 명시(로컬 우선). API 사용 시 사용량 상한(비용 폭주 방지).
- LAN 전용. 업로드 검증(MIME·크기·경로).

---

## 10. 에러 처리 · 엣지 케이스

| 상황 | 처리 |
| --- | --- |
| GPU 없음 | OCR CPU 모드(느림) 또는 경고 |
| edge-tts 실패 | SAPI(WAV) 폴백 |
| Groq 소진 | 로컬 Whisper 폴백 → 없으면 안내 |
| LLM API 소진 | 로컬 qwen3 폴백 → 없으면 "사용 불가" |
| 로컬 LLM 메모리 | 미사용 시 언로드 + 양자화 모델(Q4), GPU 동시 사용 시 직렬화 |
| STT/TTS 지연 | 스트리밍(가능 범위)·동일 텍스트 TTS 캐시(저장 로직 연계) |
| 네트워크 없음 | 로컬 자원만으로 동작(가능 범위) |
| 한국어/이모지 | UTF-8·NFC |

---

## 11. 테스트 계획

- **재사용 회귀**: 기존 snap2read 파이프라인(OCR/TTS/번역) 테스트 이관.
- **단위**: STT/LLM 폴백 분기(4경우), 채점 파서, Streak 계산.
- **통합(모킹)**: Groq/LLM 목, 로컬 Whisper 목.
- **수동**: 실제 책 사진 → 번역 → 재생, 말하기 녹음 → 채점.

> 현재 저장소엔 테스트 러너 없음(문서만).

---

## 12. 개발 순서 (Task 브레이크다운 · P6)

1. `english_*`·`profiles`·`gamification` 스키마 + 마이그레이션.
2. snap2read_v2 이식(서버/정적 UI) → 포털 라우팅 연결.
3. 트리/페이지 저장을 DB로 이관, `data/files/english/` 경로 규칙.
4. STT 폴백(Groq→로컬) + LLM 폴백(API→qwen3).
5. 말하기 채점(문법 교정) + 결과 저장.
6. **나만의 단어장**(모듈 8 연동).
7. **LLM/STT 공급자 설정창**(무료 API·유료 API·로컬 선택 + 폴백 순서 + 연결 테스트) — §4.4.
8. **로컬 LLM 리소스 관리**(언로드/양자화) + **STT/TTS 지연 최적화**(스트리밍/캐시).
9. 게이미피케이션(Streak/레벨/배지) + 홈 위젯.
10. `_cred_api.txt` → `secrets/` 이관, 사용량 상한.
11. 테스트.

---

## 13. 열린 질문 (확정 필요)

1. **이식 방식**: 코드 복사 vs 패키지 의존 vs 별도 프로세스?
2. **OCR 엔진**: PaddleOCR GPU 유지 vs 경량 대안?
3. **로컬 Whisper 구현체**: faster-whisper vs whisper.cpp, 모델 크기.
4. **채점 피드백 수준**: 교정만 vs 점수화 vs 상위 문장 예시까지.
5. **그림 보고 말하기**: 이미지 소스(사진 업로드 vs 저장된 페이지 이미지).
6. **게이미피케이션 규칙**: Streak/레벨/배지 구체 규칙.
7. **비용 상한**: API 일일 사용량 한도.
8. **LLM 공급자 기본값**: 기본을 무료 API로 할지, 로컬로 할지(설정창 초기값).
9. **로컬 양자화 모델**: qwen3 14b/8b의 Q4 등 구체 모델.
10. **유료 API 제공자**: 어떤 유료 API(OpenAI/Anthropic 등)를 지원할지.

---

## 14. 참고
- roadmap: [roadmap.md](roadmap.md) §2.6 · §3 · §4(P6) · §5.1(#4,#5) · §7
- 기존 구현: `../../../snap2read_v2/README.md`, `../../../snap2read_v2/server.py`
- 모듈 5(진도 자동 입력 연계): [Module5-수업진도.md](Module5-수업진도.md)
