"""Sonda USB-MIDI somente-leitura (Windows WinMM via ctypes, zero dependências externas).

Objetivo:
1. Listar todas as portas MIDI IN e MIDI OUT expostas pelo Windows.
2. Identificar automaticamente a porta da Cuvave / M-VAVE Cube Baby (quando presente).
3. Executar um diagnóstico 100% SOMENTE-LEITURA (Universal Device Inquiry F0 7E 7F 06 01 F7
   + escuta passiva por janela curta) para validar comunicação e capturar bytes hex reais
   antes de qualquer funcionalidade de escrita na memória do pedal.

NENHUM comando de escrita em RAM/ROM ou alteração de preset é enviado por este módulo.
"""

from __future__ import annotations

import ctypes
import platform
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from .device_detector import classify_device

# Lock global para evitar concorrência WinMM (MMSYSERR_ALLOCATED) entre threads HTTP
MIDI_IO_LOCK = threading.Lock()

# Códigos de erro mais comuns do Windows WinMM
WINMM_ERROR_MESSAGES: Dict[int, str] = {
    0: "MMSYSERR_NOERROR (OK)",
    1: "MMSYSERR_ERROR (Erro genérico WinMM)",
    2: "MMSYSERR_BADDEVICEID (ID de porta MIDI inválido)",
    4: "MMSYSERR_ALLOCATED (Porta MIDI já está em uso por outro programa — feche o CubeSuite ou DAWs)",
    5: "MMSYSERR_INVALHANDLE (Handle MIDI inválido)",
    6: "MMSYSERR_NODRIVER (Nenhum driver MIDI presente)",
    7: "MMSYSERR_NOMEM (Memória insuficiente)",
    11: "MMSYSERR_INVALPARAM (Parâmetro inválido)",
    64: "MIDIERR_UNPREPARED (Buffer SysEx não preparado)",
    65: "MIDIERR_STILLPLAYING (Buffer ainda em uso)",
}

# Consulta padrão MIDI Universal Device Inquiry (100% somente-leitura)
UNIVERSAL_DEVICE_INQUIRY_SYSEX = bytes([0xF0, 0x7E, 0x7F, 0x06, 0x01, 0xF7])

CALLBACK_FUNCTION = 0x00030000
MIM_DATA = 0x3C3
MIM_LONGDATA = 0x3C4


def format_hex(data: bytes) -> str:
    """Formata bytes em string hexadecimal legível (ex.: 'F0 7E 7F 06 01 F7')."""
    return " ".join(f"{b:02X}" for b in data)


def explain_winmm_error(code: int) -> str:
    return WINMM_ERROR_MESSAGES.get(code, f"WinMM error code {code}")


def list_midi_ports() -> Dict[str, Any]:
    """Lista todas as portas MIDI IN e MIDI OUT disponíveis no Windows via winmm.dll."""
    inputs: List[Dict[str, Any]] = []
    outputs: List[Dict[str, Any]] = []

    if platform.system() != "Windows":
        return {
            "supported": False,
            "platform": platform.system(),
            "reason": "Sonda WinMM nativa é exclusiva para Windows.",
            "inputs": inputs,
            "outputs": outputs,
            "recommended_in_id": None,
            "recommended_out_id": None,
        }

    try:
        winmm = ctypes.windll.winmm  # type: ignore[attr-defined]
    except Exception as exc:
        return {
            "supported": False,
            "platform": platform.system(),
            "reason": f"Falha ao carregar winmm.dll: {exc}",
            "inputs": inputs,
            "outputs": outputs,
            "recommended_in_id": None,
            "recommended_out_id": None,
        }

    class MIDIINCAPSW(ctypes.Structure):
        _fields_ = [
            ("wMid", ctypes.c_ushort),
            ("wPid", ctypes.c_ushort),
            ("vDriverVersion", ctypes.c_uint32),
            ("szPname", ctypes.c_wchar * 32),
            ("dwSupport", ctypes.c_uint32),
        ]

    class MIDIOUTCAPSW(ctypes.Structure):
        _fields_ = [
            ("wMid", ctypes.c_ushort),
            ("wPid", ctypes.c_ushort),
            ("vDriverVersion", ctypes.c_uint32),
            ("szPname", ctypes.c_wchar * 32),
            ("wTechnology", ctypes.c_ushort),
            ("wVoices", ctypes.c_ushort),
            ("wNotes", ctypes.c_ushort),
            ("wChannelMask", ctypes.c_ushort),
            ("dwSupport", ctypes.c_uint32),
        ]

    in_count = int(winmm.midiInGetNumDevs())
    for idx in range(in_count):
        caps = MIDIINCAPSW()
        if winmm.midiInGetDevCapsW(idx, ctypes.byref(caps), ctypes.sizeof(caps)) == 0:
            name = caps.szPname.strip()
            conf, reason = classify_device(name)
            inputs.append(
                {
                    "id": idx,
                    "name": name,
                    "confidence": conf,
                    "reason": reason,
                }
            )

    out_count = int(winmm.midiOutGetNumDevs())
    for idx in range(out_count):
        caps = MIDIOUTCAPSW()
        if winmm.midiOutGetDevCapsW(idx, ctypes.byref(caps), ctypes.sizeof(caps)) == 0:
            name = caps.szPname.strip()
            conf, reason = classify_device(name)
            outputs.append(
                {
                    "id": idx,
                    "name": name,
                    "confidence": conf,
                    "reason": reason,
                }
            )

    def _pick_best(ports: List[Dict[str, Any]]) -> Optional[int]:
        for target_conf in ("confirmed", "possible"):
            for p in ports:
                if p["confidence"] == target_conf:
                    return int(p["id"])
        # Ignora Microsoft GS Wavetable Synth como fallback automático de saída
        for p in ports:
            if "microsoft gs wavetable" not in p["name"].lower():
                return int(p["id"])
        return None

    return {
        "supported": True,
        "platform": platform.system(),
        "inputs": inputs,
        "outputs": outputs,
        "recommended_in_id": _pick_best(inputs),
        "recommended_out_id": _pick_best(outputs),
    }


def _build_diagnostic_text(report: Dict[str, Any]) -> str:
    lines = [
        "=== CUBEBABY STUDIO — RELATORIO MIDI SOMENTE-LEITURA ===",
        f"Data UTC: {report.get('checked_at')}",
        f"Sistema: {report.get('platform')}",
        f"Status: {report.get('status')}",
        f"Porta IN: {report.get('selected_in')}",
        f"Porta OUT: {report.get('selected_out')}",
        f"Portas IN encontradas: {[p['name'] for p in report.get('available_inputs', [])]}",
        f"Portas OUT encontradas: {[p['name'] for p in report.get('available_outputs', [])]}",
        f"Envio Inquiry (somente-leitura): {report.get('inquiry_sent_hex')}",
        f"Respostas recebidas ({len(report.get('responses', []))}):",
    ]
    for idx, r in enumerate(report.get("responses", []), start=1):
        lines.append(f"  [{idx}] {r.get('kind')} -> {r.get('hex')}")
    if report.get("error"):
        lines.append(f"Erro/Observacao: {report.get('error')}")
    lines.append("========================================================")
    return "\n".join(lines)


def run_readonly_midi_probe(
    in_port_id: Optional[int] = None,
    out_port_id: Optional[int] = None,
    listen_seconds: float = 1.5,
) -> Dict[str, Any]:
    """Executa sonda MIDI somente-leitura no Windows (Device Inquiry + escuta passiva)."""
    with MIDI_IO_LOCK:
        return _run_readonly_midi_probe_unlocked(
            in_port_id=in_port_id,
            out_port_id=out_port_id,
            listen_seconds=listen_seconds,
        )


def _run_readonly_midi_probe_unlocked(
    in_port_id: Optional[int] = None,
    out_port_id: Optional[int] = None,
    listen_seconds: float = 1.5,
) -> Dict[str, Any]:
    checked_at = datetime.now(timezone.utc).isoformat()
    ports = list_midi_ports()

    base_report: Dict[str, Any] = {
        "ok": False,
        "read_only": True,
        "status": "unsupported",
        "platform": platform.system(),
        "checked_at": checked_at,
        "available_inputs": ports.get("inputs", []),
        "available_outputs": ports.get("outputs", []),
        "selected_in": None,
        "selected_out": None,
        "inquiry_sent_hex": format_hex(UNIVERSAL_DEVICE_INQUIRY_SYSEX),
        "responses": [],
        "error": None,
    }

    if not ports.get("supported"):
        base_report["error"] = ports.get("reason", "Sonda WinMM disponível apenas no Windows.")
        base_report["diagnostic_text"] = _build_diagnostic_text(base_report)
        return base_report

    chosen_in = in_port_id if in_port_id is not None else ports.get("recommended_in_id")
    chosen_out = out_port_id if out_port_id is not None else ports.get("recommended_out_id")

    in_meta = next((p for p in ports["inputs"] if p["id"] == chosen_in), None)
    out_meta = next((p for p in ports["outputs"] if p["id"] == chosen_out), None)
    base_report["selected_in"] = in_meta
    base_report["selected_out"] = out_meta

    if in_meta is None and out_meta is None:
        base_report["status"] = "no_midi_port"
        base_report["error"] = (
            "Nenhuma porta USB-MIDI externa encontrada no Windows. Verifique se a Cube Baby está ligada "
            "com cabo USB de dados e se aparece no Gerenciador de Dispositivos."
        )
        base_report["diagnostic_text"] = _build_diagnostic_text(base_report)
        return base_report

    winmm = ctypes.windll.winmm  # type: ignore[attr-defined]

    class MIDIHDR(ctypes.Structure):
        _pack_ = 1
        _fields_ = [
            ("lpData", ctypes.c_void_p),
            ("dwBufferLength", ctypes.c_uint32),
            ("dwBytesRecorded", ctypes.c_uint32),
            ("dwUser", ctypes.c_size_t),
            ("dwFlags", ctypes.c_uint32),
            ("lpNext", ctypes.c_void_p),
            ("reserved", ctypes.c_size_t),
            ("dwOffset", ctypes.c_uint32),
            ("dwReserved", ctypes.c_size_t * 8),
        ]

    # Define argtypes/restype para segurança em Windows x64
    winmm.midiInOpen.argtypes = [
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.c_uint32,
        ctypes.c_void_p,
        ctypes.c_size_t,
        ctypes.c_uint32,
    ]
    winmm.midiInOpen.restype = ctypes.c_uint32
    winmm.midiInPrepareHeader.argtypes = [ctypes.c_void_p, ctypes.POINTER(MIDIHDR), ctypes.c_uint32]
    winmm.midiInAddBuffer.argtypes = [ctypes.c_void_p, ctypes.POINTER(MIDIHDR), ctypes.c_uint32]
    winmm.midiInStart.argtypes = [ctypes.c_void_p]
    winmm.midiInStop.argtypes = [ctypes.c_void_p]
    winmm.midiInReset.argtypes = [ctypes.c_void_p]
    winmm.midiInUnprepareHeader.argtypes = [ctypes.c_void_p, ctypes.POINTER(MIDIHDR), ctypes.c_uint32]
    winmm.midiInClose.argtypes = [ctypes.c_void_p]

    winmm.midiOutOpen.argtypes = [
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.c_uint32,
        ctypes.c_void_p,
        ctypes.c_size_t,
        ctypes.c_uint32,
    ]
    winmm.midiOutOpen.restype = ctypes.c_uint32
    winmm.midiOutPrepareHeader.argtypes = [ctypes.c_void_p, ctypes.POINTER(MIDIHDR), ctypes.c_uint32]
    winmm.midiOutLongMsg.argtypes = [ctypes.c_void_p, ctypes.POINTER(MIDIHDR), ctypes.c_uint32]
    winmm.midiOutUnprepareHeader.argtypes = [ctypes.c_void_p, ctypes.POINTER(MIDIHDR), ctypes.c_uint32]
    winmm.midiOutClose.argtypes = [ctypes.c_void_p]

    captured: List[Dict[str, Any]] = []
    h_in = ctypes.c_void_p(0)
    h_out = ctypes.c_void_p(0)
    in_buf = ctypes.create_string_buffer(4096)
    in_hdr = MIDIHDR()
    in_hdr.lpData = ctypes.addressof(in_buf)
    in_hdr.dwBufferLength = 4096

    out_buf = ctypes.create_string_buffer(UNIVERSAL_DEVICE_INQUIRY_SYSEX, len(UNIVERSAL_DEVICE_INQUIRY_SYSEX))
    out_hdr = MIDIHDR()
    out_hdr.lpData = ctypes.addressof(out_buf)
    out_hdr.dwBufferLength = len(UNIVERSAL_DEVICE_INQUIRY_SYSEX)

    MIDIINPROC = ctypes.WINFUNCTYPE(
        None, ctypes.c_void_p, ctypes.c_uint32, ctypes.c_size_t, ctypes.c_size_t, ctypes.c_size_t
    )

    def _on_midi_in(_handle: Any, msg: int, _instance: int, param1: int, _param2: int) -> None:
        if msg == MIM_LONGDATA and param1:
            hdr_ptr = ctypes.cast(param1, ctypes.POINTER(MIDIHDR))
            n = int(hdr_ptr.contents.dwBytesRecorded)
            if n > 0:
                raw = ctypes.string_at(hdr_ptr.contents.lpData, n)
                captured.append({"kind": "sysex", "length": n, "hex": format_hex(raw)})
        elif msg == MIM_DATA:
            b0 = param1 & 0xFF
            b1 = (param1 >> 8) & 0xFF
            b2 = (param1 >> 16) & 0xFF
            captured.append({"kind": "short_msg", "length": 3, "hex": format_hex(bytes([b0, b1, b2]))})

    cb = MIDIINPROC(_on_midi_in)
    in_prepared = False
    out_prepared = False

    try:
        if in_meta is not None:
            err = int(winmm.midiInOpen(ctypes.byref(h_in), int(in_meta["id"]), ctypes.cast(cb, ctypes.c_void_p), 0, CALLBACK_FUNCTION))
            if err != 0:
                base_report["status"] = "port_open_error"
                base_report["error"] = f"Falha ao abrir MIDI IN '{in_meta['name']}': {explain_winmm_error(err)}"
                base_report["diagnostic_text"] = _build_diagnostic_text(base_report)
                return base_report
            winmm.midiInPrepareHeader(h_in, ctypes.byref(in_hdr), ctypes.sizeof(MIDIHDR))
            in_prepared = True
            winmm.midiInAddBuffer(h_in, ctypes.byref(in_hdr), ctypes.sizeof(MIDIHDR))
            winmm.midiInStart(h_in)

        if out_meta is not None:
            err = int(winmm.midiOutOpen(ctypes.byref(h_out), int(out_meta["id"]), None, 0, 0))
            if err != 0:
                base_report["status"] = "port_open_error"
                base_report["error"] = f"Falha ao abrir MIDI OUT '{out_meta['name']}': {explain_winmm_error(err)}"
                base_report["diagnostic_text"] = _build_diagnostic_text(base_report)
                return base_report
            winmm.midiOutPrepareHeader(h_out, ctypes.byref(out_hdr), ctypes.sizeof(MIDIHDR))
            out_prepared = True
            send_err = int(winmm.midiOutLongMsg(h_out, ctypes.byref(out_hdr), ctypes.sizeof(MIDIHDR)))
            if send_err != 0:
                base_report["error"] = f"Falha ao enviar Inquiry: {explain_winmm_error(send_err)}"

        # Aguarda janela de resposta somente-leitura
        deadline = time.monotonic() + max(0.3, min(listen_seconds, 4.0))
        while time.monotonic() < deadline:
            time.sleep(0.05)

        base_report["ok"] = True
        base_report["responses"] = captured
        base_report["status"] = "responded" if captured else "open_no_reply"
        if not captured:
            base_report["error"] = (
                "Porta MIDI aberta com sucesso (sem conflito), mas o pedal não respondeu ao Device Inquiry padrão. "
                "Isso é comum no Cube Baby — copie o relatório abaixo para validarmos o protocolo da sua revisão."
            )
    finally:
        if h_in.value:
            try:
                winmm.midiInStop(h_in)
                winmm.midiInReset(h_in)
                if in_prepared:
                    winmm.midiInUnprepareHeader(h_in, ctypes.byref(in_hdr), ctypes.sizeof(MIDIHDR))
            finally:
                winmm.midiInClose(h_in)
        if h_out.value:
            try:
                if out_prepared:
                    winmm.midiOutUnprepareHeader(h_out, ctypes.byref(out_hdr), ctypes.sizeof(MIDIHDR))
            finally:
                winmm.midiOutClose(h_out)

    base_report["diagnostic_text"] = _build_diagnostic_text(base_report)
    return base_report
