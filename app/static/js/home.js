// ── 모듈 1: 홈 ────────────────────────────────
import { api, esc, fmtWhen, view } from "./core.js";

export async function viewHome() {
  const d = await api("/home/widgets");
  const v = view();
  const kd = d.key_dates.map((k) => `<li><span class="pill">${esc(k.dday || "")}</span>${esc(k.label)} <span class="tag">${esc(k.date)}</span></li>`).join("") || `<li class="muted">예정된 기념일 없음</li>`;
  const ev = d.events.map((e) => `<li>${esc(e.summary || "(제목없음)")} <span class="tag">${esc(fmtWhen(e.start_at))}</span></li>`).join("") || `<li class="muted">일정 없음</li>`;
  const ki = d.diary_kid.map((x) => `<li>${esc(x.diary_date)} ${esc(x.title || "")}</li>`).join("") || `<li class="muted">없음</li>`;
  const pa = d.diary_parents.map((x) => `<li>${esc(x.diary_date)} ${esc(x.author)} ${esc(x.title || "")}</li>`).join("") || `<li class="muted">없음</li>`;
  const bd = d.board.map((x) => `<li>${esc(x.author)} ${esc((x.body || "").slice(0, 50))}</li>`).join("") || `<li class="muted">없음</li>`;
  const gm = d.gamification.map((g) => `<li>Lv.${g.level} · ${g.points}pt</li>`).join("") || `<li class="muted">기록 없음</li>`;
  v.innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <div class="big">${esc(d.today)}</div>
      <div class="muted">가족 허브 · 왼쪽 탭에서 각 모듈로 이동</div>
    </div>
    <div class="grid">
      <div class="card"><h3>기념일 · D-Day</h3><ul>${kd}</ul></div>
      <div class="card"><h3>다가오는 일정</h3><ul>${ev}</ul></div>
      <div class="card"><h3>아이 일기</h3><ul>${ki}</ul></div>
      <div class="card"><h3>부모 일기</h3><ul>${pa}</ul></div>
      <div class="card"><h3>가족 게시판</h3><ul>${bd}</ul></div>
      <div class="card"><h3>영어 진행</h3><ul>${gm}</ul></div>
    </div>`;
}
