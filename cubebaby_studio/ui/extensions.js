/* ==================== CUBEBABY STUDIO EXTENSIONS ====================
 * 1. Biblioteca da Comunidade (cube-baby-presets.vercel.app) — busca, aplicar e baixar offline
 * 2. Agente IA Engenheiro de Timbre + Perfil da Guitarra (Tagima TG-540 HSS e outras) + Chat
 * 3. Pedais Addon (FX Rack Web Audio DSP ao vivo no Monitor do PC + Import/Export .json)
 */

(() => {
  "use strict";

  const STORAGE_GUITAR_KEY = "cubebaby_guitar_profile_v1";
  const STORAGE_ADDONS_KEY = "cubebaby_addon_chain_v1";

  /* ==================== 1. PERFIL DA GUITARRA & AGENTE IA ==================== */
  const GUITAR_TIPS = {
    "Tagima TG-540 Stratocaster (HSS: 1 HB + 2 SC)": {
      short: "Tagima TG-540 HSS",
      tip: "Sua Tagima TG-540 HSS é super versátil: use Pos 1 (Humbucker ponte) para rock, metal e solos sem ruído; use Pos 4 (Braço+Meio) ou Pos 5 (Braço Single Coil) para clean cristalino, worship e blues quente.",
    },
    "Stratocaster SSS (3 Single Coils)": {
      short: "Strat SSS",
      tip: "Single Coils têm brilho estalado e saída menor: o agente compensa adicionando um pouco mais de ganho e segurando o Tone para evitar agudos estridentes.",
    },
    "Les Paul / SG (HH: 2 Humbuckers)": {
      short: "Les Paul HH",
      tip: "Humbuckers têm saída mais forte e médios encorpados: o agente mantém o ganho controlado e abre um pouco mais o Tone para definição.",
    },
    "Telecaster (SS: 2 Single Coils)": {
      short: "Telecaster SS",
      tip: "Ponte com twang marcante e braço doce: ótimo para crunch, country, blues e indie; o agente equilibra o brilho da ponte.",
    },
    "Superstrat / Metal (Humbuckers Ativos)": {
      short: "Superstrat Ativa",
      tip: "Captadores ativos entregam sinal muito alto e comprimido: o agente reduz o Gain do preamp para manter palm-mutes definidos.",
    },
    "Semi-Acústica / P90": {
      short: "Semi-Acústica / P90",
      tip: "P90 entrega mordida nos médios com ótima dinâmica: o agente evita excesso de ganho para preservar clareza e evitar microfonia.",
    },
  };

  function getGuitarContext() {
    const model = document.getElementById("agent-guitar-model")?.value || "Tagima TG-540 Stratocaster (HSS: 1 HB + 2 SC)";
    const rawPos = document.getElementById("agent-pickup-pos")?.value || "humbucker|bridge";
    const [pickup_type, pickup_position] = rawPos.split("|");
    const tuning = document.getElementById("agent-tuning")?.value || "E Standard";
    return {
      guitar_model: model,
      pickup_type: pickup_type || "humbucker",
      pickup_position: pickup_position || "bridge",
      tuning,
    };
  }

  function saveAndRefreshGuitarUI() {
    const ctx = getGuitarContext();
    localStorage.setItem(STORAGE_GUITAR_KEY, JSON.stringify({
      guitar_model: ctx.guitar_model,
      raw_pos: `${ctx.pickup_type}|${ctx.pickup_position}`,
      tuning: ctx.tuning,
    }));
    const info = GUITAR_TIPS[ctx.guitar_model] || {
      short: ctx.guitar_model,
      tip: "O agente ajusta ganho, tone e preamp automaticamente para sua guitarra.",
    };
    const badge = document.getElementById("agent-guitar-badge");
    const tipEl = document.getElementById("agent-guitar-tip");
    if (badge) badge.textContent = `${info.short} • ${ctx.tuning}`;
    if (tipEl) tipEl.innerHTML = `<strong>Dica para ${escapeHtml(info.short)}:</strong> ${escapeHtml(info.tip)}`;
  }

  function restoreGuitarUI() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_GUITAR_KEY) || "null");
      if (saved) {
        const mEl = document.getElementById("agent-guitar-model");
        const pEl = document.getElementById("agent-pickup-pos");
        const tEl = document.getElementById("agent-tuning");
        if (mEl && saved.guitar_model) mEl.value = saved.guitar_model;
        if (pEl && saved.raw_pos) pEl.value = saved.raw_pos;
        if (tEl && saved.tuning) tEl.value = saved.tuning;
      }
    } catch (_) {}
    saveAndRefreshGuitarUI();
  }

  async function downloadCommunityPreset(presetObj) {
    try {
      const res = await fetch("/api/community/site/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(presetObj),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Falha ao baixar preset");
      if (typeof loadPresets === "function") await loadPresets();
      showToast(`Preset "${presetObj.name}" salvo na sua biblioteca local!`);
    } catch (err) {
      showToast(`Erro ao baixar preset: ${err.message}`);
    }
  }

  function renderCommunityCard(p, prefix, idx) {
    const votes = p.vote_score ? `★ ${p.vote_score}` : "Comunidade";
    const desc = p.description ? `<div class="t3k-result-meta">${escapeHtml(p.description.slice(0, 110))}</div>` : "";
    const irHint = p.custom_ir?.url ? `<div class="t3k-result-meta" style="color:var(--accent-amber)">Inclui link de IR customizado do autor</div>` : "";
    return `
      <div class="t3k-result-card">
        <h4>${escapeHtml(p.name)}</h4>
        <div class="t3k-result-meta">Por <strong>${escapeHtml(p.author)}</strong> • ${votes}<br/>${escapeHtml(p.mapped_preamp)} + ${escapeHtml(p.mapped_ir)}</div>
        ${desc}
        ${irHint}
        <div class="t3k-result-actions">
          <button type="button" class="btn btn-primary btn-sm" data-${prefix}-apply="${idx}">Aplicar na Cube Baby</button>
          <button type="button" class="btn btn-ghost btn-sm" data-${prefix}-dl="${idx}">Baixar p/ Biblioteca</button>
        </div>
      </div>
    `;
  }

  function bindCommunityCardButtons(container, list, prefix) {
    container.querySelectorAll(`[data-${prefix}-apply]`).forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = list[Number(btn.getAttribute(`data-${prefix}-apply`))];
        if (!item?.patch) return;
        applyPatchToState(item.patch, true);
        switchTab("studio");
        showToast(`Preset "${item.name}" aplicado na Cube Baby!`);
      });
    });
    container.querySelectorAll(`[data-${prefix}-dl]`).forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = list[Number(btn.getAttribute(`data-${prefix}-dl`))];
        if (item) downloadCommunityPreset(item);
      });
    });
  }

  /* ==================== AGENTE IA: GERAR TIMBRE + BUSCA NO SITE ==================== */
  async function handleAgentGenerate(e) {
    e.preventDefault();
    const input = document.getElementById("agent-query-input");
    const box = document.getElementById("agent-result-box");
    const query = (input?.value || "").trim();
    if (!query || !box) return;

    const offlineOnly = typeof window.isOfflineMode === "function" && window.isOfflineMode();
    box.innerHTML = offlineOnly
      ? `<div class="engineer-output empty-state">Calculando timbre localmente (Modo 100% Offline)...</div>`
      : `<div class="engineer-output empty-state">Analisando timbre para sua guitarra e buscando presets reais em cube-baby-presets.vercel.app...</div>`;
    const guitar_context = getGuitarContext();

    try {
      const res = await fetch("/api/engineer/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query,
          guitar_context,
          mode: offlineOnly ? "offline" : "auto",
          include_community: !offlineOnly,
          offline_only: offlineOnly,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao gerar timbre");

      const patch = data.patch || {};
      const title = `${data.song_name || query}${data.artist ? " — " + data.artist : ""}`;
      const preampLbl = data.mapped_preamp || `Slot ${patch.type_slot || 1}`;
      const irLbl = data.mapped_ir || `Slot ${patch.ir_cab_slot || 1}`;
      const summary = data.analysis_summary || data.explanation || "Timbre calculado para a cadeia física da Cube Baby.";
      const guitarSetup = data.recommended_guitar_setup || "";
      const commMatches = Array.isArray(data.community_matches) ? data.community_matches : [];

      let commHtml = "";
      if (commMatches.length) {
        commHtml = `
          <div style="margin-top:16px">
            <h3 style="margin:0 0 8px 0;font-size:13px;font-family:var(--font-mono);color:var(--accent-amber);letter-spacing:0.06em;">PRESETS DA COMUNIDADE ENCONTRADOS (${commMatches.length})</h3>
            <div class="t3k-results-grid">
              ${commMatches.map((p, i) => renderCommunityCard(p, "agent-comm", i)).join("")}
            </div>
          </div>
        `;
      } else {
        commHtml = `<div class="t3k-result-meta" style="margin-top:12px">Nenhum preset com esse termo exato no catálogo online — mas a regulagem calculada acima já está pronta para sua guitarra!</div>`;
      }

      box.innerHTML = `
        <div class="t3k-result-card" style="border-color:var(--accent-amber)">
          <h4>${escapeHtml(title)}</h4>
          <div class="t3k-result-meta">
            <strong>Preamp:</strong> ${escapeHtml(preampLbl)} &nbsp;•&nbsp;
            <strong>IR Cab:</strong> ${escapeHtml(irLbl)} &nbsp;•&nbsp;
            <strong>Gain:</strong> ${patch.gain ?? 50}% &nbsp;•&nbsp;
            <strong>Tone:</strong> ${patch.tone ?? 50}% &nbsp;•&nbsp;
            <strong>Reverb:</strong> ${patch.reverb ?? 20}% &nbsp;•&nbsp;
            <strong>Delay Mix:</strong> ${patch.delay_mix ?? 0}%
          </div>
          <div style="font-size:13px;line-height:1.5;color:var(--text-primary)">${escapeHtml(summary)}</div>
          ${guitarSetup ? `<div class="notice-box notice-info" style="margin:4px 0"><strong>Ajuste na Guitarra:</strong> ${escapeHtml(guitarSetup)}</div>` : ""}
          <div class="t3k-result-actions">
            <button type="button" id="btn-agent-apply-main" class="btn btn-primary btn-sm">Aplicar na Cube Baby Agora</button>
            <button type="button" id="btn-agent-save-main" class="btn btn-ghost btn-sm">Salvar nos Meus Presets</button>
          </div>
        </div>
        ${commHtml}
      `;

      document.getElementById("btn-agent-apply-main")?.addEventListener("click", () => {
        applyPatchToState(patch, true);
        switchTab("studio");
        showToast(`Timbre "${data.song_name || query}" aplicado na Cube Baby!`);
      });
      document.getElementById("btn-agent-save-main")?.addEventListener("click", () => {
        openPresetModal({
          song_name: data.song_name || query,
          artist: data.artist || "Agente IA",
          section: data.section || "Principal",
          tone_type: data.tone_type || "overdrive",
          notes: guitarSetup || summary,
          patch: { ...patch },
        }, false);
      });
      bindCommunityCardButtons(box, commMatches, "agent-comm");
    } catch (err) {
      box.innerHTML = `<div class="notice-box notice-warn">Erro no Agente IA: ${escapeHtml(err.message)}</div>`;
    }
  }

  const agentChatHistory = [];
  function appendChatMsg(role, text) {
    const log = document.getElementById("agent-chat-log");
    if (!log) return;
    const div = document.createElement("div");
    div.className = `agent-msg ${role}`;
    div.textContent = text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  async function handleAgentChat(e) {
    e.preventDefault();
    const input = document.getElementById("agent-chat-input");
    const text = (input?.value || "").trim();
    if (!text) return;
    input.value = "";
    appendChatMsg("user", text);
    agentChatHistory.push({ role: "user", content: text });

    if (typeof window.isOfflineMode === "function" && window.isOfflineMode()) {
      appendChatMsg("assistant", "Modo 100% Offline está ativo. Desative no topo para usar o chat na nuvem, ou use o gerador de timbres acima que funciona 100% offline.");
      return;
    }

    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: agentChatHistory.slice(-10),
          guitar_context: getGuitarContext(),
          current_patch: typeof state !== "undefined" ? state.patch : null,
        }),
      });
      const data = await res.json();
      const reply = data.reply || data.message || data.error || "Não foi possível obter resposta do engenheiro agora.";
      appendChatMsg("assistant", reply);
      agentChatHistory.push({ role: "assistant", content: reply });
      if (data.suggested_patch && typeof applyPatchToState === "function") {
        applyPatchToState(data.suggested_patch, true);
        showToast("Ajuste sugerido pelo Engenheiro aplicado no pedal!");
      }
    } catch (err) {
      appendChatMsg("assistant", `Aviso: ${err.message}. Para chat livre com IA na nuvem, configure uma chave gratuita (Gemini/Groq/Ollama) ou use o gerador acima que funciona 100% offline.`);
    }
  }

  /* ==================== 2. BIBLIOTECA DA COMUNIDADE (SITE) ==================== */
  const commSiteState = { page: 1, total: 0, limit: 18, presets: [], loadedOnce: false };

  async function fetchCommunitySitePresets(page = 1) {
    const grid = document.getElementById("comm-site-grid");
    const status = document.getElementById("comm-site-status");
    const pageLbl = document.getElementById("comm-site-page");
    const prevBtn = document.getElementById("btn-comm-prev");
    const nextBtn = document.getElementById("btn-comm-next");
    if (!grid) return;

    const q = (document.getElementById("comm-site-search")?.value || "").trim();
    const sort = document.getElementById("comm-site-sort")?.value || "popular";
    commSiteState.page = Math.max(1, page);
    commSiteState.loadedOnce = true;

    if (typeof window.isOfflineMode === "function" && window.isOfflineMode()) {
      if (status) status.textContent = "Modo 100% Offline ativo";
      grid.innerHTML = `<div class="engineer-output empty-state">Modo 100% Offline ativo. Desative no topo para pesquisar presets online da comunidade.</div>`;
      return;
    }

    if (status) status.textContent = "Buscando presets na comunidade...";
    grid.innerHTML = `<div class="engineer-output empty-state">Carregando presets de cube-baby-presets.vercel.app...</div>`;

    try {
      const qs = new URLSearchParams({
        q,
        sort,
        page: String(commSiteState.page),
        limit: String(commSiteState.limit),
      });
      const res = await fetch(`/api/community/site/presets?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Falha ao consultar catálogo");

      const list = Array.isArray(data.presets) ? data.presets : [];
      commSiteState.presets = list;
      commSiteState.total = Number(data.total || list.length);

      if (status) {
        status.textContent = q
          ? `${commSiteState.total} preset(s) encontrado(s) para "${q}"`
          : `${commSiteState.total} presets disponíveis na comunidade`;
      }
      if (pageLbl) pageLbl.textContent = `Página ${commSiteState.page}`;
      if (prevBtn) prevBtn.disabled = commSiteState.page <= 1;
      if (nextBtn) nextBtn.disabled = commSiteState.page * commSiteState.limit >= commSiteState.total;

      if (!list.length) {
        grid.innerHTML = `<div class="engineer-output empty-state">Nenhum preset encontrado para "${escapeHtml(q)}". Tente termos como <strong>worship</strong>, <strong>metallica</strong>, <strong>strat</strong>, <strong>blues</strong> ou <strong>solo</strong>.</div>`;
        return;
      }

      grid.innerHTML = list.map((p, idx) => renderCommunityCard(p, "comm-site", idx)).join("");
      bindCommunityCardButtons(grid, list, "comm-site");
    } catch (err) {
      if (status) status.textContent = "Erro ao conectar no catálogo";
      grid.innerHTML = `<div class="notice-box notice-warn">Não foi possível carregar os presets online: ${escapeHtml(err.message)}</div>`;
    }
  }

  /* ==================== 3. PEDAIS ADDON (WEB AUDIO DSP NO MONITOR) ==================== */
  const ADDON_DEFS = {
    gate: {
      name: "Noise Gate",
      params: [
        { key: "threshold", label: "Threshold", min: -70, max: -20, step: 1, val: -48, unit: "dB" },
      ],
    },
    compressor: {
      name: "Compressor",
      params: [
        { key: "threshold", label: "Threshold", min: -50, max: 0, step: 1, val: -24, unit: "dB" },
        { key: "ratio", label: "Ratio", min: 1, max: 16, step: 0.5, val: 4, unit: ":1" },
        { key: "makeup", label: "Makeup", min: 0, max: 18, step: 0.5, val: 3, unit: "dB" },
      ],
    },
    overdrive: {
      name: "Tube Overdrive",
      params: [
        { key: "drive", label: "Drive", min: 1, max: 100, step: 1, val: 38, unit: "%" },
        { key: "tone", label: "Tone", min: 800, max: 6500, step: 50, val: 3200, unit: "Hz" },
        { key: "level", label: "Level", min: 20, max: 180, step: 1, val: 100, unit: "%" },
      ],
    },
    boost: {
      name: "Clean Boost",
      params: [
        { key: "gainDb", label: "Boost", min: 0, max: 18, step: 0.5, val: 6, unit: "dB" },
      ],
    },
    eq3: {
      name: "EQ 3-Bandas",
      params: [
        { key: "low", label: "Graves", min: -12, max: 12, step: 0.5, val: 0, unit: "dB" },
        { key: "mid", label: "Médios", min: -12, max: 12, step: 0.5, val: 1.5, unit: "dB" },
        { key: "high", label: "Agudos", min: -12, max: 12, step: 0.5, val: 0, unit: "dB" },
      ],
    },
    chorus: {
      name: "Chorus",
      params: [
        { key: "rate", label: "Rate", min: 0.1, max: 5, step: 0.1, val: 1.1, unit: "Hz" },
        { key: "depth", label: "Depth", min: 0.5, max: 8, step: 0.5, val: 3.0, unit: "ms" },
        { key: "mix", label: "Mix", min: 0, max: 100, step: 1, val: 35, unit: "%" },
      ],
    },
    delay: {
      name: "Delay Stereo",
      params: [
        { key: "time", label: "Tempo", min: 60, max: 900, step: 10, val: 360, unit: "ms" },
        { key: "feedback", label: "Feedback", min: 0, max: 80, step: 1, val: 32, unit: "%" },
        { key: "mix", label: "Mix", min: 0, max: 100, step: 1, val: 28, unit: "%" },
      ],
    },
    reverb: {
      name: "Reverb Hall",
      params: [
        { key: "decay", label: "Decay", min: 0.4, max: 4.5, step: 0.1, val: 2.0, unit: "s" },
        { key: "mix", label: "Mix", min: 0, max: 100, step: 1, val: 26, unit: "%" },
      ],
    },
    wah: {
      name: "Wah-Wah (CryBaby / Auto)",
      params: [
        { key: "position", label: "Pedal (Heel→Toe)", min: 0, max: 100, step: 1, val: 52, unit: "%" },
        { key: "rate", label: "Auto-Wah LFO", min: 0, max: 6, step: 0.1, val: 1.6, unit: "Hz" },
        { key: "depth", label: "Profundidade", min: 0, max: 100, step: 1, val: 80, unit: "%" },
        { key: "resonance", label: "Ressonância (Q)", min: 2, max: 14, step: 0.5, val: 8.0, unit: "Q" },
        { key: "mix", label: "Mix", min: 0, max: 100, step: 1, val: 88, unit: "%" },
      ],
    },
  };

  let addonChain = [];

  function saveAddonChain() {
    localStorage.setItem(STORAGE_ADDONS_KEY, JSON.stringify(addonChain));
    const badge = document.getElementById("addon-count-badge");
    if (badge) badge.textContent = String(addonChain.filter((p) => p.enabled).length);
  }

  function loadAddonChain() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_ADDONS_KEY) || "[]");
      if (Array.isArray(parsed)) addonChain = parsed;
    } catch (_) {
      addonChain = [];
    }
    saveAddonChain();
  }

  function makeDriveCurve(amount) {
    const k = Math.max(1, amount * 2.2);
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }

  function makeReverbImpulse(ctx, seconds) {
    const rate = ctx.sampleRate;
    const len = Math.max(1, Math.floor(rate * Math.max(0.2, Math.min(5, seconds))));
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, 2.4);
        data[i] = (Math.random() * 2 - 1) * env;
      }
    }
    return buf;
  }

  function buildSingleAddonNode(ctx, pedal, inputNode) {
    if (!pedal.enabled) return inputNode;
    const p = pedal.params || {};

    if (pedal.type === "gate") {
      // Gentle downward noise suppressor using highpass + subtle expander/compressor
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 75;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = Number(p.threshold ?? -48);
      comp.knee.value = 12;
      comp.ratio.value = 2.5;
      comp.attack.value = 0.005;
      comp.release.value = 0.08;
      inputNode.connect(hp);
      hp.connect(comp);
      return comp;
    }

    if (pedal.type === "compressor") {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = Number(p.threshold ?? -24);
      comp.ratio.value = Number(p.ratio ?? 4);
      comp.attack.value = 0.006;
      comp.release.value = 0.14;
      const makeup = ctx.createGain();
      makeup.gain.value = Math.pow(10, Number(p.makeup ?? 3) / 20);
      inputNode.connect(comp);
      comp.connect(makeup);
      return makeup;
    }

    if (pedal.type === "overdrive") {
      const pre = ctx.createGain();
      pre.gain.value = 1 + Number(p.drive ?? 38) / 28;
      const shaper = ctx.createWaveShaper();
      shaper.curve = makeDriveCurve(Number(p.drive ?? 38));
      shaper.oversample = "2x";
      const tone = ctx.createBiquadFilter();
      tone.type = "lowpass";
      tone.frequency.value = Number(p.tone ?? 3200);
      const lvl = ctx.createGain();
      lvl.gain.value = Number(p.level ?? 100) / 100;
      inputNode.connect(pre);
      pre.connect(shaper);
      shaper.connect(tone);
      tone.connect(lvl);
      return lvl;
    }

    if (pedal.type === "boost") {
      const g = ctx.createGain();
      g.gain.value = Math.pow(10, Number(p.gainDb ?? 6) / 20);
      inputNode.connect(g);
      return g;
    }

    if (pedal.type === "eq3") {
      const low = ctx.createBiquadFilter();
      low.type = "lowshelf";
      low.frequency.value = 220;
      low.gain.value = Number(p.low ?? 0);
      const mid = ctx.createBiquadFilter();
      mid.type = "peaking";
      mid.frequency.value = 950;
      mid.Q.value = 1.1;
      mid.gain.value = Number(p.mid ?? 0);
      const high = ctx.createBiquadFilter();
      high.type = "highshelf";
      high.frequency.value = 3400;
      high.gain.value = Number(p.high ?? 0);
      inputNode.connect(low);
      low.connect(mid);
      mid.connect(high);
      return high;
    }

    if (pedal.type === "chorus") {
      const dry = ctx.createGain();
      const wet = ctx.createGain();
      const mix = Number(p.mix ?? 35) / 100;
      dry.gain.value = 1 - mix * 0.4;
      wet.gain.value = mix;
      const delay = ctx.createDelay(0.05);
      delay.delayTime.value = 0.015;
      const lfo = ctx.createOscillator();
      lfo.type = "sine";
      lfo.frequency.value = Number(p.rate ?? 1.1);
      const depth = ctx.createGain();
      depth.gain.value = Number(p.depth ?? 3.0) / 1000;
      lfo.connect(depth);
      depth.connect(delay.delayTime);
      lfo.start();
      const out = ctx.createGain();
      inputNode.connect(dry);
      dry.connect(out);
      inputNode.connect(delay);
      delay.connect(wet);
      wet.connect(out);
      return out;
    }

    if (pedal.type === "delay") {
      const dry = ctx.createGain();
      const wet = ctx.createGain();
      const mix = Number(p.mix ?? 28) / 100;
      dry.gain.value = 1;
      wet.gain.value = mix;
      const d = ctx.createDelay(1.5);
      d.delayTime.value = Number(p.time ?? 360) / 1000;
      const fb = ctx.createGain();
      fb.gain.value = Math.min(0.85, Number(p.feedback ?? 32) / 100);
      const out = ctx.createGain();
      inputNode.connect(dry);
      dry.connect(out);
      inputNode.connect(d);
      d.connect(fb);
      fb.connect(d);
      d.connect(wet);
      wet.connect(out);
      return out;
    }

    if (pedal.type === "reverb") {
      const dry = ctx.createGain();
      const wet = ctx.createGain();
      const mix = Number(p.mix ?? 26) / 100;
      dry.gain.value = 1;
      wet.gain.value = mix;
      const conv = ctx.createConvolver();
      conv.buffer = makeReverbImpulse(ctx, Number(p.decay ?? 2.0));
      const out = ctx.createGain();
      inputNode.connect(dry);
      dry.connect(out);
      inputNode.connect(conv);
      conv.connect(wet);
      wet.connect(out);
      return out;
    }

    if (pedal.type === "wah") {
      const dry = ctx.createGain();
      const wet = ctx.createGain();
      const mix = Number(p.mix ?? 88) / 100;
      dry.gain.value = Math.max(0.15, 1 - mix * 0.75);
      wet.gain.value = mix * 1.4;

      const filt = ctx.createBiquadFilter();
      filt.type = "bandpass";
      const posNorm = Number(p.position ?? 52) / 100;
      const centerFreq = 380 + posNorm * 1650;
      filt.frequency.value = centerFreq;
      filt.Q.value = Number(p.resonance ?? 8.0);

      const rate = Number(p.rate ?? 1.6);
      const depthPct = Number(p.depth ?? 80) / 100;
      if (rate > 0.05 && depthPct > 0.02) {
        const lfo = ctx.createOscillator();
        lfo.type = "sine";
        lfo.frequency.value = rate;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = Math.min(centerFreq - 220, 820) * depthPct;
        lfo.connect(lfoGain);
        lfoGain.connect(filt.frequency);
        lfo.start();
      }

      const out = ctx.createGain();
      inputNode.connect(dry);
      dry.connect(out);
      inputNode.connect(filt);
      filt.connect(wet);
      wet.connect(out);
      return out;
    }

    return inputNode;
  }

  window.attachAddonChainToSink = function attachAddonChainToSink(ctx, sourceNode) {
    let cur = sourceNode;
    for (const pedal of addonChain) {
      try {
        cur = buildSingleAddonNode(ctx, pedal, cur);
      } catch (_) {}
    }
    return cur;
  };

  let addonRestartTimer = null;
  function syncAddonsToLiveMonitor() {
    saveAddonChain();
    if (typeof liveMonitor !== "undefined" && liveMonitor.running) {
      clearTimeout(addonRestartTimer);
      addonRestartTimer = setTimeout(() => {
        if (typeof startLiveMonitor === "function") startLiveMonitor();
      }, 140);
    }
  }

  function addAddonPedal(type) {
    const def = ADDON_DEFS[type];
    if (!def) return;
    const params = {};
    def.params.forEach((p) => { params[p.key] = p.val; });
    addonChain.push({
      id: `${type}_${Date.now()}_${Math.floor(Math.random() * 999)}`,
      type,
      name: def.name,
      enabled: true,
      params,
    });
    renderAddonChain();
    syncAddonsToLiveMonitor();
    showToast(`Pedal "${def.name}" adicionado à cadeia!`);
  }

  function renderAddonChain() {
    const grid = document.getElementById("addon-chain-grid");
    if (!grid) return;
    if (!addonChain.length) {
      grid.innerHTML = `<div class="engineer-output empty-state" style="grid-column:1/-1">Nenhum pedal addon na cadeia ainda. Clique em <strong>+ Noise Gate</strong>, <strong>+ Tube Overdrive</strong>, <strong>+ EQ 3-Bandas</strong> ou qualquer efeito acima para montar seu pedalboard extra no PC.</div>`;
      return;
    }
    grid.innerHTML = addonChain.map((pedal, idx) => {
      const def = ADDON_DEFS[pedal.type];
      if (!def) return "";
      const sliders = def.params.map((spec) => {
        const curVal = pedal.params?.[spec.key] ?? spec.val;
        return `
          <label class="addon-param-row">
            <header><span>${escapeHtml(spec.label)}</span><strong>${curVal}${spec.unit}</strong></header>
            <input type="range" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${curVal}" data-addon-idx="${idx}" data-addon-key="${spec.key}" data-addon-unit="${spec.unit}" />
          </label>
        `;
      }).join("");
      return `
        <div class="addon-stomp ${pedal.enabled ? "active" : "bypassed"}">
          <div class="addon-stomp-head">
            <div class="addon-stomp-title">
              <span class="addon-stomp-led"></span>
              <span>${idx + 1}. ${escapeHtml(pedal.name)}</span>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" data-addon-toggle="${idx}">${pedal.enabled ? "ON" : "BYPASS"}</button>
          </div>
          ${sliders}
          <div class="addon-stomp-foot">
            <div style="display:flex;gap:4px">
              <button type="button" class="btn btn-ghost btn-sm" data-addon-move-l="${idx}" ${idx === 0 ? "disabled" : ""} title="Mover antes">←</button>
              <button type="button" class="btn btn-ghost btn-sm" data-addon-move-r="${idx}" ${idx === addonChain.length - 1 ? "disabled" : ""} title="Mover depois">→</button>
            </div>
            <button type="button" class="btn btn-danger btn-sm" data-addon-del="${idx}">Remover</button>
          </div>
        </div>
      `;
    }).join("");

    grid.querySelectorAll("[data-addon-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.dataset.addonToggle);
        addonChain[i].enabled = !addonChain[i].enabled;
        renderAddonChain();
        syncAddonsToLiveMonitor();
      });
    });
    grid.querySelectorAll("[data-addon-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        addonChain.splice(Number(btn.dataset.addonDel), 1);
        renderAddonChain();
        syncAddonsToLiveMonitor();
      });
    });
    grid.querySelectorAll("[data-addon-move-l]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.dataset.addonMoveL);
        if (i <= 0) return;
        [addonChain[i - 1], addonChain[i]] = [addonChain[i], addonChain[i - 1]];
        renderAddonChain();
        syncAddonsToLiveMonitor();
      });
    });
    grid.querySelectorAll("[data-addon-move-r]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.dataset.addonMoveR);
        if (i >= addonChain.length - 1) return;
        [addonChain[i + 1], addonChain[i]] = [addonChain[i], addonChain[i + 1]];
        renderAddonChain();
        syncAddonsToLiveMonitor();
      });
    });
    grid.querySelectorAll("input[data-addon-idx]").forEach((rng) => {
      rng.addEventListener("input", () => {
        const i = Number(rng.dataset.addonIdx);
        const k = rng.dataset.addonKey;
        const val = Number(rng.value);
        addonChain[i].params[k] = val;
        const strong = rng.closest(".addon-param-row")?.querySelector("strong");
        if (strong) strong.textContent = `${val}${rng.dataset.addonUnit || ""}`;
        syncAddonsToLiveMonitor();
      });
    });
  }

  /* ==================== INIT ==================== */
  document.addEventListener("DOMContentLoaded", () => {
    restoreGuitarUI();
    ["agent-guitar-model", "agent-pickup-pos", "agent-tuning"].forEach((id) => {
      document.getElementById(id)?.addEventListener("change", saveAndRefreshGuitarUI);
    });

    document.getElementById("agent-generate-form")?.addEventListener("submit", handleAgentGenerate);
    document.querySelectorAll("[data-agent-prompt]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inp = document.getElementById("agent-query-input");
        if (inp) inp.value = btn.dataset.agentPrompt || "";
        document.getElementById("agent-generate-form")?.requestSubmit();
      });
    });
    document.getElementById("agent-chat-form")?.addEventListener("submit", handleAgentChat);

    // Comunidade (cube-baby-presets.vercel.app)
    document.getElementById("comm-site-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      fetchCommunitySitePresets(1);
    });
    document.getElementById("comm-site-sort")?.addEventListener("change", () => fetchCommunitySitePresets(1));
    document.getElementById("btn-comm-prev")?.addEventListener("click", () => fetchCommunitySitePresets(commSiteState.page - 1));
    document.getElementById("btn-comm-next")?.addEventListener("click", () => fetchCommunitySitePresets(commSiteState.page + 1));

    // Carrega catálogo da comunidade automaticamente na primeira vez que abrir a aba Presets
    document.querySelectorAll('.tab-btn[data-tab="library"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!commSiteState.loadedOnce) fetchCommunitySitePresets(1);
      });
    });

    // Pedais Addon
    loadAddonChain();
    renderAddonChain();
    document.querySelectorAll("[data-add-pedal]").forEach((btn) => {
      btn.addEventListener("click", () => addAddonPedal(btn.dataset.addPedal));
    });
    document.getElementById("btn-addon-clear")?.addEventListener("click", () => {
      addonChain = [];
      renderAddonChain();
      syncAddonsToLiveMonitor();
      showToast("Cadeia de pedais addon limpa.");
    });
    document.getElementById("btn-addon-export")?.addEventListener("click", () => {
      const blob = new Blob([JSON.stringify({ format: "cubebaby-addon-chain-v1", pedals: addonChain }, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "cubebaby-pedalboard-addon.json";
      a.click();
      URL.revokeObjectURL(a.href);
    });
    document.getElementById("input-addon-import")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.pedals) ? parsed.pedals : []);
        const valid = list.filter((p) => p && ADDON_DEFS[p.type]);
        if (!valid.length) throw new Error("Nenhum pedal válido encontrado no arquivo JSON.");
        addonChain = valid;
        renderAddonChain();
        syncAddonsToLiveMonitor();
        showToast(`${valid.length} pedal(is) addon importado(s)!`);
      } catch (err) {
        showToast(`Erro ao importar addon: ${err.message}`);
      }
      e.target.value = "";
    });

    /* ==================== 4. AUTO-ATUALIZAÇÃO (GITHUB RELEASES) ==================== */
    let lastUpdateInfo = null;
    const updateModal = document.getElementById("update-modal");
    const updatePill = document.getElementById("btn-check-update");
    const updatePillLbl = document.getElementById("update-pill-label");
    const updateVersionRow = document.getElementById("update-version-row");
    const updateNotesBox = document.getElementById("update-notes-box");
    const updateProgressMsg = document.getElementById("update-progress-msg");
    const updateApplyBtn = document.getElementById("btn-update-apply");
    const updateRecheckBtn = document.getElementById("btn-update-recheck");
    const updateReleaseLink = document.getElementById("link-update-release");

    function renderUpdateModal(info) {
      if (!updateVersionRow) return;
      if (!info) {
        updateVersionRow.className = "notice-box notice-info";
        updateVersionRow.textContent = "Verificando última versão no GitHub...";
        if (updateNotesBox) updateNotesBox.style.display = "none";
        if (updateApplyBtn) updateApplyBtn.style.display = "none";
        return;
      }
      if (!info.ok) {
        updateVersionRow.className = "notice-box notice-warn";
        updateVersionRow.textContent = info.error || "Não foi possível consultar o GitHub.";
        if (updateNotesBox) updateNotesBox.style.display = "none";
        if (updateApplyBtn) updateApplyBtn.style.display = "none";
        return;
      }
      if (updateReleaseLink && info.release_url) {
        updateReleaseLink.href = info.release_url;
        updateReleaseLink.style.display = "";
      }
      if (info.update_available) {
        const sizeMb = info.asset_size ? ` (${(info.asset_size / (1024 * 1024)).toFixed(1)} MB)` : "";
        updateVersionRow.className = "notice-box notice-ok";
        updateVersionRow.innerHTML = `Nova versão <strong>v${escapeHtml(info.latest_version)}</strong> disponível! Você está na <strong>v${escapeHtml(info.current_version)}</strong>.${escapeHtml(sizeMb)}`;
        if (updatePillLbl) updatePillLbl.textContent = `Atualizar v${info.latest_version}`;
        if (updatePill) updatePill.style.borderColor = "var(--accent-amber)";
        if (updateNotesBox) {
          updateNotesBox.textContent = info.release_notes || "Sem notas adicionais na release.";
          updateNotesBox.style.display = "block";
        }
        if (updateApplyBtn) {
          updateApplyBtn.style.display = "";
          updateApplyBtn.disabled = false;
          updateApplyBtn.textContent = info.install_mode === "windows_exe"
            ? "Baixar e Atualizar Agora"
            : "Atualizar via Git Pull";
        }
      } else {
        updateVersionRow.className = "notice-box notice-info";
        updateVersionRow.innerHTML = `Você já está na versão mais recente: <strong>v${escapeHtml(info.current_version)}</strong>.`;
        if (updatePillLbl) updatePillLbl.textContent = `v${info.current_version}`;
        if (updatePill) updatePill.style.borderColor = "";
        if (updateNotesBox) updateNotesBox.style.display = "none";
        if (updateApplyBtn) updateApplyBtn.style.display = "none";
      }
    }

    async function checkDesktopUpdate(silent = false) {
      const offlineOnly = typeof window.isOfflineMode === "function" && window.isOfflineMode();
      if (offlineOnly) {
        if (!silent) {
          renderUpdateModal({ ok: false, error: "Modo 100% Offline ativado. Desative-o no topo para buscar atualizações." });
        }
        return;
      }
      if (!silent) {
        renderUpdateModal(null);
        if (updateProgressMsg) updateProgressMsg.textContent = "";
      }
      try {
        const res = await fetch("/api/system/update-check");
        const data = await res.json();
        lastUpdateInfo = data;
        renderUpdateModal(data);
        if (silent && data.ok && data.update_available) {
          showToast(`Nova versão v${data.latest_version} disponível! Clique em "Atualizar" no topo.`);
        }
      } catch (err) {
        if (!silent) renderUpdateModal({ ok: false, error: `Erro ao verificar atualizações: ${err.message}` });
      }
    }

    async function waitForRestartAndReload() {
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 1200));
        try {
          const r = await fetch("/api/health", { cache: "no-store" });
          if (r.ok) {
            window.location.reload();
            return;
          }
        } catch (_) {}
      }
      if (updateProgressMsg) {
        updateProgressMsg.textContent = "O novo executável foi iniciado. Se a página não recarregar sozinha, aperte F5.";
      }
    }

    updatePill?.addEventListener("click", () => {
      updateModal?.classList.remove("hidden");
      checkDesktopUpdate(false);
    });
    document.getElementById("btn-close-update-modal")?.addEventListener("click", () => {
      updateModal?.classList.add("hidden");
    });
    updateRecheckBtn?.addEventListener("click", () => checkDesktopUpdate(false));
    updateApplyBtn?.addEventListener("click", async () => {
      if (!lastUpdateInfo) return;
      updateApplyBtn.disabled = true;
      updateApplyBtn.textContent = "Baixando e instalando...";
      if (updateProgressMsg) {
        updateProgressMsg.textContent = "Baixando a nova versão do GitHub. Não feche o programa...";
      }
      try {
        const res = await fetch("/api/system/update-apply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ asset_url: lastUpdateInfo.asset_url || "" }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || "Falha ao aplicar atualização");
        if (updateProgressMsg) updateProgressMsg.textContent = data.message || "Atualização aplicada!";
        showToast(data.message || "Atualização aplicada!");
        if (data.restarting) {
          waitForRestartAndReload();
        } else {
          updateApplyBtn.textContent = "Atualizado!";
        }
      } catch (err) {
        if (updateProgressMsg) updateProgressMsg.textContent = `Erro: ${err.message}`;
        updateApplyBtn.disabled = false;
        updateApplyBtn.textContent = "Tentar Novamente";
      }
    });

    // Checagem silenciosa 3s após abrir o app (respeitando Modo Offline)
    setTimeout(() => checkDesktopUpdate(true), 3000);

    /* ==================== 5. COMPARADOR A/B INSTANTÂNEO NO PEDAL ==================== */
    const abState = { active: "A", A: null, B: null };
    const abToggleBtn = document.getElementById("btn-ab-toggle");
    const abCopyBtn = document.getElementById("btn-ab-copy");

    function syncAbButtons() {
      if (abToggleBtn) {
        abToggleBtn.textContent = `Comp: ${abState.active}`;
        abToggleBtn.style.borderColor = abState.active === "B" ? "var(--accent-amber)" : "";
      }
      if (abCopyBtn) abCopyBtn.textContent = abState.active === "A" ? "A→B" : "B→A";
    }

    function toggleAbCompare() {
      if (typeof state === "undefined" || !state.patch) return;
      abState[abState.active] = { ...state.patch };
      const next = abState.active === "A" ? "B" : "A";
      if (!abState[next]) abState[next] = { ...state.patch };
      abState.active = next;
      if (typeof applyPatchToState === "function") applyPatchToState({ ...abState[next] }, true);
      syncAbButtons();
      showToast(`Comparador A/B: ouvindo regulagem ${next}`);
    }

    abToggleBtn?.addEventListener("click", toggleAbCompare);
    abCopyBtn?.addEventListener("click", () => {
      if (typeof state === "undefined" || !state.patch) return;
      const other = abState.active === "A" ? "B" : "A";
      abState[abState.active] = { ...state.patch };
      abState[other] = { ...state.patch };
      showToast(`Regulagem ${abState.active} copiada para ${other}!`);
    });
    syncAbButtons();

    /* ==================== 6. SETLISTS / BANCOS DE SHOW (A+B+C) & .CBBANK ==================== */
    const setlistsGrid = document.getElementById("setlists-grid");
    let cachedSetlists = [];

    function renderSetlists() {
      if (!setlistsGrid) return;
      if (!cachedSetlists.length) {
        setlistsGrid.innerHTML = `<div class="engineer-output empty-state" style="grid-column:1/-1">Nenhum setlist salvo ainda. Monte seus 3 slots (A, B e C) e clique em <strong>Salvar Banco A+B+C</strong> para trocar de show em 1 clique.</div>`;
        return;
      }
      setlistsGrid.innerHTML = cachedSetlists.map((st, idx) => {
        const a = st.slots?.A || {};
        const b = st.slots?.B || {};
        const c = st.slots?.C || {};
        return `
          <div class="t3k-result-card">
            <h4>${escapeHtml(st.name)}</h4>
            <div class="t3k-result-meta">
              <strong>A:</strong> Amp ${a.type_slot || 1} (Gain ${a.gain ?? 0}%) ·
              <strong>B:</strong> Amp ${b.type_slot || 1} (Gain ${b.gain ?? 0}%) ·
              <strong>C:</strong> Amp ${c.type_slot || 1} (Gain ${c.gain ?? 0}%)
            </div>
            ${st.description ? `<div class="hint">${escapeHtml(st.description)}</div>` : ""}
            <div class="t3k-result-actions">
              <button type="button" class="btn btn-primary btn-sm" data-sl-flash="${idx}">Enviar A+B+C p/ Pedal</button>
              <a class="btn btn-ghost btn-sm" href="/api/setlists/${encodeURIComponent(st.id)}/export" style="text-decoration:none">Exportar .cbbank</a>
              <button type="button" class="btn btn-danger btn-sm" data-sl-del="${idx}">Excluir</button>
            </div>
          </div>
        `;
      }).join("");

      setlistsGrid.querySelectorAll("[data-sl-flash]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const st = cachedSetlists[Number(btn.dataset.slFlash)];
          if (!st) return;
          btn.disabled = true;
          btn.textContent = "Gravando Flash...";
          try {
            const inVal = document.getElementById("midi-in-select")?.value ?? "";
            const outVal = document.getElementById("midi-out-select")?.value ?? "";
            const res = await fetch("/api/hardware/midi/write-bank", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                slots: st.slots,
                in_port_id: inVal === "" ? null : Number(inVal),
                out_port_id: outVal === "" ? null : Number(outVal),
              }),
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || "Falha ao gravar banco na Cube Baby");
            if (typeof state !== "undefined" && state.bankSlots) {
              state.bankSlots = { A: { ...st.slots.A }, B: { ...st.slots.B }, C: { ...st.slots.C } };
            }
            showToast(data.message || `Setlist "${st.name}" gravado na Flash (A+B+C)!`);
          } catch (err) {
            showToast(`Erro ao gravar setlist: ${err.message}`);
          } finally {
            btn.disabled = false;
            btn.textContent = "Enviar A+B+C p/ Pedal";
          }
        });
      });

      setlistsGrid.querySelectorAll("[data-sl-del]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const st = cachedSetlists[Number(btn.dataset.slDel)];
          if (!st) return;
          const ok = typeof askConfirm === "function"
            ? await askConfirm("Excluir Setlist", `Deseja remover o setlist "${st.name}"?`)
            : true;
          if (!ok) return;
          const res = await fetch(`/api/setlists/${encodeURIComponent(st.id)}`, { method: "DELETE" });
          if (res.ok) {
            showToast(`Setlist "${st.name}" removido.`);
            loadSetlists();
          }
        });
      });
    }

    async function loadSetlists() {
      try {
        const res = await fetch("/api/setlists");
        if (!res.ok) return;
        const data = await res.json();
        cachedSetlists = Array.isArray(data.setlists) ? data.setlists : [];
        renderSetlists();
      } catch (_) {}
    }

    document.getElementById("btn-save-setlist")?.addEventListener("click", async () => {
      const inp = document.getElementById("setlist-name-input");
      const name = (inp?.value || "").trim() || `Setlist ${new Date().toLocaleDateString("pt-BR")}`;
      const basePatch = (typeof state !== "undefined" && state.patch) ? { ...state.patch } : {};
      const bank = (typeof state !== "undefined" && state.bankSlots) ? state.bankSlots : {};
      const slots = {
        A: bank.A ? { ...bank.A } : { ...basePatch },
        B: bank.B ? { ...bank.B } : { ...basePatch },
        C: bank.C ? { ...bank.C } : { ...basePatch },
      };
      if (typeof state !== "undefined" && state.targetSlot && slots[state.targetSlot]) {
        slots[state.targetSlot] = { ...basePatch };
      }
      try {
        const res = await fetch("/api/setlists", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, slots }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erro ao salvar setlist");
        if (inp) inp.value = "";
        showToast(`Setlist "${data.name}" salvo no SQLite!`);
        loadSetlists();
      } catch (err) {
        showToast(`Erro: ${err.message}`);
      }
    });

    document.getElementById("input-import-cbbank")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const res = await fetch("/api/setlists/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Arquivo .cbbank inválido");
        showToast(`Banco "${data.name}" importado!`);
        loadSetlists();
      } catch (err) {
        showToast(`Erro ao importar .cbbank: ${err.message}`);
      }
      e.target.value = "";
    });

    loadSetlists();

    /* ==================== 7. MIDI LEARN (WEB MIDI — M-VAVE CHOCOLATE / CONTROLADORES) ==================== */
    const MIDI_LEARN_KEY = "cubebaby_midi_learn_v1";
    const MIDI_ACTIONS = [
      { id: "slot_a", label: "Selecionar Slot A" },
      { id: "slot_b", label: "Selecionar Slot B" },
      { id: "slot_c", label: "Selecionar Slot C" },
      { id: "foot_a", label: "Toggle Footswitch A (Reverb+IR)" },
      { id: "foot_b", label: "Toggle Footswitch B (Mod+Delay)" },
      { id: "foot_c", label: "Toggle Footswitch C (Preamp)" },
      { id: "ab_toggle", label: "Alternar Comparação A/B" },
      { id: "monitor_toggle", label: "Ligar/Desligar Som PC" },
    ];
    let midiLearnMap = {};
    try { midiLearnMap = JSON.parse(localStorage.getItem(MIDI_LEARN_KEY) || "{}"); } catch (_) {}
    let midiLearningAction = null;
    let webMidiAccess = null;

    function executeMidiMappedAction(actionId) {
      if (actionId === "slot_a" || actionId === "slot_b" || actionId === "slot_c") {
        const sel = document.getElementById("target-slot-select");
        if (sel) {
          sel.value = actionId.slice(-1).toUpperCase();
          sel.dispatchEvent(new Event("change"));
        }
      } else if (actionId === "foot_a" || actionId === "foot_b" || actionId === "foot_c") {
        const keyMap = { foot_a: "footswitch_a_reverb_ir", foot_b: "footswitch_b_mod_delay", foot_c: "footswitch_c_preamp" };
        const k = keyMap[actionId];
        if (typeof state !== "undefined" && state.patch && typeof applyPatchToState === "function") {
          const next = { ...state.patch, [k]: !state.patch[k] };
          applyPatchToState(next, true);
        }
      } else if (actionId === "ab_toggle") {
        toggleAbCompare();
      } else if (actionId === "monitor_toggle" && typeof toggleLiveMonitor === "function") {
        toggleLiveMonitor();
      }
    }

    function renderMidiLearnGrid() {
      const grid = document.getElementById("midi-learn-grid");
      if (!grid) return;
      grid.innerHTML = MIDI_ACTIONS.map((a) => {
        const bound = midiLearnMap[a.id] || "Não mapeado";
        const isLearning = midiLearningAction === a.id;
        return `
          <div class="t3k-result-card" style="padding:10px">
            <div style="font-weight:600;font-size:13px">${escapeHtml(a.label)}</div>
            <div class="t3k-result-meta" style="margin:4px 0 8px">${isLearning ? "Pise no pedal agora..." : escapeHtml(bound)}</div>
            <button type="button" class="btn ${isLearning ? "btn-primary" : "btn-ghost"} btn-sm" data-ml-act="${a.id}">
              ${isLearning ? "Aguardando MIDI..." : "Aprender"}
            </button>
          </div>
        `;
      }).join("");
      grid.querySelectorAll("[data-ml-act]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (!webMidiAccess) await initWebMidi();
          const act = btn.dataset.mlAct;
          midiLearningAction = midiLearningAction === act ? null : act;
          renderMidiLearnGrid();
        });
      });
    }

    function onWebMidiMessage(ev) {
      const [status, d1, d2] = ev.data || [];
      if (status === undefined) return;
      const type = status & 0xF0;
      let sig = null;
      if (type === 0xC0) sig = `PC:${d1}`;
      else if (type === 0xB0 && (d2 === undefined || d2 > 0)) sig = `CC:${d1}`;
      else if (type === 0x90 && d2 > 0) sig = `NOTE:${d1}`;
      if (!sig) return;

      if (midiLearningAction) {
        midiLearnMap[midiLearningAction] = sig;
        localStorage.setItem(MIDI_LEARN_KEY, JSON.stringify(midiLearnMap));
        showToast(`MIDI Learn: ${sig} vinculado!`);
        midiLearningAction = null;
        renderMidiLearnGrid();
        return;
      }
      for (const [act, mapped] of Object.entries(midiLearnMap)) {
        if (mapped === sig) executeMidiMappedAction(act);
      }
    }

    async function initWebMidi() {
      const st = document.getElementById("midi-learn-status");
      if (!navigator.requestMIDIAccess) {
        if (st) st.textContent = "Este navegador não suporta Web MIDI API (use Chrome ou Edge).";
        return;
      }
      try {
        webMidiAccess = await navigator.requestMIDIAccess();
        const bindInputs = () => {
          const names = [];
          for (const inp of webMidiAccess.inputs.values()) {
            inp.onmidimessage = onWebMidiMessage;
            names.push(inp.name || "MIDI");
          }
          if (st) {
            st.textContent = names.length
              ? `Web MIDI ativo (${names.length} entrada(s): ${names.join(", ")})`
              : "Web MIDI ativo — conecte um pedal controlador (ex.: M-VAVE Chocolate).";
          }
        };
        bindInputs();
        webMidiAccess.onstatechange = bindInputs;
      } catch (err) {
        if (st) st.textContent = `Permissão Web MIDI negada: ${err.message}`;
      }
    }

    document.getElementById("btn-midi-learn-init")?.addEventListener("click", initWebMidi);
    document.getElementById("btn-midi-learn-clear")?.addEventListener("click", () => {
      midiLearnMap = {};
      midiLearningAction = null;
      localStorage.removeItem(MIDI_LEARN_KEY);
      renderMidiLearnGrid();
      showToast("Mapeamentos MIDI Learn limpos.");
    });
    renderMidiLearnGrid();

    /* ==================== 8. ANALISADOR FFT DE RESPOSTA DE FREQUÊNCIA DE IR (.WAV) ==================== */
    function computeRadix2FftMag(samples, fftSize) {
      const re = new Float32Array(fftSize);
      const im = new Float32Array(fftSize);
      const n = Math.min(samples.length, fftSize);
      for (let i = 0; i < n; i++) {
        const w = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (n - 1 || 1));
        re[i] = samples[i] * w;
      }
      let j = 0;
      for (let i = 0; i < fftSize; i++) {
        if (i < j) {
          [re[i], re[j]] = [re[j], re[i]];
          [im[i], im[j]] = [im[j], im[i]];
        }
        let m = fftSize >> 1;
        while (m >= 1 && j >= m) { j -= m; m >>= 1; }
        j += m;
      }
      for (let len = 2; len <= fftSize; len <<= 1) {
        const half = len >> 1;
        const ang = (-2 * Math.PI) / len;
        const wRe = Math.cos(ang);
        const wIm = Math.sin(ang);
        for (let i = 0; i < fftSize; i += len) {
          let curRe = 1, curIm = 0;
          for (let k = 0; k < half; k++) {
            const uRe = re[i + k], uIm = im[i + k];
            const vRe = re[i + k + half] * curRe - im[i + k + half] * curIm;
            const vIm = re[i + k + half] * curIm + im[i + k + half] * curRe;
            re[i + k] = uRe + vRe;
            im[i + k] = uIm + vIm;
            re[i + k + half] = uRe - vRe;
            im[i + k + half] = uIm - vIm;
            const nextRe = curRe * wRe - curIm * wIm;
            curIm = curRe * wIm + curIm * wRe;
            curRe = nextRe;
          }
        }
      }
      const mags = new Float32Array(fftSize / 2);
      for (let i = 0; i < mags.length; i++) {
        mags[i] = Math.hypot(re[i], im[i]);
      }
      return mags;
    }

    function drawIrFftCurve(audioBuf, label) {
      const canvas = document.getElementById("ir-fft-canvas");
      const meta = document.getElementById("ir-fft-meta");
      if (!canvas) return;
      const ctx2d = canvas.getContext("2d");
      const w = canvas.width;
      const h = canvas.height;
      ctx2d.clearRect(0, 0, w, h);
      ctx2d.fillStyle = "#101113";
      ctx2d.fillRect(0, 0, w, h);

      const sr = audioBuf.sampleRate;
      const ch0 = audioBuf.getChannelData(0);
      const fftSize = 2048;
      const mags = computeRadix2FftMag(ch0, fftSize);
      let maxMag = 1e-6;
      for (let i = 1; i < mags.length; i++) if (mags[i] > maxMag) maxMag = mags[i];

      const fMin = 60, fMax = 12000;
      const logMin = Math.log10(fMin), logMax = Math.log10(fMax);
      const freqToX = (f) => ((Math.log10(f) - logMin) / (logMax - logMin)) * (w - 40) + 20;

      // Grade logarítmica
      ctx2d.strokeStyle = "rgba(255,255,255,0.08)";
      ctx2d.fillStyle = "#8a929e";
      ctx2d.font = "10px monospace";
      [80, 200, 500, 1000, 2500, 5000, 10000].forEach((f) => {
        const x = freqToX(f);
        ctx2d.beginPath();
        ctx2d.moveTo(x, 12);
        ctx2d.lineTo(x, h - 22);
        ctx2d.stroke();
        ctx2d.fillText(f >= 1000 ? `${f / 1000}k` : `${f}Hz`, x - 12, h - 7);
      });

      // Curva de magnitude (dB normalizado -42 dB..0 dB)
      ctx2d.beginPath();
      let started = false;
      for (let i = 1; i < mags.length; i++) {
        const freq = (i * sr) / fftSize;
        if (freq < fMin || freq > fMax) continue;
        const db = Math.max(-42, 20 * Math.log10((mags[i] + 1e-9) / maxMag));
        const x = freqToX(freq);
        const y = 16 + ((-db) / 42) * (h - 42);
        if (!started) { ctx2d.moveTo(x, y); started = true; }
        else ctx2d.lineTo(x, y);
      }
      ctx2d.strokeStyle = "#D9953D";
      ctx2d.lineWidth = 2;
      ctx2d.stroke();

      if (meta) {
        const durMs = Math.round((audioBuf.length / sr) * 1000);
        meta.textContent = `${label} · ${(sr / 1000).toFixed(1)} kHz · ${durMs} ms · Curva FFT 60 Hz – 12 kHz`;
      }
    }

    document.getElementById("ir-fft-file-input")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const tmpCtx = new AudioCtx();
        const buf = await tmpCtx.decodeAudioData(await file.arrayBuffer());
        drawIrFftCurve(buf, file.name);
        await tmpCtx.close();
      } catch (err) {
        showToast(`Erro ao analisar IR .wav: ${err.message}`);
      }
      e.target.value = "";
    });
  });
})();
