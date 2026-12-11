"""모듈 5 — 아이 수업 진도 상황 표 (구현 미정 · 자리만 확보).

위치(라우팅)와 데이터 틀(progress_*)만 제공. 화면·기능 상세는 모듈 6 이후 확정.
"""
from __future__ import annotations

from fastapi import APIRouter

from .. import db, utils

router = APIRouter(prefix="/api/v1/progress", tags=["progress"])


@router.get("/status")
def status():
    return {"implemented": False, "note": "구현 미정 — 모듈 6(영어 도구) 이후 방향 결정"}


@router.get("/logs")
def list_logs(from_: str | None = None, to: str | None = None):
    sql = "SELECT * FROM progress_logs"
    params: list = []
    if from_ or to:
        sql += " WHERE log_date BETWEEN ? AND ?"
        params = [from_ or "1900-01-01", to or "2999-12-31"]
    sql += " ORDER BY log_date DESC"
    return {"logs": [dict(r) for r in db.query(sql, tuple(params))]}


@router.post("/logs")
def create_log(payload: dict):
    with db.tx() as c:
        cur = c.execute("INSERT INTO progress_logs(subject_id, log_date, minutes, note, source, created_at) "
                        "VALUES (?,?,?,?,?,?)",
                        (payload.get("subject_id"), payload.get("log_date") or utils.now_iso()[:10],
                         payload.get("minutes"), payload.get("note", ""), "manual", utils.now_iso()))
        return {"id": cur.lastrowid}
