"""모듈 5 — 성장 탭: 매일의 공부 누적 (할당량 없음 — 매일매일 쌓이기만 한다).

- 수동 과목(국어·수학·영어=분, 독서=권 등): 직접 입력(value).
- 자동 과목(영어 말하기): 포털 영어 학습 녹음 시간 합(english_attempts.duration_sec, WAV 헤더에서 계산).
- 그래프: 일별 막대 = 과목별 '기준 대비 비율'(value/baseline)의 합(스택) — 기준 1.0 = 과목별 일일 표준.
- 기준값(baseline)·과목은 설정에서 관리(추가/수정). 자동 과목은 이름·종류·삭제 고정, 기준만 조정.
- 내일은 오늘보다 많이 — 할당량 상한을 두지 않고, 어제 대비 증감 표시로 격려.
"""
from __future__ import annotations

import datetime as _dt

from fastapi import APIRouter, HTTPException, Query

from .. import db, llm, utils

router = APIRouter(prefix="/api/v1/progress", tags=["progress"])

_KINDS = {"minutes": "분", "books": "권", "count": "개"}


def _to_float(v, msg: str = "값은 숫자여야 해요") -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        raise HTTPException(400, msg)


def _to_int(v, msg: str) -> int:
    try:
        return int(v)
    except (TypeError, ValueError):
        raise HTTPException(400, msg)


def _subjects() -> list:
    rows = db.query("SELECT id, name, kind, baseline, auto, sort FROM progress_subjects ORDER BY sort, id")
    return [dict(r) for r in rows]


@router.get("/status")
def status():
    return {"implemented": True, "note": "성장 — 오늘 한 만큼이 매일매일 쌓인다(할당량 없음)"}


@router.get("/subjects")
def list_subjects():
    return {"subjects": _subjects()}


@router.post("/subjects")
def create_subject(payload: dict):
    name = (payload.get("name") or "").strip()
    kind = (payload.get("kind") or "minutes").strip()
    baseline = _to_float(payload.get("baseline"), "기준값은 숫자여야 해요")
    if not name:
        raise HTTPException(400, "과목 이름을 입력해요")
    if kind not in _KINDS:
        raise HTTPException(400, "과목 종류는 분/권/개 중 하나여야 해요")
    if baseline <= 0:
        raise HTTPException(400, "기준값은 0보다 커야 해요")
    with db.tx() as c:
        nxt = c.execute("SELECT COALESCE(MAX(sort), 0) FROM progress_subjects").fetchone()[0] + 1
        cur = c.execute("INSERT INTO progress_subjects(name, kind, baseline, auto, sort, created_at) "
                        "VALUES (?,?,?,0,?,?)",
                        (name, kind, baseline, nxt, utils.now_iso()))
        return {"id": cur.lastrowid}


@router.patch("/subjects/{sid}")
def update_subject(sid: int, payload: dict):
    sub = db.query_one("SELECT * FROM progress_subjects WHERE id=?", (sid,))
    if not sub:
        raise HTTPException(404, "과목을 찾을 수 없어요")
    name = sub["name"]
    kind = sub["kind"]
    baseline = sub["baseline"]
    if "name" in payload:
        name = (payload.get("name") or "").strip()
    if "kind" in payload:
        kind = (payload.get("kind") or "").strip()
    if "baseline" in payload:
        baseline = _to_float(payload.get("baseline"), "기준값은 숫자여야 해요")
    if sub["auto"] and ("name" in payload or "kind" in payload):
        raise HTTPException(400, "자동 과목(포털 녹음)은 이름·종류를 바꿀 수 없어요 — 기준값만 조정 가능")
    if not name:
        raise HTTPException(400, "과목 이름을 입력해요")
    if kind not in _KINDS:
        raise HTTPException(400, "과목 종류는 분/권/개 중 하나여야 해요")
    if baseline <= 0:
        raise HTTPException(400, "기준값은 0보다 커야 해요")
    with db.tx() as c:
        c.execute("UPDATE progress_subjects SET name=?, kind=?, baseline=? WHERE id=?",
                  (name, kind, baseline, sid))
    return {"ok": True}


@router.delete("/subjects/{sid}")
def delete_subject(sid: int):
    sub = db.query_one("SELECT * FROM progress_subjects WHERE id=?", (sid,))
    if not sub:
        raise HTTPException(404, "과목을 찾을 수 없어요")
    if sub["auto"]:
        raise HTTPException(400, "자동 과목은 삭제할 수 없어요")
    n = db.query_one("SELECT COUNT(*) AS n FROM progress_logs WHERE subject_id=?", (sid,))["n"]
    if n:
        raise HTTPException(409, f"이 과목의 기록이 {n}건 있어요 — 기록 보호를 위해 삭제할 수 없어요")
    with db.tx() as c:
        c.execute("DELETE FROM progress_subjects WHERE id=?", (sid,))
    return {"ok": True}


@router.get("/logs")
def list_logs(from_: str | None = Query(None, alias="from"), to: str | None = None):
    sql = "SELECT * FROM progress_logs"
    params: list = []
    if from_ or to:
        sql += " WHERE log_date BETWEEN ? AND ?"
        params = [from_ or "1900-01-01", to or "2999-12-31"]
    sql += " ORDER BY log_date DESC"
    return {"logs": [dict(r) for r in db.query(sql, tuple(params))]}


@router.post("/logs")
def create_log(payload: dict):
    """수동 과목 일별 기록 upsert — (과목, 날짜)당 1행. 자동 과목은 거부(녹음에서 자동 합산)."""
    sid = _to_int(payload.get("subject_id"), "과목을 선택해요")
    value = _to_float(payload.get("value"), "값은 숫자여야 해요")
    if value < 0:
        raise HTTPException(400, "값은 0 이상이어야 해요")
    date = (payload.get("log_date") or utils.now_iso()[:10]).strip()
    sub = db.query_one("SELECT * FROM progress_subjects WHERE id=?", (sid,))
    if not sub:
        raise HTTPException(404, "과목을 찾을 수 없어요")
    if sub["auto"]:
        raise HTTPException(400, "자동 과목은 포털 녹음에서 자동으로 기록돼요 — 직접 입력은 불가")
    note = payload.get("note")
    with db.tx() as c:
        row = c.execute("SELECT id FROM progress_logs WHERE subject_id=? AND log_date=?", (sid, date)).fetchone()
        if row:
            c.execute("UPDATE progress_logs SET value=?, minutes=?, note=COALESCE(?, note), created_at=? WHERE id=?",
                      (value, int(round(value)) if sub["kind"] == "minutes" else value, note, utils.now_iso(), row["id"]))
            lid = row["id"]
        else:
            cur = c.execute("INSERT INTO progress_logs(subject_id, log_date, minutes, value, note, source, created_at) "
                            "VALUES (?,?,?,?,?,?,?)",
                            (sid, date, int(round(value)) if sub["kind"] == "minutes" else None,
                             value, note, "manual", utils.now_iso()))
            lid = cur.lastrowid
        # 그 날의 평가 캐시는 무효화 — 기록이 바뀌면 다시 생성하게 한다
        c.execute("DELETE FROM progress_evaluations WHERE log_date=?", (date,))
    return {"ok": True, "id": lid}


@router.get("/daily")
def daily(from_: str | None = Query(None, alias="from"), to: str | None = None):
    """일별 누적 — 과목별 값 + 기준 대비 비율(units) + 합계. 자동 과목은 녹음 시간(분)으로 합산."""
    tdy = _dt.date.today()
    try:
        d_from = _dt.date.fromisoformat(from_) if from_ else tdy - _dt.timedelta(days=29)
        d_to = _dt.date.fromisoformat(to) if to else tdy
    except ValueError:
        raise HTTPException(400, "날짜 형식이 잘못됐어요 (YYYY-MM-DD)")
    if d_to < d_from or (d_to - d_from).days > 400:
        raise HTTPException(400, "날짜 범위가 잘못됐어요 (최대 400일)")
    subjects = _subjects()
    # 정규화: 과목 수로 나눠 '모든 과목 만근 = 1.0' 기준선을 의미 있게 만든다
    # (과목별 share = (입력값÷기준값)÷과목수 — 국어 +10분은 국어 막대(하루의 1/N)의 1/3 추가)
    n_sub = max(1, len([s for s in subjects if s["baseline"]]))
    f_s, t_s = d_from.isoformat(), d_to.isoformat()
    manual = {}
    for r in db.query("SELECT subject_id, log_date, value, minutes FROM progress_logs "
                      "WHERE log_date BETWEEN ? AND ?", (f_s, t_s)):
        v = r["value"]
        if v is None:
            v = r["minutes"] or 0
        manual[(r["subject_id"], r["log_date"])] = float(v or 0)
    auto_min = {}
    for r in db.query("SELECT substr(created_at,1,10) AS d, SUM(duration_sec)/60.0 AS m FROM english_attempts "
                      "WHERE duration_sec IS NOT NULL AND substr(created_at,1,10) BETWEEN ? AND ? GROUP BY d",
                      (f_s, t_s)):
        auto_min[r["d"]] = float(r["m"] or 0)
    days = []
    d = d_from
    while d <= d_to:
        ds = d.isoformat()
        items = []
        total = 0.0
        for s in subjects:
            val = round(auto_min.get(ds, 0.0), 1) if s["auto"] else manual.get((s["id"], ds), 0.0)
            ratio = round(val / s["baseline"], 3) if s["baseline"] else 0.0   # 달성률(기준=1.0)
            units = round(ratio / n_sub, 3)                                    # 막대 share(만근 합=1.0)
            total += units
            items.append({"subject_id": s["id"], "name": s["name"], "kind": s["kind"],
                          "value": val, "units": units, "ratio": ratio,
                          "baseline": s["baseline"], "auto": s["auto"]})
        days.append({"date": ds, "total": round(total, 3), "items": items})
        d += _dt.timedelta(days=1)
    return {"subjects": subjects, "days": days, "kinds": _KINDS, "subject_count": n_sub}


# ── 성장 평가(LLM 분석) — 날짜별 캐시(progress_evaluations), 기록 변경 시 무효화 ──────────

_EVAL_SYSTEM = (
    "너는 아이의 다정한 한국어 공부 코치다. 아래 하루 학습 데이터를 보고 한국어로 코멘트를 쓴다(2~4문장).\n"
    "규칙:\n"
    "- 잘한 과목은 숫자와 함께 구체적으로 칭찬한다(예: '오늘 독서 7권! 어제보다 2권 더 읽었어요!').\n"
    "- 부족했던 과목은 다정하게 언급하고, 내일에 해볼 구체적 행동 1가지를 제안한다.\n"
    "- '단위'·'비율' 같은 어려운 말 대신 분·권 수 등 아이가 알아들을 말로 표현한다.\n"
    "- 긍정적이고 격려하는 어조. 혼내거나 재촉하지 않는다.\n"
    "- 모든 과목을 다 했다면 축하하고, 그 날 데이터가 없으면 한 과목부터 시작해 보자고 격려한다."
)


def _f(v) -> str:
    v = float(v or 0)
    return str(int(v)) if v.is_integer() else f"{v:.1f}"


def _eval_user_prompt(d: str) -> str:
    """평가 user prompt — 그 날 + 전일 비교 + 최근 7일 추이 + 아이 이름."""
    day = daily(from_=d, to=d)["days"][0]
    prev_ds = (_dt.date.fromisoformat(d) - _dt.timedelta(days=1)).isoformat()
    prev = daily(from_=prev_ds, to=prev_ds)["days"][0]
    week = daily(from_=(_dt.date.fromisoformat(d) - _dt.timedelta(days=6)).isoformat(), to=d)["days"]
    kid_row = db.query_one("SELECT value FROM settings WHERE key='kid_name'")
    kid = (kid_row["value"] if kid_row else "") or ""
    prev_by_id = {it["subject_id"]: it for it in prev["items"]}
    lines = [f"날짜: {d}" + (f" · 아이 이름: {kid}" if kid else "")]
    for it in day["items"]:
        p = prev_by_id.get(it["subject_id"])
        pv = p["value"] if p else 0.0
        diff = round(it["value"] - pv, 1)
        unit = _KINDS.get(it["kind"], "")
        delta = (f", 전일 대비 {_f(abs(diff))}{unit} {'늘었음' if diff >= 0 else '줄었음'}"
                 if diff else ", 전일과 동일")
        lines.append(f"- {it['name']}: {_f(it['value'])}{unit} "
                     f"(하루 기준 {_f(it['baseline'])}{unit}, 달성률 {_f(it['ratio'] * 100)}%){delta}"
                     + (" · 자동 기록(포털 영어 녹음 시간)" if it["auto"] else ""))
    week_lines = []
    for w in week:
        ach = sum(it["ratio"] for it in w["items"])
        week_lines.append(f"{w['date'][5:]} 달성률 {_f(ach * 100)}%")
    lines.append("최근 7일 (모든 과목 달성률 합, 100% = 모든 과목이 하루 기준을 채움): " + ", ".join(week_lines))
    lines.append("참고: '달성률'은 과목별 하루 기준 대비 비율. 자동 과목 = 포털 영어 학습의 녹음 시간 합.")
    return "\n".join(lines)


@router.get("/evaluation")
def get_evaluation(date: str | None = None):
    """날짜별 평가 캐시 조회 — {evaluation: {log_date,text,created_at}|null, llm_ready}."""
    d = (date or _dt.date.today().isoformat()).strip()
    try:
        _dt.date.fromisoformat(d)
    except ValueError:
        raise HTTPException(400, "날짜 형식이 잘못됐어요 (YYYY-MM-DD)")
    row = db.query_one("SELECT log_date, text, created_at FROM progress_evaluations WHERE log_date=?", (d,))
    return {"date": d, "evaluation": dict(row) if row else None, "llm_ready": llm.is_available("eval")}


@router.post("/evaluate")
def evaluate(payload: dict):
    """평가 생성(LLM scope='eval' — 없으면 공통 LLM 폴백). 날짜별 캐시, refresh=True면 재생성."""
    d = (payload.get("date") or _dt.date.today().isoformat()).strip()
    try:
        _dt.date.fromisoformat(d)
    except ValueError:
        raise HTTPException(400, "날짜 형식이 잘못됐어요 (YYYY-MM-DD)")
    if not payload.get("refresh"):
        row = db.query_one("SELECT text, created_at FROM progress_evaluations WHERE log_date=?", (d,))
        if row:
            return {"date": d, "text": row["text"], "created_at": row["created_at"], "cached": True}
    if not llm.is_available("eval"):
        raise HTTPException(400, "평가 LLM이 없어요 — 설정 → 성장에서 평가 LLM을 연결해요 (공통 LLM이 설정돼 있으면 그것도 사용돼요)")
    try:
        text = (llm._call(_EVAL_SYSTEM, _eval_user_prompt(d), scope="eval") or "").strip()
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"평가 생성 실패 — {type(e).__name__}: {str(e)[:140]}")
    if not text:
        raise HTTPException(502, "평가 응답이 비어 있어요 — 다시 시도해요")
    now = utils.now_iso()
    with db.tx() as c:
        c.execute("INSERT INTO progress_evaluations(log_date, text, created_at) VALUES (?,?,?) "
                  "ON CONFLICT(log_date) DO UPDATE SET text=excluded.text, created_at=excluded.created_at",
                  (d, text, now))
    return {"date": d, "text": text, "created_at": now, "cached": False,
            "engine": llm._last_call.get("engine", "")}