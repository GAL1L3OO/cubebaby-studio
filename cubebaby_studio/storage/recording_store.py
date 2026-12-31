"""Armazenamento local de gravações de áudio (.wav) capturadas pela interface USB da Cube Baby."""

from __future__ import annotations

import base64
import io
import json
import threading
import uuid
import wave
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

from cubebaby_studio.storage.security_utils import atomic_write_text


class RecordingStore:
    """Gerencia gravações .wav em `data/recordings/` com inspeção real de cabeçalho WAV."""

    def __init__(self, data_dir: Path) -> None:
        self.rec_dir = Path(data_dir) / "recordings"
        self.index_path = self.rec_dir / "index.json"
        self.rec_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()

    def _load_index(self) -> List[Dict[str, Any]]:
        if not self.index_path.is_file():
            return []
        try:
            data = json.loads(self.index_path.read_text(encoding="utf-8"))
            return data if isinstance(data, list) else []
        except Exception:
            return []

    def _save_index(self, items: List[Dict[str, Any]]) -> None:
        atomic_write_text(self.index_path, json.dumps(items, ensure_ascii=False, indent=2))

    def list_recordings(self) -> List[Dict[str, Any]]:
        return self._load_index()

    def get_recording(self, rec_id: str) -> Dict[str, Any] | None:
        return next((x for x in self._load_index() if x.get("id") == rec_id), None)

    def save_wav_recording(
        self,
        title: str,
        wav_bytes: bytes,
        source_mode: str = "cube_baby_usb",
        preset_summary: str = "",
    ) -> Dict[str, Any]:
        if len(wav_bytes) < 44 or len(wav_bytes) > 60 * 1024 * 1024:
            raise ValueError("Arquivo de gravação inválido ou maior que 60 MB.")

        try:
            with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
                channels = wf.getnchannels()
                sampwidth = wf.getsampwidth()
                framerate = wf.getframerate()
                nframes = wf.getnframes()
                duration_sec = round(nframes / float(framerate), 2) if framerate else 0.0
        except Exception as exc:
            raise ValueError(f"Áudio gravado não é um WAV PCM válido: {exc}") from exc

        rec_id = str(uuid.uuid4())
        safe_title = "".join(c if c.isalnum() or c in ("-", "_", " ") else "_" for c in (title or "take")).strip() or "take"
        filename = f"{safe_title.replace(' ', '_')}_{rec_id[:6]}.wav"
        stored = self.rec_dir / filename
        stored.write_bytes(wav_bytes)

        entry = {
            "id": rec_id,
            "title": title.strip() or "Take sem título",
            "filename": filename,
            "stored_path": str(stored),
            "source_mode": source_mode,
            "preset_summary": preset_summary.strip(),
            "sample_rate": framerate,
            "bit_depth": sampwidth * 8,
            "channels": channels,
            "duration_sec": duration_sec,
            "size_bytes": len(wav_bytes),
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        with self._lock:
            items = self._load_index()
            items.insert(0, entry)
            self._save_index(items)
        return entry

    def delete_recording(self, rec_id: str) -> bool:
        with self._lock:
            items = self._load_index()
            remaining = []
            removed = None
            for item in items:
                if item.get("id") == rec_id:
                    removed = item
                else:
                    remaining.append(item)
            if not removed:
                return False
            p = Path(removed.get("stored_path", ""))
            if p.is_file():
                try:
                    p.unlink()
                except OSError:
                    pass
            self._save_index(remaining)
            return True


def decode_base64_audio(b64_text: str) -> bytes:
    cleaned = (b64_text or "").strip()
    if "," in cleaned and cleaned.startswith("data:"):
        cleaned = cleaned.split(",", 1)[1]
    return base64.b64decode(cleaned)
