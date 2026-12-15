// ── 설정 ─────────────────────────────────────
import { $, api, el, esc, lhOf, view } from "./core.js";

let _setTab = "calendar";
const SET_MODULES = [
  ["calendar", "캘린더"], ["kid", "아이 일기"], ["parents", "부모 일기"],
  ["progress", "진도"], ["english", "영어"], ["board", "게시판"], ["notes", "노트"],
];
async function _putSettings(obj) {
  return api("/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(obj) });
}
export async function viewSettings() {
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
        <select id="setSync" style="width:120px">${opts}</select></div>
      <div class="muted" style="margin-top:8px">5~120분, 5분 단위 (기본 10분). 다음 동기화 주기부터 적용됩니다.</div>
      <div id="setMsg" class="muted" style="margin-top:8px"></div>
      <div class="row" style="margin-top:10px"><button class="primary" id="setSave">💾 설정 저장</button></div></div>`;
    $("#setSave").onclick = async () => {
      await _putSettings({ sync_minutes: parseInt($("#setSync").value, 10) });
      $("#setMsg").textContent = "저장했습니다.";
    };
  } else if (_setTab === "board") {
    const authors = (st.board_authors && st.board_authors.length) ? st.board_authors : ["엄마", "아빠", "시연"];
    body.innerHTML = `<div class="card"><h3>게시판 · 글쓴이 이름</h3>
      <div class="muted">게시판에서 글쓴이를 고를 수 있는 이름 목록입니다.</div>
      <div id="setAuthors" style="margin-top:8px"></div>
      <div class="row" style="margin-top:8px"><button class="ghost" id="setAddAuthor">+ 이름 추가</button></div>
      <hr style="border:0;border-top:1px dashed var(--line);margin:14px 0">
      <h3>게시판 · 본문 줄간격</h3>
      <div class="row"><input type="number" id="setBdLh" min="1" max="3" step="0.1" style="width:90px" value="${lhOf(st.bd_line_height)}" /><span class="muted">(1.0~3.0, 기본 1.6)</span></div>
      <div id="setMsg" class="muted" style="margin-top:8px"></div>
      <div class="row" style="margin-top:10px"><button class="primary" id="setSave">💾 설정 저장</button></div></div>`;
    const box = $("#setAuthors");
    const addRow = (val = "") => {
      const r = el(`<div class="row" style="margin-top:6px"><input class="grow" value="${esc(val)}" placeholder="이름" /><button class="ghost" data-rm>✕</button></div>`);
      r.querySelector("[data-rm]").onclick = () => r.remove();
      box.appendChild(r);
    };
    authors.forEach((a) => addRow(a));
    $("#setAddAuthor").onclick = () => addRow("");
    $("#setSave").onclick = async () => {
      const list = [...box.querySelectorAll("input")].map((i) => i.value.trim()).filter(Boolean);
      await _putSettings({ board_authors: list, bd_line_height: parseFloat($("#setBdLh").value) });
      $("#setMsg").textContent = "저장했습니다.";
    };
  } else if (_setTab === "parents") {
    body.innerHTML = `<div class="card"><h3>부모 일기 · 본문 줄간격</h3>
      <div class="row"><input type="number" id="setPaLh" min="1" max="3" step="0.1" style="width:90px" value="${lhOf(st.pa_line_height)}" /><span class="muted">(1.0~3.0, 기본 1.6)</span></div>
      <div id="setMsg" class="muted" style="margin-top:8px"></div>
      <div class="row" style="margin-top:10px"><button class="primary" id="setSave">💾 설정 저장</button></div></div>`;
    $("#setSave").onclick = async () => {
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
        <input id="setEnKoLh" type="number" step="0.1" min="1.0" max="3.0" value="${st.en_ko_line_height || 1.8}" style="width:90px" /></div>
      <div class="muted" style="margin-top:8px">영어 따라 읽기의 <b>영어</b>·<b>번역(한글)</b> 본문 줄간격(1.0~3.0). 기본 1.8.</div>
      <div class="row" style="margin-top:6px"><span class="muted">한국어 글자 크기(px)</span>
        <input id="setEnKoFs" type="number" step="1" min="14" max="40" value="${st.en_ko_font_size || 22}" style="width:90px" /></div>
      <div class="muted" style="margin-top:4px">따라 읽기·그림 보고 말하기의 <b>번역(한글)</b> 글자 크기(14~40px). 기본 22.</div>
      <hr style="border:0;border-top:1px dashed var(--line);margin:14px 0">
      <h3>영어 · 읽어주기(TTS)</h3>
      <div class="row"><span class="muted">목소리</span>
        <select id="setVoice" style="width:160px">
          <option value="female" ${st.en_tts_voice !== "male" ? "selected" : ""}>여자 목소리 (기본)</option>
          <option value="male" ${st.en_tts_voice === "male" ? "selected" : ""}>남자 목소리</option>
        </select>
        <span class="muted">기준 속도(mp3 생성)</span>
        <select id="setTtsRate" style="width:120px">${[1, 1.25, 1.5].map((r) => `<option value="${r}" ${Number(st.en_tts_rate || 1.25) === r ? "selected" : ""}>${r}×</option>`).join("")}</select></div>
      <div class="muted" style="margin-top:8px">mp3를 만드는 기준 속도입니다. 학습 화면의 재생 슬라이더 기본은 <b>1.0×</b>(=기준보다 25% 느림)이고, 슬라이더를 올리면 mp3를 더 빠르게 재생합니다.</div>
      <div class="row" style="margin-top:8px"><label class="tag"><input type="checkbox" id="setWrap" style="width:auto" ${Number(st.en_wrap_pages) === 1 ? "checked" : ""}> 권 끝에서 넘기기(마지막→처음 / 처음→마지막)</label></div>
      <div class="muted" style="margin-top:4px">끄면 권의 첫/끝 페이지에서 ◀▶가 비활성(기본)입니다.</div>
      <div class="muted" style="margin-top:6px">기본 속도 1.25× — 따라 읽기에서 1.0×를 골라도 실제 재생은 그보다 <b>느리게(÷1.25)</b> 재생됩니다(배속 기준이 1.25×). 서버 TTS(edge-tts)·브라우저 TTS 모두 적용.</div>
      <hr style="border:0;border-top:1px dashed var(--line);margin:14px 0">
      <div class="muted">단어 사전(한↔영), 자료관리 OCR 후 <b>영→한 번역</b>, 그림 보고 말하기 <b>단계별 설명</b>에 사용합니다.</div>
      <div class="muted" style="margin-top:8px">용도를 골라 순위(1·2·3)별 LLM을 지정합니다. 1순위 실패 시 2→3순위로 자동 시도합니다. 용도별 엔진이 "없음"이면 아래 <b>공통</b>을 씁니다.<br><b>그림보고 말하기</b>는 그림을 직접 보내므로 <b>비전 모델</b>을 지정하세요(예: Groq <code>meta-llama/llama-4-maverick-17b-128e-instruct</code> / <code>…-scout-17b-16e-instruct</code>, Gemini, 자체 서버 VL). 비전 미지원이면 OCR 텍스트로 자동 폴백합니다.</div>
      <div class="row" style="margin-top:8px" id="llmScopeTabs"></div>
      <div id="llmScopeBody"></div>
      <div class="row" style="margin-top:8px"><span class="muted">${st.llm_available ? "✅ LLM 사용 가능" : "LLM 키/엔진 미설정"}</span></div>
      <div id="setMsg" class="muted" style="margin-top:8px"></div>
      <div class="row" style="margin-top:10px"><button class="primary" id="setSave">💾 설정 저장</button></div></div>`;
    // ── LLM 용도별 탭(공통/따라읽기/그림보고말하기) × 3순위 ──
    let llmScope = window._llmScope || "common";
    const _engSel = (idv, eng) => `<select id="${idv}" style="width:210px">${[["none", "없음"], ["groq", "Groq (무료)"], ["gemini", "Google Gemini"], ["openai", "OpenAI 호환(자체 서버)"], ["ollama", "Ollama(로컬/원격)"]].map(([v, l]) => `<option value="${v}" ${eng === v ? "selected" : ""}>${l}</option>`).join("")}</select>`;
    async function renderLlmScope() {
      const tabs = $("#llmScopeTabs");
      tabs.innerHTML = "";
      for (const [k, label] of [["common", "공통"], ["read", "📖 따라읽기(번역)"], ["picture", "🖼 그림보고 말하기"]]) {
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
    // ── 공통 [설정 저장] — 영어 탭의 모든 입력을 한 번에 저장 ──
    $("#setSave").onclick = async () => {
      const pl = {};
      // 발음평가 + 키 (변경 시에만)
      pl.english_pron_engine = $("#setPronEng").value;
      pl.azure_speech_region = $("#setAzRegion").value.trim();
      const azk = $("#setAzKey").value.trim(); if (azk) pl.azure_speech_key = azk;
      const spk = $("#setSpeak"); if (spk && !spk.disabled) pl.english_speaking_enabled = spk.checked;
      // 줄간격
      pl.en_line_height = parseFloat($("#setEnLh").value);
      pl.en_ko_line_height = parseFloat($("#setEnKoLh").value);
      pl.en_ko_font_size = parseInt($("#setEnKoFs").value, 10) || 22;
      // TTS + 권 끝 넘기기
      pl.en_tts_voice = $("#setVoice").value;
      pl.en_tts_rate = parseFloat($("#setTtsRate").value);
      pl.en_wrap_pages = $("#setWrap").checked ? 1 : 0;
      // LLM(현재 용도 탭의 1·2·3순위)
      const post = llmScope === "common" ? "" : "_" + llmScope;
      for (const n of [1, 2, 3]) {
        const s = n === 1 ? "" : String(n);
        const ek = llmScope === "common" ? ("english_llm_engine" + s) : ("llm" + post + "_engine" + s);
        pl[ek] = $("#setLlmEng" + post + s).value;
        const k = $("#setLlmKey" + post + s).value.trim(); if (k) pl["llm" + post + "_api_key" + s] = k;
        pl["llm" + post + "_model" + s] = $("#setLlmModel" + post + s).value.trim();
        pl["llm" + post + "_base_url" + s] = $("#setLlmBase" + post + s).value.trim();
      }
      try {
        await _putSettings(pl);
        $("#setMsg").textContent = "저장했습니다.";
        viewSettings();
      } catch (e) { $("#setMsg").textContent = "저장 실패: " + (e.message || e); }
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
