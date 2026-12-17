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

from .. import db, utils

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
            units = round(val / s["baseline"], 3) if s["baseline"] else 0.0
            total += units
            items.append({"subject_id": s["id"], "name": s["name"], "kind": s["kind"],
                          "value": val, "units": units, "baseline": s["baseline"], "auto": s["auto"]})
        days.append({"date": ds, "total": round(total, 3), "items": items})
        d += _dt.timedelta(days=1)
    return {"subjects": subjects, "days": days, "kinds": _KINDS}