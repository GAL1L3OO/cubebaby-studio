"""Motor determinístico, construtor de pedaleira e ponte NAM para o Cuvave Cube Baby."""

from .nam_bridge import parse_nam_file, scan_windows_audio_plugins, translate_nam_to_cubebaby
from .pedalboard_builder import PEDALBOARD_BLOCKS, compile_custom_pedalboard, get_pedalboard_catalog
from .tone_engine import GuitarContext, ToneEngine, seed_default_presets

__all__ = [
    "GuitarContext",
    "PEDALBOARD_BLOCKS",
    "ToneEngine",
    "compile_custom_pedalboard",
    "get_pedalboard_catalog",
    "parse_nam_file",
    "scan_windows_audio_plugins",
    "seed_default_presets",
    "translate_nam_to_cubebaby",
]
