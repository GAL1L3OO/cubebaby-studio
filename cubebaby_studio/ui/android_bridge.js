/* CubeBaby Studio — Android Native USB-OTG & Offline Bridge
 * On PC/Browser: window.AndroidCubeBaby is undefined -> does nothing.
 * On Android APK: intercepts /api/* fetch calls and routes hardware SysEx to Kotlin UsbMidiTransport
 * and presets/catalog/AI locally inside the APK.
 */
(function () {
  if (typeof window === "undefined" || !window.AndroidCubeBaby) return;

  const native = window.AndroidCubeBaby;
  const origFetch = window.fetch.bind(window);
  let _catalog = null;

  async function getCatalog() {
    if (_catalog) return _catalog;
    const res = await origFetch("./android_catalog.json");
    _catalog = await res.json();
    return _catalog;
  }

  function jsonResp(obj, status = 200) {
    return new Response(JSON.stringify(obj), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  function loadLocalPresets() {
    try {
      return JSON.parse(localStorage.getItem("cb_android_presets") || "[]");
    } catch (_) {
      return [];
    }
  }

  function saveLocalPresets(list) {
    localStorage.setItem("cb_android_presets", JSON.stringify(list));
  }

  function loadAiCfg() {
    try {
      return JSON.parse(localStorage.getItem("cb_android_ai_cfg") || "null") || {
        provider: "free_ai",
        model: "openai",
        has_api_key: false,
        keyless: true,
        provider_label: "IA Online Gratuita (Android)",
        status: "ready",
      };
    } catch (_) {
      return { provider: "free_ai", model: "openai", has_api_key: false, keyless: true, status: "ready" };
    }
  }

  function compileCustomLocally(cat, body) {
    const sel = body.selection || {};
    const ft = body.fine_tune || {};
    const blocks = cat.pedalboard.blocks || {};
    const amp = (blocks.amp_drive || []).find((b) => b.id === sel.amp_drive) || blocks.amp_drive[0];
    const mod = (blocks.modulation || []).find((b) => b.id === sel.modulation) || blocks.modulation[0];
    const del = (blocks.delay || []).find((b) => b.id === sel.delay) || blocks.delay[0];
    const rev = (blocks.reverb || []).find((b) => b.id === sel.reverb) || blocks.reverb[0];
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));

    const patch = {
      type_slot: sel.preamp_slot_override ? Number(sel.preamp_slot_override) : (amp.type_slot || 5),
      gain: clamp((amp.gain ?? 60) + (ft.gain_offset || 0), 0, 100),
      tone: clamp((amp.tone ?? 55) + (ft.tone_offset || 0), 0, 100),
      mod: mod.mod ?? 50,
      delay_time: del.delay_time ?? 40,
      delay_fb: del.delay_fb ?? 25,
      delay_mix: clamp((del.delay_mix ?? 0) + (ft.ambience_offset || 0), 0, 100),
      reverb: clamp((rev.reverb ?? 30) + (ft.ambience_offset || 0), 0, 100),
      ir_cab_slot: clamp(Number(sel.ir_cab_slot || 3), 1, 9),
      volume: clamp(ft.volume ?? 75, 0, 100),
      footswitch_c_preamp: sel.amp_drive !== "clean_bypass",
      footswitch_b_mod_delay: (sel.modulation !== "mod_off") || (sel.delay !== "delay_off"),
      footswitch_a_reverb_ir: (sel.reverb !== "reverb_off") || Number(sel.ir_cab_slot || 3) > 1,
    };

    return {
      patch,
      tone_type: amp.tone_type || "overdrive",
      summary: `${amp.name} + ${mod.name} + ${del.name} + ${rev.name} + IR Slot ${patch.ir_cab_slot}`,
      hardware_mapping_notes: [
        `Preamp TYPE ${patch.type_slot} • GAIN ${patch.gain}% • TONE ${patch.tone}%`,
        `MOD ${patch.mod}% • DELAY MIX ${patch.delay_mix}% • REVERB ${patch.reverb}% • IR ${patch.ir_cab_slot}`,
      ],
    };
  }

  window.fetch = async function (input, init = {}) {
    const urlStr = typeof input === "string" ? input : (input && input.url ? input.url : "");
    if (!urlStr.startsWith("/api/")) {
      return origFetch(input, init);
    }

    const u = new URL(urlStr, "https://appassets.androidplatform.net");
    const path = u.pathname;
    const method = (init.method || "GET").toUpperCase();
    let body = {};
    if (init.body && typeof init.body === "string") {
      try { body = JSON.parse(init.body); } catch (_) {}
    }

    try {
      // 1. Hardware & Native USB-OTG SysEx Bridge
      if (path === "/api/hardware/manifest") {
        const cat = await getCatalog();
        return jsonResp(cat.manifest);
      }
      if (path === "/api/hardware/detect") {
        const st = JSON.parse(native.getUsbStatusJson());
        if (st.status !== "connected") native.connectUsb();
        return jsonResp(st);
      }
      if (path === "/api/hardware/midi/ports") {
        return jsonResp(JSON.parse(native.getMidiPortsJson()));
      }
      if (path === "/api/hardware/midi/probe") {
        native.connectUsb();
        return jsonResp(JSON.parse(native.getUsbStatusJson()));
      }
      if (path === "/api/hardware/midi/read-presets") {
        const r = JSON.parse(native.readPresetsJson());
        return jsonResp(r, r.ok ? 200 : 400);
      }
      if (path === "/api/hardware/midi/write-preset") {
        const r = JSON.parse(native.writeSinglePresetJson(body.slot || "A", JSON.stringify(body.patch || {})));
        return jsonResp(r, r.ok ? 200 : 400);
      }
      if (path === "/api/hardware/midi/write-bank") {
        const r = JSON.parse(native.writeBankJson(JSON.stringify(body.slots || {})));
        return jsonResp(r, r.ok ? 200 : 400);
      }
      if (path === "/api/hardware/midi/live-param") {
        const r = JSON.parse(native.sendLiveParamJson(body.slot || "A", body.knob || "", String(body.value ?? "")));
        return jsonResp(r, r.ok ? 200 : 400);
      }
      if (path === "/api/hardware/midi/live-patch") {
        const r = JSON.parse(native.applyPatchLiveJson(body.slot || "A", JSON.stringify(body.patch || {})));
        return jsonResp(r, r.ok ? 200 : 400);
      }

      // 2. Pedalboard Catalog & Compiler
      if (path === "/api/pedalboard/blocks") {
        const cat = await getCatalog();
        return jsonResp(cat.pedalboard);
      }
      if (path === "/api/pedalboard/compile") {
        const cat = await getCatalog();
        return jsonResp(compileCustomLocally(cat, body));
      }
      if (path === "/api/patch/instructions") {
        const p = body.patch || {};
        return jsonResp({
          physical_instructions: [
            `1. Modo LIVE: ajuste TYPE=${p.type_slot}, GAIN=${p.gain}%, TONE=${p.tone}%, MOD=${p.mod}%, DELAY MIX=${p.delay_mix}%, REVERB=${p.reverb}%, IR=${p.ir_cab_slot}.`,
            `2. Ou toque em "Gravar na Cube Baby (USB)" para gravar direto no Slot ${body.target_slot || "A"} via cabo OTG.`,
          ],
        });
      }

      // 3. Presets (Offline LocalStorage)
      if (path === "/api/presets" && method === "GET") {
        let list = loadLocalPresets();
        const q = (u.searchParams.get("q") || "").toLowerCase();
        const t = u.searchParams.get("tone_type") || "all";
        if (q) list = list.filter((p) => `${p.song_name} ${p.artist} ${p.notes || ""}`.toLowerCase().includes(q));
        if (t && t !== "all") list = list.filter((p) => p.tone_type === t);
        return jsonResp({ presets: list });
      }
      if (path === "/api/presets" && method === "POST") {
        const list = loadLocalPresets();
        const item = { ...body, id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, updated_at: new Date().toISOString() };
        list.unshift(item);
        saveLocalPresets(list);
        return jsonResp({ preset: item }, 201);
      }
      if (path.startsWith("/api/presets/") && method === "DELETE") {
        const id = path.split("/").pop();
        saveLocalPresets(loadLocalPresets().filter((x) => x.id !== id));
        return jsonResp({ ok: true });
      }
      if (path.startsWith("/api/presets/") && method === "PUT") {
        const id = path.split("/").pop();
        const list = loadLocalPresets().map((x) => (x.id === id ? { ...x, ...body, id } : x));
        saveLocalPresets(list);
        return jsonResp({ ok: true });
      }
      if (path === "/api/presets/import") {
        const incoming = Array.isArray(body.presets) ? body.presets : (body.patch ? [body] : []);
        const list = loadLocalPresets();
        incoming.forEach((p) => list.unshift({ ...p, id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }));
        saveLocalPresets(list);
        return jsonResp({ count: incoming.length });
      }

      // 4. Famous Packs & Assets
      if (path === "/api/assets/packs") {
        const cat = await getCatalog();
        return jsonResp({ packs: cat.famous_packs || [] });
      }
      if (path === "/api/assets/packs/import-builtin") {
        const cat = await getCatalog();
        const pk = (cat.famous_packs || []).find((x) => x.id === body.pack_id);
        if (!pk) return jsonResp({ error: "Pacote não encontrado" }, 404);
        const list = loadLocalPresets();
        (pk.presets || []).forEach((p) => list.unshift({ ...p, id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }));
        saveLocalPresets(list);
        return jsonResp({ count: (pk.presets || []).length, pack: pk.name });
      }
      if (path === "/api/assets/irs") return jsonResp({ irs: [] });
      if (path === "/api/recordings") return jsonResp({ recordings: [] });
      if (path === "/api/community/config") return jsonResp({ author: "Android CubeBaby", token_masked: "" });
      if (path === "/api/community/share-code") {
        const code = "CB1:" + btoa(unescape(encodeURIComponent(JSON.stringify(body)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        return jsonResp({ share_code: code });
      }

      // 5. Keyless AI Engineer & Chat IA (Direct HTTPS via Pollinations + Offline Fallback)
      if (path === "/api/ai/config" && method === "GET") return jsonResp(loadAiCfg());
      if (path === "/api/ai/config" && method === "POST") {
        const cfg = { ...loadAiCfg(), ...body, status: "ready" };
        localStorage.setItem("cb_android_ai_cfg", JSON.stringify(cfg));
        return jsonResp(cfg);
      }
      if (path === "/api/ai/chat" || path === "/api/engineer/generate") {
        const userText = body.message || body.query || "Timbre de rock clássico na Cube Baby";
        const prompt = `Você é o engenheiro de timbres da pedaleira M-VAVE Cube Baby (9 preamps TYPE 1..9, GAIN 0..100, TONE 0..100, MOD 0..100 onde 50=OFF, DELAY TIME/FB/MIX 0..100, REVERB 0..100, IR CAB 1..9, VOLUME 0..100). Responda em PT-BR de forma prática para: ${userText}`;
        let reply = "Sugestão pronta para Cube Baby: TYPE 5 (Coral OD), GAIN 68%, TONE 58%, MOD 50% (OFF), DELAY MIX 22%, REVERB 32%, IR Slot 3 (Marshall 1960AV).";
        try {
          const aiRes = await origFetch("https://text.pollinations.ai/openai", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: "openai", messages: [{ role: "user", content: prompt }] }),
          });
          if (aiRes.ok) {
            const aiData = await aiRes.json();
            reply = aiData?.choices?.[0]?.message?.content || reply;
          }
        } catch (_) {}
        const patch = { type_slot: 5, gain: 68, tone: 58, mod: 50, delay_time: 42, delay_fb: 28, delay_mix: 22, reverb: 32, ir_cab_slot: 3, volume: 78, footswitch_c_preamp: true, footswitch_b_mod_delay: true, footswitch_a_reverb_ir: true };
        if (path === "/api/ai/chat") {
          return jsonResp({ reply, suggested_patch: patch, provider_label: "IA Online Gratuita (Android)" });
        }
        return jsonResp({
          song_name: userText,
          artist: "Engenheiro IA (Android)",
          section: "Geral",
          tone_type: "overdrive",
          patch,
          explanation: reply,
          physical_instructions: ["Toque em Aplicar no Pedal ou Gravar na Cube Baby (USB) para enviar via cabo OTG."],
          limitations: [],
        });
      }

      return jsonResp({ ok: true });
    } catch (err) {
      return jsonResp({ ok: false, error: String(err.message || err) }, 500);
    }
  };
})();
