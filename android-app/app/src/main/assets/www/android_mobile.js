/* =========================================================================
   CUBEBABY STUDIO — ANDROID MOBILE-FIRST NAVIGATION & INTERACTION CONTROLLER
   Task ID: CUBEBABY-ANDROID-UX-001
   Runs only inside Android WebView (body.android-mobile). Preserves all
   real hardware USB/MIDI SysEx, SQLite/localStorage presets, DSP & AI logic.
   ========================================================================= */
(function () {
  if (!document.body || !document.body.classList.contains("android-mobile")) return;

  const VIEW_META = {
    home: { title: "CubeBaby Studio", sub: "ESTÚDIO MOBILE • USB-OTG" },
    pedal: { title: "Pedal Cube Baby", sub: "10 KNOBS • 3 FOOTSWITCHES • SYSEX" },
    ai: { title: "Engenheiro IA", sub: "ANÁLISE DE TIMBRE & CHAT" },
    presets: { title: "Preset Library", sub: "SLOTS A/B/C & BIBLIOTECA" },
    more: { title: "Mais Ferramentas", sub: "DSP RACK • PALCO • LAB USB" },
    dsp: { title: "Live Pedal & DSP", sub: "RACK 48KHZ • STOMPBOXES • LOOPER" },
    stage: { title: "Stage Mode & Tuner", sub: "AFINADOR CROMÁTICO • PALCO" },
    record: { title: "Recording Studio", sub: "GRAVADOR USB-AUDIO • WAV" },
    irnam: { title: "IR & NAM Studio", sub: "IMPULSE RESPONSES & NAM" },
    usb: { title: "USB & MIDI Lab", sub: "DIAGNÓSTICO OTG & SYSEX" },
  };

  function setMobileView(viewKey) {
    const body = document.body;
    body.classList.remove("m-view-home", "m-view-pedal", "m-view-ai", "m-view-presets", "m-view-more", "m-view-workspace");

    const meta = VIEW_META[viewKey] || VIEW_META.home;
    const hTitle = document.getElementById("m-header-title");
    const hSub = document.getElementById("m-header-sub");
    if (hTitle) hTitle.textContent = meta.title;
    if (hSub) hSub.textContent = meta.sub;

    let activeNav = "home";
    if (viewKey === "home") {
      body.classList.add("m-view-home");
      activeNav = "home";
    } else if (viewKey === "pedal") {
      body.classList.add("m-view-pedal");
      if (typeof window.switchTab === "function") window.switchTab("studio", "sub-studio-pedal");
      activeNav = "pedal";
    } else if (viewKey === "ai") {
      body.classList.add("m-view-ai");
      if (typeof window.switchTab === "function") window.switchTab("studio", "sub-studio-pedal");
      activeNav = "ai";
    } else if (viewKey === "presets") {
      body.classList.add("m-view-presets", "m-view-workspace");
      if (typeof window.switchTab === "function") window.switchTab("library", "sub-lib-presets");
      activeNav = "presets";
    } else if (viewKey === "more") {
      body.classList.add("m-view-more");
      activeNav = "more";
    } else if (viewKey === "dsp") {
      body.classList.add("m-view-workspace");
      if (typeof window.switchTab === "function") window.switchTab("hybrid", "sub-hybrid-rack");
      activeNav = "more";
    } else if (viewKey === "stage") {
      body.classList.add("m-view-workspace");
      if (typeof window.switchTab === "function") window.switchTab("tuner");
      activeNav = "more";
    } else if (viewKey === "record") {
      body.classList.add("m-view-workspace");
      if (typeof window.switchTab === "function") window.switchTab("recorder", "sub-rec-main");
      activeNav = "more";
    } else if (viewKey === "irnam") {
      body.classList.add("m-view-workspace");
      if (typeof window.switchTab === "function") window.switchTab("recorder", "sub-rec-irs");
      activeNav = "more";
    } else if (viewKey === "usb") {
      body.classList.add("m-view-workspace");
      if (typeof window.switchTab === "function") window.switchTab("library", "sub-lib-hardware");
      activeNav = "more";
    }

    document.querySelectorAll(".m-nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mnav === activeNav);
    });
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function setupMobileAccordions() {
    // Collapsible Signal Chain inside Pedal view
    const chainStrip = document.getElementById("signal-chain-strip");
    if (chainStrip && !document.getElementById("m-btn-toggle-chain")) {
      const btn = document.createElement("button");
      btn.id = "m-btn-toggle-chain";
      btn.type = "button";
      btn.className = "m-accordion-toggle";
      btn.innerHTML = '<span>Cadeia de Sinal do Hardware</span><span class="m-acc-arrow">▾</span>';
      chainStrip.classList.add("m-collapsed");
      chainStrip.parentElement.insertBefore(btn, chainStrip);
      btn.addEventListener("click", () => {
        const hidden = chainStrip.classList.toggle("m-collapsed");
        btn.querySelector(".m-acc-arrow").textContent = hidden ? "▾" : "▴";
      });
    }

    // Collapsible Guitar Context inside AI Engineer view
    const guitarBar = document.querySelector(".guitar-context-bar");
    if (guitarBar && !document.getElementById("m-btn-toggle-guitar")) {
      const btn = document.createElement("button");
      btn.id = "m-btn-toggle-guitar";
      btn.type = "button";
      btn.className = "m-accordion-toggle";
      btn.innerHTML = '<span>Configuração de Guitarra &amp; Motor IA</span><span class="m-acc-arrow">▾</span>';
      guitarBar.classList.add("m-collapsed");
      guitarBar.parentElement.insertBefore(btn, guitarBar);
      btn.addEventListener("click", () => {
        const hidden = guitarBar.classList.toggle("m-collapsed");
        btn.querySelector(".m-acc-arrow").textContent = hidden ? "▾" : "▴";
      });
    }
  }

  function syncMobileDashboard() {
    const usbPill = document.getElementById("usb-pill");
    const usbText = document.getElementById("usb-pill-text")?.textContent || "Aguardando OTG";
    const isOnline = usbPill?.classList.contains("online");
    const isPossible = usbPill?.classList.contains("possible");

    const mUsbChip = document.getElementById("m-usb-chip");
    const mUsbLabel = document.getElementById("m-usb-label");
    if (mUsbChip && mUsbLabel) {
      mUsbChip.classList.toggle("online", !!isOnline);
      mUsbChip.classList.toggle("possible", !isOnline && !!isPossible);
      mUsbLabel.textContent = isOnline ? "OTG ON" : "USB";
    }

    const mDevTitle = document.getElementById("m-dev-status-title");
    const mDevSub = document.getElementById("m-dev-status-sub");
    if (mDevTitle && mDevSub) {
      mDevTitle.textContent = isOnline ? "Cube Baby Conectada" : "Cube Baby Desconectada";
      mDevSub.textContent = usbText;
    }

    const aiPill = document.getElementById("ai-pill");
    const mAiChip = document.getElementById("m-ai-chip");
    if (mAiChip) mAiChip.classList.toggle("online", !!aiPill?.classList.contains("online"));

    const summary = document.getElementById("current-patch-summary")?.textContent || "Power-Zone Clean • Marshall 1960AV";
    const slot = document.getElementById("topbar-slot-value")?.textContent || "A";
    const mPatchName = document.getElementById("m-preview-patch-name");
    const mSlotPill = document.getElementById("m-preview-slot");
    if (mPatchName) mPatchName.textContent = summary;
    if (mSlotPill) mSlotPill.textContent = `SLOT ${slot}`;

    ["c", "b", "a"].forEach((sw) => {
      const realSw = document.getElementById(`sw-${sw}`);
      const miniSw = document.getElementById(`m-mini-sw-${sw}`);
      if (realSw && miniSw) miniSw.classList.toggle("on", realSw.classList.contains("active"));
    });
  }

  window.addEventListener("DOMContentLoaded", () => {
    setupMobileAccordions();
    setMobileView("home");

    document.querySelectorAll("[data-mnav]").forEach((el) => {
      el.addEventListener("click", () => {
        const target = el.dataset.mnav;
        if (target === "stage-fullscreen") {
          if (typeof window.toggleStageMode === "function") window.toggleStageMode(true);
          return;
        }
        if (target === "theme-toggle") {
          document.getElementById("btn-theme-toggle")?.click();
          return;
        }
        if (target === "ai-config") {
          document.getElementById("ai-pill")?.click();
          return;
        }
        setMobileView(target);
      });
    });

    document.getElementById("m-usb-chip")?.addEventListener("click", () => {
      document.getElementById("usb-pill")?.click();
    });
    document.getElementById("m-btn-connect-usb")?.addEventListener("click", () => {
      document.getElementById("usb-pill")?.click();
    });
    document.getElementById("m-ai-chip")?.addEventListener("click", () => {
      document.getElementById("ai-pill")?.click();
    });
    document.getElementById("m-settings-btn")?.addEventListener("click", () => {
      setMobileView("more");
    });

    syncMobileDashboard();
    setInterval(syncMobileDashboard, 1200);
  });

  window.setMobileView = setMobileView;
})();
