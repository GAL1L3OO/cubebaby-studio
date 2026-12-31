"""Protocolo USB-MIDI SysEx real da Cuvave / M-VAVE Cube Baby (validado em captura USBPcap).

Protocolo verificado bit a bit contra 639 pacotes de escrita RAM + pacotes de leitura/gravação Flash:
- Enquadramento: F0 00 32 <7-bit packed stream com tag=0x01 nos 2 LSBs> F7
- Checksum: complemento de 1 (~sum(raw[4:-1]) & 0xFF) no último byte de `raw`
- Leitura dos 3 presets (Flash 0x05:0x00000000, 48 bytes): cmd 0x23 -> resposta 74 bytes
- Escrita/Save dos 3 presets (Flash 0x05:0x00000000, 48 bytes): cmd 0x22 -> ACK 12 bytes
- Escrita de parâmetro em RAM (0x05:0x80000000 + slot*16 + param_id, 1 byte): cmd 0x22 -> ACK 12 bytes
- ACK esperado do hardware: F0 00 32 01 08 00 00 00 00 7F 01 F7
"""

from __future__ import annotations

import atexit
import ctypes
import platform
import time
from typing import Any, Dict, List, Optional, Tuple

from .hardware_spec import CubeBabyPatch, clamp_int
from .midi_probe import CALLBACK_FUNCTION, MIDI_IO_LOCK, MIM_LONGDATA, explain_winmm_error, format_hex, list_midi_ports

ACK_FRAME = bytes.fromhex("f0 00 32 01 08 00 00 00 00 7f 01 f7")

# Mapeamento dos 3 slots físicos (offset de 16 bytes dentro do bloco de 48 bytes)
SLOT_TO_INDEX: Dict[str, int] = {"A": 0, "B": 1, "C": 2}
INDEX_TO_SLOT: Dict[int, str] = {0: "A", 1: "B", 2: "C"}

# Faixas reais verificadas na captura USBPcap para cada param_id (0x00..0x0C)
PARAM_RANGES: Dict[int, int] = {
    0x00: 8,    # TYPE (9 preamps: 0..8)
    0x01: 7,    # TONE / brilho (0..7)
    0x02: 15,   # GAIN (0..15)
    0x03: 15,   # REVERB (0..15)
    0x04: 127,  # DELAY MIX (0..127)
    0x05: 127,  # VOLUME / LEVEL (0..127)
    0x06: 31,   # DELAY FB (0..31)
    0x07: 127,  # DELAY TIME (0..127)
    0x08: 15,   # MOD (0..6 Chorus, 7..8 OFF, 9..15 Phaser)
    0x09: 8,    # IR CAB (0=OFF, 1..8 IRs)
    0x0A: 1,    # Módulo A (REVERB+IR enable)
    0x0B: 1,    # Módulo B (MOD+DELAY enable)
    0x0C: 1,    # Módulo C (PREAMP enable)
}


def ones_complement_checksum(payload: bytes) -> int:
    """Calcula o checksum real (~sum(payload) & 0xFF) validado em 100% dos pacotes."""
    return (~sum(payload)) & 0xFF


def pack_sysex(raw: bytes, tag: int = 1) -> bytes:
    """Empacota payload de 8 bits no frame SysEx de 7 bits da Cube Baby (F0 00 32 ... F7)."""
    val = tag & 0x03
    for i, b in enumerate(raw):
        val |= int(b) << (2 + 8 * i)
    total_bits = 2 + 8 * len(raw)
    n7 = (total_bits + 6) // 7
    b7 = bytes((val >> (7 * i)) & 0x7F for i in range(n7))
    return bytes([0xF0, 0x00, 0x32]) + b7 + bytes([0xF7])


def unpack_sysex(frame: bytes) -> Tuple[int, bytes]:
    """Desempacota frame SysEx da Cube Baby (F0 00 32 ... F7) para (tag, raw_bytes)."""
    if len(frame) < 5 or frame[:3] != bytes([0xF0, 0x00, 0x32]) or frame[-1] != 0xF7:
        raise ValueError("Frame SysEx inválido para Cuvave Cube Baby.")
    b7 = frame[3:-1]
    val = 0
    for i, x in enumerate(b7):
        val |= (x & 0x7F) << (7 * i)
    tag = val & 0x03
    val >>= 2
    nbytes = (len(b7) * 7 - 2) // 8
    raw = bytes((val >> (8 * i)) & 0xFF for i in range(nbytes))
    return tag, raw


def build_read_presets_frame() -> bytes:
    """Frame de 20 bytes para ler todos os 3 presets (48 bytes) da Flash da Cube Baby."""
    body = bytes([0x05, 0x00, 0x00, 0x00, 0x00, 0x30, 0x00, 0x00])
    header = bytes([0x23, len(body), 0x00, 0x00])
    raw = header + body + bytes([ones_complement_checksum(body)])
    return pack_sysex(raw, tag=1)


def build_write_presets_frame(block48: bytes) -> bytes:
    """Frame de 74 bytes para gravar (Save) os 3 presets (48 bytes) na Flash da Cube Baby."""
    if len(block48) != 48:
        raise ValueError(f"Bloco de presets deve ter exatamente 48 bytes (recebido: {len(block48)}).")
    body = bytes([0x05, 0x00, 0x00, 0x00, 0x00, 0x30, 0x00, 0x00]) + block48
    header = bytes([0x22, len(body), 0x00, 0x00])
    raw = header + body + bytes([ones_complement_checksum(body)])
    return pack_sysex(raw, tag=1)


def build_write_ram_param_frame(slot_index: int, param_id: int, value: int) -> bytes:
    """Frame de 21 bytes para atualizar 1 parâmetro em RAM (0x80000000 + slot*16 + param_id)."""
    slot = clamp_int(slot_index, 0, 2, 0)
    pid = clamp_int(param_id, 0, 15, 0)
    max_val = PARAM_RANGES.get(pid, 127)
    val = clamp_int(value, 0, max_val, 0)
    addr_lo = (slot * 16 + pid) & 0xFF
    body = bytes([0x05, addr_lo, 0x00, 0x00, 0x80, 0x01, 0x00, 0x00, val])
    header = bytes([0x22, len(body), 0x00, 0x00])
    raw = header + body + bytes([ones_complement_checksum(body)])
    return pack_sysex(raw, tag=1)


def parse_presets_response_frame(frame: bytes) -> bytes:
    """Valida e extrai o bloco de 48 bytes dos 3 presets a partir de uma resposta de 74 bytes."""
    _, raw = unpack_sysex(frame)
    if len(raw) != 61 or raw[0] not in (0x22, 0x23):
        raise ValueError(f"Resposta de presets inesperada (len={len(raw)}).")
    body = raw[4:-1]
    expected_chk = ones_complement_checksum(body)
    if raw[-1] != expected_chk:
        raise ValueError(f"Checksum inválido na resposta da Cube Baby (esperado 0x{expected_chk:02X}, lido 0x{raw[-1]:02X}).")
    return raw[12:60]


def _scale_pct_to_hw(pct: int, max_hw: int) -> int:
    return clamp_int(round((clamp_int(pct, 0, 100, 0) / 100.0) * max_hw), 0, max_hw, 0)


def _scale_hw_to_pct(hw_val: int, max_hw: int) -> int:
    if max_hw <= 0:
        return 0
    return clamp_int(round((clamp_int(hw_val, 0, max_hw, 0) / float(max_hw)) * 100.0), 0, 100, 0)


def patch_to_slot_bytes(patch: CubeBabyPatch) -> bytes:
    """Converte um CubeBabyPatch validado para o registro de 16 bytes da Flash da Cube Baby."""
    p = CubeBabyPatch.from_dict(patch.to_dict()).validate()
    mod_hw = _scale_pct_to_hw(p.mod, 15)
    # Garante zona morta exata (7-8 = OFF) quando MOD está no centro (44..56)
    if 44 <= p.mod <= 56:
        mod_hw = 8
    raw16 = bytearray(16)
    raw16[0x00] = clamp_int(p.type_slot - 1, 0, 8, 0)
    raw16[0x01] = _scale_pct_to_hw(p.tone, PARAM_RANGES[0x01])
    raw16[0x02] = _scale_pct_to_hw(p.gain, PARAM_RANGES[0x02])
    raw16[0x03] = _scale_pct_to_hw(p.reverb, PARAM_RANGES[0x03])
    raw16[0x04] = _scale_pct_to_hw(p.delay_mix, PARAM_RANGES[0x04])
    raw16[0x05] = _scale_pct_to_hw(p.volume, PARAM_RANGES[0x05])
    raw16[0x06] = _scale_pct_to_hw(p.delay_fb, PARAM_RANGES[0x06])
    raw16[0x07] = _scale_pct_to_hw(p.delay_time, PARAM_RANGES[0x07])
    raw16[0x08] = mod_hw
    raw16[0x09] = clamp_int(p.ir_cab_slot - 1, 0, 8, 0)
    raw16[0x0A] = 1 if p.footswitch_a_reverb_ir else 0
    raw16[0x0B] = 1 if p.footswitch_b_mod_delay else 0
    raw16[0x0C] = 1 if p.footswitch_c_preamp else 0
    return bytes(raw16)


def slot_bytes_to_patch(raw16: bytes) -> CubeBabyPatch:
    """Converte um registro de 16 bytes lido da Cube Baby em CubeBabyPatch."""
    if len(raw16) != 16:
        raise ValueError("Registro de preset deve ter 16 bytes.")
    mod_hw = raw16[0x08]
    mod_pct = 50 if mod_hw in (7, 8) else _scale_hw_to_pct(mod_hw, 15)
    return CubeBabyPatch(
        type_slot=clamp_int(raw16[0x00] + 1, 1, 9, 1),
        tone=_scale_hw_to_pct(raw16[0x01], PARAM_RANGES[0x01]),
        gain=_scale_hw_to_pct(raw16[0x02], PARAM_RANGES[0x02]),
        reverb=_scale_hw_to_pct(raw16[0x03], PARAM_RANGES[0x03]),
        delay_mix=_scale_hw_to_pct(raw16[0x04], PARAM_RANGES[0x04]),
        volume=_scale_hw_to_pct(raw16[0x05], PARAM_RANGES[0x05]),
        delay_fb=_scale_hw_to_pct(raw16[0x06], PARAM_RANGES[0x06]),
        delay_time=_scale_hw_to_pct(raw16[0x07], PARAM_RANGES[0x07]),
        mod=mod_pct,
        ir_cab_slot=clamp_int(raw16[0x09] + 1, 1, 9, 1),
        footswitch_a_reverb_ir=bool(raw16[0x0A]),
        footswitch_b_mod_delay=bool(raw16[0x0B]),
        footswitch_c_preamp=bool(raw16[0x0C]),
    ).validate()



def extract_complete_sysex_frames(stream: bytearray) -> List[bytes]:
    """Extrai frames SysEx completos (F0 ... F7) de um buffer de stream fragmentado pelo WinMM."""
    frames: List[bytes] = []
    while True:
        start = stream.find(b"\xf0")
        if start == -1:
            stream.clear()
            break
        if start > 0:
            del stream[:start]
        end = stream.find(b"\xf7", 1)
        if end == -1:
            break
        frames.append(bytes(stream[: end + 1]))
        del stream[: end + 1]
    return frames


def _exchange_sysex_windows(
    frames_out: List[bytes],
    in_port_id: Optional[int] = None,
    out_port_id: Optional[int] = None,
    timeout_per_frame: float = 0.8,
) -> Dict[str, Any]:
    """Abre WinMM MIDI IN/OUT no Windows (serializado por lock), envia cada frame SysEx e coleta a resposta."""
    with MIDI_IO_LOCK:
        # Fecha sessão OUT persistente antes de abrir sessão exclusiva IN+OUT (leitura/gravação Flash)
        _PERSISTENT_MIDI_OUT.close_unlocked()
        return _exchange_sysex_windows_unlocked(
            frames_out=frames_out,
            in_port_id=in_port_id,
            out_port_id=out_port_id,
            timeout_per_frame=timeout_per_frame,
        )


class _MIDIHDR_LIVE(ctypes.Structure):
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


class PersistentMidiOutSession:
    """Mantém o handle WinMM MIDI OUT aberto para envios em tempo real (<5 ms por knob).

    Reconecta automaticamente se a porta mudar ou se a Cube Baby for desconectada e reconectada.
    Todas as chamadas devem ocorrer sob `MIDI_IO_LOCK`.
    """

    def __init__(self) -> None:
        self._h_out: Optional[ctypes.c_void_p] = None
        self._port_id: Optional[int] = None
        self._winmm: Any = None

    def _ensure_winmm(self) -> Any:
        if self._winmm is None:
            winmm = ctypes.windll.winmm  # type: ignore[attr-defined]
            winmm.midiOutOpen.argtypes = [ctypes.POINTER(ctypes.c_void_p), ctypes.c_uint32, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_uint32]
            winmm.midiOutOpen.restype = ctypes.c_uint32
            winmm.midiOutPrepareHeader.argtypes = [ctypes.c_void_p, ctypes.POINTER(_MIDIHDR_LIVE), ctypes.c_uint32]
            winmm.midiOutLongMsg.argtypes = [ctypes.c_void_p, ctypes.POINTER(_MIDIHDR_LIVE), ctypes.c_uint32]
            winmm.midiOutUnprepareHeader.argtypes = [ctypes.c_void_p, ctypes.POINTER(_MIDIHDR_LIVE), ctypes.c_uint32]
            winmm.midiOutClose.argtypes = [ctypes.c_void_p]
            self._winmm = winmm
        return self._winmm

    def close_unlocked(self) -> None:
        if self._h_out is not None and self._h_out.value:
            try:
                winmm = self._ensure_winmm()
                winmm.midiOutClose(self._h_out)
            except Exception:
                pass
        self._h_out = None
        self._port_id = None

    def close(self) -> None:
        with MIDI_IO_LOCK:
            self.close_unlocked()

    def _resolve_out_port(self, requested_out_id: Optional[int]) -> Tuple[Optional[int], Optional[str]]:
        if requested_out_id is not None:
            return int(requested_out_id), None
        if self._h_out is not None and self._h_out.value and self._port_id is not None:
            return self._port_id, None
        ports = list_midi_ports()
        if not ports.get("supported"):
            return None, str(ports.get("reason") or "WinMM indisponível.")
        cid = ports.get("recommended_out_id")
        if cid is None:
            return None, "Porta MIDI OUT da Cube Baby não encontrada. Conecte a pedaleira ligada e feche o CubeSuite."
        return int(cid), None

    def _open_unlocked(self, port_id: int) -> Optional[str]:
        if self._h_out is not None and self._h_out.value and self._port_id == port_id:
            return None
        self.close_unlocked()
        winmm = self._ensure_winmm()
        h_out = ctypes.c_void_p(0)
        err = int(winmm.midiOutOpen(ctypes.byref(h_out), int(port_id), None, 0, 0))
        if err != 0:
            return f"Erro ao abrir MIDI OUT: {explain_winmm_error(err)}"
        self._h_out = h_out
        self._port_id = int(port_id)
        return None

    def send_frames(self, frames: List[bytes], out_port_id: Optional[int] = None) -> Dict[str, Any]:
        if platform.system() != "Windows":
            return {"ok": False, "error": "Envio USB-MIDI WinMM disponível apenas no Windows.", "sent": 0}
        with MIDI_IO_LOCK:
            for attempt in range(2):
                cid_out, err_msg = self._resolve_out_port(out_port_id)
                if cid_out is None:
                    return {"ok": False, "error": err_msg or "Porta MIDI OUT indisponível.", "sent": 0}
                open_err = self._open_unlocked(cid_out)
                if open_err:
                    self.close_unlocked()
                    if attempt == 0 and out_port_id is None:
                        continue
                    return {"ok": False, "error": open_err, "sent": 0}
                winmm = self._ensure_winmm()
                sent_count = 0
                failed_err = 0
                for fr in frames:
                    out_buf = ctypes.create_string_buffer(fr, len(fr))
                    out_hdr = _MIDIHDR_LIVE()
                    out_hdr.lpData = ctypes.addressof(out_buf)
                    out_hdr.dwBufferLength = len(fr)
                    winmm.midiOutPrepareHeader(self._h_out, ctypes.byref(out_hdr), ctypes.sizeof(_MIDIHDR_LIVE))
                    try:
                        failed_err = int(winmm.midiOutLongMsg(self._h_out, ctypes.byref(out_hdr), ctypes.sizeof(_MIDIHDR_LIVE)))
                        if failed_err != 0:
                            break
                        sent_count += 1
                    finally:
                        winmm.midiOutUnprepareHeader(self._h_out, ctypes.byref(out_hdr), ctypes.sizeof(_MIDIHDR_LIVE))
                    if len(frames) > 1:
                        time.sleep(0.008)
                if failed_err == 0:
                    return {"ok": True, "sent": sent_count, "out_port_id": cid_out, "persistent": True}
                # Se falhou (ex.: cabo desconectado/reconectado), fecha e tenta reabrir uma vez
                self.close_unlocked()
                if attempt == 1:
                    return {"ok": False, "error": f"Erro ao enviar SysEx: {explain_winmm_error(failed_err)}", "sent": sent_count}
            return {"ok": False, "error": "Falha ao enviar SysEx via sessão persistente.", "sent": 0}


_PERSISTENT_MIDI_OUT = PersistentMidiOutSession()
atexit.register(_PERSISTENT_MIDI_OUT.close)


def close_persistent_midi_session() -> None:
    """Fecha explicitamente o handle persistente WinMM MIDI OUT."""
    _PERSISTENT_MIDI_OUT.close()


def _exchange_sysex_windows_unlocked(
    frames_out: List[bytes],
    in_port_id: Optional[int] = None,
    out_port_id: Optional[int] = None,
    timeout_per_frame: float = 0.8,
) -> Dict[str, Any]:
    if platform.system() != "Windows":
        return {"ok": False, "error": "Envio USB-MIDI WinMM disponível apenas no Windows.", "responses": []}

    ports = list_midi_ports()
    if not ports.get("supported"):
        return {"ok": False, "error": ports.get("reason", "WinMM indisponível."), "responses": []}

    cid_in = in_port_id if in_port_id is not None else ports.get("recommended_in_id")
    cid_out = out_port_id if out_port_id is not None else ports.get("recommended_out_id")
    if cid_in is None or cid_out is None:
        return {
            "ok": False,
            "error": "Porta MIDI IN/OUT da Cube Baby não encontrada. Conecte a pedaleira ligada com cabo de dados e feche o CubeSuite.",
            "responses": [],
        }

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

    winmm.midiInOpen.argtypes = [ctypes.POINTER(ctypes.c_void_p), ctypes.c_uint32, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_uint32]
    winmm.midiInOpen.restype = ctypes.c_uint32
    winmm.midiInPrepareHeader.argtypes = [ctypes.c_void_p, ctypes.POINTER(MIDIHDR), ctypes.c_uint32]
    winmm.midiInAddBuffer.argtypes = [ctypes.c_void_p, ctypes.POINTER(MIDIHDR), ctypes.c_uint32]
    winmm.midiInStart.argtypes = [ctypes.c_void_p]
    winmm.midiInStop.argtypes = [ctypes.c_void_p]
    winmm.midiInReset.argtypes = [ctypes.c_void_p]
    winmm.midiInUnprepareHeader.argtypes = [ctypes.c_void_p, ctypes.POINTER(MIDIHDR), ctypes.c_uint32]
    winmm.midiInClose.argtypes = [ctypes.c_void_p]

    winmm.midiOutOpen.argtypes = [ctypes.POINTER(ctypes.c_void_p), ctypes.c_uint32, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_uint32]
    winmm.midiOutOpen.restype = ctypes.c_uint32
    winmm.midiOutPrepareHeader.argtypes = [ctypes.c_void_p, ctypes.POINTER(MIDIHDR), ctypes.c_uint32]
    winmm.midiOutLongMsg.argtypes = [ctypes.c_void_p, ctypes.POINTER(MIDIHDR), ctypes.c_uint32]
    winmm.midiOutUnprepareHeader.argtypes = [ctypes.c_void_p, ctypes.POINTER(MIDIHDR), ctypes.c_uint32]
    winmm.midiOutClose.argtypes = [ctypes.c_void_p]

    received: List[bytes] = []
    rx_stream = bytearray()
    h_in = ctypes.c_void_p(0)
    h_out = ctypes.c_void_p(0)

    # Prepara 8 buffers de entrada para remontar frames SysEx fragmentados pelo driver USB-MIDI do Windows
    in_bufs = [ctypes.create_string_buffer(4096) for _ in range(8)]
    in_hdrs = []
    for buf in in_bufs:
        hdr = MIDIHDR()
        hdr.lpData = ctypes.addressof(buf)
        hdr.dwBufferLength = 4096
        in_hdrs.append(hdr)

    MIDIINPROC = ctypes.WINFUNCTYPE(None, ctypes.c_void_p, ctypes.c_uint32, ctypes.c_size_t, ctypes.c_size_t, ctypes.c_size_t)

    def _on_midi_in(_handle: Any, msg: int, _instance: int, param1: int, _param2: int) -> None:
        if msg == MIM_LONGDATA and param1:
            hdr_ptr = ctypes.cast(param1, ctypes.POINTER(MIDIHDR))
            n = int(hdr_ptr.contents.dwBytesRecorded)
            if n > 0:
                rx_stream.extend(ctypes.string_at(hdr_ptr.contents.lpData, n))
                received.extend(extract_complete_sysex_frames(rx_stream))

    cb = MIDIINPROC(_on_midi_in)
    prepared_in = []

    try:
        err = int(winmm.midiInOpen(ctypes.byref(h_in), int(cid_in), ctypes.cast(cb, ctypes.c_void_p), 0, CALLBACK_FUNCTION))
        if err != 0:
            return {"ok": False, "error": f"Erro ao abrir MIDI IN: {explain_winmm_error(err)}", "responses": []}

        for hdr in in_hdrs:
            winmm.midiInPrepareHeader(h_in, ctypes.byref(hdr), ctypes.sizeof(MIDIHDR))
            prepared_in.append(hdr)
            winmm.midiInAddBuffer(h_in, ctypes.byref(hdr), ctypes.sizeof(MIDIHDR))
        winmm.midiInStart(h_in)

        err = int(winmm.midiOutOpen(ctypes.byref(h_out), int(cid_out), None, 0, 0))
        if err != 0:
            return {"ok": False, "error": f"Erro ao abrir MIDI OUT: {explain_winmm_error(err)}", "responses": []}

        for fr in frames_out:
            before_count = len(received)
            out_buf = ctypes.create_string_buffer(fr, len(fr))
            out_hdr = MIDIHDR()
            out_hdr.lpData = ctypes.addressof(out_buf)
            out_hdr.dwBufferLength = len(fr)
            winmm.midiOutPrepareHeader(h_out, ctypes.byref(out_hdr), ctypes.sizeof(MIDIHDR))
            try:
                send_err = int(winmm.midiOutLongMsg(h_out, ctypes.byref(out_hdr), ctypes.sizeof(MIDIHDR)))
                if send_err != 0:
                    return {"ok": False, "error": f"Erro ao enviar SysEx: {explain_winmm_error(send_err)}", "responses": received}
                deadline = time.monotonic() + timeout_per_frame
                while len(received) == before_count and time.monotonic() < deadline:
                    time.sleep(0.02)
            finally:
                winmm.midiOutUnprepareHeader(h_out, ctypes.byref(out_hdr), ctypes.sizeof(MIDIHDR))

        return {"ok": True, "responses": received, "in_port_id": cid_in, "out_port_id": cid_out}
    finally:
        if h_in.value:
            try:
                winmm.midiInStop(h_in)
                winmm.midiInReset(h_in)
                for hdr in prepared_in:
                    winmm.midiInUnprepareHeader(h_in, ctypes.byref(hdr), ctypes.sizeof(MIDIHDR))
            finally:
                winmm.midiInClose(h_in)
        if h_out.value:
            winmm.midiOutClose(h_out)


def read_presets_from_hardware(
    in_port_id: Optional[int] = None,
    out_port_id: Optional[int] = None,
) -> Dict[str, Any]:
    """Lê os 3 presets reais (A, B, C) diretamente da Flash da Cube Baby via USB-MIDI."""
    ex = _exchange_sysex_windows([build_read_presets_frame()], in_port_id=in_port_id, out_port_id=out_port_id)
    if not ex["ok"]:
        return {"ok": False, "error": ex.get("error")}

    responses: List[bytes] = ex["responses"]
    if not responses:
        return {"ok": False, "error": "Cube Baby não respondeu à leitura de presets (verifique se a pedaleira está ligada e o CubeSuite fechado)."}

    try:
        block48 = parse_presets_response_frame(responses[0])
    except Exception as exc:
        return {"ok": False, "error": f"Falha ao decodificar resposta: {exc} [HEX: {format_hex(responses[0])}]", "raw_hex": format_hex(responses[0])}

    presets = {}
    for idx, letter in INDEX_TO_SLOT.items():
        slot16 = block48[idx * 16 : (idx + 1) * 16]
        presets[letter] = {
            "raw_bytes": list(slot16),
            "patch": slot_bytes_to_patch(slot16).to_dict(),
        }

    return {
        "ok": True,
        "block48_hex": format_hex(block48),
        "presets": presets,
    }


def write_preset_to_hardware(
    slot_letter: str,
    patch_data: Dict[str, Any],
    in_port_id: Optional[int] = None,
    out_port_id: Optional[int] = None,
) -> Dict[str, Any]:
    """Grava um preset no slot A, B ou C da Flash da Cube Baby usando Read-Modify-Write seguro."""
    letter = (slot_letter or "A").strip().upper()
    if letter not in SLOT_TO_INDEX:
        return {"ok": False, "error": "Slot inválido. Use A, B ou C."}

    # 1. Lê o bloco atual de 48 bytes da Cube Baby para preservar os outros 2 slots intactos
    read_res = read_presets_from_hardware(in_port_id=in_port_id, out_port_id=out_port_id)
    if not read_res["ok"]:
        return {"ok": False, "error": f"Falha na leitura prévia (Read-Modify-Write): {read_res.get('error')}"}

    current_block = bytearray(bytes.fromhex(read_res["block48_hex"]))
    patch = CubeBabyPatch.from_dict(patch_data).validate()
    slot_idx = SLOT_TO_INDEX[letter]
    slot16 = patch_to_slot_bytes(patch)
    current_block[slot_idx * 16 : (slot_idx + 1) * 16] = slot16

    # 2. Envia gravação em Flash (74 bytes) + leitura de confirmação (20 bytes)
    write_frame = build_write_presets_frame(bytes(current_block))
    verify_frame = build_read_presets_frame()
    ex = _exchange_sysex_windows([write_frame, verify_frame], in_port_id=in_port_id, out_port_id=out_port_id)
    if not ex["ok"]:
        return {"ok": False, "error": ex.get("error")}

    responses: List[bytes] = ex["responses"]
    ack_ok = bool(responses and responses[0] == ACK_FRAME)
    verified = False
    if len(responses) >= 2:
        try:
            readback = parse_presets_response_frame(responses[1])
            verified = readback[slot_idx * 16 : (slot_idx + 1) * 16] == slot16
        except Exception:
            verified = False

    return {
        "ok": ack_ok,
        "slot": letter,
        "ack_received": ack_ok,
        "verified_readback": verified,
        "written_bytes": list(slot16),
        "message": (
            f"Preset gravado e confirmado na Flash da Cube Baby (Slot {letter})!"
            if ack_ok and verified
            else (
                f"Preset enviado para o Slot {letter} com ACK da Cube Baby."
                if ack_ok
                else "Cube Baby não retornou ACK de confirmação."
            )
        ),
    }


# Mapeamento de nome de controle da UI para (param_id, max_hw) para USB Live Sync em tempo real
KNOB_TO_LIVE_PARAM: Dict[str, Tuple[int, int]] = {
    "type_slot": (0x00, 8),
    "tone": (0x01, 7),
    "gain": (0x02, 15),
    "reverb": (0x03, 15),
    "delay_mix": (0x04, 127),
    "volume": (0x05, 127),
    "delay_fb": (0x06, 31),
    "delay_time": (0x07, 127),
    "mod": (0x08, 15),
    "ir_cab_slot": (0x09, 8),
    "footswitch_a_reverb_ir": (0x0A, 1),
    "footswitch_b_mod_delay": (0x0B, 1),
    "footswitch_c_preamp": (0x0C, 1),
}


def encode_knob_for_live_ram(knob_name: str, ui_value: Any) -> Tuple[int, int]:
    """Converte nome/valor do controle da UI para (param_id, hw_value) do frame RAM 21B."""
    if knob_name not in KNOB_TO_LIVE_PARAM:
        raise ValueError(f"Controle desconhecido para Live Sync: {knob_name}")
    pid, max_hw = KNOB_TO_LIVE_PARAM[knob_name]
    if knob_name in ("type_slot", "ir_cab_slot"):
        hw_val = clamp_int(int(ui_value) - 1, 0, max_hw, 0)
    elif knob_name.startswith("footswitch_"):
        hw_val = 1 if bool(ui_value) else 0
    elif knob_name == "mod":
        v = clamp_int(ui_value, 0, 100, 50)
        hw_val = 8 if 44 <= v <= 56 else _scale_pct_to_hw(v, max_hw)
    else:
        hw_val = _scale_pct_to_hw(clamp_int(ui_value, 0, 100, 0), max_hw)
    return pid, hw_val


def send_live_param_to_hardware(
    slot_letter: str,
    knob_name: str,
    ui_value: Any,
    in_port_id: Optional[int] = None,
    out_port_id: Optional[int] = None,
) -> Dict[str, Any]:
    """Envia alteração de 1 controle em tempo real para a RAM da Cube Baby (frame 21B)."""
    letter = (slot_letter or "A").strip().upper()
    if letter not in SLOT_TO_INDEX:
        return {"ok": False, "error": "Slot inválido. Use A, B ou C."}
    try:
        pid, hw_val = encode_knob_for_live_ram(knob_name, ui_value)
    except ValueError as exc:
        return {"ok": False, "error": str(exc)}

    frame = build_write_ram_param_frame(SLOT_TO_INDEX[letter], pid, hw_val)
    res = _PERSISTENT_MIDI_OUT.send_frames([frame], out_port_id=out_port_id)
    if not res["ok"]:
        return {"ok": False, "error": res.get("error")}
    return {
        "ok": True,
        "slot": letter,
        "knob": knob_name,
        "param_id": pid,
        "hw_value": hw_val,
        "persistent": True,
    }


def send_live_patch_to_hardware(
    slot_letter: str,
    patch_data: Dict[str, Any],
    in_port_id: Optional[int] = None,
    out_port_id: Optional[int] = None,
) -> Dict[str, Any]:
    """Envia múltiplos controles de um patch usando a sessão WinMM MIDI persistente."""
    letter = (slot_letter or "A").strip().upper()
    if letter not in SLOT_TO_INDEX:
        return {"ok": False, "error": "Slot inválido. Use A, B ou C."}
    slot_idx = SLOT_TO_INDEX[letter]
    frames: List[bytes] = []
    sent_knobs: List[str] = []
    for knob_name in KNOB_TO_LIVE_PARAM:
        if knob_name not in patch_data:
            continue
        pid, hw_val = encode_knob_for_live_ram(knob_name, patch_data[knob_name])
        frames.append(build_write_ram_param_frame(slot_idx, pid, hw_val))
        sent_knobs.append(knob_name)
    if not frames:
        return {"ok": True, "slot": letter, "sent": []}
    res = _PERSISTENT_MIDI_OUT.send_frames(frames, out_port_id=out_port_id)
    if not res["ok"]:
        return {"ok": False, "slot": letter, "sent": [], "error": res.get("error")}
    return {
        "ok": True,
        "slot": letter,
        "sent": sent_knobs,
        "persistent": True,
    }


def write_full_bank_to_hardware(
    slots_patches: Dict[str, Dict[str, Any]],
    in_port_id: Optional[int] = None,
    out_port_id: Optional[int] = None,
) -> Dict[str, Any]:
    """Grava os 3 slots A, B e C de uma só vez na Flash da Cube Baby (48 bytes) com confirmação."""
    block = bytearray(48)
    for letter, idx in SLOT_TO_INDEX.items():
        if letter not in slots_patches:
            return {"ok": False, "error": f"Slot {letter} ausente no banco enviado."}
        patch = CubeBabyPatch.from_dict(slots_patches[letter]).validate()
        block[idx * 16 : (idx + 1) * 16] = patch_to_slot_bytes(patch)

    write_frame = build_write_presets_frame(bytes(block))
    verify_frame = build_read_presets_frame()
    ex = _exchange_sysex_windows([write_frame, verify_frame], in_port_id=in_port_id, out_port_id=out_port_id)
    if not ex["ok"]:
        return {"ok": False, "error": ex.get("error")}

    responses: List[bytes] = ex["responses"]
    ack_ok = bool(responses and responses[0] == ACK_FRAME)
    verified = False
    if len(responses) >= 2:
        try:
            readback = parse_presets_response_frame(responses[1])
            verified = readback == bytes(block)
        except Exception:
            verified = False

    return {
        "ok": ack_ok,
        "ack_received": ack_ok,
        "verified_readback": verified,
        "message": (
            "Banco completo (Slots A, B e C) gravado e verificado na Flash da Cube Baby!"
            if ack_ok and verified
            else ("Banco enviado com ACK da Cube Baby." if ack_ok else "Cube Baby não retornou ACK.")
        ),
    }
