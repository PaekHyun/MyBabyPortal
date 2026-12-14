// ── 모듈 6: 영어 — 자료관리 서브탭(시리즈/책/페이지 업로드·트리·OCR·AI 단계) ──
import { API, $, api, esc, lightbox, post, upload } from "./core.js";

let ENMANKIND = "read";   // 자료관리: read(따라 읽기) / picture(그림 보고 말하기)
let ENMTREE = {};          // 자료관리 트리 펼침(기본 접힘)

export async function enManage() {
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
