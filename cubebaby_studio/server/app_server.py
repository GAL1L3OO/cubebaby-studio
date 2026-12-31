"""Servidor HTTP local (stdlib) para o aplicativo desktop CubeBaby Studio.

Separa completamente a camada de apresentação (UI) dos módulos de hardware, motor de timbres,
banco SQLite de presets e integração com Agente de IA Online.
"""

from __future__ import annotations

import gzip
import hashlib
import hmac
import io
import json
import mimetypes
import sys
import urllib.parse
import zipfile
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional

from cubebaby_studio.ai import CloudAIClient
from cubebaby_studio.engine import (
    ToneEngine,
    compile_custom_pedalboard,
    get_pedalboard_catalog,
    parse_nam_file,
    scan_windows_audio_plugins,
    seed_default_presets,
    translate_nam_to_cubebaby,
)
from cubebaby_studio.engine.community_presets import search_community_presets
from cubebaby_studio.hardware import (
    CubeBabyPatch,
    FILTER_IR_PRESETS,
    generate_filter_ir_wav,
    detect_cubebaby_usb,
    get_hardware_manifest,
    list_midi_ports,
    read_presets_from_hardware,
    run_readonly_midi_probe,
    send_live_param_to_hardware,
    send_live_patch_to_hardware,
    write_full_bank_to_hardware,
    write_preset_to_hardware,
)
from cubebaby_studio.storage import (
    AssetStore,
    FAMOUS_PEDALBOARD_PACKS,
    OnlineLibraryClient,
    PresetStore,
    RecordingStore,
    decode_base64_audio,
    decode_base64_wav,
    encode_share_code,
)
from cubebaby_studio import __version__
from cubebaby_studio.storage.app_updater import check_for_updates, download_and_apply_update
from cubebaby_studio.storage.security_utils import sanitize_content_disposition_filename


MAX_BODY_BYTES = 25 * 1024 * 1024  # 25 MB (WAV/NAM em base64)

LIVE_PATCH_KEYS = (
    "type_slot", "gain", "tone", "mod",
    "delay_time", "delay_fb", "delay_mix",
    "reverb", "ir_cab_slot", "volume",
    "footswitch_c_preamp", "footswitch_b_mod_delay", "footswitch_a_reverb_ir",
)


class CubeBabyAppServer(ThreadingHTTPServer):
    """Servidor local com estado injetado (store, engine, ai_client, ui_dir)."""

    allow_reuse_address = True

    def __init__(
        self,
        server_address: tuple[str, int],
        store: PresetStore,
        asset_store: AssetStore,
        recording_store: RecordingStore,
        online_library: OnlineLibraryClient,
        tone_engine: ToneEngine,
        ai_client: CloudAIClient,
        ui_dir: Path,
        lan_pin: Optional[str] = None,
    ) -> None:
        self.store = store
        self.asset_store = asset_store
        self.recording_store = recording_store
        self.online_library = online_library
        self.tone_engine = tone_engine
        self.ai_client = ai_client
        self.ui_dir = ui_dir
        self.lan_pin = (lan_pin or "").strip() or None
        super().__init__(server_address, CubeBabyRequestHandler)


class CubeBabyRequestHandler(BaseHTTPRequestHandler):
    """Manipulador de rotas REST e arquivos estáticos da interface."""

    server: CubeBabyAppServer

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def _send_json(self, status: int, payload: Dict[str, Any]) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _is_local_client(self) -> bool:
        ip = (self.client_address[0] if self.client_address else "") or ""
        return ip in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

    def _check_lan_auth(self, path: str) -> bool:
        """Quando iniciado com --lan, exige PIN para clientes remotos (não-localhost) nas rotas /api/*."""
        pin = self.server.lan_pin
        if not pin or self._is_local_client():
            return True
        if not path.startswith("/api/") or path in ("/api/health", "/api/auth/pin"):
            return True
        provided = (self.headers.get("X-CubeBaby-Pin") or "").strip()
        if not provided:
            cookie_hdr = self.headers.get("Cookie") or ""
            if cookie_hdr:
                c = SimpleCookie()
                try:
                    c.load(cookie_hdr)
                    if "cb_pin" in c:
                        provided = c["cb_pin"].value.strip()
                except Exception:
                    pass
        if provided and hmac.compare_digest(provided, pin):
            return True
        self._send_json(
            HTTPStatus.UNAUTHORIZED,
            {"error": "PIN da rede local necessário.", "pin_required": True},
        )
        return False

    def _check_write_request(self) -> bool:
        """Bloqueia CSRF (Origin de outro site ou null), Content-Type incorreto e corpos gigantes."""
        origin = self.headers.get("Origin")
        if origin is not None:
            if origin.strip().lower() == "null":
                self._send_json(HTTPStatus.FORBIDDEN, {"error": "Origem nula não permitida."})
                return False
            origin_host = urllib.parse.urlparse(origin).netloc.lower()
            if origin_host != (self.headers.get("Host") or "").lower():
                self._send_json(HTTPStatus.FORBIDDEN, {"error": "Origem não permitida."})
                return False
        try:
            length = int(self.headers.get("Content-Length", "0") or 0)
        except ValueError:
            length = -1
        if length < 0 or length > MAX_BODY_BYTES:
            self._send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "Requisição muito grande."})
            return False
        if length > 0:
            ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if ctype != "application/json":
                self._send_json(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"error": "Use Content-Type: application/json."})
                return False
        return True

    def _read_json_body(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def _serve_static(self, rel_path: str) -> None:
        if rel_path in ("", "/"):
            rel_path = "index.html"
        else:
            rel_path = rel_path.lstrip("/")
        ui_root = self.server.ui_dir.resolve()
        target = (ui_root / rel_path).resolve()
        if not target.is_relative_to(ui_root) or not target.is_file():
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Recurso não encontrado."})
            return
        mime, _ = mimetypes.guess_type(str(target))
        mime = mime or "application/octet-stream"
        if mime.startswith("text/") or mime in ("application/javascript", "application/json", "image/svg+xml"):
            mime += "; charset=utf-8"
        content = target.read_bytes()
        etag = f'"{hashlib.sha256(content).hexdigest()[:16]}"'
        if self.headers.get("If-None-Match") == etag:
            self.send_response(HTTPStatus.NOT_MODIFIED)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            return

        compressible = mime.startswith(("text/", "application/javascript", "application/json", "image/svg+xml"))
        accept_enc = (self.headers.get("Accept-Encoding") or "").lower()
        use_gzip = compressible and "gzip" in accept_enc and len(content) >= 1024
        body = gzip.compress(content, compresslevel=6) if use_gzip else content

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime)
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if not self._check_lan_auth(path):
            return

        if path == "/api/health":
            self._send_json(
                HTTPStatus.OK,
                {
                    "status": "ok",
                    "app": "CubeBaby Studio",
                    "version": __version__,
                    "lan_pin_enabled": bool(self.server.lan_pin),
                },
            )
            return

        if path == "/api/system/update-check":
            res = check_for_updates()
            self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_GATEWAY, res)
            return

        if path == "/api/hardware":
            self._send_json(HTTPStatus.OK, get_hardware_manifest())
            return

        if path == "/api/setlists":
            self._send_json(HTTPStatus.OK, {"setlists": self.server.store.list_setlists()})
            return

        if path.startswith("/api/setlists/") and path.endswith("/export"):
            sid = path.removeprefix("/api/setlists/").removesuffix("/export").strip("/")
            bank = self.server.store.export_cbbank(sid)
            if not bank:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Setlist não encontrado."})
                return
            fname = sanitize_content_disposition_filename(f"{bank.get('name', 'cubebaby-bank')}.cbbank", "cubebaby-bank.cbbank")
            raw = json.dumps(bank, ensure_ascii=False, indent=2).encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return

        if path == "/api/pedalboard/blocks":
            self._send_json(HTTPStatus.OK, get_pedalboard_catalog())
            return

        if path == "/api/hardware/detect":
            quick = (qs.get("quick", ["0"])[0] or "0").lower() in ("1", "true", "yes")
            self._send_json(HTTPStatus.OK, detect_cubebaby_usb(deep=not quick))
            return

        if path == "/api/hardware/midi/ports":
            self._send_json(HTTPStatus.OK, list_midi_ports())
            return

        if path == "/api/hardware/midi/read-presets":
            in_id = qs.get("in_port_id", [None])[0]
            out_id = qs.get("out_port_id", [None])[0]
            res = read_presets_from_hardware(
                in_port_id=int(in_id) if in_id not in (None, "") else None,
                out_port_id=int(out_id) if out_id not in (None, "") else None,
            )
            self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_GATEWAY, res)
            return

        if path == "/api/ai/config":
            self._send_json(HTTPStatus.OK, self.server.ai_client.get_public_config())
            return

        if path == "/api/assets/irs":
            self._send_json(HTTPStatus.OK, {"irs": self.server.asset_store.list_irs(), "filter_presets": FILTER_IR_PRESETS})
            return

        if path.startswith("/api/assets/irs/") and path.endswith("/download"):
            ir_id = path.removeprefix("/api/assets/irs/").removesuffix("/download").strip("/")
            match = next((x for x in self.server.asset_store.list_irs() if x.get("id") == ir_id), None)
            if not match or not Path(match.get("stored_path", "")).is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Arquivo WAV não encontrado."})
                return
            wav_data = Path(match["stored_path"]).read_bytes()
            safe_name = sanitize_content_disposition_filename(match.get("filename", "custom_ir.wav"), "custom_ir.wav")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Disposition", f'attachment; filename="{safe_name}"')
            self.send_header("Content-Length", str(len(wav_data)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(wav_data)
            return

        if path == "/api/recordings":
            self._send_json(HTTPStatus.OK, {"recordings": self.server.recording_store.list_recordings()})
            return

        if path.startswith("/api/recordings/") and path.endswith("/download"):
            rec_id = path.removeprefix("/api/recordings/").removesuffix("/download").strip("/")
            rec = self.server.recording_store.get_recording(rec_id)
            if not rec or not Path(rec.get("stored_path", "")).is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Gravação não encontrada."})
                return
            wav_data = Path(rec["stored_path"]).read_bytes()
            safe_name = sanitize_content_disposition_filename(rec.get("filename", "recording.wav"), "recording.wav")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Disposition", f'inline; filename="{safe_name}"')
            self.send_header("Content-Length", str(len(wav_data)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(wav_data)
            return

        if path == "/api/plugins/scan":
            self._send_json(HTTPStatus.OK, scan_windows_audio_plugins())
            return

        if path == "/api/community/config":
            self._send_json(HTTPStatus.OK, self.server.online_library.get_public_config())
            return

        if path == "/api/assets/packs":
            self._send_json(HTTPStatus.OK, {"packs": FAMOUS_PEDALBOARD_PACKS})
            return

        if path == "/api/presets":
            q = qs.get("q", [""])[0]
            tone_type = qs.get("tone_type", [""])[0]
            try:
                limit = int(qs.get("limit", ["0"])[0] or 0) or None
                offset = int(qs.get("offset", ["0"])[0] or 0)
            except ValueError:
                limit, offset = None, 0
            items = self.server.store.list_presets(query=q, tone_type=tone_type, limit=limit, offset=offset)
            total = self.server.store.count_presets(query=q, tone_type=tone_type) if limit is not None else len(items)
            self._send_json(HTTPStatus.OK, {"presets": items, "total": total})
            return

        if path == "/api/presets/export":
            preset_id = qs.get("id", [None])[0]
            self._send_json(HTTPStatus.OK, self.server.store.export_json(preset_id=preset_id))
            return

        if path == "/api/community/site/presets":
            qs = urllib.parse.parse_qs(parsed.query)
            q = (qs.get("q", [""])[0] or "").strip()
            sort = (qs.get("sort", ["popular"])[0] or "popular").strip()
            model_id = (qs.get("model_id", ["cube-baby"])[0] or "cube-baby").strip()
            try:
                page = int(qs.get("page", ["1"])[0] or 1)
            except ValueError:
                page = 1
            try:
                limit = int(qs.get("limit", ["24"])[0] or 24)
            except ValueError:
                limit = 24
            try:
                res = search_community_presets(query=q, sort=sort, page=page, limit=limit, model_id=model_id)
                self._send_json(HTTPStatus.OK, res)
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"error": str(exc), "presets": []})
            return

        if path.startswith("/api/presets/"):
            preset_id = path.removeprefix("/api/presets/").strip("/")
            preset = self.server.store.get_preset(preset_id)
            if not preset:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Preset não encontrado."})
                return
            self._send_json(HTTPStatus.OK, {"preset": preset})
            return

        self._serve_static(path)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if not self._check_write_request():
            return

        try:
            body = self._read_json_body()
        except Exception as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"JSON inválido: {exc}"})
            return

        if path == "/api/auth/pin":
            pin = self.server.lan_pin
            if not pin:
                self._send_json(HTTPStatus.OK, {"ok": True, "pin_required": False})
                return
            provided = str(body.get("pin") or "").strip()
            if not provided or not hmac.compare_digest(provided, pin):
                self._send_json(HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "PIN incorreto.", "pin_required": True})
                return
            raw = json.dumps({"ok": True}, ensure_ascii=False).encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Set-Cookie", f"cb_pin={pin}; Path=/; HttpOnly; SameSite=Strict")
            self.end_headers()
            self.wfile.write(raw)
            return

        if not self._check_lan_auth(path):
            return

        if path == "/api/pedalboard/compile":
            res = compile_custom_pedalboard(body.get("selection", body), body.get("fine_tune"))
            self._send_json(HTTPStatus.OK, res)
            return

        if path == "/api/hardware/midi/live-param":
            slot = str(body.get("slot") or "A").upper()
            knob = str(body.get("knob") or "")
            val = body.get("value")
            in_id = body.get("in_port_id")
            out_id = body.get("out_port_id")
            res = send_live_param_to_hardware(
                slot_letter=slot,
                knob_name=knob,
                ui_value=val,
                in_port_id=int(in_id) if in_id not in (None, "") else None,
                out_port_id=int(out_id) if out_id not in (None, "") else None,
            )
            self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_GATEWAY, res)
            return

        if path == "/api/hardware/midi/live-patch":
            # Envia o patch inteiro numa única sessão WinMM MIDI (evita 13 open/close em sequência)
            slot = str(body.get("slot") or "A").upper()
            patch_data = body.get("patch") or {}
            in_id = body.get("in_port_id")
            out_id = body.get("out_port_id")
            in_port = int(in_id) if in_id not in (None, "") else None
            out_port = int(out_id) if out_id not in (None, "") else None
            res = send_live_patch_to_hardware(
                slot_letter=slot,
                patch_data=patch_data,
                in_port_id=in_port,
                out_port_id=out_port,
            )
            self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_GATEWAY, res)
            return

        if path == "/api/hardware/midi/write-bank":
            slots = body.get("slots", {})
            in_id = body.get("in_port_id")
            out_id = body.get("out_port_id")
            res = write_full_bank_to_hardware(
                slots_patches=slots,
                in_port_id=int(in_id) if in_id not in (None, "") else None,
                out_port_id=int(out_id) if out_id not in (None, "") else None,
            )
            self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_GATEWAY, res)
            return

        if path == "/api/hardware/midi/write-preset":
            slot = str(body.get("slot") or "A").upper()
            patch_data = body.get("patch", {})
            in_id = body.get("in_port_id")
            out_id = body.get("out_port_id")
            res = write_preset_to_hardware(
                slot_letter=slot,
                patch_data=patch_data,
                in_port_id=int(in_id) if in_id not in (None, "") else None,
                out_port_id=int(out_id) if out_id not in (None, "") else None,
            )
            self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_GATEWAY, res)
            return

        if path == "/api/hardware/midi/probe":
            in_id = body.get("in_port_id")
            out_id = body.get("out_port_id")
            listen_sec = float(body.get("listen_seconds") or 1.5)
            report = run_readonly_midi_probe(
                in_port_id=int(in_id) if in_id not in (None, "") else None,
                out_port_id=int(out_id) if out_id not in (None, "") else None,
                listen_seconds=listen_sec,
            )
            self._send_json(HTTPStatus.OK, report)
            return

        if path == "/api/ai/config":
            try:
                updated = self.server.ai_client.save_config(
                    provider=str(body.get("provider") or "gemini"),
                    model=body.get("model"),
                    api_key=body.get("api_key") if "api_key" in body else None,
                    base_url=body.get("base_url"),
                )
                self._send_json(HTTPStatus.OK, updated)
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/ai/test":
            res = self.server.ai_client.test_connection()
            self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_GATEWAY, res)
            return

        if path == "/api/system/update-apply":
            res = download_and_apply_update(asset_url=body.get("asset_url"))
            self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_GATEWAY, res)
            return

        if path == "/api/setlists":
            try:
                created = self.server.store.create_setlist(body)
                self._send_json(HTTPStatus.CREATED, created)
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/setlists/import":
            try:
                created = self.server.store.import_cbbank(body)
                self._send_json(HTTPStatus.CREATED, created)
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/ai/chat":
            try:
                res = self.server.ai_client.chat_with_engineer(
                    messages=body.get("messages", []),
                    guitar_context=body.get("guitar_context"),
                    current_patch=body.get("current_patch"),
                )
                self._send_json(HTTPStatus.OK, res)
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": str(exc)})
            return

        if path == "/api/assets/irs/generate-filter":
            try:
                preset_id = str(body.get("preset_id") or "").strip()
                wav_bytes = generate_filter_ir_wav(
                    preset_id=preset_id,
                    bass_db=float(body.get("bass_db") or 0),
                    mid_db=float(body.get("mid_db") or 0),
                    mid_freq=float(body.get("mid_freq") or 900),
                    mid_q=float(body.get("mid_q") or 1.4),
                    treble_db=float(body.get("treble_db") or 0),
                    lowpass_hz=float(body.get("lowpass_hz") or 5500),
                    highpass_hz=float(body.get("highpass_hz") or 85),
                )
                custom_name = str(body.get("name") or preset_id or "custom_filter_ir").strip().replace(" ", "_")
                if not custom_name.lower().endswith(".wav"):
                    custom_name += ".wav"
                notes = str(body.get("notes") or (FILTER_IR_PRESETS[preset_id]["description"] if preset_id in FILTER_IR_PRESETS else "IR de filtro sintetizado 48kHz Mono"))
                entry = self.server.asset_store.import_wav_ir(
                    filename=custom_name,
                    wav_bytes=wav_bytes,
                    target_slot=int(body.get("target_slot") or 2),
                    notes=notes,
                )
                self._send_json(HTTPStatus.CREATED, {"ir": entry})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/assets/irs/import":
            try:
                wav_bytes = decode_base64_wav(str(body.get("content_base64") or ""))
                entry = self.server.asset_store.import_wav_ir(
                    filename=str(body.get("filename") or "custom.wav"),
                    wav_bytes=wav_bytes,
                    target_slot=int(body.get("target_slot") or 2),
                    notes=str(body.get("notes") or ""),
                )
                self._send_json(HTTPStatus.CREATED, {"ir": entry})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/recordings":
            try:
                wav_bytes = decode_base64_audio(str(body.get("content_base64") or ""))
                entry = self.server.recording_store.save_wav_recording(
                    title=str(body.get("title") or "Take Guitarra"),
                    wav_bytes=wav_bytes,
                    source_mode=str(body.get("source_mode") or "cube_baby_usb"),
                    preset_summary=str(body.get("preset_summary") or ""),
                )
                self._send_json(HTTPStatus.CREATED, {"recording": entry})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/plugins/nam/import":
            try:
                raw_bytes = decode_base64_audio(str(body.get("content_base64") or ""))
                nam_info = parse_nam_file(raw_bytes, filename=str(body.get("filename") or "model.nam"))
                translated = translate_nam_to_cubebaby(nam_info)
                self._send_json(HTTPStatus.OK, translated)
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/assets/tone3000/import":
            try:
                filename = str(body.get("filename") or "tone3000_pack")
                target_slot = max(2, min(9, int(body.get("target_slot") or 2)))
                notes_prefix = str(body.get("notes") or "TONE3000").strip() or "TONE3000"
                raw_bytes = decode_base64_audio(str(body.get("content_base64") or ""))
                lower_name = filename.lower()
                imported_irs = []
                translated_nams = []
                errors = []

                def _ingest_single(inner_name: str, inner_bytes: bytes, slot_num: int) -> None:
                    ln = inner_name.lower()
                    if ln.endswith(".wav"):
                        entry = self.server.asset_store.import_wav_ir(
                            filename=Path(inner_name).name,
                            wav_bytes=inner_bytes,
                            target_slot=slot_num,
                            notes=f"{notes_prefix} • {Path(filename).stem}",
                        )
                        imported_irs.append(entry)
                    elif ln.endswith(".nam") or ln.endswith(".json"):
                        nam_info = parse_nam_file(inner_bytes, filename=Path(inner_name).name)
                        translated_nams.append(translate_nam_to_cubebaby(nam_info))

                if lower_name.endswith(".zip"):
                    with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
                        total_unpacked = 0
                        processed = 0
                        cur_slot = target_slot
                        for info in zf.infolist():
                            if info.is_dir():
                                continue
                            base = Path(info.filename).name
                            if not base or base.startswith(".") or "__MACOSX" in info.filename:
                                continue
                            if not base.lower().endswith((".nam", ".wav")):
                                continue
                            if processed >= 40:
                                errors.append("Limite de 40 arquivos por pacote .zip atingido.")
                                break
                            if info.file_size > 25 * 1024 * 1024 or total_unpacked + info.file_size > 60 * 1024 * 1024:
                                errors.append(f"{base}: arquivo ignorado por exceder limite de tamanho.")
                                continue
                            try:
                                data_bytes = zf.read(info)
                                total_unpacked += len(data_bytes)
                                processed += 1
                                _ingest_single(base, data_bytes, cur_slot)
                                if base.lower().endswith(".wav"):
                                    cur_slot = 2 if cur_slot >= 9 else cur_slot + 1
                            except Exception as item_exc:
                                errors.append(f"{base}: {item_exc}")
                elif lower_name.endswith((".wav", ".nam", ".json")):
                    _ingest_single(filename, raw_bytes, target_slot)
                else:
                    raise ValueError("Formato não suportado. Envie arquivos .zip, .nam ou .wav baixados do TONE3000.")

                if not imported_irs and not translated_nams and not errors:
                    raise ValueError("Nenhum arquivo .nam ou .wav encontrado dentro do pacote.")

                self._send_json(
                    HTTPStatus.OK,
                    {
                        "source": "TONE3000",
                        "filename": Path(filename).name,
                        "imported_irs": imported_irs,
                        "translated_nams": translated_nams,
                        "errors": errors,
                    },
                )
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/community/share-code":
            try:
                code = encode_share_code(body)
                self._send_json(HTTPStatus.OK, {"share_code": code})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/community/config":
            try:
                cfg = self.server.online_library.save_config(
                    author=str(body.get("author") or "Guitarrista CubeBaby"),
                    github_token=body.get("github_token") if "github_token" in body else None,
                )
                self._send_json(HTTPStatus.OK, cfg)
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/community/publish":
            try:
                entry = self.server.online_library.publish_preset_to_gist(body)
                self._send_json(HTTPStatus.CREATED, {"published": entry})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"error": str(exc)})
            return

        if path == "/api/community/fetch":
            try:
                preset = self.server.online_library.fetch_preset(str(body.get("source") or ""))
                self._send_json(HTTPStatus.OK, {"preset": preset})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/assets/packs/import-builtin":
            try:
                res = self.server.asset_store.import_famous_pack_to_store(
                    str(body.get("pack_id") or ""), self.server.store
                )
                self._send_json(HTTPStatus.CREATED, res)
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/community/site/download":
            try:
                patch_data = body.get("patch")
                if not isinstance(patch_data, dict):
                    raise ValueError("Patch inválido para salvar na biblioteca.")
                name = str(body.get("name") or "Preset Comunidade").strip()
                author = str(body.get("author") or "cube-baby-presets").strip()
                desc = str(body.get("description") or "").strip()
                tone_type = str(body.get("tone_type") or "overdrive").strip()
                notes_parts = [f"Baixado de cube-baby-presets.vercel.app (autor: {author})"]
                if desc:
                    notes_parts.append(desc)
                custom_ir = body.get("custom_ir")
                if isinstance(custom_ir, dict) and custom_ir.get("url"):
                    notes_parts.append(f"IR sugerido pelo autor: {custom_ir['url']}")
                created = self.server.store.create_preset(
                    {
                        "song_name": name,
                        "artist": author,
                        "section": "Comunidade",
                        "tone_type": tone_type,
                        "notes": " • ".join(notes_parts),
                        "patch": patch_data,
                    }
                )
                self._send_json(HTTPStatus.CREATED, {"preset": created})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/engineer/generate":
            query = str(body.get("query") or "").strip()
            if not query:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Informe o nome da música, artista ou estilo desejado."})
                return
            guitar_context = body.get("guitar_context")
            offline_only = bool(body.get("offline_only", False))
            mode = "offline" if offline_only else str(body.get("mode") or "auto")
            include_community = False if offline_only else bool(body.get("include_community", True))
            try:
                result = self.server.ai_client.generate_with_fallback(
                    user_query=query,
                    guitar_context=guitar_context,
                    mode=mode,
                    offline_engine=self.server.tone_engine,
                )
                if include_community and isinstance(result, dict):
                    try:
                        comm = search_community_presets(query=query, sort="popular", page=1, limit=6, timeout=6)
                        result["community_matches"] = comm.get("presets", [])
                    except Exception:
                        result["community_matches"] = []
                self._send_json(HTTPStatus.OK, result)
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"error": str(exc)})
            return

        if path == "/api/patch/instructions":
            patch = CubeBabyPatch.from_dict(body.get("patch", body))
            slot = str(body.get("target_slot") or "A")
            self._send_json(
                HTTPStatus.OK,
                {
                    "patch": patch.to_dict(),
                    "physical_instructions": patch.generate_physical_instructions(target_slot=slot),
                },
            )
            return

        if path == "/api/presets":
            try:
                created = self.server.store.create_preset(body)
                self._send_json(HTTPStatus.CREATED, {"preset": created})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path == "/api/presets/import":
            try:
                imported = self.server.store.import_json(body)
                self._send_json(HTTPStatus.CREATED, {"imported": imported, "count": len(imported)})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if path.startswith("/api/presets/") and path.endswith("/duplicate"):
            preset_id = path.removeprefix("/api/presets/").removesuffix("/duplicate").strip("/")
            duplicated = self.server.store.duplicate_preset(preset_id)
            if not duplicated:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Preset não encontrado para duplicação."})
                return
            self._send_json(HTTPStatus.CREATED, {"preset": duplicated})
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint não encontrado."})

    def do_PUT(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if not self._check_write_request() or not self._check_lan_auth(path):
            return

        try:
            body = self._read_json_body()
        except Exception as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"JSON inválido: {exc}"})
            return

        if path.startswith("/api/presets/"):
            preset_id = path.removeprefix("/api/presets/").strip("/")
            updated = self.server.store.update_preset(preset_id, body)
            if not updated:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Preset não encontrado."})
                return
            self._send_json(HTTPStatus.OK, {"preset": updated})
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint não encontrado."})

    def do_DELETE(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if not self._check_write_request() or not self._check_lan_auth(path):
            return

        if path.startswith("/api/recordings/"):
            rec_id = path.removeprefix("/api/recordings/").strip("/")
            if not self.server.recording_store.delete_recording(rec_id):
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Gravação não encontrada."})
                return
            self._send_json(HTTPStatus.OK, {"deleted": True, "id": rec_id})
            return

        if path.startswith("/api/assets/irs/"):
            ir_id = path.removeprefix("/api/assets/irs/").strip("/")
            if not self.server.asset_store.delete_ir(ir_id):
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "IR não encontrado."})
                return
            self._send_json(HTTPStatus.OK, {"deleted": True, "id": ir_id})
            return

        if path.startswith("/api/presets/"):
            preset_id = path.removeprefix("/api/presets/").strip("/")
            deleted = self.server.store.delete_preset(preset_id)
            if not deleted:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Preset não encontrado."})
                return
            self._send_json(HTTPStatus.OK, {"deleted": True, "id": preset_id})
            return

        if path.startswith("/api/setlists/"):
            sid = path.removeprefix("/api/setlists/").strip("/")
            if not self.server.store.delete_setlist(sid):
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Setlist não encontrado."})
                return
            self._send_json(HTTPStatus.OK, {"deleted": True, "id": sid})
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint não encontrado."})


def _backup_database(db_file: Path, keep: int = 7) -> None:
    """Cria um backup diário consistente do banco (API de backup do SQLite) e mantém os últimos `keep`."""
    import sqlite3
    from datetime import date

    try:
        if not db_file.is_file():
            return
        backup_dir = db_file.parent / "backups"
        backup_dir.mkdir(parents=True, exist_ok=True)
        target = backup_dir / f"{db_file.stem}_{date.today().isoformat()}.db"
        if not target.exists():
            src = sqlite3.connect(str(db_file))
            dst = sqlite3.connect(str(target))
            try:
                src.backup(dst)
            finally:
                dst.close()
                src.close()
        for old in sorted(backup_dir.glob(f"{db_file.stem}_*.db"))[:-keep]:
            old.unlink(missing_ok=True)
    except Exception as exc:  # backup nunca deve impedir o app de abrir
        print(f"[aviso] Backup automático falhou: {exc}")


def create_server(
    host: str = "127.0.0.1",
    port: int = 8765,
    db_path: Optional[Path] = None,
    ai_config_path: Optional[Path] = None,
    lan_pin: Optional[str] = None,
) -> CubeBabyAppServer:
    """Inicializa todas as camadas do CubeBaby Studio e retorna o servidor pronto."""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        ui_dir = Path(sys._MEIPASS) / "cubebaby_studio" / "ui"  # type: ignore[attr-defined]
        runtime_root = Path(sys.executable).resolve().parent
    else:
        base_dir = Path(__file__).resolve().parent.parent
        ui_dir = base_dir / "ui"
        runtime_root = base_dir.parent
    resolved_db = db_path or (runtime_root / "data" / "cubebaby_presets.db")
    if db_path is None:
        _backup_database(resolved_db)
    store = PresetStore(resolved_db)
    asset_store = AssetStore(resolved_db.parent)
    recording_store = RecordingStore(resolved_db.parent)
    online_library = OnlineLibraryClient(resolved_db.parent)
    seed_default_presets(store)
    tone_engine = ToneEngine()
    ai_client = CloudAIClient(config_path=ai_config_path)
    # Se a porta estiver ocupada, tenta as próximas 10 automaticamente
    last_error: Optional[OSError] = None
    for candidate in [port] + ([port + i for i in range(1, 11)] if port else []):
        try:
            return CubeBabyAppServer(
                (host, candidate),
                store,
                asset_store,
                recording_store,
                online_library,
                tone_engine,
                ai_client,
                ui_dir,
                lan_pin=lan_pin,
            )
        except OSError as exc:
            last_error = exc
    raise last_error or OSError("Nenhuma porta livre encontrada.")
