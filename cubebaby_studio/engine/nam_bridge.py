"""Ponte e Tradutor para Neural Amp Modeler (.nam) e Plugins VST3.

Transparência técnica:
- Arquivos `.nam` contêm redes neurais (WaveNet / LSTM) que rodam em hosts nativos C++
  (Neural Amp Modeler Standalone ou VST3 dentro de uma DAW como Reaper/Cakewalk).
- Este módulo:
  1. Lê e valida metadados reais de arquivos `.nam` (JSON oficial do Neural Amp Modeler).
  2. Traduz o amplificador/drive descrito no `.nam` para o preset equivalente mais próximo no hardware Cube Baby.
  3. Escaneia pastas padrão do Windows (`VST3` e `Neural Amp Modeler`) para detectar plugins instalados.
"""

from __future__ import annotations

import json
import os
import platform
from pathlib import Path
from typing import Any, Dict, List

from cubebaby_studio.hardware import CubeBabyPatch, IR_CAB_MODELS, PREAMP_MODELS


def parse_nam_file(raw_bytes: bytes, filename: str = "model.nam") -> Dict[str, Any]:
    """Faz o parsing real de um arquivo .nam (JSON do Neural Amp Modeler)."""
    if len(raw_bytes) > 25 * 1024 * 1024:
        raise ValueError("Arquivo .nam muito grande (limite 25 MB).")
    try:
        data = json.loads(raw_bytes.decode("utf-8"))
    except Exception as exc:
        raise ValueError(f"Arquivo .nam inválido (esperado JSON do Neural Amp Modeler): {exc}") from exc

    if not isinstance(data, dict) or ("architecture" not in data and "weights" not in data):
        raise ValueError("Este arquivo não possui a estrutura padrão (architecture/weights) de um modelo .nam.")

    meta = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}
    return {
        "filename": Path(filename).name,
        "version": str(data.get("version") or "unknown"),
        "architecture": str(data.get("architecture") or "unknown"),
        "sample_rate": data.get("sample_rate") or 48000,
        "weights_count": len(data.get("weights") or []),
        "metadata": {
            "name": str(meta.get("name") or Path(filename).stem),
            "modeled_by": str(meta.get("modeled_by") or "Não informado"),
            "gear_type": str(meta.get("gear_type") or "amp"),
            "gear_make": str(meta.get("gear_make") or ""),
            "gear_model": str(meta.get("gear_model") or ""),
            "tone_type": str(meta.get("tone_type") or ""),
            "input_level_dbu": meta.get("input_level_dbu"),
            "output_level_dbu": meta.get("output_level_dbu"),
            "loudness": meta.get("loudness"),
            "gain": meta.get("gain"),
        },
    }


def translate_nam_to_cubebaby(nam_info: Dict[str, Any]) -> Dict[str, Any]:
    """Mapeia os metadados de um modelo .nam para o preset equivalente mais próximo na Cube Baby."""
    meta = nam_info.get("metadata", {})
    search_blob = " ".join(
        [
            str(nam_info.get("filename") or ""),
            str(meta.get("name") or ""),
            str(meta.get("gear_make") or ""),
            str(meta.get("gear_model") or ""),
            str(meta.get("tone_type") or ""),
        ]
    ).lower()

    # Heurística determinística por família de amp/drive real do .nam
    if any(k in search_blob for k in ("5150", "6505", "mesa", "rectifier", "diezel", "engl", "peavey", "djent", "metal", "high_gain", "high gain")):
        type_slot, gain, tone, ir_slot, tone_cat = 9, 82, 54, 7, "high_gain"
    elif any(k in search_blob for k in ("soldano", "slo", "jcm800", "jubilee", "friedman", "bogner", "lead", "hi-gain")):
        type_slot, gain, tone, ir_slot, tone_cat = 8, 74, 52, 3, "lead_sustain"
    elif any(k in search_blob for k in ("marshall", "plexi", "jtm", "vox", "ac30", "dr z", "orange", "crunch")):
        type_slot, gain, tone, ir_slot, tone_cat = 4, 58, 56, 3, "overdrive"
    elif any(k in search_blob for k in ("tubescreamer", "ts9", "ts808", "klon", "blues", "od", "overdrive", "dumble", "two rock")):
        type_slot, gain, tone, ir_slot, tone_cat = 3, 50, 54, 6, "crunch"
    elif any(k in search_blob for k in ("fender", "twin", "deluxe", "princeton", "jc120", "jc-120", "jazz", "clean")):
        type_slot, gain, tone, ir_slot, tone_cat = 2, 22, 60, 4, "clean"
    else:
        # Fallback baseado em tone_type do .nam
        tt = str(meta.get("tone_type") or "").lower()
        if "clean" in tt:
            type_slot, gain, tone, ir_slot, tone_cat = 1, 20, 58, 2, "clean"
        elif "crunch" in tt:
            type_slot, gain, tone, ir_slot, tone_cat = 4, 54, 54, 6, "crunch"
        elif "hi" in tt or "lead" in tt:
            type_slot, gain, tone, ir_slot, tone_cat = 8, 76, 52, 3, "lead_sustain"
        else:
            type_slot, gain, tone, ir_slot, tone_cat = 5, 64, 52, 6, "overdrive"

    patch = CubeBabyPatch(
        type_slot=type_slot,
        gain=gain,
        tone=tone,
        mod=50,
        delay_time=45,
        delay_fb=24,
        delay_mix=16 if tone_cat in ("lead_sustain", "overdrive") else 0,
        reverb=28,
        ir_cab_slot=ir_slot,
        volume=72,
        footswitch_c_preamp=True,
        footswitch_b_mod_delay=(tone_cat in ("lead_sustain", "overdrive")),
        footswitch_a_reverb_ir=True,
    ).validate()

    return {
        "nam": nam_info,
        "tone_type": tone_cat,
        "mapped_preamp": PREAMP_MODELS[patch.type_slot]["name"],
        "mapped_ir": IR_CAB_MODELS[patch.ir_cab_slot]["name"],
        "patch": patch.to_dict(),
        "honesty_note": (
            f"Modelo neural '{meta.get('name')}' ({nam_info.get('architecture')}, {nam_info.get('sample_rate')} Hz) "
            "lido com sucesso. A inferência neural exata do .nam roda em host VST3/Standalone (ex.: Reaper + NeuralAmpModeler); "
            "esta tradução gera o equivalente mais próximo para tocar standalone na sua Cube Baby."
        ),
    }


def scan_windows_audio_plugins() -> Dict[str, Any]:
    """Escaneia pastas padrão de VST3 e Neural Amp Modeler no Windows/Linux para listar plugins instalados."""
    os_name = platform.system()
    found: List[Dict[str, str]] = []
    searched_dirs: List[str] = []

    if os_name == "Windows":
        program_files = os.environ.get("ProgramFiles", r"C:\Program Files")
        local_app = os.environ.get("LOCALAPPDATA", "")
        candidates = [
            Path(program_files) / "Common Files" / "VST3",
            Path(program_files) / "Neural Amp Modeler",
            Path(program_files) / "REAPER (x64)",
            Path(local_app) / "Programs" / "Neural Amp Modeler" if local_app else None,
        ]
    else:
        candidates = [Path("/usr/lib/vst3"), Path.home() / ".vst3"]

    for d in candidates:
        if d is None:
            continue
        searched_dirs.append(str(d))
        if not d.exists():
            continue
        try:
            for entry in sorted(d.iterdir()):
                low = entry.name.lower()
                if low.endswith(".vst3") or "neural" in low or "nam" in low or "reaper" in low or "guitar" in low or "amp" in low:
                    found.append({"name": entry.name, "path": str(entry), "kind": "VST3" if low.endswith(".vst3") else "App/Plugin"})
        except OSError:
            continue

    nam_detected = any("neural" in p["name"].lower() or "nam" in p["name"].lower() for p in found)
    return {
        "platform": os_name,
        "nam_installed": nam_detected,
        "searched_dirs": searched_dirs,
        "plugins": found[:40],
        "workflow_tip": (
            "Para usar o Neural Amp Modeler real com a Cube Baby: grave seu take seco (com Preamp OFF / IR OFF na Cube Baby) "
            "no Gravador do CubeBaby Studio, baixe o .WAV 48kHz e carregue na sua DAW/NAM — ou use a tradução acima para tocar direto na pedaleira."
        ),
    }
