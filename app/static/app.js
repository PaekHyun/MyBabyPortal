// MyBabyPortal SPA — 모듈별 화면을 해시 라우팅으로 렌더링.
const API = "/api/v1";
const $ = (s, el = document) => el.querySelector(s);
const el = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; };
const esc = (s) => (s ?? "").toString().replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// 개행 보존(esc 후 줄바꿈만 <br> 로). 사용자 입력 표시용.
const nl2br = (s) => esc(s).replace(/\r?\n/g, "<br>");
const today = () => new Date().toISOString().slice(0, 10);
async function api(path, opts) {
  const r = await fetch(API + path, opts);
  if (!r.ok) throw new Error((await r.text()).slice(0, 200));
  return r.headers.get("content-type")?.includes("json") ? r.json() : r;
}
async function post(path, body) {
  return api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
}
async function patch(path, body) {
  return api(path, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
}
async function upload(path, files) {
  const fd = new FormData();
  for (const f of files) fd.append("files", f);
  return api(path, { method: "POST", body: fd });
}

const TABS = [
  ["home", "홈"], ["calendar", "캘린더"], ["kid", "아이 일기"], ["parents", "부모 일기"],
  ["progress", "진도"], ["english", "영어"], ["board", "게시판"], ["notes", "노트"],
  ["search", "검색"], ["album", "앨범"], ["settings", "⚙️"],
];
const view = () => $("#view");

function renderTabs() {
  const cur = location.hash.slice(1) || "home";
  const nav = $("#tabs");
  nav.innerHTML = "";
  for (const [key, label] of TABS) {
    const b = el(`<button class="${key === cur ? "active" : ""}">${label}</button>`);
    b.onclick = () => { location.hash = key; };
    nav.appendChild(b);
  }
}

// ── 모듈 1: 홈 ────────────────────────────────
async function viewHome() {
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

// ── 모듈 2: 캘린더 (월 그리드) ──────────────────
let CAL = { y: new Date().getFullYear(), m: new Date().getMonth(), sel: null, hidden: {}, catalog: [], labels: {}, colors: {} };
const CAL_COLORS = ["#e88f6a", "#7aa8e8", "#7ac78f", "#c58ff0", "#e8bd5f", "#e87aa8"];
const calIndex = (cid) => {
  if (!cid || cid === "local") return -1;
  const i = CAL.catalog.findIndex((c) => c.id === cid);
  return i < 0 ? -1 : i;
};
const calName = (cid) => {
  if (!cid || cid === "local") return "로컬";
  if (CAL.labels[cid]) return CAL.labels[cid];
  const i = CAL.catalog.findIndex((c) => c.id === cid);
  if (i >= 0) return CAL.catalog[i].name || "캘린더";
  return "@" in cid ? cid.split("@")[0].slice(0, 12) + "…" : cid;
};
const pad2 = (n) => String(n).padStart(2, "0");
// 일정이 해당 날짜에 걸쳐 있는지(기간 일정 포함). 날짜는 YYYY-MM-DD 문자열 비교.
const coversDate = (e, ds) => {
  const s = (e.start_at || "").slice(0, 10);
  if (!s) return false;
  let en = (e.end_at || e.start_at || "").slice(0, 10) || s;
  // 구글 종일(all-day) 일정은 종료일이 배타적(다음날) → 하루 앞으로 보정
  if (e.is_all_day && en > s) {
    const d = new Date(en + "T00:00"); d.setDate(d.getDate() - 1);
    en = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  return s <= ds && ds <= (en < s ? s : en);
};
// ISO8601(2026-12-09T21:00:00+09:00)을 보기 좋게: '2026-12-09 21:00'
const fmtWhen = (s) => {
  if (!s) return "";
  return String(s).replace("T", " ").slice(0, 16);
};
// datetime-local 입력용 변환 및 +1시간 계산
const toInput = (iso) => (iso && iso.includes("T")) ? iso.replace(" ", "T").slice(0, 16) : "";
const addHour = (s) => {
  if (!s || s.length < 16) return "";
  const d = new Date(s);
  if (isNaN(d.getTime())) return "";
  d.setHours(d.getHours() + 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

async function viewCalendar() {
  const v = view();
  const y = CAL.y, m = CAL.m;
  const first = new Date(y, m, 1);
  const startDow = first.getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const from = `${y}-${pad2(m + 1)}-01`;
  const to = `${y}-${pad2(m + 1)}-${pad2(daysInMonth)}`;
  const d = await api(`/calendar/events?from=${from}&to=${to}T23:59`);
  const kd = await api("/calendar/key-dates");
  const cat = await api("/calendar/calendars").catch(() => ({ catalog: [] }));
  CAL.catalog = (cat.catalog && cat.catalog.length) ? cat.catalog : (cat.discovered || []);
  CAL.labels = {};
  CAL.catalog.forEach((c) => { CAL.labels[c.id] = c.name || "캘린더"; });
  const evs = d.events.filter((e) => !CAL.hidden[e.calendar_id]), kds = kd.key_dates;
  const td = today();
  const sel = CAL.sel || td;

  const cells = [];
  for (let i = 0; i < startDow; i++) {
    const dt = new Date(y, m, i - startDow + 1);
    cells.push(cellHTML(dt, true, evs, kds, td, sel));
  }
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(cellHTML(new Date(y, m, day), false, evs, kds, td, sel));
  }
  while (cells.length % 7 !== 0) {
    const dt = new Date(y, m, daysInMonth + (cells.length - startDow - daysInMonth) + 1);
    cells.push(cellHTML(dt, true, evs, kds, td, sel));
  }

  // 선택한 날짜의 일정(오른쪽 패널)
  const dayEvs = evs.filter((e) => coversDate(e, sel));
  const dayKds = kds.filter((k) => k.date === sel || (k.recurring && (k.date || "").slice(5) === sel.slice(5)));
  const sp = sel.split("-");
  const dowName = ["일", "월", "화", "수", "목", "금", "토"][new Date(sel + "T00:00").getDay()];
  const dayRows = dayEvs.map((e) => `<li data-ev="${esc(e.id)}" style="cursor:pointer">
      <b>${esc((e.start_at || "").slice(11, 16) || "종일")}</b> ${esc(e.summary || "(제목없음)")}
      <span class="tag">${esc(calName(e.calendar_id))}</span>
      ${e.location ? `<span class="tag">· ${esc(e.location)}</span>` : ""}
      ${(e.attachments && e.attachments.length) ? `📎${e.attachments.length}` : ""}
    </li>`).join("") || `<li class="muted">일정 없음</li>`;
  const dayKdRows = dayKds.map((k) => `<li>🎉 <b>${esc(k.label)}</b> <span class="tag">${esc(k.dday || "")}</span></li>`).join("");
  const krows = kds.map((k) => `<li>${esc(k.date)} <b>${esc(k.label)}</b> <span class="tag">${esc(k.dday || "")}</span>${k.recurring ? ' <span class="tag">매년</span>' : ""} <button class="ghost" data-kddel="${k.id}">x</button></li>`).join("") || `<li class="muted">없음</li>`;

  v.innerHTML = `
    <div class="cal-bar">
      <button class="sw" id="calPrev">‹</button>
      <div class="m">${y}년 ${m + 1}월</div>
      <button class="sw" id="calNext">›</button>
      <button class="ghost" id="calToday">오늘</button>
      <button class="ghost" id="calSync" title="구글 캘린더 + 일기를 다시 맞춥니다">🔄 구글 동기화</button>
      <span class="muted">날짜를 클릭하면 오른쪽에 그 날의 일정이 표시됩니다.</span>
    </div>
    <div class="cal-legend">${CAL.catalog.map((c, i) => {
      const on = !CAL.hidden[c.id];
      const col = CAL_COLORS[i % CAL_COLORS.length];
      const inkStyle = on ? `color:${col};background:${col}1f;border-color:${col}` : "";
      return `<span class="chip ${on ? "on" : "off"}" data-cat="${esc(c.id)}" style="${inkStyle}"><span class="dot" style="background:${col}"></span>${esc(c.name || "캘린더")}</span>`;
    }).join("")}</div>
    <div class="cal-side">
      <div>
        <div class="cal-week">${["일", "월", "화", "수", "목", "금", "토"].map((w, i) => `<div class="${i === 0 ? "sun" : i === 6 ? "sat" : ""}">${w}</div>`).join("")}</div>
        <div class="cal-grid">${cells.join("")}</div>
      </div>
      <div>
        <div class="card" style="margin-bottom:16px">
          <div class="row" style="justify-content:space-between">
            <h3 style="margin:0">${parseInt(sp[1])}월 ${parseInt(sp[2])}일 (${dowName})</h3>
            <button class="primary" id="calAddBtn">+ 일정</button>
          </div>
          <ul style="margin-top:10px">${dayRows}</ul>
          ${dayKdRows ? `<ul>${dayKdRows}</ul>` : ""}
        </div>
        <div class="card">
          <h3>기념일 · D-Day</h3>
          <ul>${krows}</ul>
          <div class="row" style="margin-top:10px">
            <input class="grow" id="kdLabel" placeholder="기념일 이름" />
            <input id="kdY" inputmode="numeric" placeholder="년" maxlength="4" style="flex:0 0 72px;text-align:center" />
            <input id="kdM" inputmode="numeric" placeholder="월" maxlength="2" style="flex:0 0 52px;text-align:center" />
            <input id="kdD" inputmode="numeric" placeholder="일" maxlength="2" style="flex:0 0 52px;text-align:center" />
            <label class="muted" style="display:flex;align-items:center;gap:4px"><input type="checkbox" id="kdRecurring" checked /> 매년</label>
            <button class="ghost" id="kdAdd">추가</button>
          </div>
        </div>
      </div>
    </div>`;

  v.querySelector("#calPrev").onclick = () => { CAL.m--; if (CAL.m < 0) { CAL.m = 11; CAL.y--; } viewCalendar(); };
  v.querySelector("#calNext").onclick = () => { CAL.m++; if (CAL.m > 11) { CAL.m = 0; CAL.y++; } viewCalendar(); };
  v.querySelector("#calToday").onclick = () => { const n = new Date(); CAL.y = n.getFullYear(); CAL.m = n.getMonth(); CAL.sel = td; viewCalendar(); };
  v.querySelector("#calSync").onclick = async (ev) => {
    const b = ev.currentTarget; b.disabled = true; const old = b.textContent; b.textContent = "동기화 중…";
    try {
      const r = await api("/calendar/sync?calendar=main&full=true", { method: "POST" });
      const d = r.diary || {};
      const extra = (d.kid_mirrored != null) ? ` · 일기(등록 ${(d.kid_mirrored||0)+(d.parent_mirrored||0)}, 반영 ${(d.kid_edited||0)+(d.parent_edited||0)})` : "";
      b.textContent = `완료(${r.upserted})${extra}`;
    } catch (e) { b.textContent = "실패"; alert("동기화 실패: " + (e.message || e)); }
    setTimeout(() => { b.textContent = old; b.disabled = false; }, 1500);
    viewCalendar();
  };
  v.querySelector("#calAddBtn").onclick = () => openEventDialog(sel);
  v.querySelectorAll("[data-cat]").forEach((ch) => ch.onclick = () => {
    const id = ch.dataset.cat;
    if (CAL.hidden[id]) delete CAL.hidden[id]; else CAL.hidden[id] = true;
    viewCalendar();
  });
  v.querySelectorAll("[data-date]").forEach((c) => c.onclick = (e) => {
    if (e.target.closest("[data-ev]")) return;
    CAL.sel = c.dataset.date; viewCalendar();
  });
  v.querySelectorAll("[data-ev]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); openEventDetail(b.dataset.ev); });
  v.querySelector("#kdAdd").onclick = async () => {
    const label = $("#kdLabel").value.trim();
    const y = $("#kdY").value, m = $("#kdM").value, dd = $("#kdD").value;
    if (!label) return alert("기념일 이름을 입력하세요");
    if (!y || !m || !dd) return alert("연/월/일을 모두 입력하세요");
    const dateVal = `${y.padStart(4, "0")}-${m.padStart(2, "0")}-${dd.padStart(2, "0")}`;
    await post("/calendar/key-dates", { label, date: dateVal, recurring: $("#kdRecurring").checked });
    viewCalendar();
  };
  // 연/월/일 자동 이동(4자리 채우면 월로, 2자리 채우면 일로)
  [["#kdY", 4, "#kdM"], ["#kdM", 2, "#kdD"], ["#kdD", 2, null]].forEach(([sel, mx, nxt]) => {
    const inp = v.querySelector(sel); if (!inp) return;
    inp.oninput = () => {
      inp.value = inp.value.replace(/[^0-9]/g, "").slice(0, mx);
      if (nxt && inp.value.length === mx) v.querySelector(nxt).focus();
    };
  });
  v.querySelectorAll("[data-kddel]").forEach((b) => b.onclick = async () => {
    await api(`/calendar/key-dates/${b.dataset.kddel}`, { method: "DELETE" }); viewCalendar();
  });
}

function cellHTML(dt, out, evs, kds, td, sel) {
  const ds = `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  const dow = dt.getDay();
  const dayEvs = evs.filter((e) => coversDate(e, ds));
  const dayKds = kds.filter((k) => k.date === ds || (k.recurring && (k.date || "").slice(5) === ds.slice(5)));
  const evHtml = dayEvs.slice(0, 3).map((e) => {
    const ci = calIndex(e.calendar_id);
    return `<div class="ev" data-ev="${esc(e.id)}" data-cal="${ci}" title="${esc(e.summary)}">${(e.attachments && e.attachments.length) ? "📎" : ""}${esc(e.summary || "(제목없음)")}</div>`;
  }).join("");
  const kdHtml = dayKds.map((k) => `<div class="ev kd">🎉 ${esc(k.label)} <span class="tag">${esc(k.dday || "")}</span></div>`).join("");
  const more = (dayEvs.length > 3) ? `<div class="tag">+${dayEvs.length - 3}</div>` : "";
  const cls = ["cal-cell", out ? "out" : "", ds === td ? "today" : "", ds === sel ? "sel" : ""].filter(Boolean).join(" ");
  const col = dow === 0 ? "color:#c0392b" : dow === 6 ? "color:#2b6cb0" : "";
  return `<div class="${cls}" data-date="${ds}"><div class="dnum" style="${col}">${dt.getDate()}</div>${kdHtml}${evHtml}${more}</div>`;
}

function openEventDialog(dateStr) {
  const dlg = el(`<dialog><div class="body">
    <h3>일정 추가</h3>
    <div class="row"><input class="grow" id="evTitle" placeholder="제목" /></div>
    <div class="row" style="margin-top:8px">
      <select id="evCal" style="flex:0 0 150px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:#fff">
        ${(CAL.catalog || []).map((c, i) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}
      </select>
      <input type="datetime-local" id="evStart" step="300" value="${dateStr}T09:00" style="flex:1 1 200px" />
      <input type="datetime-local" id="evEnd" step="300" value="${dateStr}T10:00" style="flex:1 1 200px" />
    </div>
    <div class="row" style="margin-top:8px"><input class="grow" id="evLoc" placeholder="장소(선택)" /></div>
    <textarea id="evDesc" placeholder="메모(선택)" style="margin-top:8px"></textarea>
    <div class="muted" style="margin-top:8px">파일 첨부(일정 저장 후 자동 업로드)</div>
    <input type="file" id="evFiles" multiple style="margin-top:4px" />
    <div class="row" style="margin-top:12px;justify-content:flex-end">
      <button class="ghost" id="evCancel">취소</button>
      <button class="primary" id="evSave">저장</button>
    </div>
  </div></dialog>`);
  document.body.appendChild(dlg);
  dlg.showModal();
  const start = dlg.querySelector("#evStart"), end = dlg.querySelector("#evEnd");
  let endTouched = false;
  end.oninput = () => { endTouched = true; };
  start.oninput = () => { if (!endTouched) end.value = addHour(start.value); };
  dlg.querySelector("#evCancel").onclick = () => dlg.remove();
  dlg.querySelector("#evSave").onclick = async () => {
    const summary = dlg.querySelector("#evTitle").value.trim();
    if (!summary) return alert("제목을 입력하세요");
    const r = await post("/calendar/events", {
      summary, start_at: start.value, end_at: end.value || null,
      calendar_id: dlg.querySelector("#evCal").value || undefined,
      location: dlg.querySelector("#evLoc").value, description: dlg.querySelector("#evDesc").value,
    });
    const files = dlg.querySelector("#evFiles").files;
    if (files && files.length) await upload(`/calendar/events/${r.id}/attachments`, files);
    dlg.remove(); viewCalendar();
    if (r && r.google_error) alert("구글 캘린더에는 저장되지 않았습니다:\n" + r.google_error + "\n(로컬에는 저장됨)");
  };
}

async function openEventDetail(id) {
  const e = await api(`/calendar/events/${id}`);
  const atts = (e.attachments || []).map((a) => `<div class="att"><a href="${API}/calendar/attachments/${a.id}" target="_blank">📎 ${esc(a.file_name)}</a><button class="ghost" data-aDel="${a.id}">삭제</button></div>`).join("") || `<div class="muted">첨부 없음</div>`;
  const dlg = el(`<dialog><div class="body">
    <h3>일정 수정</h3>
    <div class="row"><input class="grow" id="edTitle" placeholder="제목" value="${esc(e.summary || "")}" /></div>
    <div class="row" style="margin-top:8px">
      <input type="datetime-local" id="edStart" step="300" value="${toInput(e.start_at)}" style="flex:1 1 200px" />
      <input type="datetime-local" id="edEnd" step="300" value="${toInput(e.end_at)}" style="flex:1 1 200px" />
    </div>
    <div class="row" style="margin-top:8px"><input class="grow" id="edLoc" placeholder="장소(선택)" value="${esc(e.location || "")}" /></div>
    <textarea id="edDesc" placeholder="메모(선택)" style="margin-top:8px">${esc(e.description || "")}</textarea>
    <div class="row" style="margin-top:10px;justify-content:flex-end">
      <button class="ghost" id="edCancel">닫기</button>
      <button class="primary" id="edSave">저장</button>
    </div>
    <h3 style="margin-top:16px">첨부 파일</h3>${atts}
    <input type="file" id="detFiles" multiple style="margin-top:8px" />
    <div class="row" style="margin-top:12px;justify-content:space-between">
      <button class="ghost" id="evDel" style="color:var(--warn)">일정 삭제</button>
      <button class="ghost" id="detUp">첨부 추가</button>
    </div>
  </div></dialog>`);
  document.body.appendChild(dlg);
  dlg.showModal();
  const st = dlg.querySelector("#edStart"), en = dlg.querySelector("#edEnd");
  st.oninput = () => { if (en.value && en.value < st.value) en.value = addHour(st.value); };
  dlg.querySelector("#edCancel").onclick = () => { dlg.remove(); viewCalendar(); };
  dlg.querySelector("#edSave").onclick = async () => {
    const r = await patch(`/calendar/events/${id}`, {
      summary: dlg.querySelector("#edTitle").value.trim(),
      start_at: st.value, end_at: en.value || null,
      location: dlg.querySelector("#edLoc").value, description: dlg.querySelector("#edDesc").value,
    });
    dlg.remove(); viewCalendar();
    if (r && r.google_error) alert("구글 수정 반영 실패:\n" + r.google_error + "\n(로컬에는 반영됨)");
  };
  dlg.querySelector("#detUp").onclick = async () => {
    const files = dlg.querySelector("#detFiles").files;
    if (files && files.length) { await upload(`/calendar/events/${id}/attachments`, files); dlg.remove(); openEventDetail(id); }
  };
  dlg.querySelectorAll("[data-aDel]").forEach((b) => b.onclick = async () => {
    await api(`/calendar/attachments/${b.dataset.aDel}`, { method: "DELETE" }); dlg.remove(); openEventDetail(id);
  });
  dlg.querySelector("#evDel").onclick = async () => {
    if (confirm("이 일정을 삭제할까요?")) { await api(`/calendar/events/${id}`, { method: "DELETE" }); dlg.remove(); viewCalendar(); }
  };
}

// ── 월 그리드 · 녹음 공용 헬퍼 ─────────────────
const dstr = (dt) => `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
function buildCells(y, m, sel, inner) {
  const first = new Date(y, m, 1).getDay();
  const dim = new Date(y, m + 1, 0).getDate();
  const cells = [];
  const push = (dt, out) => {
    const ds = dstr(dt);
    const cls = ["cal-cell", out ? "out" : "", ds === today() ? "today" : "", ds === sel ? "sel" : ""].filter(Boolean).join(" ");
    cells.push(`<div class="${cls}" data-date="${ds}"><div class="dnum">${dt.getDate()}</div>${inner(ds)}</div>`);
  };
  for (let i = 0; i < first; i++) push(new Date(y, m, i - first + 1), true);
  for (let d = 1; d <= dim; d++) push(new Date(y, m, d), false);
  const tail = (7 - ((first + dim) % 7)) % 7;
  for (let k = 1; k <= tail; k++) push(new Date(y, m + 1, k), true);
  return cells.join("");
}
function weekHeader() {
  return ["일", "월", "화", "수", "목", "금", "토"].map((w, i) => `<div class="${i === 0 ? "sun" : i === 6 ? "sat" : ""}">${w}</div>`).join("");
}
function calBar(prefix, y, m) {
  return `<div class="cal-bar">
    <button class="sw" id="${prefix}Prev">‹</button>
    <div class="m">${y}년 ${m + 1}월</div>
    <button class="sw" id="${prefix}Next">›</button>
    <button class="ghost" id="${prefix}Today">오늘</button></div>`;
}
function navMonth(prefix, st, render) {
  document.getElementById(prefix + "Prev").onclick = () => { st.m--; if (st.m < 0) { st.m = 11; st.y--; } render(); };
  document.getElementById(prefix + "Next").onclick = () => { st.m++; if (st.m > 11) { st.m = 0; st.y++; } render(); };
  document.getElementById(prefix + "Today").onclick = () => { const n = new Date(); st.y = n.getFullYear(); st.m = n.getMonth(); st.sel = today(); render(); };
}

// ── 음성 녹음(MediaRecorder) ────────────────────
function recordDialog() {
  return new Promise((resolve) => {
    const dlg = el(`<dialog><div class="body">
      <h3>🎙 음성 녹음</h3>
      <div class="muted" id="recState">대기 중</div>
      <div class="row" style="margin-top:10px">
        <button class="primary" id="recStart">● 녹음 시작</button>
        <button class="ghost" id="recStop" disabled>■ 정지</button>
      </div>
      <div class="row" style="margin-top:10px;justify-content:flex-end">
        <button class="ghost" id="recCancel">취소</button>
        <button class="primary" id="recUse" disabled>이 음성 사용</button>
      </div></div></dialog>`);
    document.body.appendChild(dlg); dlg.showModal();
    let rec = null, chunks = [], blob = null, mime = "";
    dlg.querySelector("#recStart").onclick = async () => {
      const st2 = dlg.querySelector("#recState");
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        st2.innerHTML = "⚠️ 이 브라우저에서는 마이크 기능을 쓸 수 없습니다.<br>" + micHint();
        st2.style.color = "var(--warn)";
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
        rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
        chunks = [];
        rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
        rec.onstop = () => {
          blob = new Blob(chunks, { type: mime || "audio/webm" });
          st2.textContent = "녹음 완료 (" + Math.round(blob.size / 1024) + "KB)";
          st2.style.color = "var(--ok)";
          dlg.querySelector("#recUse").disabled = false;
          stream.getTracks().forEach((t) => t.stop());
        };
        rec.start();
        st2.textContent = "● 녹음 중… (정지를 누르세요)";
        st2.style.color = "var(--warn)";
        dlg.querySelector("#recStart").disabled = true;
        dlg.querySelector("#recStop").disabled = false;
      } catch (e) {
        st2.innerHTML = micError(e);
        st2.style.color = "var(--warn)";
      }
    };
    dlg.querySelector("#recStop").onclick = () => { if (rec && rec.state !== "inactive") rec.stop(); dlg.querySelector("#recStop").disabled = true; };
    dlg.querySelector("#recCancel").onclick = () => { if (rec && rec.state !== "inactive") rec.stop(); dlg.remove(); resolve(null); };
    dlg.querySelector("#recUse").onclick = () => { dlg.remove(); resolve(blob); };
  });
}
// 마이크 오류 시 상황에 맞는 안내
function micHint() {
  if (!window.isSecureContext) {
    return "마이크는 <b>https</b> 또는 <b>127.0.0.1/localhost</b> 에서만 열립니다.<br>서버를 <b>python serve.py https</b> 로 실행하고 <b>https://<IP>:8788</b> 로 접속하세요.";
  }
  return "주소창의 자물쇠/사이트 설정에서 <b>마이크 허용</b>을 확인하세요.";
}
function micError(e) {
  const n = (e && e.name) || "";
  if (n === "NotAllowedError" || n === "SecurityError")
    return "⚠️ 마이크 권한이 거부되었습니다.<br>주소창의 자물쇠 아이콘 → <b>마이크 허용</b>으로 바꾼 뒤 다시 시도하세요.";
  if (n === "NotFoundError" || n === "DevicesNotFoundError")
    return "⚠️ 마이크 장치를 찾을 수 없습니다. 마이크 연결을 확인하세요.";
  if (!window.isSecureContext)
    return "⚠️ 마이크를 열 수 없습니다(안전하지 않은 연결).<br>" + micHint();
  return "⚠️ 마이크를 열 수 없습니다: " + esc(n || (e && e.message) || "알 수 없음");
}

async function uploadVoice(url, blob, fname) {
  const fd = new FormData();
  fd.append("file", blob, fname || "voice.webm");
  return api(url, { method: "POST", body: fd });
}

// 사진 클릭 시 큰 화면(라이트박스). dialog 안에 넣어야 dialog 위에 보인다.
function lightbox(src, parent) {
  const box = el(`<div class="lightbox"><img src="${src}" /></div>`);
  box.onclick = (ev) => { ev.stopPropagation(); box.remove(); };
  (parent || document.body).appendChild(box);
}

// 아이 일기 미디어를 사진 그룹(원본+크롭+썸네일)으로 묶고, 표시용/대표 여부 계산
function kidPhotoGroups(media, coverId) {
  const g = {};
  for (const m of (media || [])) {
    if (m.role === "voice") continue;
    const k = m.group_id || ("solo" + m.id);
    (g[k] = g[k] || []).push(m);
  }
  return Object.entries(g).map(([gid, list]) => {
    const pick = (r) => list.find((x) => x.role === r);
    const disp = pick("cropped") || pick("original") || pick("thumb") || list[0];
    const anyId = list.map((x) => x.id);
    return { gid, list, disp, isCover: anyId.includes(coverId) };
  });
}

// ── 모듈 3: 아이 일기 ───────────────────────────
let KIDCAL = { y: new Date().getFullYear(), m: new Date().getMonth() };
async function viewKid() {
  const v = view();
  const y = KIDCAL.y, m = KIDCAL.m, sel = KIDCAL.sel || today();
  const from = `${y}-${pad2(m + 1)}-01`, to = `${y}-${pad2(m + 1)}-${pad2(new Date(y, m + 1, 0).getDate())}`;
  const d = await api(`/diary-kid/entries?from=${from}&to=${to}`);
  const entries = d.entries;
  const byDate = {};
  for (const e of entries) (byDate[e.diary_date] = byDate[e.diary_date] || []).push(e);
  const cells = buildCells(y, m, sel, (ds) => {
    const list = byDate[ds] || [];
    const kids = list.slice(0, 2).map((e) => `<div class="ev" data-open="${e.id}" title="${esc(e.title || "")}">🖍 ${esc(e.title || "일기")}${(e.media || []).some((x) => x.role === "voice") ? " 🎙" : ""}</div>`).join("");
    return kids + (list.length > 2 ? `<div class="tag">+${list.length - 2}</div>` : "");
  });
  const dayList = byDate[sel] || [];
  const sp = sel.split("-");
  const rows = dayList.map((e) => {
    const gs = kidPhotoGroups(e.media, e.cover_media_id);
    const cover = gs.find((g) => g.isCover) || gs[0];
    const imgHtml = cover
      ? `<div class="kid-img"><img class="thumb" data-src="${API}/diary-kid/media/${cover.disp.id}" src="${API}/diary-kid/media/${cover.disp.id}"></div>`
      : `<span class="muted">사진 없음</span>`;
    return `<li data-open="${e.id}" style="cursor:pointer"><div class="kid-cover"><b>${esc(e.title || "그림일기")}</b></div>
      <div class="kid-imgs">${imgHtml}</div>
      <span class="tag">${(e.media || []).some((x) => x.role === "voice") ? "🎙 음성" : ""}</span></li>`;
  }).join("") || `<li class="muted">이 날의 일기 없음</li>`;
  v.innerHTML = `
    ${calBar("kid", y, m)}
    <div class="cal-side">
      <div><div class="cal-week">${weekHeader()}</div><div class="cal-grid">${cells}</div></div>
      <div class="card">
        <div class="row" style="justify-content:space-between">
          <h3 style="margin:0">${parseInt(sp[1])}월 ${parseInt(sp[2])}일</h3>
          <button class="primary" id="kidAdd">+ 일기</button>
        </div>
        <ul style="margin-top:10px">${rows}</ul>
      </div>
    </div>`;
  navMonth("kid", KIDCAL, viewKid);
  v.querySelectorAll("[data-date]").forEach((c) => c.onclick = (e) => {
    if (e.target.closest("[data-open]")) return;   // 제목(칩) 클릭은 열기
    KIDCAL.sel = c.dataset.date; viewKid();
  });
  v.querySelector("#kidAdd").onclick = () => openKid(null, sel);   // 저장 시에만 생성
  // 제목/칩 클릭 → 일기 내용 열기; 이미지 클릭 → 확대(라이트박스)
  v.querySelectorAll("[data-open]").forEach((b) => b.onclick = (ev) => {
    ev.stopPropagation();
    const im = ev.target.closest(".kid-img");
    if (im) { lightbox(im.querySelector("img").dataset.src); return; }
    openKid(b.dataset.open);
  });
}
async function openKid(id, draftDate) {
  const isNew = !id;
  let e = { diary_date: draftDate || today(), title: "", note: "", media: [] };
  if (!isNew) e = await api(`/diary-kid/entries/${id}`);
  let dateStr = e.diary_date || draftDate || today();   // 기존 일기는 원래 날짜 유지(수정 가능하도록 let)
  const voices = (e.media || []).filter((m) => m.role === "voice");
  const groups = kidPhotoGroups(e.media, e.cover_media_id);
  const pendingDel = new Set();   // 저장 시 삭제할 사진(그룹)
  let coverSel = (groups.find((g) => g.isCover) || {}).disp ? groups.find((g) => g.isCover).disp.id : null;
  const groupHtml = groups.map((g) => `<div class="kid-photo">
      <img class="thumb" data-src="${API}/diary-kid/media/${g.disp.id}" src="${API}/diary-kid/media/${g.disp.id}">
      <div class="kid-photo-bar">
        <label class="tag"><input type="radio" name="kidCover" data-cover="${g.disp.id}" ${g.isCover ? "checked" : ""} style="width:auto"> 대표</label>
        <button class="ghost" data-kdel="${g.disp.id}" title="삭제(저장 시 반영)">✕</button>
      </div></div>`).join("");
  const dp = dateStr.split("-");
  const dlg = el(`<dialog><div class="body">
    <div class="row"><input class="grow" id="kidTitle" placeholder="제목" value="${esc(e.title || "")}" />
      <input type="date" id="kidDate" style="width:160px" value="${dateStr}" /></div>
    <div class="imggrid" style="margin-top:10px">${groupHtml}</div>
    <div class="row" style="margin-top:8px">
      <input type="file" accept="image/*" multiple id="kidImgs" style="flex:1" />
      <label class="muted" style="display:flex;align-items:center;gap:4px"><input type="checkbox" id="kidCrop" style="width:auto"> 원근 보정</label>
    </div>
    <textarea id="kidNote" placeholder="메모" style="margin-top:8px">${esc(e.note || "")}</textarea>
    <div class="row" style="margin-top:10px">
      <button class="ghost" id="kidRec">🎙 음성 녹음</button>
      ${isNew ? "" : `<button class="ghost" id="kidDel" style="color:var(--warn)">삭제</button>`}
      <button class="primary" id="kidSave">${isNew ? "저장" : "저장"}</button>
      <button class="ghost" id="kidClose">닫기</button>
    </div>
    ${voices.length ? `<div style="margin-top:8px">${voices.map((x) => `<audio controls src="${API}/diary-kid/media/${x.id}"></audio>`).join("")}</div>` : ""}
  </div></dialog>`);
  document.body.appendChild(dlg); dlg.showModal();

  // 저장 시에만 실제 생성한다(빈 일기 생성 방지). 생성 후에는 이 id 로 계속 사용.
  const readDate = () => {
    const v = (dlg.querySelector("#kidDate").value || "").trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  };
  const save = async () => {
    const nd = readDate();
    if (nd) dateStr = nd;
    const payload = { diary_date: dateStr, title: dlg.querySelector("#kidTitle").value, note: dlg.querySelector("#kidNote").value };
    let r;
    if (id) { r = await patch(`/diary-kid/entries/${id}`, payload); }
    else { r = await post("/diary-kid/entries", payload); id = r.id; }
    // 표시된 삭제(pendingDel)를 이제 반영
    const hadCoverDel = coverSel && pendingDel.has(coverSel);
    const survivors = groups.filter((g) => !pendingDel.has(g.disp.id));
    for (const mid of pendingDel) {
      try { await api(`/diary-kid/media/${mid}`, { method: "DELETE" }); } catch (e) {}
    }
    pendingDel.clear();
    // 대표그림을 삭제했으면 남은 첫 사진으로 재지정
    if (hadCoverDel) { try { await post(`/diary-kid/entries/${id}/cover`, { media_id: survivors[0] ? survivors[0].disp.id : null }); } catch (e) {} }
    return id;
  };
  // 날짜는 <input type="date"> 캘린더 피커를 사용(모바일 입력 편의)
  dlg.querySelector("#kidSave").onclick = async () => { await save(); dlg.remove(); viewKid(); };
  dlg.querySelector("#kidClose").onclick = () => { dlg.remove(); viewKid(); };   // 닫기=저장 안 함(신규는 아예 생성 안 됨)
  if (!isNew) dlg.querySelector("#kidDel").onclick = async () => {
    if (confirm("삭제할까요?")) { await api(`/diary-kid/entries/${id}`, { method: "DELETE" }); dlg.remove(); viewKid(); }
  };
  dlg.querySelector("#kidImgs").onchange = async (ev) => {
    if (!ev.target.files.length) return;
    await save();   // 첨부 전에 일기 생성/저장
    const fd = new FormData();
    for (const f of ev.target.files) fd.append("files", f);
    const cropOn = dlg.querySelector("#kidCrop").checked ? "true" : "false";
    await api(`/diary-kid/entries/${id}/images?crop=${cropOn}`, { method: "POST", body: fd });
    dlg.remove(); viewKid(); openKid(id);
  };
  // 사진 삭제: 즉시 삭제하지 않고 '삭제 예정' 토글 → 저장 시 반영. 대표그림 선택도 로컬 기록.
  dlg.querySelectorAll("[data-kdel]").forEach((b) => b.onclick = () => {
    const gid = b.dataset.kdel;
    const box = b.closest(".kid-photo");
    if (pendingDel.has(gid)) { pendingDel.delete(gid); box.style.opacity = ""; b.textContent = "✕"; }
    else { pendingDel.add(gid); box.style.opacity = ".35"; b.textContent = "↩︎"; }
  });
  dlg.querySelectorAll("[data-cover]").forEach((r) => r.onchange = () => { coverSel = r.dataset.cover; });
  dlg.querySelectorAll("img.thumb").forEach((im) => im.onclick = () => lightbox(im.dataset.src, dlg));
  dlg.querySelector("#kidRec").onclick = async () => {
    const blob = await recordDialog();
    if (!blob) return;
    await save();
    dlg.querySelector("#kidRec").disabled = true;
    try { await uploadVoice(`/diary-kid/entries/${id}/voice`, blob, "voice.webm"); }
    finally { dlg.querySelector("#kidRec").disabled = false; }
    dlg.remove(); viewKid(); openKid(id);
  };
}

// ── 모듈 4: 부모 일기 ───────────────────────────
let PACAL = { y: new Date().getFullYear(), m: new Date().getMonth() };
async function viewParents() {
  const v = view();
  const y = PACAL.y, m = PACAL.m, sel = PACAL.sel || today();
  const from = `${y}-${pad2(m + 1)}-01`, to = `${y}-${pad2(m + 1)}-${pad2(new Date(y, m + 1, 0).getDate())}`;
  const d = await api(`/diary-parents/entries?from=${from}&to=${to}`);
  await loadCfg();
  const byDate = {};
  for (const e of d.entries) (byDate[e.diary_date] = byDate[e.diary_date] || []).push(e);
  const cells = buildCells(y, m, sel, (ds) => {
    const list = byDate[ds] || [];
    return list.slice(0, 2).map((e) => `<div class="ev" data-open="${e.id}" title="${esc(e.title || "")}">${esc(e.mood || "")} ${esc(e.author)}·${esc(e.title || "일기")}</div>`).join("") + (list.length > 2 ? `<div class="tag">+${list.length - 2}</div>` : "");
  });
  const dayList = byDate[sel] || [];
  const sp = sel.split("-");
  const rows = dayList.map((e) => {
    const cover = (e.media || []).find((m) => m.id === e.cover_media_id && m.kind === "photo") || (e.media || []).find((m) => m.kind === "photo");
    return `<li data-open="${e.id}" style="cursor:pointer">
      <span class="pill">${esc(e.author)}</span> ${esc(e.mood || "")} <b>${esc(e.title || "")}</b>
      ${cover ? `<div class="kid-cover"><img class="thumb" data-src="${API}/diary-parents/media/${cover.id}" src="${API}/diary-parents/media/${cover.id}" style="max-height:160px"></div>` : ""}
      <div class="muted pa-text" style="line-height:${lhOf(_cfg.pa_line_height)}">${nl2br(e.body || "")}</div></li>`;
  }).join("") || `<li class="muted">이 날의 일기 없음</li>`;
  v.innerHTML = `
    ${calBar("pa", y, m)}
    <div class="cal-side">
      <div><div class="cal-week">${weekHeader()}</div><div class="cal-grid">${cells}</div></div>
      <div class="card">
        <div class="row" style="justify-content:space-between">
          <h3 style="margin:0">${parseInt(sp[1])}월 ${parseInt(sp[2])}일</h3>
          <button class="primary" id="paAdd">+ 일기</button>
        </div>
        <ul style="margin-top:10px">${rows}</ul>
      </div>
    </div>`;
  navMonth("pa", PACAL, viewParents);
  v.querySelectorAll("[data-date]").forEach((c) => c.onclick = (e) => {
    if (e.target.closest("[data-open]")) return;   // 칩 클릭은 열기
    PACAL.sel = c.dataset.date; viewParents();
  });
  v.querySelector("#paAdd").onclick = () => openParentDialog(sel);
  v.querySelectorAll("[data-open]").forEach((b) => b.onclick = (ev) => {
    ev.stopPropagation();
    const im = ev.target.closest(".thumb");
    if (im) { lightbox(im.dataset.src); return; }
    openParentDialog(sel, b.dataset.open);
  });
}

async function openParentDialog(dateStr, editId) {
  let e = { author: "엄마", mood: "", title: "", body: "" };
  let edit = null;
  if (editId) { edit = await api(`/diary-parents/entries/${editId}`); e = edit; }
  dateStr = e.diary_date || dateStr;   // 기존 일기는 원래 날짜 유지
  const dp = (dateStr || today()).split("-");
  const photos = (edit?.media || []).filter((m) => m.kind === "photo");
  const voices = (edit?.media || []).filter((m) => m.kind === "voice");
  const coverId = e.cover_media_id;
  let coverSel = coverId || (photos[0] ? photos[0].id : null);   // 대표그림 선택값
  const dlg = el(`<dialog><div class="body">
    <div class="row">
      <select id="paAuthor" style="width:90px"><option${e.author === "엄마" ? " selected" : ""}>엄마</option><option${e.author === "아빠" ? " selected" : ""}>아빠</option></select>
      <select id="paMood" style="width:80px"><option value="">기분</option>${["😊", "😐", "😢", "😡", "🥰"].map((mm) => `<option${e.mood === mm ? " selected" : ""}>${mm}</option>`).join("")}</select>
      <input class="grow" id="paTitle" placeholder="제목" value="${esc(e.title || "")}" />
    </div>
    <div class="row" style="margin-top:6px">
      <input type="date" id="paDate" style="width:160px" value="${dateStr}" />
    </div>
    <textarea id="paBody" placeholder="오늘의 기록" style="margin-top:8px">${esc(e.body || "")}</textarea>
    ${photos.length ? `<div class="imggrid" style="margin-top:8px">${photos.map((mm) => `<div class="kid-photo"><img class="thumb" data-src="${API}/diary-parents/media/${mm.id}" src="${API}/diary-parents/media/${mm.id}"><div class="kid-photo-bar"><label class="tag"><input type="radio" name="paCover" data-pcover="${mm.id}" ${mm.id === coverId ? "checked" : ""} style="width:auto"> 대표</label><button class="ghost" data-pdel="${mm.id}" title="삭제(저장 시 반영)">✕</button></div></div>`).join("")}</div>` : ""}
    ${voices.length ? voices.map((x) => `<audio controls src="${API}/diary-parents/media/${x.id}"></audio>`).join("") : ""}
    <div class="muted" style="margin-top:8px">사진·음성 첨부</div>
    <input type="file" accept="image/*" multiple id="paFiles" style="margin-top:4px" />
    <div class="row" style="margin-top:10px">
      <button class="ghost" id="paRec">🎙 음성</button>
      ${editId ? `<button class="ghost" id="paDel" style="color:var(--warn)">삭제</button>` : ""}
      <button class="ghost" id="paCancel">닫기</button>
      <button class="primary" id="paSave">저장</button>
    </div></div></dialog>`);
  document.body.appendChild(dlg); dlg.showModal();
  const readDate = () => {
    const v = (dlg.querySelector("#paDate").value || "").trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  };
  const body = () => { const nd=readDate(); if(nd) dateStr=nd;
    return { author: dlg.querySelector("#paAuthor").value, diary_date: dateStr, title: dlg.querySelector("#paTitle").value, body: dlg.querySelector("#paBody").value, mood: dlg.querySelector("#paMood").value }; };
  const ensureId = async () => { if (editId) return editId; const r = await post("/diary-parents/entries", body()); editId = r.id; return r.id; };
  // 날짜는 <input type="date"> 캘린더 피커 사용
  dlg.querySelector("#paCancel").onclick = () => { dlg.remove(); viewParents(); };
  const pendingDel = new Set();   // 저장 시 삭제할 사진(아이 일기와 동일 방식)
  const flushPhotos = async (id) => {
    const hadCoverDel = coverSel && pendingDel.has(coverSel);
    for (const mid of pendingDel) { try { await api(`/diary-parents/media/${mid}`, { method: "DELETE" }); } catch (e) {} }
    pendingDel.clear();
    const files = dlg.querySelector("#paFiles").files;
    if (files && files.length) await upload(`/diary-parents/entries/${id}/photos`, files);
    // 대표그림: 이번에 고른 값 반영(삭제됐으면 서버가 첫 사진으로 자동)
    try { await post(`/diary-parents/entries/${id}/cover`, { media_id: hadCoverDel ? null : coverSel }); } catch (e) {}
  };
  dlg.querySelector("#paSave").onclick = async () => {
    const id = await ensureId();
    if (editId) await patch(`/diary-parents/entries/${editId}`, body());
    await flushPhotos(id);
    dlg.remove(); viewParents();
  };
  // 사진 추가: 파일 선택 즉시 저장/업로드(아이 일기와 동일)
  dlg.querySelector("#paFiles").onchange = async (ev) => {
    if (!ev.target.files.length) return;
    const id = await ensureId();
    if (editId) await patch(`/diary-parents/entries/${editId}`, body());
    await flushPhotos(id);
    dlg.remove(); viewParents(); openParentDialog(dateStr, id);
  };
  dlg.querySelector("#paRec").onclick = async () => {
    const id = await ensureId();
    const blob = await recordDialog();
    if (blob) await uploadVoice(`/diary-parents/entries/${id}/voice`, blob, "voice.webm");
    dlg.remove(); viewParents(); openParentDialog(dateStr, id);
  };
  const delBtn = dlg.querySelector("#paDel");
  if (delBtn) delBtn.onclick = async () => { if (confirm("삭제할까요?")) { await api(`/diary-parents/entries/${editId}`, { method: "DELETE" }); dlg.remove(); viewParents(); } };
  // 사진 삭제: 즉시 삭제하지 않고 '삭제 예정' 토글 → 저장 시 반영
  dlg.querySelectorAll("[data-pdel]").forEach((b) => b.onclick = () => {
    const mid = b.dataset.pdel;
    const box = b.closest(".kid-photo");
    if (pendingDel.has(mid)) { pendingDel.delete(mid); box.style.opacity = ""; b.textContent = "✕"; }
    else { pendingDel.add(mid); box.style.opacity = ".35"; b.textContent = "↩︎"; }
  });
  dlg.querySelectorAll("[data-pcover]").forEach((r) => r.onchange = () => { coverSel = r.dataset.pcover; });
  dlg.querySelectorAll("img.thumb").forEach((im) => im.onclick = () => lightbox(im.dataset.src, dlg));
}

// ── 모듈 5: 진도 ────────────────────────────────
async function viewProgress() {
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

// ── 모듈 6: 영어 ────────────────────────────────
let ENSUB = "learn";   // 영어 탭 서브탭: learn(학습) / manage(자료관리)
let ENPAGE = null;      // 학습 중인 페이지 인덱스
async function viewEnglish() {
  const v = view();
  v.innerHTML = `<div class="row" style="margin-bottom:12px" id="enTabs"></div><div id="enBody"></div>`;
  const tabs = $("#enTabs");
  for (const [k, label] of [["learn", "🎧 학습"], ["manage", "🗂 자료관리"]]) {
    const b = el(`<button class="${k === ENSUB ? "active" : ""}">${label}</button>`);
    b.onclick = () => { ENSUB = k; viewEnglish(); };
    tabs.appendChild(b);
  }
  if (ENSUB === "manage") return await enManage();
  return await enLearn();
}

// ── 자료관리 서브탭 ──
let ENMANKIND = "read";   // 자료관리: read(따라 읽기) / picture(그림 보고 말하기)
let ENMODE = "picture";   // 학습 모드: picture / read / vocab
let ENPLAYERS = {};        // 학습 트리: 시리즈 펼침
let ENBOOKOPEN = {};       // 학습 트리: 책 펼침(페이지 썸네일)
let ENLEVEL = 1;           // 그림 모드 단계(1~5)
let ENVOPEN = {};          // 단어장 A/B/C 펼침(기본 접힘)
let ENVSEL = null;         // 선택한 단어 id
let ENVBLIND = true;       // 단어 뜻 가리기
let ENMTREE = {};          // 자료관리 트리 펼침(기본 접힘)
let ENVBLINDX = 0;         // (예약)
const LEVEL_HINT = { 1: "아주 간단히", 2: "짧은 문장", 3: "문장 2~3개", 4: "조금 자세히", 5: "아주 자세히" };
async function enManage() {
  const kind = ENMANKIND;                       // read | picture
  const series = await api(`/english/series?kind=${kind}`);
  const books = await api(`/english/books?kind=${kind}`);
  const isPic = kind === "picture";
  const body = $("#enBody");
  body.innerHTML = `
    <div class="row" style="margin-bottom:10px"><span class="muted">자료 종류</span>
      <select id="enManKind" style="width:230px">
        <option value="read" ${kind === "read" ? "selected" : ""}>📖 따라 읽기 (그림+영어+번역)</option>
        <option value="picture" ${kind === "picture" ? "selected" : ""}>🖼 그림 보고 말하기 (그림만)</option>
      </select></div>
    <div class="card"><h3>시리즈</h3>
      <div class="row"><input class="grow" id="enSeries" placeholder="시리즈명 (예: Activity)"><button class="primary" id="enSeriesAdd">시리즈 추가</button></div>
      <div style="margin-top:6px">${series.series.map((s2) => `<span class="tag">${esc(s2.name)}</span>`).join("") || "<span class='muted'>없음</span>"}</div></div>
    <div class="card" style="margin-top:12px"><h3>책 (${isPic ? "그림" : "따라 읽기"}) 만들기</h3>
      <div class="row"><select class="grow" id="enBookSeries">${series.series.map((s2) => `<option value="${s2.id}">${esc(s2.name)}</option>`).join("")}</select>
        <input class="grow" id="enBook" placeholder="책 이름 (예: Activity 1)">
        <button class="primary" id="enBookAdd">책 추가</button></div></div>
    <div class="card" style="margin-top:12px" id="enPagesBox"></div>
    <div class="card" style="margin-top:12px" id="enManTree"></div>`;

  $("#enManKind").onchange = (ev) => { ENMANKIND = ev.target.value; enManage(); };
  $("#enSeriesAdd").onclick = async () => { const n = $("#enSeries").value.trim(); if (!n) return; await post("/english/series", { name: n, kind }); enManage(); };
  $("#enBookAdd").onclick = async () => {
    const name = $("#enBook").value.trim(); if (!name) return;
    const sid = $("#enBookSeries").value; if (!sid) { alert("시리즈를 먼저 추가하세요"); return; }
    await post("/english/books", { series_id: parseInt(sid, 10), name, kind });
    enManage();
  };
  let selPage = null;
  await renderBookPages();
  await renderTree();

  async function renderBookPages(selBook) {
    const bks = (await api(`/english/books?kind=${kind}`)).books || [];
    const box = $("#enPagesBox");
    if (!bks.length) { box.innerHTML = `<h3>페이지</h3><div class="muted">위에서 책을 먼저 추가하세요.</div>`; return; }
    const bid = selBook || bks[0].id;
    const pgs = (await api(`/english/pages?book_id=${bid}`)).pages || [];
    box.innerHTML = `<h3>페이지 <span class="muted">(${bks.find((x) => x.id === bid).name})</span></h3>
      <div class="row"><span class="muted">책</span>
        <select id="enPBook" style="width:200px">${bks.map((x) => `<option value="${x.id}" ${x.id === bid ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
        <input type="file" id="enPFiles" accept="image/*" multiple>
        <button class="primary" id="enPAdd">${isPic ? "+ 그림 추가" : "+ 페이지(그림) 추가"}</button>
        ${isPic ? `<label class="tag"><input type="checkbox" id="enPDesc" style="width:auto" checked> AI로 단계별 미리 읽어주기</label>` : `<label class="tag"><input type="checkbox" id="enPOcr" style="width:auto" checked> OCR → 번역 → TTS 자동</label>`}</div>
      <div class="muted" style="margin-top:4px">여러 장 선택 시 <b>파일명 순서</b>대로 추가됩니다.${isPic ? " 체크하면 업로드 직후 <b>1~5단계 AI 설명</b>을 만들어 저장합니다." : " 체크하면 업로드 직후 <b>OCR(영어 추출) → 번역 → TTS</b>를 자동 실행합니다."}</div>
      <div id="enPStatus" class="muted" style="margin-top:4px"></div>
      <div style="margin-top:8px">${pgs.map((pg) => `<div class="row" style="align-items:center;padding:2px 0">
        <img class="thumb" data-src="${API}/english/pages/${pg.id}/image" src="${API}/english/pages/${pg.id}/image" style="width:44px;height:44px;object-fit:cover;border-radius:6px" onerror="this.style.visibility='hidden'">
        <span>${esc(pg.orig_name || pg.text_en || pg.ocr_text || ("페이지 " + pg.page_no))}</span>
        ${!isPic ? `<span class="muted" style="margin-left:6px">${pg.ocr_text ? esc(pg.ocr_text.slice(0, 40)) : "(텍스트 없음)"}</span>` : ""}</div>`).join("") || "<div class='muted'>페이지 없음</div>"}</div>`;
    $("#enPBook").onchange = (ev) => renderBookPages(parseInt(ev.target.value, 10));
    box.querySelectorAll(".thumb").forEach((im) => im.onclick = () => lightbox(im.dataset.src));
    $("#enPAdd").onclick = async () => {
      const f = $("#enPFiles").files; if (!f || !f.length) { alert("그림을 선택하세요"); return; }
      const desc = isPic && $("#enPDesc") && $("#enPDesc").checked;
      const useOcr = !isPic && $("#enPOcr") && $("#enPOcr").checked;
      const st2 = $("#enPStatus");
      const total = f.length;
      for (let i = 0; i < total; i++) {
        st2.textContent = `업로드 ${i + 1}/${total} · ${f[i].name}` +
          ((isPic && desc) ? " — AI 단계 생성 중…" : (useOcr ? " — OCR · 번역 · TTS 중…" : "…"));
        await upload(`/english/books/${bid}/images?describe=${desc ? "true" : "false"}`, [f[i]]);
      }
      st2.textContent = `완료 (${total}장)`;
      renderBookPages(bid); renderTree();
    };
  }

  // 시리즈 > 책 > 페이지 트리(모두 기본 접힘). 페이지 선택 → AI 단계별 읽어주기.
  async function renderTree() {
    const box = $("#enManTree");
    const ser = (await api(`/english/series?kind=${kind}`)).series.slice().sort((x, y) => (x.name || "").localeCompare(y.name || ""));
    const bks = (await api(`/english/books?kind=${kind}`)).books.slice().sort((x, y) => (x.name || "").localeCompare(y.name || ""));
    const rows = [];
    for (const s2 of ser) {
      const sBooks = bks.filter((bk) => bk.series_id === s2.id);
      const open = ENMTREE["s" + s2.id] === true;
      rows.push(`<div style="margin-top:4px"><button class="ghost" data-mts="${s2.id}" style="padding:2px 4px">${open ? "▾" : "▸"} 📚 ${esc(s2.name)} <span class="muted">(${sBooks.length})</span></button>
        <button class="ghost" data-dseries="${s2.id}" style="padding:1px 4px;color:var(--warn)">✕</button></div>`);
      if (!open) continue;
      for (const bk of sBooks) {
        const bo = ENMTREE["b" + bk.id] === true;
        rows.push(`<div style="margin-left:14px"><button class="ghost" data-mtb="${bk.id}" style="padding:1px 4px">${bo ? "▾" : "▸"} 📕 ${esc(bk.name)}</button>
          <button class="ghost" data-dbook="${bk.id}" style="padding:1px 4px;color:var(--warn)">✕</button></div>`);
        if (!bo) continue;
        const pgs = (await api(`/english/pages?book_id=${bk.id}`)).pages.slice().sort((x, y) => (x.page_no || 0) - (y.page_no || 0));
        const badge = (ok, title) => `<span title="${title}: ${ok ? "있음" : "없음"}" style="font-size:12px;opacity:${ok ? 1 : 0.28}">${ok ? "●" : "○"}</span>`;
        for (const pg of pgs) {
          const on = selPage === pg.id;
          const en = (pg.ocr_text || pg.text_en || "").replace(/\s+/g, " ").trim();
          const ko = (pg.translation || pg.text_ko || "").trim();
          const hasImg = !!(pg.image_path && pg.image_path.trim());
          const hasTts = !!(pg.audio_path && pg.audio_path.trim());
          rows.push(`<div style="margin-left:30px;display:flex;align-items:center;gap:6px;padding:2px 0;${on ? "background:var(--accent-soft);border-radius:6px" : ""}">
            <img class="thumb" data-src="${API}/english/pages/${pg.id}/image" src="${API}/english/pages/${pg.id}/image" style="width:34px;height:26px;object-fit:cover;border-radius:4px" onerror="this.style.visibility='hidden'">
            <button class="ghost" data-tsel="${pg.id}" style="padding:1px 4px;font-size:13px;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(pg.orig_name || ("p" + (pg.page_no || "")))}">${esc(pg.orig_name || ("p" + (pg.page_no || "")))}</button>
            <span title="OCR/원문: ${esc(en.slice(0, 200))}" style="font-size:12px;color:${en ? "var(--muted,#888)" : "var(--warn)"};max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${en ? esc(en.slice(0, 46)) : "(OCR 없음)"}</span>
            <span title="그림">🖼</span>${badge(hasImg, "그림")}
            <span title="번역(한글)">🌐</span>${badge(!!ko, "번역")}
            <span title="말하기(mp3)">🔊</span>${badge(hasTts, "말하기")}
            <button class="ghost" data-dpage="${pg.id}" style="padding:1px 4px;color:var(--warn)">✕</button></div>`);
          if (isPic && on) {
            const lv = (await api(`/english/pages/${pg.id}/levels`)).levels || [];
            const byL = {}; lv.forEach((x) => byL[x.level] = x);
            for (let l = 1; l <= 5; l++) {
              const d = byL[l];
              const txt = d && d.text_en ? esc(String(d.text_en).replace(/\s+/g, " ").slice(0, 50)) : "(없음)";
              rows.push(`<div style="margin-left:54px;display:flex;align-items:center;gap:6px;padding:1px 0;font-size:13px">
                <span style="width:34px" class="muted">${l}단계</span>
                <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${d && d.text_en ? "inherit" : "var(--warn)"}" title="${d && d.text_en ? esc(d.text_en) : ""}">${txt}</span>
                <span title="말하기(mp3)">🔊</span>${badge(!!(d && d.has_audio), "단계 mp3")}</div>`);
            }
          }
        }
      }
    }
    box.innerHTML = `<h3>🗂 시리즈 / 책 / 페이지</h3>${rows.join("") || "<div class='muted'>자료가 없습니다.</div>"}
      <div class="row" style="margin-top:8px">
        <button class="primary" id="enTreeAI" ${selPage ? "" : "disabled"}>${isPic ? "🔊 AI로 읽어주기 (1~5단계)" : "⚙ 선택 페이지 재처리 (OCR·번역·TTS)"}</button>
        <span class="muted" id="enTreeMsg">${selPage ? (isPic ? "선택한 페이지의 1~5단계를 만들어 저장합니다." : "선택한 페이지를 OCR → 번역 → TTS 로 처리합니다.") : "아래에서 페이지를 먼저 선택하세요."}</span></div>
      ${(!isPic && selPage) ? `<div class="row" style="margin-top:8px"><button class="ghost" id="enEditTxt">✏ 텍스트 수정</button><button class="ghost" id="enRedo">🔁 다시 번역·읽기</button></div>
      <div id="enEdit" style="display:none;margin-top:8px"><textarea id="enEditArea" style="width:100%;min-height:110px;font-family:inherit"></textarea>
      <div class="row" style="margin-top:6px"><button class="primary" id="enEditSave">저장</button><button class="primary" id="enEditSave2">저장 + 다시 번역·읽기</button><button class="ghost" id="enEditCancel">취소</button></div><div class="muted" id="enEditMsg"></div></div>` : ""}`;
    if (!isPic && selPage) { const _pg = (await api(`/english/pages/${selPage}`)).page; if (_pg && $("#enEditArea")) $("#enEditArea").value = _pg.ocr_text || ""; }
    box.querySelectorAll(".thumb").forEach((im) => im.onclick = () => lightbox(im.dataset.src));
    box.querySelectorAll("[data-mts]").forEach((x) => x.onclick = () => { const k = "s" + x.dataset.mts; ENMTREE[k] = ENMTREE[k] !== true; renderTree(); });
    box.querySelectorAll("[data-mtb]").forEach((x) => x.onclick = () => { const k = "b" + x.dataset.mtb; ENMTREE[k] = ENMTREE[k] !== true; renderTree(); });
    box.querySelectorAll("[data-tsel]").forEach((x) => x.onclick = () => { selPage = parseInt(x.dataset.tsel, 10); renderTree(); });
    box.querySelectorAll("[data-dseries]").forEach((x) => x.onclick = async () => {
      if (!confirm("시리즈와 그 안의 책·페이지를 모두 삭제할까요?")) return;
      await api(`/english/series/${x.dataset.dseries}`, { method: "DELETE" }).catch(() => {});
      selPage = null; renderBookPages(); renderTree();
    });
    box.querySelectorAll("[data-dbook]").forEach((x) => x.onclick = async () => {
      if (!confirm("이 책과 페이지를 삭제할까요?")) return;
      await api(`/english/books/${x.dataset.dbook}`, { method: "DELETE" }).catch(() => {});
      selPage = null; renderBookPages(); renderTree();
    });
    box.querySelectorAll("[data-dpage]").forEach((x) => x.onclick = async () => {
      if (!confirm("이 페이지를 삭제할까요?")) return;
      await api(`/english/pages/${x.dataset.dpage}`, { method: "DELETE" }).catch(() => {});
      if (selPage === parseInt(x.dataset.dpage, 10)) selPage = null;
      renderBookPages(); renderTree();
    });
    const aiBtn = box.querySelector("#enTreeAI");
    if (aiBtn) aiBtn.onclick = async () => {
      if (!selPage) return;
      const msg = box.querySelector("#enTreeMsg");
      aiBtn.disabled = true;
      msg.textContent = isPic ? "AI가 1~5단계를 만드는 중… (순차 처리)" : "OCR · 번역 · TTS 처리 중…";
      try {
        const url = isPic ? `/english/pages/${selPage}/describe-all` : `/english/pages/${selPage}/process?force=true`;
        const r = await api(url, { method: "POST" });
        msg.textContent = isPic ? `완료: ${r.done}/5단계 저장됨` : "완료: OCR·번역·TTS 처리됨";
      } catch (e) { msg.textContent = "실패: " + (e.message || ""); }
      aiBtn.disabled = false;
      renderBookPages(); renderTree();
    };
    if ($("#enEditTxt")) {
      const msg = () => box.querySelector("#enEditMsg");
      $("#enEditTxt").onclick = () => { const b = $("#enEdit"); b.style.display = b.style.display === "none" ? "block" : "none"; };
      $("#enEditCancel").onclick = () => { $("#enEdit").style.display = "none"; };
      $("#enEditSave").onclick = async () => {
        await api(`/english/pages/${selPage}`, { method: "PATCH", body: JSON.stringify({ ocr_text: $("#enEditArea").value }) });
        msg().textContent = "저장했습니다."; renderTree();
      };
      $("#enEditSave2").onclick = async () => {
        msg().textContent = "저장 후 번역·읽기 생성 중…";
        await api(`/english/pages/${selPage}`, { method: "PATCH", body: JSON.stringify({ ocr_text: $("#enEditArea").value }) });
        await api(`/english/pages/${selPage}/process?force=true`, { method: "POST" }).catch(() => {});
        renderTree();
      };
      $("#enRedo").onclick = async () => {
        msg().textContent = "번역·읽기 다시 생성 중…";
        await api(`/english/pages/${selPage}/process?force=true`, { method: "POST" }).catch(() => {});
        renderTree();
      };
    }
  }
}

// ── 학습 모드 디스패처(그림 / 따라읽기 / 단어장) ──
async function enLearn() {
  const st = await api("/settings").catch(() => ({}));
  _cfg = { ..._cfg, ...st };
  const body = $("#enBody");
  body.innerHTML = `<div class="row" style="margin-bottom:12px" id="enModeTabs"></div><div id="enModeBody"></div>`;
  const tabs = $("#enModeTabs");
  for (const [k, label] of [["picture", "🖼 그림 보고 말하기"], ["read", "📖 따라 읽기"], ["vocab", "📓 단어장"]]) {
    const b = el(`<button class="${k === ENMODE ? "active" : ""}">${label}</button>`);
    b.onclick = () => { ENMODE = k; enLearn(); };
    tabs.appendChild(b);
  }
  if (ENMODE === "vocab") return await enVocab(st);
  return await enPages(st);
}

// ── 모드 A/B: 그림 보고 말하기 / 따라 읽기 ──
async function enPages(st) {
  const kind = ENMODE === "picture" ? "picture" : "read";   // 모드별 자료 분리
  const series = await api(`/english/series?kind=${kind}`);
  const books = await api(`/english/books?kind=${kind}`);
  const pages = await api(`/english/pages?kind=${kind}`);
  series.series.sort((x, y) => (x.name || "").localeCompare(y.name || ""));
  books.books.sort((x, y) => (x.name || "").localeCompare(y.name || ""));
  const gam = await api("/english/gamification");
  const body = $("#enModeBody");
  const list = pages.pages;
  const speakingOn = !!st.speaking_available;
  if (!list.length) {
    body.innerHTML = `<div class="card"><div class="muted">학습할 자료가 없습니다. 🗂 자료관리에서 먼저 추가하세요.</div></div>`;
    return;
  }
  if (ENPAGE == null || ENPAGE >= list.length) ENPAGE = 0;
  const p = list[ENPAGE];
  const curBookId = p.book_id;
  const bookList = list.filter((x) => String(x.book_id) === String(curBookId));
  const inBookIdx = Math.max(0, bookList.findIndex((x) => x.id === p.id));
  const bookName = (books.books.find((b) => b.id === p.book_id) || {}).name || "(책)";
  // 오른쪽 트리: 시리즈 > 책 > (펼치면 페이지 작은 썸네일)
  const tree = series.series.map((s) => {
    const bs = books.books.filter((b) => b.series_id === s.id).sort((x, y) => (x.name || "").localeCompare(y.name || ""));
    if (!bs.length) return "";
    const open = ENPLAYERS[s.id] !== false;
    return `<div style="margin-top:4px"><button class="ghost" data-src="${s.id}" style="padding:2px 4px">${open ? "▾" : "▸"} 📚 ${esc(s.name)}</button>` +
      (open ? bs.map((b) => {
        const bo = ENBOOKOPEN[b.id] === true;
        const bpages = list.filter((x) => x.book_id === b.id).sort((a, z) => (a.page_no || 0) - (z.page_no || 0));
        return `<div style="margin-left:10px"><button class="ghost" data-book="${b.id}" style="padding:1px 4px">${bo ? "▾" : "▸"} 📕 ${esc(b.name)}</button>` +
          (bo ? bpages.map((pg) => `<div style="margin-left:12px;display:flex;align-items:center;gap:6px;padding:1px 0">
            <img class="thumb" data-src="${API}/english/pages/${pg.id}/image" src="${API}/english/pages/${pg.id}/image" style="width:34px;height:26px;object-fit:cover;border-radius:4px" onerror="this.style.visibility='hidden'">
            <button class="ghost" data-go="${pg.id}" style="padding:1px 4px;text-align:left">${esc(pg.orig_name || ("p" + (pg.page_no || "")))}</button></div>`).join("") : "") + `</div>`;
      }).join("") : "") + `</div>`;
  }).join("");
  body.innerHTML = `
    <div class="grid" style="grid-template-columns:1fr 240px;gap:12px">
      <div>
        <div class="card" style="margin-bottom:12px">
          <div class="row" style="justify-content:space-between">
            <button class="ghost" id="enPrev" ${inBookIdx === 0 ? "disabled" : ""}>◀</button>
            <b>${esc(bookName)} · ${inBookIdx + 1}/${bookList.length}</b>
            <button class="ghost" id="enNext" ${inBookIdx === bookList.length - 1 ? "disabled" : ""}>▶</button>
          </div>
          <div id="enStage" style="margin-top:10px"></div>
          <div class="row" style="margin-top:10px">
            <button class="ghost" id="enPlayBtn">🔊 AI가 읽어주기</button>
            <button class="ghost" id="enStopBtn">⏹ 정지</button>
            <span class="muted">속도</span>
            <select id="enRate">
              <option value="0.8">0.8×</option><option value="1" selected>1.0×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="1.75">1.75×</option></select>
            ${ENMODE === "picture" ? `<span class="muted">단계</span>
              <select id="enLevel" style="width:96px">${[1, 2, 3, 4, 5].map((l) => `<option value="${l}" ${ENLEVEL === l ? "selected" : ""}>${l}단계</option>`).join("")}</select>
              <span class="muted">${LEVEL_HINT[ENLEVEL]}</span>` : ""}
          </div>
          <div class="row" style="margin-top:8px">
            <button class="primary" id="enRecBtn" ${speakingOn ? "" : "disabled"}>🎙 녹음 시작</button>
          </div>
          <div class="muted" style="margin-top:4px">${speakingOn ? "녹음 후 문법·발음 결과가 표시됩니다." : "설정→영어에서 Azure 발음 API 키를 넣으면 녹음 활성화."}</div>
          <div id="enResult" style="margin-top:8px"></div>
        </div>
        <div class="card"><h3>게이미피케이션</h3>
          <div>${gam.all.map((g) => `<span class="tag">프로필 ${g.profile_id} · Lv.${g.level} · ${g.points}pt</span>`).join(" ") || "<span class='muted'>기록 없음</span>"}</div></div>
      </div>
      <div class="card"><h3>📚 시리즈 / 책</h3>${tree || "<div class='muted'>자료가 없습니다.</div>"}</div>
    </div>`;
  const stage = $("#enStage");
  const img = p.image_path ? `<img class="thumb" style="width:auto;max-width:100%;max-height:420px;height:auto;object-fit:contain" src="${API}/english/pages/${p.id}/image">` : "";
  if (ENMODE === "picture") {
    stage.innerHTML = img + `<div class="muted" style="margin-top:6px">사진을 보고 영어로 말해 보세요.</div><div id="enPicText" style="margin-top:8px"></div>`;
    loadPictureDesc(p, stage);
  } else {
    stage.innerHTML = img + `<div class="kid-cover" style="font-size:20px;line-height:${lhOf(_cfg.en_line_height)}">${nl2br(p.ocr_text || "(빈 페이지)")}</div>` +
      `<div class="muted" style="margin-top:6px;line-height:${lhOf(_cfg.en_ko_line_height, 1.8)}">${nl2br(p.translation || "")}</div>`;
  }
  body.querySelectorAll("button[data-src]").forEach((b) => b.onclick = () => { const id = b.dataset.src; ENPLAYERS[id] = ENPLAYERS[id] === false ? true : false; enLearn(); });
  body.querySelectorAll("[data-book]").forEach((b) => b.onclick = () => {
    const bid = b.dataset.book;
    const idx = list.findIndex((x) => String(x.book_id) === String(bid));
    if (idx >= 0) { ENPAGE = idx; enLearn(); }
  });
  body.querySelectorAll("[data-go]").forEach((b) => b.onclick = () => { const i2 = list.findIndex((x) => String(x.id) === String(b.dataset.go)); if (i2 >= 0) { ENPAGE = i2; enLearn(); } });
  $("#enPrev").onclick = () => {
    if (inBookIdx <= 0) { if (!_cfg.en_wrap_pages) return; ENPAGE = list.indexOf(bookList[bookList.length - 1]); }
    else ENPAGE = list.indexOf(bookList[inBookIdx - 1]);
    enLearn();
  };
  $("#enNext").onclick = () => {
    if (inBookIdx >= bookList.length - 1) { if (!_cfg.en_wrap_pages) return; ENPAGE = list.indexOf(bookList[0]); }
    else ENPAGE = list.indexOf(bookList[inBookIdx + 1]);
    enLearn();
  };
  $("#enPlayBtn").onclick = async () => {
    const base = Number(_cfg.en_tts_rate) > 0 ? Number(_cfg.en_tts_rate) : 1.25;  // 기준속도(mp3 생성)
    const sel = parseFloat($("#enRate").value) || 1;   // 화면 표시 속도(기본 1.0×)
    const playRate = sel / base;                        // mp3 재생 배속 = 선택/기준
    const voice = _cfg.en_tts_voice === "male" ? "male" : "female";
    if (ENMODE === "picture") {
      const d = await getPictureDesc(p.id, ENLEVEL);   // 캐시/생성
      const box = stage.querySelector("#enPicText");
      if (d && box) box.innerHTML = d.text_en ? `<div class="kid-cover" style="font-size:20px;line-height:${lhOf(_cfg.en_line_height)}">${nl2br(d.text_en)}</div>` + (d.text_ko ? `<div class="muted" style="margin-top:4px;line-height:${lhOf(_cfg.en_ko_line_height)}">${nl2br(d.text_ko)}</div>` : "") + `<div class="muted" style="margin-top:4px">${d.cached ? "저장된 설명(캐시)" : "AI가 생성해 저장함"}</div>` : "";
      if (d && d.text_en) {
        const la = new Audio(`${API}/english/pages/${p.id}/audio-level/${ENLEVEL}?t=${Date.now()}`);
        la.playbackRate = playRate;
        window._enAudio = la;
        la.play().catch(() => speakText(d.text_en, sel, voice));  // 단계 mp3 없으면 브라우저 TTS
        return;
      }
    }
    const a = new Audio(`${API}/english/pages/${p.id}/audio`);
    a.playbackRate = playRate;
    window._enAudio = a;
    a.play().catch(() => speakText(p.ocr_text || "", sel, voice));
  };
  if ($("#enStopBtn")) $("#enStopBtn").onclick = () => {
    try { if (window._enAudio) { window._enAudio.pause(); window._enAudio.currentTime = 0; } } catch (e) {}
    try { window.speechSynthesis && speechSynthesis.cancel(); } catch (e) {}
  };
  if ($("#enLevel")) $("#enLevel").onchange = (ev) => { ENLEVEL = parseInt(ev.target.value, 10); enLearn(); };
  $("#enRecBtn").onclick = () => {
    $("#enResult").innerHTML = ENMODE === "picture"
      ? `<div class="muted">🎙 녹음 → STT → 등급(문법+발음) + 상위 단계 문장 + 다시 듣기 (다음 단계에서 연결)</div>`
      : `<div class="muted">🎙 녹음 → 정확도 + 발음 점수 (다음 단계에서 연결)</div>`;
  };
}

// 그림 보고 말하기: 단계별 AI 설명(서버 캐시 우선)
async function getPictureDesc(pageId, level) {
  try { return await api(`/english/describe?page_id=${pageId}&level=${level}`); } catch (e) { return null; }
}
async function loadPictureDesc(p, stage) {
  const box = stage.querySelector("#enPicText");
  if (!box) return;
  let d = null;
  try { d = await api(`/english/describe?page_id=${p.id}&level=${ENLEVEL}`); } catch (e) {}
  if (d && d.text_en) {
    box.innerHTML = `<div class="kid-cover" style="font-size:20px;line-height:${lhOf(_cfg.en_line_height)}">${nl2br(d.text_en)}</div>` +
      (d.text_ko ? `<div class="muted" style="margin-top:4px;line-height:${lhOf(_cfg.en_ko_line_height)}">${nl2br(d.text_ko)}</div>` : "") +
      `<div class="muted" style="margin-top:4px">${d.cached ? "저장된 설명(캐시)" : "AI가 생성해 저장함"}</div>`;
  } else {
    box.innerHTML = `<div class="muted" style="margin-top:6px">사진을 보고 영어로 말해 보세요. “🔊 AI가 읽어주기”를 누르면 ${ENLEVEL}단계 설명을 만들어 저장합니다.</div>`;
  }
}
// ── 모드 C: 단어장 — 검색·저장·A/B/C 트리·단어 학습 ──
async function enVocab(st) {
  const vocab = await api("/english/vocabulary");
  const body = $("#enModeBody");
  const words = vocab.vocabulary || [];
  const groups = {};
  for (const w of words) {
    const ch = ((w.word || "?").trim().charAt(0) || "?").toUpperCase();
    (groups[ch] = groups[ch] || []).push(w);
  }
  const keys = Object.keys(groups).sort();
  const tree = keys.map((k) => {
    const open = ENVOPEN[k] === true;   // 기본 접힘
    return `<div style="margin-top:4px"><button class="ghost" data-vgrp="${k}" style="padding:2px 4px">${open ? "▾" : "▸"} ${esc(k)} <span class="muted">(${groups[k].length})</span></button>` +
      (open ? groups[k].slice().sort((a, b) => (a.word || "").localeCompare(b.word || "")).map((w) => `<div style="margin-left:12px"><button class="ghost" data-vocab="${w.id}" style="padding:1px 4px;${ENVSEL === w.id ? "color:var(--accent)" : ""}">${esc(w.word)}</button></div>`).join("") : "") + `</div>`;
  }).join("") || "<div class='muted'>저장한 단어가 없습니다.</div>";
  body.innerHTML = `
    <div class="grid" style="grid-template-columns:1fr 240px;gap:12px">
      <div>
        <div class="card"><h3>📖 단어 사전</h3>
          <div class="row"><input class="grow" id="enDictQ" placeholder="한글 또는 영어 (예: 요구하다 / require)"><button class="primary" id="enDictGo">검색</button></div>
          <div id="enDictRes" style="margin-top:8px"></div>
        </div>
        <div class="card" style="margin-top:12px" id="enStudy"></div>
      </div>
      <div class="card"><h3>📓 단어장</h3>${tree}</div>
    </div>`;
  body.querySelectorAll("[data-vgrp]").forEach((b) => b.onclick = () => { const k = b.dataset.vgrp; ENVOPEN[k] = ENVOPEN[k] !== true; enLearn(); });
  body.querySelectorAll("[data-vocab]").forEach((b) => b.onclick = () => { ENVSEL = parseInt(b.dataset.vocab, 10); enLearn(); });
  $("#enDictQ").onkeydown = (ev) => { if (ev.key === "Enter") dictSearch(); };
  $("#enDictGo").onclick = () => dictSearch();
  await renderStudy(words.find((w) => w.id === ENVSEL));

  async function dictSearch() {
    const q = $("#enDictQ").value.trim(); if (!q) return;
    $("#enDictRes").innerHTML = `<div class="muted">검색 중…</div>`;
    try {
      const d = await api(`/english/dict?q=${encodeURIComponent(q)}`);
      if (!d.entries.length && !d.en_defs.length) {
        $("#enDictRes").innerHTML = `<div class="muted">결과 없음${d.llm_reason === "no_llm" ? " — 설정→영어에서 LLM 키를 넣으세요" : ""}</div>`;
        return;
      }
      const fromKorean = !!(d.entries[0] && d.entries[0].term_en);
      const rows = d.entries.map((en) => {
        const w = en.term_en || q;
        return `<div class="card" style="margin:6px 0">
          <div class="row"><b>${esc(w)}</b> <span class="tag">${esc(en.pos || "")}</span>
            <button class="ghost" data-savew="${esc(w)}" style="margin-left:auto">＋ 저장</button></div>
          <div>${esc(en.meaning_ko || "")}</div>
          ${en.example_en ? `<div class="muted" style="margin-top:2px">e.g. ${esc(en.example_en)}${en.example_ko ? " — " + esc(en.example_ko) : ""}</div>` : ""}</div>`;
      }).join("");
      const edef = d.en_defs.length ? `<div class="card" style="margin:6px 0"><div class="muted">영영 (dictionaryapi.dev)</div>${d.en_defs.map((x) => `<div><span class="tag">${esc(x.pos)}</span> ${esc(x.definition)}</div>`).join("")}</div>` : "";
      $("#enDictRes").innerHTML = rows + edef;
      $("#enDictRes").querySelectorAll("[data-savew]").forEach((b) => b.onclick = async () => {
        const w = b.dataset.savew;
        let meanings, endefs;
        if (fromKorean) {
          const e = d.entries.find((x) => (x.term_en || "") === w) || d.entries[0];
          meanings = [{ meaning: e.meaning_ko || "", example_en: e.example_en || "", example_ko: e.example_ko || "", pos: e.pos || "" }];
          endefs = [];   // 영영은 저장 후 detail 로 채움(dictionaryapi)
        } else {
          meanings = d.entries.map((e) => ({ meaning: e.meaning_ko || "", example_en: e.example_en || "", example_ko: e.example_ko || "", pos: e.pos || "" }));
          endefs = d.en_defs || [];
        }
        const r = await post("/english/vocabulary", { word: w, meaning: (meanings[0] || {}).meaning || "", meanings, en_defs: endefs });
        try { await api(`/english/vocabulary/${r.id}/detail`); } catch (e) {}
        ENVSEL = r.id;
        enLearn();
      });
    } catch (e) { $("#enDictRes").innerHTML = `<div class="muted">검색 실패</div>`; }
  }

  async function renderStudy(w) {
    const box = $("#enStudy");
    if (!w) { box.innerHTML = `<div class="muted">오른쪽 단어장에서 단어를 선택하세요.</div>`; return; }
    let det;
    try { det = await api(`/english/vocabulary/${w.id}/detail`); } catch (e) { det = { word: w.word, meanings: [], en_defs: [] }; }
    box.innerHTML = `<div class="row" style="justify-content:space-between">
        <h3 style="margin:0">📝 단어 학습</h3>
        <button class="ghost" id="enVPlay">🔊 재생</button></div>
      <div style="font-size:24px;margin:8px 0">${esc(det.word)}</div>
      <label class="tag"><input type="checkbox" id="enVBlind" style="width:auto" ${ENVBLIND ? "checked" : ""}> 뜻 가리기</label>
      <div id="enVBody" class="${ENVBLIND ? "blind" : ""}" style="margin-top:8px">
        <div class="muted">영영</div>
        <ol>${(det.en_defs || []).map((x) => `<li>${x.pos ? `<span class="tag">${esc(x.pos)}</span> ` : ""}${esc(x.definition || "")}${x.example ? `<div class="muted">${esc(x.example)}</div>` : ""}</li>`).join("") || "<li class='muted'>없음</li>"}</ol>
        <div class="muted">영한</div>
        <ol>${(det.meanings || []).map((x) => `<li>${esc(x.meaning || "")}${x.example_en ? `<div class="muted">${esc(x.example_en)}${x.example_ko ? " — " + esc(x.example_ko) : ""}</div>` : ""}</li>`).join("") || "<li class='muted'>없음</li>"}</ol>
      </div>`;
    $("#enVPlay").onclick = () => { try { const u = new SpeechSynthesisUtterance(det.word); u.lang = "en-US"; speechSynthesis.speak(u); } catch (e) {} };
    $("#enVBlind").onchange = (ev) => { ENVBLIND = ev.target.checked; $("#enVBody").classList.toggle("blind", ENVBLIND); };
  }
}

// ── 모듈 7: 게시판 ──────────────────────────────
// 게시판 글 종류 라벨(post=일반 게시물 / memo=짧은 한 줄 메모 / notice=고정 공지)
const BOARD_KIND = { post: "📝 글", memo: "🗒 메모", notice: "📢 공지", poll: "🗳 투표", checklist: "✅ 체크" };
const boardKind = (k) => BOARD_KIND[k] || k;
const fmtTime = (iso) => (iso || "").replace("T", " ").slice(0, 16);
// 설정값(줄간격) 전역 캐시
let _cfg = { pa_line_height: 1.6, bd_line_height: 1.6, en_line_height: 1.8, en_ko_line_height: 1.8, en_wrap_pages: 0 };
async function loadCfg() { try { const s = await api("/settings"); _cfg = { ..._cfg, ...s }; } catch (e) {} }
const lhOf = (v) => (v || 1.6).toString().replace(/[^0-9.]/g, "") || "1.6";
// 브라우저 TTS 폴백 — 서버 TTS 음성이 없을 때도 읽어준다(AI가 읽어주기).
function speakText(text, rate, voice) {
  try {
    const s = (text || "").replace(/\s+/g, " ").trim();
    if (!s || !window.speechSynthesis) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(s);
    u.lang = "en-US"; u.rate = Math.max(0.1, rate || 1);
    try {
      const want = voice === "male" ? /male|guy|david|mark|george|fred|daniel|james/i : /female|zira|samantha|victoria|susan|aria|jenny|heami|sunhi/i;
      const vs = speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang));
      const pick = vs.find((v) => want.test(v.name));
      if (pick) u.voice = pick;
    } catch (e) {}
    speechSynthesis.speak(u);
  } catch (e) {}
}

async function viewBoard() {
  const d = await api("/board/posts");
  const st = await api("/settings").catch(() => ({}));
  _cfg = { ..._cfg, ...st };
  const authors = (st.board_authors && st.board_authors.length) ? st.board_authors : ["엄마", "아빠", "시연"];
  const v = view();
  v.innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <h3>새 글</h3>
      <div class="row">
        <select style="width:110px" id="bdAuthor">${authors.map((a) => `<option>${esc(a)}</option>`).join("")}</select>
        <select style="width:150px" id="bdKind">
          <option value="post">📝 글 (사진·본문 게시물)</option>
          <option value="memo">🗒 메모 (짧은 한 줄)</option>
          <option value="notice">📢 공지 (고정·강조)</option>
        </select>
        <label class="tag"><input type="checkbox" id="bdPin" style="width:auto"> 고정</label>
      </div>
      <textarea id="bdBody" placeholder="내용" style="margin-top:8px"></textarea>
      <div class="row" style="margin-top:8px"><button class="primary" id="bdAdd">올리기</button>
      <input type="file" id="bdImg" accept="image/*" multiple></div>
    </div>
    <div id="bdList" class="grid"></div>`;
  $("#bdAdd").onclick = async () => {
    const r = await post("/board/posts", { author: $("#bdAuthor").value, kind: $("#bdKind").value, body: $("#bdBody").value, pinned: $("#bdPin").checked });
    if ($("#bdImg").files.length) await upload(`/board/posts/${r.id}/media`, $("#bdImg").files);
    viewBoard();
  };
  const list = $("#bdList");
  for (const p of d.posts) {
    const card = el(`<div class="card" style="${p.pinned ? "border-color:var(--accent)" : ""}">
      <div class="row"><span class="pill">${esc(boardKind(p.kind))}</span><b>${esc(p.author)}</b> ${p.pinned ? "📌" : ""}
        <span class="tag" style="margin-left:auto">${esc(fmtTime(p.posted_at))}</span></div>
      <div class="bd-view">
        <div class="bd-text" style="line-height:${lhOf(_cfg.bd_line_height)}">${nl2br(p.body)}</div>
        ${(p.media || []).map((m) => `<img class="thumb" data-src="${API}/board/media/${m.id}" src="${API}/board/media/${m.id}">`).join("")}
      </div>
      <div class="bd-edit" hidden style="margin-top:6px">
        <div class="row">
          <select style="width:150px" data-ekind>
            <option value="post">📝 글</option><option value="memo">🗒 메모</option><option value="notice">📢 공지</option>
          </select>
          <label class="tag"><input type="checkbox" data-epin style="width:auto" ${p.pinned ? "checked" : ""}> 고정</label>
        </div>
        <textarea data-ebody style="margin-top:6px">${esc(p.body)}</textarea>
      </div>
      <div class="row" style="margin-top:6px">
        <button class="ghost" data-edit>수정</button>
        <button class="ghost" data-save hidden>💾 저장</button>
        <button class="ghost" data-cancel hidden>취소</button>
        <button class="ghost" data-pin>${p.pinned ? "고정해제" : "고정"}</button>
        <button class="ghost" data-del>삭제</button>
      </div></div>`);
    const viewEl = card.querySelector(".bd-view"), editEl = card.querySelector(".bd-edit");
    card.querySelector("[data-ekind]").value = p.kind;   // 현재 종류로 시작
    const bEdit = card.querySelector("[data-edit]"), bSave = card.querySelector("[data-save]"), bCancel = card.querySelector("[data-cancel]");
    bEdit.onclick = () => { viewEl.hidden = true; editEl.hidden = false; bEdit.hidden = true; bSave.hidden = false; bCancel.hidden = false; };
    bCancel.onclick = () => { viewEl.hidden = false; editEl.hidden = true; bEdit.hidden = false; bSave.hidden = true; bCancel.hidden = true; };
    bSave.onclick = async () => {
      await patch(`/board/posts/${p.id}`, {
        body: card.querySelector("[data-ebody]").value,
        kind: card.querySelector("[data-ekind]").value,
        pinned: card.querySelector("[data-epin]").checked,
      });
      viewBoard();
    };
    card.querySelectorAll(".bd-view img").forEach((im) => im.onclick = () => lightbox(im.dataset.src));
    card.querySelector("[data-pin]").onclick = async () => { await post(`/board/posts/${p.id}/pin`, { pinned: !p.pinned }); viewBoard(); };
    card.querySelector("[data-del]").onclick = async () => { if (confirm("삭제할까요?")) { await api(`/board/posts/${p.id}`, { method: "DELETE" }); viewBoard(); } };
    list.appendChild(card);
  }
  // SSE 실시간 갱신
  if (window._sse) window._sse.close();
  try {
    const es = new EventSource(`${API}/board/events`);
    es.onmessage = () => viewBoard();
    window._sse = es;
  } catch (e) {}
}

// ── 모듈 8: 노트 ────────────────────────────────
async function viewNotes() {
  const d = await api("/notes/docs");
  const v = view();
  v.innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <div class="row"><input class="grow" id="ntTitle" placeholder="새 노트 제목"><button class="primary" id="ntAdd">노트 만들기</button></div>
    </div>
    <div id="ntList" class="grid"></div>`;
  $("#ntAdd").onclick = async () => { const r = await post("/notes/docs", { title: $("#ntTitle").value }); openNote(r.id); };
  const list = $("#ntList");
  for (const n of d.docs) {
    const card = el(`<div class="card"><b>${esc(n.title)}</b><div class="muted">${esc((n.body_md || "").slice(0, 80))}</div><button class="ghost" data-open="${n.id}">열기</button></div>`);
    card.querySelector("[data-open]").onclick = () => openNote(n.id);
    list.appendChild(card);
  }
}
async function openNote(id) {
  const n = await api(`/notes/docs/${id}`);
  const dlg = el(`<dialog><div class="body"><h3>${esc(n.title)}</h3>
    <textarea id="ntBody" style="min-height:240px">${esc(n.body_md || "")}</textarea>
    <div class="row" style="margin-top:10px"><button class="primary" id="ntSave">저장</button><button class="ghost" id="ntDel">삭제</button><button class="ghost" id="ntClose">닫기</button></div></div></dialog>`);
  document.body.appendChild(dlg); dlg.showModal();
  $("#ntSave", dlg).onclick = async () => { await patch(`/notes/docs/${id}`, { title: n.title, body_md: $("#ntBody", dlg).value }); dlg.close(); viewNotes(); };
  $("#ntDel", dlg).onclick = async () => { await api(`/notes/docs/${id}`, { method: "DELETE" }); dlg.close(); viewNotes(); };
  $("#ntClose", dlg).onclick = () => { dlg.close(); viewNotes(); };
}

// ── 모듈 9: 검색 ────────────────────────────────
async function viewSearch() {
  const v = view();
  v.innerHTML = `
    <div class="search-hero">
      <input id="sq" placeholder="검색 (한국어 초성 가능: ㅅㅍ)" autofocus />
      <div class="row" style="justify-content:center;margin-top:10px">
        <select style="width:160px" id="ssort"><option value="relevance">정확도순</option><option value="recent">최신순</option></select>
      </div>
    </div>
    <div id="sr"></div>`;
  const run = async () => {
    const q = $("#sq").value;
    if (!q) { $("#sr").innerHTML = ""; return; }
    const d = await api(`/search?q=${encodeURIComponent(q)}&sort=${$("#ssort").value}`);
    $("#sr").innerHTML = `<div class="muted" style="margin-bottom:10px">총 ${d.total}건</div>` +
      (d.groups.map((g) => `<div class="card" style="margin-bottom:12px"><h3>${esc(g.module)}</h3><ul>${g.items.map((it) => `<li>${esc(it.title || "")} <span class="tag">${esc(it.snippet || "")}</span></li>`).join("")}</ul></div>`).join("") || "<div class='muted'>결과 없음</div>");
  };
  $("#sq").oninput = () => { clearTimeout(window._sd); window._sd = setTimeout(run, 250); };
  $("#ssort").onchange = run;
}

// ── 모듈 10: 앨범 ───────────────────────────────
async function viewAlbum() {
  const d = await api("/album/exports");
  const v = view();
  v.innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <h3>연간 앨범 내보내기 (PDF)</h3>
      <div class="row">
        <input type="date" id="alFrom" /><input type="date" id="alTo" />
        <button class="primary" id="alGo">PDF 생성</button>
      </div>
      <div class="muted">아이 일기 · 부모 일기 · 가족 게시판을 지정 기간으로 묶어 PDF로 만듭니다.</div>
    </div>
    <div class="card"><h3>내보내기 이력</h3><ul>${d.exports.map((x) => `<li>${esc(x.date_from)} ~ ${esc(x.date_to)} <span class="tag">${x.bytes || 0}bytes</span> <a href="${API}/album/export/${x.id}/download">다운로드</a></li>`).join("") || "<li class='muted'>없음</li>"}</ul></div>`;
  $("#alGo").onclick = async () => {
    await post("/album/export", { date_from: $("#alFrom").value || "1900-01-01", date_to: $("#alTo").value || "2999-12-31" });
    viewAlbum();
  };
}

// ── 설정 ─────────────────────────────────
let _setTab = "calendar";
const SET_MODULES = [
  ["calendar", "캘린더"], ["kid", "아이 일기"], ["parents", "부모 일기"],
  ["progress", "진도"], ["english", "영어"], ["board", "게시판"], ["notes", "노트"],
];
async function _putSettings(obj) {
  return api("/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(obj) });
}
async function viewSettings() {
  const v = view();
  const st = await api("/settings");
  v.innerHTML = `
    <div class="card" style="margin-bottom:12px"><h3 style="margin:0">⚙️ 설정</h3></div>
    <div class="row" style="margin-bottom:12px" id="setTabs"></div>
    <div id="setBody"></div>`;
  const tabs = $("#setTabs");
  for (const [k, label] of SET_MODULES) {
    const b = el(`<button class="${k === _setTab ? "active" : ""}">${label}</button>`);
    b.onclick = () => { _setTab = k; viewSettings(); };
    tabs.appendChild(b);
  }
  const body = $("#setBody");
  if (_setTab === "calendar") {
    const cur = st.sync_minutes || 10;
    let opts = "";
    for (let m = 5; m <= 120; m += 5) opts += `<option value="${m}" ${m === cur ? "selected" : ""}>${m}분</option>`;
    body.innerHTML = `<div class="card"><h3>캘린더 · 구글 동기화</h3>
      <div class="row"><span class="muted">구글 → 포털 동기화 주기</span>
        <select id="setSync" style="width:120px">${opts}</select>
        <button class="primary" id="setSyncSave">저장</button></div>
      <div class="muted" style="margin-top:8px">5~120분, 5분 단위 (기본 10분). 다음 동기화 주기부터 적용됩니다.</div>
      <div id="setMsg" class="muted" style="margin-top:8px"></div></div>`;
    $("#setSyncSave").onclick = async () => {
      await _putSettings({ sync_minutes: parseInt($("#setSync").value, 10) });
      $("#setMsg").textContent = "저장했습니다.";
    };
  } else if (_setTab === "board") {
    const authors = (st.board_authors && st.board_authors.length) ? st.board_authors : ["엄마", "아빠", "시연"];
    body.innerHTML = `<div class="card"><h3>게시판 · 글쓴이 이름</h3>
      <div class="muted">게시판에서 글쓴이를 고를 수 있는 이름 목록입니다.</div>
      <div id="setAuthors" style="margin-top:8px"></div>
      <div class="row" style="margin-top:8px"><button class="ghost" id="setAddAuthor">+ 이름 추가</button>
        <button class="primary" id="setAuthSave">저장</button></div>
      <hr style="border:0;border-top:1px dashed var(--line);margin:14px 0">
      <h3>게시판 · 본문 줄간격</h3>
      <div class="row"><input type="number" id="setBdLh" min="1" max="3" step="0.1" style="width:90px" value="${lhOf(st.bd_line_height)}" /><span class="muted">(1.0~3.0, 기본 1.6)</span>
        <button class="primary" id="setBdLhSave">저장</button></div>
      <div id="setMsg" class="muted" style="margin-top:8px"></div></div>`;
    const box = $("#setAuthors");
    const addRow = (val = "") => {
      const r = el(`<div class="row" style="margin-top:6px"><input class="grow" value="${esc(val)}" placeholder="이름" /><button class="ghost" data-rm>✕</button></div>`);
      r.querySelector("[data-rm]").onclick = () => r.remove();
      box.appendChild(r);
    };
    authors.forEach((a) => addRow(a));
    $("#setAddAuthor").onclick = () => addRow("");
    $("#setAuthSave").onclick = async () => {
      const list = [...box.querySelectorAll("input")].map((i) => i.value.trim()).filter(Boolean);
      await _putSettings({ board_authors: list });
      $("#setMsg").textContent = "저장했습니다.";
    };
    $("#setBdLhSave").onclick = async () => {
      await _putSettings({ bd_line_height: parseFloat($("#setBdLh").value) });
      $("#setMsg").textContent = "저장했습니다.";
    };
  } else if (_setTab === "parents") {
    body.innerHTML = `<div class="card"><h3>부모 일기 · 본문 줄간격</h3>
      <div class="row"><input type="number" id="setPaLh" min="1" max="3" step="0.1" style="width:90px" value="${lhOf(st.pa_line_height)}" /><span class="muted">(1.0~3.0, 기본 1.6)</span>
        <button class="primary" id="setPaLhSave">저장</button></div>
      <div id="setMsg" class="muted" style="margin-top:8px"></div></div>`;
    $("#setPaLhSave").onclick = async () => {
      await _putSettings({ pa_line_height: parseFloat($("#setPaLh").value) });
      $("#setMsg").textContent = "저장했습니다.";
    };
  } else if (_setTab === "english") {
    // 발음평가(Azure Speech Pronunciation) 설정 + 말하기 평가 on/off
    const eng = st.english_pron_engine || "none";
    const avail = !!st.speaking_available;              // 키 설정됨?
    body.innerHTML = `<div class="card"><h3>영어 · 발음평가(말하기 채점)</h3>
      <div class="row"><span class="muted">발음평가 엔진</span>
        <select id="setPronEng" style="width:220px">
          <option value="none" ${eng === "none" ? "selected" : ""}>없음 (STT 보조 점수)</option>
          <option value="azure" ${eng === "azure" ? "selected" : ""}>Azure Speech Pronunciation (월 5시간 무료)</option>
        </select></div>
      <div class="row" style="margin-top:8px"><input id="setAzRegion" class="grow" placeholder="Azure 리전 (예: koreacentral)" value="${esc(st.azure_speech_region || "")}" />
        <input id="setAzKey" type="password" class="grow" placeholder="${st.azure_key_set ? "키 설정됨 (변경 시에만 입력)" : "Azure Speech 키"}" /></div>
      <div class="row" style="margin-top:8px"><button class="primary" id="setEngSave">발음평가 설정 저장</button></div>
      <div class="muted" style="margin-top:8px">키는 서버 설정(settings)에 저장됩니다(git 제외). Azure 무료(F0) 월 5시간.</div>
      <div class="muted" style="margin-top:4px">또는 파일로 관리: <b>data/secrets/_cred_key.json</b> — 예: <code>secrets/_cred_key.example.json</code> 복사 후 <code>azure_speech.key</code>/<code>region</code>, <code>llm.api_key</code> 입력(화면 입력이 우선).</div>
      <hr style="border:0;border-top:1px dashed var(--line);margin:14px 0">
      <label class="tag" style="opacity:${avail ? "1" : ".5"}">
        <input type="checkbox" id="setSpeak" style="width:auto" ${st.speaking_enabled ? "checked" : ""} ${avail ? "" : "disabled"}> 말하기 평가 사용</label>
      <div class="muted" style="margin-top:6px">${avail ? "키가 설정되어 말하기 평가를 켤 수 있습니다." : "발음 API 키가 설정되지 않아 말하기 평가를 켤 수 없습니다(체크박스 비활성)."}</div>
      <hr style="border:0;border-top:1px dashed var(--line);margin:14px 0">
      <hr style="border:0;border-top:1px dashed var(--line);margin:14px 0">
      <h3>영어 · LLM (사전·번역·OCR 번역·그림설명)</h3>
      <div class="row" style="margin-top:8px"><span class="muted">영어 본문 줄간격</span>
        <input id="setEnLh" type="number" step="0.1" min="1.0" max="3.0" value="${st.en_line_height || 1.8}" style="width:90px" />
      </div>
      <div class="row" style="margin-top:6px"><span class="muted">한글 본문 줄간격</span>
        <input id="setEnKoLh" type="number" step="0.1" min="1.0" max="3.0" value="${st.en_ko_line_height || 1.8}" style="width:90px" />
        <button class="primary" id="setEnLhSave">저장</button></div>
      <div class="muted" style="margin-top:6px">영어 따라 읽기의 <b>영어</b>·<b>번역(한글)</b> 본문 줄간격(1.0~3.0). 기본 1.8.</div>
      <hr style="border:0;border-top:1px dashed var(--line);margin:14px 0">
      <h3>영어 · 읽어주기(TTS)</h3>
      <div class="row"><span class="muted">목소리</span>
        <select id="setVoice" style="width:160px">
          <option value="female" ${st.en_tts_voice !== "male" ? "selected" : ""}>여자 목소리 (기본)</option>
          <option value="male" ${st.en_tts_voice === "male" ? "selected" : ""}>남자 목소리</option>
        </select>
        <span class="muted">기준 속도(mp3 생성)</span>
        <select id="setTtsRate" style="width:120px">${[1, 1.25, 1.5].map((r) => `<option value="${r}" ${Number(st.en_tts_rate || 1.25) === r ? "selected" : ""}>${r}×</option>`).join("")}</select>
        <button class="primary" id="setVoiceSave">저장</button></div>
      <div class="muted" style="margin-top:6px">mp3를 만드는 기준 속도입니다. 학습 화면의 재생 슬라이더 기본은 <b>1.0×</b>(=기준보다 25% 느림)이고, 슬라이더를 올리면 mp3를 더 빠르게 재생합니다.</div>
      <div class="row" style="margin-top:8px"><label class="tag"><input type="checkbox" id="setWrap" style="width:auto" ${Number(st.en_wrap_pages) === 1 ? "checked" : ""}> 권 끝에서 넘기기(마지막→처음 / 처음→마지막)</label></div>
      <div class="muted" style="margin-top:4px">끄면 권의 첫/끝 페이지에서 ◀▶가 비활성(기본)입니다.</div>
      <div class="muted" style="margin-top:6px">기본 속도 1.25× — 따라 읽기에서 1.0×를 골라도 실제 재생은 그보다 <b>느리게(÷1.25)</b> 재생됩니다(배속 기준이 1.25×). 서버 TTS(edge-tts)·브라우저 TTS 모두 적용.</div>
      <hr style="border:0;border-top:1px dashed var(--line);margin:14px 0">
      <div class="muted">단어 사전(한↔영), 자료관리 OCR 후 <b>영→한 번역</b>, 그림 보고 말하기 <b>단계별 설명</b>에 사용합니다.</div>
      <div class="muted" style="margin-top:8px">용도를 골라 순위(1·2·3)별 LLM을 지정합니다. 1순위 실패 시 2→3순위로 자동 시도합니다. 용도별 엔진이 “없음”이면 아래 <b>공통</b>을 씁니다.<br><b>그림보고 말하기</b>는 그림을 직접 보내므로 <b>비전 모델</b>을 지정하세요(예: Groq <code>meta-llama/llama-4-maverick-17b-128e-instruct</code> / <code>…-scout-17b-16e-instruct</code>, Gemini, 자체 서버 VL). 비전 미지원이면 OCR 텍스트로 자동 폴백합니다.</div>
      <div class="row" style="margin-top:8px" id="llmScopeTabs"></div>
      <div id="llmScopeBody"></div>
      <div class="row" style="margin-top:8px"><button class="primary" id="setLlmSave">LLM 설정 저장</button>
        <span class="muted">${st.llm_available ? "✅ 사용 가능" : "키/엔진 미설정"}</span></div>
      <div id="setMsg" class="muted" style="margin-top:8px"></div></div>`;
    // ── LLM 용도별 탭(공통/따라읽기/그림보고말하기) × 3순위 ──
    let llmScope = window._llmScope || "common";
    const _engSel = (idv, eng) => `<select id="${idv}" style="width:210px">${[["none","없음"],["groq","Groq (무료)"],["gemini","Google Gemini"],["openai","OpenAI 호환(자체 서버)"],["ollama","Ollama(로컬/원격)"]].map(([v,l]) => `<option value="${v}" ${eng === v ? "selected" : ""}>${l}</option>`).join("")}</select>`;
    async function renderLlmScope() {
      const tabs = $("#llmScopeTabs");
      tabs.innerHTML = "";
      for (const [k, label] of [["common","공통"],["read","📖 따라읽기(번역)"],["picture","🖼 그림보고 말하기"]]) {
        const b = el(`<button class="${k === llmScope ? "active" : ""}">${label}</button>`);
        b.onclick = () => { llmScope = k; window._llmScope = k; renderLlmScope(); };
        tabs.appendChild(b);
      }
      const pre = llmScope === "common" ? "" : "llm_" + llmScope + "_";
      const engKey = (s) => llmScope === "common" ? ("llm_engine" + s) : (pre + "engine" + s);
      const keyKey = (s) => llmScope === "common" ? ("llm_key_set" + s) : (pre + "key_set" + s);
      const mdlKey = (s) => llmScope === "common" ? ("llm_model" + s) : (pre + "model" + s);
      const basKey = (s) => llmScope === "common" ? ("llm_base_url" + s) : (pre + "base_url" + s);
      const post = llmScope === "common" ? "" : "_" + llmScope;
      const rows = [1, 2, 3].map((n) => {
        const s = n === 1 ? "" : String(n);
        return `<div class="row" style="margin-top:8px"><span class="muted" style="width:56px">${n}순위</span>
          ${_engSel("setLlmEng" + post + s, st[engKey(s)] || "none")}
          <input id="setLlmKey${post}${s}" type="password" style="width:140px" placeholder="${st[keyKey(s)] ? "키 설정됨" : "API 키"}" />
          <input id="setLlmModel${post}${s}" style="width:120px" placeholder="모델(선택)" value="${esc(st[mdlKey(s)] || "")}" /></div>
          <div class="row" style="margin-top:4px"><span style="width:56px"></span><input id="setLlmBase${post}${s}" class="grow" placeholder="base_url(선택) 예: http://166.79.26.88:8000/v1" value="${esc(st[basKey(s)] || "")}" /></div>`;
      }).join("");
      const note = llmScope === "common" ? "이 설정은 모든 용도의 기본입니다."
        : ("이 용도만 다른 LLM을 쓰려면 엔진을 고르세요. <b>없음</b>이면 공통을 사용합니다.");
      $("#llmScopeBody").innerHTML = `<div class="muted" style="margin-top:4px">${note}</div>` + rows +
        `<div class="muted" style="margin-top:6px">예시 · 자체 서버(OpenAI 호환): base_url <code>http://166.79.26.88:8000/v1</code>, 키 불필요 · Groq/Gemini: 키만 · Ollama(네이티브): base_url <code>http://&lt;host&gt;:11434</code></div>`;
    }
    renderLlmScope();
    $("#setLlmSave").onclick = async () => {
      const pl = {};
      const post = llmScope === "common" ? "" : "_" + llmScope;
      for (const n of [1, 2, 3]) {
        const s = n === 1 ? "" : String(n);
        const ek = llmScope === "common" ? ("english_llm_engine" + s) : ("llm" + post + "_engine" + s);
        const kk = "llm" + post + "_api_key" + s;
        const mk = "llm" + post + "_model" + s;
        const bk = "llm" + post + "_base_url" + s;
        pl[ek] = $("#setLlmEng" + post + s).value;
        const k = $("#setLlmKey" + post + s).value.trim(); if (k) pl[kk] = k;
        pl[mk] = $("#setLlmModel" + post + s).value.trim();
        pl[bk] = $("#setLlmBase" + post + s).value.trim();
      }
      await _putSettings(pl);
      $("#setMsg").textContent = "저장했습니다.";
      viewSettings();
    };
    $("#setEnLhSave").onclick = async () => {
      await _putSettings({ en_line_height: parseFloat($("#setEnLh").value), en_ko_line_height: parseFloat($("#setEnKoLh").value) });
      $("#setMsg").textContent = "저장했습니다.";
      viewSettings();
    };
    $("#setVoiceSave").onclick = async () => {
      await _putSettings({ en_tts_voice: $("#setVoice").value, en_tts_rate: parseFloat($("#setTtsRate").value), en_wrap_pages: $("#setWrap").checked ? 1 : 0 });
      $("#setMsg").textContent = "저장했습니다.";
      viewSettings();
    };
    $("#setEngSave").onclick = async () => {
      const pl = { english_pron_engine: $("#setPronEng").value, azure_speech_region: $("#setAzRegion").value.trim() };
      const key = $("#setAzKey").value.trim();
      if (key) pl.azure_speech_key = key;
      await _putSettings(pl);
      $("#setMsg").textContent = "저장했습니다.";
      viewSettings();   // 키 설정 여부에 따라 체크박스 활성/비활성 갱신
    };
    const sp = $("#setSpeak");
    if (sp && !sp.disabled) sp.onchange = async () => {
      try { await _putSettings({ english_speaking_enabled: sp.checked }); $("#setMsg").textContent = "저장했습니다."; }
      catch (e) { $("#setMsg").textContent = "발음 API 키를 먼저 설정하세요."; }
    };
  } else {
    body.innerHTML = `<div class="card"><div class="muted">준비 중입니다. 추후 수정 예정.</div></div>`;
  }
}

// ── 라우터 ──────────────────────────────────────
const ROUTES = { home: viewHome, calendar: viewCalendar, kid: viewKid, parents: viewParents, progress: viewProgress, english: viewEnglish, board: viewBoard, notes: viewNotes, search: viewSearch, album: viewAlbum, settings: viewSettings };
async function route() {
  renderTabs();
  const key = (location.hash.slice(1) || new URLSearchParams(location.search).get("view") || "home").split("?")[0];
  const fn = ROUTES[key] || viewHome;
  view().innerHTML = `<div class="muted">불러오는 중…</div>`;
  try { await fn(); } catch (e) { view().innerHTML = `<div class="card" style="color:var(--warn)">오류: ${esc(e.message)}</div>`; }
  if (key !== "board" && window._sse) { window._sse.close(); window._sse = null; }
}
window.addEventListener("hashchange", route);
route();
