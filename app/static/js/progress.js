// ── 모듈 5: 성장 — 매일의 공부 누적 (할당량 없음, 쌓이기만 한다) ─────────────────
import { api, post, $, esc, today, view } from "./core.js";

// 파스텔 팔레트 — 과목 sort 순서대로 스택 색
const PALETTE = ["#a8d8ea", "#c3e8bd", "#f7c5a8", "#d5c6f0", "#f4b8c1",
  "#f0e2a8", "#bcd5f7", "#e6b8a2", "#b5eadd", "#f2b5d4"];
const KIND_LABEL = { minutes: "분", books: "권", count: "개" };

let _range = 30;        // 그래프 기간(일) — 7/30/90 선택
let _date = today();    // 입력 카드 날짜(과거 날짜도 수정 가능)
let _flash = "";        // 저장 후 메시지 — 리렌더 후에도 유지되도록 렌더에 실려 나감

const shiftDate = (ds, n) => {
  const [y, m, d] = ds.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
};
const fmt = (u) => String(parseFloat(Number(u).toFixed(2)));

// ── SVG 스택 막대 그래프 — 일별 '기준 대비 비율' 합, 오른쪽으로 늘어감 ──
function chartSvg(days) {
  const W = 880, H = 250, PL = 36, PR = 10, PT = 16, PB = 26;
  const plotW = W - PL - PR, plotH = H - PT - PB;
  const maxT = Math.max(1, ...days.map((d) => d.total));
  const niceMax = Math.ceil(maxT * 2) / 2;             // 0.5 단위 올림
  const n = days.length;
  const slot = plotW / Math.max(n, 1);
  const bw = Math.max(3, Math.min(26, slot - 4));
  const tdy = today();
  let out = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="매일 성장 그래프">`;
  // y 그리드 + 라벨 (0 · 절반 · max)
  for (const frac of [0, 0.5, 1]) {
    const y = PT + plotH * (1 - frac);
    out += `<line x1="${PL}" y1="${y.toFixed(1)}" x2="${W - PR}" y2="${y.toFixed(1)}" stroke="#f0ede6" stroke-width="1"/>`;
    out += `<text x="${PL - 5}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="9" fill="#b0a898">${(niceMax * frac).toFixed(niceMax < 2 ? 1 : 0)}</text>`;
  }
  // 기준선 1.0 (과목별 일일 표준 = 막대 높이 1)
  if (niceMax >= 1) {
    const y = PT + plotH * (1 - 1 / niceMax);
    out += `<line x1="${PL}" y1="${y.toFixed(1)}" x2="${W - PR}" y2="${y.toFixed(1)}" stroke="#e8b4b8" stroke-width="1" stroke-dasharray="5 4"/>`;
    out += `<text x="${W - PR}" y="${(y - 4).toFixed(1)}" text-anchor="end" font-size="9" fill="#d98d94">기준 1.0</text>`;
  }
  const step = Math.max(1, Math.ceil(n / 9));
  days.forEach((d, i) => {
    const x = PL + slot * i + (slot - bw) / 2;
    let yCur = PT + plotH;
    d.items.forEach((it, j) => {
      if (it.units <= 0) return;
      const h = Math.max(plotH * it.units / niceMax, 0.6);
      yCur -= h;
      const color = PALETTE[j % PALETTE.length];
      const tip = `${d.date} · ${it.name} ${fmt(it.value)}${KIND_LABEL[it.kind] || ""} (${fmt(it.units)})`;
      out += `<rect x="${x.toFixed(1)}" y="${yCur.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="${color}" rx="1.5"><title>${esc(tip)}</title></rect>`;
    });
    if (i % step === 0 || i === n - 1) {
      const isT = d.date === tdy;
      out += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 9}" text-anchor="middle" font-size="9" fill="${isT ? "var(--accent)" : "#b0a898"}"${isT ? ` font-weight="700"` : ""}>${d.date.slice(5)}</text>`;
    }
  });
  out += `</svg>`;
  return out;
}

export async function viewProgress() {
  const v = view();
  v.innerHTML = `<div class="card muted">불러오는 중…</div>`;
  let subJ, dayJ, yestJ, chartJ;
  try {
    [subJ, dayJ, yestJ, chartJ] = await Promise.all([
      api("/progress/subjects"),
      api(`/progress/daily?from=${_date}&to=${_date}`),
      api(`/progress/daily?from=${shiftDate(_date, -1)}&to=${shiftDate(_date, -1)}`),
      api(`/progress/daily?from=${shiftDate(today(), -(_range - 1))}&to=${today()}`),
    ]);
  } catch (e) {
    v.innerHTML = `<div class="card"><div class="muted">불러오기 실패: ${esc(e.message || String(e))}</div></div>`;
    return;
  }
  const subjects = subJ.subjects || [];
  const manual = subjects.filter((s) => !s.auto);
  const autos = subjects.filter((s) => s.auto);
  const day = (dayJ.days || [])[0];
  const yest = (yestJ.days || [])[0];

  // ── 입력 카드: 날짜 + 수동 과목 입력 + 자동 과목 표시 + 저장 ──
  const itemOf = (d, sid) => ((d || {}).items || []).find((x) => x.subject_id === sid);
  let cmp = "";
  if (day && yest) {
    const diff = day.total - yest.total;
    if (_date === today()) {
      cmp = diff > 0.005 ? `<b style="color:var(--ok)">어제보다 +${fmt(diff)} 🎉 더 했어요!</b>`
        : diff < -0.005 ? `<span style="color:var(--warn)">어제보다 ${fmt(-diff)} 적어요 — 내일은 더 해볼까요?</span>`
          : `<span class="muted">어제와 같아요</span>`;
    } else {
      cmp = `<span class="muted">전날 대비 ${diff >= 0 ? "+" : "−"}${fmt(Math.abs(diff))}</span>`;
    }
  }
  const inputs = manual.map((s) => {
    const it = itemOf(day, s.id);
    return `<label style="display:inline-flex;align-items:center;gap:5px;background:#fffdf7;border:1px solid var(--line);border-radius:10px;padding:6px 10px">
      <span>${esc(s.name)}</span>
      <input type="number" min="0" step="any" data-pg-in="${s.id}" value="${it && it.value ? it.value : ""}"
        placeholder="기준 ${fmt(s.baseline)}" style="width:76px" aria-label="${esc(s.name)}" />
      <span class="muted">${KIND_LABEL[s.kind] || s.kind}</span></label>`;
  }).join("");
  const autoRows = autos.map((s) => {
    const it = itemOf(day, s.id);
    return `<div class="muted" style="margin-top:6px">🎙 ${esc(s.name)}: <b>${it ? fmt(it.value) : 0}분</b> <span style="font-size:11px">(포털 녹음 시간 자동 합산 — 기준 ${fmt(s.baseline)}분)</span></div>`;
  }).join("");

  // ── 그래프 카드 부연: 기간 합계·일평균 ──
  const cdays = chartJ.days || [];
  const sumT = cdays.reduce((a, d) => a + d.total, 0);
  const avgT = cdays.length ? sumT / cdays.length : 0;
  const anyData = cdays.some((d) => d.total > 0);

  v.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <h3 style="margin:0 0 6px">🌱 ${_date === today() ? "오늘의" : esc(_date) + "의"} 성장</h3>
      <div class="row" style="align-items:center;gap:8px">
        <input type="date" id="pgDate" value="${_date}" max="${today()}" style="width:150px" />
        <b style="font-size:17px">${day ? fmt(day.total) : 0}</b><span class="muted">기준 단위</span>
        <span style="margin-left:auto">${cmp}</span>
      </div>
      <div class="row" style="flex-wrap:wrap;gap:8px;margin-top:10px">${inputs || `<span class="muted">수동 과목이 없어요 — 설정 → 성장에서 추가하세요.</span>`}</div>
      ${autoRows}
      <div class="row" style="margin-top:12px">
        <button class="primary" id="pgSave">💾 저장</button>
        <span class="muted" id="pgMsg">${esc(_flash)}</span>
      </div>
      <div class="muted" style="margin-top:8px;font-size:12px">값을 비우면 저장하지 않아요(기존 기록 유지). 기준 단위 = 입력값 ÷ 과목 기준값 — 과목별로 "하루 표준"이 1.0이에요.</div>
    </div>
    <div class="card">
      <div class="row" style="align-items:center">
        <h3 style="margin:0">📈 매일 성장</h3>
        <span style="margin-left:auto" class="row">
          ${[7, 30, 90].map((r) => `<button class="ghost pg-range ${r === _range ? "active" : ""}" data-range="${r}" style="padding:3px 10px">${r}일</button>`).join("")}
        </span>
      </div>
      <div class="muted" style="margin:6px 0 8px">기간 합계 <b>${fmt(sumT)}</b> · 일평균 <b>${fmt(avgT)}</b> 기준 단위 — 막대에 마우스를 올리면 과목별 상세</div>
      ${anyData ? chartSvg(cdays) : `<div class="muted" style="padding:30px 0;text-align:center">아직 기록이 없어요 — 위에서 오늘 공부를 입력해 보세요! 🌱</div>`}
      <div class="row" style="flex-wrap:wrap;gap:10px;margin-top:8px">
        ${subjects.map((s, j) => `<span class="muted" style="display:inline-flex;align-items:center;gap:4px;font-size:12px">
          <i style="width:10px;height:10px;border-radius:3px;background:${PALETTE[j % PALETTE.length]};display:inline-block"></i>
          ${esc(s.name)}${s.auto ? " 🎙" : ""} (기준 ${fmt(s.baseline)}${KIND_LABEL[s.kind] || ""})</span>`).join("")}
      </div>
    </div>`;
  _flash = "";

  // ── 바인딩 ──
  $("#pgDate").onchange = () => { _date = $("#pgDate").value || today(); viewProgress(); };
  document.querySelectorAll(".pg-range").forEach((b) => {
    b.onclick = () => { _range = Number(b.dataset.range); viewProgress(); };
  });
  $("#pgSave").onclick = async () => {
    const msg = $("#pgMsg");
    msg.textContent = "저장 중…";
    try {
      let n = 0;
      for (const inp of document.querySelectorAll("[data-pg-in]")) {
        const raw = inp.value.trim();
        if (raw === "") continue;                       // 빈칸 = 기존 기록 유지
        await post("/progress/logs", { subject_id: Number(inp.dataset.pgIn), log_date: _date, value: Number(raw) });
        n++;
      }
      _flash = n ? `${n}건 저장했어요 ✓` : "변경된 값이 없어요.";
      setTimeout(() => viewProgress(), 400);            // 카드·그래프·비교 갱신 — 메시지는 _flash로 유지
    } catch (e) {
      msg.textContent = "저장 실패: " + (e.message || e);
    }
  };
}