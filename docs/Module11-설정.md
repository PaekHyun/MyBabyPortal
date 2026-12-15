# 모듈 11 — 설정 (⚙️) 개발 명세

> 상단 탭의 **⚙️** 아이콘. 관리자 코드 없이 진입한다.
> 모듈별 옵션을 탭으로 구분해 한 곳에서 관리한다.

## 1. 목표
- 캘린더/아이 일기/부모 일기/진도/영어/게시판/노트의 **모듈별 설정**을 한 화면에 모은다.
- 아직 정의되지 않은 모듈은 **"준비 중"** 자리만 둔다(추후 확장).

## 2. 탭 구성
`캘린더 · 아이 일기 · 부모 일기 · 진도 · 영어 · 게시판 · 노트`

## 3. 항목
| 탭 | 항목 | 값 | 비고 |
|---|---|---|---|
| 캘린더 | 구글 동기화 주기 | 5~120분, 5분 단위(기본 10) | `google_calendar.json: sync_minutes` |
| 게시판 | 글쓴이 이름 | 이름 목록(기본 [엄마, 아빠, 시연]) | 게시판 글쓰기 **드롭다운**에 사용 |
| 게시판 | 본문 줄간격 | 1.0~3.0(기본 1.6) | 게시판 본문 표시 |
| 부모 일기 | 본문 줄간격 | 1.0~3.0(기본 1.6) | 부모 일기 목록 본문 표시 |
| **영어** | **LLM(번역·교정)** | 무료 API(Groq/Gemini)·유료 API·로컬(qwen3) + 폴백 순서 | 연결 테스트. 키는 `secrets/_cred_key.json` |
| **영어** | **STT(음성→텍스트)** | Groq Whisper · 로컬 Whisper | — |
| **영어** | **발음평가** | 없음(기본, STT 보조) · 발음평가 API(Azure Speech 등) | 정밀 모드 |
| 아이 일기·진도·노트 | (준비 중) | — | 추후 수정 예정 |

## 4. API (`/api/v1/settings`)
| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/settings` | 설정 조회(비밀값 아님) — 프론트 공용 |
| PUT | `/settings` | 설정 변경. 본문 JSON으로 항목 지정 |

### PUT 본문 예
```json
{ "sync_minutes": 15,
  "board_authors": ["엄마", "아빠", "시연"],
  "pa_line_height": 1.8,
  "bd_line_height": 2.0 }
```
검증: `sync_minutes` 5~120·5분단위, `board_authors` 최소 1개, `*_line_height` 1.0~3.0.

## 5. 저장 위치
- `sync_minutes` → `data/secrets/google_calendar.json`(기존 캘린더 설정과 공유)
- 그 외(`board_authors`, `pa_line_height`, `bd_line_height`, **영어 LLM/STT/발음 엔진 선택**) → `settings` 테이블(key-value)
- **API 키 자체**는 `data/secrets/_cred_key.json`(git 제외)에만 저장. `settings`엔 **엔진·폴백 순서**만 기록.

## 6. 프론트
- 파일: `app/static/js/settings.js` — `viewSettings()` (공통 유틸 `loadCfg()`, `lhOf()`는 `app/static/js/core.js`)
- 줄바꿈 표시 공용 헬퍼: `nl2br()` (esc 후 `\n` → `<br>`)

## 7. 구현 현황 (2026-12-14 · MyBabyPortal)
- **동작**: 설정 탭(코드 없이 진입), 캘린더 동기화 주기, 게시판 글쓴이·줄간격, 부모 일기 줄간격
- **저장 UI**: **탭당 저장 버튼 1개**(`💾 설정 저장`). 영어 탭은 모든 입력(발음평가·줄간격·TTS·권끝 넘기기·LLM)을 **한 번에 저장**
- **영어 탭(동작)**:
  - **LLM 용도별(공통/따라읽기/그림보고말하기) × 1·2·3순위 폴백**(groq/gemini/openai/ollama, base_url·model). 그림보고 말하기는 **비전 모델** 지정
  - **TTS**: 목소리(여/남)·**기준속도(1.25×, mp3 생성)**·**권 끝에서 넘기기**
  - **줄간격**: 영어·한글 본문 줄간격(1.0~3.0)
  - **한국어 글자 크기**: 따라읽기·그림모드 번역(한글) 글자(14~40px, 기본 22, `en_ko_font_size`)
  - **발음평가(Azure Speech Pronunciation)**: 리전·키. **키 없으면 말하기 평가 체크박스 비활성**(백엔드 400)
- **자격증명 파일**: `data/secrets/_cred_key.json`(또는 `secrets/_cred_key.json`). 화면 입력 > 파일, git 제외. LLM은 `llm`/`llm2`/`llm3`(공통)·`llm_read`/`llm_picture`(+`2`/`3`) 섹션
- **검증**: `GET/PUT /settings` 실행(줄간격·TTS·wrap·LLM 용도별·키 파일 인식) 통과
- **미구현**: 아이 일기·진도·노트 세부 설정(자리만)

## 8. 참고
- [Module2-Calendar.md](Module2-Calendar.md) · [Module3-아이일기장.md](Module3-아이일기장.md) · [Module4-엄마아빠일기장.md](Module4-엄마아빠일기장.md) · [Module7-가족게시판.md](Module7-가족게시판.md)
