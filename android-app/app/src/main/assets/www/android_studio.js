/* CubeBaby Studio Android — Direct Native USB-OTG Controller (Zero PC Bloat) */
(function () {
  const native = window.AndroidCubeBaby || null;

  const PREAMPS = [
    "1. US Clean (Fender Twin)",
    "2. US Crunch (Fender Tweed)",
    "3. UK Clean (Vox AC30)",
    "4. UK Crunch (Marshall JCM)",
    "5. Coral OD (Marshall Plexi)",
    "6. US High Gain (Mesa Recto)",
    "7. UK High Gain (Marshall JVM)",
    "8. 5150 Metal (Peavey 5150)",
    "9. Lead Solo (Soldano/Bogner)",
  ];

  const IR_CABS = [
    "1. IR OFF (Direct)",
    "2. Fender 1x12 Twin",
    "3. Marshall 1960AV 4x12",
    "4. Mesa Boogie 4x12 Recto",
    "5. Vox 2x12 Alnico",
    "6. Bogner 4x12 V30",
    "7. Orange 4x12 PPC",
    "8. Engl 4x12 Pro",
    "9. Custom Slot 9",
  ];

  const KNOBS = {
    type_slot: { label: "TYPE", min: 1, max: 9, step: 1, def: 5 },
    gain: { label: "GAIN", min: 0, max: 100, step: 1, def: 60 },
    tone: { label: "TONE", min: 0, max: 100, step: 1, def: 55 },
    mod: { label: "MOD", min: 0, max: 100, step: 1, def: 50 },
    delay_time: { label: "TIME", min: 0, max: 100, step: 1, def: 42 },
    delay_fb: { label: "FB", min: 0, max: 100, step: 1, def: 28 },
    delay_mix: { label: "MIX", min: 0, max: 100, step: 1, def: 20 },
    reverb: { label: "REVERB", min: 0, max: 100, step: 1, def: 30 },
    ir_cab_slot: { label: "IR CAB", min: 1, max: 9, step: 1, def: 3 },
    volume: { label: "VOLUME", min: 0, max: 100, step: 1, def: 75 },
  };

  const DEFAULT_PATCH = () => ({
    type_slot: 5, gain: 60, tone: 55, mod: 50,
    delay_time: 42, delay_fb: 28, delay_mix: 20,
    reverb: 30, ir_cab_slot: 3, volume: 75,
    footswitch_c_preamp: true, footswitch_b_mod_delay: true, footswitch_a_reverb_ir: true,
  });

  const state = {
    slot: "A",
    liveSync: true,
    usbConnected: false,
    usbLabel: "Desconectada",
    slots: { A: DEFAULT_PATCH(), B: DEFAULT_PATCH(), C: DEFAULT_PATCH() },
    patch: DEFAULT_PATCH(),
    builtinPresets: [],
    lastAiResult: null,
    bpm: 120,
    tapTimes: [],
    metroTimer: null,
    audioCtx: null,
    tunerRunning: false,
    tunerStream: null,
    tunerRaf: 0,
  };

  let toastTimer = null;
  function toast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2400);
  }

  function modLabel(v) {
    if (v <= 43) return `Chorus ${Math.max(5, Math.round(((43 - v) / 43) * 100))}%`;
    if (v >= 57) return `Phaser ${Math.max(5, Math.round(((v - 57) / 43) * 100))}%`;
    return "OFF";
  }

  function knobText(k, v) {
    if (k === "type_slot") return `Amp ${v}`;
    if (k === "ir_cab_slot") return v === 1 ? "OFF" : `IR ${v}`;
    if (k === "mod") return modLabel(v);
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

  function knobSVG(k, v) {
    const m = KNOBS[k];
    const ratio = (v - m.min) / (m.max - m.min);
    const angle = -140 + ratio * 280;
    const lit = isLit(k);
    const r = 30;
    const circ = 2 * Math.PI * r;
    const span = circ * (280 / 360);
    const fill = Math.max(0, Math.min(span, span * ratio));
    const color = lit ? (k === "mod" ? "#55C78A" : "#E69A43") : "#4A5260";
    return `
      <svg viewBox="0 0 74 74" width="74" height="74" aria-hidden="true">
        <circle cx="37" cy="37" r="${r}" fill="none" stroke="#2B3038" stroke-width="3.2"
          stroke-dasharray="${span.toFixed(1)} ${circ.toFixed(1)}" stroke-linecap="round" transform="rotate(130 37 37)"/>
        <circle cx="37" cy="37" r="${r}" fill="none" stroke="${color}" stroke-width="3.4"
          stroke-dasharray="${fill.toFixed(1)} ${circ.toFixed(1)}" stroke-linecap="round" transform="rotate(130 37 37)"/>
        <circle cx="37" cy="37" r="22.5" fill="#252930" stroke="#3F4652" stroke-width="1.3"/>
        <circle cx="37" cy="37" r="19" fill="#17191D"/>
        <g transform="rotate(${angle} 37 37)">
          <line x1="37" y1="37" x2="37" y2="18.5" stroke="${lit ? color : "#9299A3"}" stroke-width="3" stroke-linecap="round"/>
        </g>
      </svg>`;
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

  function applyPatchLive(patchObj) {
    state.patch = { ...DEFAULT_PATCH(), ...patchObj };
    state.slots[state.slot] = { ...state.patch };
    renderPedal();
    if (native && state.usbConnected) {
      try {
        const res = JSON.parse(native.applyPatchLiveJson(state.slot, JSON.stringify(state.patch)));
        if (res.ok) toast(`Timbre enviado ao vivo para Slot ${state.slot}`);
      } catch (_) {}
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
      if (chip && lbl) {
        chip.classList.toggle("online", state.usbConnected);
        chip.classList.toggle("offline", !state.usbConnected);
        lbl.textContent = state.usbConnected ? "Conectada" : "Desconectada";
      }
      const diagInfo = document.getElementById("diag-device-info");
      const diagLogs = document.getElementById("diag-logs");
      if (diagInfo) diagInfo.textContent = `${state.usbConnected ? "CONECTADA" : "DESCONECTADA"} • ${state.usbLabel}`;
      if (diagLogs && Array.isArray(st.troubleshooting)) {
        diagLogs.textContent = st.troubleshooting.length ? st.troubleshooting.join("\n") : "Sem logs USB ainda.";
      }
      if (state.usbConnected && !wasConn && autoRead) {
        setTimeout(() => readFromPedal(true), 350);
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
        toast("Slots A, B e C lidos da Cube Baby!");
      } else if (!silent) {
        toast(res.error || "Sem resposta da Cube Baby");
      }
    } catch (_) {
      if (!silent) toast("Erro ao ler Cube Baby");
    }
  }

  function saveToFlash() {
    if (!native) { toast("Disponível apenas no APK Android"); return; }
    try {
      const res = JSON.parse(native.writeSinglePresetJson(state.slot, JSON.stringify(state.patch)));
      if (res.ok) toast(`Gravado na Flash da Cube Baby (Slot ${state.slot})!`);
      else toast(res.error || "Falha ao gravar na Flash");
    } catch (_) {
      toast("Erro ao gravar na Flash");
    }
  }

  /* ==================== RENDER PEDAL & KNOB INTERACTION ==================== */
  function setKnob(key, raw) {
    const m = KNOBS[key];
    const v = Math.max(m.min, Math.min(m.max, Math.round(raw / m.step) * m.step));
    if (state.patch[key] === v) return;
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
      const existing = slotEl.querySelector(".knob-touch");
      if (existing) {
        existing.innerHTML = knobSVG(k, v);
        slotEl.querySelector(".knob-val").textContent = knobText(k, v);
        return;
      }
      slotEl.innerHTML = `
        <div class="knob-touch" data-drag="${k}">${knobSVG(k, v)}</div>
        <div class="knob-lbl">${KNOBS[k].label}</div>
        <div class="knob-val">${knobText(k, v)}</div>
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

    const modBadge = document.getElementById("mod-mode-badge");
    if (modBadge) modBadge.textContent = `MOD: ${modLabel(p.mod)}`;

    document.getElementById("card-preamp")?.classList.toggle("bypassed", !p.footswitch_c_preamp);
    document.getElementById("card-mod")?.classList.toggle("bypassed", !p.footswitch_b_mod_delay);
    document.getElementById("card-rev")?.classList.toggle("bypassed", !p.footswitch_a_reverb_ir);

    document.querySelectorAll("[data-sw]").forEach((btn) => {
      btn.classList.toggle("active", !!p[btn.dataset.sw]);
    });

    document.querySelectorAll("[data-slot]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.slot === state.slot);
    });

    const title = `${PREAMPS[p.type_slot - 1]?.replace(/^\d+\.\s*/, "") || "Amp"} • ${IR_CABS[p.ir_cab_slot - 1]?.replace(/^\d+\.\s*/, "") || "IR"}`;
    const b1 = document.getElementById("tone-summary-title");
    const b2 = document.getElementById("stage-fs-title");
    if (b1) b1.textContent = title;
    if (b2) b2.textContent = title;
  }

  /* ==================== TUNER & METRONOME ==================== */
  const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  function autoCorrelate(buf, sr) {
    let rms = 0;
    for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
    if (Math.sqrt(rms / buf.length) < 0.012) return -1;
    let bestOff = -1, bestCorr = 0;
    for (let off = 24; off < 900; off++) {
      let c = 0;
      for (let i = 0; i < buf.length - off; i++) c += buf[i] * buf[i + off];
      if (c > bestCorr) { bestCorr = c; bestOff = off; }
    }
    return bestOff > 0 ? sr / bestOff : -1;
  }

  async function toggleTuner() {
    const btn = document.getElementById("btn-tuner-toggle");
    if (state.tunerRunning) {
      state.tunerRunning = false;
      cancelAnimationFrame(state.tunerRaf);
      state.tunerStream?.getTracks().forEach((t) => t.stop());
      state.tunerStream = null;
      btn.textContent = "Iniciar Afinador";
      document.getElementById("tuner-note").textContent = "--";
      document.getElementById("tuner-freq").textContent = "Afinador desligado";
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const ctx = state.audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      state.audioCtx = ctx;
      if (ctx.state === "suspended") await ctx.resume();
      const src = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser();
      an.fftSize = 2048;
      src.connect(an);
      const buf = new Float32Array(an.fftSize);
      state.tunerStream = stream;
      state.tunerRunning = true;
      btn.textContent = "Parar Afinador";

      const tick = () => {
        if (!state.tunerRunning) return;
        an.getFloatTimeDomainData(buf);
        const freq = autoCorrelate(buf, ctx.sampleRate);
        if (freq > 60 && freq < 1100) {
          const midi = 69 + 12 * Math.log2(freq / 440);
          const nearest = Math.round(midi);
          const cents = Math.round((midi - nearest) * 100);
          const note = NOTE_NAMES[((nearest % 12) + 12) % 12];
          const ok = Math.abs(cents) <= 5;
          const nEl = document.getElementById("tuner-note");
          const ndEl = document.getElementById("tuner-needle");
          nEl.textContent = note;
          nEl.classList.toggle("in-tune", ok);
          document.getElementById("tuner-freq").textContent = `${freq.toFixed(1)} Hz`;
          document.getElementById("tuner-cents").textContent = `${cents > 0 ? "+" : ""}${cents} cents`;
          ndEl.style.left = `${Math.max(4, Math.min(96, 50 + cents))}%`;
          ndEl.classList.toggle("in-tune", ok);
        }
        state.tunerRaf = requestAnimationFrame(tick);
      };
      tick();
    } catch (_) {
      toast("Permita o acesso ao microfone para usar o afinador.");
    }
  }

  function handleTapTempo() {
    const now = performance.now();
    if (state.tapTimes.length && now - state.tapTimes[state.tapTimes.length - 1] > 2000) state.tapTimes = [];
    state.tapTimes.push(now);
    if (state.tapTimes.length > 5) state.tapTimes.shift();
    if (state.tapTimes.length >= 2) {
      let sum = 0;
      for (let i = 1; i < state.tapTimes.length; i++) sum += state.tapTimes[i] - state.tapTimes[i - 1];
      const avgMs = sum / (state.tapTimes.length - 1);
      state.bpm = Math.max(40, Math.min(240, Math.round(60000 / avgMs)));
      document.getElementById("bpm-readout").textContent = `${state.bpm} BPM`;
      const delayPct = Math.max(5, Math.min(100, Math.round((avgMs / 1000) * 100)));
      setKnob("delay_time", delayPct);
      if (state.patch.delay_mix === 0) setKnob("delay_mix", 25);
    }
  }

  function toggleMetronome() {
    const btn = document.getElementById("btn-metro-toggle");
    if (state.metroTimer) {
      clearInterval(state.metroTimer);
      state.metroTimer = null;
      btn.textContent = "Metrônomo: OFF";
      return;
    }
    const ctx = state.audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    state.audioCtx = ctx;
    let beat = 0;
    const click = () => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = beat % 4 === 0 ? 1100 : 750;
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.045);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.05);
      beat++;
    };
    click();
    state.metroTimer = setInterval(click, Math.round(60000 / state.bpm));
    btn.textContent = "Metrônomo: ON";
  }

  /* ==================== AI TONE ENGINEER ==================== */
  function offlineSmartPatch(prompt) {
    const t = prompt.toLowerCase();
    if (t.includes("metal") || t.includes("5150") || t.includes("metallica") || t.includes("pesado")) {
      return { name: "Metal High-Gain 5150", patch: { type_slot: 8, gain: 85, tone: 62, mod: 50, delay_time: 35, delay_fb: 20, delay_mix: 10, reverb: 15, ir_cab_slot: 4, volume: 80, footswitch_c_preamp: true, footswitch_b_mod_delay: false, footswitch_a_reverb_ir: true } };
    }
    if (t.includes("worship") || t.includes("clean") || t.includes("limpo") || t.includes("ambiente")) {
      return { name: "Clean Worship Ambiental", patch: { type_slot: 1, gain: 22, tone: 60, mod: 30, delay_time: 58, delay_fb: 48, delay_mix: 45, reverb: 68, ir_cab_slot: 2, volume: 82, footswitch_c_preamp: true, footswitch_b_mod_delay: true, footswitch_a_reverb_ir: true } };
    }
    if (t.includes("blues") || t.includes("mayer") || t.includes("srv") || t.includes("crunch")) {
      return { name: "Blues Crunch Quente", patch: { type_slot: 2, gain: 48, tone: 56, mod: 50, delay_time: 38, delay_fb: 22, delay_mix: 15, reverb: 38, ir_cab_slot: 2, volume: 78, footswitch_c_preamp: true, footswitch_b_mod_delay: true, footswitch_a_reverb_ir: true } };
    }
    return { name: "Rock Clássico Plexi", patch: { type_slot: 5, gain: 70, tone: 58, mod: 50, delay_time: 42, delay_fb: 26, delay_mix: 22, reverb: 32, ir_cab_slot: 3, volume: 80, footswitch_c_preamp: true, footswitch_b_mod_delay: true, footswitch_a_reverb_ir: true } };
  }

  async function generateAiTone() {
    const prompt = document.getElementById("ai-prompt").value.trim();
    if (!prompt) { toast("Digite uma música, artista ou estilo."); return; }
    const btn = document.getElementById("btn-ai-generate");
    btn.textContent = "Analisando timbre...";
    btn.disabled = true;

    const guitar = document.getElementById("ai-guitar").value;
    const pickup = document.getElementById("ai-pickup").value;
    const base = offlineSmartPatch(prompt);
    let explanation = `Timbre ajustado para ${guitar} (${pickup}): ${PREAMPS[base.patch.type_slot - 1]} + ${IR_CABS[base.patch.ir_cab_slot - 1]}.`;

    try {
      const res = await fetch("https://text.pollinations.ai/openai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "openai",
          messages: [{
            role: "user",
            content: `Você é engenheiro de timbre da pedaleira M-VAVE Cube Baby. Guitarra: ${guitar}, Captador: ${pickup}. Pedido: "${prompt}". Responda em 3 frases curtas em português explicando o timbre ideal.`
          }]
        })
      });
      if (res.ok) {
        const d = await res.json();
        if (d?.choices?.[0]?.message?.content) explanation = d.choices[0].message.content.trim();
      }
    } catch (_) {}

    state.lastAiResult = { name: prompt.slice(0, 36), patch: base.patch, explanation };
    document.getElementById("ai-res-title").textContent = state.lastAiResult.name.toUpperCase();
    document.getElementById("ai-res-text").textContent = explanation;
    document.getElementById("ai-res-params").innerHTML = [
      `TYPE ${base.patch.type_slot}`, `GAIN ${base.patch.gain}%`, `TONE ${base.patch.tone}%`,
      `MOD ${modLabel(base.patch.mod)}`, `DLY ${base.patch.delay_mix}%`, `REV ${base.patch.reverb}%`,
    ].map((x) => `<div class="ai-param-pill">${x}</div>`).join("");
    document.getElementById("ai-result-card").classList.remove("hidden");
    btn.textContent = "GERAR TIMBRE COM IA";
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

  function renderPresets() {
    const q = (document.getElementById("preset-search")?.value || "").toLowerCase();
    const my = getMyPresets().filter((p) => p.name.toLowerCase().includes(q));
    const myEl = document.getElementById("my-presets-list");
    myEl.innerHTML = my.length
      ? my.map((p) => `
        <div class="preset-item">
          <div><div class="preset-item-title">${p.name}</div><div class="preset-item-sub">Amp ${p.patch.type_slot} • Gain ${p.patch.gain}% • IR ${p.patch.ir_cab_slot}</div></div>
          <div class="preset-item-btns">
            <button class="primary-btn" data-apply-my="${p.id}" type="button">Aplicar Ao Vivo</button>
            <button class="sec-btn" data-del-my="${p.id}" type="button">Excluir</button>
          </div>
        </div>`).join("")
      : `<div class="tone-banner-sub">Nenhum preset salvo ainda. Toque em "+ Salvar Atual".</div>`;

    myEl.querySelectorAll("[data-apply-my]").forEach((b) => b.addEventListener("click", () => {
      const found = getMyPresets().find((x) => x.id === b.dataset.applyMy);
      if (found) applyPatchLive(found.patch);
    }));
    myEl.querySelectorAll("[data-del-my]").forEach((b) => b.addEventListener("click", () => {
      localStorage.setItem("cb_android_my_presets", JSON.stringify(getMyPresets().filter((x) => x.id !== b.dataset.delMy)));
      renderPresets();
    }));

    const bi = state.builtinPresets.filter((p) => `${p.name} ${p.artist}`.toLowerCase().includes(q));
    const biEl = document.getElementById("builtin-presets-list");
    biEl.innerHTML = bi.map((p, idx) => `
      <div class="preset-item">
        <div><div class="preset-item-title">${p.name}</div><div class="preset-item-sub">${p.artist} • Amp ${p.patch.type_slot} • IR ${p.patch.ir_cab_slot}</div></div>
        <div class="preset-item-btns">
          <button class="primary-btn" data-apply-bi="${idx}" type="button">Aplicar Ao Vivo</button>
        </div>
      </div>`).join("");
    biEl.querySelectorAll("[data-apply-bi]").forEach((b) => b.addEventListener("click", () => {
      const item = bi[Number(b.dataset.applyBi)];
      if (item) applyPatchLive(item.patch);
    }));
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
        toast(`Slot ${state.slot} selecionado`);
      });
    });

    document.querySelectorAll("[data-sw]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.sw;
        const next = !state.patch[key];
        state.patch[key] = next;
        state.slots[state.slot][key] = next;
        renderPedal();
        sendParamLive(key, next ? 1 : 0);
      });
    });

    document.getElementById("btn-live-toggle").addEventListener("click", (e) => {
      state.liveSync = !state.liveSync;
      e.currentTarget.classList.toggle("on", state.liveSync);
      toast(state.liveSync ? "Controle Ao Vivo ATIVADO" : "Modo Offline (sem enviar USB)");
    });

    document.getElementById("btn-read-pedal").addEventListener("click", () => readFromPedal(false));
    document.getElementById("btn-save-flash").addEventListener("click", saveToFlash);
    document.getElementById("btn-usb-status").addEventListener("click", () => {
      if (native) native.connectUsb();
      setTimeout(() => refreshUsbStatus(true), 400);
      toast("Verificando Cube Baby USB-OTG...");
    });

    document.getElementById("btn-open-diag").addEventListener("click", () => {
      refreshUsbStatus(false);
      document.getElementById("diag-modal").classList.remove("hidden");
    });
    document.getElementById("btn-close-diag").addEventListener("click", () => document.getElementById("diag-modal").classList.add("hidden"));
    document.getElementById("btn-diag-reconnect").addEventListener("click", () => { if (native) native.connectUsb(); setTimeout(() => refreshUsbStatus(true), 500); });
    document.getElementById("btn-diag-read").addEventListener("click", () => { readFromPedal(false); setTimeout(() => refreshUsbStatus(false), 300); });

    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.addEventListener("click", () => {
        const v = b.dataset.view;
        document.querySelectorAll(".nav-btn").forEach((x) => x.classList.toggle("active", x === b));
        document.querySelectorAll(".view").forEach((s) => s.classList.toggle("active", s.id === `view-${v}`));
        window.scrollTo({ top: 0, behavior: "instant" });
      });
    });

    document.getElementById("btn-tuner-toggle").addEventListener("click", toggleTuner);
    document.getElementById("btn-tap-tempo").addEventListener("click", handleTapTempo);
    document.getElementById("btn-metro-toggle").addEventListener("click", toggleMetronome);
    document.getElementById("btn-open-fullscreen-stage").addEventListener("click", () => document.getElementById("stage-fullscreen").classList.remove("hidden"));
    document.getElementById("btn-close-stage").addEventListener("click", () => document.getElementById("stage-fullscreen").classList.add("hidden"));

    document.getElementById("btn-toggle-guitar").addEventListener("click", () => document.getElementById("guitar-config-box").classList.toggle("hidden"));
    const updGuitarLbl = () => {
      document.getElementById("guitar-summary-lbl").textContent =
        `Guitarra: ${document.getElementById("ai-guitar").value} • ${document.getElementById("ai-pickup").value}`;
    };
    document.getElementById("ai-guitar").addEventListener("change", updGuitarLbl);
    document.getElementById("ai-pickup").addEventListener("change", updGuitarLbl);
    document.querySelectorAll(".chip-btn").forEach((c) => c.addEventListener("click", () => {
      document.getElementById("ai-prompt").value = c.dataset.prompt;
    }));
    document.getElementById("btn-ai-generate").addEventListener("click", generateAiTone);
    document.getElementById("btn-ai-apply").addEventListener("click", () => { if (state.lastAiResult) applyPatchLive(state.lastAiResult.patch); });
    document.getElementById("btn-ai-save").addEventListener("click", () => { if (state.lastAiResult) saveMyPreset(state.lastAiResult.name, state.lastAiResult.patch); });

    document.getElementById("preset-search").addEventListener("input", renderPresets);
    document.getElementById("btn-save-current-preset").addEventListener("click", () => {
      const name = `${PREAMPS[state.patch.type_slot - 1].replace(/^\d+\.\s*/, "")} (Slot ${state.slot})`;
      saveMyPreset(name, state.patch);
    });

    window.addEventListener("android-usb-changed", () => refreshUsbStatus(true));

    renderPedal();
    renderPresets();
    loadCatalogPresets();
    refreshUsbStatus(true);
    setInterval(() => refreshUsbStatus(false), 3000);
  });
})();
