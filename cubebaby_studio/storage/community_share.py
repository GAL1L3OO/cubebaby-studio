"""Compartilhamento de presets e Biblioteca Online via Código Compartilhável (CB1:) + GitHub Gists."""

from __future__ import annotations

import base64
import json
import os
import re
import threading
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from cubebaby_studio.hardware import CubeBabyPatch
from cubebaby_studio.storage.security_utils import (
    atomic_write_text,
    protect_secret,
    read_limited_response,
    unprotect_secret,
    validate_outbound_url,
)

SHARE_PREFIX = "CB1:"


def encode_share_code(preset_data: Dict[str, Any]) -> str:
    """Codifica um preset em código compacto CB1:<base64url> para compartilhar em WhatsApp/Discord."""
    patch = CubeBabyPatch.from_dict(preset_data.get("patch", preset_data)).validate()
    compact = {
        "v": 1,
        "song_name": str(preset_data.get("song_name") or "Preset CubeBaby"),
        "artist": str(preset_data.get("artist") or "Comunidade"),
        "section": str(preset_data.get("section") or "Geral"),
        "tone_type": str(preset_data.get("tone_type") or "overdrive"),
        "notes": str(preset_data.get("notes") or ""),
        "patch": {
            "type_slot": patch.type_slot,
            "gain": patch.gain,
            "tone": patch.tone,
            "mod": patch.mod,
            "delay_time": patch.delay_time,
            "delay_fb": patch.delay_fb,
            "delay_mix": patch.delay_mix,
            "reverb": patch.reverb,
            "ir_cab_slot": patch.ir_cab_slot,
            "volume": patch.volume,
            "footswitch_c_preamp": patch.footswitch_c_preamp,
            "footswitch_b_mod_delay": patch.footswitch_b_mod_delay,
            "footswitch_a_reverb_ir": patch.footswitch_a_reverb_ir,
        },
    }
    raw = json.dumps(compact, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    return SHARE_PREFIX + b64


def decode_share_code(code: str) -> Dict[str, Any]:
    """Decodifica e valida um código CB1:... para objeto de preset pronto para uso."""
    text = (code or "").strip()
    if not text.startswith(SHARE_PREFIX):
        raise ValueError("Código de compartilhamento deve começar com 'CB1:'.")
    b64 = text[len(SHARE_PREFIX):].strip()
    pad = "=" * ((4 - len(b64) % 4) % 4)
    try:
        raw = base64.urlsafe_b64decode(b64 + pad)
        obj = json.loads(raw.decode("utf-8"))
    except Exception as exc:
        raise ValueError(f"Código CB1 inválido ou corrompido: {exc}") from exc

    if not isinstance(obj, dict) or "patch" not in obj:
        raise ValueError("Código CB1 não contém dados válidos de preset.")
    patch = CubeBabyPatch.from_dict(obj["patch"]).to_dict()
    return {
        "song_name": str(obj.get("song_name") or "Preset Compartilhado"),
        "artist": str(obj.get("artist") or "Comunidade"),
        "section": str(obj.get("section") or "Geral"),
        "tone_type": str(obj.get("tone_type") or "overdrive"),
        "notes": str(obj.get("notes") or ""),
        "patch": patch,
        "source": "share_code",
    }


def _mask_token(tok: str) -> str:
    t = (tok or "").strip()
    if len(t) <= 8:
        return "****" if t else ""
    return f"{t[:4]}...{t[-4:]}"


class OnlineLibraryClient:
    """Gerencia publicação e importação na Biblioteca Online via GitHub Gists públicos + feed local."""

    def __init__(self, data_dir: Path, timeout_sec: float = 20.0) -> None:
        self.data_dir = Path(data_dir)
        self.config_path = self.data_dir / "community_config.json"
        self.feed_path = self.data_dir / "community_feed.json"
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.timeout_sec = timeout_sec
        self._lock = threading.Lock()

    def _load_config(self) -> Dict[str, str]:
        cfg = {"github_token": "", "author": "Guitarrista CubeBaby"}
        if self.config_path.is_file():
            try:
                saved = json.loads(self.config_path.read_text(encoding="utf-8"))
                if isinstance(saved, dict):
                    cfg["github_token"] = unprotect_secret(str(saved.get("github_token") or ""))
                    cfg["author"] = str(saved.get("author") or "Guitarrista CubeBaby").strip()
            except Exception:
                pass
        return cfg

    def get_public_config(self) -> Dict[str, Any]:
        cfg = self._load_config()
        tok = cfg["github_token"] or os.environ.get("GITHUB_TOKEN", "").strip()
        return {
            "configured": bool(tok),
            "author": cfg["author"],
            "token_masked": _mask_token(tok),
            "feed": self.list_feed(),
        }

    def save_config(self, author: str, github_token: Optional[str] = None) -> Dict[str, Any]:
        with self._lock:
            cfg = self._load_config()
            cfg["author"] = (author or "").strip() or "Guitarrista CubeBaby"
            if github_token is not None:
                cfg["github_token"] = github_token.strip()
            disk_cfg = {
                "author": cfg["author"],
                "github_token": protect_secret(cfg["github_token"]),
            }
            atomic_write_text(self.config_path, json.dumps(disk_cfg, ensure_ascii=False, indent=2), private=True)
        return self.get_public_config()

    def list_feed(self) -> List[Dict[str, Any]]:
        if not self.feed_path.is_file():
            return []
        try:
            data = json.loads(self.feed_path.read_text(encoding="utf-8"))
            return data if isinstance(data, list) else []
        except Exception:
            return []

    def _add_to_feed(self, entry: Dict[str, Any]) -> None:
        with self._lock:
            feed = self.list_feed()
            feed = [x for x in feed if x.get("gist_id") != entry.get("gist_id")]
            feed.insert(0, entry)
            atomic_write_text(self.feed_path, json.dumps(feed[:50], ensure_ascii=False, indent=2))

    def publish_preset_to_gist(self, preset_data: Dict[str, Any]) -> Dict[str, Any]:
        """Publica um preset em um GitHub Gist público para compartilhar na Biblioteca Online."""
        cfg = self._load_config()
        token = cfg["github_token"] or os.environ.get("GITHUB_TOKEN", "").strip()
        if not token:
            raise ConnectionError(
                "Configure um GitHub Personal Access Token (escopo 'gist') para postar na Biblioteca Online. "
                "Sem token, você ainda pode gerar e compartilhar códigos CB1:... gratuitamente!"
            )

        patch = CubeBabyPatch.from_dict(preset_data.get("patch", preset_data)).validate()
        author = str(preset_data.get("author") or cfg["author"])
        song = str(preset_data.get("song_name") or "Preset CubeBaby")
        artist = str(preset_data.get("artist") or "Comunidade")
        doc = {
            "format": "cubebaby-studio-online-preset",
            "schema_version": 1,
            "author": author,
            "song_name": song,
            "artist": artist,
            "section": str(preset_data.get("section") or "Geral"),
            "tone_type": str(preset_data.get("tone_type") or "overdrive"),
            "notes": str(preset_data.get("notes") or ""),
            "share_code": encode_share_code(preset_data),
            "patch": patch.to_dict(),
            "published_at": datetime.now(timezone.utc).isoformat(),
        }

        filename = f"cubebaby_{re.sub(r'[^a-zA-Z0-9_-]+', '_', song.lower()).strip('_') or 'preset'}.json"
        payload = {
            "description": f"CubeBaby Studio Preset: {song} — {artist} (por {author})",
            "public": True,
            "files": {filename: {"content": json.dumps(doc, ensure_ascii=False, indent=2)}},
        }
        req = urllib.request.Request(
            "https://api.github.com/gists",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/vnd.github+json",
                "Authorization": f"Bearer {token}",
                "User-Agent": "CubeBabyStudio/1.0",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_sec) as resp:
                res = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="ignore")[:240]
            raise ConnectionError(f"Erro HTTP {exc.code} ao publicar no GitHub Gist: {detail}") from exc

        entry = {
            "gist_id": res.get("id"),
            "html_url": res.get("html_url"),
            "song_name": song,
            "artist": artist,
            "author": author,
            "tone_type": doc["tone_type"],
            "share_code": doc["share_code"],
            "published_at": doc["published_at"],
        }
        self._add_to_feed(entry)
        return entry

    def fetch_preset(self, source: str) -> Dict[str, Any]:
        """Importa um preset a partir de código CB1:..., URL de GitHub Gist, ID de Gist ou URL JSON direta."""
        text = (source or "").strip()
        if not text:
            raise ValueError("Informe um código CB1:..., link de GitHub Gist ou URL JSON.")

        if text.startswith(SHARE_PREFIX):
            return decode_share_code(text)

        gist_match = re.search(r"gist\.github\.com/(?:[^/]+/)?([0-9a-fA-F]{16,40})", text)
        if gist_match or re.fullmatch(r"[0-9a-fA-F]{20,40}", text):
            gist_id = gist_match.group(1) if gist_match else text
            req = urllib.request.Request(
                f"https://api.github.com/gists/{gist_id}",
                headers={"Accept": "application/vnd.github+json", "User-Agent": "CubeBabyStudio/1.0"},
            )
            with urllib.request.urlopen(req, timeout=self.timeout_sec) as resp:
                gist = json.loads(resp.read().decode("utf-8"))
            files = gist.get("files") or {}
            json_file = next((f for name, f in files.items() if name.endswith(".json")), None)
            if not json_file:
                raise ValueError("Este Gist não contém nenhum arquivo .json de preset do CubeBaby Studio.")
            obj = json.loads(json_file.get("content") or "{}")
            entry = {
                "gist_id": gist_id,
                "html_url": gist.get("html_url"),
                "song_name": obj.get("song_name", "Preset Online"),
                "artist": obj.get("artist", "Comunidade"),
                "author": obj.get("author", "Comunidade"),
                "tone_type": obj.get("tone_type", "overdrive"),
                "share_code": obj.get("share_code") or encode_share_code(obj),
                "published_at": obj.get("published_at") or datetime.now(timezone.utc).isoformat(),
            }
            self._add_to_feed(entry)
        elif text.startswith(("http://", "https://")):
            safe_url = validate_outbound_url(text, allow_localhost=False)
            req = urllib.request.Request(safe_url, headers={"User-Agent": "CubeBabyStudio/1.0"})
            with urllib.request.urlopen(req, timeout=self.timeout_sec) as resp:
                obj = json.loads(read_limited_response(resp, max_bytes=2 * 1024 * 1024).decode("utf-8"))
        else:
            raise ValueError("Formato não reconhecido. Cole um código CB1:..., ID/URL do GitHub Gist ou URL JSON.")

        if "presets" in obj and isinstance(obj["presets"], list) and obj["presets"]:
            obj = obj["presets"][0]
        if "patch" not in obj:
            raise ValueError("JSON remoto não contém um bloco 'patch' válido.")

        patch = CubeBabyPatch.from_dict(obj["patch"]).to_dict()
        return {
            "song_name": str(obj.get("song_name") or "Preset Online"),
            "artist": str(obj.get("artist") or "Comunidade"),
            "section": str(obj.get("section") or "Geral"),
            "tone_type": str(obj.get("tone_type") or "overdrive"),
            "notes": str(obj.get("notes") or ""),
            "patch": patch,
            "source": "online_library",
        }
