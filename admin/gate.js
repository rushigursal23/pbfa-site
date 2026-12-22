/* =========================================================
   Admin → Gate scan: point the phone camera at a pass QR code.
   Any admin (owner or editor) can use it, and gate staff through the
   private link page /gate (assets/js/gate-page.js). The database
   decides, and marks the entry (once per day).
   Uses the browser's built-in QR reader when it has one (Android
   Chrome), otherwise the bundled jsQR library (iPhone).
   ========================================================= */
const RESULT = {
  ok: { cls: "gate--ok", title: "✓ VALID – let them in", mr: "वैध – प्रवेश द्या" },
  already: { cls: "gate--warn", title: "⚠ ALREADY ENTERED TODAY", mr: "आज आधीच प्रवेश झाला" },
  invalid: { cls: "gate--bad", title: "✕ NOT VALID", mr: "पास वैध नाही" },
  not_found: { cls: "gate--bad", title: "✕ PASS NOT FOUND", mr: "पास सापडला नाही" },
  error: { cls: "gate--bad", title: "Could not check – try again", mr: "तपासता आले नाही" },
};
const time = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

let stream = null, timer = null, busyCheck = false, lastCode = "", lastAt = 0, lastFailed = false, wake = null;
const stayAwake = async () => { try { wake = await navigator.wakeLock?.request("screen"); } catch { /* not supported */ } };
document.addEventListener("visibilitychange", () => { if (!document.hidden && stream) stayAwake(); });
export function stopGate() {
  clearInterval(timer); timer = null;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  wake?.release().catch(() => {}); wake = null;
}

function loadJsQr() {
  if (window.jsQR) return Promise.resolve();
  return new Promise((ok, fail) => {
    const s = Object.assign(document.createElement("script"), { src: new URL("../assets/vendor/jsqr-1.4.0.js", import.meta.url).href, onload: ok, onerror: fail });
    document.head.appendChild(s);
  });
}

const adminCheck = (sb) => async (code) => {
  const { data, error } = await sb.rpc("gate_check", { p_code: code, p_mark: true });
  if (error) throw error;
  return data;
};

export function renderGate({ sb, state, main, esc, friendly, staff = false, check: ask = adminCheck(sb) }) {
  stopGate();
  main.innerHTML = `
    <div class="panel-head"><div><h1>Gate scan</h1><p class="muted">Scan the QR code on the visitor’s pass. Each pass can enter once per day.</p></div></div>
    <div class="gate">
      <div class="gate__camera">
        <video playsinline muted></video>
        <button class="btn btn--primary btn--block" type="button" data-start>Start camera</button>
        <p class="muted gate__hint" hidden>Hold the QR code inside the frame.</p>
      </div>
      <div class="gate__result" aria-live="assertive"><p class="muted">The result appears here.</p></div>
      <form class="uploader gate__manual" style="border-style:solid">
        <div class="field"><label for="g-code">No QR? Type the pass number</label><input id="g-code" placeholder="EXPO26-0001" autocomplete="off" autocapitalize="characters"></div>
        ${staff ? `<div class="field"><label for="g-last4">Last 4 digits of mobile</label><input id="g-last4" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" required autocomplete="off"></div>` : ""}
        <button class="btn btn--outline" type="submit">Check</button>
      </form>
    </div>`;
  const video = main.querySelector("video"), out = main.querySelector(".gate__result"), startBtn = main.querySelector("[data-start]");

  const show = (r) => {
    const k = RESULT[r.result] || RESULT.error;
    out.className = `gate__result ${k.cls}`;
    out.innerHTML = `
      <strong class="gate__title">${k.title}</strong><span class="gate__mr" lang="mr">${k.mr}</span>
      ${r.name ? `<span class="gate__name">${esc(r.name)}</span>` : ""}
      ${r.pass_no ? `<span>${esc(r.pass_no)}${r.mode === "test" ? " · TEST PASS" : ""}</span>` : ""}
      ${r.address ? `<span class="muted">${esc(r.address)}</span>` : ""}
      ${r.result === "already" ? `<span>Entered at ${esc(time(r.entered_at))}${r.entered_by ? ` · ${esc(r.entered_by)}` : ""}</span>` : ""}
      ${r.result === "ok" && r.entered_before ? `<span class="muted">Last visit ${esc(time(r.entered_before))}</span>` : ""}
      ${r.result === "invalid" ? `<span>${esc(r.payment === "refunded" ? "Payment refunded" : "Not paid")}</span>` : ""}
      ${r.message ? `<span class="muted">${esc(r.message)}</span>` : ""}`;
    navigator.vibrate?.(r.result === "ok" ? 120 : [80, 60, 80, 60, 200]);
  };

  const check = async (code, last4) => {
    if (busyCheck) return;
    busyCheck = true;
    out.className = "gate__result"; out.innerHTML = `<p class="muted">Checking…</p>`;
    try {
      const r = await ask(code, last4);
      lastFailed = false;
      if (out.isConnected) show(r);
    } catch (e) { lastFailed = true; show({ result: "error", message: friendly(e) }); }
    finally { busyCheck = false; }
  };

  const onCode = (raw) => {
    const code = String(raw || "").trim();
    if (!/^PBFA:[0-9a-f-]{36}$/i.test(code)) return; // ignore QR codes that are not PBFA passes
    if (code === lastCode && Date.now() - lastAt < 4000) { // same pass still in front of the camera
      if (!lastFailed) lastAt = Date.now(); // keep showing its result; after a failed check, try again
      return;
    }
    lastCode = code; lastAt = Date.now();
    check(code);
  };

  startBtn.addEventListener("click", async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    } catch {
      show({ result: "error", message: "Camera not allowed. Allow camera access for this site in the browser settings, or type the pass number below." });
      return;
    }
    video.srcObject = stream; await video.play();
    stayAwake();
    startBtn.hidden = true; main.querySelector(".gate__hint").hidden = false;
    let detector = null;
    if ("BarcodeDetector" in window) { try { detector = new window.BarcodeDetector({ formats: ["qr_code"] }); } catch { detector = null; } }
    if (!detector) await loadJsQr();
    const cv = document.createElement("canvas"), ctx = cv.getContext("2d", { willReadFrequently: true });
    timer = setInterval(async () => {
      if (state.tab !== "gate") return stopGate();
      if (busyCheck || video.readyState < 2) return;
      try {
        if (detector) {
          const codes = await detector.detect(video);
          if (codes[0]) onCode(codes[0].rawValue);
        } else {
          const w = 480, h = Math.round(480 * video.videoHeight / video.videoWidth);
          cv.width = w; cv.height = h; ctx.drawImage(video, 0, 0, w, h);
          const r = window.jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" });
          if (r) onCode(r.data);
        }
      } catch { /* keep scanning */ }
    }, 250);
  });

  main.querySelector(".gate__manual").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = main.querySelector("#g-code").value.trim();
    if (v) check(v, main.querySelector("#g-last4")?.value.trim());
  });
}
