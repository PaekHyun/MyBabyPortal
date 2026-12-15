// 음성 녹음(MediaRecorder) 공용 대화상자 — 모듈 3(아이 일기)·4(부모 일기)에서 공용.
import { api, el, esc } from "./core.js";

export function recordDialog() {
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

export async function uploadVoice(url, blob, fname) {
  const fd = new FormData();
  fd.append("file", blob, fname || "voice.webm");
  return api(url, { method: "POST", body: fd });
}
