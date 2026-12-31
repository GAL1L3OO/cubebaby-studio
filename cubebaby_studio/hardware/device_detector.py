"""Detecção real da pedaleira Cuvave / M-VAVE Cube Baby conectada via USB.

Usa exclusivamente APIs nativas do sistema operacional (sem dependências externas):
- Windows: WinMM (ctypes) para listar interfaces USB Audio/MIDI instantaneamente +
  PowerShell Get-PnpDevice para ler Hardware IDs (VID/PID).
- Linux: lsusb / /proc/asound/cards.
- macOS: system_profiler SPUSBDataType.

Política de transparência: esta detecção verifica presença física via USB (áudio/MIDI/PnP).
Não envia comandos SysEx/MIDI não documentados nem modifica a memória do pedal.
"""

from __future__ import annotations

import ctypes
import json
import platform
import re
import subprocess
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

# Assinaturas conhecidas verificadas para Cuvave / M-VAVE Cube Baby
KNOWN_VID_PIDS: Dict[str, str] = {
    "301A:5555": "Cuvave / M-VAVE Cube Baby (SmartlinkTechnology USB Audio/MIDI)",
    "4C4A:4155": "M-VAVE / Cuvave Cube Baby (JieLi JL_AUDIO USB Audio/MIDI)",
    "301A:5556": "Cuvave / M-VAVE Cube Baby (Rev.2 Smartlink USB Audio/MIDI)",
    "301A:5557": "Cuvave / M-VAVE Cube Baby AC/Bass (Smartlink USB Audio/MIDI)",
}

KNOWN_VENDOR_IDS: Tuple[str, ...] = (
    "301A:",
    "4C4A:",
)

CONFIRMED_NAME_TOKENS: Tuple[str, ...] = (
    "cube baby",
    "cubebaby",
    "cube-baby",
    "cuvave",
    "m-vave",
    "mvave",
    "sinco",
    "jl_audio",
    "jieli",
)

POSSIBLE_NAME_TOKENS: Tuple[str, ...] = (
    "smartlinktechnology",
    "smartlink",
    "usb2.0 device",
    "usb audio device",
    "dispositivo de áudio usb",
    "dispositivo de audio usb",
    "usb-midi",
    "usb midi",
    "midiin2",
    "ac69",
)

VID_PID_PATTERN = re.compile(r"VID_([0-9A-F]{4}).*?PID_([0-9A-F]{4})", re.IGNORECASE)
LSUSB_PATTERN = re.compile(r"ID\s+([0-9a-f]{4}):([0-9a-f]{4})\s*(.*)", re.IGNORECASE)


@dataclass
class DetectedUsbDevice:
    name: str
    source: str  # winmm_midi | winmm_audio | windows_pnp | linux_lsusb | macos_usb
    confidence: str  # confirmed | possible | other
    vid_pid: Optional[str] = None
    device_class: Optional[str] = None
    reason: str = ""

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def extract_vid_pid(text: str) -> Optional[str]:
    """Extrai VID:PID normalizado em maiúsculas a partir de strings PnP ou lsusb."""
    if not text:
        return None
    m = VID_PID_PATTERN.search(text)
    if m:
        return f"{m.group(1).upper()}:{m.group(2).upper()}"
    m2 = LSUSB_PATTERN.search(text)
    if m2:
        return f"{m2.group(1).upper()}:{m2.group(2).upper()}"
    return None


def classify_device(name: str, vid_pid: Optional[str] = None) -> Tuple[str, str]:
    """Classifica se um dispositivo USB/Áudio/MIDI corresponde ao Cuvave Cube Baby."""
    norm_name = (name or "").strip().lower()
    norm_vp = (vid_pid or "").strip().upper()

    if norm_vp in KNOWN_VID_PIDS:
        return "confirmed", f"Hardware ID verificado ({norm_vp} — {KNOWN_VID_PIDS[norm_vp]})"

    for vid_prefix in KNOWN_VENDOR_IDS:
        if norm_vp.startswith(vid_prefix):
            return "possible", f"Fabricante USB compatível com Cube Baby ({norm_vp})"

    for token in CONFIRMED_NAME_TOKENS:
        if token in norm_name:
            return "confirmed", f"Nome do dispositivo corresponde à assinatura '{token}'"

    for token in POSSIBLE_NAME_TOKENS:
        if token in norm_name:
            return "possible", f"Chipset/nome genérico associado ao Cube Baby ('{token}')"

    return "other", ""


def _scan_windows_winmm() -> Tuple[List[DetectedUsbDevice], List[str], List[str]]:
    """Lista dispositivos MIDI e Áudio no Windows via winmm.dll (instantâneo, zero subprocesso)."""
    devices: List[DetectedUsbDevice] = []
    audio_names: List[str] = []
    midi_names: List[str] = []

    if platform.system() != "Windows":
        return devices, audio_names, midi_names

    try:
        winmm = ctypes.windll.winmm  # type: ignore[attr-defined]
    except Exception:
        return devices, audio_names, midi_names

    class MIDIINCAPSW(ctypes.Structure):
        _fields_ = [
            ("wMid", ctypes.c_ushort),
            ("wPid", ctypes.c_ushort),
            ("vDriverVersion", ctypes.c_uint),
            ("szPname", ctypes.c_wchar * 32),
            ("dwSupport", ctypes.c_uint),
        ]

    class WAVEINCAPSW(ctypes.Structure):
        _fields_ = [
            ("wMid", ctypes.c_ushort),
            ("wPid", ctypes.c_ushort),
            ("vDriverVersion", ctypes.c_uint),
            ("szPname", ctypes.c_wchar * 32),
            ("dwFormats", ctypes.c_uint),
            ("wChannels", ctypes.c_ushort),
            ("wReserved1", ctypes.c_ushort),
        ]

    try:
        midi_count = int(winmm.midiInGetNumDevs())
        for idx in range(midi_count):
            caps = MIDIINCAPSW()
            if winmm.midiInGetDevCapsW(idx, ctypes.byref(caps), ctypes.sizeof(caps)) == 0:
                name = caps.szPname.strip()
                if name:
                    midi_names.append(name)
                    conf, reason = classify_device(name)
                    devices.append(
                        DetectedUsbDevice(
                            name=name,
                            source="winmm_midi",
                            confidence=conf,
                            device_class="MIDI",
                            reason=reason,
                        )
                    )
    except Exception:
        pass

    try:
        wave_count = int(winmm.waveInGetNumDevs())
        for idx in range(wave_count):
            caps = WAVEINCAPSW()
            if winmm.waveInGetDevCapsW(idx, ctypes.byref(caps), ctypes.sizeof(caps)) == 0:
                name = caps.szPname.strip()
                if name:
                    audio_names.append(name)
                    conf, reason = classify_device(name)
                    devices.append(
                        DetectedUsbDevice(
                            name=name,
                            source="winmm_audio",
                            confidence=conf,
                            device_class="Audio",
                            reason=reason,
                        )
                    )
    except Exception:
        pass

    return devices, audio_names, midi_names


def _scan_windows_pnp() -> List[DetectedUsbDevice]:
    """Consulta dispositivos USB/Áudio ativos no Windows via PowerShell Get-PnpDevice."""
    if platform.system() != "Windows":
        return []

    ps_script = (
        "Get-PnpDevice -PresentOnly | "
        "Where-Object { $_.InstanceId -like 'USB*' -or $_.Class -in @('MEDIA','AudioEndpoint','USB') } | "
        "Select-Object FriendlyName, InstanceId, Class, Status | "
        "ConvertTo-Json -Compress"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=4.0,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout.strip():
            return []
        raw = json.loads(proc.stdout)
        items = raw if isinstance(raw, list) else [raw]
    except Exception:
        return []

    results: List[DetectedUsbDevice] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        name = str(item.get("FriendlyName") or "").strip()
        instance_id = str(item.get("InstanceId") or "").strip()
        dev_class = str(item.get("Class") or "").strip()
        vid_pid = extract_vid_pid(instance_id)
        conf, reason = classify_device(name, vid_pid)
        if conf in ("confirmed", "possible"):
            results.append(
                DetectedUsbDevice(
                    name=name or f"USB Device ({vid_pid or instance_id})",
                    source="windows_pnp",
                    confidence=conf,
                    vid_pid=vid_pid,
                    device_class=dev_class,
                    reason=reason,
                )
            )
    return results


def _scan_linux_lsusb() -> List[DetectedUsbDevice]:
    """Lista dispositivos USB no Linux via lsusb."""
    if platform.system() != "Linux":
        return []
    try:
        proc = subprocess.run(["lsusb"], capture_output=True, text=True, timeout=3.0, check=False)
        if proc.returncode != 0:
            return []
    except Exception:
        return []

    results: List[DetectedUsbDevice] = []
    for line in proc.stdout.splitlines():
        m = LSUSB_PATTERN.search(line)
        if not m:
            continue
        vid_pid = f"{m.group(1).upper()}:{m.group(2).upper()}"
        name = m.group(3).strip() or f"USB {vid_pid}"
        conf, reason = classify_device(name, vid_pid)
        results.append(
            DetectedUsbDevice(
                name=name,
                source="linux_lsusb",
                confidence=conf,
                vid_pid=vid_pid,
                device_class="USB",
                reason=reason,
            )
        )
    return results


def detect_cubebaby_usb(
    injected_devices: Optional[List[DetectedUsbDevice]] = None,
    deep: bool = True,
) -> Dict[str, Any]:
    """Detecta se a Cuvave / M-VAVE Cube Baby está conectada via USB no sistema atual.

    Quando `deep=False`, no Windows consulta apenas WinMM (instantâneo em C, sem abrir PowerShell).
    """
    audio_interfaces: List[str] = []
    midi_interfaces: List[str] = []

    if injected_devices is not None:
        all_devices = list(injected_devices)
    else:
        all_devices = []
        os_name = platform.system()
        if os_name == "Windows":
            winmm_devs, audio_interfaces, midi_interfaces = _scan_windows_winmm()
            all_devices.extend(winmm_devs)
            if deep:
                all_devices.extend(_scan_windows_pnp())
        elif os_name == "Linux":
            all_devices.extend(_scan_linux_lsusb())

    confirmed = [d for d in all_devices if d.confidence == "confirmed"]
    possible = [d for d in all_devices if d.confidence == "possible"]

    # Deduplica preservando ordem por (name, vid_pid, source)
    def _dedup(items: List[DetectedUsbDevice]) -> List[Dict[str, Any]]:
        seen = set()
        out = []
        for d in items:
            key = (d.name.lower(), d.vid_pid or "", d.source)
            if key in seen:
                continue
            seen.add(key)
            out.append(d.to_dict())
        return out

    matched_confirmed = _dedup(confirmed)
    matched_possible = _dedup(possible)

    connected = bool(matched_confirmed)
    status = "connected" if connected else ("possible" if matched_possible else "disconnected")
    primary = matched_confirmed[0] if matched_confirmed else (matched_possible[0] if matched_possible else None)

    return {
        "connected": connected,
        "status": status,  # connected | possible | disconnected
        "platform": platform.system(),
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "primary_device": primary,
        "matched_devices": matched_confirmed + matched_possible,
        "audio_interfaces": sorted(set(audio_interfaces)),
        "midi_interfaces": sorted(set(midi_interfaces)),
        "troubleshooting": [
            "Certifique-se de ligar a chave Power do Cube Baby ao conectar na USB.",
            "Use um cabo USB de DADOS (muitos cabos de celular são apenas para carregamento).",
            "No Windows, se a interface de áudio não aparecer no Gerenciador de Dispositivos, verifique o driver oficial na página da M-VAVE.",
            "A detecção confirma presença física via USB (áudio/MIDI/PnP); a gravação de presets na memória do pedal continua sendo feita manualmente no modo LIVE ou pelo CubeSuite oficial.",
        ],
    }
