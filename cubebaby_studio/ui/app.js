/* CubeBaby Studio — Frontend interativo para simulador, detecção USB, engenheiro de timbres e biblioteca SQLite */

const state = {
  hardware: null,
  usbDetection: null,
  presets: [],
  lastGenerated: null,
  targetSlot: "A",
  usbLiveSync: false,
  lastUsbConnected: false,
  autoSyncedUsbOnce: false,
  pedalboardCatalog: null,
  customCompiled: null,
  bankSlots: { A: null, B: null, C: null },
  patch: {
    type_slot: 1,
    gain: 25,
    tone: 50,
    mod: 50,
    delay_time: 45,
    delay_fb: 30,
    delay_mix: 0,
    reverb: 25,
    ir_cab_slot: 3,
    volume: 70,
    footswitch_c_preamp: true,
    footswitch_b_mod_delay: true,
    footswitch_a_reverb_ir: true,
  },
};

const KNOB_META = {
  type_slot: { label: "TYPE", min: 1, max: 9, step: 1, discrete: true },
  gain: { label: "GAIN", min: 0, max: 100, step: 1 },
  tone: { label: "TONE", min: 0, max: 100, step: 1 },
  mod: { label: "MOD", min: 0, max: 100, step: 1 },
  delay_time: { label: "TIME", min: 0, max: 100, step: 1 },
  delay_fb: { label: "FB", min: 0, max: 100, step: 1 },
  delay_mix: { label: "MIX", min: 0, max: 100, step: 1 },
  reverb: { label: "REVERB", min: 0, max: 100, step: 1 },
  ir_cab_slot: { label: "IR CAB", min: 1, max: 9, step: 1, discrete: true },
  volume: { label: "VOLUME", min: 0, max: 100, step: 1 },
};

/* ==================== DESFAZER / REFAZER (Ctrl+Z / Ctrl+Y) ==================== */
const patchHistory = { past: [], future: [], lastAt: 0 };

function recordHistory() {
  // Agrupa alterações contínuas (ex.: arrastar um knob) em um único passo
  const now = Date.now();
  if (now - patchHistory.lastAt < 600) { patchHistory.lastAt = now; return; }
  patchHistory.lastAt = now;
  const snap = JSON.stringify(state.patch);
  if (patchHistory.past[patchHistory.past.length - 1] === snap) return;
  patchHistory.past.push(snap);
  if (patchHistory.past.length > 100) patchHistory.past.shift();
  patchHistory.future.length = 0;
}

function undoPatch() {
  if (!patchHistory.past.length) { showToast("Nada para desfazer."); return; }
  patchHistory.future.push(JSON.stringify(state.patch));
  applyPatchToPedal(JSON.parse(patchHistory.past.pop()), { recordUndo: false });
  patchHistory.lastAt = 0;
  showToast("Desfeito (Ctrl+Y para refazer)");
}

function redoPatch() {
  if (!patchHistory.future.length) { showToast("Nada para refazer."); return; }
  patchHistory.past.push(JSON.stringify(state.patch));
  applyPatchToPedal(JSON.parse(patchHistory.future.pop()), { recordUndo: false });
  patchHistory.lastAt = 0;
  showToast("Refeito");
}

document.addEventListener("keydown", (e) => {
  const tag = (e.target.tagName || "").toLowerCase();
  const typing = ["input", "textarea", "select"].includes(tag) && e.target.type !== "range";
  if (typing || !(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  if (k === "z" && !e.shiftKey) { e.preventDefault(); undoPatch(); }
  else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); redoPatch(); }
});

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeExternalUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    if (u.protocol === "https:" || u.protocol === "http:") return u.href;
  } catch (_) {}
  return "";
}

function isOfflineMode() {
  return localStorage.getItem("cubebaby_offline_mode") === "1";
}
window.isOfflineMode = isOfflineMode;

function applyOfflineModeUI() {
  const off = isOfflineMode();
  const btn = document.getElementById("btn-offline-toggle");
  const lbl = document.getElementById("offline-pill-label");
  if (lbl) lbl.textContent = off ? "100% Offline" : "Rede: Online";
  if (btn) btn.classList.toggle("active", off);
}

function showConfirmDialog(message, title = "Confirmar ação") {
  const modal = document.getElementById("confirm-modal");
  const msgEl = document.getElementById("confirm-modal-message");
  const titleEl = document.getElementById("confirm-modal-title");
  const okBtn = document.getElementById("btn-confirm-ok");
  const cancelBtn = document.getElementById("btn-confirm-cancel");
  const closeBtn = document.getElementById("btn-close-confirm-modal");
  if (!modal || !msgEl || !okBtn || !cancelBtn) {
    return Promise.resolve(window.confirm(message));
  }
  titleEl.textContent = title;
  msgEl.textContent = message;
  modal.classList.remove("hidden");
  okBtn.focus();
  return new Promise((resolve) => {
    const cleanup = (answer) => {
      modal.classList.add("hidden");
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      closeBtn?.removeEventListener("click", onCancel);
      resolve(answer);
    };
    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    closeBtn?.addEventListener("click", onCancel);
  });
}

// Intercepta respostas 401 com pin_required (modo --lan no Wi-Fi) para exibir o modal de PIN
(function installLanPinInterceptor() {
  if (window.AndroidCubeBaby) return;
  const origFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const res = await origFetch(input, init);
    if (res.status === 401) {
      try {
        const clone = res.clone();
        const data = await clone.json();
        if (data && data.pin_required) {
          const modal = document.getElementById("lan-pin-modal");
          if (modal && modal.classList.contains("hidden")) {
            modal.classList.remove("hidden");
            document.getElementById("lan-pin-input")?.focus();
          }
        }
      } catch (_) {}
    }
    return res;
  };
})();

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    ["preset-modal", "community-modal", "ai-modal", "confirm-modal"].forEach((id) => {
      const m = document.getElementById(id);
      if (m && !m.classList.contains("hidden")) m.classList.add("hidden");
    });
  }
});

function showToast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add("hidden"), 3200);
}

function percentToClock(val) {
  const v = Math.max(0, Math.min(100, Number(val) || 0));
  const totalMinutes = Math.round((v / 100) * 600);
  let hours = 7 + Math.floor(totalMinutes / 60);
  let quarter = Math.round((totalMinutes % 60) / 15) * 15;
  if (quarter === 60) {
    hours += 1;
    quarter = 0;
  }
  if (hours > 12) hours -= 12;
  return quarter === 0 ? `${hours}h` : `${hours}h${String(quarter).padStart(2, "0")}`;
}

function modInfo(val) {
  const v = Math.max(0, Math.min(100, Number(val) || 50));
  if (v <= 43) {
    const pct = Math.max(5, Math.round(((43 - v) / 43) * 100));
    return { effect: "chorus", active: true, label: `Chorus ${pct}%`, clock: percentToClock(v) };
  }
  if (v >= 57) {
    const pct = Math.max(5, Math.round(((v - 57) / 43) * 100));
    return { effect: "phaser", active: true, label: `Phaser ${pct}%`, clock: percentToClock(v) };
  }
  return { effect: "off", active: false, label: "OFF (Centro)", clock: "12h" };
}

function valueToAngle(key, val) {
  const meta = KNOB_META[key];
  const ratio = (val - meta.min) / (meta.max - meta.min);
  return -135 + ratio * 270;
}

function isKnobLit(key) {
  const p = state.patch;
  if (key === "volume") return true;
  if (["type_slot", "gain", "tone"].includes(key)) return p.footswitch_c_preamp;
  if (key === "mod") return p.footswitch_b_mod_delay && modInfo(p.mod).active;
  if (["delay_time", "delay_fb", "delay_mix"].includes(key)) return p.footswitch_b_mod_delay && p.delay_mix > 0;
  if (key === "reverb") return p.footswitch_a_reverb_ir && p.reverb > 0;
  if (key === "ir_cab_slot") return p.footswitch_a_reverb_ir && p.ir_cab_slot > 1;
  return false;
}

function knobReadoutText(key, val) {
  if (key === "type_slot") return String(val).padStart(2, "0");
  if (key === "ir_cab_slot") return val === 1 ? "OFF" : String(val).padStart(2, "0");
  if (key === "mod") {
    const m = modInfo(val);
    return m.active ? m.label.replace("Chorus ", "CH ").replace("Phaser ", "PH ") : "OFF";
  }
  if (key === "delay_time") return `${Math.round(60 + (val / 100) * 740)} ms`;
  if ((key === "delay_mix" || key === "reverb") && val === 0) return "OFF";
  return `${val}%`;
}

const KNOB_DEFAULTS = {
  type_slot: 1, gain: 45, tone: 55, mod: 50,
  delay_time: 40, delay_fb: 25, delay_mix: 0,
  reverb: 20, ir_cab_slot: 3, volume: 75,
};

function buildKnobSVG(angle, lit, ratio) {
  const tickCount = 15;
  const litTicks = Math.round(ratio * (tickCount - 1));
  const ticks = Array.from({ length: tickCount }, (_, i) => {
    const a = -135 + (i / (tickCount - 1)) * 270;
    const isActiveTick = lit && i <= litTicks;
    const color = isActiveTick ? "#D9953D" : "#555C66";
    const opacity = isActiveTick ? "1" : "0.55";
    return `<line x1="34" y1="2.5" x2="34" y2="6.5" transform="rotate(${a} 34 34)" stroke="${color}" stroke-width="1.4" stroke-linecap="round" opacity="${opacity}" />`;
  }).join("");
  const pointerColor = lit ? "#D9953D" : "#E6E7E8";
  return `
    <svg class="knob-dial" viewBox="0 0 68 68" aria-hidden="true">
      <g class="knob-ticks">${ticks}</g>
      <circle cx="34" cy="34" r="23" class="knob-cap-outer" />
      <circle cx="34" cy="34" r="20" fill="none" stroke="#343940" stroke-width="2.2" stroke-dasharray="2.2 2.2" opacity="0.85" />
      <circle cx="34" cy="34" r="17.5" class="knob-cap-inner" />
      <g transform="rotate(${angle} 34 34)">
        <line x1="34" y1="26" x2="34" y2="16.5" stroke="${pointerColor}" stroke-width="2.4" stroke-linecap="round" />
      </g>
    </svg>
  `;
}

function setKnobValue(key, rawVal) {
  const meta = KNOB_META[key];
  if (!meta) return;
  const snapped = Math.round(rawVal / meta.step) * meta.step;
  const clamped = Math.max(meta.min, Math.min(meta.max, snapped));
  if (state.patch[key] === clamped) return;
  recordHistory();
  state.patch[key] = clamped;
  renderKnobs(key);
  syncUIWithPatch(true);
  pushLiveParamIfEnabled(key, clamped);
}

function renderKnobs(onlyKey = null) {
  const selector = onlyKey ? `.knob-unit[data-knob="${onlyKey}"]` : ".knob-unit";
  document.querySelectorAll(selector).forEach((container) => {
    const key = container.dataset.knob;
    const meta = KNOB_META[key];
    const val = state.patch[key];
    const lit = isKnobLit(key);
    const ratio = (val - meta.min) / (meta.max - meta.min);
    const angle = valueToAngle(key, val);
    container.classList.toggle("is-lit", lit);
    const existingWrap = container.querySelector(".knob-dial-wrap");
    if (existingWrap) {
      const prevVal = existingWrap.getAttribute("aria-valuenow");
      const prevLit = existingWrap.dataset.lit;
      if (prevVal !== String(val) || prevLit !== String(lit)) {
        existingWrap.innerHTML = buildKnobSVG(angle, lit, ratio);
        existingWrap.setAttribute("aria-valuenow", String(val));
        existingWrap.dataset.lit = String(lit);
      }
      const ro = container.querySelector(".knob-readout");
      if (ro) ro.textContent = knobReadoutText(key, val);
      const inp = container.querySelector("[data-knob-input]");
      if (inp) inp.value = String(val);
      return;
    }

    container.innerHTML = `
      <div class="knob-label">${meta.label}</div>
      <div class="knob-dial-wrap" tabindex="0" role="slider" aria-label="${meta.label}" aria-valuemin="${meta.min}" aria-valuemax="${meta.max}" aria-valuenow="${val}" data-knob-drag="${key}" title="${meta.label}: arraste verticalmente, use a roda do mouse, setas ou duplo clique para resetar">
        ${buildKnobSVG(angle, lit, ratio)}
      </div>
      <div class="knob-readout">${escapeHtml(knobReadoutText(key, val))}</div>
      <input class="knob-slider-sr" type="range" aria-label="${meta.label}" min="${meta.min}" max="${meta.max}" step="${meta.step}" value="${val}" data-knob-input="${key}" />
    `;

    const input = container.querySelector("[data-knob-input]");
    input?.addEventListener("input", (e) => {
      setKnobValue(e.target.dataset.knobInput, Number(e.target.value));
    });

    const wrap = container.querySelector("[data-knob-drag]");
    wrap?.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      try { wrap.setPointerCapture(e.pointerId); } catch (_) {}
      wrap.classList.add("dragging");
      const startY = e.clientY;
      const startVal = state.patch[key];
      const range = meta.max - meta.min;
      const onMove = (ev) => {
        const dy = startY - ev.clientY;
        const sensitivity = (ev.shiftKey || ev.ctrlKey || ev.altKey) ? 420 : 145;
        const delta = (dy / sensitivity) * range;
        setKnobValue(key, startVal + delta);
      };
      const onUp = () => {
        wrap.classList.remove("dragging");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
    wrap?.addEventListener("wheel", (e) => {
      e.preventDefault();
      const dir = e.deltaY < 0 ? 1 : -1;
      const mult = (e.shiftKey || meta.max <= 10) ? 1 : 2;
      setKnobValue(key, state.patch[key] + dir * meta.step * mult);
    }, { passive: false });
    wrap?.addEventListener("dblclick", () => {
      const def = KNOB_DEFAULTS[key] ?? meta.min;
      setKnobValue(key, def);
    });
  });
}

function renderSignalChain() {
  const p = state.patch;
  const preamps = state.hardware ? state.hardware.preamps : [];
  const irs = state.hardware ? state.hardware.ir_cabs : [];
  const preampObj = preamps.find((x) => x.slot === p.type_slot);
  const irObj = irs.find((x) => x.slot === p.ir_cab_slot);
  const mod = modInfo(p.mod);

  const nodes = [
    { title: "GUITARRA", sub: document.getElementById("ctx-guitar-model")?.value || "Entrada IN", active: true },
    {
      title: "PREAMP",
      sub: p.footswitch_c_preamp ? (preampObj ? preampObj.name : `Slot ${p.type_slot}`) : "Bypass (C)",
      active: p.footswitch_c_preamp,
    },
    {
      title: "MOD",
      sub: p.footswitch_b_mod_delay && mod.active ? mod.label : "OFF",
      active: p.footswitch_b_mod_delay && mod.active,
    },
    {
      title: "DELAY",
      sub: p.footswitch_b_mod_delay && p.delay_mix > 0 ? `T:${p.delay_time}% FB:${p.delay_fb}% M:${p.delay_mix}%` : "OFF",
      active: p.footswitch_b_mod_delay && p.delay_mix > 0,
    },
    {
      title: "REVERB",
      sub: p.footswitch_a_reverb_ir && p.reverb > 0 ? `Mix ${p.reverb}%` : "OFF",
      active: p.footswitch_a_reverb_ir && p.reverb > 0,
    },
    {
      title: "IR CAB",
      sub: p.footswitch_a_reverb_ir && p.ir_cab_slot > 1 ? (irObj ? irObj.name : `Slot ${p.ir_cab_slot}`) : "OFF (DI)",
      active: p.footswitch_a_reverb_ir && p.ir_cab_slot > 1,
    },
    { title: "VOLUME", sub: `${p.volume}% (${percentToClock(p.volume)})`, active: true },
  ];

  const strip = document.getElementById("signal-chain-strip");
  strip.innerHTML = nodes
    .map(
      (n, idx) => `
      <div class="chain-node ${n.active ? "active" : "bypassed"}">
        <div class="node-title">${escapeHtml(n.title)}</div>
        <div class="node-sub" title="${escapeHtml(n.sub)}">${escapeHtml(n.sub)}</div>
      </div>
      ${idx < nodes.length - 1 ? '<span class="chain-arrow">→</span>' : ""}
    `
    )
    .join("");
}

let _instrTimer = null;
function refreshLivePhysicalInstructions() {
  const list = document.getElementById("live-physical-steps");
  if (!list) return;
  clearTimeout(_instrTimer);
  _instrTimer = setTimeout(async () => {
    try {
      const res = await fetch("/api/patch/instructions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patch: state.patch, target_slot: state.targetSlot }),
      });
      if (!res.ok) return;
      const data = await res.json();
      list.innerHTML = (data.physical_instructions || [])
        .map((step) => `<li>${escapeHtml(step.replace(/^\d+\.\s*/, ""))}</li>`)
        .join("");
    } catch (_) {}
  }, 150);
}

function syncUIWithPatch(skipKnobs = false) {
  if (!skipKnobs) renderKnobs();
  renderSignalChain();

  document.getElementById("select-preamp").value = String(state.patch.type_slot);
  document.getElementById("select-ir").value = String(state.patch.ir_cab_slot);

  const mod = modInfo(state.patch.mod);
  document.getElementById("mod-live-detail").textContent = `MOD: ${mod.label} • Relógio ${mod.clock}`;

  document.getElementById("group-preamp")?.classList.toggle("bypassed", !state.patch.footswitch_c_preamp);
  document.getElementById("group-mod-delay")?.classList.toggle("bypassed", !state.patch.footswitch_b_mod_delay);
  document.getElementById("group-reverb-ir")?.classList.toggle("bypassed", !state.patch.footswitch_a_reverb_ir);

  document.getElementById("sw-c").classList.toggle("active", state.patch.footswitch_c_preamp);
  document.getElementById("sw-b").classList.toggle("active", state.patch.footswitch_b_mod_delay);
  document.getElementById("sw-a").classList.toggle("active", state.patch.footswitch_a_reverb_ir);

  if (state.hardware) {
    const preamp = state.hardware.preamps.find((x) => x.slot === state.patch.type_slot);
    const ir = state.hardware.ir_cabs.find((x) => x.slot === state.patch.ir_cab_slot);
    document.getElementById("current-patch-summary").textContent =
      `${preamp ? preamp.name : ""} • ${ir ? ir.name : ""}`;
  }

  const topSlot = document.getElementById("topbar-slot-value");
  if (topSlot) topSlot.textContent = state.targetSlot || "A";
  const sbSync = document.getElementById("sb-sync-text");
  if (sbSync) sbSync.textContent = `Live Sync: ${state.usbLiveSync ? "ON" : "OFF"} • Slot ${state.targetSlot || "A"}`;
  refreshLivePhysicalInstructions();
  if (typeof renderStageModeState === "function") renderStageModeState();
}

let _fullSyncBusy = false;
async function pushFullPatchLiveIfEnabled(patchObj = state.patch) {
  if (!state.usbLiveSync || _fullSyncBusy) return;
  _fullSyncBusy = true;
  try {
    const inVal = document.getElementById("midi-in-select")?.value ?? "";
    const outVal = document.getElementById("midi-out-select")?.value ?? "";
    // Uma única requisição para o patch inteiro (antes eram 13 em sequência)
    const res = await fetch("/api/hardware/midi/live-patch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slot: state.targetSlot || "A",
        patch: patchObj,
        in_port_id: inVal === "" ? null : Number(inVal),
        out_port_id: outVal === "" ? null : Number(outVal),
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      state.usbLiveSync = false;
      const cb = document.getElementById("toggle-usb-live-sync");
      if (cb) cb.checked = false;
      showToast(`USB Live Sync pausado: ${data.error || "sem resposta"}`);
    }
  } catch (err) {
    console.error("Falha no USB Live Sync:", err);
  }
  finally {
    _fullSyncBusy = false;
  }
}

function applyPatchToPedal(patchObj, { pushLive = true, recordUndo = true } = {}) {
  if (recordUndo) { patchHistory.lastAt = 0; recordHistory(); patchHistory.lastAt = 0; }
  const keys = Object.keys(state.patch);
  keys.forEach((k) => {
    if (patchObj[k] !== undefined) state.patch[k] = patchObj[k];
  });
  syncUIWithPatch();
  if (pushLive && state.usbLiveSync) {
    pushFullPatchLiveIfEnabled(state.patch);
  }
}

/* ==================== USB DETECTION ==================== */
function renderUsbDetection(data) {
  state.usbDetection = data;
  const pill = document.getElementById("usb-pill");
  const pillText = document.getElementById("usb-pill-text");

  pill.classList.remove("online", "possible", "offline");
  if (data.status === "connected") {
    pill.classList.add("online");
    const devLabel = data.primary_device ? data.primary_device.name : "Cube Baby";
    pillText.textContent = `Cube Baby USB: Conectada`;
    pill.title = `Detectada: ${devLabel} (${data.primary_device?.vid_pid || data.primary_device?.source || "USB"}) — clique para reescanear`;
  } else if (data.status === "possible") {
    pill.classList.add("possible");
    pillText.textContent = "Cube Baby USB: Possível match";
    pill.title = "Dispositivo compatível encontrado — abra a aba Auditoria & USB para detalhes";
  } else {
    pill.classList.add("offline");
    pillText.textContent = "Cube Baby USB: Não detectada";
    pill.title = "Nenhuma Cube Baby detectada via USB — clique para reescanear";
  }

  const container = document.getElementById("usb-detect-details");
  if (!container) return;

  const statusBanner =
    data.status === "connected"
      ? `<div class="notice-box notice-ok"><strong>Cube Baby conectada via USB!</strong> Dispositivo principal: <code>${escapeHtml(data.primary_device?.name)}</code> ${data.primary_device?.vid_pid ? `(VID:PID <code>${escapeHtml(data.primary_device.vid_pid)}</code>)` : ""}</div>`
      : data.status === "possible"
      ? `<div class="notice-box notice-warn"><strong>Dispositivo USB compatível detectado:</strong> <code>${escapeHtml(data.primary_device?.name)}</code> — verifique abaixo se corresponde à sua Cube Baby.</div>`
      : `<div class="notice-box notice-info"><strong>Nenhuma Cuvave / M-VAVE Cube Baby detectada no momento.</strong> Conecte com cabo USB de dados, ligue a chave Power e clique em <em>Reescanear USB Agora</em>.</div>`;

  const matchesTable =
    data.matched_devices && data.matched_devices.length
      ? `
        <table class="audit-table" style="margin-bottom:12px">
          <thead><tr><th>Dispositivo</th><th>Origem</th><th>VID:PID</th><th>Confiança</th><th>Critério</th></tr></thead>
          <tbody>
            ${data.matched_devices
              .map(
                (d) =>
                  `<tr><td><strong>${escapeHtml(d.name)}</strong></td><td><code>${escapeHtml(d.source)}</code></td><td><code>${escapeHtml(d.vid_pid || "—")}</code></td><td>${escapeHtml(d.confidence)}</td><td>${escapeHtml(d.reason)}</td></tr>`
              )
              .join("")}
          </tbody>
        </table>
      `
      : "";

  const interfacesHtml = `
    <table class="audit-table" style="margin-bottom:10px">
      <tr><th>Sistema Operacional</th><td>${escapeHtml(data.platform)}</td></tr>
      <tr><th>Interfaces de Áudio (Entrada)</th><td>${data.audio_interfaces?.length ? data.audio_interfaces.map(escapeHtml).join(" • ") : "Nenhuma listada (ou sistema não-Windows)"}</td></tr>
      <tr><th>Interfaces MIDI</th><td>${data.midi_interfaces?.length ? data.midi_interfaces.map(escapeHtml).join(" • ") : "Nenhuma interface MIDI ativa"}</td></tr>
    </table>
  `;

  const tipsHtml = `
    <div class="report-block">
      <h4>Diagnóstico &amp; Dicas USB</h4>
      <ul>${(data.troubleshooting || []).map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>
    </div>
  `;

  container.innerHTML = statusBanner + matchesTable + interfacesHtml + tipsHtml;
}


async function autoConnectCubeBabyDirect() {
  try {
    await loadMidiPorts();
    const inVal = document.getElementById("midi-in-select")?.value ?? "";
    const outVal = document.getElementById("midi-out-select")?.value ?? "";
    const qs = new URLSearchParams();
    if (inVal !== "") qs.set("in_port_id", inVal);
    if (outVal !== "") qs.set("out_port_id", outVal);

    const res = await fetch(`/api/hardware/midi/read-presets?${qs.toString()}`);
    if (!res.ok) return false;
    const data = await res.json();
    if (data.ok && data.presets) {
      ["A", "B", "C"].forEach((l) => {
        if (data.presets[l]?.patch) state.bankSlots[l] = { ...data.presets[l].patch };
      });
      renderBankSlotsGrid();
      const target = state.targetSlot || "A";
      if (data.presets[target]?.patch) {
        applyPatchToPedal(data.presets[target].patch);
      }
      // Ativa USB Live Sync automaticamente igual ao CubeSuite!
      state.usbLiveSync = true;
      const cb = document.getElementById("toggle-usb-live-sync");
      if (cb) cb.checked = true;
      state.autoSyncedUsbOnce = true;
      showToast(`Cube Baby reconhecida! Slots A/B/C carregados e USB Live Sync ativado.`);
      return true;
    }
  } catch (_) {}
  return false;
}

async function checkCubeBabyUsb(manual = false) {
  if (!manual && document.hidden) return;
  try {
    const url = manual ? "/api/hardware/detect" : "/api/hardware/detect?quick=1";
    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json();
    renderUsbDetection(data);
    let isNowConnected = data.status === "connected" || data.status === "possible";
    const hasAnyMidiPort = Array.isArray(data.midi_interfaces) && data.midi_interfaces.some((n) => !String(n).toLowerCase().includes("microsoft gs wavetable"));
    if ((isNowConnected || hasAnyMidiPort) && (!state.lastUsbConnected || !state.autoSyncedUsbOnce)) {
      const sysexOk = await autoConnectCubeBabyDirect();
      if (sysexOk) {
        isNowConnected = true;
        const pill = document.getElementById("usb-pill");
        const pillText = document.getElementById("usb-pill-text");
        if (pill && pillText) {
          pill.classList.remove("offline", "possible");
          pill.classList.add("online");
          pillText.textContent = "Cube Baby USB: Conectada (SysEx)";
        }
      }
    } else if (!isNowConnected && state.lastUsbConnected) {
      state.autoSyncedUsbOnce = false;
      state.usbLiveSync = false;
      const cb = document.getElementById("toggle-usb-live-sync");
      if (cb) cb.checked = false;
    }
    state.lastUsbConnected = isNowConnected;
    const sbDot = document.getElementById("sb-usb-dot");
    const sbText = document.getElementById("sb-usb-text");
    if (sbDot && sbText) {
      sbDot.className = `sb-dot ${isNowConnected ? "online" : "offline"}`;
      sbText.textContent = isNowConnected
        ? `USB: ${data.primary_device?.name || "Cube Baby Conectada"}`
        : "USB: Desconectada";
    }
    if (manual) {
      if (data.status === "connected") {
        showToast(`Cube Baby detectada: ${data.primary_device?.name || "USB"}`);
      } else if (data.status === "possible") {
        showToast("Possível Cube Baby detectada — veja detalhes na aba Auditoria & USB.");
      } else {
        showToast("Cube Baby não detectada na USB. Verifique cabo de dados e chave Power.");
      }
    }
  } catch (_) {}
}


/* ==================== MIDI READ-ONLY PROBE ==================== */
let lastMidiDiagnosticText = "";



/* Coalescing + throttle (35 ms) por knob: evita fila HTTP e garante sempre o último valor */
const _livePending = {};
const _liveLastSent = {};
const _liveTimers = {};
const _liveInFlight = {};

async function _flushLiveParam(knobName) {
  if (!state.usbLiveSync) return;
  if (!(knobName in _livePending)) return;
  if (_liveInFlight[knobName]) return;
  const value = _livePending[knobName];
  delete _livePending[knobName];
  _liveLastSent[knobName] = performance.now();
  _liveInFlight[knobName] = true;
  try {
    const inVal = document.getElementById("midi-in-select")?.value ?? "";
    const outVal = document.getElementById("midi-out-select")?.value ?? "";
    const res = await fetch("/api/hardware/midi/live-param", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slot: state.targetSlot || "A",
        knob: knobName,
        value,
        in_port_id: inVal === "" ? null : Number(inVal),
        out_port_id: outVal === "" ? null : Number(outVal),
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      state.usbLiveSync = false;
      const cb = document.getElementById("toggle-usb-live-sync");
      if (cb) cb.checked = false;
      showToast(`USB Live Sync pausado: ${data.error || "sem resposta"}`);
    }
  } catch (_) {
  } finally {
    _liveInFlight[knobName] = false;
    if (knobName in _livePending && state.usbLiveSync) {
      _liveTimers[knobName] = setTimeout(() => _flushLiveParam(knobName), 32);
    }
  }
}

function pushLiveParamIfEnabled(knobName, value) {
  if (!state.usbLiveSync) return;
  _livePending[knobName] = value;
  const elapsed = performance.now() - (_liveLastSent[knobName] || 0);
  if (elapsed >= 35 && !_liveInFlight[knobName]) {
    clearTimeout(_liveTimers[knobName]);
    _flushLiveParam(knobName);
  } else if (!_liveTimers[knobName]) {
    _liveTimers[knobName] = setTimeout(() => {
      _liveTimers[knobName] = null;
      _flushLiveParam(knobName);
    }, Math.max(12, 35 - elapsed));
  }
}

/* ==================== CUSTOM PEDALBOARD BUILDER & BANK A/B/C ==================== */
async function loadPedalboardCatalog() {
  const res = await fetch("/api/pedalboard/blocks");
  if (!res.ok) return;
  const data = await res.json();
  state.pedalboardCatalog = data;

  const fill = (id, items, defaultId) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.innerHTML = items
      .map((b) => `<option value="${escapeHtml(b.id)}" ${b.id === defaultId ? "selected" : ""}>${escapeHtml(b.name)} — ${escapeHtml(b.subtitle)}</option>`)
      .join("");
  };

  fill("cb-amp-drive", data.blocks.amp_drive, "slash_sustain");
  fill("cb-modulation", data.blocks.modulation, "mod_off");
  fill("cb-delay", data.blocks.delay, "solo_warm_delay");
  fill("cb-reverb", data.blocks.reverb, "plate_rock");

  const irEl = document.getElementById("cb-ir-cab");
  if (irEl) {
    irEl.innerHTML = data.ir_cabs
      .map((c) => `<option value="${c.slot}" ${c.slot === 3 ? "selected" : ""}>${c.slot}. ${escapeHtml(c.name)} [${escapeHtml(c.cab_type)}]</option>`)
      .join("");
  }
  const extraSel = document.getElementById("cb-extra-pedalboard");
  if (extraSel && data.extra_pedalboards) {
    extraSel.innerHTML =
      `<option value="">-- Escolha uma Pedaleira Extra --</option>` +
      data.extra_pedalboards
        .map((ep) => `<option value="${escapeHtml(ep.id)}">${escapeHtml(ep.name)}</option>`)
        .join("");
  }

  const ampOv = document.getElementById("cb-amp-override");
  if (ampOv && data.preamps) {
    ampOv.innerHTML =
      `<option value="">Automático do Pedal escolhido</option>` +
      data.preamps
        .map((p) => `<option value="${p.slot}">${p.slot}. ${escapeHtml(p.name)} (${escapeHtml(p.category)})</option>`)
        .join("");
  }

  const rigBar = document.getElementById("modded-rigs-bar");
  if (rigBar && data.modded_rigs) {
    rigBar.innerHTML =
      `<span class="quick-label">Rigs Modificados (1-Clique):</span>` +
      data.modded_rigs
        .map((r) => `<button type="button" class="chip" data-modded-rig="${escapeHtml(r.id)}">${escapeHtml(r.name)}</button>`)
        .join("");

    rigBar.querySelectorAll("[data-modded-rig]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const rig = data.modded_rigs.find((x) => x.id === btn.dataset.moddedRig);
        if (!rig) return;
        document.getElementById("cb-amp-drive").value = rig.selection.amp_drive;
        document.getElementById("cb-modulation").value = rig.selection.modulation;
        document.getElementById("cb-delay").value = rig.selection.delay;
        document.getElementById("cb-reverb").value = rig.selection.reverb;
        document.getElementById("cb-ir-cab").value = String(rig.selection.ir_cab_slot);
        document.getElementById("ft-gain").value = "0";
        document.getElementById("ft-tone").value = "0";
        document.getElementById("ft-amb").value = "0";
        await compileCustomPedalboardPreview();
        showToast(`Rig modificado "${rig.name}" carregado!`);
      });
    });
  }

  await compileCustomPedalboardPreview();
}

async function compileCustomPedalboardPreview() {
  const selection = {
    amp_drive: document.getElementById("cb-amp-drive")?.value || "marshall_crunch",
    modulation: document.getElementById("cb-modulation")?.value || "mod_off",
    delay: document.getElementById("cb-delay")?.value || "delay_off",
    reverb: document.getElementById("cb-reverb")?.value || "plate_rock",
    ir_cab_slot: Number(document.getElementById("cb-ir-cab")?.value || 3),
    preamp_slot_override: document.getElementById("cb-amp-override")?.value ? Number(document.getElementById("cb-amp-override").value) : null,
  };
  const fine_tune = {
    gain_offset: Number(document.getElementById("ft-gain")?.value || 0),
    tone_offset: Number(document.getElementById("ft-tone")?.value || 0),
    ambience_offset: Number(document.getElementById("ft-amb")?.value || 0),
    volume: Number(document.getElementById("ft-vol")?.value || 72),
  };

  document.getElementById("ft-gain-val").textContent = String(fine_tune.gain_offset);
  document.getElementById("ft-tone-val").textContent = String(fine_tune.tone_offset);
  document.getElementById("ft-amb-val").textContent = String(fine_tune.ambience_offset);
  document.getElementById("ft-vol-val").textContent = String(fine_tune.volume);

  const res = await fetch("/api/pedalboard/compile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ selection, fine_tune }),
  });
  if (!res.ok) return;
  const data = await res.json();
  state.customCompiled = data;

  renderVisualStompboxStrip(selection, data);

  const autoLive = document.getElementById("cb-auto-live-apply")?.checked;
  if (autoLive && data.patch) {
    applyPatchToPedal(data.patch, { pushLive: true });
  }

  const out = document.getElementById("custom-compile-preview");
  out.innerHTML = `
    <div class="report-block" style="margin-bottom:6px">
      <h4>Cadeia Personalizada Compilada para o Hardware Cube Baby</h4>
      <p><strong>${escapeHtml(data.summary)}</strong> • Categoria: <code>${escapeHtml(data.tone_type)}</code></p>
      <ul>${(data.hardware_mapping_notes || []).map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul>
    </div>
  `;
}

const _lastNonOffPedals = {
  modulation: "chorus_classic",
  delay: "solo_warm_delay",
  reverb: "plate_rock",
  ir_cab_slot: 3,
};

function renderVisualStompboxStrip(selection, compiled) {
  const strip = document.getElementById("visual-stompbox-strip");
  if (!strip || !state.pedalboardCatalog) return;

  if (selection.modulation && selection.modulation !== "mod_off") _lastNonOffPedals.modulation = selection.modulation;
  if (selection.delay && selection.delay !== "delay_off") _lastNonOffPedals.delay = selection.delay;
  if (selection.reverb && selection.reverb !== "reverb_off") _lastNonOffPedals.reverb = selection.reverb;
  if (selection.ir_cab_slot && Number(selection.ir_cab_slot) > 1) _lastNonOffPedals.ir_cab_slot = Number(selection.ir_cab_slot);

  const findBlock = (group, id) => (state.pedalboardCatalog.blocks?.[group] || []).find((b) => b.id === id);
  const ampBlock = findBlock("amp_drive", selection.amp_drive);
  const modBlock = findBlock("modulation", selection.modulation);
  const delBlock = findBlock("delay", selection.delay);
  const revBlock = findBlock("reverb", selection.reverb);
  const irObj = (state.pedalboardCatalog.ir_cabs || []).find((c) => Number(c.slot) === Number(selection.ir_cab_slot));

  const cards = [
    {
      key: "amp",
      cat: "1. AMP / DRIVE",
      name: ampBlock ? ampBlock.name : selection.amp_drive,
      sub: `TYPE ${compiled.patch?.type_slot ?? "?"} • GAIN ${compiled.patch?.gain ?? 0}%`,
      active: selection.amp_drive !== "clean_bypass",
      accent: "#ef4444",
    },
    {
      key: "mod",
      cat: "2. MODULAÇÃO",
      name: modBlock ? modBlock.name : selection.modulation,
      sub: modBlock ? modBlock.subtitle : "",
      active: selection.modulation !== "mod_off",
      accent: "#3b82f6",
    },
    {
      key: "delay",
      cat: "3. DELAY",
      name: delBlock ? delBlock.name : selection.delay,
      sub: `MIX ${compiled.patch?.delay_mix ?? 0}% • FB ${compiled.patch?.delay_fb ?? 0}%`,
      active: selection.delay !== "delay_off",
      accent: "#22d3ee",
    },
    {
      key: "reverb",
      cat: "4. REVERB",
      name: revBlock ? revBlock.name : selection.reverb,
      sub: `REV ${compiled.patch?.reverb ?? 0}%`,
      active: selection.reverb !== "reverb_off",
      accent: "#a855f7",
    },
    {
      key: "ir",
      cat: "5. GABINETE IR",
      name: irObj ? irObj.name : `Slot ${selection.ir_cab_slot}`,
      sub: irObj ? irObj.cab_type : "",
      active: Number(selection.ir_cab_slot) > 1,
      accent: "#f59e0b",
    },
  ];

  strip.innerHTML = cards
    .map(
      (c) => `
      <div class="stomp-pedal-card ${c.active ? "active" : "bypassed"}" style="--stomp-accent:${c.accent}">
        <div class="stomp-pedal-head">
          <span class="stomp-pedal-cat">${escapeHtml(c.cat)}</span>
          <span class="stomp-led"></span>
        </div>
        <div>
          <div class="stomp-pedal-name">${escapeHtml(c.name)}</div>
          <div class="stomp-pedal-sub">${escapeHtml(c.sub)}</div>
        </div>
        <button type="button" class="stomp-footswitch-btn" data-stomp-toggle="${c.key}">
          ${c.active ? "LIGADO (DESLIGAR)" : "BYPASS (LIGAR)"}
        </button>
      </div>
    `
    )
    .join("");

  strip.querySelectorAll("[data-stomp-toggle]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const k = btn.dataset.stompToggle;
      if (k === "amp") {
        const sel = document.getElementById("cb-amp-drive");
        if (sel) sel.value = sel.value === "clean_bypass" ? "slash_sustain" : "clean_bypass";
      } else if (k === "mod") {
        const sel = document.getElementById("cb-modulation");
        if (sel) sel.value = sel.value === "mod_off" ? _lastNonOffPedals.modulation : "mod_off";
      } else if (k === "delay") {
        const sel = document.getElementById("cb-delay");
        if (sel) sel.value = sel.value === "delay_off" ? _lastNonOffPedals.delay : "delay_off";
      } else if (k === "reverb") {
        const sel = document.getElementById("cb-reverb");
        if (sel) sel.value = sel.value === "reverb_off" ? _lastNonOffPedals.reverb : "reverb_off";
      } else if (k === "ir") {
        const sel = document.getElementById("cb-ir-cab");
        if (sel) sel.value = Number(sel.value) <= 1 ? String(_lastNonOffPedals.ir_cab_slot) : "1";
      }
      await compileCustomPedalboardPreview();
    });
  });
}

function renderBankSlotsGrid() {
  const grid = document.getElementById("bank-slots-grid");
  if (!grid) return;
  const presetOpts = state.presets
    .map((p) => `<option value="${p.id}">${escapeHtml(p.song_name)} (${escapeHtml(p.artist)})</option>`)
    .join("");

  grid.innerHTML = ["A", "B", "C"]
    .map((letter) => {
      const slotPatch = state.bankSlots[letter] || state.patch;
      const preamp = state.hardware?.preamps.find((x) => x.slot === slotPatch.type_slot);
      const ir = state.hardware?.ir_cabs.find((x) => x.slot === slotPatch.ir_cab_slot);
      const mod = modInfo(slotPatch.mod);
      return `
        <article class="bank-slot-card">
          <h3>SLOT FÍSICO ${letter}</h3>
          <div class="preset-tags">
            <span class="mono-tag highlight">${escapeHtml(preamp ? preamp.name : `TYPE ${slotPatch.type_slot}`)}</span>
            <span class="mono-tag">${escapeHtml(ir ? ir.name : `IR ${slotPatch.ir_cab_slot}`)}</span>
            <span class="mono-tag">GAIN ${slotPatch.gain}% • TONE ${slotPatch.tone}%</span>
            <span class="mono-tag">MOD: ${escapeHtml(mod.label)} • REV ${slotPatch.reverb}%</span>
          </div>
          <label style="font-size:12px;color:var(--text-secondary)">
            Carregar preset da Biblioteca neste slot:
            <select data-bank-pick="${letter}" style="width:100%;margin-top:4px">
              <option value="">-- Escolher da Biblioteca --</option>
              ${presetOpts}
            </select>
          </label>
          <div class="preset-card-actions">
            <button class="btn btn-ghost btn-sm" data-bank-use-current="${letter}">Usar Pedal Atual</button>
            <button class="btn btn-ghost btn-sm" data-bank-use-custom="${letter}">Usar Pedaleira Custom</button>
            <button class="btn btn-primary btn-sm" data-bank-edit="${letter}">Abrir no Simulador</button>
          </div>
        </article>
      `;
    })
    .join("");

  grid.querySelectorAll("[data-bank-pick]").forEach((sel) => {
    sel.addEventListener("change", () => {
      const letter = sel.dataset.bankPick;
      const found = state.presets.find((p) => p.id === sel.value);
      if (found) {
        state.bankSlots[letter] = { ...found.patch };
        renderBankSlotsGrid();
        showToast(`"${found.song_name}" preparado no Slot ${letter}.`);
      }
    });
  });

  grid.querySelectorAll("[data-bank-use-current]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const letter = btn.dataset.bankUseCurrent;
      state.bankSlots[letter] = { ...state.patch };
      renderBankSlotsGrid();
      showToast(`Timbre atual do simulador atribuído ao Slot ${letter}.`);
    });
  });

  grid.querySelectorAll("[data-bank-use-custom]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const letter = btn.dataset.bankUseCustom;
      if (!state.customCompiled) return;
      state.bankSlots[letter] = { ...state.customCompiled.patch };
      renderBankSlotsGrid();
      showToast(`Pedaleira personalizada atribuída ao Slot ${letter}.`);
    });
  });

  grid.querySelectorAll("[data-bank-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const letter = btn.dataset.bankEdit;
      state.targetSlot = letter;
      document.getElementById("target-slot-select").value = letter;
      if (state.bankSlots[letter]) applyPatchToPedal(state.bankSlots[letter]);
      switchTab("studio");
      showToast(`Editando Slot ${letter} no Simulador.`);
    });
  });
}


/* ==================== QUALIDADE DE VIDA: A/B COMPARE, GUITARRA AUTO-CAPTADOR & BACKUP BANCO ==================== */
let abSnapshotPatch = null;
let abShowingB = false;

function toggleAbCompare() {
  const btn = document.getElementById("btn-ab-compare");
  if (!abSnapshotPatch) {
    abSnapshotPatch = { ...state.patch };
    abShowingB = false;
    btn.textContent = "A/B: Snapshot Salvo (Alternar)";
    showToast("Snapshot A salvo! Modifique os knobs e clique novamente para comparar A/B.");
    return;
  }
  const current = { ...state.patch };
  applyPatchToPedal(abSnapshotPatch);
  abSnapshotPatch = current;
  abShowingB = !abShowingB;
  btn.textContent = abShowingB ? "A/B: Ouvindo A (Trocar p/ B)" : "A/B: Ouvindo B (Trocar p/ A)";
  showToast(abShowingB ? "Alternado para Snapshot A" : "Alternado para Timbre B");
}

function autoSyncGuitarPickup(guitarName) {
  const presets = state.pedalboardCatalog?.guitar_presets || [];
  const match = presets.find((g) => g.name === guitarName);
  if (match) {
    document.getElementById("ctx-pickup-type").value = match.pickup_type;
    document.getElementById("ctx-pickup-position").value = match.default_position;
  }
  const mainSel = document.getElementById("ctx-guitar-model");
  const mirSel = document.getElementById("cb-guitar-mirror");
  if (mainSel && mainSel.value !== guitarName) mainSel.value = guitarName;
  if (mirSel && mirSel.value !== guitarName) mirSel.value = guitarName;
  renderSignalChain();
}

function backupBankToJsonFile() {
  const payload = {
    format: "cubebaby-studio-bank-abc",
    schema_version: 1,
    exported_at: new Date().toISOString(),
    slots: {
      A: state.bankSlots.A || state.patch,
      B: state.bankSlots.B || state.patch,
      C: state.bankSlots.C || state.patch,
    },
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "cubebaby_banco_ABC_backup.json";
  a.click();
  URL.revokeObjectURL(a.href);
  showToast("Backup do Banco A/B/C baixado em JSON!");
}

async function readFullBankFromCubeBaby() {
  const btn = document.getElementById("btn-bank-read-all");
  btn.disabled = true;
  btn.textContent = "Lendo A/B/C...";
  try {
    const inVal = document.getElementById("midi-in-select")?.value ?? "";
    const outVal = document.getElementById("midi-out-select")?.value ?? "";
    const qs = new URLSearchParams();
    if (inVal !== "") qs.set("in_port_id", inVal);
    if (outVal !== "") qs.set("out_port_id", outVal);
    const res = await fetch(`/api/hardware/midi/read-presets?${qs.toString()}`);
    const data = await res.json();
    if (res.ok && data.ok && data.presets) {
      ["A", "B", "C"].forEach((l) => {
        if (data.presets[l]?.patch) state.bankSlots[l] = { ...data.presets[l].patch };
      });
      renderBankSlotsGrid();
      showToast("Os 3 slots (A, B e C) foram lidos direto da sua Cube Baby!");
    } else {
      showToast(`Erro ao ler banco: ${data.error || "Sem resposta"}`);
    }
  } catch (err) {
    showToast(`Erro: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "Ler Banco A/B/C da Cube Baby";
  }
}

async function writeFullBankToCubeBaby() {
  const btn = document.getElementById("btn-bank-write-all");
  btn.disabled = true;
  btn.textContent = "Gravando A+B+C...";
  try {
    const inVal = document.getElementById("midi-in-select")?.value ?? "";
    const outVal = document.getElementById("midi-out-select")?.value ?? "";
    const slots = {
      A: state.bankSlots.A || state.patch,
      B: state.bankSlots.B || state.patch,
      C: state.bankSlots.C || state.patch,
    };
    const res = await fetch("/api/hardware/midi/write-bank", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slots,
        in_port_id: inVal === "" ? null : Number(inVal),
        out_port_id: outVal === "" ? null : Number(outVal),
      }),
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      showToast(data.message || "Banco completo A+B+C gravado na Cube Baby!");
    } else {
      showToast(`Erro ao gravar banco: ${data.error || "Falha"}`);
    }
  } catch (err) {
    showToast(`Erro: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "Gravar Banco Completo (A+B+C) na Cube Baby";
  }
}

async function writeCurrentPatchToCubeBaby() {
  const btn = document.getElementById("btn-write-usb-pedal");
  const slot = state.targetSlot || "A";
  const inVal = document.getElementById("midi-in-select")?.value ?? "";
  const outVal = document.getElementById("midi-out-select")?.value ?? "";
  btn.disabled = true;
  btn.textContent = `Gravando Slot ${slot}...`;
  try {
    const res = await fetch("/api/hardware/midi/write-preset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slot,
        patch: state.patch,
        in_port_id: inVal === "" ? null : Number(inVal),
        out_port_id: outVal === "" ? null : Number(outVal),
      }),
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      showToast(data.message || `Preset gravado na Cube Baby (Slot ${slot})!`);
    } else {
      showToast(`Erro USB-MIDI: ${data.error || data.message || "Falha ao gravar"}`);
    }
  } catch (err) {
    showToast(`Erro ao gravar na Cube Baby: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "Gravar na Cube Baby (USB)";
  }
}

async function readSlotFromCubeBaby() {
  const btn = document.getElementById("btn-read-usb-pedal");
  const slot = state.targetSlot || "A";
  const inVal = document.getElementById("midi-in-select")?.value ?? "";
  const outVal = document.getElementById("midi-out-select")?.value ?? "";
  btn.disabled = true;
  btn.textContent = `Lendo Slot ${slot}...`;
  try {
    const qs = new URLSearchParams();
    if (inVal !== "") qs.set("in_port_id", inVal);
    if (outVal !== "") qs.set("out_port_id", outVal);
    const res = await fetch(`/api/hardware/midi/read-presets?${qs.toString()}`);
    const data = await res.json();
    if (res.ok && data.ok && data.presets?.[slot]) {
      applyPatchToPedal(data.presets[slot].patch);
      showToast(`Preset do Slot ${slot} carregado direto da sua Cube Baby!`);
    } else {
      showToast(`Erro ao ler da Cube Baby: ${data.error || "Sem resposta"}`);
    }
  } catch (err) {
    showToast(`Erro ao ler da Cube Baby: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "Ler da Cube Baby (USB)";
  }
}

async function loadMidiPorts() {
  try {
    const res = await fetch("/api/hardware/midi/ports");
    if (!res.ok) return;
    const data = await res.json();
    const selIn = document.getElementById("midi-in-select");
    const selOut = document.getElementById("midi-out-select");
    if (!selIn || !selOut) return;

    const inOpts = (data.inputs || []).map(
      (p) => `<option value="${p.id}" ${p.id === data.recommended_in_id ? "selected" : ""}>[${p.id}] ${escapeHtml(p.name)} (${p.confidence})</option>`
    );
    const outOpts = (data.outputs || []).map(
      (p) => `<option value="${p.id}" ${p.id === data.recommended_out_id ? "selected" : ""}>[${p.id}] ${escapeHtml(p.name)} (${p.confidence})</option>`
    );

    selIn.innerHTML = `<option value="">Auto-detectar</option>` + inOpts.join("");
    selOut.innerHTML = `<option value="">Auto-detectar</option>` + outOpts.join("");
  } catch (_) {}
}

async function runMidiProbe() {
  const outEl = document.getElementById("midi-probe-output");
  const btn = document.getElementById("btn-run-midi-probe");
  btn.disabled = true;
  btn.textContent = "Lendo porta MIDI...";
  outEl.textContent = "Abrindo porta MIDI (modo somente-leitura) e escutando resposta por 1,5s...";

  try {
    const inVal = document.getElementById("midi-in-select").value;
    const outVal = document.getElementById("midi-out-select").value;
    const res = await fetch("/api/hardware/midi/probe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        in_port_id: inVal === "" ? null : Number(inVal),
        out_port_id: outVal === "" ? null : Number(outVal),
        listen_seconds: 1.5,
      }),
    });
    const data = await res.json();
    lastMidiDiagnosticText = data.diagnostic_text || JSON.stringify(data, null, 2);
    outEl.textContent = lastMidiDiagnosticText;
    showToast(data.ok ? "Leitura MIDI concluída!" : "Sonda MIDI finalizada com aviso.");
  } catch (err) {
    outEl.textContent = `Erro ao executar sonda MIDI: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Executar Leitura Segura (SysEx)";
  }
}

async function loadHardwareManifest() {
  const res = await fetch("/api/hardware");
  const data = await res.json();
  state.hardware = data;

  const selPreamp = document.getElementById("select-preamp");
  selPreamp.innerHTML = data.preamps
    .map((p) => `<option value="${p.slot}">${p.slot}. ${escapeHtml(p.name)} (${escapeHtml(p.category)})</option>`)
    .join("");

  const selIr = document.getElementById("select-ir");
  selIr.innerHTML = data.ir_cabs
    .map((c) => `<option value="${c.slot}">${c.slot}. ${escapeHtml(c.name)} [${escapeHtml(c.cab_type)}]</option>`)
    .join("");

  renderAuditTab(data);
  syncUIWithPatch();
}

function renderAuditTab(data) {
  const hw = data.hardware;
  document.getElementById("audit-overview").innerHTML = `
    <table class="audit-table">
      <tr><th>Hardware Alvo</th><td>${escapeHtml(hw.model)}</td></tr>
      <tr><th>Conversão Áudio</th><td>${escapeHtml(hw.sample_rate)}</td></tr>
      <tr><th>Bateria / Dimensões</th><td>${escapeHtml(hw.battery)} • ${escapeHtml(hw.dimensions_mm)} (${hw.weight_g} g)</td></tr>
      <tr><th>Cadeia de Sinal Fixa</th><td><code>${data.signal_chain.join(" → ")}</code></td></tr>
      <tr><th>Aviso de Variantes</th><td>${escapeHtml(hw.variants_warning)}</td></tr>
      <tr><th>Integração USB / MIDI</th><td>${escapeHtml(hw.usb_integration_status.reason)}</td></tr>
    </table>
  `;

  const limEntries = Object.values(data.unsupported_features);
  document.getElementById("audit-limitations").innerHTML = `
    <table class="audit-table">
      <thead><tr><th>Recurso</th><th>Status no Cube Baby</th><th>Compensação Recomendada</th></tr></thead>
      <tbody>
        ${limEntries
          .map(
            (l) => `<tr><td><strong>${escapeHtml(l.label)}</strong></td><td>${escapeHtml(l.status)}</td><td>${escapeHtml(l.compensation)}</td></tr>`
          )
          .join("")}
      </tbody>
    </table>
  `;

  document.getElementById("audit-preamps").innerHTML = `
    <table class="audit-table">
      <thead><tr><th>Slot</th><th>Modelo</th><th>Tipo</th><th>Características</th></tr></thead>
      <tbody>
        ${data.preamps
          .map(
            (p) => `<tr><td>${p.slot}</td><td><strong>${escapeHtml(p.name)}</strong></td><td>${escapeHtml(p.category)}</td><td>${escapeHtml(p.character)}</td></tr>`
          )
          .join("")}
      </tbody>
    </table>
  `;

  document.getElementById("audit-irs").innerHTML = `
    <table class="audit-table">
      <thead><tr><th>Slot</th><th>Gabinete IR</th><th>Formato</th><th>Características</th></tr></thead>
      <tbody>
        ${data.ir_cabs
          .map(
            (c) => `<tr><td>${c.slot}</td><td><strong>${escapeHtml(c.name)}</strong></td><td>${escapeHtml(c.cab_type)}</td><td>${escapeHtml(c.character)}</td></tr>`
          )
          .join("")}
      </tbody>
    </table>
  `;
}

async function checkCloudAiConfig() {
  const pill = document.getElementById("ai-pill");
  const text = document.getElementById("ai-pill-text");
  try {
    const res = await fetch("/api/ai/config");
    if (!res.ok) return;
    const data = await res.json();
    state.aiConfig = data;
    if (data.configured) {
      pill.classList.remove("offline");
      pill.classList.add("online");
      text.textContent = data.requires_key === false ? "IA Online: Gratuita (Sem API Key)" : `IA Online: ${data.provider.toUpperCase()} (${data.model})`;
    } else {
      pill.classList.remove("online");
      pill.classList.add("offline");
      text.textContent = "IA Online: Configurar API Key";
    }
  } catch (_) {
    pill.classList.remove("online");
    pill.classList.add("offline");
    text.textContent = "IA Online: Configurar API Key";
  }
}

function openAiModal() {
  const cfg = state.aiConfig || { provider: "gemini", model: "gemini-3.5-flash-lite", base_url: "", api_key_masked: "" };
  document.getElementById("ai-provider").value = cfg.provider || "gemini";
  document.getElementById("ai-model").value = cfg.model || "";
  document.getElementById("ai-base-url").value = cfg.base_url || "";
  document.getElementById("ai-api-key").value = "";
  document.getElementById("ai-key-hint").textContent = cfg.api_key_masked ? `(atual: ${cfg.api_key_masked})` : "(não configurada)";
  const tr = document.getElementById("ai-test-result");
  tr.classList.add("hidden");
  document.getElementById("ai-modal").classList.remove("hidden");
}

function closeAiModal() {
  document.getElementById("ai-modal").classList.add("hidden");
}

async function saveAiConfigFromModal(e) {
  e.preventDefault();
  const payload = {
    provider: document.getElementById("ai-provider").value,
    model: document.getElementById("ai-model").value.trim(),
    base_url: document.getElementById("ai-base-url").value.trim(),
  };
  const keyVal = document.getElementById("ai-api-key").value.trim();
  if (keyVal !== "") payload.api_key = keyVal;

  const res = await fetch("/api/ai/config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (res.ok) {
    await checkCloudAiConfig();
    closeAiModal();
    showToast(`IA Online salva: ${data.provider.toUpperCase()} (${data.model})`);
  } else {
    showToast(`Erro ao salvar IA: ${data.error || "inválido"}`);
  }
}

async function testCloudAiConnection() {
  const tr = document.getElementById("ai-test-result");
  tr.className = "notice-box notice-info";
  tr.textContent = "Testando conexão com a API online...";
  tr.classList.remove("hidden");

  // Salva campos atuais se usuário digitou uma nova chave antes de testar
  const keyVal = document.getElementById("ai-api-key").value.trim();
  const payload = {
    provider: document.getElementById("ai-provider").value,
    model: document.getElementById("ai-model").value.trim(),
    base_url: document.getElementById("ai-base-url").value.trim(),
  };
  if (keyVal !== "") payload.api_key = keyVal;
  await fetch("/api/ai/config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  await checkCloudAiConfig();

  const res = await fetch("/api/ai/test", { method: "POST" });
  const data = await res.json();
  if (res.ok && data.ok) {
    tr.className = "notice-box notice-ok";
    tr.textContent = `Conexão OK com ${data.provider.toUpperCase()} (${data.model}) em ${data.latency_ms} ms!`;
  } else {
    tr.className = "notice-box notice-warn";
    tr.textContent = `Falha: ${data.error || "Verifique sua API key e conexão com a internet."}`;
  }
}

function renderEngineerResult(res) {
  state.lastGenerated = res;
  const out = document.getElementById("engineer-output");
  out.classList.remove("empty-state");

  const resolved = res.patch.resolved;
  const adjustmentsHtml =
    res.guitar_adjustments && res.guitar_adjustments.length
      ? `<ul>${res.guitar_adjustments.map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>`
      : "<p>Nenhuma compensação adicional necessária para o instrumento informado.</p>";

  const compHtml =
    res.hardware_compensations && res.hardware_compensations.length
      ? `<ul>${res.hardware_compensations
          .map((c) => `<li><strong>${escapeHtml(c.feature)}:</strong> ${escapeHtml(c.strategy)}</li>`)
          .join("")}</ul>`
      : "<p>Timbre reproduzível diretamente com os módulos nativos do Cube Baby.</p>";

  out.innerHTML = `
    <div class="report-header">
      <div>
        <h3>${escapeHtml(res.song_name)} — ${escapeHtml(res.artist)}</h3>
        <div class="report-sub">
          Trecho: <strong>${escapeHtml(res.section)}</strong> • Tipo: <code>${escapeHtml(res.tone_type)}</code> •
          Afinação ref.: ${escapeHtml(res.original_tuning)} • Origem: <code>${escapeHtml(res.engine_source)}</code>
        </div>
      </div>
      <div class="report-actions">
        <button id="btn-flash-generated-usb" class="btn btn-primary btn-sm">Gravar na Cube Baby (USB)</button>
        <button id="btn-apply-generated" class="btn btn-ghost btn-sm">Aplicar no Simulador</button>
        <button id="btn-save-generated" class="btn btn-ghost btn-sm">Salvar na Biblioteca</button>
      </div>
    </div>

    ${
      res.limitations_notice
        ? `<div class="notice-box notice-warn"><strong>Aviso de Limitação:</strong> ${escapeHtml(res.limitations_notice)}${res.ai_fallback_reason ? `<br/><small>Motivo IA Online: ${escapeHtml(res.ai_fallback_reason)}</small>` : ""}</div>`
        : ""
    }
    ${
      res.clarification_question
        ? `<div class="notice-box notice-info"><strong>Refinamento sugerido:</strong> ${escapeHtml(res.clarification_question)}</div>`
        : ""
    }

    <div class="report-block">
      <h4>Análise do Timbre &amp; Rig Original</h4>
      <p>${escapeHtml(res.analysis_summary)}</p>
      <p><strong>Referência original:</strong> ${escapeHtml(res.original_rig)}</p>
    </div>

    <div class="report-block">
      <h4>Configuração Cube Baby Gerada</h4>
      <p>
        <strong>Preamp (TYPE ${res.patch.type_slot}):</strong> ${escapeHtml(resolved.preamp_name)} •
        <strong>GAIN:</strong> ${res.patch.gain}% (${resolved.clocks.gain}) •
        <strong>TONE:</strong> ${res.patch.tone}% (${resolved.clocks.tone})<br/>
        <strong>MOD:</strong> ${escapeHtml(resolved.mod_info.label)} (${resolved.mod_info.clock}) •
        <strong>DELAY:</strong> ${res.patch.delay_mix > 0 ? `TIME ${res.patch.delay_time}% (${resolved.clocks.delay_time}), FB ${res.patch.delay_fb}% (${resolved.clocks.delay_fb}), MIX ${res.patch.delay_mix}% (${resolved.clocks.delay_mix})` : "Desligado"}<br/>
        <strong>REVERB:</strong> ${res.patch.reverb > 0 ? `${res.patch.reverb}% (${resolved.clocks.reverb})` : "Desligado"} •
        <strong>IR CAB (${res.patch.ir_cab_slot}):</strong> ${escapeHtml(resolved.ir_cab_name)}
      </p>
    </div>

    <div class="report-block">
      <h4>Configuração Recomendada da Guitarra &amp; Dinâmica</h4>
      <p>${escapeHtml(res.recommended_guitar_setup)}</p>
      <p><strong>Dinâmica/Articulação:</strong> ${escapeHtml(res.dynamics_notes)}</p>
      ${adjustmentsHtml}
    </div>

    <div class="report-block">
      <h4>Compensação das Limitações do Cube Baby</h4>
      ${compHtml}
    </div>
  `;

  document.getElementById("btn-flash-generated-usb").addEventListener("click", async () => {
    applyPatchToPedal(res.patch);
    await writeCurrentPatchToCubeBaby();
  });

  document.getElementById("btn-apply-generated").addEventListener("click", () => {
    applyPatchToPedal(res.patch);
    showToast(`Timbre "${res.song_name}" aplicado na pedaleira virtual!`);
  });

  document.getElementById("btn-save-generated").addEventListener("click", () => {
    openPresetModal({
      song_name: res.song_name,
      artist: res.artist,
      section: res.section,
      tone_type: res.tone_type,
      notes: res.analysis_summary,
      patch: res.patch,
      guitar_context: res.guitar_context,
      analysis: res,
      source: res.engine_source,
    });
  });
}

async function handleEngineerSubmit(event) {
  event.preventDefault();
  const query = document.getElementById("engineer-query").value.trim();
  if (!query) return;

  const btn = document.getElementById("btn-generate-tone");
  btn.disabled = true;
  btn.textContent = "Analisando...";

  const payload = {
    query,
    mode: document.getElementById("ctx-engine-mode").value,
    guitar_context: {
      guitar_model: document.getElementById("ctx-guitar-model").value.trim() || "Guitarra Elétrica",
      pickup_type: document.getElementById("ctx-pickup-type").value,
      pickup_position: document.getElementById("ctx-pickup-position").value,
      tuning: document.getElementById("ctx-tuning").value,
    },
  };

  try {
    const res = await fetch("/api/engineer/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(`Erro: ${data.error || "Falha ao gerar timbre"}`);
      return;
    }
    renderEngineerResult(data);
    applyPatchToPedal(data.patch);
    showToast("Configuração gerada e aplicada na pedaleira virtual.");
  } catch (err) {
    showToast(`Erro de comunicação: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "Analisar & Configurar";
  }
}

/* ==================== PRESET LIBRARY ==================== */
async function loadPresets() {
  const q = encodeURIComponent(document.getElementById("lib-search").value.trim());
  const tone = encodeURIComponent(document.getElementById("lib-tone-filter").value);
  const res = await fetch(`/api/presets?q=${q}&tone_type=${tone}`);
  const data = await res.json();
  state.presets = data.presets || [];
  document.getElementById("preset-count-badge").textContent = String(state.presets.length);
  renderPresetsGrid();
  renderBankSlotsGrid();
}

function renderPresetsGrid() {
  const grid = document.getElementById("presets-grid");
  if (!state.presets.length) {
    grid.innerHTML = `<div class="engineer-output empty-state">Nenhum preset encontrado para este filtro.</div>`;
    return;
  }

  grid.innerHTML = state.presets
    .map((item) => {
      const r = item.patch.resolved;
      return `
        <article class="preset-card">
          <div>
            <h3>${escapeHtml(item.song_name)}</h3>
            <div class="preset-meta">${escapeHtml(item.artist)} • ${escapeHtml(item.section)}</div>
            <div class="preset-tags">
              <span class="mono-tag highlight">${escapeHtml(item.tone_type)}</span>
              <span class="mono-tag">${escapeHtml(r.preamp_name)}</span>
              <span class="mono-tag">${escapeHtml(r.ir_cab_name)}</span>
            </div>
            <p class="hint" style="margin:8px 0 0">${escapeHtml(item.notes || "Sem observações.")}</p>
          </div>
          <div class="preset-card-actions">
            <button class="btn btn-primary btn-sm" data-act="load" data-id="${item.id}">Carregar</button>
            <button class="btn btn-ghost btn-sm" data-act="edit" data-id="${item.id}">Editar</button>
            <button class="btn btn-ghost btn-sm" data-act="duplicate" data-id="${item.id}">Duplicar</button>
            <button class="btn btn-ghost btn-sm" data-act="share" data-id="${item.id}">Código CB1</button>
            <button class="btn btn-ghost btn-sm" data-act="publish" data-id="${item.id}">Postar Online</button>
            <button class="btn btn-ghost btn-sm" data-act="export" data-id="${item.id}">Exportar</button>
            <button class="btn btn-danger btn-sm" data-act="delete" data-id="${item.id}">Excluir</button>
          </div>
        </article>
      `;
    })
    .join("");

  grid.querySelectorAll("[data-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      const act = btn.dataset.act;
      const preset = state.presets.find((p) => p.id === id);
      if (!preset) return;

      if (act === "load") {
        applyPatchToPedal(preset.patch);
        switchTab("studio");
        showToast(`Preset "${preset.song_name}" carregado na pedaleira.`);
      } else if (act === "edit") {
        openPresetModal(preset, true);
      } else if (act === "duplicate") {
        await fetch(`/api/presets/${id}/duplicate`, { method: "POST" });
        await loadPresets();
        showToast("Preset duplicado.");
      } else if (act === "share") {
        const res = await fetch("/api/community/share-code", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(preset),
        });
        const data = await res.json();
        if (res.ok && data.share_code) {
          const box = document.getElementById("community-share-output");
          box.classList.remove("hidden");
          box.innerHTML = `<strong>Código de Compartilhamento (${escapeHtml(preset.song_name)}):</strong><br/><code>${escapeHtml(data.share_code)}</code>`;
          try { await navigator.clipboard.writeText(data.share_code); showToast("Código CB1 copiado para a área de transferência!"); }
          catch (_) { showToast("Código CB1 gerado abaixo!"); }
        }
      } else if (act === "publish") {
        showToast("Publicando preset na Biblioteca Online (GitHub Gist)...");
        const res = await fetch("/api/community/publish", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(preset),
        });
        const data = await res.json();
        if (res.ok && data.published) {
          await loadCommunityConfig();
          const box = document.getElementById("community-share-output");
          box.classList.remove("hidden");
          const safeUrl = safeExternalUrl(data.published.html_url);
          box.innerHTML = safeUrl
            ? `<strong>Publicado na Biblioteca Online!</strong> Link: <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent-cyan)">${escapeHtml(safeUrl)}</a>`
            : `<strong>Publicado na Biblioteca Online!</strong>`;
          showToast("Preset postado online com sucesso!");
        } else {
          showToast(`Aviso: ${data.error || "Configure seu GitHub Token ou use Código CB1."}`);
        }
      } else if (act === "export") {
        downloadJson(`/api/presets/export?id=${encodeURIComponent(id)}`, `${preset.song_name.toLowerCase().replace(/\s+/g, "_")}.json`);
      } else if (act === "delete") {
        const confirmed = await showConfirmDialog(`Excluir o preset "${preset.song_name}"? Esta ação não pode ser desfeita.`, "Excluir Preset");
        if (!confirmed) return;
        await fetch(`/api/presets/${id}`, { method: "DELETE" });
        await loadPresets();
        showToast("Preset removido.");
      }
    });
  });
}

async function downloadJson(url, filename) {
  const res = await fetch(url);
  const data = await res.json();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objUrl;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
}

/* ==================== MODAL ==================== */
let modalDraftContext = null;

function openPresetModal(initial = {}, isEdit = false) {
  modalDraftContext = initial;
  document.getElementById("modal-title").textContent = isEdit ? "Editar Preset" : "Salvar Preset na Biblioteca";
  document.getElementById("modal-preset-id").value = isEdit ? initial.id || "" : "";
  document.getElementById("modal-song-name").value = initial.song_name || "";
  document.getElementById("modal-artist").value = initial.artist || "";
  document.getElementById("modal-section").value = initial.section || "Solo";
  document.getElementById("modal-tone-type").value = initial.tone_type || "overdrive";
  document.getElementById("modal-notes").value = initial.notes || "";
  document.getElementById("preset-modal").classList.remove("hidden");
}

function closePresetModal() {
  document.getElementById("preset-modal").classList.add("hidden");
  modalDraftContext = null;
}

async function handlePresetModalSubmit(e) {
  e.preventDefault();
  const id = document.getElementById("modal-preset-id").value;
  const payload = {
    song_name: document.getElementById("modal-song-name").value.trim(),
    artist: document.getElementById("modal-artist").value.trim(),
    section: document.getElementById("modal-section").value.trim(),
    tone_type: document.getElementById("modal-tone-type").value,
    notes: document.getElementById("modal-notes").value.trim(),
    patch: (modalDraftContext && modalDraftContext.patch) || state.patch,
    guitar_context: (modalDraftContext && modalDraftContext.guitar_context) || {
      guitar_model: document.getElementById("ctx-guitar-model")?.value?.trim() || "Guitarra",
      pickup_type: document.getElementById("ctx-pickup-type")?.value || "humbucker",
      pickup_position: document.getElementById("ctx-pickup-position")?.value || "bridge",
      tuning: document.getElementById("ctx-tuning")?.value || "E Standard",
    },
    analysis: (modalDraftContext && modalDraftContext.analysis) || {},
    source: (modalDraftContext && modalDraftContext.source) || "manual",
  };

  const url = id ? `/api/presets/${id}` : "/api/presets";
  const method = id ? "PUT" : "POST";
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.ok) {
    closePresetModal();
    await loadPresets();
    showToast(id ? "Preset atualizado." : "Preset salvo na biblioteca local!");
  } else {
    showToast("Erro ao salvar preset.");
  }
}

function switchTab(tabName, subTarget = null) {
  document.querySelectorAll(".tab-btn").forEach((b) => {
    const match = b.dataset.tab === tabName && (!b.dataset.sub || !subTarget || b.dataset.sub === subTarget);
    b.classList.toggle("active", match);
    if (b.getAttribute("role") === "tab") b.setAttribute("aria-selected", match ? "true" : "false");
  });
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tabName}`));
  const activeBtn = document.querySelector(`.tab-btn.active`);
  if (activeBtn) {
    const wt = document.getElementById("workspace-title");
    const ws = document.getElementById("workspace-subtitle");
    if (wt && activeBtn.dataset.workspaceTitle) wt.textContent = activeBtn.dataset.workspaceTitle;
    if (ws && activeBtn.dataset.workspaceSub) ws.textContent = activeBtn.dataset.workspaceSub;
  }
  if (subTarget) {
    const panel = document.getElementById(`tab-${tabName}`);
    const subBtn = panel?.querySelector(`.subtab-btn[data-subtarget="${subTarget}"]`);
    if (subBtn) subBtn.click();
  }
  document.getElementById("app-shell")?.classList.remove("sidebar-mobile-open");
}

/* ==================== BOOTSTRAP ==================== */

/* ==================== AFINADOR CROMÁTICO NATIVO + VIBRAÇÃO DAS 6 CORDAS (WEB AUDIO DSP) ==================== */
const TUNING_TABLES = {
  "E Standard": [
    { num: 6, note: "E2", freq: 82.41 },
    { num: 5, note: "A2", freq: 110.0 },
    { num: 4, note: "D3", freq: 146.83 },
    { num: 3, note: "G3", freq: 196.0 },
    { num: 2, note: "B3", freq: 246.94 },
    { num: 1, note: "E4", freq: 329.63 },
  ],
  "Eb Standard": [
    { num: 6, note: "Eb2", freq: 77.78 },
    { num: 5, note: "Ab2", freq: 103.83 },
    { num: 4, note: "Db3", freq: 138.59 },
    { num: 3, note: "Gb3", freq: 185.0 },
    { num: 2, note: "Bb3", freq: 233.08 },
    { num: 1, note: "Eb4", freq: 311.13 },
  ],
  "D Standard": [
    { num: 6, note: "D2", freq: 73.42 },
    { num: 5, note: "G2", freq: 98.0 },
    { num: 4, note: "C3", freq: 130.81 },
    { num: 3, note: "F3", freq: 174.61 },
    { num: 2, note: "A3", freq: 220.0 },
    { num: 1, note: "D4", freq: 293.66 },
  ],
  "Drop D": [
    { num: 6, note: "D2", freq: 73.42 },
    { num: 5, note: "A2", freq: 110.0 },
    { num: 4, note: "D3", freq: 146.83 },
    { num: 3, note: "G3", freq: 196.0 },
    { num: 2, note: "B3", freq: 246.94 },
    { num: 1, note: "E4", freq: 329.63 },
  ],
  "Drop C": [
    { num: 6, note: "C2", freq: 65.41 },
    { num: 5, note: "G2", freq: 98.0 },
    { num: 4, note: "C3", freq: 130.81 },
    { num: 3, note: "F3", freq: 174.61 },
    { num: 2, note: "A3", freq: 220.0 },
    { num: 1, note: "D4", freq: 293.66 },
  ],
};

const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

const tuner = {
  running: false,
  audioCtx: null,
  analyser: null,
  stream: null,
  rafId: null,
  buf: null,
  phase: 0,
  activeStringIdx: -1,
  lockedStringIdx: 0, // 0..5 = corda travada (padrão 6ª corda), -1 = AUTO livre
  stringEnergy: [0, 0, 0, 0, 0, 0],
  smoothedFreq: 0,
  freqHistory: [],
  lastValidAt: 0,
  sensitivity: 4,
};


function initTu3LedBar() {
  const bar = document.getElementById("tu3-led-bar");
  if (!bar) return;
  bar.innerHTML = Array.from({ length: 21 }, (_, idx) =>
    `<div class="tu3-led ${idx === 10 ? "center-led" : ""}" data-tu3-idx="${idx}"></div>`
  ).join("");
}

function updateTu3LedBar(cents, active) {
  const leds = document.querySelectorAll("#tu3-led-bar .tu3-led");
  if (!leds.length) return;
  leds.forEach((el) => el.classList.remove("lit-red", "lit-amber", "lit-green"));
  if (!active) return;

  const clamped = Math.max(-50, Math.min(50, cents));
  const targetIdx = Math.round(((clamped + 50) / 100) * 20);
  if (Math.abs(clamped) <= 4) {
    leds[9]?.classList.add("lit-green");
    leds[10]?.classList.add("lit-green");
    leds[11]?.classList.add("lit-green");
    return;
  }
  const cls = Math.abs(clamped) > 22 ? "lit-red" : "lit-amber";
  leds[targetIdx]?.classList.add(cls);
  if (targetIdx < 10 && leds[targetIdx + 1]) leds[targetIdx + 1].classList.add(cls);
  if (targetIdx > 10 && leds[targetIdx - 1]) leds[targetIdx - 1].classList.add(cls);
}

function renderTunerStringButtons() {
  const tuningName = document.getElementById("tuner-tuning-select")?.value || "E Standard";
  const strings = TUNING_TABLES[tuningName] || TUNING_TABLES["E Standard"];
  const bar = document.getElementById("tuner-strings-buttons");
  if (!bar) return;
  const autoActive = tuner.lockedStringIdx === -1;
  const autoBtn = `<button type="button" class="string-btn ${autoActive ? "locked-string" : ""}" data-lock-idx="-1">AUTO<span>Livre</span></button>`;
  bar.innerHTML = autoBtn + strings
    .map(
      (s, i) =>
        `<button type="button" class="string-btn ${tuner.lockedStringIdx === i ? "locked-string" : ""}" data-string-idx="${i}" data-lock-idx="${i}" data-ref-freq="${s.freq}">
          ${s.note}
          <span>${s.num}ª • ${s.freq.toFixed(1)}Hz</span>
        </button>`
    )
    .join("");
  bar.querySelectorAll("[data-lock-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.lockIdx);
      tuner.lockedStringIdx = idx;
      tuner.freqHistory = [];
      tuner.smoothedFreq = 0;
      renderTunerStringButtons();
      const target = idx >= 0 ? strings[idx] : null;
      const dirEl = document.getElementById("tuner-direction-text");
      const noteEl = document.getElementById("tuner-note-big");
      if (target) {
        if (noteEl && !tuner.running) noteEl.textContent = target.note;
        if (dirEl) dirEl.textContent = `Travado na ${target.num}ª corda (${target.note} · ${target.freq.toFixed(1)} Hz) — toque a corda`;
      } else if (dirEl) {
        dirEl.textContent = "Modo AUTO (cromático livre) — toque qualquer corda";
      }
    });
    btn.addEventListener("dblclick", () => {
      if (btn.dataset.refFreq) playReferenceTone(Number(btn.dataset.refFreq));
    });
  });
}

function playReferenceTone(freq) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.22, ctx.currentTime + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.1);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 1.15);
    setTimeout(() => ctx.close(), 1300);
  } catch (_) {}
}

async function populateAudioInputs(explicitKeepId = "") {
  const sel = document.getElementById("tuner-audio-device");
  const hSel = document.getElementById("hybrid-audio-device");
  const rSel = document.getElementById("rec-audio-device");
  const mSel = document.getElementById("mon-input-device");
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    const inputs = devs.filter((d) => d.kind === "audioinput");
    if (inputs.length) {
      const currentKeep = explicitKeepId || mSel?.value || hSel?.value || sel?.value || "";
      let preferredId = currentKeep && inputs.some((d) => d.deviceId === currentKeep) ? currentKeep : "";
      if (!preferredId) {
        for (const d of inputs) {
          const low = (d.label || "").toLowerCase();
          if (low.includes("cube") || low.includes("usb") || low.includes("smartlink") || low.includes("cuvave") || low.includes("m-vave") || low.includes("jl_audio")) {
            preferredId = d.deviceId;
            break;
          }
        }
      }
      const htmlOpts = `<option value="">Entrada Padrão do Sistema</option>` +
        inputs
          .map(
            (d, i) =>
              `<option value="${escapeHtml(d.deviceId)}" ${d.deviceId === preferredId ? "selected" : ""}>${escapeHtml(d.label || `Entrada de Áudio #${i + 1} (libere mic para ver nome)`)}</option>`
          )
          .join("");
      if (sel) sel.innerHTML = htmlOpts;
      if (hSel) hSel.innerHTML = htmlOpts;
      if (rSel) rSel.innerHTML = htmlOpts;
      if (mSel) mSel.innerHTML = htmlOpts;
    }
    await populateAudioOutputs(devs);
  } catch (_) {}
}

async function populateAudioOutputs(cachedDevs = null) {
  const out1 = document.getElementById("mon-output-1");
  const out2 = document.getElementById("mon-output-2");
  if (!out1 && !out2) return;
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devs = cachedDevs || (await navigator.mediaDevices.enumerateDevices());
    const outputs = devs.filter((d) => d.kind === "audiooutput" && d.deviceId !== "communications");
    if (!outputs.length) return;

    const savedOut1 = out1?.value || localStorage.getItem("cubebaby_mon_out1") || "";
    const savedOut2 = out2?.value || localStorage.getItem("cubebaby_mon_out2") || "";

    let pref1 = savedOut1 && outputs.some((d) => d.deviceId === savedOut1) ? savedOut1 : "";
    if (!pref1) {
      for (const d of outputs) {
        const low = (d.label || "").toLowerCase();
        if (low.includes("nvidia") || low.includes("hdmi") || low.includes("displayport") || low.includes("monitor") || low.includes("ultragear") || low.includes("lg") || low.includes("samsung") || low.includes("dell") || low.includes("asus") || low.includes("amd high definition")) {
          pref1 = d.deviceId;
          break;
        }
      }
    }
    const pref2 = savedOut2 && outputs.some((d) => d.deviceId === savedOut2) ? savedOut2 : "";

    const opts1 = `<option value="">Saída Padrão do Windows</option>` +
      outputs
        .map(
          (d, i) =>
            `<option value="${escapeHtml(d.deviceId)}" ${d.deviceId === pref1 ? "selected" : ""}>${escapeHtml(d.label || `Saída de Áudio #${i + 1}`)}</option>`
        )
        .join("");
    const opts2 = `<option value="">Desligada (só 1 saída)</option>` +
      outputs
        .map(
          (d, i) =>
            `<option value="${escapeHtml(d.deviceId)}" ${d.deviceId === pref2 ? "selected" : ""}>${escapeHtml(d.label || `Saída de Áudio #${i + 1}`)}</option>`
        )
        .join("");

    if (out1) out1.innerHTML = opts1;
    if (out2) out2.innerHTML = opts2;
  } catch (_) {}
}

/* ==================== LIVE AUDIO MONITOR (MONITOR SPEAKERS + OPTIONAL 2ND OUTPUT) ==================== */
const liveMonitor = {
  running: false,
  stream: null,
  sinks: [],
  analyser: null,
  vuBuf: null,
  rafId: null,
  activeIrId: null,
  activeIrName: "",
  activeIrRaw: null,
};

function updateMonitorIrChip() {
  const chip = document.getElementById("mon-ir-chip");
  const lbl = document.getElementById("mon-ir-label");
  if (!chip || !lbl) return;
  if (liveMonitor.activeIrId && liveMonitor.activeIrName) {
    lbl.textContent = `IR: ${liveMonitor.activeIrName}`;
    chip.classList.remove("hidden");
  } else {
    chip.classList.add("hidden");
  }
}

async function setMonitorIr(irId, irName) {
  try {
    const res = await fetch(`/api/assets/irs/${encodeURIComponent(irId)}/download`);
    if (!res.ok) throw new Error("Não foi possível baixar o arquivo IR.");
    liveMonitor.activeIrRaw = await res.arrayBuffer();
    liveMonitor.activeIrId = irId;
    liveMonitor.activeIrName = irName || "IR Custom";
    updateMonitorIrChip();
    await startLiveMonitor();
    showToast(`IR "${liveMonitor.activeIrName}" ativo ao vivo no monitor! (Dica: desligue o IR Cab na Cube Baby para não duplicar caixa)`);
  } catch (err) {
    showToast(`Erro ao carregar IR no monitor: ${err.message}`);
  }
}

async function clearMonitorIr() {
  liveMonitor.activeIrId = null;
  liveMonitor.activeIrName = "";
  liveMonitor.activeIrRaw = null;
  updateMonitorIrChip();
  if (liveMonitor.running) await startLiveMonitor();
  showToast("IR removido do monitoramento no PC.");
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error("Falha ao ler arquivo local."));
    r.readAsDataURL(file);
  });
}

async function handleTone3000Import(e) {
  e.preventDefault();
  const input = document.getElementById("t3k-file-input");
  const box = document.getElementById("t3k-results-box");
  const slot = Number(document.getElementById("t3k-slot-select")?.value || 2);
  const files = Array.from(input?.files || []);
  if (!files.length) return;

  if (box) box.innerHTML = `<div class="engineer-output empty-state">Importando ${files.length} arquivo(s) do TONE3000...</div>`;
  const allIrs = [];
  const allNams = [];
  const allErrors = [];

  for (const file of files) {
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await fetch("/api/assets/tone3000/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, content_base64: dataUrl, target_slot: slot, notes: "TONE3000" }),
      });
      const data = await res.json();
      if (res.ok) {
        allIrs.push(...(data.imported_irs || []));
        allNams.push(...(data.translated_nams || []));
        allErrors.push(...(data.errors || []));
      } else {
        allErrors.push(`${file.name}: ${data.error || "erro desconhecido"}`);
      }
    } catch (err) {
      allErrors.push(`${file.name}: ${err.message}`);
    }
  }

  if (input) input.value = "";
  if (allIrs.length) await loadImportedIrs();

  if (!box) return;
  const cards = [];
  allIrs.forEach((ir) => {
    cards.push(`
      <div class="t3k-result-card">
        <h4>IR · ${escapeHtml(ir.name)}</h4>
        <div class="t3k-result-meta">${ir.sample_rate} Hz • ${ir.bit_depth}-bit • Slot ${ir.target_slot}</div>
        <div class="t3k-result-actions">
          <button type="button" class="btn btn-primary btn-sm" data-t3k-audition-ir="${escapeHtml(ir.id)}" data-t3k-ir-name="${escapeHtml(ir.name)}">Ouvir no Monitor Agora</button>
          <a class="btn btn-ghost btn-sm" style="text-decoration:none" href="/api/assets/irs/${encodeURIComponent(ir.id)}/download" download="${escapeHtml(ir.filename)}">Baixar .WAV</a>
        </div>
      </div>
    `);
  });

  allNams.forEach((item, idx) => {
    const meta = item.nam?.metadata || {};
    const title = meta.name || item.nam?.filename || "Captura NAM";
    cards.push(`
      <div class="t3k-result-card">
        <h4>NAM · ${escapeHtml(title)}</h4>
        <div class="t3k-result-meta">${escapeHtml(meta.gear_type || "amp")} • Criador: ${escapeHtml(meta.modeled_by || "TONE3000")}<br/>Cube Baby: ${escapeHtml(item.mapped_preamp)} + ${escapeHtml(item.mapped_ir)}</div>
        <div class="t3k-result-actions">
          <button type="button" class="btn btn-primary btn-sm" data-t3k-apply-nam="${idx}">Aplicar no Pedal Agora</button>
          <button type="button" class="btn btn-ghost btn-sm" data-t3k-save-nam="${idx}">Salvar Preset</button>
        </div>
      </div>
    `);
  });

  const errHtml = allErrors.length
    ? `<div class="notice-box notice-warn" style="margin-bottom:10px">${allErrors.map(escapeHtml).join("<br/>")}</div>`
    : "";
  box.innerHTML = errHtml + (cards.length ? `<div class="t3k-results-grid">${cards.join("")}</div>` : `<div class="engineer-output empty-state">Nenhum arquivo importado.</div>`);

  box.querySelectorAll("[data-t3k-audition-ir]").forEach((btn) => {
    btn.addEventListener("click", () => setMonitorIr(btn.dataset.t3kAuditionIr, btn.dataset.t3kIrName));
  });
  box.querySelectorAll("[data-t3k-apply-nam]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = allNams[Number(btn.dataset.t3kApplyNam)];
      if (!item?.patch) return;
      applyPatchToState(item.patch, true);
      switchTab("studio");
      showToast(`Timbre TONE3000 "${item.nam?.metadata?.name || "NAM"}" aplicado no pedal!`);
    });
  });
  box.querySelectorAll("[data-t3k-save-nam]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = allNams[Number(btn.dataset.t3kSaveNam)];
      if (!item?.patch) return;
      const meta = item.nam?.metadata || {};
      openPresetModal({
        song_name: meta.name || "Captura TONE3000",
        artist: meta.modeled_by || "TONE3000",
        section: meta.gear_type || "NAM",
        tone_type: item.tone_type || "overdrive",
        patch: { ...item.patch },
      }, false);
    });
  });
  showToast(`TONE3000: ${allIrs.length} IR(s) e ${allNams.length} captura(s) NAM importado(s)!`);
}

function getMonitorGainValue() {
  const el = document.getElementById("mon-volume");
  const pct = el ? Number(el.value) : 100;
  return Math.max(0, Math.min(2, pct / 100));
}

function updateMonitorVolume() {
  const el = document.getElementById("mon-volume");
  const valEl = document.getElementById("mon-volume-val");
  const pct = el ? Number(el.value) : 100;
  if (valEl) valEl.textContent = `${pct}%`;
  localStorage.setItem("cubebaby_mon_vol", String(pct));
  const gain = getMonitorGainValue();
  for (const s of liveMonitor.sinks) {
    if (s.gainNode && s.ctx) {
      s.gainNode.gain.setTargetAtTime(gain, s.ctx.currentTime, 0.015);
    }
  }
}

async function createMonitorSink(stream, sinkId, attachAnalyser = false) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  let ctx;
  try {
    // Casa com os 48 kHz nativos da Cube Baby para evitar resampling no Windows
    ctx = new AudioCtx({ latencyHint: "interactive", sampleRate: 48000 });
  } catch (_) {
    ctx = new AudioCtx({ latencyHint: "interactive" });
  }
  const source = ctx.createMediaStreamSource(stream);
  const gainNode = ctx.createGain();
  gainNode.gain.value = getMonitorGainValue();
  const preIrNode = typeof window.attachAddonChainToSink === "function"
    ? window.attachAddonChainToSink(ctx, source)
    : source;

  if (liveMonitor.activeIrRaw) {
    try {
      const irBuf = await ctx.decodeAudioData(liveMonitor.activeIrRaw.slice(0));
      const convolver = ctx.createConvolver();
      convolver.buffer = irBuf;
      preIrNode.connect(convolver);
      convolver.connect(gainNode);
    } catch (_) {
      preIrNode.connect(gainNode);
    }
  } else {
    preIrNode.connect(gainNode);
  }

  let analyser = null;
  if (attachAnalyser) {
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    gainNode.connect(analyser);
  }

  let audioEl = null;
  let routedDirect = false;
  if (sinkId && typeof ctx.setSinkId === "function") {
    try {
      await ctx.setSinkId(sinkId);
      gainNode.connect(ctx.destination);
      routedDirect = true;
    } catch (_) {
      routedDirect = false;
    }
  } else if (!sinkId) {
    gainNode.connect(ctx.destination);
    routedDirect = true;
  }

  if (!routedDirect) {
    const dest = ctx.createMediaStreamDestination();
    gainNode.connect(dest);
    audioEl = document.createElement("audio");
    audioEl.autoplay = true;
    audioEl.srcObject = dest.stream;
    if (sinkId && typeof audioEl.setSinkId === "function") {
      try {
        await audioEl.setSinkId(sinkId);
      } catch (_) {}
    }
    try {
      await audioEl.play();
    } catch (_) {}
  }

  if (ctx.state === "suspended") {
    try { await ctx.resume(); } catch (_) {}
  }
  return { ctx, source, gainNode, analyser, audioEl, sinkId };
}

function updateMonitorUiState(active) {
  const btn = document.getElementById("btn-monitor-toggle");
  const lbl = document.getElementById("mon-toggle-label");
  const pill = document.getElementById("btn-monitor-quick");
  const pillText = document.getElementById("monitor-pill-text");
  const vu = document.getElementById("mon-vu-fill");
  if (btn) btn.classList.toggle("active", active);
  if (lbl) lbl.textContent = active ? "Som no PC: LIGADO" : "Ouvir no PC / Monitor";
  if (pill) {
    pill.classList.toggle("online", active);
    pill.classList.toggle("offline", !active);
  }
  if (pillText) pillText.textContent = active ? "Som PC: ON" : "Som PC: OFF";
  if (!active && vu) vu.style.width = "0%";
  const latBadge = document.getElementById("mon-latency-badge");
  const clipBadge = document.getElementById("mon-clip-badge");
  if (!active) {
    if (latBadge) { latBadge.textContent = "48 kHz"; latBadge.classList.remove("warn"); }
    if (clipBadge) { clipBadge.textContent = "OK"; clipBadge.classList.remove("clipping"); }
  } else if (latBadge && liveMonitor.sinks[0]?.ctx) {
    const c = liveMonitor.sinks[0].ctx;
    const srKhz = (c.sampleRate / 1000).toFixed(1).replace(".0", "");
    const latMs = Math.round(((c.baseLatency || 0) + (c.outputLatency || 0)) * 1000);
    latBadge.textContent = latMs > 0 ? `${srKhz} kHz · ${latMs} ms` : `${srKhz} kHz`;
    latBadge.classList.toggle("warn", c.sampleRate !== 48000 || latMs > 30);
    latBadge.title = c.sampleRate !== 48000
      ? `Atenção: Windows rodando em ${c.sampleRate} Hz (Cube Baby é 48 kHz). Ajuste no Painel de Som do Windows.`
      : `Sample rate nativo 48 kHz · Latência reportada: ${latMs} ms`;
  }
}

let _clipHoldUntil = 0;
function monitorVuLoop() {
  if (!liveMonitor.running || !liveMonitor.analyser || !liveMonitor.vuBuf) return;
  liveMonitor.analyser.getFloatTimeDomainData(liveMonitor.vuBuf);
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < liveMonitor.vuBuf.length; i++) {
    const v = liveMonitor.vuBuf[i];
    const av = Math.abs(v);
    if (av > peak) peak = av;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / liveMonitor.vuBuf.length);
  const pct = Math.min(100, Math.round(rms * 380));
  const vu = document.getElementById("mon-vu-fill");
  if (vu) vu.style.width = `${pct}%`;
  const now = performance.now();
  if (peak >= 0.98) _clipHoldUntil = now + 1200;
  const clipBadge = document.getElementById("mon-clip-badge");
  if (clipBadge) {
    const isClip = now < _clipHoldUntil;
    clipBadge.textContent = isClip ? "CLIP" : "OK";
    clipBadge.classList.toggle("clipping", isClip);
  }
  liveMonitor.rafId = requestAnimationFrame(monitorVuLoop);
}

async function stopLiveMonitor() {
  liveMonitor.running = false;
  if (liveMonitor.rafId) {
    cancelAnimationFrame(liveMonitor.rafId);
    liveMonitor.rafId = null;
  }
  for (const s of liveMonitor.sinks) {
    try { if (s.audioEl) { s.audioEl.pause(); s.audioEl.srcObject = null; } } catch (_) {}
    try { if (s.ctx) await s.ctx.close(); } catch (_) {}
  }
  liveMonitor.sinks = [];
  liveMonitor.analyser = null;
  liveMonitor.vuBuf = null;
  if (liveMonitor.stream) {
    liveMonitor.stream.getTracks().forEach((t) => t.stop());
    liveMonitor.stream = null;
  }
  updateMonitorUiState(false);
}

async function startLiveMonitor() {
  if (!navigator.mediaDevices?.getUserMedia) {
    showToast("Seu navegador não suporta captura de áudio USB.");
    return;
  }
  await stopLiveMonitor();
  try {
    const inId = document.getElementById("mon-input-device")?.value || "";
    const constraints = {
      audio: {
        ...(inId ? { deviceId: { exact: inId } } : {}),
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    liveMonitor.stream = stream;

    // Atualiza nomes reais das entradas e saídas após liberar permissão
    await populateAudioInputs(inId);

    const out1El = document.getElementById("mon-output-1");
    const out2El = document.getElementById("mon-output-2");
    const out1Id = out1El?.value || "";
    const out2Id = out2El?.value || "";
    localStorage.setItem("cubebaby_mon_out1", out1Id);
    localStorage.setItem("cubebaby_mon_out2", out2Id);

    const sink1 = await createMonitorSink(stream, out1Id, true);
    liveMonitor.sinks.push(sink1);
    liveMonitor.analyser = sink1.analyser;
    liveMonitor.vuBuf = new Float32Array(sink1.analyser.fftSize);

    if (out2Id && out2Id !== out1Id) {
      const sink2 = await createMonitorSink(stream, out2Id, false);
      liveMonitor.sinks.push(sink2);
    }

    liveMonitor.running = true;
    updateMonitorUiState(true);
    monitorVuLoop();

    const out1Label = out1El?.options[out1El.selectedIndex]?.text || "Saída Padrão";
    const dualMsg = out2Id && out2Id !== out1Id ? " + 2ª saída ativa" : "";
    showToast(`Som da Cube Baby ativo em: ${out1Label}${dualMsg}`);
  } catch (err) {
    await stopLiveMonitor();
    showToast(`Erro ao ligar monitoramento de áudio: ${err.message}`);
  }
}

async function toggleLiveMonitor() {
  if (liveMonitor.running) {
    await stopLiveMonitor();
    showToast("Monitoramento no PC desligado.");
  } else {
    await startLiveMonitor();
  }
}

function detectPitchAutocorrelation(buf, sampleRate) {
  const size = buf.length;
  let rms = 0;
  for (let i = 0; i < size; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / size);
  const gateRms = 0.052 - (tuner.sensitivity * 0.0046); // Sens 1 = 0.047 (muito rígido), Sens 4 = 0.034 (equilibrado), Sens 10 = 0.006
  if (rms < gateRms) return { freq: -1, rms };

  // Trim silencioso nas bordas para estabilizar autocorrelação
  let r1 = 0;
  let r2 = size - 1;
  const thres = 0.2 * rms;
  for (let i = 0; i < size / 2; i++) {
    if (Math.abs(buf[i]) > thres) { r1 = i; break; }
  }
  for (let i = 1; i < size / 2; i++) {
    if (Math.abs(buf[size - i]) > thres) { r2 = size - i; break; }
  }
  const sliceLen = r2 - r1;
  if (sliceLen < 64) return { freq: -1, rms };

  const minLag = Math.floor(sampleRate / 680);
  const maxLag = Math.min(sliceLen - 1, Math.floor(sampleRate / 58));
  const c = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < sliceLen - lag; i++) {
      sum += buf[r1 + i] * buf[r1 + i + lag];
    }
    c[lag] = sum;
  }

  let bestLag = -1;
  let bestVal = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (c[lag] > bestVal) {
      bestVal = c[lag];
      bestLag = lag;
    }
  }
  if (bestLag <= minLag || bestLag >= maxLag || bestVal <= 0) return { freq: -1, rms };

  // Interpolação parabólica para precisão sub-hertz
  const y1 = c[bestLag - 1];
  const y2 = c[bestLag];
  const y3 = c[bestLag + 1];
  const denom = y1 - 2 * y2 + y3;
  const shift = denom !== 0 ? (0.5 * (y1 - y3)) / denom : 0;
  const refinedLag = bestLag + Math.max(-0.5, Math.min(0.5, shift));
  return { freq: sampleRate / refinedLag, rms };
}

function freqToNoteInfo(freq) {
  const midiFloat = 69 + 12 * Math.log2(freq / 440.0);
  const midiNearest = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midiNearest) * 100);
  const noteName = NOTE_NAMES[((midiNearest % 12) + 12) % 12];
  const octave = Math.floor(midiNearest / 12) - 1;
  return { label: `${noteName}${octave}`, cents, midi: midiNearest };
}

function drawWaveformCanvas(buf, rms) {
  const canvas = document.getElementById("canvas-waveform");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = "#07090e";
  ctx.fillRect(0, 0, w, h);

  // Grade técnica
  ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  if (!buf) return;
  ctx.strokeStyle = rms > 0.01 ? "#22d3ee" : "#475569";
  ctx.lineWidth = 2;
  ctx.beginPath();
  const step = Math.max(1, Math.floor(buf.length / w));
  for (let x = 0; x < w; x++) {
    const sample = buf[Math.min(buf.length - 1, x * step)] || 0;
    const y = h / 2 - sample * (h * 0.44);
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawStringsCanvas(rms) {
  const canvas = document.getElementById("canvas-strings");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = "#07090e";
  ctx.fillRect(0, 0, w, h);

  const tuningName = document.getElementById("tuner-tuning-select")?.value || "E Standard";
  const strings = TUNING_TABLES[tuningName] || TUNING_TABLES["E Standard"];
  tuner.phase += 0.42;

  for (let i = 0; i < 6; i++) {
    // Decaimento suave da vibração de cada corda
    if (i === tuner.activeStringIdx && rms > 0.008) {
      tuner.stringEnergy[i] = Math.min(1.0, Math.max(tuner.stringEnergy[i], Math.min(1, rms * 5.2)));
    } else {
      tuner.stringEnergy[i] *= 0.9;
    }

    const yBase = 24 + i * 28;
    const energy = tuner.stringEnergy[i];
    const thickness = 3.2 - i * 0.38; // 6ª corda mais grossa, 1ª mais fina

    // Rótulo da corda
    ctx.fillStyle = energy > 0.08 ? "#fbbf24" : "#64748b";
    ctx.font = "bold 11px Consolas, monospace";
    ctx.fillText(strings[i].note, 10, yBase + 4);

    // Desenho da corda vibrando com envelope senoidal (nós nas extremidades)
    ctx.strokeStyle = energy > 0.08 ? "#f59e0b" : "#334155";
    ctx.lineWidth = thickness;
    ctx.beginPath();
    const xStart = 48;
    const xEnd = w - 16;
    const span = xEnd - xStart;
    const amp = energy * 12;
    const harmonic = 1 + i * 0.25;
    for (let x = 0; x <= span; x += 4) {
      const norm = x / span;
      const envelope = Math.sin(norm * Math.PI);
      const wave = Math.sin(norm * Math.PI * 3 * harmonic + tuner.phase * (1.2 + i * 0.15));
      const y = yBase + envelope * wave * amp;
      if (x === 0) ctx.moveTo(xStart + x, y);
      else ctx.lineTo(xStart + x, y);
    }
    ctx.stroke();
  }
}

function tunerLoop() {
  if (!tuner.running || !tuner.analyser) return;
  tuner.analyser.getFloatTimeDomainData(tuner.buf);
  const { freq, rms } = detectPitchAutocorrelation(tuner.buf, tuner.audioCtx.sampleRate);

  const vuPct = Math.min(100, Math.round(rms * 350));
  document.getElementById("tuner-vu-readout").textContent = `Sinal: ${vuPct}%`;

  const noteEl = document.getElementById("tuner-note-big");
  const dirEl = document.getElementById("tuner-direction-text");
  const freqEl = document.getElementById("tuner-freq-readout");
  const centsEl = document.getElementById("tuner-cents-readout");
  const needleEl = document.getElementById("tuner-needle");
  const activeStrEl = document.getElementById("active-string-label");

  const tuningName = document.getElementById("tuner-tuning-select")?.value || "E Standard";
  const strings = TUNING_TABLES[tuningName] || TUNING_TABLES["E Standard"];
  const lockedTarget = tuner.lockedStringIdx >= 0 ? strings[tuner.lockedStringIdx] : null;

  let candidateFreq = freq;
  // Proteção anti-oitava quando travado em uma corda específica (evita pulo para o 2º harmônico)
  if (lockedTarget && candidateFreq > 58 && candidateFreq < 680) {
    const ratio = candidateFreq / lockedTarget.freq;
    if (ratio > 1.75 && ratio < 2.25) candidateFreq = candidateFreq / 2;
    else if (ratio > 0.44 && ratio < 0.57) candidateFreq = candidateFreq * 2;
  }

  const nowMs = performance.now();
  if (candidateFreq > 58 && candidateFreq < 680) {
    tuner.freqHistory.push(candidateFreq);
    if (tuner.freqHistory.length > 7) tuner.freqHistory.shift();
    const sorted = [...tuner.freqHistory].sort((a, b) => a - b);
    const medianFreq = sorted[Math.floor(sorted.length / 2)];
    const stable = tuner.freqHistory.length >= 3 && Math.abs(candidateFreq - medianFreq) / medianFreq < 0.035;
    if (stable) {
      tuner.lastValidAt = nowMs;
      tuner.smoothedFreq = tuner.smoothedFreq ? tuner.smoothedFreq * 0.84 + medianFreq * 0.16 : medianFreq;
    }
  } else if (nowMs - tuner.lastValidAt > 850) {
    tuner.freqHistory = [];
    tuner.smoothedFreq = 0;
  }

  if (tuner.smoothedFreq > 58 && tuner.smoothedFreq < 680 && nowMs - tuner.lastValidAt <= 850) {
    let displayLabel;
    let rawCents;
    let activeIdx;

    if (lockedTarget) {
      // Modo CORDA TRAVADA: calcula desvio direto contra a frequência alvo da corda escolhida
      displayLabel = lockedTarget.note;
      rawCents = Math.round(1200 * Math.log2(tuner.smoothedFreq / lockedTarget.freq));
      activeIdx = tuner.lockedStringIdx;
    } else {
      const info = freqToNoteInfo(tuner.smoothedFreq);
      displayLabel = info.label;
      rawCents = info.cents;
      let closestIdx = 0;
      let minDiff = Infinity;
      strings.forEach((s, idx) => {
        const diff = Math.abs(12 * Math.log2(tuner.smoothedFreq / s.freq));
        if (diff < minDiff) { minDiff = diff; closestIdx = idx; }
      });
      activeIdx = closestIdx;
    }

    const meterCents = Math.max(-50, Math.min(50, rawCents));
    const inTune = Math.abs(rawCents) <= 5;

    noteEl.textContent = displayLabel;
    noteEl.className = `tuner-note-big ${inTune ? "in-tune" : "off-tune"}`;
    freqEl.textContent = lockedTarget
      ? `${tuner.smoothedFreq.toFixed(1)} Hz / Alvo ${lockedTarget.freq.toFixed(1)} Hz`
      : `${tuner.smoothedFreq.toFixed(2)} Hz`;
    centsEl.textContent = `${rawCents > 0 ? "+" : ""}${rawCents} cents`;

    const pct = Math.max(4, Math.min(96, 50 + meterCents));
    needleEl.style.left = `${pct}%`;
    needleEl.classList.toggle("in-tune", inTune);
    updateTu3LedBar(meterCents, true);
    const stNote = document.getElementById("stage-note");
    const stCents = document.getElementById("stage-cents");
    const stNeedle = document.getElementById("stage-meter-needle");
    if (stNote) { stNote.textContent = displayLabel; stNote.classList.toggle("in-tune", inTune); }
    if (stCents) stCents.textContent = `${rawCents > 0 ? "+" : ""}${rawCents} cents`;
    if (stNeedle) { stNeedle.style.left = `${pct}%`; stNeedle.classList.toggle("in-tune", inTune); }

    if (inTune) dirEl.textContent = "✓ AFINADA!";
    else if (rawCents < -35) dirEl.textContent = "↑ MUITO GRAVE — aperte a tarraxa";
    else if (rawCents < 0) dirEl.textContent = "↑ Grave — aperte devagar";
    else if (rawCents > 35) dirEl.textContent = "↓ MUITO AGUDO — afrouxe a tarraxa";
    else dirEl.textContent = "↓ Agudo — afrouxe devagar";

    tuner.activeStringIdx = activeIdx;
    activeStrEl.textContent = lockedTarget
      ? `Travado: ${lockedTarget.num}ª Corda (${lockedTarget.note} · ${lockedTarget.freq.toFixed(1)} Hz)`
      : `${strings[activeIdx].num}ª Corda (${strings[activeIdx].note})`;

    document.querySelectorAll("#tuner-strings-buttons .string-btn[data-string-idx]").forEach((b) => {
      const idx = Number(b.dataset.stringIdx);
      b.classList.toggle("active-string", idx === activeIdx && !inTune);
      b.classList.toggle("tuned-string", idx === activeIdx && inTune);
    });
  } else {
    tuner.activeStringIdx = -1;
    activeStrEl.textContent = lockedTarget
      ? `Travado: ${lockedTarget.num}ª Corda (${lockedTarget.note}) — toque a corda`
      : "Aguardando nota limpa...";
    updateTu3LedBar(0, false);
  }

  drawWaveformCanvas(tuner.buf, rms);
  drawStringsCanvas(rms);
  tuner.rafId = requestAnimationFrame(tunerLoop);
}

async function toggleTunerAudio() {
  const btn = document.getElementById("btn-tuner-toggle");
  const badge = document.getElementById("tuner-state-badge");

  if (tuner.running) {
    tuner.running = false;
    if (tuner.rafId) cancelAnimationFrame(tuner.rafId);
    if (tuner.stream) tuner.stream.getTracks().forEach((t) => t.stop());
    if (tuner.audioCtx) await tuner.audioCtx.close();
    tuner.audioCtx = null;
    tuner.analyser = null;
    tuner.stream = null;
    btn.textContent = "Ligar Afinador & Osciloscópio";
    badge.textContent = "PAUSADO";
    return;
  }

  try {
    const devId = document.getElementById("tuner-audio-device")?.value;
    const constraints = {
      audio: {
        deviceId: devId ? { exact: devId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    await populateAudioInputs();
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);

    tuner.stream = stream;
    tuner.audioCtx = audioCtx;
    tuner.analyser = analyser;
    tuner.buf = new Float32Array(analyser.fftSize);
    tuner.running = true;

    btn.textContent = "Parar Captação";
    badge.textContent = "CAPTANDO AO VIVO";
    showToast("Afinador e monitor de vibração ligados! Toque uma corda da guitarra.");
    tunerLoop();
  } catch (err) {
    showToast(`Não foi possível acessar a entrada de áudio: ${err.message}`);
  }
}


/* ==================== CHAT CONTÍNUO COM O ENGENHEIRO GEMINI ==================== */
const chatHistory = [];

function appendChatBubble(role, text, suggestedPatch = null) {
  const box = document.getElementById("chat-messages-box");
  if (!box) return;
  const div = document.createElement("div");
  div.className = `chat-bubble ${role}`;
  const prefix = role === "user" ? "Você:" : "Engenheiro Gemini:";
  div.innerHTML = `<strong>${prefix}</strong> ${escapeHtml(text)}`;

  if (suggestedPatch && role === "assistant") {
    const r = suggestedPatch.resolved || {};
    const actions = document.createElement("div");
    actions.className = "chat-patch-actions";
    actions.innerHTML = `
      <span class="mono-tag highlight">${escapeHtml(r.preamp_name || `TYPE ${suggestedPatch.type_slot}`)} • ${escapeHtml(r.ir_cab_name || `IR ${suggestedPatch.ir_cab_slot}`)}</span>
      <button type="button" class="btn btn-ghost btn-sm" data-chat-apply>Aplicar na Pedaleira</button>
      <button type="button" class="btn btn-primary btn-sm" data-chat-flash>Gravar na Cube Baby (USB)</button>
    `;
    actions.querySelector("[data-chat-apply]").addEventListener("click", () => {
      applyPatchToPedal(suggestedPatch);
      switchTab("studio");
      showToast("Sugestão do Gemini aplicada na pedaleira virtual!");
    });
    actions.querySelector("[data-chat-flash]").addEventListener("click", async () => {
      applyPatchToPedal(suggestedPatch);
      await writeCurrentPatchToCubeBaby();
    });
    div.appendChild(actions);
  }
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

async function handleChatSubmit(e) {
  e.preventDefault();
  const input = document.getElementById("chat-input");
  const text = input.value.trim();
  if (!text) return;

  input.value = "";
  chatHistory.push({ role: "user", content: text });
  appendChatBubble("user", text);

  const btn = document.getElementById("btn-chat-send");
  btn.disabled = true;
  btn.textContent = "Pensando...";
  try {
    const res = await fetch("/api/ai/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: chatHistory,
        current_patch: state.patch,
        guitar_context: {
          guitar_model: document.getElementById("ctx-guitar-model")?.value || "Les Paul",
          pickup_type: document.getElementById("ctx-pickup-type")?.value || "humbucker",
          pickup_position: document.getElementById("ctx-pickup-position")?.value || "bridge",
          tuning: document.getElementById("ctx-tuning")?.value || "E Standard",
        },
      }),
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      chatHistory.push({ role: "assistant", content: data.reply });
      appendChatBubble("assistant", data.reply, data.suggested_patch || null);
    } else {
      appendChatBubble("assistant", `Erro: ${data.error || "Configure sua API Key em IA Online no topo."}`);
    }
  } catch (err) {
    appendChatBubble("assistant", `Erro de conexão: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "Enviar para Gemini";
  }
}

/* ==================== IMPORTAÇÃO DE PEDALEIRAS FAMOSAS & IRs (.WAV) ==================== */
async function loadFamousPacks() {
  const grid = document.getElementById("famous-packs-grid");
  if (!grid) return;
  const res = await fetch("/api/assets/packs");
  if (!res.ok) return;
  const data = await res.json();
  grid.innerHTML = (data.packs || [])
    .map(
      (pk) => `
      <article class="preset-card">
        <div>
          <h3>${escapeHtml(pk.name)}</h3>
          <div class="preset-meta">${escapeHtml(pk.brand)} • ${pk.presets.length} presets traduzidos p/ Cube Baby</div>
          <p class="hint" style="margin:8px 0 0">${escapeHtml(pk.description)}</p>
        </div>
        <div class="preset-card-actions">
          <button class="btn btn-primary btn-sm" data-import-pack="${escapeHtml(pk.id)}">Importar para Biblioteca</button>
        </div>
      </article>
    `
    )
    .join("");

  grid.querySelectorAll("[data-import-pack]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const packId = btn.dataset.importPack;
      btn.disabled = true;
      try {
        const r = await fetch("/api/assets/packs/import-builtin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pack_id: packId }),
        });
        const d = await r.json();
        if (r.ok) {
          await loadPresets();
          showToast(`${d.count} presets do ${d.pack} importados para sua Biblioteca!`);
        } else {
          showToast(`Erro ao importar pacote: ${d.error}`);
        }
      } finally {
        btn.disabled = false;
      }
    });
  });
}

async function loadImportedIrs() {
  const container = document.getElementById("imported-irs-list");
  if (!container) return;
  const res = await fetch("/api/assets/irs");
  if (!res.ok) return;
  const data = await res.json();
  const irs = data.irs || [];
  if (!irs.length) {
    container.innerHTML = `<div class="engineer-output empty-state">Nenhum arquivo IR (.wav) importado ainda. Selecione um .wav acima para validar e organizar por slot.</div>`;
    return;
  }
  container.innerHTML = `
    <table class="audit-table">
      <thead><tr><th>Nome</th><th>Slot Alvo</th><th>Formato WAV Real</th><th>Duração</th><th>Observações</th><th>Ação</th></tr></thead>
      <tbody>
        ${irs
          .map(
            (ir) => `
            <tr>
              <td><strong>${escapeHtml(ir.name)}</strong><br/><span class="hint">${escapeHtml(ir.filename)}</span></td>
              <td><span class="mono-tag highlight">Slot ${ir.target_slot}</span></td>
              <td><code>${ir.sample_rate} Hz • ${ir.bit_depth}-bit • ${ir.channels}ch</code>${ir.compat_warning ? `<br/><span class="hint">${escapeHtml(ir.compat_warning)}</span>` : ""}</td>
              <td>${ir.duration_ms} ms</td>
              <td>${escapeHtml(ir.notes || "—")}</td>
              <td style="display:flex;gap:6px;flex-wrap:wrap"><a class="btn btn-primary btn-sm" style="text-decoration:none" href="/api/assets/irs/${encodeURIComponent(ir.id)}/download" download="${escapeHtml(ir.filename)}">Baixar .WAV</a><button class="btn btn-ghost btn-sm" data-audition-ir="${escapeHtml(ir.id)}" data-audition-name="${escapeHtml(ir.name)}">Ouvir no Monitor</button><button class="btn btn-danger btn-sm" data-del-ir="${escapeHtml(ir.id)}">Remover</button></td>
            </tr>
          `
          )
          .join("")}
      </tbody>
    </table>
  `;
  const fxIrSel = document.getElementById("fx-ir-select");
  if (fxIrSel) {
    fxIrSel.innerHTML = `<option value="">-- Nenhum IR carregado --</option>` + irs.map((ir) => `<option value="${escapeHtml(ir.id)}">[Slot ${ir.target_slot}] ${escapeHtml(ir.name)} (${ir.sample_rate}Hz)</option>`).join("");
  }
  container.querySelectorAll("[data-audition-ir]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await setMonitorIr(btn.dataset.auditionIr, btn.dataset.auditionName || "IR Custom");
    });
  });
  container.querySelectorAll("[data-del-ir]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Remover este IR da biblioteca local?")) return;
      await fetch(`/api/assets/irs/${btn.dataset.delIr}`, { method: "DELETE" });
      await loadImportedIrs();
      showToast("IR removido da biblioteca local.");
    });
  });
}


/* ==================== RACK HÍBRIDO DSP AO VIVO (WEB AUDIO API) ==================== */
const hybrid = {
  running: false,
  ctx: null,
  stream: null,
  nodes: {},
  rafId: null,
  envBuf: null,
};

function makeDriveCurve(amount) {
  const k = Math.max(1, amount * 1.4);
  const n = 2048;
  const curve = new Float32Array(n);
  const deg = Math.PI / 180;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

function updateHybridParams() {
  if (!hybrid.running || !hybrid.nodes.wah) return;
  const n = hybrid.nodes;
  const t = hybrid.ctx.currentTime;
  const bypassAll = Boolean(document.getElementById("fx-bypass-all")?.checked);

  // 0. Overdrive & Noise Gate
  const odOn = !bypassAll && Boolean(document.getElementById("fx-od-on")?.checked);
  const odDrive = Number(document.getElementById("fx-od-drive")?.value || 35);
  const odTone = Number(document.getElementById("fx-od-tone")?.value || 2600);
  const odDVal = document.getElementById("fx-od-drive-val");
  const odTVal = document.getElementById("fx-od-tone-val");
  if (odDVal) odDVal.textContent = String(odDrive);
  if (odTVal) odTVal.textContent = String(odTone);
  if (n.odDry) {
    n.odShaper.curve = makeDriveCurve(odDrive);
    n.odToneFilter.frequency.setTargetAtTime(odTone, t, 0.02);
    n.odDry.gain.setTargetAtTime(odOn ? 0 : 1, t, 0.02);
    n.odWet.gain.setTargetAtTime(odOn ? 0.65 : 0, t, 0.02);
  }

  const gateThresh = Number(document.getElementById("fx-gate-thresh")?.value || -55);
  const gateVal = document.getElementById("fx-gate-val");
  if (gateVal) gateVal.textContent = String(gateThresh);

  // Wah (Resonant Bandpass + Dry Blend for unmistakable CryBaby sweep)
  const wahOn = !bypassAll && document.getElementById("fx-wah-on").checked;
  const wahFreq = Number(document.getElementById("fx-wah-freq").value);
  const wahQ = Number(document.getElementById("fx-wah-q").value);
  document.getElementById("fx-wah-freq-val").textContent = String(wahFreq);
  document.getElementById("fx-wah-q-val").textContent = String(wahQ);
  n.wah.type = "bandpass";
  if (document.getElementById("fx-wah-mode").value === "manual") {
    n.wah.frequency.setTargetAtTime(wahFreq, t, 0.02);
  }
  n.wah.Q.setTargetAtTime(Math.max(1.2, wahQ * 0.75), t, 0.02);
  n.wahDry.gain.setTargetAtTime(wahOn ? 0.18 : 1.0, t, 0.02);
  n.wahWet.gain.setTargetAtTime(wahOn ? 2.4 : 0.0, t, 0.02);

  // Compressor
  const compOn = !bypassAll && document.getElementById("fx-comp-on").checked;
  const cThresh = Number(document.getElementById("fx-comp-thresh").value);
  const cRatio = Number(document.getElementById("fx-comp-ratio").value);
  document.getElementById("fx-comp-thresh-val").textContent = String(cThresh);
  document.getElementById("fx-comp-ratio-val").textContent = String(cRatio);
  n.comp.threshold.setTargetAtTime(compOn ? cThresh : 0, t, 0.02);
  n.comp.ratio.setTargetAtTime(compOn ? cRatio : 1, t, 0.02);

  // EQ 3 Bandas
  const eqOn = !bypassAll && document.getElementById("fx-eq-on").checked;
  const b = Number(document.getElementById("fx-eq-bass").value);
  const m = Number(document.getElementById("fx-eq-mid").value);
  const tr = Number(document.getElementById("fx-eq-treble").value);
  document.getElementById("fx-eq-bass-val").textContent = String(b);
  document.getElementById("fx-eq-mid-val").textContent = String(m);
  document.getElementById("fx-eq-treble-val").textContent = String(tr);
  n.eqBass.gain.setTargetAtTime(eqOn ? b : 0, t, 0.02);
  n.eqMid.gain.setTargetAtTime(eqOn ? m : 0, t, 0.02);
  n.eqTreble.gain.setTargetAtTime(eqOn ? tr : 0, t, 0.02);

  // Flanger
  const flOn = !bypassAll && document.getElementById("fx-flanger-on").checked;
  const flRate = Number(document.getElementById("fx-flanger-rate").value);
  const flDepth = Number(document.getElementById("fx-flanger-depth").value);
  document.getElementById("fx-flanger-rate-val").textContent = String(flRate);
  document.getElementById("fx-flanger-depth-val").textContent = String(flDepth);
  n.flLfo.frequency.setTargetAtTime(flRate, t, 0.02);
  n.flDepthGain.gain.setTargetAtTime(flOn ? (flDepth / 100) * 0.0035 : 0, t, 0.02);
  n.flWet.gain.setTargetAtTime(flOn ? 0.6 : 0, t, 0.02);

  // Tremolo
  const trOn = !bypassAll && document.getElementById("fx-trem-on").checked;
  const trRate = Number(document.getElementById("fx-trem-rate").value);
  const trDepth = Number(document.getElementById("fx-trem-depth").value);
  document.getElementById("fx-trem-rate-val").textContent = String(trRate);
  document.getElementById("fx-trem-depth-val").textContent = String(trDepth);
  n.tremLfo.frequency.setTargetAtTime(trRate, t, 0.02);
  n.tremDepth.gain.setTargetAtTime(trOn ? (trDepth / 100) * 0.45 : 0, t, 0.02);

  // Convolver IR Mix
  const irOn = !bypassAll && document.getElementById("fx-ir-on").checked && Boolean(n.convolver.buffer);
  n.irDry.gain.setTargetAtTime(irOn ? 0 : 1, t, 0.02);
  n.irWet.gain.setTargetAtTime(irOn ? 1 : 0, t, 0.02);

  // 7. Pitch Shifter (Drop Tuning dual-tap with directional slope & anti-phase cancellation)
  const pitchOn = !bypassAll && document.getElementById("fx-pitch-on")?.checked;
  const semi = Number(document.getElementById("fx-pitch-semi")?.value || 0);
  if (n.pitchDry) {
    const activePitch = Boolean(pitchOn && semi !== 0);
    const ratio = Math.pow(2, semi / 12);
    const rateHz = activePitch ? Math.abs(1 - ratio) * 12 : 0;
    const modSign = semi < 0 ? 1 : -1;
    n.pitchDry.gain.setTargetAtTime(activePitch ? 0 : 1, t, 0.02);
    n.pitchWet.gain.setTargetAtTime(activePitch ? 0.55 : 0, t, 0.02);
    n.pModA.gain.setTargetAtTime(modSign * 0.032, t, 0.02);
    n.pModB.gain.setTargetAtTime(-modSign * 0.032, t, 0.02);
    n.pLfoA.frequency.setTargetAtTime(rateHz, t, 0.02);
    n.pLfoB.frequency.setTargetAtTime(rateHz, t, 0.02);
  }

  // 8. Shimmer Reverb
  const shimOn = !bypassAll && document.getElementById("fx-shimmer-on")?.checked;
  const shimMix = Number(document.getElementById("fx-shimmer-mix")?.value || 40);
  const shimEl = document.getElementById("fx-shimmer-mix-val");
  if (shimEl) shimEl.textContent = String(shimMix);
  if (n.shimWet) n.shimWet.gain.setTargetAtTime(shimOn ? (shimMix / 100) * 0.65 : 0, t, 0.02);

  // 9. Ping-Pong Delay + Parallel Dry Blend
  const ppOn = !bypassAll && document.getElementById("fx-pp-on")?.checked;
  const ppMs = Number(document.getElementById("fx-pp-time")?.value || 360);
  const parDry = Number(document.getElementById("fx-parallel-dry")?.value || 0);
  const ppEl = document.getElementById("fx-pp-time-val");
  const parEl = document.getElementById("fx-parallel-dry-val");
  if (ppEl) ppEl.textContent = String(ppMs);
  if (parEl) parEl.textContent = String(parDry);
  if (n.ppDelayL) {
    n.ppDelayL.delayTime.setTargetAtTime(ppMs / 1000, t, 0.02);
    n.ppDelayR.delayTime.setTargetAtTime(ppMs / 1000, t, 0.02);
    n.ppWet.gain.setTargetAtTime(ppOn ? 0.48 : 0, t, 0.02);
    n.parallelDry.gain.setTargetAtTime(parDry / 100, t, 0.02);
  }

  // Master
  const master = Number(document.getElementById("fx-master-gain").value);
  document.getElementById("fx-master-val").textContent = String(master);
  n.master.gain.setTargetAtTime(master / 100, t, 0.02);
}

function hybridAutoWahLoop() {
  if (!hybrid.running || !hybrid.nodes.analyser) return;
  hybrid.nodes.analyser.getFloatTimeDomainData(hybrid.envBuf);
  let rms = 0;
  for (let i = 0; i < hybrid.envBuf.length; i++) rms += hybrid.envBuf[i] * hybrid.envBuf[i];
  rms = Math.sqrt(rms / hybrid.envBuf.length);

  // VU Meter update
  const db = rms > 0.00001 ? Math.max(-80, Math.round(20 * Math.log10(rms))) : -80;
  const pct = Math.max(0, Math.min(100, ((db + 65) / 65) * 100));
  const vuBar = document.getElementById("hybrid-vu-bar");
  const vuDb = document.getElementById("hybrid-vu-db");
  if (vuBar) vuBar.style.width = `${pct.toFixed(1)}%`;
  if (vuDb) vuDb.textContent = db <= -79 ? "-∞ dB" : `${db} dB`;

  // Noise Gate envelope
  if (hybrid.nodes.gateGain) {
    const gateOn = !document.getElementById("fx-bypass-all")?.checked && Boolean(document.getElementById("fx-gate-on")?.checked);
    const gateThresh = Number(document.getElementById("fx-gate-thresh")?.value || -55);
    const open = !gateOn || db >= gateThresh;
    hybrid.nodes.gateGain.gain.setTargetAtTime(open ? 1 : 0.02, hybrid.ctx.currentTime, open ? 0.008 : 0.05);
  }

  // Auto-Wah envelope
  if (document.getElementById("fx-wah-on").checked && document.getElementById("fx-wah-mode").value === "auto") {
    const sweepHz = Math.min(2300, 380 + rms * 9500);
    hybrid.nodes.wah.frequency.setTargetAtTime(sweepHz, hybrid.ctx.currentTime, 0.025);
  }
  hybrid.rafId = requestAnimationFrame(hybridAutoWahLoop);
}

async function loadIrIntoHybridConvolver(irId) {
  if (!irId || !hybrid.running || !hybrid.ctx || !hybrid.nodes.convolver) return;
  try {
    const res = await fetch(`/api/assets/irs/${encodeURIComponent(irId)}/download`);
    if (!res.ok) return;
    const arr = await res.arrayBuffer();
    const audioBuf = await hybrid.ctx.decodeAudioData(arr);
    hybrid.nodes.convolver.buffer = audioBuf;
    document.getElementById("fx-ir-on").checked = true;
    updateHybridParams();
    showToast("IR carregado ao vivo no Convolver do Rack Híbrido!");
  } catch (err) {
    showToast(`Erro ao carregar IR no Convolver: ${err.message}`);
  }
}

function playHybridTestChord() {
  if (!hybrid.running || !hybrid.ctx || !hybrid.nodes.inputBus) {
    showToast("Ligue o Rack Híbrido primeiro para testar o som.");
    return;
  }
  const ctx = hybrid.ctx;
  const now = ctx.currentTime;
  const freqs = [164.81, 246.94, 329.63, 392.0]; // Em guitar chord
  freqs.forEach((f, idx) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(f, now + idx * 0.035);
    g.gain.setValueAtTime(0.0001, now + idx * 0.035);
    g.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.035 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.035 + 1.35);
    osc.connect(g);
    g.connect(hybrid.nodes.inputBus);
    osc.start(now + idx * 0.035);
    osc.stop(now + idx * 0.035 + 1.4);
  });
  showToast("Acorde de teste enviado pelo Rack DSP!");
}

async function toggleHybridRack() {
  const btn = document.getElementById("btn-hybrid-toggle");
  const badge = document.getElementById("hybrid-status-badge");
  if (hybrid.running) {
    hybrid.running = false;
    if (hybrid.rafId) cancelAnimationFrame(hybrid.rafId);
    if (hybrid.stream) hybrid.stream.getTracks().forEach((t) => t.stop());
    if (hybrid.ctx) await hybrid.ctx.close();
    hybrid.ctx = null;
    hybrid.stream = null;
    hybrid.nodes = {};
    btn.textContent = "Ligar Rack Híbrido Ao Vivo";
    if (badge) badge.textContent = "RACK DESLIGADO";
    const vuBar = document.getElementById("hybrid-vu-bar");
    const vuDb = document.getElementById("hybrid-vu-db");
    if (vuBar) vuBar.style.width = "0%";
    if (vuDb) vuDb.textContent = "-∞ dB";
    showToast("Rack Híbrido DSP desligado.");
    return;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast("Captura de áudio bloqueada pelo navegador: acesse via http://localhost:8765 (ou HTTPS).");
    if (badge) badge.textContent = "ERRO: ABRA VIA LOCALHOST:8765 OU HTTPS";
    return;
  }

  try {
    const devId = document.getElementById("hybrid-audio-device")?.value;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: devId ? { exact: devId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    const usedTrack = stream.getAudioTracks()[0];
    const usedSettings = usedTrack?.getSettings?.() || {};
    await populateAudioInputs(usedSettings.deviceId || devId || "");

    const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "interactive" });
    if (ctx.state === "suspended") await ctx.resume();

    const src = ctx.createMediaStreamSource(stream);
    const inputBus = ctx.createGain();
    const gateGain = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;

    // 0. Overdrive WaveShaper + Tone
    const odShaper = ctx.createWaveShaper();
    odShaper.oversample = "2x";
    odShaper.curve = makeDriveCurve(35);
    const odToneFilter = ctx.createBiquadFilter();
    odToneFilter.type = "lowpass";
    odToneFilter.frequency.value = 2600;
    const odDry = ctx.createGain(); odDry.gain.value = 1;
    const odWet = ctx.createGain(); odWet.gain.value = 0;
    const odSum = ctx.createGain();

    const comp = ctx.createDynamicsCompressor();
    const wah = ctx.createBiquadFilter();
    wah.type = "bandpass";
    const wahDry = ctx.createGain(); wahDry.gain.value = 1;
    const wahWet = ctx.createGain(); wahWet.gain.value = 0;
    const wahSum = ctx.createGain();

    const eqBass = ctx.createBiquadFilter(); eqBass.type = "lowshelf"; eqBass.frequency.value = 120;
    const eqMid = ctx.createBiquadFilter(); eqMid.type = "peaking"; eqMid.frequency.value = 900; eqMid.Q.value = 1.2;
    const eqTreble = ctx.createBiquadFilter(); eqTreble.type = "highshelf"; eqTreble.frequency.value = 4000;

    // Flanger
    const flDelay = ctx.createDelay(0.05); flDelay.delayTime.value = 0.005;
    const flLfo = ctx.createOscillator(); flLfo.frequency.value = 0.4;
    const flDepthGain = ctx.createGain(); flDepthGain.gain.value = 0;
    const flWet = ctx.createGain(); flWet.gain.value = 0;
    const flSum = ctx.createGain();
    flLfo.connect(flDepthGain);
    flDepthGain.connect(flDelay.delayTime);
    flLfo.start();

    // Tremolo
    const tremGain = ctx.createGain(); tremGain.gain.value = 1.0;
    const tremLfo = ctx.createOscillator(); tremLfo.frequency.value = 4.5;
    const tremDepth = ctx.createGain(); tremDepth.gain.value = 0;
    tremLfo.connect(tremDepth);
    tremDepth.connect(tremGain.gain);
    tremLfo.start();

    // 7. Pitch Shifter (Drop Tuning dual-tap modulated delay)
    const pitchDry = ctx.createGain(); pitchDry.gain.value = 1;
    const pitchWet = ctx.createGain(); pitchWet.gain.value = 0;
    const pitchSum = ctx.createGain();
    const pDelayA = ctx.createDelay(0.15);
    const pDelayB = ctx.createDelay(0.15);
    const pLfoA = ctx.createOscillator(); pLfoA.type = "sawtooth"; pLfoA.frequency.value = 0;
    const pLfoB = ctx.createOscillator(); pLfoB.type = "sawtooth"; pLfoB.frequency.value = 0;
    const pModA = ctx.createGain(); pModA.gain.value = 0.032;
    const pModB = ctx.createGain(); pModB.gain.value = -0.032;
    pDelayA.delayTime.value = 0.045;
    pDelayB.delayTime.value = 0.045;
    pLfoA.connect(pModA); pModA.connect(pDelayA.delayTime);
    pLfoB.connect(pModB); pModB.connect(pDelayB.delayTime);
    pLfoA.start(); pLfoB.start();

    // 8. Shimmer Reverb (+12st resonant tail)
    const shimFilter = ctx.createBiquadFilter(); shimFilter.type = "bandpass"; shimFilter.frequency.value = 2600; shimFilter.Q.value = 1.4;
    const shimDelay1 = ctx.createDelay(0.5); shimDelay1.delayTime.value = 0.14;
    const shimDelay2 = ctx.createDelay(0.5); shimDelay2.delayTime.value = 0.23;
    const shimFb = ctx.createGain(); shimFb.gain.value = 0.58;
    const shimWet = ctx.createGain(); shimWet.gain.value = 0;

    // 9. Ping-Pong Stereo Delay + Blend Paralelo Limpo
    const ppDelayL = ctx.createDelay(1.2); ppDelayL.delayTime.value = 0.36;
    const ppDelayR = ctx.createDelay(1.2); ppDelayR.delayTime.value = 0.36;
    const ppPanL = ctx.createStereoPanner(); ppPanL.pan.value = -0.85;
    const ppPanR = ctx.createStereoPanner(); ppPanR.pan.value = 0.85;
    const ppFb = ctx.createGain(); ppFb.gain.value = 0.42;
    const ppWet = ctx.createGain(); ppWet.gain.value = 0;
    const parallelDry = ctx.createGain(); parallelDry.gain.value = 0;

    // Convolver IR + Master
    const convolver = ctx.createConvolver();
    const irDry = ctx.createGain(); irDry.gain.value = 1;
    const irWet = ctx.createGain(); irWet.gain.value = 0;
    const master = ctx.createGain(); master.gain.value = 0.8;

    // Roteamento da cadeia DSP + Paralelo
    src.connect(inputBus);
    inputBus.connect(analyser);
    inputBus.connect(gateGain);

    gateGain.connect(parallelDry);
    parallelDry.connect(master);

    gateGain.connect(pitchDry);
    gateGain.connect(pDelayA);
    gateGain.connect(pDelayB);
    pitchDry.connect(pitchSum);
    pDelayA.connect(pitchWet);
    pDelayB.connect(pitchWet);
    pitchWet.connect(pitchSum);

    // Overdrive
    pitchSum.connect(odDry);
    pitchSum.connect(odShaper);
    odShaper.connect(odToneFilter);
    odToneFilter.connect(odWet);
    odDry.connect(odSum);
    odWet.connect(odSum);

    // Compressor + Wah (dry/wet)
    odSum.connect(comp);
    comp.connect(wahDry);
    comp.connect(wah);
    wah.connect(wahWet);
    wahDry.connect(wahSum);
    wahWet.connect(wahSum);

    // EQ 3 Bandas
    wahSum.connect(eqBass);
    eqBass.connect(eqMid);
    eqMid.connect(eqTreble);

    // Flanger
    eqTreble.connect(flSum);
    eqTreble.connect(flDelay);
    flDelay.connect(flWet);
    flWet.connect(flSum);

    flSum.connect(tremGain);

    // Ping-Pong L/R
    tremGain.connect(ppDelayL);
    ppDelayL.connect(ppPanL);
    ppDelayL.connect(ppDelayR);
    ppDelayR.connect(ppPanR);
    ppDelayR.connect(ppFb);
    ppFb.connect(ppDelayL);
    ppPanL.connect(ppWet);
    ppPanR.connect(ppWet);
    ppWet.connect(master);

    // Shimmer
    tremGain.connect(shimFilter);
    shimFilter.connect(shimDelay1);
    shimDelay1.connect(shimDelay2);
    shimDelay2.connect(shimFb);
    shimFb.connect(shimDelay1);
    shimDelay2.connect(shimWet);
    shimWet.connect(master);

    tremGain.connect(irDry);
    tremGain.connect(convolver);
    convolver.connect(irWet);

    irDry.connect(master);
    irWet.connect(master);
    master.connect(ctx.destination);

    hybrid.ctx = ctx;
    hybrid.stream = stream;
    hybrid.envBuf = new Float32Array(analyser.fftSize);
    hybrid.nodes = {
      inputBus, gateGain, analyser,
      odShaper, odToneFilter, odDry, odWet,
      comp, wah, wahDry, wahWet, eqBass, eqMid, eqTreble,
      flLfo, flDepthGain, flWet, tremLfo, tremDepth,
      pitchDry, pitchWet, pLfoA, pLfoB, pModA, pModB,
      shimWet, ppDelayL, ppDelayR, ppWet, parallelDry,
      convolver, irDry, irWet, master,
    };
    hybrid.running = true;

    updateHybridParams();
    const selIr = document.getElementById("fx-ir-select")?.value;
    if (selIr) await loadIrIntoHybridConvolver(selIr);

    btn.textContent = "Desligar Rack Híbrido";
    if (badge) badge.textContent = `ATIVO (${ctx.sampleRate} Hz) • ${usedTrack?.label || "Entrada USB"}`;
    showToast("Rack Híbrido DSP ativo ao vivo! Use fone de ouvido.");
    hybridAutoWahLoop();
  } catch (err) {
    if (badge) badge.textContent = `ERRO AO LIGAR: ${err.message}`;
    showToast(`Erro ao ligar Rack Híbrido: ${err.message}`);
  }
}

async function handleGenerateFilterIr(e) {
  e.preventDefault();
  const payload = {
    preset_id: document.getElementById("ir-gen-preset").value,
    name: document.getElementById("ir-gen-name").value.trim(),
    target_slot: Number(document.getElementById("ir-gen-slot").value),
    bass_db: Number(document.getElementById("ig-bass").value),
    mid_db: Number(document.getElementById("ig-mid").value),
    mid_freq: Number(document.getElementById("ig-freq").value),
    treble_db: Number(document.getElementById("ig-treb").value),
  };
  const res = await fetch("/api/assets/irs/generate-filter", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (res.ok) {
    await loadImportedIrs();
    showToast(`IR de filtro "${data.ir.filename}" gerado (48kHz Mono) pronto para baixar ou ouvir ao vivo!`);
  } else {
    showToast(`Erro ao gerar IR: ${data.error}`);
  }
}

async function handleIrImportSubmit(e) {
  e.preventDefault();
  const fileInput = document.getElementById("ir-file-input");
  const file = fileInput.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const res = await fetch("/api/assets/irs/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          content_base64: reader.result,
          target_slot: Number(document.getElementById("ir-slot-select").value),
          notes: document.getElementById("ir-notes-input").value.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        fileInput.value = "";
        document.getElementById("ir-notes-input").value = "";
        await loadImportedIrs();
        showToast(`IR "${data.ir.name}" validado (${data.ir.sample_rate}Hz/${data.ir.bit_depth}-bit) e salvo no Slot ${data.ir.target_slot}!`);
      } else {
        showToast(`Erro no IR: ${data.error}`);
      }
    } catch (err) {
      showToast(`Erro ao importar IR: ${err.message}`);
    }
  };
  reader.readAsDataURL(file);
}


/* ==================== GRAVADOR USB .WAV 48kHz ==================== */
const recorderState = {
  recording: false,
  ctx: null,
  stream: null,
  node: null,
  chunks: [],
  totalSamples: 0,
  sampleRate: 48000,
  startedAt: 0,
  timerId: null,
};

function encodeWavFromFloat32(chunks, totalSamples, sampleRate) {
  const buffer = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + totalSamples * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, totalSamples * 2, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const s = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function drawRecorderWaveform(samples) {
  const canvas = document.getElementById("canvas-recorder");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = "#07090e";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(148,163,184,0.12)";
  ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
  if (!samples) return;
  ctx.strokeStyle = "#ef4444";
  ctx.lineWidth = 2;
  ctx.beginPath();
  const step = Math.max(1, Math.floor(samples.length / w));
  for (let x = 0; x < w; x++) {
    const v = samples[Math.min(samples.length - 1, x * step)] || 0;
    const y = h / 2 - v * (h * 0.45);
    if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

async function startUsbRecording() {
  try {
    const devId = document.getElementById("rec-audio-device")?.value;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: devId ? { exact: devId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(stream);
    const silent = ctx.createGain(); silent.gain.value = 0;

    recorderState.chunks = [];
    recorderState.totalSamples = 0;
    recorderState.sampleRate = ctx.sampleRate;
    recorderState.ctx = ctx;
    recorderState.stream = stream;
    recorderState.recording = true;
    recorderState.startedAt = Date.now();

    let proc = null;
    if (ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
      try {
        const workletCode = `
          class CbRecorderProcessor extends AudioWorkletProcessor {
            process(inputs) {
              const ch = inputs[0] && inputs[0][0];
              if (ch && ch.length) this.port.postMessage(new Float32Array(ch));
              return true;
            }
          }
          registerProcessor("cb-recorder-processor", CbRecorderProcessor);
        `;
        const blobUrl = URL.createObjectURL(new Blob([workletCode], { type: "application/javascript" }));
        try {
          await ctx.audioWorklet.addModule(blobUrl);
        } finally {
          URL.revokeObjectURL(blobUrl);
        }
        proc = new AudioWorkletNode(ctx, "cb-recorder-processor");
        proc.port.onmessage = (ev) => {
          if (!recorderState.recording || !ev.data) return;
          const chunk = ev.data;
          recorderState.chunks.push(chunk);
          recorderState.totalSamples += chunk.length;
          drawRecorderWaveform(chunk);
        };
      } catch (_) {
        proc = null;
      }
    }

    if (!proc) {
      proc = ctx.createScriptProcessor(4096, 1, 1);
      proc.onaudioprocess = (ev) => {
        if (!recorderState.recording) return;
        const input = ev.inputBuffer.getChannelData(0);
        recorderState.chunks.push(new Float32Array(input));
        recorderState.totalSamples += input.length;
        drawRecorderWaveform(input);
      };
    }

    recorderState.node = proc;
    src.connect(proc);
    proc.connect(silent);
    silent.connect(ctx.destination);

    document.getElementById("btn-rec-start").disabled = true;
    document.getElementById("btn-rec-stop").disabled = false;
    document.getElementById("rec-status-badge").textContent = "GRAVANDO (REC)";
    recorderState.timerId = setInterval(() => {
      const sec = Math.floor((Date.now() - recorderState.startedAt) / 1000);
      const mm = String(Math.floor(sec / 60)).padStart(2, "0");
      const ss = String(sec % 60).padStart(2, "0");
      document.getElementById("rec-timer").textContent = `${mm}:${ss}`;
    }, 250);
    showToast("Gravando áudio da Cube Baby!");
  } catch (err) {
    showToast(`Erro ao iniciar gravação: ${err.message}`);
  }
}

async function stopUsbRecording() {
  if (!recorderState.recording) return;
  recorderState.recording = false;
  clearInterval(recorderState.timerId);
  if (recorderState.node) recorderState.node.disconnect();
  if (recorderState.stream) recorderState.stream.getTracks().forEach((t) => t.stop());
  if (recorderState.ctx) await recorderState.ctx.close();

  document.getElementById("btn-rec-start").disabled = false;
  document.getElementById("btn-rec-stop").disabled = true;
  document.getElementById("rec-status-badge").textContent = "SALVANDO...";

  const wavBlob = encodeWavFromFloat32(recorderState.chunks, recorderState.totalSamples, recorderState.sampleRate);
  const reader = new FileReader();
  reader.onload = async () => {
    const title = document.getElementById("rec-title-input")?.value.trim() || "Take Guitarra";
    const summary = document.getElementById("current-patch-summary")?.textContent || "";
    const res = await fetch("/api/recordings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        content_base64: reader.result,
        source_mode: "cube_baby_usb",
        preset_summary: summary,
      }),
    });
    document.getElementById("rec-status-badge").textContent = "PRONTO";
    if (res.ok) {
      await loadRecordingsList();
      showToast("Gravação .WAV salva com sucesso!");
    } else {
      showToast("Erro ao salvar gravação .WAV.");
    }
  };
  reader.readAsDataURL(wavBlob);
}

async function loadRecordingsList() {
  const box = document.getElementById("recordings-list");
  if (!box) return;
  const res = await fetch("/api/recordings");
  if (!res.ok) return;
  const data = await res.json();
  const items = data.recordings || [];
  if (!items.length) {
    box.innerHTML = `<div class="engineer-output empty-state">Nenhuma gravação salva ainda. Clique em Iniciar Gravação (REC) para capturar da Cube Baby.</div>`;
    return;
  }
  box.innerHTML = items
    .map(
      (r) => `
      <div class="preset-card" style="margin-bottom:10px">
        <div>
          <strong>${escapeHtml(r.title)}</strong> <span class="mono-tag">${r.duration_sec}s • ${r.sample_rate}Hz</span>
          <div class="hint">${escapeHtml(r.preset_summary || r.filename)}</div>
          <audio controls src="/api/recordings/${encodeURIComponent(r.id)}/download" style="width:100%;margin-top:8px;height:34px"></audio>
        </div>
        <div class="preset-card-actions">
          <a class="btn btn-primary btn-sm" style="text-decoration:none" href="/api/recordings/${encodeURIComponent(r.id)}/download" download="${escapeHtml(r.filename)}">Baixar .WAV</a>
          <button class="btn btn-danger btn-sm" data-del-rec="${escapeHtml(r.id)}">Excluir</button>
        </div>
      </div>
    `
    )
    .join("");

  box.querySelectorAll("[data-del-rec]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Excluir esta gravação? O arquivo .WAV será apagado.")) return;
      await fetch(`/api/recordings/${btn.dataset.delRec}`, { method: "DELETE" });
      await loadRecordingsList();
      showToast("Gravação removida.");
    });
  });
}

/* ==================== NEURAL AMP MODELER (.NAM) & VST3 BRIDGE ==================== */
async function handleNamImport(e) {
  e.preventDefault();
  const f = document.getElementById("nam-file-input")?.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = async () => {
    const res = await fetch("/api/plugins/nam/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: f.name, content_base64: reader.result }),
    });
    const data = await res.json();
    const box = document.getElementById("nam-result-box");
    box.classList.remove("empty-state");
    if (!res.ok) {
      box.innerHTML = `<div class="notice-box notice-warn">${escapeHtml(data.error)}</div>`;
      return;
    }
    const m = data.nam.metadata;
    box.innerHTML = `
      <div class="report-block">
        <h4>Modelo .NAM Lido: ${escapeHtml(m.name)}</h4>
        <p><strong>Arquitetura:</strong> <code>${escapeHtml(data.nam.architecture)}</code> (${data.nam.sample_rate} Hz • ${data.nam.weights_count} pesos) • <strong>Autor:</strong> ${escapeHtml(m.modeled_by)}</p>
        <p><strong>Equipamento:</strong> ${escapeHtml(m.gear_make)} ${escapeHtml(m.gear_model)} (${escapeHtml(m.tone_type || data.tone_type)})</p>
        <p><strong>Tradução p/ Cube Baby:</strong> <code>${escapeHtml(data.mapped_preamp)}</code> + <code>${escapeHtml(data.mapped_ir)}</code></p>
        <div class="notice-box notice-info" style="margin-top:8px">${escapeHtml(data.honesty_note)}</div>
        <div class="report-actions" style="margin-top:8px">
          <button type="button" id="btn-nam-apply" class="btn btn-ghost btn-sm">Aplicar Equivalente no Simulador</button>
          <button type="button" id="btn-nam-flash" class="btn btn-primary btn-sm">Gravar Equivalente na Cube Baby</button>
        </div>
      </div>
    `;
    document.getElementById("btn-nam-apply").addEventListener("click", () => {
      applyPatchToPedal(data.patch);
      switchTab("studio");
      showToast(`Tradução de "${m.name}" aplicada!`);
    });
    document.getElementById("btn-nam-flash").addEventListener("click", async () => {
      applyPatchToPedal(data.patch);
      await writeCurrentPatchToCubeBaby();
    });
  };
  reader.readAsDataURL(f);
}

async function scanPluginsOnPc() {
  const res = await fetch("/api/plugins/scan");
  if (!res.ok) return;
  const data = await res.json();
  const el = document.getElementById("vst-scan-text");
  const list = (data.plugins || []).map((p) => `${p.name} (${p.kind})`).join(" • ");
  el.innerHTML = `<strong>NAM instalado:</strong> ${data.nam_installed ? "Sim" : "Não encontrado nas pastas padrão"}<br/><strong>Plugins/Apps encontrados:</strong> ${escapeHtml(list || "Nenhum VST3 encontrado nas pastas padrão")}<br/><span class="hint">${escapeHtml(data.workflow_tip)}</span>`;
}

/* ==================== BIBLIOTECA ONLINE & COMPARTILHAMENTO CB1 ==================== */
async function loadCommunityConfig() {
  const res = await fetch("/api/community/config");
  if (!res.ok) return;
  const data = await res.json();
  state.communityConfig = data;
  const feedBox = document.getElementById("community-feed-list");
  if (!feedBox) return;
  const feed = data.feed || [];
  if (!feed.length) {
    feedBox.innerHTML = `<div class="hint">Nenhum preset online postado ou importado ainda. Use "Código CB1" ou "Postar Online" nos presets abaixo!</div>`;
    return;
  }
  feedBox.innerHTML = `
    <table class="audit-table" style="margin-top:10px">
      <thead><tr><th>Preset Online</th><th>Autor</th><th>Link Gist / Ação</th></tr></thead>
      <tbody>
        ${feed
          .map((f) => {
            const safeUrl = safeExternalUrl(f.html_url);
            return `<tr><td><strong>${escapeHtml(f.song_name)}</strong> (${escapeHtml(f.artist)})</td><td>${escapeHtml(f.author)}</td><td>${safeUrl ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent-cyan)">Abrir Gist</a>` : ""} <button class="btn btn-ghost btn-sm" data-load-code="${escapeHtml(f.share_code || "")}">Carregar</button></td></tr>`;
          })
          .join("")}
      </tbody>
    </table>
  `;
  feedBox.querySelectorAll("[data-load-code]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const code = btn.dataset.loadCode;
      if (!code) return;
      document.getElementById("community-fetch-input").value = code;
      await fetchFromCommunity();
    });
  });
}

async function fetchFromCommunity() {
  const src = document.getElementById("community-fetch-input")?.value.trim();
  if (!src) return;
  const res = await fetch("/api/community/fetch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source: src }),
  });
  const data = await res.json();
  if (res.ok && data.preset) {
    await fetch("/api/presets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data.preset),
    });
    applyPatchToPedal(data.preset.patch);
    await Promise.all([loadPresets(), loadCommunityConfig()]);
    showToast(`Preset "${data.preset.song_name}" importado da Biblioteca Online e aplicado!`);
  } else {
    showToast(`Erro ao importar: ${data.error || "fonte inválida"}`);
  }
}


/* ==================== 4 CENAS POR PRESET + TAP TEMPO BPM ==================== */
const sceneBank = [null, null, null, null];
let activeSceneIdx = 0;
const tapHistory = [];

async function activateScene(idx) {
  activeSceneIdx = idx;
  document.querySelectorAll(".scene-btn").forEach((b, i) => b.classList.toggle("active", i === idx));
  if (!sceneBank[idx]) {
    sceneBank[idx] = { ...state.patch };
    showToast(`Cena ${idx + 1} inicializada com o timbre atual.`);
    return;
  }
  const target = sceneBank[idx];
  applyPatchToPedal(target);
  if (state.usbLiveSync) {
    for (const k of ["type_slot", "gain", "tone", "mod", "delay_time", "delay_fb", "delay_mix", "reverb", "ir_cab_slot", "volume"]) {
      pushLiveParamIfEnabled(k, target[k]);
    }
  }
  showToast(`Cena ${idx + 1} ativada${state.usbLiveSync ? " (enviada via USB Live Sync)" : ""}!`);
}

function handleTapTempo() {
  const now = performance.now();
  if (tapHistory.length && now - tapHistory[tapHistory.length - 1] > 2200) {
    tapHistory.length = 0;
  }
  tapHistory.push(now);
  if (tapHistory.length > 5) tapHistory.shift();
  if (tapHistory.length < 2) {
    showToast("Continue clicando no ritmo para calcular o BPM...");
    return;
  }
  let sum = 0;
  for (let i = 1; i < tapHistory.length; i++) sum += tapHistory[i] - tapHistory[i - 1];
  const avgMs = sum / (tapHistory.length - 1);
  const bpm = Math.max(40, Math.min(240, Math.round(60000 / avgMs)));
  document.getElementById("tap-bpm-readout").textContent = `${bpm} BPM`;

  // Mapeia ~100ms..900ms para o knob TIME (0..100%) da Cube Baby
  const clampedMs = Math.max(100, Math.min(900, avgMs));
  const timePct = Math.round(((clampedMs - 100) / 800) * 100);
  state.patch.delay_time = timePct;
  if (state.patch.delay_mix === 0) state.patch.delay_mix = 24;
  syncUIWithPatch();
  pushLiveParamIfEnabled("delay_time", state.patch.delay_time);
  pushLiveParamIfEnabled("delay_mix", state.patch.delay_mix);
}


/* ==================== TEMA CLARO / ESCURO ==================== */
function applyTheme(theme) {
  const chosen = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", chosen);
  localStorage.setItem("cubebaby_theme", chosen);
  const icon = document.getElementById("theme-icon");
  const label = document.getElementById("theme-label");
  if (icon && label) {
    if (chosen === "light") {
      icon.textContent = "☾";
      label.textContent = "Dark";
    } else {
      icon.textContent = "☀";
      label.textContent = "Light";
    }
  }
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "dark";
  applyTheme(current === "dark" ? "light" : "dark");
}

function bindEvents() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab, btn.dataset.sub || null));
  });

  const shell = document.getElementById("app-shell");
  if (shell && localStorage.getItem("cubebaby_sidebar_collapsed") === "1") {
    shell.classList.add("sidebar-collapsed");
  }
  document.getElementById("btn-sidebar-toggle")?.addEventListener("click", () => {
    if (!shell) return;
    const collapsed = shell.classList.toggle("sidebar-collapsed");
    localStorage.setItem("cubebaby_sidebar_collapsed", collapsed ? "1" : "0");
  });
  document.getElementById("btn-mobile-menu")?.addEventListener("click", () => {
    shell?.classList.toggle("sidebar-mobile-open");
  });

  document.getElementById("btn-theme-toggle")?.addEventListener("click", toggleTheme);
  document.getElementById("usb-pill")?.addEventListener("click", () => checkCubeBabyUsb(true));
  document.getElementById("ai-pill")?.addEventListener("click", openAiModal);
  document.getElementById("btn-open-ai-config")?.addEventListener("click", openAiModal);
  document.getElementById("btn-close-ai-modal")?.addEventListener("click", closeAiModal);
  document.getElementById("btn-cancel-ai-modal")?.addEventListener("click", closeAiModal);
  document.getElementById("ai-modal-form")?.addEventListener("submit", saveAiConfigFromModal);
  document.getElementById("btn-test-ai")?.addEventListener("click", testCloudAiConnection);
  document.getElementById("ai-provider")?.addEventListener("change", (e) => {
    const prov = e.target.value;
    const p = state.aiConfig?.providers?.[prov];
    if (p) {
      const m = document.getElementById("ai-model");
      const b = document.getElementById("ai-base-url");
      if (m) m.value = p.default_model;
      if (b) b.value = p.base_url;
    }
  });
  document.getElementById("btn-rescan-usb").addEventListener("click", () => { checkCubeBabyUsb(true); loadMidiPorts(); });
  document.getElementById("btn-refresh-midi").addEventListener("click", async () => { await loadMidiPorts(); showToast("Portas MIDI atualizadas."); });
  document.getElementById("btn-run-midi-probe").addEventListener("click", runMidiProbe);
  document.getElementById("btn-copy-midi-report").addEventListener("click", async () => {
    if (!lastMidiDiagnosticText) { showToast("Execute a leitura segura primeiro."); return; }
    try { await navigator.clipboard.writeText(lastMidiDiagnosticText); showToast("Relatório MIDI copiado!"); }
    catch (_) { showToast("Selecione e copie o texto manualmente."); }
  });

  document.getElementById("select-preamp").addEventListener("change", (e) => {
    state.patch.type_slot = Number(e.target.value);
    syncUIWithPatch();
    pushLiveParamIfEnabled("type_slot", state.patch.type_slot);
  });

  document.getElementById("select-ir").addEventListener("change", (e) => {
    state.patch.ir_cab_slot = Number(e.target.value);
    syncUIWithPatch();
    pushLiveParamIfEnabled("ir_cab_slot", state.patch.ir_cab_slot);
  });

  document.getElementById("target-slot-select").addEventListener("change", (e) => {
    state.targetSlot = e.target.value;
    refreshLivePhysicalInstructions();
  });

  document.querySelectorAll(".footswitch").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.switch;
      patchHistory.lastAt = 0;
      recordHistory();
      state.patch[key] = !state.patch[key];
      syncUIWithPatch();
      pushLiveParamIfEnabled(key, state.patch[key]);
    });
  });

  document.getElementById("btn-reset-pedal")?.addEventListener("click", () => {
    applyPatchToPedal({
      type_slot: 1,
      gain: 20,
      tone: 50,
      mod: 50,
      delay_time: 40,
      delay_fb: 20,
      delay_mix: 0,
      reverb: 20,
      ir_cab_slot: 3,
      volume: 70,
      footswitch_c_preamp: true,
      footswitch_b_mod_delay: true,
      footswitch_a_reverb_ir: true,
    });
    showToast("Pedaleira resetada para base Clean.");
  });

  document.getElementById("toggle-usb-live-sync").addEventListener("change", (e) => {
    state.usbLiveSync = e.target.checked;
    showToast(state.usbLiveSync ? "USB Live Sync ATIVO: seus ajustes vão em tempo real para a Cube Baby!" : "USB Live Sync desativado.");
  });
  ["cb-amp-drive", "cb-modulation", "cb-delay", "cb-reverb", "cb-ir-cab"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", compileCustomPedalboardPreview);
  });
  ["ft-gain", "ft-tone", "ft-amb", "ft-vol"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", compileCustomPedalboardPreview);
  });
  document.getElementById("btn-custom-apply")?.addEventListener("click", () => {
    if (!state.customCompiled) return;
    applyPatchToPedal(state.customCompiled.patch);
    switchTab("studio");
    showToast("Pedaleira personalizada aplicada no simulador!");
  });
  document.getElementById("btn-custom-save-lib")?.addEventListener("click", () => {
    if (!state.customCompiled) return;
    openPresetModal({
      song_name: "Meu Timbre Custom",
      artist: "Personalizado",
      section: "Pedaleira Custom",
      tone_type: state.customCompiled.tone_type,
      notes: state.customCompiled.summary,
      patch: state.customCompiled.patch,
      source: "custom_pedalboard",
    });
  });
  document.getElementById("btn-custom-flash-usb")?.addEventListener("click", async () => {
    if (!state.customCompiled) return;
    applyPatchToPedal(state.customCompiled.patch);
    await writeCurrentPatchToCubeBaby();
  });
  document.getElementById("btn-bank-read-all")?.addEventListener("click", readFullBankFromCubeBaby);
  document.getElementById("btn-bank-write-all")?.addEventListener("click", writeFullBankToCubeBaby);
  document.getElementById("btn-bank-backup-json")?.addEventListener("click", backupBankToJsonFile);
  document.getElementById("input-bank-restore-json")?.addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      if (parsed.slots?.A && parsed.slots?.B && parsed.slots?.C) {
        state.bankSlots = { A: parsed.slots.A, B: parsed.slots.B, C: parsed.slots.C };
        renderBankSlotsGrid();
        showToast("Backup A/B/C restaurado! Clique em Gravar Banco Completo para enviar à Cube Baby.");
      } else { showToast("Arquivo JSON não é um backup válido de Banco A/B/C."); }
    } catch (err) { showToast(`Erro ao ler backup: ${err.message}`); }
    finally { e.target.value = ""; }
  });
  document.getElementById("btn-ab-compare")?.addEventListener("click", toggleAbCompare);
  document.querySelectorAll(".scene-btn").forEach((btn) => {
    btn.addEventListener("click", () => activateScene(Number(btn.dataset.scene)));
  });
  document.getElementById("btn-save-scene")?.addEventListener("click", () => {
    sceneBank[activeSceneIdx] = { ...state.patch };
    showToast(`Estado atual gravado na Cena ${activeSceneIdx + 1}!`);
  });
  document.getElementById("btn-tap-tempo")?.addEventListener("click", handleTapTempo);
  document.getElementById("btn-tuner-toggle")?.addEventListener("click", toggleTunerAudio);
  document.getElementById("tuner-tuning-select")?.addEventListener("change", renderTunerStringButtons);
  document.getElementById("tuner-sensitivity")?.addEventListener("input", (e) => {
    tuner.sensitivity = Number(e.target.value);
    document.getElementById("tuner-sens-val").textContent = String(tuner.sensitivity);
  });
  document.getElementById("btn-monitor-toggle")?.addEventListener("click", toggleLiveMonitor);
  document.getElementById("btn-monitor-quick")?.addEventListener("click", toggleLiveMonitor);
  document.getElementById("btn-mon-ir-clear")?.addEventListener("click", clearMonitorIr);
  document.getElementById("mon-volume")?.addEventListener("input", updateMonitorVolume);
  document.getElementById("btn-t3k-search")?.addEventListener("click", () => {
    const q = (document.getElementById("t3k-search-input")?.value || "").trim();
    const baseLink = document.querySelector(".t3k-panel a[target='_blank']")?.href || "";
    if (!baseLink) return;
    const target = q ? `${baseLink}?q=${encodeURIComponent(q)}` : baseLink;
    window.open(target, "_blank", "noopener");
  });
  document.getElementById("t3k-search-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      document.getElementById("btn-t3k-search")?.click();
    }
  });
  document.querySelectorAll("[data-t3k-url]").forEach((btn) => {
    btn.addEventListener("click", () => window.open(btn.dataset.t3kUrl, "_blank", "noopener"));
  });
  document.getElementById("t3k-import-form")?.addEventListener("submit", handleTone3000Import);
  const savedMonVol = localStorage.getItem("cubebaby_mon_vol");
  if (savedMonVol !== null && document.getElementById("mon-volume")) {
    document.getElementById("mon-volume").value = savedMonVol;
    updateMonitorVolume();
  }
  document.getElementById("btn-mon-refresh")?.addEventListener("click", async () => {
    await populateAudioInputs();
    showToast("Entradas e saídas de áudio atualizadas!");
  });
  ["mon-input-device", "mon-output-1", "mon-output-2"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", async () => {
      if (id === "mon-output-1") localStorage.setItem("cubebaby_mon_out1", document.getElementById(id).value);
      if (id === "mon-output-2") localStorage.setItem("cubebaby_mon_out2", document.getElementById(id).value);
      if (liveMonitor.running) {
        await startLiveMonitor();
      }
    });
  });
  document.getElementById("chat-form")?.addEventListener("submit", handleChatSubmit);
  document.getElementById("btn-chat-clear")?.addEventListener("click", () => {
    chatHistory.length = 0;
    document.getElementById("chat-messages-box").innerHTML = `<div class="chat-bubble assistant"><strong>Engenheiro Gemini:</strong> Conversa limpa! Como posso ajudar com o seu timbre na Cube Baby?</div>`;
  });
  document.querySelectorAll("[data-chat-q]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("chat-input").value = btn.dataset.chatQ;
      document.getElementById("chat-form").requestSubmit();
    });
  });
  document.getElementById("ir-import-form")?.addEventListener("submit", handleIrImportSubmit);
  document.getElementById("ir-gen-form")?.addEventListener("submit", handleGenerateFilterIr);
  document.getElementById("ir-gen-preset")?.addEventListener("change", (e) => {
    if (e.target.value) document.getElementById("ir-gen-name").value = `${e.target.value}_cubebaby`;
  });
  [["ig-bass","ig-bass-v"],["ig-mid","ig-mid-v"],["ig-freq","ig-freq-v"],["ig-treb","ig-treb-v"]].forEach(([id, vId]) => {
    document.getElementById(id)?.addEventListener("input", (e) => { document.getElementById(vId).textContent = e.target.value; });
  });
  document.getElementById("btn-hybrid-toggle")?.addEventListener("click", toggleHybridRack);
  document.getElementById("btn-hybrid-test-tone")?.addEventListener("click", playHybridTestChord);
  document.getElementById("btn-hybrid-refresh-audio")?.addEventListener("click", async () => {
    await populateAudioInputs();
    showToast("Lista de entradas de áudio atualizada!");
  });
  document.getElementById("hybrid-audio-device")?.addEventListener("change", async () => {
    if (hybrid.running) {
      await toggleHybridRack();
      await toggleHybridRack();
    }
  });
  navigator.mediaDevices?.addEventListener?.("devicechange", () => populateAudioInputs());
  document.getElementById("btn-rec-start")?.addEventListener("click", startUsbRecording);
  document.getElementById("btn-rec-stop")?.addEventListener("click", stopUsbRecording);
  document.getElementById("nam-import-form")?.addEventListener("submit", handleNamImport);
  document.getElementById("btn-scan-plugins")?.addEventListener("click", scanPluginsOnPc);
  document.getElementById("btn-community-fetch")?.addEventListener("click", fetchFromCommunity);
  document.getElementById("btn-share-current-code")?.addEventListener("click", async () => {
    const summary = document.getElementById("current-patch-summary")?.textContent || "Preset CubeBaby";
    const res = await fetch("/api/community/share-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ song_name: summary, artist: "Compartilhado", section: "Geral", tone_type: "overdrive", patch: state.patch }),
    });
    const data = await res.json();
    if (res.ok && data.share_code) {
      const box = document.getElementById("community-share-output");
      box.classList.remove("hidden");
      box.innerHTML = `<strong>Código CB1 do Pedal Atual:</strong><br/><code>${escapeHtml(data.share_code)}</code>`;
      try { await navigator.clipboard.writeText(data.share_code); showToast("Código CB1 copiado!"); } catch (_) {}
    }
  });
  document.getElementById("btn-open-community-cfg")?.addEventListener("click", () => {
    const cfg = state.communityConfig || {};
    document.getElementById("comm-author").value = cfg.author || "Guitarrista CubeBaby";
    document.getElementById("comm-token").value = "";
    document.getElementById("comm-token-hint").textContent = cfg.token_masked ? `(atual: ${cfg.token_masked})` : "(não configurado)";
    document.getElementById("community-modal").classList.remove("hidden");
  });
  document.getElementById("btn-close-community-modal")?.addEventListener("click", () => document.getElementById("community-modal").classList.add("hidden"));
  document.getElementById("btn-cancel-community-modal")?.addEventListener("click", () => document.getElementById("community-modal").classList.add("hidden"));
  document.getElementById("community-modal-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = { author: document.getElementById("comm-author").value.trim() };
    const tok = document.getElementById("comm-token").value.trim();
    if (tok !== "") payload.github_token = tok;
    const res = await fetch("/api/community/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    if (res.ok) {
      await loadCommunityConfig();
      document.getElementById("community-modal").classList.add("hidden");
      showToast("Configuração da Biblioteca Online salva!");
    }
  });
  ["fx-bypass-all","fx-od-on","fx-od-drive","fx-od-tone","fx-gate-on","fx-gate-thresh","fx-wah-on","fx-wah-mode","fx-wah-freq","fx-wah-q","fx-comp-on","fx-comp-thresh","fx-comp-ratio","fx-eq-on","fx-eq-bass","fx-eq-mid","fx-eq-treble","fx-flanger-on","fx-flanger-rate","fx-flanger-depth","fx-trem-on","fx-trem-rate","fx-trem-depth","fx-pitch-on","fx-pitch-semi","fx-shimmer-on","fx-shimmer-mix","fx-pp-on","fx-pp-time","fx-parallel-dry","fx-ir-on","fx-master-gain"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", updateHybridParams);
    document.getElementById(id)?.addEventListener("change", updateHybridParams);
  });
  document.getElementById("fx-ir-select")?.addEventListener("change", (e) => loadIrIntoHybridConvolver(e.target.value));
  document.getElementById("input-import-pack-json")?.addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const json = JSON.parse(await f.text());
      const res = await fetch("/api/presets/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) });
      const data = await res.json();
      if (res.ok) { await loadPresets(); showToast(`${data.count} preset(s) importado(s) do pacote JSON!`); }
      else { showToast(`Erro: ${data.error}`); }
    } catch (err) { showToast(`JSON inválido: ${err.message}`); }
    finally { e.target.value = ""; }
  });
  document.getElementById("ctx-guitar-model")?.addEventListener("change", (e) => autoSyncGuitarPickup(e.target.value));
  document.getElementById("cb-guitar-mirror")?.addEventListener("change", (e) => autoSyncGuitarPickup(e.target.value));
  document.getElementById("cb-amp-override")?.addEventListener("change", compileCustomPedalboardPreview);
  document.getElementById("cb-extra-pedalboard")?.addEventListener("change", async (e) => {
    const ep = state.pedalboardCatalog?.extra_pedalboards?.find((x) => x.id === e.target.value);
    if (!ep) return;
    document.getElementById("cb-amp-override").value = "";
    document.getElementById("cb-amp-drive").value = ep.selection.amp_drive;
    document.getElementById("cb-modulation").value = ep.selection.modulation;
    document.getElementById("cb-delay").value = ep.selection.delay;
    document.getElementById("cb-reverb").value = ep.selection.reverb;
    document.getElementById("cb-ir-cab").value = String(ep.selection.ir_cab_slot);
    await compileCustomPedalboardPreview();
    showToast(`Pedaleira extra "${ep.name}" carregada!`);
  });
  document.getElementById("btn-write-usb-pedal").addEventListener("click", writeCurrentPatchToCubeBaby);
  document.getElementById("btn-read-usb-pedal").addEventListener("click", readSlotFromCubeBaby);
  document.getElementById("btn-save-current-pedal").addEventListener("click", () => {
    openPresetModal({ patch: { ...state.patch } }, false);
  });

  document.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const q = document.getElementById("engineer-query");
      const f = document.getElementById("engineer-form");
      if (q && f) { q.value = chip.dataset.prompt; f.requestSubmit(); }
    });
  });

  document.getElementById("engineer-form")?.addEventListener("submit", handleEngineerSubmit);
  let _libSearchTimer = null;
  document.getElementById("lib-search").addEventListener("input", () => {
    clearTimeout(_libSearchTimer);
    _libSearchTimer = setTimeout(loadPresets, 250);
  });
  document.getElementById("lib-tone-filter").addEventListener("change", loadPresets);
  document.getElementById("btn-export-all").addEventListener("click", () => {
    downloadJson("/api/presets/export", "cubebaby_studio_presets.json");
  });

  document.getElementById("input-import-json").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const res = await fetch("/api/presets/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(json),
      });
      const data = await res.json();
      if (res.ok) {
        await loadPresets();
        showToast(`${data.count} preset(s) importado(s) com sucesso.`);
      } else {
        showToast(`Erro na importação: ${data.error}`);
      }
    } catch (err) {
      showToast(`Arquivo JSON inválido: ${err.message}`);
    } finally {
      e.target.value = "";
    }
  });

  document.getElementById("btn-close-modal").addEventListener("click", closePresetModal);
  document.getElementById("btn-cancel-modal").addEventListener("click", closePresetModal);
  document.getElementById("preset-modal-form").addEventListener("submit", handlePresetModalSubmit);

  // Modo 100% Offline
  document.getElementById("btn-offline-toggle")?.addEventListener("click", () => {
    const next = !isOfflineMode();
    localStorage.setItem("cubebaby_offline_mode", next ? "1" : "0");
    applyOfflineModeUI();
    showToast(next ? "Modo 100% Offline ativado (nenhuma chamada externa será feita)." : "Modo Online reativado.");
  });

  // Modal Configurar IA Online
  const aiModal = document.getElementById("ai-modal");
  const aiProvSel = document.getElementById("ai-provider-select");
  const aiModelInp = document.getElementById("ai-model-input");
  const aiKeyInp = document.getElementById("ai-key-input");
  const aiKeyHint = document.getElementById("ai-key-hint");
  const aiBaseInp = document.getElementById("ai-baseurl-input");
  const aiNotice = document.getElementById("ai-privacy-notice");
  const aiTestOut = document.getElementById("ai-test-result");
  let cachedAiProviders = null;

  const updateAiPrivacyNotice = () => {
    if (!aiNotice || !aiProvSel) return;
    aiNotice.classList.toggle("hidden", aiProvSel.value !== "free_ai");
  };

  async function openAiModal() {
    if (!aiModal) return;
    aiModal.classList.remove("hidden");
    if (aiTestOut) aiTestOut.textContent = "";
    try {
      const res = await fetch("/api/ai/config");
      if (res.ok) {
        const cfg = await res.json();
        cachedAiProviders = cfg.providers || null;
        if (aiProvSel && cfg.provider) aiProvSel.value = cfg.provider;
        if (aiModelInp) aiModelInp.value = cfg.model || "";
        if (aiBaseInp) aiBaseInp.value = cfg.base_url || "";
        if (aiKeyInp) aiKeyInp.value = "";
        if (aiKeyHint) aiKeyHint.textContent = cfg.api_key_masked ? `(atual: ${cfg.api_key_masked})` : "(nenhuma salva)";
        updateAiPrivacyNotice();
      }
    } catch (_) {}
  }

  aiProvSel?.addEventListener("change", () => {
    updateAiPrivacyNotice();
    const p = cachedAiProviders?.[aiProvSel.value];
    if (p) {
      if (aiModelInp) aiModelInp.value = p.default_model || "";
      if (aiBaseInp) aiBaseInp.value = p.base_url || "";
    }
  });
  document.getElementById("btn-ai-config-open")?.addEventListener("click", openAiModal);
  document.getElementById("btn-close-ai-modal")?.addEventListener("click", () => aiModal?.classList.add("hidden"));
  document.getElementById("btn-cancel-ai-modal")?.addEventListener("click", () => aiModal?.classList.add("hidden"));

  document.getElementById("ai-modal-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      provider: aiProvSel?.value || "free_ai",
      model: aiModelInp?.value.trim() || undefined,
      base_url: aiBaseInp?.value.trim() || undefined,
    };
    const k = aiKeyInp?.value.trim();
    if (k) payload.api_key = k;
    const res = await fetch("/api/ai/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (res.ok) {
      aiModal?.classList.add("hidden");
      showToast(`IA configurada: ${data.provider_label || data.provider}`);
    } else {
      if (aiTestOut) aiTestOut.textContent = `Erro: ${data.error || "Falha ao salvar."}`;
    }
  });

  document.getElementById("btn-test-ai")?.addEventListener("click", async () => {
    if (isOfflineMode()) {
      if (aiTestOut) aiTestOut.textContent = "Desative o Modo 100% Offline para testar a IA Online.";
      return;
    }
    if (aiTestOut) aiTestOut.textContent = "Testando conexão...";
    const res = await fetch("/api/ai/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const data = await res.json();
    if (aiTestOut) {
      aiTestOut.textContent = data.ok ? `OK (${data.model}, ${data.latency_ms} ms)` : `Falha: ${data.error || "Verifique chave/rede."}`;
    }
  });

  // Modal de PIN para acesso Wi-Fi (--lan)
  document.getElementById("lan-pin-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pin = document.getElementById("lan-pin-input")?.value.trim() || "";
    const errEl = document.getElementById("lan-pin-error");
    const res = await fetch("/api/auth/pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    });
    if (res.ok) {
      document.getElementById("lan-pin-modal")?.classList.add("hidden");
      if (errEl) errEl.textContent = "";
      showToast("Acesso Wi-Fi liberado!");
      window.location.reload();
    } else {
      if (errEl) errEl.textContent = "PIN incorreto. Confira o terminal do PC.";
    }
  });
}

window.addEventListener("DOMContentLoaded", async () => {
  applyTheme(localStorage.getItem("cubebaby_theme") || "dark");
  applyOfflineModeUI();
  bindEvents();
  initV18Features();
  initTu3LedBar();
  renderTunerStringButtons();
  populateAudioInputs();
  drawWaveformCanvas(null, 0);
  drawStringsCanvas(0);
  drawRecorderWaveform(null);
  await loadHardwareManifest();
  await Promise.all([checkCubeBabyUsb(false), loadMidiPorts(), loadFamousPacks(), loadImportedIrs(), loadRecordingsList(), loadCommunityConfig(), loadPresets()]);
  setInterval(() => checkCubeBabyUsb(false), 5000);
});


/* ==================== v18: SUB-TABS, RACK PRESETS, LOOPER, BACKING TRACK, METRONOME, STAGE & WEB MIDI ==================== */
function bindSubTabs() {
  document.querySelectorAll(".subtab-bar").forEach((bar) => {
    const parent = bar.parentElement;
    bar.querySelectorAll(".subtab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        bar.querySelectorAll(".subtab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const targetId = btn.dataset.subtarget;
        parent.querySelectorAll(":scope > .subtab-panel").forEach((p) => {
          p.classList.toggle("active", p.id === targetId);
        });
      });
    });
  });
}

const BUILTIN_RACK_PRESETS = [
  {
    id: "worship_shimmer",
    name: "Clean Worship Shimmer (+12st)",
    values: {
      "fx-bypass-all": false, "fx-od-on": false, "fx-gate-on": false,
      "fx-wah-on": false, "fx-comp-on": true, "fx-comp-thresh": -22, "fx-comp-ratio": 4,
      "fx-eq-on": true, "fx-eq-bass": 1.5, "fx-eq-mid": -1.5, "fx-eq-treble": 3,
      "fx-flanger-on": false, "fx-trem-on": false, "fx-pitch-on": false,
      "fx-shimmer-on": true, "fx-shimmer-mix": 55, "fx-pp-on": true, "fx-pp-time": 420,
    },
  },
  {
    id: "lead_wah_pingpong",
    name: "Lead CryBaby + Ping-Pong",
    values: {
      "fx-bypass-all": false, "fx-od-on": true, "fx-od-drive": 45, "fx-od-tone": 2800,
      "fx-gate-on": true, "fx-gate-thresh": -58,
      "fx-wah-on": true, "fx-wah-mode": "auto", "fx-wah-q": 5.5,
      "fx-comp-on": true, "fx-eq-on": true, "fx-eq-mid": 3.5,
      "fx-shimmer-on": false, "fx-pp-on": true, "fx-pp-time": 350, "fx-pitch-on": false,
    },
  },
  {
    id: "drop_d_metal",
    name: "Drop D Metal Gate + Drive",
    values: {
      "fx-bypass-all": false, "fx-od-on": true, "fx-od-drive": 78, "fx-od-tone": 3400,
      "fx-gate-on": true, "fx-gate-thresh": -48, "fx-wah-on": false,
      "fx-comp-on": true, "fx-eq-on": true, "fx-eq-bass": 3, "fx-eq-mid": -2, "fx-eq-treble": 2.5,
      "fx-pitch-on": true, "fx-pitch-semi": "-2", "fx-shimmer-on": false, "fx-pp-on": false,
    },
  },
];

function getAllRackPresets() {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem("cubebaby_rack_presets") || "[]"); } catch (_) {}
  return [...BUILTIN_RACK_PRESETS, ...saved];
}

function renderRackPresetsSelect() {
  const sel = document.getElementById("rack-preset-select");
  if (!sel) return;
  const all = getAllRackPresets();
  sel.innerHTML = `<option value="">-- Presets do Rack --</option>` +
    all.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join("");
}

function applyRackPresetById(id) {
  const found = getAllRackPresets().find((p) => p.id === id);
  if (!found) return;
  Object.entries(found.values).forEach(([elId, val]) => {
    const el = document.getElementById(elId);
    if (!el) return;
    if (el.type === "checkbox") el.checked = Boolean(val);
    else el.value = String(val);
  });
  updateHybridParams();
  showToast(`Preset do Rack "${found.name}" aplicado!`);
}

function saveCurrentRackPreset() {
  const name = window.prompt("Nome do Preset do Rack Híbrido:", "Meu Rack Ao Vivo");
  if (!name || !name.trim()) return;
  const ids = [
    "fx-bypass-all","fx-od-on","fx-od-drive","fx-od-tone","fx-gate-on","fx-gate-thresh",
    "fx-wah-on","fx-wah-mode","fx-wah-freq","fx-wah-q","fx-comp-on","fx-comp-thresh","fx-comp-ratio",
    "fx-eq-on","fx-eq-bass","fx-eq-mid","fx-eq-treble","fx-flanger-on","fx-flanger-rate","fx-flanger-depth",
    "fx-trem-on","fx-trem-rate","fx-trem-depth","fx-pitch-on","fx-pitch-semi","fx-shimmer-on","fx-shimmer-mix",
    "fx-pp-on","fx-pp-time","fx-parallel-dry","fx-ir-on","fx-master-gain",
  ];
  const values = {};
  ids.forEach((id) => {
    const el = document.getElementById(id);
    if (el) values[id] = el.type === "checkbox" ? el.checked : el.value;
  });
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem("cubebaby_rack_presets") || "[]"); } catch (_) {}
  const newId = `user_${Date.now()}`;
  saved.push({ id: newId, name: name.trim(), values });
  localStorage.setItem("cubebaby_rack_presets", JSON.stringify(saved));
  renderRackPresetsSelect();
  const sel = document.getElementById("rack-preset-select");
  if (sel) sel.value = newId;
  showToast(`Preset do Rack "${name.trim()}" salvo!`);
}

/* --- Looper de Prática (Web Audio) --- */
const looper = {
  state: "empty", // empty | recording | playing | stopped
  recorder: null,
  chunks: [],
  buffer: null,
  source: null,
  gainNode: null,
  dest: null,
};

function updateLooperUi() {
  const badge = document.getElementById("looper-status-badge");
  const btnRec = document.getElementById("btn-looper-rec");
  const btnPlay = document.getElementById("btn-looper-play");
  const btnClear = document.getElementById("btn-looper-clear");
  const stageBtn = document.getElementById("btn-stage-looper");
  const labels = {
    empty: "LOOPER VAZIO",
    recording: "GRAVANDO LOOP...",
    playing: "TOCANDO LOOP",
    stopped: "LOOP PAUSADO",
  };
  if (badge) badge.textContent = labels[looper.state] || "LOOPER";
  if (btnRec) btnRec.textContent = looper.state === "recording" ? "Parar Gravação & Tocar (L)" : "Gravar Loop (L)";
  if (btnPlay) btnPlay.disabled = !looper.buffer;
  if (btnClear) btnClear.disabled = !looper.buffer && looper.state !== "recording";
  const stLoopLbl = document.getElementById("stage-looper-label");
  if (stLoopLbl) stLoopLbl.textContent = looper.state === "recording" ? "PARAR REC" : (looper.state === "playing" ? "TOCANDO" : "LOOPER");
}

function stopLooperPlayback() {
  if (looper.source) {
    try { looper.source.stop(); } catch (_) {}
    looper.source.disconnect();
    looper.source = null;
  }
}

function startLooperPlayback() {
  if (!looper.buffer || !hybrid.ctx) return;
  stopLooperPlayback();
  if (!looper.gainNode) {
    looper.gainNode = hybrid.ctx.createGain();
    looper.gainNode.connect(hybrid.ctx.destination);
  }
  const vol = Number(document.getElementById("looper-vol")?.value || 85) / 100;
  looper.gainNode.gain.setValueAtTime(vol, hybrid.ctx.currentTime);
  const src = hybrid.ctx.createBufferSource();
  src.buffer = looper.buffer;
  src.loop = true;
  src.connect(looper.gainNode);
  src.start();
  looper.source = src;
  looper.state = "playing";
  updateLooperUi();
}

async function toggleLooperRec() {
  if (!hybrid.running || !hybrid.ctx || !hybrid.nodes.master) {
    await toggleHybridRack();
    if (!hybrid.running) return;
  }
  if (looper.state === "recording") {
    looper.recorder?.stop();
    return;
  }
  stopLooperPlayback();
  if (!looper.dest) {
    looper.dest = hybrid.ctx.createMediaStreamDestination();
    hybrid.nodes.master.connect(looper.dest);
  }
  looper.chunks = [];
  const rec = new MediaRecorder(looper.dest.stream);
  rec.ondataavailable = (ev) => { if (ev.data.size > 0) looper.chunks.push(ev.data); };
  rec.onstop = async () => {
    try {
      const blob = new Blob(looper.chunks, { type: rec.mimeType || "audio/webm" });
      const arr = await blob.arrayBuffer();
      looper.buffer = await hybrid.ctx.decodeAudioData(arr);
      startLooperPlayback();
      showToast("Loop gravado e tocando em ciclo!");
    } catch (err) {
      looper.state = "empty";
      updateLooperUi();
      showToast(`Erro no Looper: ${err.message}`);
    }
  };
  looper.recorder = rec;
  rec.start();
  looper.state = "recording";
  updateLooperUi();
  showToast("Gravando Loop! Toque sua base e aperte L novamente para fechar o loop.");
}

function toggleLooperPlay() {
  if (!looper.buffer) return;
  if (looper.state === "playing") {
    stopLooperPlayback();
    looper.state = "stopped";
    updateLooperUi();
  } else {
    startLooperPlayback();
  }
}

function clearLooper() {
  if (looper.state === "recording") looper.recorder?.stop();
  stopLooperPlayback();
  looper.buffer = null;
  looper.state = "empty";
  updateLooperUi();
  showToast("Loop limpo.");
}

/* --- Metrônomo Sincronizado (Web Audio Lookahead Clock — zero jitter) --- */
const metro = { running: false, timer: null, ctx: null, beat: 0, bpm: 120, nextNoteTime: 0 };

function scheduleMetroClick(time, beatIdx) {
  if (!metro.ctx) return;
  const osc = metro.ctx.createOscillator();
  const g = metro.ctx.createGain();
  const isAccent = beatIdx % 4 === 0;
  osc.frequency.setValueAtTime(isAccent ? 1150 : 780, time);
  const vol = (Number(document.getElementById("metro-vol")?.value || 65) / 100) * (isAccent ? 0.5 : 0.3);
  g.gain.setValueAtTime(Math.max(0.001, vol), time);
  g.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);
  osc.connect(g);
  g.connect(metro.ctx.destination);
  osc.start(time);
  osc.stop(time + 0.06);

  const delayMs = Math.max(0, (time - metro.ctx.currentTime) * 1000);
  setTimeout(() => {
    const led = document.getElementById("metro-beat-led");
    if (!led || !metro.running) return;
    led.style.background = isAccent ? "#ef4444" : "#22d3ee";
    setTimeout(() => { led.style.background = ""; }, 90);
  }, delayMs);
}

function metroSchedulerTick() {
  if (!metro.running || !metro.ctx) return;
  const lookaheadSec = 0.1;
  while (metro.nextNoteTime < metro.ctx.currentTime + lookaheadSec) {
    scheduleMetroClick(metro.nextNoteTime, metro.beat);
    metro.nextNoteTime += 60.0 / metro.bpm;
    metro.beat++;
  }
}

function setMetroBpm(bpm) {
  metro.bpm = Math.max(40, Math.min(220, Math.round(bpm)));
  const slider = document.getElementById("metro-bpm");
  const valEl = document.getElementById("metro-bpm-val");
  const badgeEl = document.getElementById("metro-bpm-badge");
  const stageBpm = document.getElementById("stage-bpm");
  if (slider) slider.value = String(metro.bpm);
  if (valEl) valEl.textContent = String(metro.bpm);
  if (badgeEl) badgeEl.textContent = `${metro.bpm} BPM`;
  if (stageBpm) stageBpm.textContent = `${metro.bpm} BPM`;
}

function toggleMetronome() {
  const btn = document.getElementById("btn-metro-toggle");
  if (metro.running) {
    metro.running = false;
    clearInterval(metro.timer);
    metro.timer = null;
    if (btn) btn.textContent = "Ligar Metrônomo (M)";
    return;
  }
  if (!metro.ctx) metro.ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (metro.ctx.state === "suspended") metro.ctx.resume();
  metro.running = true;
  metro.beat = 0;
  metro.nextNoteTime = metro.ctx.currentTime + 0.02;
  metroSchedulerTick();
  metro.timer = setInterval(metroSchedulerTick, 25);
  if (btn) btn.textContent = "Desligar Metrônomo (M)";
}

/* --- Modo Palco + Atalhos + Web MIDI --- */
function renderStageModeState() {
  const slotBadge = document.getElementById("stage-slot-badge");
  const titleEl = document.getElementById("stage-patch-title");
  const paramsEl = document.getElementById("stage-params-strip");
  const usbBadge = document.getElementById("stage-usb-badge");
  const p = state.patch;
  if (slotBadge) slotBadge.textContent = `SLOT ${state.targetSlot || "A"}`;
  if (titleEl) titleEl.textContent = document.getElementById("current-patch-summary")?.textContent || "CubeBaby Studio";
  if (usbBadge) usbBadge.textContent = document.getElementById("usb-pill-text")?.textContent || "USB";
  if (paramsEl) {
    paramsEl.innerHTML = [
      `GAIN ${p.gain}%`,
      `TONE ${p.tone}%`,
      `MOD ${p.mod}%`,
      `DELAY ${p.delay_mix}%`,
      `REV ${p.reverb}%`,
      `VOL ${p.volume}%`,
    ].map((t) => `<span class="mono-tag">${t}</span>`).join("");
  }

  const fsC = document.getElementById("stage-fs-c");
  const fsB = document.getElementById("stage-fs-b");
  const fsA = document.getElementById("stage-fs-a");
  if (fsC) fsC.classList.toggle("active", Boolean(p.footswitch_c_preamp));
  if (fsB) fsB.classList.toggle("active", Boolean(p.footswitch_b_mod_delay));
  if (fsA) fsA.classList.toggle("active", Boolean(p.footswitch_a_reverb_ir));
  const preamp = state.hardware?.preamps?.find((x) => x.slot === p.type_slot);
  const ir = state.hardware?.ir_cabs?.find((x) => x.slot === p.ir_cab_slot);
  const cSub = document.getElementById("stage-fs-c-sub");
  const bSub = document.getElementById("stage-fs-b-sub");
  const aSub = document.getElementById("stage-fs-a-sub");
  if (cSub) cSub.textContent = `${preamp ? preamp.name : `TYPE ${p.type_slot}`} • GAIN ${p.gain}%`;
  if (bSub) bSub.textContent = `${modInfo(p.mod).label} • DLY ${p.delay_mix}%`;
  if (aSub) aSub.textContent = `REV ${p.reverb}% • ${ir ? ir.name : `IR ${p.ir_cab_slot}`}`;

  document.querySelectorAll("[data-stage-slot]").forEach((b) => {
    b.classList.toggle("active-pad", b.dataset.stageSlot === (state.targetSlot || "A"));
  });
  document.querySelectorAll("[data-stage-scene]").forEach((b) => {
    b.classList.toggle("active-pad", Number(b.dataset.stageScene) === activeSceneIdx);
  });
}

function toggleStageMode(forceOpen = null) {
  const overlay = document.getElementById("stage-overlay");
  if (!overlay) return;
  const open = forceOpen === null ? overlay.classList.contains("hidden") : forceOpen;
  overlay.classList.toggle("hidden", !open);
  if (open) renderStageModeState();
}

async function connectWebMidiController() {
  const statusEl = document.getElementById("webmidi-status");
  if (!navigator.requestMIDIAccess) {
    if (statusEl) statusEl.textContent = "Web MIDI não suportado neste navegador";
    showToast("Use Chrome/Edge/Brave no desktop para Web MIDI.");
    return;
  }
  try {
    const access = await navigator.requestMIDIAccess();
    let count = 0;
    access.inputs.forEach((input) => {
      count++;
      input.onmidimessage = (msg) => {
        const [status, d1, d2] = msg.data;
        const cmd = status & 0xF0;
        if (cmd === 0xC0) {
          const slotLetter = ["A", "B", "C"][d1 % 3];
          const slotBtn = document.querySelector(`[data-slot="${slotLetter}"]`);
          slotBtn?.click();
        } else if (cmd === 0xB0 && d2 > 64) {
          if (d1 >= 1 && d1 <= 4) activateScene(d1 - 1);
          else if (d1 === 64) handleTapTempo();
        }
      };
    });
    if (statusEl) statusEl.textContent = count ? `Web MIDI: ${count} entrada(s) conectada(s)` : "Web MIDI: nenhum controlador externo";
    showToast(count ? `Web MIDI ativo em ${count} controlador(es)!` : "Nenhum controlador MIDI externo encontrado.");
  } catch (err) {
    if (statusEl) statusEl.textContent = `Web MIDI erro: ${err.message}`;
  }
}

function initV18Features() {
  bindSubTabs();
  renderRackPresetsSelect();

  document.getElementById("rack-preset-select")?.addEventListener("change", (e) => {
    if (e.target.value) applyRackPresetById(e.target.value);
  });
  document.getElementById("btn-rack-save-preset")?.addEventListener("click", saveCurrentRackPreset);

  document.getElementById("btn-looper-rec")?.addEventListener("click", toggleLooperRec);
  document.getElementById("btn-looper-play")?.addEventListener("click", toggleLooperPlay);
  document.getElementById("btn-looper-clear")?.addEventListener("click", clearLooper);
  document.getElementById("looper-vol")?.addEventListener("input", (e) => {
    const v = Number(e.target.value);
    const lbl = document.getElementById("looper-vol-val");
    if (lbl) lbl.textContent = String(v);
    if (looper.gainNode && hybrid.ctx) looper.gainNode.gain.setTargetAtTime(v / 100, hybrid.ctx.currentTime, 0.02);
  });

  // Backing Track
  const btAudio = document.getElementById("bt-audio-el");
  document.getElementById("bt-file-input")?.addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f || !btAudio) return;
    btAudio.src = URL.createObjectURL(f);
    btAudio.preservesPitch = true;
    btAudio.playbackRate = Number(document.getElementById("bt-speed")?.value || 1);
    btAudio.volume = Number(document.getElementById("bt-vol")?.value || 80) / 100;
    document.getElementById("bt-file-name").textContent = f.name;
    document.getElementById("btn-bt-play").disabled = false;
    document.getElementById("btn-bt-stop").disabled = false;
  });
  document.getElementById("btn-bt-play")?.addEventListener("click", () => {
    if (!btAudio?.src) return;
    if (btAudio.paused) btAudio.play(); else btAudio.pause();
  });
  document.getElementById("btn-bt-stop")?.addEventListener("click", () => {
    if (!btAudio) return;
    btAudio.pause();
    btAudio.currentTime = 0;
  });
  document.getElementById("bt-speed")?.addEventListener("input", (e) => {
    const sp = Number(e.target.value);
    document.getElementById("bt-speed-val").textContent = sp.toFixed(2);
    if (btAudio) { btAudio.preservesPitch = true; btAudio.playbackRate = sp; }
  });
  document.getElementById("bt-vol")?.addEventListener("input", (e) => {
    const v = Number(e.target.value);
    document.getElementById("bt-vol-val").textContent = String(v);
    if (btAudio) btAudio.volume = v / 100;
  });

  // Metronome
  document.getElementById("btn-metro-toggle")?.addEventListener("click", toggleMetronome);
  document.getElementById("metro-bpm")?.addEventListener("input", (e) => setMetroBpm(Number(e.target.value)));
  document.getElementById("metro-vol")?.addEventListener("input", (e) => {
    document.getElementById("metro-vol-val").textContent = e.target.value;
  });

  // Stage & Web MIDI
  document.getElementById("btn-stage-open")?.addEventListener("click", () => toggleStageMode(true));
  document.getElementById("btn-stage-open-top")?.addEventListener("click", () => toggleStageMode(true));
  document.getElementById("btn-stage-close")?.addEventListener("click", () => toggleStageMode(false));
  document.getElementById("btn-webmidi-connect")?.addEventListener("click", connectWebMidiController);
  document.getElementById("btn-stage-tap")?.addEventListener("click", handleTapTempo);
  document.getElementById("btn-stage-looper")?.addEventListener("click", toggleLooperRec);
  document.getElementById("btn-stage-metro")?.addEventListener("click", toggleMetronome);
  document.getElementById("btn-stage-tuner-toggle")?.addEventListener("click", toggleTunerAudio);
  document.querySelectorAll("[data-stage-fs]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.stageFs;
      state.patch[k] = !state.patch[k];
      syncUIWithPatch();
      pushLiveParamIfEnabled(k, state.patch[k]);
    });
  });
  document.querySelectorAll("[data-stage-slot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelector(`[data-slot="${btn.dataset.stageSlot}"]`)?.click();
      toggleStageMode(true);
    });
  });
  document.querySelectorAll("[data-stage-scene]").forEach((btn) => {
    btn.addEventListener("click", () => activateScene(Number(btn.dataset.stageScene)));
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    const tag = (e.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    const k = e.key.toLowerCase();
    if (k === "a" || k === "b" || k === "c") document.querySelector(`[data-slot="${k.toUpperCase()}"]`)?.click();
    else if (e.code === "Space") { e.preventDefault(); handleTapTempo(); }
    else if (k === "m") toggleMetronome();
    else if (k === "f") toggleStageMode();
    else if (e.key === "Escape") toggleStageMode(false);
  });
}

window.addEventListener("android-usb-changed", () => { state.autoSyncedUsbOnce = false; checkCubeBabyUsb(false); });
