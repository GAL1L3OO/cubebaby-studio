/* CubeBaby Studio Android — Stitch UI + Native USB-OTG SysEx Controller */
(function () {
  const native = window.AndroidCubeBaby || null;

  const PREAMPS = [
    "01 · Power-Zone Clean",
    "02 · US Gold 100 Clean",
    "03 · Two Stone Coral OD",
    "04 · Doctor3 B",
    "05 · Cali JP A",
    "06 · Day Tripper OD",
    "07 · Shittcow Dist",
    "08 · Wo Stone Coral OD",
    "09 · Mr Smith Dist",
  ];

  const PREAMP_SHORT = [
    "Power-Zone", "US Gold 100", "Two Stone", "Doctor3 B",
    "Cali JP A", "Day Tripper", "Shittcow", "Wo Stone", "Mr Smith",
  ];

  const IR_CABS = [
    "01 · IR OFF (Desligado / DI)",
    "02 · Line 6 Vetta (1x12)",
    "03 · Marshall 1960AV (4x12)",
    "04 · Marshall 1960A T75 (4x12)",
    "05 · VHT Deliverance (2x12)",
    "06 · Soldano (2x12)",
    "07 · Peavey 5150 + Mesa OS (4x12)",
    "08 · JSX KT77 + Stiletto (4x12)",
    "09 · Diezel V30 SM57 (4x12)",
  ];

  const IR_SHORT = [
    "IR OFF", "1x12 Vetta", "4x12 1960AV", "4x12 T75",
    "2x12 VHT", "2x12 Soldano", "4x12 5150", "4x12 JSX", "4x12 Diezel",
  ];

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  const KNOBS = {
    type_slot: { label: "TYPE", min: 1, max: 9, step: 1, def: 5 },
    gain: { label: "GAIN", min: 0, max: 100, step: 1, def: 65 },
    tone: { label: "TONE", min: 0, max: 100, step: 1, def: 55 },
    mod: { label: "MOD", min: 0, max: 100, step: 1, def: 50 },
    delay_time: { label: "TIME", min: 0, max: 100, step: 1, def: 42 },
    delay_fb: { label: "FB", min: 0, max: 100, step: 1, def: 30 },
    delay_mix: { label: "MIX", min: 0, max: 100, step: 1, def: 24 },
    reverb: { label: "REVERB", min: 0, max: 100, step: 1, def: 28 },
    ir_cab_slot: { label: "IR CAB", min: 1, max: 9, step: 1, def: 3 },
    volume: { label: "VOLUME", min: 0, max: 100, step: 1, def: 78 },
  };

  const DEFAULT_PATCH = (typeSlot = 5, gain = 65, irCab = 3) => ({
    type_slot: typeSlot, gain, tone: 55, mod: 50,
    delay_time: 42, delay_fb: 30, delay_mix: 24,
    reverb: 28, ir_cab_slot: irCab, volume: 78,
    footswitch_c_preamp: true, footswitch_b_mod_delay: true, footswitch_a_reverb_ir: true,
  });

  const state = {
    slot: "A",
    liveSync: true,
    offlineOnly: localStorage.getItem("cb_android_offline_only") === "1",
    usbConnected: false,
    usbLabel: "Desconectada",
    slots: {
      A: DEFAULT_PATCH(5, 68, 3),
      B: DEFAULT_PATCH(1, 24, 2),
      C: DEFAULT_PATCH(8, 84, 4),
    },
    patch: DEFAULT_PATCH(5, 68, 3),
    builtinPresets: [],
    localFilter: "",
    presetsSubTab: "local",
    community: {
      loaded: false,
      loading: false,
      query: "",
      sort: "popular",
      page: 1,
      limit: 16,
      total: 0,
      items: [],
    },
    lastAiResult: {
      name: "Rock Clássico Plexi",
      patch: DEFAULT_PATCH(5, 70, 3),
      explanation: "Timbre calibrado para a cadeia real da Cube Baby. Toque em Aplicar no Pedal para enviar via USB-OTG.",
    },
    audioCtx: null,
    tunerRunning: false,
    tunerStream: null,
    tunerRaf: 0,
  };

  /* ==================== DESFAZER / REFAZER ==================== */
  const patchHistory = { past: [], future: [], lastAt: 0 };

  function updateUndoButtons() {
    const u = document.getElementById("btn-undo");
    const r = document.getElementById("btn-redo");
    if (u) u.disabled = patchHistory.past.length === 0;
    if (r) r.disabled = patchHistory.future.length === 0;
  }

  function recordHistory(force = false) {
    const now = Date.now();
    if (!force && now - patchHistory.lastAt < 600) { patchHistory.lastAt = now; return; }
    patchHistory.lastAt = now;
    const snap = JSON.stringify(state.patch);
    if (patchHistory.past[patchHistory.past.length - 1] === snap) return;
    patchHistory.past.push(snap);
    if (patchHistory.past.length > 50) patchHistory.past.shift();
    patchHistory.future.length = 0;
    updateUndoButtons();
  }

  function undoPatch() {
    if (!patchHistory.past.length) { toast("Nada para desfazer."); return; }
    patchHistory.future.push(JSON.stringify(state.patch));
    applyPatchLive(JSON.parse(patchHistory.past.pop()), state.slot, { recordUndo: false, silentToast: true });
    patchHistory.lastAt = 0;
    updateUndoButtons();
    toast("Desfeito");
  }

  function redoPatch() {
    if (!patchHistory.future.length) { toast("Nada para refazer."); return; }
    patchHistory.past.push(JSON.stringify(state.patch));
    applyPatchLive(JSON.parse(patchHistory.future.pop()), state.slot, { recordUndo: false, silentToast: true });
    patchHistory.lastAt = 0;
    updateUndoButtons();
    toast("Refeito");
  }

  /* ==================== CONFIRMAÇÃO MODAL ==================== */
  let _confirmCb = null;
  function askConfirm(title, message, onConfirm) {
    const modal = document.getElementById("confirm-modal");
    const tEl = document.getElementById("confirm-title");
    const mEl = document.getElementById("confirm-message");
    if (!modal || !tEl || !mEl) { onConfirm(); return; }
    tEl.textContent = title;
    mEl.textContent = message;
    _confirmCb = onConfirm;
    modal.classList.remove("hidden");
  }

  let toastTimer = null;
  function toast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2500);
  }

  function modLabel(v) {
    if (v <= 43) return `CH ${Math.max(5, Math.round(((43 - v) / 43) * 100))}%`;
    if (v >= 57) return `PH ${Math.max(5, Math.round(((v - 57) / 43) * 100))}%`;
    return "OFF";
  }

  function knobText(k, v) {
    if (k === "type_slot") return String(v).padStart(2, "0");
    if (k === "ir_cab_slot") return v === 1 ? "OFF" : String(v).padStart(2, "0");
    if (k === "mod") return modLabel(v);
    if (k === "delay_time") return `${Math.round(60 + (v / 100) * 740)}ms`;
    if ((k === "delay_mix" || k === "reverb") && v === 0) return "OFF";
    return `${v}%`;
  }

  function isLit(k) {
    const p = state.patch;
    if (k === "volume") return true;
    if (k === "type_slot" || k === "gain" || k === "tone") return p.footswitch_c_preamp;
    if (k === "mod") return p.footswitch_b_mod_delay && modLabel(p.mod) !== "OFF";
    if (k.startsWith("delay_")) return p.footswitch_b_mod_delay && p.delay_mix > 0;
    if (k === "reverb") return p.footswitch_a_reverb_ir && p.reverb > 0;
    if (k === "ir_cab_slot") return p.footswitch_a_reverb_ir && p.ir_cab_slot > 1;
    return false;
  }

  function knobMarkup(k, v) {
    const m = KNOBS[k];
    const ratio = (v - m.min) / (m.max - m.min);
    const angle = -135 + ratio * 270;
    const lit = isLit(k);
    const tickCount = 15;
    const litTicks = Math.round(ratio * (tickCount - 1));
    const ticks = Array.from({ length: tickCount }, (_, i) => {
      const a = -135 + (i / (tickCount - 1)) * 270;
      const on = lit && i <= litTicks;
      return `<line x1="32" y1="2.5" x2="32" y2="6.2" transform="rotate(${a} 32 32)" stroke="${on ? "#D9953D" : "#555C66"}" stroke-width="1.4" stroke-linecap="round" opacity="${on ? "1" : "0.55"}"></line>`;
    }).join("");
    return `
      <svg class="knob-svg cb01-knob-svg" viewBox="0 0 64 64" aria-hidden="true">
        ${ticks}
      </svg>
      <div class="knob-cap" style="transform: rotate(${angle.toFixed(1)}deg);">
        <span class="knob-pointer ${lit ? "lit" : "dim"}"></span>
      </div>`;
  }

  /* ==================== LIVE USB-OTG SYSEX ==================== */
  const liveTimers = {};
  function sendParamLive(key, val) {
    if (!native || !state.liveSync || !state.usbConnected) return;
    clearTimeout(liveTimers[key]);
    liveTimers[key] = setTimeout(() => {
      try {
        native.sendLiveParamJson(state.slot, key, String(val));
      } catch (_) {}
    }, 30);
  }

  function applyPatchLive(patchObj, targetSlot = state.slot, { recordUndo = true, silentToast = false } = {}) {
    if (recordUndo) { recordHistory(true); patchHistory.lastAt = 0; }
    state.slot = targetSlot;
    state.patch = { ...DEFAULT_PATCH(), ...patchObj };
    state.slots[state.slot] = { ...state.patch };
    renderPedal();
    renderPresets();
    if (native && state.usbConnected) {
      try {
        const res = JSON.parse(native.applyPatchLiveJson(state.slot, JSON.stringify(state.patch)));
        if (!silentToast) {
          if (res.ok) toast(`Timbre enviado ao vivo para Slot ${state.slot}`);
          else toast(res.error || "Falha ao enviar timbre via OTG");
        }
      } catch (_) {}
    } else if (!silentToast) {
      toast(`Timbre carregado no Slot ${state.slot}`);
    }
  }

  function refreshUsbStatus(autoRead = false) {
    if (!native) return;
    try {
      const st = JSON.parse(native.getUsbStatusJson());
      const wasConn = state.usbConnected;
      state.usbConnected = st.status === "connected";
      state.usbLabel = st.primary_device?.name || (state.usbConnected ? "Cube Baby OTG" : "Desconectada");
      const chip = document.getElementById("btn-usb-status");
      const lbl = document.getElementById("usb-chip-label");
      const sub = document.getElementById("brand-sub-label");
      if (chip && lbl) {
        chip.classList.toggle("online", state.usbConnected);
        chip.classList.toggle("offline", !state.usbConnected);
        lbl.textContent = state.usbConnected ? "USB-OTG" : "OFFLINE";
      }
      if (sub) {
        sub.textContent = state.usbConnected ? "M-VAVE · CONECTADA" : "M-VAVE · USB-OTG";
      }
      const diagInfo = document.getElementById("diag-device-info");
      const diagLogs = document.getElementById("diag-logs");
      if (diagInfo) diagInfo.textContent = `${state.usbConnected ? "CONECTADA" : "DESCONECTADA"} · ${state.usbLabel}`;
      if (diagLogs && Array.isArray(st.troubleshooting)) {
        diagLogs.textContent = st.troubleshooting.length ? st.troubleshooting.join("\n") : "Sem logs USB ainda.";
      }
      if (state.usbConnected && !wasConn && autoRead) {
        setTimeout(() => readFromPedal(true), 400);
      }
    } catch (_) {}
  }

  function readFromPedal(silent = false) {
    if (!native) { if (!silent) toast("Conecte via APK no Android"); return; }
    try {
      const res = JSON.parse(native.readPresetsJson());
      if (res.ok && res.presets) {
        ["A", "B", "C"].forEach((s) => {
          if (res.presets[s]?.patch) state.slots[s] = { ...DEFAULT_PATCH(), ...res.presets[s].patch };
        });
        state.patch = { ...state.slots[state.slot] };
        renderPedal();
        renderPresets();
        toast("Slots A, B e C lidos da Cube Baby!");
      } else if (!silent) {
        toast(res.error || "Sem resposta da Cube Baby");
      }
    } catch (_) {
      if (!silent) toast("Erro ao ler Cube Baby");
    }
  }

  function saveToFlash(slotOverride = state.slot, patchOverride = state.patch) {
    if (!native) { toast("Disponível apenas no APK Android"); return; }
    try {
      const res = JSON.parse(native.writeSinglePresetJson(slotOverride, JSON.stringify(patchOverride)));
      if (res.ok) toast(`Gravado na Flash da Cube Baby (Slot ${slotOverride})!`);
      else toast(res.error || "Falha ao gravar na Flash");
    } catch (_) {
      toast("Erro ao gravar na Flash");
    }
  }

  /* ==================== RENDER PEDAL & STAGE ==================== */
  function setKnob(key, raw) {
    const m = KNOBS[key];
    const v = Math.max(m.min, Math.min(m.max, Math.round(raw / m.step) * m.step));
    if (state.patch[key] === v) return;
    recordHistory(false);
    state.patch[key] = v;
    state.slots[state.slot][key] = v;
    renderPedal();
    sendParamLive(key, v);
  }

  function renderPedal() {
    const p = state.patch;
    document.querySelectorAll(".knob-slot").forEach((slotEl) => {
      const k = slotEl.dataset.knob;
      const v = p[k];
      slotEl.classList.toggle("is-lit", isLit(k));
      const existing = slotEl.querySelector(".knob-touch");
      if (existing) {
        existing.innerHTML = knobMarkup(k, v);
        slotEl.querySelector(".knob-val").textContent = knobText(k, v);
        return;
      }
      slotEl.innerHTML = `
        <span class="knob-lbl">${KNOBS[k].label}</span>
        <div class="knob-touch" data-drag="${k}">${knobMarkup(k, v)}</div>
        <span class="knob-val">${knobText(k, v)}</span>
      `;
      const touch = slotEl.querySelector(".knob-touch");
      let lastTap = 0;
      touch.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        const now = Date.now();
        if (now - lastTap < 300) {
          setKnob(k, KNOBS[k].def);
          lastTap = 0;
          return;
        }
        lastTap = now;
        try { touch.setPointerCapture(e.pointerId); } catch (_) {}
        touch.classList.add("dragging");
        const startY = e.clientY;
        const startVal = state.patch[k];
        const range = KNOBS[k].max - KNOBS[k].min;
        const onMove = (ev) => {
          const dy = startY - ev.clientY;
          setKnob(k, startVal + (dy / 135) * range);
        };
        const onUp = () => {
          touch.classList.remove("dragging");
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      });
    });

    const selP = document.getElementById("sel-preamp");
    const selI = document.getElementById("sel-ir");
    if (selP) selP.value = String(p.type_slot);
    if (selI) selI.value = String(p.ir_cab_slot);

    // Slot buttons
    ["A", "B", "C"].forEach((s) => {
      const subEl = document.getElementById(`slot-sub-${s}`);
      if (subEl) subEl.textContent = PREAMP_SHORT[(state.slots[s].type_slot || 1) - 1] || "Amp";
    });
    document.querySelectorAll("[data-slot]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.slot === state.slot);
    });

    // Signal chain LEDs
    const setChain = (id, on, cls) => {
      const node = document.getElementById(id);
      if (!node) return;
      node.classList.toggle("off", !on);
      const led = node.querySelector(".chain-led");
      if (led) {
        led.className = "chain-led" + (on ? ` ${cls}` : "");
      }
    };
    setChain("chain-pre", p.footswitch_c_preamp, "active-green");
    setChain("chain-mod", p.footswitch_b_mod_delay && modLabel(p.mod) !== "OFF", "active-green");
    setChain("chain-dly", p.footswitch_b_mod_delay && p.delay_mix > 0, "active-amber");
    setChain("chain-ir", p.footswitch_a_reverb_ir && p.ir_cab_slot > 1, "active-green");

    // Card bypass state
    document.getElementById("card-preamp")?.classList.toggle("bypassed", !p.footswitch_c_preamp);
    document.getElementById("card-mod")?.classList.toggle("bypassed", !p.footswitch_b_mod_delay);
    document.getElementById("card-rev")?.classList.toggle("bypassed", !p.footswitch_a_reverb_ir);

    // Footswitches (both Pedal & Palco)
    document.querySelectorAll("[data-sw]").forEach((btn) => {
      const on = !!p[btn.dataset.sw];
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-checked", String(on));
      btn.setAttribute("aria-pressed", String(on));
      const st = btn.querySelector(".foot-state");
      if (st) st.textContent = on ? "ON" : "OFF";
    });

    // Stage summaries
    const ampShort = PREAMP_SHORT[p.type_slot - 1] || "Amp";
    const irShort = IR_SHORT[p.ir_cab_slot - 1] || "IR";
    const dlyMs = Math.round(60 + (p.delay_time / 100) * 740);
    const stTitle = document.getElementById("stage-preset-title");
    const stVol = document.getElementById("stage-vol-readout");
    if (stTitle) stTitle.textContent = `SLOT ${state.slot} · ${ampShort}`;
    if (stVol) stVol.textContent = `VOL ${p.volume}%`;
    const sA = document.getElementById("stage-sub-A");
    const sB = document.getElementById("stage-sub-B");
    const sC = document.getElementById("stage-sub-C");
    if (sA) sA.textContent = `Reverb ${p.reverb}% + ${irShort}`;
    if (sB) sB.textContent = `Mod ${modLabel(p.mod)} · Delay ${dlyMs}ms`;
    if (sC) sC.textContent = `Preamp · ${ampShort} (Gain ${p.gain}%)`;
  }

  /* ==================== GUIDED STRING + 11-LED CHROMATIC TUNER ==================== */
  const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const TUNINGS = {
    "E Standard": [
      { num: 6, note: "E2", freq: 82.41 },
      { num: 5, note: "A2", freq: 110.00 },
      { num: 4, note: "D3", freq: 146.83 },
      { num: 3, note: "G3", freq: 196.00 },
      { num: 2, note: "B3", freq: 246.94 },
      { num: 1, note: "E4", freq: 329.63 },
    ],
    "Eb Standard": [
      { num: 6, note: "Eb2", freq: 77.78 },
      { num: 5, note: "Ab2", freq: 103.83 },
      { num: 4, note: "Db3", freq: 138.59 },
      { num: 3, note: "Gb3", freq: 185.00 },
      { num: 2, note: "Bb3", freq: 233.08 },
      { num: 1, note: "Eb4", freq: 311.13 },
    ],
    "Drop D": [
      { num: 6, note: "D2", freq: 73.42 },
      { num: 5, note: "A2", freq: 110.00 },
      { num: 4, note: "D3", freq: 146.83 },
      { num: 3, note: "G3", freq: 196.00 },
      { num: 2, note: "B3", freq: 246.94 },
      { num: 1, note: "E4", freq: 329.63 },
    ],
    "D Standard": [
      { num: 6, note: "D2", freq: 73.42 },
      { num: 5, note: "G2", freq: 98.00 },
      { num: 4, note: "C3", freq: 130.81 },
      { num: 3, note: "F3", freq: 174.61 },
      { num: 2, note: "A3", freq: 220.00 },
      { num: 1, note: "D4", freq: 293.66 },
    ],
    "Drop C": [
      { num: 6, note: "C2", freq: 65.41 },
      { num: 5, note: "G2", freq: 98.00 },
      { num: 4, note: "C3", freq: 130.81 },
      { num: 3, note: "F3", freq: 174.61 },
      { num: 2, note: "A3", freq: 220.00 },
      { num: 1, note: "D4", freq: 293.66 },
    ],
  };

  let tunerTuning = "E Standard";
  let tunerLockedIdx = 0;
  let tunerFreqHist = [];
  let tunerSmoothFreq = 0;
  let tunerLastValid = 0;
  let tunerSourceNode = null;

  function renderAndroidTunerStrings() {
    const grid = document.getElementById("tuner-strings-grid");
    if (!grid) return;
    const strings = TUNINGS[tunerTuning] || TUNINGS["E Standard"];
    const autoBtn = `<button type="button" class="tuner-str-btn ${tunerLockedIdx === -1 ? "active" : ""}" data-tstr="-1"><span>AUTO</span><small>Livre</small></button>`;
    grid.innerHTML = autoBtn + strings.map((s, i) => `
      <button type="button" class="tuner-str-btn ${tunerLockedIdx === i ? "active" : ""}" data-tstr="${i}">
        <span>${s.note}</span>
        <small>${s.num}ª</small>
      </button>`).join("");

    grid.querySelectorAll("[data-tstr]").forEach((btn) => {
      btn.addEventListener("click", () => {
        tunerLockedIdx = Number(btn.dataset.tstr);
        tunerFreqHist = [];
        tunerSmoothFreq = 0;
        renderAndroidTunerStrings();
        const target = tunerLockedIdx >= 0 ? strings[tunerLockedIdx] : null;
        const nEl = document.getElementById("tuner-note");
        const cEl = document.getElementById("tuner-cents");
        const fEl = document.getElementById("tuner-freq");
        if (target) {
          if (nEl) { nEl.textContent = target.note; nEl.classList.remove("in-tune"); }
          if (cEl) { cEl.textContent = `Travado na ${target.num}ª corda (${target.note})`; cEl.classList.remove("in-tune"); }
          if (fEl) fEl.textContent = `Alvo ${target.freq.toFixed(1)} Hz`;
        } else {
          if (nEl) { nEl.textContent = "--"; nEl.classList.remove("in-tune"); }
          if (cEl) { cEl.textContent = "Modo AUTO (livre)"; cEl.classList.remove("in-tune"); }
          if (fEl) fEl.textContent = "440 Hz";
        }
        updateTunerLeds(null);
      });
    });
  }

  function autoCorrelate(buf, sr) {
    let rms = 0;
    for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
    if (Math.sqrt(rms / buf.length) < 0.014) return -1;
    const minLag = Math.floor(sr / 700);
    const maxLag = Math.min(buf.length - 2, Math.floor(sr / 55));
    const corrs = new Float32Array(maxLag + 1);
    let bestOff = -1, bestCorr = 0;
    for (let off = minLag; off <= maxLag; off++) {
      let c = 0;
      for (let i = 0; i < buf.length - off; i += 2) c += buf[i] * buf[i + off];
      corrs[off] = c;
      if (c > bestCorr) { bestCorr = c; bestOff = off; }
    }
    if (bestOff <= minLag || bestOff >= maxLag || bestCorr <= 0) return -1;
    const y1 = corrs[bestOff - 1], y2 = corrs[bestOff], y3 = corrs[bestOff + 1];
    const denom = y1 - 2 * y2 + y3;
    const shift = denom !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y1 - y3)) / denom)) : 0;
    return sr / (bestOff + shift);
  }

  function updateTunerLeds(cents) {
    const leds = document.querySelectorAll("#tuner-leds .tled");
    leds.forEach((l) => { l.classList.remove("lit-amber", "lit-green", "lit-red"); });
    if (cents === null) return;
    const clamped = Math.max(-50, Math.min(50, cents));
    const idx = Math.round(((clamped + 50) / 100) * 10);
    const ok = Math.abs(clamped) <= 5;
    if (ok) {
      leds[5]?.classList.add("lit-green");
    } else if (idx >= 3 && idx <= 7) {
      leds[idx]?.classList.add("lit-amber");
    } else {
      leds[idx]?.classList.add("lit-red");
    }
  }

  async function toggleTuner() {
    const btn = document.getElementById("btn-tuner-toggle");
    if (state.tunerRunning) {
      state.tunerRunning = false;
      cancelAnimationFrame(state.tunerRaf);
      try { tunerSourceNode?.disconnect(); } catch (_) {}
      tunerSourceNode = null;
      state.tunerStream?.getTracks().forEach((t) => t.stop());
      state.tunerStream = null;
      tunerFreqHist = [];
      tunerSmoothFreq = 0;
      btn.textContent = "ATIVAR";
      btn.classList.remove("active");
      const strings = TUNINGS[tunerTuning] || TUNINGS["E Standard"];
      const target = tunerLockedIdx >= 0 ? strings[tunerLockedIdx] : null;
      document.getElementById("tuner-note").textContent = target ? target.note : "--";
      document.getElementById("tuner-note").classList.remove("in-tune");
      document.getElementById("tuner-cents").textContent = "Afinador desligado";
      document.getElementById("tuner-cents").classList.remove("in-tune");
      document.getElementById("tuner-freq").textContent = target ? `Alvo ${target.freq.toFixed(1)} Hz` : "440 Hz";
      updateTunerLeds(null);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const ctx = state.audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      state.audioCtx = ctx;
      if (ctx.state === "suspended") await ctx.resume();
      const src = ctx.createMediaStreamSource(stream);
      tunerSourceNode = src;
      const an = ctx.createAnalyser();
      an.fftSize = 4096;
      src.connect(an);
      const buf = new Float32Array(an.fftSize);
      state.tunerStream = stream;
      state.tunerRunning = true;
      tunerFreqHist = [];
      tunerSmoothFreq = 0;
      btn.textContent = "PARAR";
      btn.classList.add("active");
      document.getElementById("tuner-cents").textContent = "Toque a corda selecionada...";

      const tick = () => {
        if (!state.tunerRunning) return;
        an.getFloatTimeDomainData(buf);
        const strings = TUNINGS[tunerTuning] || TUNINGS["E Standard"];
        const target = tunerLockedIdx >= 0 ? strings[tunerLockedIdx] : null;
        let freq = autoCorrelate(buf, ctx.sampleRate);

        if (target && freq > 55 && freq < 700) {
          const ratio = freq / target.freq;
          if (ratio > 1.75 && ratio < 2.25) freq = freq / 2;
          else if (ratio > 0.44 && ratio < 0.57) freq = freq * 2;
        }

        const now = performance.now();
        if (freq > 55 && freq < 700) {
          tunerFreqHist.push(freq);
          if (tunerFreqHist.length > 5) tunerFreqHist.shift();
          const sorted = [...tunerFreqHist].sort((a, b) => a - b);
          const med = sorted[Math.floor(sorted.length / 2)];
          if (tunerFreqHist.length >= 3 && Math.abs(freq - med) / med < 0.04) {
            tunerLastValid = now;
            tunerSmoothFreq = tunerSmoothFreq ? tunerSmoothFreq * 0.82 + med * 0.18 : med;
          }
        } else if (now - tunerLastValid > 850) {
          tunerFreqHist = [];
          tunerSmoothFreq = 0;
          updateTunerLeds(null);
        }

        if (tunerSmoothFreq > 55 && tunerSmoothFreq < 700 && now - tunerLastValid <= 850) {
          let label;
          let cents;
          if (target) {
            label = target.note;
            cents = Math.round(1200 * Math.log2(tunerSmoothFreq / target.freq));
          } else {
            const midi = 69 + 12 * Math.log2(tunerSmoothFreq / 440);
            const nearest = Math.round(midi);
            cents = Math.round((midi - nearest) * 100);
            label = `${NOTE_NAMES[((nearest % 12) + 12) % 12]}${Math.floor(nearest / 12) - 1}`;
          }
          const ok = Math.abs(cents) <= 5;
          const nEl = document.getElementById("tuner-note");
          const cEl = document.getElementById("tuner-cents");
          nEl.textContent = label;
          nEl.classList.toggle("in-tune", ok);
          let dirMsg = "✓ AFINADA!";
          if (!ok) {
            dirMsg = cents < 0
              ? `↑ APERTE (${cents} ct)`
              : `↓ AFROUXE (+${cents} ct)`;
          }
          cEl.textContent = dirMsg;
          cEl.classList.toggle("in-tune", ok);
          document.getElementById("tuner-freq").textContent = target
            ? `${tunerSmoothFreq.toFixed(1)} / ${target.freq.toFixed(1)} Hz`
            : `${tunerSmoothFreq.toFixed(1)} Hz`;
          updateTunerLeds(cents);
        }
        state.tunerRaf = requestAnimationFrame(tick);
      };
      tick();
    } catch (_) {
      toast("Permita o acesso ao microfone para usar o afinador.");
    }
  }

  /* ==================== AI TONE ENGINEER ==================== */
  function offlineSmartPatch(prompt) {
    const t = prompt.toLowerCase();
    if (t.includes("metal") || t.includes("5150") || t.includes("djent") || t.includes("pesado") || t.includes("recto")) {
      return { name: "5150 Modern High-Gain", match: "97% MATCH", patch: { type_slot: 8, gain: 85, tone: 62, mod: 50, delay_time: 32, delay_fb: 18, delay_mix: 10, reverb: 12, ir_cab_slot: 4, volume: 80, footswitch_c_preamp: true, footswitch_b_mod_delay: false, footswitch_a_reverb_ir: true } };
    }
    if (t.includes("worship") || t.includes("ambient") || t.includes("hall") || t.includes("espacial")) {
      return { name: "Worship Ambient Hall", match: "98% MATCH", patch: { type_slot: 1, gain: 22, tone: 60, mod: 32, delay_time: 58, delay_fb: 48, delay_mix: 46, reverb: 68, ir_cab_slot: 2, volume: 82, footswitch_c_preamp: true, footswitch_b_mod_delay: true, footswitch_a_reverb_ir: true } };
    }
    if (t.includes("neo-soul") || t.includes("clean") || t.includes("limpo") || t.includes("chorus")) {
      return { name: "Twin Clean Chorus", match: "96% MATCH", patch: { type_slot: 1, gain: 18, tone: 62, mod: 28, delay_time: 36, delay_fb: 20, delay_mix: 16, reverb: 34, ir_cab_slot: 2, volume: 80, footswitch_c_preamp: true, footswitch_b_mod_delay: true, footswitch_a_reverb_ir: true } };
    }
    if (t.includes("blues") || t.includes("mayer") || t.includes("srv") || t.includes("crunch")) {
      return { name: "Tweed Blues Crunch", match: "95% MATCH", patch: { type_slot: 2, gain: 48, tone: 56, mod: 50, delay_time: 38, delay_fb: 22, delay_mix: 15, reverb: 38, ir_cab_slot: 2, volume: 78, footswitch_c_preamp: true, footswitch_b_mod_delay: true, footswitch_a_reverb_ir: true } };
    }
    return { name: "Brit 800 Analog Lead", match: "96% MATCH", patch: { type_slot: 5, gain: 72, tone: 58, mod: 50, delay_time: 46, delay_fb: 40, delay_mix: 26, reverb: 30, ir_cab_slot: 3, volume: 78, footswitch_c_preamp: true, footswitch_b_mod_delay: true, footswitch_a_reverb_ir: true } };
  }

  async function generateAiTone() {
    const prompt = document.getElementById("ai-prompt").value.trim();
    if (!prompt) { toast("Descreva o timbre desejado."); return; }
    const btn = document.getElementById("btn-ai-generate");
    const origHtml = btn.innerHTML;
    btn.textContent = "Analisando timbre...";
    btn.disabled = true;

    const base = offlineSmartPatch(prompt);
    let explanation = `${PREAMPS[base.patch.type_slot - 1]} + ${IR_CABS[base.patch.ir_cab_slot - 1]}.`;
    if (!state.offlineOnly) {
      try {
        const res = await fetch("https://text.pollinations.ai/openai", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "openai",
            messages: [{
              role: "user",
              content: `Você é engenheiro de timbre da pedaleira M-VAVE Cube Baby. Pedido: "${prompt}". Responda em 2 frases curtas e diretas em português explicando o timbre.`,
            }],
          }),
        });
        if (res.ok) {
          const d = await res.json();
          if (d?.choices?.[0]?.message?.content) explanation = d.choices[0].message.content.trim();
        }
      } catch (_) {}
    } else {
      explanation += " (Modo 100% Offline ativo.)";
    }

    state.lastAiResult = { name: base.name, patch: base.patch, explanation };
    const p = base.patch;
    const dlyMs = Math.round(60 + (p.delay_time / 100) * 740);
    document.getElementById("ai-res-title").textContent = base.name;
    document.getElementById("ai-res-match").textContent = base.match;
    document.getElementById("ai-p-amp").textContent = `${String(p.type_slot).padStart(2, "0")} · ${PREAMP_SHORT[p.type_slot - 1]}`;
    document.getElementById("ai-p-gain").textContent = `${p.gain}% / ${p.tone}%`;
    document.getElementById("ai-p-dly").textContent = `${dlyMs}ms · FB ${p.delay_fb}%`;
    document.getElementById("ai-p-ir").textContent = `${String(p.ir_cab_slot).padStart(2, "0")} · ${IR_SHORT[p.ir_cab_slot - 1]}`;
    document.getElementById("ai-res-text").textContent = explanation;
    btn.innerHTML = origHtml;
    btn.disabled = false;
  }

  /* ==================== PRESETS ==================== */
  function getMyPresets() {
    try { return JSON.parse(localStorage.getItem("cb_android_my_presets") || "[]"); } catch (_) { return []; }
  }

  function saveMyPreset(name, patchObj) {
    const list = getMyPresets();
    list.unshift({ id: `p_${Date.now()}`, name, patch: { ...DEFAULT_PATCH(), ...patchObj } });
    localStorage.setItem("cb_android_my_presets", JSON.stringify(list));
    renderPresets();
    toast(`Preset "${name}" salvo!`);
  }

  function patchSummary(p) {
    const amp = `${String(p.type_slot).padStart(2, "0")} ${PREAMP_SHORT[(p.type_slot || 1) - 1]}`;
    const dly = `${Math.round(60 + (p.delay_time / 100) * 740)}ms`;
    const ir = IR_SHORT[(p.ir_cab_slot || 1) - 1];
    return `${amp} · Delay ${dly} · ${ir}`;
  }

  function renderPresets() {
    const listEl = document.getElementById("presets-list");
    if (!listEl) return;
    const myAll = getMyPresets();
    const q = (state.localFilter || "").trim().toLowerCase();
    const my = q ? myAll.filter((x) => `${x.name}`.toLowerCase().includes(q)) : myAll;
    const builtins = q
      ? state.builtinPresets.filter((x) => `${x.name} ${x.artist}`.toLowerCase().includes(q))
      : state.builtinPresets.slice(0, 12);

    const totalCount = 3 + myAll.length + state.builtinPresets.length;
    const countSub = document.getElementById("presets-count-sub");
    if (countSub && state.presetsSubTab === "local") {
      countSub.textContent = `${totalCount} TIMBRES NA MEMÓRIA`;
    }

    const hwHtml = q ? "" : ["A", "B", "C"].map((s) => {
      const sp = state.slots[s];
      const isAct = state.slot === s;
      const title = `${PREAMP_SHORT[(sp.type_slot || 1) - 1]} · ${IR_SHORT[(sp.ir_cab_slot || 1) - 1]}`;
      return `
        <article class="preset-card ${isAct ? "active" : ""}">
          <header class="preset-card-head">
            <h2 class="preset-card-title">${title}</h2>
            <div class="preset-badges">
              ${isAct ? `<span class="mono-green">ATIVO</span>` : ""}
              <span class="${isAct ? "mono-amber" : "mono-muted"}">SLOT ${s}</span>
            </div>
          </header>
          <p class="preset-card-sub">${patchSummary(sp)}</p>
          <footer class="preset-card-foot">
            <button type="button" class="btn-elevated" data-save-slot="${s}">${isAct ? "Sobrescrever" : "Salvar aqui"}</button>
            <button type="button" class="${isAct ? "btn-primary" : "btn-outline-amber"}" data-load-slot="${s}">${isAct ? "Carregado" : "Carregar"}</button>
          </footer>
        </article>`;
    }).join("");

    const myHtml = my.map((item, i) => `
      <article class="preset-card">
        <header class="preset-card-head">
          <h2 class="preset-card-title">${escapeHtml(item.name)}</h2>
          <span class="mono-muted">BANCO ${String(i + 1).padStart(2, "0")}</span>
        </header>
        <p class="preset-card-sub">${escapeHtml(patchSummary(item.patch))}</p>
        <footer class="preset-card-foot">
          <button type="button" class="btn-elevated" data-del-my="${escapeHtml(item.id)}" data-del-name="${escapeHtml(item.name)}">Excluir</button>
          <button type="button" class="btn-outline-amber" data-load-my="${escapeHtml(item.id)}">Carregar</button>
        </footer>
      </article>`).join("");

    const biHtml = builtins.map((item) => {
      const realIdx = state.builtinPresets.indexOf(item);
      return `
      <article class="preset-card">
        <header class="preset-card-head">
          <h2 class="preset-card-title">${escapeHtml(item.name)}</h2>
          <span class="mono-muted">${escapeHtml(item.artist)}</span>
        </header>
        <p class="preset-card-sub">${escapeHtml(patchSummary(item.patch))}</p>
        <footer class="preset-card-foot">
          <button type="button" class="btn-outline-amber" data-load-bi="${realIdx}">Carregar</button>
        </footer>
      </article>`;
    }).join("");

    listEl.innerHTML = (hwHtml + myHtml + biHtml) || `<div class="empty-state-box">Nenhum preset local encontrado para "${escapeHtml(q)}".</div>`;

    listEl.querySelectorAll("[data-load-slot]").forEach((b) => b.addEventListener("click", () => {
      const s = b.dataset.loadSlot;
      applyPatchLive(state.slots[s], s);
    }));
    listEl.querySelectorAll("[data-save-slot]").forEach((b) => b.addEventListener("click", () => {
      const s = b.dataset.saveSlot;
      state.slots[s] = { ...state.patch };
      saveToFlash(s, state.slots[s]);
      renderPedal();
      renderPresets();
    }));
    listEl.querySelectorAll("[data-load-my]").forEach((b) => b.addEventListener("click", () => {
      const found = getMyPresets().find((x) => x.id === b.dataset.loadMy);
      if (found) applyPatchLive(found.patch, state.slot);
    }));
    listEl.querySelectorAll("[data-del-my]").forEach((b) => b.addEventListener("click", () => {
      const delId = b.dataset.delMy;
      const delName = b.dataset.delName || "este preset";
      askConfirm("Excluir preset", `Tem certeza que deseja excluir "${delName}"?`, () => {
        localStorage.setItem("cb_android_my_presets", JSON.stringify(getMyPresets().filter((x) => x.id !== delId)));
        renderPresets();
        toast("Preset excluído.");
      });
    }));
    listEl.querySelectorAll("[data-load-bi]").forEach((b) => b.addEventListener("click", () => {
      const item = state.builtinPresets[Number(b.dataset.loadBi)];
      if (item) applyPatchLive(item.patch, state.slot);
    }));
  }

  /* ==================== BIBLIOTECA DA COMUNIDADE ONLINE ==================== */
  function renderCommunityList() {
    const listEl = document.getElementById("community-list");
    const statusEl = document.getElementById("community-status");
    const pagEl = document.getElementById("community-pagination");
    const pageLbl = document.getElementById("comm-page-label");
    const prevBtn = document.getElementById("btn-comm-prev");
    const nextBtn = document.getElementById("btn-comm-next");
    const countSub = document.getElementById("presets-count-sub");
    if (!listEl) return;

    const c = state.community;
    if (state.offlineOnly) {
      if (statusEl) statusEl.textContent = "Modo 100% Offline ativo";
      if (pagEl) pagEl.classList.add("hidden");
      listEl.innerHTML = `<div class="empty-state-box">Modo 100% Offline ativado nas configurações. Desative-o para navegar nos presets da comunidade.</div>`;
      return;
    }
    if (c.loading) {
      if (statusEl) statusEl.textContent = "Buscando na comunidade...";
      listEl.innerHTML = `<div class="empty-state-box">Carregando timbres de cube-baby-presets.vercel.app...</div>`;
      return;
    }
    if (c.error) {
      if (statusEl) statusEl.textContent = "Sem conexão";
      if (pagEl) pagEl.classList.add("hidden");
      listEl.innerHTML = `<div class="empty-state-box">${escapeHtml(c.error)}</div>`;
      return;
    }
    if (!c.items.length) {
      if (statusEl) statusEl.textContent = "0 resultados";
      if (pagEl) pagEl.classList.add("hidden");
      listEl.innerHTML = `<div class="empty-state-box">Nenhum timbre encontrado para essa busca.</div>`;
      return;
    }

    const totalPages = Math.max(1, Math.ceil((c.total || c.items.length) / c.limit));
    if (statusEl) statusEl.textContent = `${c.total} timbres · pág. ${c.page}/${totalPages}`;
    if (countSub && state.presetsSubTab === "community") {
      countSub.textContent = `${c.total} TIMBRES NA COMUNIDADE`;
    }

    listEl.innerHTML = c.items.map((item, idx) => `
      <article class="preset-card">
        <header class="preset-card-head">
          <h2 class="preset-card-title">${escapeHtml(item.name)}</h2>
          <div class="preset-badges">
            <span class="vote-badge">▲ ${Number(item.vote_score || 0)}</span>
            <span class="mono-muted">${escapeHtml(item.author || "Comunidade")}</span>
          </div>
        </header>
        <p class="preset-card-sub">${escapeHtml(item.mapped_preamp || "")} · ${escapeHtml(item.mapped_ir || "")}</p>
        ${item.description ? `<p class="community-desc">${escapeHtml(item.description)}</p>` : ""}
        <footer class="preset-card-foot">
          <button type="button" class="btn-elevated" data-comm-save="${idx}">Salvar Local</button>
          <button type="button" class="btn-primary" data-comm-apply="${idx}">Aplicar no Pedal</button>
        </footer>
      </article>`).join("");

    listEl.querySelectorAll("[data-comm-apply]").forEach((b) => b.addEventListener("click", () => {
      const item = c.items[Number(b.dataset.commApply)];
      if (item?.patch) applyPatchLive(item.patch, state.slot);
    }));
    listEl.querySelectorAll("[data-comm-save]").forEach((b) => b.addEventListener("click", () => {
      const item = c.items[Number(b.dataset.commSave)];
      if (item?.patch) saveMyPreset(`${item.name} (${item.author || "Comunidade"})`, item.patch);
    }));

    if (pagEl) pagEl.classList.toggle("hidden", totalPages <= 1);
    if (pageLbl) pageLbl.textContent = `Página ${c.page} / ${totalPages}`;
    if (prevBtn) prevBtn.disabled = c.page <= 1;
    if (nextBtn) nextBtn.disabled = c.page >= totalPages;
  }

  function loadCommunityPresets(pageOverride = null) {
    const c = state.community;
    if (pageOverride !== null) c.page = Math.max(1, pageOverride);
    if (state.offlineOnly) { renderCommunityList(); return; }
    if (!native || typeof native.searchCommunityPresetsJson !== "function") {
      c.error = "Biblioteca online disponível no aplicativo Android instalado (APK).";
      renderCommunityList();
      return;
    }
    c.loading = true;
    c.error = "";
    renderCommunityList();
    setTimeout(() => {
      try {
        const raw = native.searchCommunityPresetsJson(c.query || "", c.sort || "popular", c.page, c.limit);
        const data = JSON.parse(raw);
        if (data.ok) {
          c.items = Array.isArray(data.presets) ? data.presets : [];
          c.total = Number(data.total || c.items.length);
          c.loaded = true;
          c.error = "";
        } else {
          c.items = [];
          c.error = data.error || "Falha ao consultar biblioteca da comunidade.";
        }
      } catch (_) {
        c.items = [];
        c.error = "Erro ao ler resposta da biblioteca da comunidade.";
      } finally {
        c.loading = false;
        renderCommunityList();
      }
    }, 20);
  }

  async function loadCatalogPresets() {
    try {
      const res = await fetch("./android_catalog.json");
      if (!res.ok) return;
      const cat = await res.json();
      const flat = [];
      (cat.famous_packs || []).forEach((pk) => {
        (pk.presets || []).forEach((pr) => {
          flat.push({ name: pr.song_name || pr.name, artist: pr.artist || pk.name, patch: pr.patch });
        });
      });
      state.builtinPresets = flat;
      renderPresets();
    } catch (_) {}
  }

  /* ==================== BOOTSTRAP ==================== */
  window.addEventListener("DOMContentLoaded", () => {
    document.getElementById("sel-preamp").innerHTML = PREAMPS.map((n, i) => `<option value="${i + 1}">${n}</option>`).join("");
    document.getElementById("sel-ir").innerHTML = IR_CABS.map((n, i) => `<option value="${i + 1}">${n}</option>`).join("");

    document.getElementById("sel-preamp").addEventListener("change", (e) => setKnob("type_slot", Number(e.target.value)));
    document.getElementById("sel-ir").addEventListener("change", (e) => setKnob("ir_cab_slot", Number(e.target.value)));

    document.querySelectorAll("[data-slot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.slot = btn.dataset.slot;
        state.patch = { ...state.slots[state.slot] };
        renderPedal();
        renderPresets();
        toast(`Slot ${state.slot} selecionado`);
      });
    });

    document.querySelectorAll("[data-sw]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.sw;
        recordHistory(true);
        const next = !state.patch[key];
        state.patch[key] = next;
        state.slots[state.slot][key] = next;
        renderPedal();
        sendParamLive(key, next ? 1 : 0);
      });
    });

    document.getElementById("btn-undo")?.addEventListener("click", undoPatch);
    document.getElementById("btn-redo")?.addEventListener("click", redoPatch);
    updateUndoButtons();

    document.getElementById("btn-live-toggle").addEventListener("click", (e) => {
      state.liveSync = !state.liveSync;
      e.currentTarget.classList.toggle("on", state.liveSync);
      e.currentTarget.setAttribute("aria-checked", String(state.liveSync));
      toast(state.liveSync ? "Controle Ao Vivo ATIVADO" : "Modo Offline (sem enviar USB)");
    });

    document.getElementById("btn-read-pedal").addEventListener("click", () => readFromPedal(false));
    document.getElementById("btn-save-flash").addEventListener("click", () => saveToFlash());

    document.getElementById("btn-usb-status").addEventListener("click", () => {
      if (native) native.connectUsb();
      setTimeout(() => refreshUsbStatus(true), 450);
      toast("Verificando Cube Baby USB-OTG...");
    });

    document.getElementById("btn-open-diag").addEventListener("click", () => {
      refreshUsbStatus(false);
      document.getElementById("diag-modal").classList.remove("hidden");
    });
    document.getElementById("btn-close-diag").addEventListener("click", () => document.getElementById("diag-modal").classList.add("hidden"));
    document.getElementById("btn-diag-reconnect").addEventListener("click", () => {
      if (native) native.connectUsb();
      setTimeout(() => refreshUsbStatus(true), 500);
    });
    document.getElementById("btn-diag-read").addEventListener("click", () => {
      readFromPedal(false);
      setTimeout(() => refreshUsbStatus(false), 300);
    });

    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.addEventListener("click", () => {
        const v = b.dataset.view;
        document.querySelectorAll(".nav-btn").forEach((x) => x.classList.toggle("active", x === b));
        document.querySelectorAll(".view").forEach((s) => s.classList.toggle("active", s.id === `view-${v}`));
        window.scrollTo({ top: 0, behavior: "instant" });
      });
    });

    document.getElementById("btn-tuner-toggle")?.addEventListener("click", toggleTuner);
    document.getElementById("tuner-tuning-sel")?.addEventListener("change", (e) => {
      tunerTuning = e.target.value;
      tunerFreqHist = [];
      tunerSmoothFreq = 0;
      renderAndroidTunerStrings();
      const strings = TUNINGS[tunerTuning] || TUNINGS["E Standard"];
      const target = tunerLockedIdx >= 0 ? strings[tunerLockedIdx] : null;
      if (target) {
        const nEl = document.getElementById("tuner-note");
        const fEl = document.getElementById("tuner-freq");
        if (nEl) nEl.textContent = target.note;
        if (fEl) fEl.textContent = `Alvo ${target.freq.toFixed(1)} Hz`;
      }
    });
    renderAndroidTunerStrings();

    document.querySelectorAll(".genre-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        document.querySelectorAll(".genre-chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        document.getElementById("ai-prompt").value = chip.dataset.prompt;
      });
    });

    document.getElementById("btn-ai-generate").addEventListener("click", generateAiTone);
    document.getElementById("btn-ai-apply").addEventListener("click", () => {
      if (state.lastAiResult) applyPatchLive(state.lastAiResult.patch, state.slot);
    });
    document.getElementById("btn-ai-save").addEventListener("click", () => {
      if (state.lastAiResult) saveMyPreset(state.lastAiResult.name, state.lastAiResult.patch);
    });

    document.getElementById("btn-save-current-preset").addEventListener("click", () => {
      const name = `${PREAMP_SHORT[state.patch.type_slot - 1]} (Slot ${state.slot})`;
      saveMyPreset(name, state.patch);
    });

    /* Sub-abas de Presets (Local vs Comunidade Online) */
    const switchPresetsSubTab = (tab) => {
      state.presetsSubTab = tab;
      const isComm = tab === "community";
      document.getElementById("btn-tab-local")?.classList.toggle("active", !isComm);
      document.getElementById("btn-tab-local")?.setAttribute("aria-selected", String(!isComm));
      document.getElementById("btn-tab-community")?.classList.toggle("active", isComm);
      document.getElementById("btn-tab-community")?.setAttribute("aria-selected", String(isComm));
      document.getElementById("local-presets-panel")?.classList.toggle("hidden", isComm);
      document.getElementById("community-presets-panel")?.classList.toggle("hidden", !isComm);
      if (isComm) {
        if (!state.community.loaded && !state.community.loading) loadCommunityPresets(1);
        else renderCommunityList();
      } else {
        renderPresets();
      }
    };
    document.getElementById("btn-tab-local")?.addEventListener("click", () => switchPresetsSubTab("local"));
    document.getElementById("btn-tab-community")?.addEventListener("click", () => switchPresetsSubTab("community"));

    let localSearchTimer = null;
    document.getElementById("local-preset-search")?.addEventListener("input", (e) => {
      state.localFilter = e.target.value;
      clearTimeout(localSearchTimer);
      localSearchTimer = setTimeout(renderPresets, 200);
    });

    let commSearchTimer = null;
    const commInput = document.getElementById("community-search");
    commInput?.addEventListener("input", (e) => {
      state.community.query = e.target.value;
      clearTimeout(commSearchTimer);
      commSearchTimer = setTimeout(() => loadCommunityPresets(1), 350);
    });
    document.getElementById("btn-community-search")?.addEventListener("click", () => {
      state.community.query = commInput?.value || "";
      loadCommunityPresets(1);
    });
    document.getElementById("community-sort")?.addEventListener("change", (e) => {
      state.community.sort = e.target.value;
      loadCommunityPresets(1);
    });
    document.getElementById("btn-comm-prev")?.addEventListener("click", () => loadCommunityPresets(state.community.page - 1));
    document.getElementById("btn-comm-next")?.addEventListener("click", () => loadCommunityPresets(state.community.page + 1));

    /* Modo 100% Offline */
    const syncOfflineUi = () => {
      const btn = document.getElementById("btn-offline-mode");
      const lbl = document.getElementById("offline-mode-lbl");
      if (btn) {
        btn.classList.toggle("on", state.offlineOnly);
        btn.setAttribute("aria-checked", String(state.offlineOnly));
      }
      if (lbl) lbl.textContent = state.offlineOnly ? "ON" : "OFF";
    };
    syncOfflineUi();
    document.getElementById("btn-offline-mode")?.addEventListener("click", () => {
      state.offlineOnly = !state.offlineOnly;
      localStorage.setItem("cb_android_offline_only", state.offlineOnly ? "1" : "0");
      syncOfflineUi();
      if (state.presetsSubTab === "community") renderCommunityList();
      toast(state.offlineOnly ? "Modo 100% Offline ativado." : "Modo Online liberado.");
    });

    /* Modal de Confirmação */
    const closeConfirm = () => {
      document.getElementById("confirm-modal")?.classList.add("hidden");
      _confirmCb = null;
    };
    document.getElementById("btn-confirm-cancel")?.addEventListener("click", closeConfirm);
    document.getElementById("btn-confirm-ok")?.addEventListener("click", () => {
      const fn = _confirmCb;
      closeConfirm();
      if (fn) fn();
    });

    window.addEventListener("android-usb-changed", () => refreshUsbStatus(true));

    /* Auto-atualização do App Android via GitHub Releases */
    let androidUpdateInfo = null;
    const updBanner = document.getElementById("update-banner");
    const updBannerText = document.getElementById("update-banner-text");
    const updStatusEl = document.getElementById("android-update-status");
    const updCheckBtn = document.getElementById("btn-android-check-update");
    const updInstallBtn = document.getElementById("btn-android-install-update");

    function checkAndroidUpdate(silent) {
      if (state.offlineOnly) {
        if (!silent && updStatusEl) updStatusEl.textContent = "Desative o Modo 100% Offline para verificar.";
        return;
      }
      if (!window.AndroidCubeBaby || typeof window.AndroidCubeBaby.checkAppUpdateJson !== "function") {
        if (!silent && updStatusEl) updStatusEl.textContent = "Disponível apenas no APK instalado.";
        return;
      }
      if (!silent && updStatusEl) updStatusEl.textContent = "Verificando no GitHub...";
      setTimeout(() => {
        try {
          const data = JSON.parse(window.AndroidCubeBaby.checkAppUpdateJson());
          androidUpdateInfo = data;
          if (!data.ok) {
            if (!silent && updStatusEl) updStatusEl.textContent = data.error || "Erro ao consultar GitHub.";
            return;
          }
          if (data.update_available && data.asset_url) {
            const sizeMb = data.asset_size ? ` (${(data.asset_size / (1024 * 1024)).toFixed(1)} MB)` : "";
            if (updStatusEl) updStatusEl.textContent = `Nova v${data.latest_version} disponível${sizeMb} (atual v${data.current_version})`;
            updInstallBtn?.classList.remove("hidden");
            if (updBannerText) updBannerText.textContent = `Nova versão v${data.latest_version} disponível!`;
            updBanner?.classList.remove("hidden");
          } else {
            if (updStatusEl) updStatusEl.textContent = `Atualizado (v${data.current_version})`;
            updInstallBtn?.classList.add("hidden");
            updBanner?.classList.add("hidden");
            if (!silent) toast(`Você já está na última versão (v${data.current_version}).`);
          }
        } catch (err) {
          if (!silent && updStatusEl) updStatusEl.textContent = "Falha ao verificar atualizações.";
        }
      }, 40);
    }

    function installAndroidUpdate() {
      if (!androidUpdateInfo || !androidUpdateInfo.asset_url) {
        checkAndroidUpdate(false);
        return;
      }
      if (!window.AndroidCubeBaby || typeof window.AndroidCubeBaby.installAppUpdateJson !== "function") return;
      if (updStatusEl) updStatusEl.textContent = "Baixando APK... aguarde alguns segundos.";
      toast("Baixando nova versão do APK...");
      if (updInstallBtn) updInstallBtn.disabled = true;
      setTimeout(() => {
        try {
          const res = JSON.parse(window.AndroidCubeBaby.installAppUpdateJson(androidUpdateInfo.asset_url, androidUpdateInfo.asset_name || "CubeBabyStudio-update.apk"));
          if (res.ok) {
            if (updStatusEl) updStatusEl.textContent = res.message || "Instalador aberto.";
            toast(res.message || "Confirme a atualização no Android.");
          } else {
            if (updStatusEl) updStatusEl.textContent = res.error || "Erro ao baixar APK.";
            toast(res.error || "Erro ao baixar APK.");
          }
        } catch (err) {
          if (updStatusEl) updStatusEl.textContent = "Erro ao instalar atualização.";
        } finally {
          if (updInstallBtn) updInstallBtn.disabled = false;
        }
      }, 60);
    }

    updCheckBtn?.addEventListener("click", () => checkAndroidUpdate(false));
    updInstallBtn?.addEventListener("click", installAndroidUpdate);
    document.getElementById("btn-banner-update")?.addEventListener("click", installAndroidUpdate);
    document.getElementById("btn-banner-dismiss")?.addEventListener("click", () => updBanner?.classList.add("hidden"));

    /* Comparador A/B Instantâneo no Pedal Android */
    const abAndroid = { active: "A", A: null, B: null };
    const abAndroidBtn = document.getElementById("btn-android-ab");
    abAndroidBtn?.addEventListener("click", () => {
      abAndroid[abAndroid.active] = { ...state.patch };
      const next = abAndroid.active === "A" ? "B" : "A";
      if (!abAndroid[next]) abAndroid[next] = { ...state.patch };
      abAndroid.active = next;
      abAndroidBtn.textContent = next;
      abAndroidBtn.style.borderColor = next === "B" ? "var(--primary)" : "";
      abAndroidBtn.style.color = next === "B" ? "var(--primary)" : "";
      applyPatchLive({ ...abAndroid[next] }, state.slot);
      toast(`Comparador A/B: lado ${next}`);
    });

    renderPedal();
    renderPresets();
    loadCatalogPresets();
    refreshUsbStatus(true);
    setInterval(() => { if (!document.hidden) refreshUsbStatus(false); }, 3000);
    setTimeout(() => checkAndroidUpdate(true), 3500);
  });
})();
