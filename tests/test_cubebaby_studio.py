"""Suite de testes automatizados para o CubeBaby Studio (Hardware, Motor, SQLite, Ollama e API REST)."""

from __future__ import annotations

import json
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path

from cubebaby_studio.ai import CloudAIClient
from cubebaby_studio.engine import ToneEngine, compile_custom_pedalboard, get_pedalboard_catalog, parse_nam_file, scan_windows_audio_plugins, seed_default_presets, translate_nam_to_cubebaby
from cubebaby_studio.hardware import (
    DetectedUsbDevice,
    classify_device,
    detect_cubebaby_usb,
    explain_winmm_error,
    extract_vid_pid,
    format_hex,
    list_midi_ports,
    run_readonly_midi_probe,
    CubeBabyPatch,
    FILTER_IR_PRESETS,
    generate_filter_ir_wav,
    build_read_presets_frame,
    build_write_presets_frame,
    build_write_ram_param_frame,
    encode_knob_for_live_ram,
    extract_complete_sysex_frames,
    parse_presets_response_frame,
    patch_to_slot_bytes,
    slot_bytes_to_patch,
    IR_CAB_MODELS,
    PREAMP_MODELS,
    SIGNAL_CHAIN_ORDER,
    mod_state_description,
    percent_to_clock,
)
from cubebaby_studio.server import create_server
from cubebaby_studio.storage import AssetStore, FAMOUS_PEDALBOARD_PACKS, OnlineLibraryClient, PresetStore, RecordingStore, decode_share_code, encode_share_code


class TestHardwareSpec(unittest.TestCase):
    def test_exact_preamp_and_ir_counts(self) -> None:
        self.assertEqual(len(PREAMP_MODELS), 9)
        self.assertEqual(len(IR_CAB_MODELS), 9)
        self.assertEqual(IR_CAB_MODELS[1]["cab_type"], "None")
        self.assertEqual(SIGNAL_CHAIN_ORDER, ["TUNER", "PREAMP", "MOD", "DELAY", "REVERB", "IR_CAB", "VOLUME"])

    def test_patch_validation_clamps_out_of_range_values(self) -> None:
        patch = CubeBabyPatch.from_dict(
            {
                "type_slot": 99,
                "gain": -25,
                "tone": 140,
                "mod": 50,
                "delay_mix": 120,
                "ir_cab_slot": 0,
            }
        )
        self.assertEqual(patch.type_slot, 9)
        self.assertEqual(patch.gain, 0)
        self.assertEqual(patch.tone, 100)
        self.assertEqual(patch.delay_mix, 100)
        self.assertEqual(patch.ir_cab_slot, 1)

    def test_bipolar_mod_knob_mapping(self) -> None:
        self.assertEqual(mod_state_description(15)["effect"], "chorus")
        self.assertEqual(mod_state_description(50)["effect"], "off")
        self.assertFalse(mod_state_description(50)["active"])
        self.assertEqual(mod_state_description(80)["effect"], "phaser")

    def test_clock_position_conversion(self) -> None:
        self.assertEqual(percent_to_clock(0), "7h")
        self.assertEqual(percent_to_clock(50), "12h")
        self.assertEqual(percent_to_clock(100), "5h")

    def test_physical_instructions_include_live_mode_and_save_slot(self) -> None:
        patch = CubeBabyPatch(type_slot=8, gain=72, tone=42, ir_cab_slot=3, delay_mix=24, reverb=42)
        steps = patch.generate_physical_instructions(target_slot="B")
        joined = " ".join(steps)
        self.assertIn("LIVE", joined)
        self.assertIn("Wo Stone Coral OD", joined)
        self.assertIn("Marshall 1960AV", joined)
        self.assertIn("footswitch B", joined)


class TestToneEngine(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = ToneEngine()

    def test_curated_references_match_deterministically(self) -> None:
        queries = [
            ("Quero configurar meu Cube Baby para tocar o solo de November Rain", "November Rain"),
            ("Quero configurar meu Cube Baby para tocar estranged", "Estranged"),
            ("Quero o timbre do solo de Hotel California", "Hotel California"),
            ("Solo de Comfortably Numb do Pink Floyd", "Comfortably Numb"),
            ("Still Loving You solo Scorpions", "Still Loving You"),
            ("Nothing Else Matters intro limpa", "Nothing Else Matters"),
            ("Molchat Doma Sudno", "Molchat Doma"),
            ("Kino Gruppa Krovi", "Gruppa Krovi"),
        ]
        for query, expected_fragment in queries:
            res = self.engine.generate(query)
            self.assertTrue(res["matched_catalog"], f"Falhou em encontrar referência: {query}")
            self.assertIn(expected_fragment.lower(), f"{res['song_name']} {res['artist']}".lower())
            self.assertIn("patch", res)
            self.assertTrue(len(res["physical_instructions"]) >= 4)

    def test_single_coil_compensation_for_humbucker_solo(self) -> None:
        hb = self.engine.generate(
            "Solo de November Rain",
            {"guitar_model": "Les Paul", "pickup_type": "humbucker", "pickup_position": "neck", "tuning": "Eb Standard"},
        )
        sc = self.engine.generate(
            "Solo de November Rain",
            {"guitar_model": "Stratocaster", "pickup_type": "single_coil", "pickup_position": "bridge", "tuning": "E Standard"},
        )
        self.assertGreater(sc["patch"]["gain"], hb["patch"]["gain"])
        self.assertLess(sc["patch"]["tone"], hb["patch"]["tone"])
        self.assertTrue(len(sc["guitar_adjustments"]) >= 2)

    def test_unknown_song_reports_limitations_honestly(self) -> None:
        res = self.engine.generate("Musica Independente Totalmente Desconhecida XYZ 2026")
        self.assertFalse(res["matched_catalog"])
        self.assertIsNotNone(res["limitations_notice"])
        self.assertIsNotNone(res["clarification_question"])


class TestPresetStore(unittest.TestCase):
    def test_crud_duplicate_and_json_roundtrip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = PresetStore(Path(tmp) / "test_presets.db")
            seeded = seed_default_presets(store)
            self.assertGreaterEqual(seeded, 7)

            created = store.create_preset(
                {
                    "song_name": "Teste Studio",
                    "artist": "Banda Teste",
                    "section": "Solo",
                    "tone_type": "overdrive",
                    "patch": {"type_slot": 4, "gain": 60, "tone": 55, "ir_cab_slot": 6},
                    "notes": "Nota inicial",
                }
            )
            self.assertEqual(created["song_name"], "Teste Studio")

            updated = store.update_preset(created["id"], {"notes": "Nota atualizada"})
            self.assertIsNotNone(updated)
            self.assertEqual(updated["notes"], "Nota atualizada")  # type: ignore[index]

            dup = store.duplicate_preset(created["id"])
            self.assertIsNotNone(dup)
            self.assertIn("(Cópia)", dup["song_name"])  # type: ignore[index]

            exported = store.export_json(preset_id=created["id"])
            self.assertEqual(len(exported["presets"]), 1)

            self.assertTrue(store.delete_preset(created["id"]))
            self.assertIsNone(store.get_preset(created["id"]))

            imported = store.import_json(exported)
            self.assertEqual(len(imported), 1)
            self.assertEqual(imported[0]["song_name"], "Teste Studio")


class TestCloudAIClient(unittest.TestCase):
    def test_parse_structured_response_with_markdown_fence(self) -> None:
        raw = '```json\n{"song_name": "Time", "patch": {"type_slot": 4, "gain": 65, "tone": 52, "ir_cab_slot": 3}}\n```'
        parsed = CloudAIClient.parse_structured_response(raw)
        self.assertEqual(parsed["song_name"], "Time")
        self.assertEqual(parsed["patch"]["type_slot"], 4)

    def test_config_persistence_and_fallback_without_key(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg_path = Path(tmp) / "ai_config.json"
            client = CloudAIClient(config_path=cfg_path)
            default_cfg = client.get_public_config()
            self.assertEqual(default_cfg["provider"], "free_ai")
            self.assertTrue(default_cfg["configured"])
            self.assertFalse(default_cfg["requires_key"])
            saved = client.save_config(provider="gemini", model="gemini-2.5-flash", api_key="")
            self.assertFalse(saved["configured"])
            result = client.generate_with_fallback("Solo de blues rock desconhecido XYZ", mode="auto")
            self.assertEqual(result["engine_source"], "offline_heuristic")
            self.assertIn("ai_fallback_reason", result)

            saved_key = client.save_config(provider="groq", model="llama-3.3-70b-versatile", api_key="gsk_test1234567890")
            self.assertTrue(saved_key["configured"])
            self.assertEqual(saved_key["api_key_masked"], "gsk_...7890")


class TestHttpApiIntegration(unittest.TestCase):
    def test_end_to_end_rest_endpoints(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            server = create_server(host="127.0.0.1", port=0, db_path=Path(tmp) / "api.db", ai_config_path=Path(tmp) / "ai_cfg.json")
            port = server.server_address[1]
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            base = f"http://127.0.0.1:{port}"
            try:
                # GET /api/hardware/detect (varredura profunda via PowerShell pode levar >3s em runners de CI)
                with urllib.request.urlopen(f"{base}/api/hardware/detect", timeout=15) as resp:
                    det = json.loads(resp.read().decode("utf-8"))
                self.assertIn("connected", det)
                self.assertIn("status", det)

                # GET /api/hardware/midi/ports
                with urllib.request.urlopen(f"{base}/api/hardware/midi/ports", timeout=3) as resp:
                    mp = json.loads(resp.read().decode("utf-8"))
                self.assertIn("inputs", mp)

                # GET /api/hardware
                with urllib.request.urlopen(f"{base}/api/hardware", timeout=3) as resp:
                    hw = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(len(hw["preamps"]), 9)
                self.assertEqual(len(hw["ir_cabs"]), 9)

                # GET static index.html
                with urllib.request.urlopen(f"{base}/", timeout=3) as resp:
                    html = resp.read().decode("utf-8")
                self.assertIn("CubeBaby Studio", html)

                # POST /api/engineer/generate
                req = urllib.request.Request(
                    f"{base}/api/engineer/generate",
                    data=json.dumps({"query": "Solo de Hotel California", "mode": "offline"}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=3) as resp:
                    gen = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(gen["song_name"], "Hotel California")

                # GET /api/presets
                with urllib.request.urlopen(f"{base}/api/presets", timeout=3) as resp:
                    lib = json.loads(resp.read().decode("utf-8"))
                self.assertGreaterEqual(lib["total"], 7)
            finally:
                server.shutdown()
                server.server_close()



class TestUsbDetector(unittest.TestCase):
    def test_extract_vid_pid_from_windows_and_linux_strings(self) -> None:
        self.assertEqual(extract_vid_pid(r"USB\VID_301A&PID_5555\0001"), "301A:5555")
        self.assertEqual(extract_vid_pid("Bus 002 Device 003: ID 301a:5555 SmartlinkTechnology"), "301A:5555")
        self.assertIsNone(extract_vid_pid("Generic Audio Device"))

    def test_classify_device_confirmed_possible_and_other(self) -> None:
        self.assertEqual(classify_device("USB2.0 Device", "301A:5555")[0], "confirmed")
        self.assertEqual(classify_device("M-VAVE CUBE BABY MIDI")[0], "confirmed")
        self.assertEqual(classify_device("SmartlinkTechnology USB2.0 Device")[0], "possible")
        self.assertEqual(classify_device("Realtek High Definition Audio")[0], "other")

    def test_detect_cubebaby_usb_connected_and_disconnected(self) -> None:
        connected = detect_cubebaby_usb(
            injected_devices=[
                DetectedUsbDevice(
                    name="SmartlinkTechnology USB2.0 Device",
                    source="windows_pnp",
                    confidence="confirmed",
                    vid_pid="301A:5555",
                    device_class="MEDIA",
                    reason="Hardware ID verificado",
                )
            ]
        )
        self.assertTrue(connected["connected"])
        self.assertEqual(connected["status"], "connected")
        self.assertEqual(connected["primary_device"]["vid_pid"], "301A:5555")

        disconnected = detect_cubebaby_usb(injected_devices=[])
        self.assertFalse(disconnected["connected"])
        self.assertEqual(disconnected["status"], "disconnected")


class TestMidiProbe(unittest.TestCase):
    def test_hex_and_winmm_error_helpers(self) -> None:
        self.assertEqual(format_hex(bytes([0xF0, 0x7E, 0xF7])), "F0 7E F7")
        self.assertIn("MMSYSERR_ALLOCATED", explain_winmm_error(4))

    def test_list_and_probe_return_structured_safe_payload(self) -> None:
        ports = list_midi_ports()
        self.assertIn("inputs", ports)
        self.assertIn("outputs", ports)
        probe = run_readonly_midi_probe(listen_seconds=0.3)
        self.assertTrue(probe["read_only"])
        self.assertIn("diagnostic_text", probe)


class TestCubeBabySysExProtocol(unittest.TestCase):
    def test_bit_exact_match_with_real_wireshark_captures(self) -> None:
        # Frame real capturado: READ 48 bytes da Flash (0x05:0x00000000)
        expected_read = bytes.fromhex("f0 00 32 0d 41 00 00 40 02 00 00 00 00 00 06 00 00 4a 01 f7")
        self.assertEqual(build_read_presets_frame(), expected_read)

        # Frames reais capturados: WRITE 1 byte em RAM (slot 0 param 5 = 0x5f; slot 2 param 5 = 0x79)
        expected_ram_0 = bytes.fromhex("f0 00 32 09 49 00 00 40 02 05 00 00 00 18 00 00 00 5f 2a 00 f7")
        self.assertEqual(build_write_ram_param_frame(0, 5, 0x5F), expected_ram_0)

        expected_ram_2 = bytes.fromhex("f0 00 32 09 49 00 00 40 02 25 00 00 00 18 00 00 00 79 36 03 f7")
        self.assertEqual(build_write_ram_param_frame(2, 5, 0x79), expected_ram_2)

        # Frame real capturado: WRITE/SAVE 48 bytes na Flash
        expected_write_flash = bytes.fromhex(
            "f0 00 32 09 41 03 00 40 02 00 00 00 00 00 06 00 00 "
            "02 0e 3c 78 70 0f 02 00 76 00 20 08 00 20 00 00 "
            "00 00 10 18 50 60 40 09 7f 0e 14 40 20 20 40 00 "
            "01 00 00 00 60 60 01 05 05 4c 7c 1b 01 04 02 01 "
            "01 02 04 00 00 00 40 70 f7"
        )
        block48 = parse_presets_response_frame(expected_write_flash)
        self.assertEqual(len(block48), 48)
        self.assertEqual(build_write_presets_frame(block48), expected_write_flash)


    def test_chunked_sysex_reassembly(self) -> None:
        full_frame = bytes.fromhex(
            "f0 00 32 0d 41 03 00 40 02 00 00 00 00 00 06 00 00 "
            "02 0e 3c 78 70 0f 02 00 76 00 20 08 00 20 00 00 "
            "00 00 10 18 50 60 40 09 7f 0e 14 40 20 20 40 00 "
            "01 00 00 00 60 60 01 05 05 4c 7c 1b 01 04 02 01 "
            "01 02 04 00 00 00 40 70 f7"
        )
        stream = bytearray()
        stream.extend(full_frame[:48])
        self.assertEqual(extract_complete_sysex_frames(stream), [])
        stream.extend(full_frame[48:])
        frames = extract_complete_sysex_frames(stream)
        self.assertEqual(len(frames), 1)
        self.assertEqual(frames[0], full_frame)
        self.assertEqual(len(parse_presets_response_frame(frames[0])), 48)

    def test_patch_slot_roundtrip(self) -> None:
        patch = CubeBabyPatch(type_slot=8, gain=72, tone=42, mod=50, delay_time=54, delay_fb=32, delay_mix=24, reverb=42, ir_cab_slot=3, volume=72)
        raw16 = patch_to_slot_bytes(patch)
        self.assertEqual(len(raw16), 16)
        restored = slot_bytes_to_patch(raw16)
        self.assertEqual(restored.type_slot, 8)
        self.assertEqual(restored.ir_cab_slot, 3)
        self.assertEqual(restored.mod, 50)


class TestPedalboardBuilder(unittest.TestCase):
    def test_catalog_and_custom_compilation(self) -> None:
        cat = get_pedalboard_catalog()
        self.assertGreaterEqual(len(cat["blocks"]["amp_drive"]), 16)
        self.assertGreaterEqual(len(cat["blocks"]["modulation"]), 8)
        self.assertGreaterEqual(len(cat["blocks"]["delay"]), 8)
        self.assertGreaterEqual(len(cat["blocks"]["reverb"]), 7)
        self.assertGreaterEqual(len(cat["modded_rigs"]), 10)
        self.assertGreaterEqual(len(cat["extra_pedalboards"]), 6)
        self.assertGreaterEqual(len(cat["guitar_presets"]), 9)
        ov = compile_custom_pedalboard({"amp_drive": "jc120_clean", "preamp_slot_override": 8, "ir_cab_slot": 3})
        self.assertEqual(ov["patch"]["type_slot"], 8)
        for rig in cat["modded_rigs"]:
            res = compile_custom_pedalboard(rig["selection"])
            self.assertIn("patch", res)
        self.assertEqual(len(cat["ir_cabs"]), 9)

        compiled = compile_custom_pedalboard(
            {
                "amp_drive": "slash_sustain",
                "modulation": "phase90_subtle",
                "delay": "gilmour_tape_delay",
                "reverb": "hall_arena",
                "ir_cab_slot": 3,
            },
            {"gain_offset": 5, "tone_offset": -4, "ambience_offset": 5, "volume": 80},
        )
        p = compiled["patch"]
        self.assertEqual(p["type_slot"], 8)
        self.assertEqual(p["ir_cab_slot"], 3)
        self.assertGreaterEqual(p["mod"], 57)  # Phaser ativo
        self.assertEqual(p["volume"], 80)

    def test_live_ram_knob_encoder(self) -> None:
        self.assertEqual(encode_knob_for_live_ram("type_slot", 8), (0x00, 7))
        self.assertEqual(encode_knob_for_live_ram("ir_cab_slot", 3), (0x09, 2))
        self.assertEqual(encode_knob_for_live_ram("mod", 50), (0x08, 8))
        self.assertEqual(encode_knob_for_live_ram("footswitch_a_reverb_ir", True), (0x0A, 1))
        self.assertEqual(encode_knob_for_live_ram("footswitch_c_preamp", True), (0x0C, 1))


class TestAssetStore(unittest.TestCase):

    def test_filter_ir_wav_generator(self) -> None:
        import io, wave
        for preset_id in FILTER_IR_PRESETS:
            wav_bytes = generate_filter_ir_wav(preset_id=preset_id)
            with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
                self.assertEqual(wf.getframerate(), 48000)
                self.assertEqual(wf.getnchannels(), 1)
                self.assertEqual(wf.getsampwidth(), 2)
                self.assertEqual(wf.getnframes(), 1024)

    def test_wav_ir_import_and_famous_pack_import(self) -> None:
        import io, wave
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            assets = AssetStore(data_dir)
            store = PresetStore(data_dir / "p.db")

            # Cria WAV PCM real 48kHz 16-bit mono de 10ms
            buf = io.BytesIO()
            with wave.open(buf, "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(48000)
                wf.writeframes(b"\x00\x00" * 480)
            entry = assets.import_wav_ir("marshall_v30.wav", buf.getvalue(), target_slot=3, notes="SM57")
            self.assertEqual(entry["sample_rate"], 48000)
            self.assertEqual(entry["channels"], 1)
            self.assertEqual(entry["target_slot"], 3)
            self.assertEqual(len(assets.list_irs()), 1)
            self.assertTrue(assets.delete_ir(entry["id"]))
            self.assertEqual(len(assets.list_irs()), 0)

            self.assertGreaterEqual(len(FAMOUS_PEDALBOARD_PACKS), 5)
            res = assets.import_famous_pack_to_store("pack_line6_helix", store)
            self.assertEqual(res["count"], 3)
            self.assertEqual(store.count(), 3)


class TestStudioV12Features(unittest.TestCase):
    def test_recording_store_wav_save_and_delete(self) -> None:
        import io, wave
        with tempfile.TemporaryDirectory() as tmp:
            rec = RecordingStore(Path(tmp))
            buf = io.BytesIO()
            with wave.open(buf, "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(48000)
                wf.writeframes(b"\x00\x00" * 4800)
            entry = rec.save_wav_recording("Teste Solo", buf.getvalue(), preset_summary="Marshall")
            self.assertEqual(entry["sample_rate"], 48000)
            self.assertEqual(entry["duration_sec"], 0.1)
            self.assertEqual(len(rec.list_recordings()), 1)
            self.assertTrue(rec.delete_recording(entry["id"]))
            self.assertEqual(len(rec.list_recordings()), 0)

    def test_nam_parser_and_translator(self) -> None:
        nam_json = json.dumps({
            "version": "0.5.4",
            "architecture": "WaveNet",
            "sample_rate": 48000,
            "weights": [0.1, 0.2, 0.3],
            "metadata": {
                "name": "JCM800 Hot Mod",
                "modeled_by": "Studio",
                "gear_make": "Marshall",
                "gear_model": "JCM800",
                "tone_type": "hi-gain",
            },
        }).encode("utf-8")
        info = parse_nam_file(nam_json, "jcm800.nam")
        self.assertEqual(info["architecture"], "WaveNet")
        translated = translate_nam_to_cubebaby(info)
        self.assertEqual(translated["patch"]["type_slot"], 8)
        self.assertIn("plugins", scan_windows_audio_plugins())

    def test_share_code_roundtrip_and_online_config(self) -> None:
        code = encode_share_code({
            "song_name": "Hotel California",
            "artist": "Eagles",
            "section": "Solo",
            "tone_type": "overdrive",
            "patch": {"type_slot": 4, "gain": 58, "tone": 56, "ir_cab_slot": 6},
        })
        self.assertTrue(code.startswith("CB1:"))
        decoded = decode_share_code(code)
        self.assertEqual(decoded["song_name"], "Hotel California")
        self.assertEqual(decoded["patch"]["type_slot"], 4)

        with tempfile.TemporaryDirectory() as tmp:
            ol = OnlineLibraryClient(Path(tmp))
            cfg = ol.save_config(author="Lucas", github_token="ghp_testtoken123456")
            self.assertTrue(cfg["configured"])
            self.assertEqual(cfg["author"], "Lucas")


class TestSecurityAndOptimizations(unittest.TestCase):
    def test_ssrf_and_file_scheme_blocked(self) -> None:
        from cubebaby_studio.storage.security_utils import (
            protect_secret,
            sanitize_content_disposition_filename,
            unprotect_secret,
            validate_outbound_url,
        )

        for bad in (
            "file:///etc/passwd",
            "http://127.0.0.1:8765/api/presets",
            "https://127.0.0.1/secret",
            "https://169.254.169.254/latest/meta-data/",
            "http://192.168.1.1/admin",
            "http://example.com/preset.json",
        ):
            with self.assertRaises(ValueError, msg=f"Deveria bloquear {bad}"):
                validate_outbound_url(bad, allow_localhost=False)

        # Localhost permitido apenas quando allow_localhost=True (ex.: Ollama)
        self.assertEqual(validate_outbound_url("http://127.0.0.1:11434/v1", allow_localhost=True), "http://127.0.0.1:11434/v1")
        with self.assertRaises(ValueError):
            validate_outbound_url("file:///C:/Windows/win.ini", allow_localhost=True)

        # DPAPI / segredo roundtrip
        secret = "sk-test-secret-123456"
        protected = protect_secret(secret)
        self.assertEqual(unprotect_secret(protected), secret)

        # Sanitização de Content-Disposition
        clean = sanitize_content_disposition_filename('evil"\r\nX-Injected: 1.wav')
        self.assertNotIn('"', clean)
        self.assertNotIn("\r", clean)
        self.assertNotIn("\n", clean)

    def test_origin_null_rejected_pagination_total_and_etag(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            server = create_server(host="127.0.0.1", port=0, db_path=Path(tmp) / "sec.db", ai_config_path=Path(tmp) / "ai.json")
            port = server.server_address[1]
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            base = f"http://127.0.0.1:{port}"
            try:
                # Origin: null deve ser bloqueado em POST
                req = urllib.request.Request(
                    f"{base}/api/engineer/generate",
                    data=json.dumps({"query": "Clean", "mode": "offline"}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": "null"},
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(req, timeout=3)
                self.assertEqual(ctx.exception.code, 403)

                # Paginação deve retornar total real maior que limit
                with urllib.request.urlopen(f"{base}/api/presets?limit=2&offset=0", timeout=3) as resp:
                    page = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(len(page["presets"]), 2)
                self.assertGreaterEqual(page["total"], 7)

                # ETag + 304 Not Modified em arquivo estático
                with urllib.request.urlopen(f"{base}/index.html", timeout=3) as resp:
                    etag = resp.headers.get("ETag")
                self.assertTrue(etag)
                req304 = urllib.request.Request(f"{base}/index.html", headers={"If-None-Match": etag})
                with self.assertRaises(urllib.error.HTTPError) as ctx304:
                    urllib.request.urlopen(req304, timeout=3)
                self.assertEqual(ctx304.exception.code, 304)

                # Quick USB detect (sem PowerShell)
                with urllib.request.urlopen(f"{base}/api/hardware/detect?quick=1", timeout=3) as resp:
                    det = json.loads(resp.read().decode("utf-8"))
                self.assertIn("status", det)

                # AI config rejeita file://
                bad_ai = urllib.request.Request(
                    f"{base}/api/ai/config",
                    data=json.dumps({"provider": "gemini", "base_url": "file:///C:/Windows/win.ini"}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx_ai:
                    urllib.request.urlopen(bad_ai, timeout=3)
                self.assertEqual(ctx_ai.exception.code, 400)
            finally:
                server.shutdown()
                server.server_close()

    def test_app_updater_semver_and_host_guard(self) -> None:
        from cubebaby_studio.storage.app_updater import (
            _validate_github_download_url,
            is_newer_version,
            parse_version,
        )

        self.assertEqual(parse_version("v2.1.0"), (2, 1, 0))
        self.assertTrue(is_newer_version("v2.2.0", "2.1.0"))
        self.assertTrue(is_newer_version("2.1.1", "2.1.0"))
        self.assertFalse(is_newer_version("v2.1.0", "2.1.0"))
        self.assertFalse(is_newer_version("2.0.9", "2.1.0"))

        with self.assertRaises(ValueError):
            _validate_github_download_url("file:///C:/Windows/win.ini")
        with self.assertRaises(ValueError):
            _validate_github_download_url("https://" + "untrusted.invalid/app.exe")

    def test_setlists_and_cbbank_roundtrip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = PresetStore(Path(tmp) / "setlists.db")
            slots = {
                "A": {"type_slot": 1, "gain": 20, "tone": 60, "reverb": 35, "ir_cab_slot": 2},
                "B": {"type_slot": 5, "gain": 65, "tone": 55, "reverb": 25, "ir_cab_slot": 3},
                "C": {"type_slot": 9, "gain": 90, "tone": 70, "delay_mix": 35, "ir_cab_slot": 9},
            }
            created = store.create_setlist({"name": "Show Rock", "description": "Clean/Crunch/Solo", "slots": slots})
            self.assertEqual(created["name"], "Show Rock")
            self.assertEqual(created["slots"]["C"]["type_slot"], 9)
            self.assertEqual(len(store.list_setlists()), 1)

            bank = store.export_cbbank(created["id"])
            assert bank is not None
            self.assertEqual(bank["format"], "cubebaby-studio-bank")
            imported = store.import_cbbank(bank)
            self.assertEqual(len(store.list_setlists()), 2)
            self.assertTrue(store.delete_setlist(imported["id"]))
            self.assertEqual(len(store.list_setlists()), 1)


if __name__ == "__main__":
    unittest.main()
