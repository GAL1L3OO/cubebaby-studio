"""Banco de presets local em SQLite com suporte a CRUD, duplicação, busca, importação e exportação JSON."""

from __future__ import annotations

import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

from cubebaby_studio.hardware import CubeBabyPatch


class PresetStore:
    """Gerencia a biblioteca local de presets do CubeBaby Studio em SQLite."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        """Abre conexão SQLite garantindo commit/rollback e fechamento explícito do handle (Windows-safe)."""
        conn = sqlite3.connect(str(self.db_path), timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA synchronous=NORMAL")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS presets (
                    id TEXT PRIMARY KEY,
                    song_name TEXT NOT NULL,
                    artist TEXT NOT NULL,
                    section TEXT NOT NULL,
                    tone_type TEXT NOT NULL,
                    patch_json TEXT NOT NULL,
                    guitar_context_json TEXT NOT NULL,
                    analysis_json TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT '',
                    source TEXT NOT NULL DEFAULT 'manual',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS setlists (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    slot_a_json TEXT NOT NULL,
                    slot_b_json TEXT NOT NULL,
                    slot_c_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            # WAL: leituras não bloqueiam escritas (servidor multi-thread)
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_presets_updated ON presets(updated_at DESC)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_presets_tone ON presets(tone_type)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_setlists_updated ON setlists(updated_at DESC)")

    def _row_to_dict(self, row: sqlite3.Row) -> Dict[str, Any]:
        patch = CubeBabyPatch.from_dict(json.loads(row["patch_json"])).to_dict()
        return {
            "id": row["id"],
            "song_name": row["song_name"],
            "artist": row["artist"],
            "section": row["section"],
            "tone_type": row["tone_type"],
            "patch": patch,
            "guitar_context": json.loads(row["guitar_context_json"]),
            "analysis": json.loads(row["analysis_json"]),
            "notes": row["notes"],
            "source": row["source"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def count(self) -> int:
        with self._connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS total FROM presets").fetchone()
            return int(row["total"]) if row else 0

    def count_presets(self, query: str = "", tone_type: str = "") -> int:
        sql = "SELECT COUNT(*) AS total FROM presets WHERE 1=1"
        params: List[Any] = []
        if query.strip():
            like = f"%{query.strip().lower()}%"
            sql += " AND (LOWER(song_name) LIKE ? OR LOWER(artist) LIKE ? OR LOWER(section) LIKE ? OR LOWER(notes) LIKE ?)"
            params.extend([like, like, like, like])
        if tone_type.strip() and tone_type.strip().lower() != "all":
            sql += " AND LOWER(tone_type) = ?"
            params.append(tone_type.strip().lower())
        with self._connect() as conn:
            row = conn.execute(sql, params).fetchone()
            return int(row["total"]) if row else 0

    def list_presets(
        self, query: str = "", tone_type: str = "", limit: Optional[int] = None, offset: int = 0
    ) -> List[Dict[str, Any]]:
        sql = "SELECT * FROM presets WHERE 1=1"
        params: List[Any] = []
        if query.strip():
            like = f"%{query.strip().lower()}%"
            sql += " AND (LOWER(song_name) LIKE ? OR LOWER(artist) LIKE ? OR LOWER(section) LIKE ? OR LOWER(notes) LIKE ?)"
            params.extend([like, like, like, like])
        if tone_type.strip() and tone_type.strip().lower() != "all":
            sql += " AND LOWER(tone_type) = ?"
            params.append(tone_type.strip().lower())
        sql += " ORDER BY updated_at DESC"
        if limit is not None and limit > 0:
            sql += " LIMIT ? OFFSET ?"
            params.extend([int(limit), max(0, int(offset))])
        with self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [self._row_to_dict(r) for r in rows]

    def get_preset(self, preset_id: str) -> Optional[Dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM presets WHERE id = ?", (preset_id,)).fetchone()
        return self._row_to_dict(row) if row else None

    def create_preset(self, data: Dict[str, Any]) -> Dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        preset_id = str(data.get("id") or uuid.uuid4())
        patch_obj = CubeBabyPatch.from_dict(data.get("patch", {}))
        record = {
            "id": preset_id,
            "song_name": str(data.get("song_name", "Preset sem título")).strip() or "Preset sem título",
            "artist": str(data.get("artist", "Artista desconhecido")).strip() or "Artista desconhecido",
            "section": str(data.get("section", "Geral")).strip() or "Geral",
            "tone_type": str(data.get("tone_type", "overdrive")).strip().lower() or "overdrive",
            "patch_json": json.dumps(patch_obj.to_dict(), ensure_ascii=False),
            "guitar_context_json": json.dumps(data.get("guitar_context", {}), ensure_ascii=False),
            "analysis_json": json.dumps(data.get("analysis", {}), ensure_ascii=False),
            "notes": str(data.get("notes", "")).strip(),
            "source": str(data.get("source", "manual")).strip() or "manual",
            "created_at": str(data.get("created_at") or now),
            "updated_at": now,
        }
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO presets (
                    id, song_name, artist, section, tone_type,
                    patch_json, guitar_context_json, analysis_json,
                    notes, source, created_at, updated_at
                ) VALUES (
                    :id, :song_name, :artist, :section, :tone_type,
                    :patch_json, :guitar_context_json, :analysis_json,
                    :notes, :source, :created_at, :updated_at
                )
                """,
                record,
            )
        return self.get_preset(preset_id)  # type: ignore[return-value]

    def update_preset(self, preset_id: str, updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        existing = self.get_preset(preset_id)
        if not existing:
            return None
        now = datetime.now(timezone.utc).isoformat()
        patch_data = updates.get("patch", existing["patch"])
        patch_obj = CubeBabyPatch.from_dict(patch_data)
        record = {
            "id": preset_id,
            "song_name": str(updates.get("song_name", existing["song_name"])).strip() or existing["song_name"],
            "artist": str(updates.get("artist", existing["artist"])).strip() or existing["artist"],
            "section": str(updates.get("section", existing["section"])).strip() or existing["section"],
            "tone_type": str(updates.get("tone_type", existing["tone_type"])).strip().lower() or existing["tone_type"],
            "patch_json": json.dumps(patch_obj.to_dict(), ensure_ascii=False),
            "guitar_context_json": json.dumps(
                updates.get("guitar_context", existing["guitar_context"]), ensure_ascii=False
            ),
            "analysis_json": json.dumps(updates.get("analysis", existing["analysis"]), ensure_ascii=False),
            "notes": str(updates.get("notes", existing["notes"])).strip(),
            "source": str(updates.get("source", existing["source"])).strip() or existing["source"],
            "updated_at": now,
        }
        with self._connect() as conn:
            conn.execute(
                """
                UPDATE presets SET
                    song_name = :song_name,
                    artist = :artist,
                    section = :section,
                    tone_type = :tone_type,
                    patch_json = :patch_json,
                    guitar_context_json = :guitar_context_json,
                    analysis_json = :analysis_json,
                    notes = :notes,
                    source = :source,
                    updated_at = :updated_at
                WHERE id = :id
                """,
                record,
            )
        return self.get_preset(preset_id)

    def duplicate_preset(self, preset_id: str) -> Optional[Dict[str, Any]]:
        existing = self.get_preset(preset_id)
        if not existing:
            return None
        clone = dict(existing)
        clone.pop("id", None)
        clone.pop("created_at", None)
        clone.pop("updated_at", None)
        clone["song_name"] = f"{existing['song_name']} (Cópia)"
        return self.create_preset(clone)

    def delete_preset(self, preset_id: str) -> bool:
        with self._connect() as conn:
            cursor = conn.execute("DELETE FROM presets WHERE id = ?", (preset_id,))
            return cursor.rowcount > 0

    def export_json(self, preset_id: Optional[str] = None) -> Dict[str, Any]:
        if preset_id:
            preset = self.get_preset(preset_id)
            items = [preset] if preset else []
        else:
            items = self.list_presets()
        return {
            "format": "cubebaby-studio-presets",
            "schema_version": 1,
            "hardware_target": "M-VAVE / Cuvave Cube Baby (Guitar)",
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "presets": items,
        }

    def import_json(self, payload: Dict[str, Any]) -> List[Dict[str, Any]]:
        if not isinstance(payload, dict):
            raise ValueError("Payload JSON inválido: esperado objeto raiz.")
        raw_presets = payload.get("presets")
        if raw_presets is None and "patch" in payload:
            raw_presets = [payload]
        if not isinstance(raw_presets, list) or not raw_presets:
            raise ValueError("Nenhum preset encontrado no arquivo JSON.")
        imported: List[Dict[str, Any]] = []
        for item in raw_presets:
            if not isinstance(item, dict) or "patch" not in item:
                continue
            item_copy = dict(item)
            item_copy.pop("id", None)  # Gera novo ID para evitar colisão
            imported.append(self.create_preset(item_copy))
        if not imported:
            raise ValueError("Nenhum preset válido encontrado para importação.")
        return imported

    # ==================== SETLISTS / BANCOS DE SHOW (A + B + C) & .CBBANK ====================
    def _setlist_row_to_dict(self, row: sqlite3.Row) -> Dict[str, Any]:
        return {
            "id": row["id"],
            "name": row["name"],
            "description": row["description"],
            "slots": {
                "A": CubeBabyPatch.from_dict(json.loads(row["slot_a_json"])).to_dict(),
                "B": CubeBabyPatch.from_dict(json.loads(row["slot_b_json"])).to_dict(),
                "C": CubeBabyPatch.from_dict(json.loads(row["slot_c_json"])).to_dict(),
            },
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def list_setlists(self) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM setlists ORDER BY updated_at DESC").fetchall()
        return [self._setlist_row_to_dict(r) for r in rows]

    def get_setlist(self, setlist_id: str) -> Optional[Dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM setlists WHERE id = ?", (setlist_id,)).fetchone()
        return self._setlist_row_to_dict(row) if row else None

    def create_setlist(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        sid = str(payload.get("id") or uuid.uuid4().hex[:12])
        name = str(payload.get("name") or "Setlist Sem Nome").strip()[:120]
        desc = str(payload.get("description") or "").strip()[:400]
        raw_slots = payload.get("slots") or {}
        slot_a = CubeBabyPatch.from_dict(raw_slots.get("A") or {}).validate().to_dict()
        slot_b = CubeBabyPatch.from_dict(raw_slots.get("B") or {}).validate().to_dict()
        slot_c = CubeBabyPatch.from_dict(raw_slots.get("C") or {}).validate().to_dict()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO setlists (id, name, description, slot_a_json, slot_b_json, slot_c_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    sid,
                    name,
                    desc,
                    json.dumps(slot_a, ensure_ascii=False),
                    json.dumps(slot_b, ensure_ascii=False),
                    json.dumps(slot_c, ensure_ascii=False),
                    now,
                    now,
                ),
            )
        created = self.get_setlist(sid)
        assert created is not None
        return created

    def delete_setlist(self, setlist_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM setlists WHERE id = ?", (setlist_id,))
            return cur.rowcount > 0

    def export_cbbank(self, setlist_id: str) -> Optional[Dict[str, Any]]:
        st = self.get_setlist(setlist_id)
        if not st:
            return None
        return {
            "format": "cubebaby-studio-bank",
            "schema_version": 1,
            "hardware_target": "M-VAVE / Cuvave Cube Baby (Guitar)",
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "name": st["name"],
            "description": st["description"],
            "slots": st["slots"],
        }

    def import_cbbank(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        if not isinstance(payload, dict) or not isinstance(payload.get("slots"), dict):
            raise ValueError("Arquivo .cbbank inválido: campo 'slots' (A, B, C) ausente.")
        slots = payload["slots"]
        for k in ("A", "B", "C"):
            if k not in slots or not isinstance(slots[k], dict):
                raise ValueError(f"Arquivo .cbbank incompleto: slot {k} ausente.")
        return self.create_setlist({
            "name": payload.get("name") or "Banco Importado (.cbbank)",
            "description": payload.get("description") or "Importado via backup .cbbank",
            "slots": slots,
        })
