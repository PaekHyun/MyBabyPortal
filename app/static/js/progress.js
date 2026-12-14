// ── 모듈 5: 진도 ────────────────────────────────
import { api, post, $, esc, today, view } from "./core.js";

export async function viewProgress() {
  const s = await api("/progress/status");
  const d = await api("/progress/logs");
  const rows = d.logs.map((l) => `<li>${esc(l.log_date)} ${esc(l.note || "")} ${l.minutes ? l.minutes + "분" : ""}</li>`).join("") || `<li class="muted">기록 없음</li>`;
  view().innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <h3>수업 진도 (구현 미정)</h3>
      <div class="muted">${esc(s.note)}</div>
      <div class="row" style="margin-top:10px">
        <input type="date" id="pgDate" value="${today()}" />
        <input class="grow" id="pgNote" placeholder="오늘 한 공부(간단 기록)" />
        <input style="width:80px" id="pgMin" placeholder="분" />
        <button class="primary" id="pgAdd">기록</button>
      </div>
    </div>
    <div class="card"><h3>학습 로그</h3><ul>${rows}</ul></div>`;
  $("#pgAdd").onclick = async () => {
    await post("/progress/logs", { log_date: $("#pgDate").value, note: $("#pgNote").value, minutes: $("#pgMin").value || null });
    viewProgress();
  };
}
