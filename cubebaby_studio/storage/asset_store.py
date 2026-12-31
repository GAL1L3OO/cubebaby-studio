"""Gerenciador local de ativos importados: arquivos IR (.wav), Amps customizados e Pacotes de Pedaleiras Famosas."""

from __future__ import annotations

import base64
import io
import json
import threading
import uuid
import wave
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from cubebaby_studio.hardware import CubeBabyPatch, clamp_int
from cubebaby_studio.storage.security_utils import atomic_write_text

# Catálogo de Pacotes de Pedaleiras Famosas prontos para importação em 1 clique (traduzidos para Cube Baby)
FAMOUS_PEDALBOARD_PACKS: List[Dict[str, Any]] = [
    {
        "id": "pack_top10_classics",
        "brand": "Coleção Top 10",
        "name": "Top 10 Pedais Clássicos (BD-2, OCD, EP, TS9, RAT 2, Carbon Copy, HOF 2, BigSky, HX Stomp)",
        "description": "Os 10 pedais mais icônicos do mundo traduzidos em presets prontos para gravar nos slots A/B/C da Cube Baby.",
        "presets": [
            {
                "song_name": "[Top 10] Boss BD-2 Blues Driver + Carbon Copy",
                "artist": "Boss BD-2 / MXR Carbon Copy",
                "section": "Overdrive Coringa",
                "tone_type": "overdrive",
                "notes": "Versatilidade total: limpe no volume da guitarra ou empurre para saturação cheia.",
                "patch": {"type_slot": 4, "gain": 54, "tone": 56, "mod": 50, "delay_time": 48, "delay_fb": 28, "delay_mix": 24, "reverb": 40, "ir_cab_slot": 6, "volume": 74},
            },
            {
                "song_name": "[Top 10] Fulltone OCD + Hall of Fame 2",
                "artist": "Fulltone OCD / TC Electronic HOF 2",
                "section": "Base & Solo Valvulado",
                "tone_type": "overdrive",
                "notes": "Resposta encorpada de amp valvulado com reverb Hall equilibrado.",
                "patch": {"type_slot": 5, "gain": 64, "tone": 54, "mod": 50, "delay_time": 46, "delay_fb": 24, "delay_mix": 18, "reverb": 44, "ir_cab_slot": 3, "volume": 74},
            },
            {
                "song_name": "[Top 10] Xotic EP Booster + Strymon BigSky",
                "artist": "Xotic EP Booster / Strymon BigSky",
                "section": "Ambient / Worship / Post-Rock",
                "tone_type": "clean",
                "notes": "Clean sempre ligado com brilho e presença + ambiência profunda estilo BigSky.",
                "patch": {"type_slot": 2, "gain": 30, "tone": 64, "mod": 30, "delay_time": 58, "delay_fb": 40, "delay_mix": 32, "reverb": 74, "ir_cab_slot": 4, "volume": 75},
            },
            {
                "song_name": "[Top 10] Ibanez Tube Screamer TS9/TS808 Lead",
                "artist": "Ibanez TS9 / TS808",
                "section": "Solo Médios Empurrados",
                "tone_type": "crunch",
                "notes": "Médios clássicos para cortar a mixagem em solos de blues e rock.",
                "patch": {"type_slot": 3, "gain": 52, "tone": 54, "mod": 50, "delay_time": 50, "delay_fb": 26, "delay_mix": 22, "reverb": 36, "ir_cab_slot": 6, "volume": 74},
            },
            {
                "song_name": "[Top 10] ProCo RAT 2 + MXR Carbon Copy",
                "artist": "ProCo RAT 2 / MXR Carbon Copy",
                "section": "Grunge / Alt-Rock / Quase Fuzz",
                "tone_type": "lead_sustain",
                "notes": "Distorção densa e granulada com delay analógico quente.",
                "patch": {"type_slot": 6, "gain": 72, "tone": 48, "mod": 50, "delay_time": 48, "delay_fb": 28, "delay_mix": 22, "reverb": 34, "ir_cab_slot": 5, "volume": 72},
            },
            {
                "song_name": "[Top 10] Line 6 HX Stomp Hybrid Studio",
                "artist": "Line 6 HX Stomp",
                "section": "Setup Híbrido Moderno",
                "tone_type": "lead_sustain",
                "notes": "Simulação híbrida moderna com 4x12 Diezel V30 SM57 e delay/reverb de estúdio.",
                "patch": {"type_slot": 8, "gain": 70, "tone": 56, "mod": 50, "delay_time": 50, "delay_fb": 28, "delay_mix": 24, "reverb": 42, "ir_cab_slot": 9, "volume": 74},
            },
        ],
    },
    {
        "id": "pack_boss_gt1000",
        "brand": "Boss",
        "name": "Boss GT-1000 / ME-80 Pack",
        "description": "Timbres clássicos Boss: JC-120 Clean + CE-2, Blues Driver Crunch e Lead Arena Delay.",
        "presets": [
            {
                "song_name": "[Boss] JC-120 + CE-2 Clean",
                "artist": "Boss GT-1000 / ME-80",
                "section": "Clean Estéreo",
                "tone_type": "clean",
                "notes": "Importado do pack Boss: headroom limpo com chorus CE-2 suave.",
                "patch": {"type_slot": 1, "gain": 16, "tone": 60, "mod": 28, "delay_time": 44, "delay_fb": 22, "delay_mix": 14, "reverb": 38, "ir_cab_slot": 2, "volume": 74},
            },
            {
                "song_name": "[Boss] BD-2 Blues Driver Crunch",
                "artist": "Boss GT-1000 / ME-80",
                "section": "Blues / Rock Crunch",
                "tone_type": "crunch",
                "notes": "Importado do pack Boss: overdrive dinâmico sensível à palhetada.",
                "patch": {"type_slot": 3, "gain": 48, "tone": 54, "mod": 50, "delay_time": 34, "delay_fb": 16, "delay_mix": 16, "reverb": 28, "ir_cab_slot": 6, "volume": 74},
            },
            {
                "song_name": "[Boss] DS-1 / SD-1 Solo Lead",
                "artist": "Boss GT-1000 / ME-80",
                "section": "Lead Rock",
                "tone_type": "lead_sustain",
                "notes": "Importado do pack Boss: distorção focada com delay quente para solos.",
                "patch": {"type_slot": 6, "gain": 76, "tone": 56, "mod": 50, "delay_time": 52, "delay_fb": 30, "delay_mix": 24, "reverb": 40, "ir_cab_slot": 3, "volume": 72},
            },
        ],
    },
    {
        "id": "pack_line6_helix",
        "brand": "Line 6",
        "name": "Line 6 Helix / HX Stomp Pack",
        "description": "Rigs modernos estilo Helix: Litigator Boutique OD, Placater Dirty e Badonk High Gain.",
        "presets": [
            {
                "song_name": "[Helix] Litigator Boutique OD",
                "artist": "Line 6 Helix / HX Stomp",
                "section": "Overdrive Dinâmico",
                "tone_type": "overdrive",
                "notes": "Traduzido do estilo Helix Litigator para Two Stone / Doctor3 B.",
                "patch": {"type_slot": 4, "gain": 54, "tone": 56, "mod": 50, "delay_time": 46, "delay_fb": 24, "delay_mix": 18, "reverb": 34, "ir_cab_slot": 6, "volume": 74},
            },
            {
                "song_name": "[Helix] Placater Dirty Lead",
                "artist": "Line 6 Helix / HX Stomp",
                "section": "Solo Hot-Rodded",
                "tone_type": "lead_sustain",
                "notes": "Inspirado no Friedman BE-100 do Helix com 4x12 Marshall 1960AV.",
                "patch": {"type_slot": 8, "gain": 74, "tone": 50, "mod": 50, "delay_time": 54, "delay_fb": 32, "delay_mix": 26, "reverb": 42, "ir_cab_slot": 3, "volume": 72},
            },
            {
                "song_name": "[Helix] Badonk Modern Metal",
                "artist": "Line 6 Helix / HX Stomp",
                "section": "Riff High Gain",
                "tone_type": "high_gain",
                "notes": "High gain seco e articulado com gabinete 4x12 Diezel V30 SM57.",
                "patch": {"type_slot": 9, "gain": 82, "tone": 58, "mod": 50, "delay_time": 20, "delay_fb": 10, "delay_mix": 0, "reverb": 14, "ir_cab_slot": 9, "volume": 72},
            },
        ],
    },
    {
        "id": "pack_zoom_g1x",
        "brand": "Zoom",
        "name": "Zoom G1X Four / G3n Pack",
        "description": "Clássicos da Zoom: MS800 Crunch, Ambient Tape Echo e Clean Chorus 80s.",
        "presets": [
            {
                "song_name": "[Zoom] MS800 Classic Crunch",
                "artist": "Zoom G1X Four",
                "section": "Base Rock",
                "tone_type": "overdrive",
                "notes": "Simulação JCM800 estilo Zoom adaptada para Cube Baby.",
                "patch": {"type_slot": 4, "gain": 62, "tone": 58, "mod": 50, "delay_time": 30, "delay_fb": 14, "delay_mix": 12, "reverb": 26, "ir_cab_slot": 3, "volume": 74},
            },
            {
                "song_name": "[Zoom] Ambient Tape Echo Clean",
                "artist": "Zoom G1X Four",
                "section": "Ambient / Post-Rock",
                "tone_type": "clean",
                "notes": "Clean espacial com chorus suave e delay longo.",
                "patch": {"type_slot": 2, "gain": 18, "tone": 56, "mod": 26, "delay_time": 70, "delay_fb": 48, "delay_mix": 38, "reverb": 58, "ir_cab_slot": 4, "volume": 74},
            },
        ],
    },
    {
        "id": "pack_neural_dsp",
        "brand": "Neural DSP",
        "name": "Neural DSP Archetype Pack (Plini / Gojira / Petrucci)",
        "description": "Timbres de estúdio modernos inspirados nos plugins Archetype traduzidos para a Cube Baby.",
        "presets": [
            {
                "song_name": "[Archetype] Plini Ambient Clean",
                "artist": "Neural DSP Style",
                "section": "Clean Prog",
                "tone_type": "clean",
                "notes": "Clean moderno com brilho suave, chorus leve e cauda espacial.",
                "patch": {"type_slot": 2, "gain": 20, "tone": 58, "mod": 30, "delay_time": 60, "delay_fb": 38, "delay_mix": 32, "reverb": 52, "ir_cab_slot": 4, "volume": 75},
            },
            {
                "song_name": "[Archetype] Petrucci Liquid Lead",
                "artist": "Neural DSP Style",
                "section": "Solo Prog Metal",
                "tone_type": "lead_sustain",
                "notes": "Solo encorpado estilo Mesa Boogie JP-2C com delay estéreo/quente.",
                "patch": {"type_slot": 5, "gain": 76, "tone": 54, "mod": 50, "delay_time": 52, "delay_fb": 30, "delay_mix": 24, "reverb": 36, "ir_cab_slot": 7, "volume": 72},
            },
            {
                "song_name": "[Archetype] Gojira 5150 Heavy",
                "artist": "Neural DSP Style",
                "section": "Riff Metal Pesado",
                "tone_type": "high_gain",
                "notes": "Peso moderno em 5150 + Mesa Oversized 4x12 com reverb mínimo.",
                "patch": {"type_slot": 9, "gain": 84, "tone": 52, "mod": 50, "delay_time": 30, "delay_fb": 10, "delay_mix": 0, "reverb": 12, "ir_cab_slot": 7, "volume": 72},
            },
        ],
    },
    {
        "id": "pack_nux_mooer",
        "brand": "NUX / Mooer",
        "name": "NUX MG-300 / Mooer GE200 Pack",
        "description": "Timbres versáteis de palco: Funk Phaser, Vintage Rockabilly e Worship Ambient.",
        "presets": [
            {
                "song_name": "[NUX/Mooer] Funk Phase 90 Clean",
                "artist": "NUX MG-300 / Mooer GE200",
                "section": "Base Funk",
                "tone_type": "clean",
                "notes": "Clean estalado com Phaser rítmico no knob MOD.",
                "patch": {"type_slot": 2, "gain": 22, "tone": 70, "mod": 74, "delay_time": 30, "delay_fb": 10, "delay_mix": 0, "reverb": 22, "ir_cab_slot": 2, "volume": 74},
            },
            {
                "song_name": "[NUX/Mooer] Worship Shimmer-Style Wash",
                "artist": "NUX MG-300 / Mooer GE200",
                "section": "Ambient / Worship",
                "tone_type": "clean",
                "notes": "Clean cremoso com delay pontuado e reverb profundo.",
                "patch": {"type_slot": 2, "gain": 26, "tone": 58, "mod": 28, "delay_time": 46, "delay_fb": 44, "delay_mix": 36, "reverb": 68, "ir_cab_slot": 4, "volume": 74},
            },
        ],
    },
]


class AssetStore:
    """Gerencia arquivos IR (.wav) importados e metadados locais em `data/custom_irs/`."""

    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        self.ir_dir = self.data_dir / "custom_irs"
        self.ir_index_path = self.ir_dir / "index.json"
        self.ir_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()

    def _load_index(self) -> List[Dict[str, Any]]:
        if not self.ir_index_path.is_file():
            return []
        try:
            data = json.loads(self.ir_index_path.read_text(encoding="utf-8"))
            return data if isinstance(data, list) else []
        except Exception:
            return []

    def _save_index(self, items: List[Dict[str, Any]]) -> None:
        atomic_write_text(self.ir_index_path, json.dumps(items, ensure_ascii=False, indent=2))

    def list_irs(self) -> List[Dict[str, Any]]:
        return self._load_index()

    def import_wav_ir(
        self,
        filename: str,
        wav_bytes: bytes,
        target_slot: int = 2,
        notes: str = "",
    ) -> Dict[str, Any]:
        """Valida cabeçalho WAV real, salva em data/custom_irs/ e registra metadados."""
        clean_name = Path(filename or "custom_ir.wav").name
        if not clean_name.lower().endswith(".wav"):
            raise ValueError("Apenas arquivos de Impulse Response no formato .wav são suportados.")
        if len(wav_bytes) < 44 or len(wav_bytes) > 5 * 1024 * 1024:
            raise ValueError("Arquivo .wav inválido ou maior que 5 MB.")

        try:
            with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
                channels = wf.getnchannels()
                sampwidth = wf.getsampwidth()
                framerate = wf.getframerate()
                nframes = wf.getnframes()
                duration_ms = round((nframes / float(framerate)) * 1000.0, 2) if framerate else 0.0
        except Exception as exc:
            raise ValueError(f"Arquivo não é um WAV PCM válido: {exc}") from exc

        ir_id = str(uuid.uuid4())
        stored_file = self.ir_dir / f"{ir_id}_{clean_name}"
        stored_file.write_bytes(wav_bytes)

        slot = clamp_int(target_slot, 2, 9, 2)
        compat_warning = None
        if framerate != 48000 or channels != 1:
            compat_warning = (
                f"Detectado {framerate} Hz / {channels} canal(is). O Cube Baby opera nativamente em 48 kHz Mono; "
                "o CubeSuite converte automaticamente na importação se necessário."
            )

        entry = {
            "id": ir_id,
            "name": Path(clean_name).stem,
            "filename": clean_name,
            "stored_path": str(stored_file),
            "target_slot": slot,
            "sample_rate": framerate,
            "bit_depth": sampwidth * 8,
            "channels": channels,
            "duration_ms": duration_ms,
            "size_bytes": len(wav_bytes),
            "notes": notes.strip(),
            "compat_warning": compat_warning,
            "imported_at": datetime.now(timezone.utc).isoformat(),
        }
        with self._lock:
            items = self._load_index()
            items.insert(0, entry)
            self._save_index(items)
        return entry

    def delete_ir(self, ir_id: str) -> bool:
        with self._lock:
            items = self._load_index()
            remaining = []
            removed = None
            for item in items:
                if item.get("id") == ir_id:
                    removed = item
                else:
                    remaining.append(item)
            if not removed:
                return False
            stored = Path(removed.get("stored_path", ""))
            if stored.is_file():
                try:
                    stored.unlink()
                except OSError:
                    pass
            self._save_index(remaining)
            return True

    @staticmethod
    def import_famous_pack_to_store(pack_id: str, preset_store: Any) -> Dict[str, Any]:
        """Importa um pacote de pedaleira famosa (Boss, Helix, Zoom, Neural DSP, NUX/Mooer) para o SQLite."""
        pack = next((p for p in FAMOUS_PEDALBOARD_PACKS if p["id"] == pack_id), None)
        if not pack:
            raise ValueError(f"Pacote '{pack_id}' não encontrado.")
        imported = []
        for item in pack["presets"]:
            patch = CubeBabyPatch.from_dict(item["patch"]).validate()
            created = preset_store.create_preset(
                {
                    "song_name": item["song_name"],
                    "artist": item["artist"],
                    "section": item["section"],
                    "tone_type": item["tone_type"],
                    "patch": patch.to_dict(),
                    "notes": item["notes"],
                    "source": f"pack:{pack_id}",
                }
            )
            imported.append(created)
        return {"pack": pack["name"], "count": len(imported), "presets": imported}


def decode_base64_wav(b64_text: str) -> bytes:
    """Decodifica string base64 (com ou sem prefixo data:audio/wav;base64,)."""
    cleaned = (b64_text or "").strip()
    if "," in cleaned and cleaned.startswith("data:"):
        cleaned = cleaned.split(",", 1)[1]
    return base64.b64decode(cleaned)
