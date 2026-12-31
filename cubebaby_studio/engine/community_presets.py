"""Cliente da biblioteca pública de presets da comunidade (cube-baby-presets.vercel.app).

Descobre automaticamente o endpoint público de leitura diretamente a partir de
https://cube-baby-presets.vercel.app/pt/presets (sem chaves fixas no código) e
converte os valores físicos de cada knob (resolução nativa 3/4/5/7 bits) para
o formato CubeBabyPatch (0..100 / slots 1..9) do CubeBaby Studio.
"""

from __future__ import annotations

import json
import re
import threading
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

from cubebaby_studio.hardware import IR_CAB_MODELS, PREAMP_MODELS

COMMUNITY_SITE_URL = "https://cube-baby-presets.vercel.app/pt/presets"
COMMUNITY_ORIGIN = "https://cube-baby-presets.vercel.app"
USER_AGENT = "CubeBabyStudio/1.0"

_CACHE_LOCK = threading.Lock()
_DISCOVERED_BACKEND: Optional[Tuple[str, str]] = None  # (base_url, public_anon_key)


def _clamp(val: int, lo: int, hi: int) -> int:
    return max(lo, min(hi, int(val)))


def _scale(raw: Any, max_raw: int) -> int:
    try:
        v = float(raw)
    except (TypeError, ValueError):
        return 0
    if v <= 0:
        return 0
    return _clamp(round((v / max_raw) * 100.0), 0, 100)


def _http_get_text(url: str, timeout: int = 12) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def _discover_backend(timeout: int = 12) -> Tuple[str, str]:
    """Extrai dinamicamente a URL pública e anon key do bundle do site oficial."""
    global _DISCOVERED_BACKEND
    with _CACHE_LOCK:
        if _DISCOVERED_BACKEND is not None:
            return _DISCOVERED_BACKEND

    html = _http_get_text(COMMUNITY_SITE_URL, timeout=timeout)
    scripts = re.findall(r'<script[^>]+src="([^"]+\.js)"', html)
    pattern = re.compile(r'"(https://[a-z0-9-]+\.supabase\.co)"\s*,\s*"(eyJ[A-Za-z0-9_.-]+)"')

    for sc in scripts:
        if "/chunks/" not in sc:
            continue
        full_url = sc if sc.startswith("http") else f"{COMMUNITY_ORIGIN}{sc}"
        try:
            js_text = _http_get_text(full_url, timeout=timeout)
        except Exception:
            continue
        match = pattern.search(js_text)
        if match:
            pair = (match.group(1), match.group(2))
            with _CACHE_LOCK:
                _DISCOVERED_BACKEND = pair
            return pair

    raise RuntimeError(
        "Não foi possível localizar o catálogo público em cube-baby-presets.vercel.app. "
        "Verifique sua conexão com a internet."
    )


def convert_site_knobs_to_patch(knobs: Dict[str, Any]) -> Dict[str, Any]:
    """Converte knobs_values do cube-baby-presets.vercel.app para CubeBabyPatch."""
    if not isinstance(knobs, dict):
        knobs = {}
    raw_type = int(knobs.get("type", 0) or 0)
    raw_ir = int(knobs.get("ir_cab", 0) or 0)
    raw_mod = int(knobs.get("mod", 7) if knobs.get("mod") is not None else 7)

    type_slot = _clamp(raw_type + 1, 1, 9)
    ir_cab_slot = _clamp(raw_ir + 1, 1, 9)
    mod_pct = 50 if raw_mod == 7 else _scale(raw_mod, 15)

    gain_pct = _scale(knobs.get("gain", 0), 7)
    tone_pct = _scale(knobs.get("tone", 7), 15)
    reverb_pct = _scale(knobs.get("reverb", 0), 15)
    delay_time_pct = _scale(knobs.get("time", 0), 31)
    delay_fb_pct = _scale(knobs.get("fb", 0), 127)
    delay_mix_pct = _scale(knobs.get("mix", 0), 127)
    volume_pct = _scale(knobs.get("volume", 85), 127)

    return {
        "type_slot": type_slot,
        "gain": gain_pct,
        "tone": tone_pct,
        "mod": mod_pct,
        "delay_time": delay_time_pct,
        "delay_fb": delay_fb_pct,
        "delay_mix": delay_mix_pct,
        "reverb": reverb_pct,
        "ir_cab_slot": ir_cab_slot,
        "volume": volume_pct,
        "footswitch_a_reverb_ir": True,
        "footswitch_b_mod_delay": bool(delay_mix_pct > 5 or abs(mod_pct - 50) > 6),
        "footswitch_c_preamp": True,
    }


def _infer_tone_type(name: str, desc: str, patch: Dict[str, Any]) -> str:
    txt = f"{name} {desc}".lower()
    if any(k in txt for k in ("solo", "lead", "shred")):
        return "lead_sustain"
    if any(k in txt for k in ("metal", "heavy", "high gain", "dist", "thrash", "djent")):
        return "high_gain"
    if any(k in txt for k in ("clean", "limpo", "jazz", "funk", "acoustic", "violao")):
        return "clean"
    if any(k in txt for k in ("crunch", "blues", "acdc", "ac/dc")):
        return "crunch"
    if patch.get("type_slot", 1) <= 2 and patch.get("gain", 0) < 40:
        return "clean"
    if patch.get("type_slot", 1) >= 7:
        return "high_gain"
    return "overdrive"


def search_community_presets(
    query: str = "",
    sort: str = "popular",
    page: int = 1,
    limit: int = 24,
    model_id: str = "cube-baby",
    timeout: int = 12,
) -> Dict[str, Any]:
    """Pesquisa presets ao vivo no catálogo cube-baby-presets.vercel.app."""
    base_url, anon_key = _discover_backend(timeout=timeout)
    page = max(1, int(page or 1))
    limit = max(1, min(50, int(limit or 24)))
    offset = (page - 1) * limit

    params: List[tuple[str, str]] = [
        ("select", "id,created_at,name,description,knobs_values,model_id,custom_ir,vote_up_count,vote_down_count,vote_score,user:user_id(username)"),
        ("limit", str(limit)),
        ("offset", str(offset)),
    ]
    if model_id and model_id != "all":
        params.append(("model_id", f"eq.{model_id}"))

    clean_q = (query or "").strip()
    if clean_q:
        safe_q = clean_q.replace(",", " ").replace("(", " ").replace(")", " ").replace("*", " ").strip()
        if safe_q:
            params.append(("or", f"(name.ilike.*{safe_q}*,description.ilike.*{safe_q}*)"))

    if sort == "recent":
        params.append(("order", "created_at.desc"))
    else:
        params.append(("order", "vote_score.desc,created_at.desc"))

    url = f"{base_url}/rest/v1/presets?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(
        url,
        headers={
            "apikey": anon_key,
            "Authorization": f"Bearer {anon_key}",
            "Accept": "application/json",
            "Prefer": "count=exact",
            "User-Agent": USER_AGENT,
        },
    )

    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw_body = resp.read().decode("utf-8", errors="replace")
        content_range = resp.headers.get("Content-Range", "")
        rows = json.loads(raw_body)

    total = len(rows)
    if "/" in content_range:
        try:
            total = int(content_range.split("/")[-1])
        except ValueError:
            pass

    presets: List[Dict[str, Any]] = []
    for row in rows if isinstance(rows, list) else []:
        patch = convert_site_knobs_to_patch(row.get("knobs_values") or {})
        user_obj = row.get("user")
        if isinstance(user_obj, list):
            user_obj = user_obj[0] if user_obj else {}
        author = (user_obj or {}).get("username") or "Comunidade"
        name = str(row.get("name") or f"Preset #{row.get('id')}").strip()
        desc = str(row.get("description") or "").strip()
        preamp_info = PREAMP_MODELS.get(patch["type_slot"])
        ir_info = IR_CAB_MODELS.get(patch["ir_cab_slot"])
        preamp_name = preamp_info.get("name") if isinstance(preamp_info, dict) else getattr(preamp_info, "name", "")
        ir_name = ir_info.get("name") if isinstance(ir_info, dict) else getattr(ir_info, "name", "")
        presets.append(
            {
                "id": row.get("id"),
                "name": name,
                "description": desc,
                "author": author,
                "model_id": row.get("model_id") or "cube-baby",
                "created_at": row.get("created_at") or "",
                "vote_score": int(row.get("vote_score") or 0),
                "vote_up": int(row.get("vote_up_count") or 0),
                "custom_ir": row.get("custom_ir"),
                "tone_type": _infer_tone_type(name, desc, patch),
                "mapped_preamp": f"{patch['type_slot']:02d} {preamp_name}" if preamp_name else f"Slot {patch['type_slot']}",
                "mapped_ir": f"{patch['ir_cab_slot']:02d} {ir_name}" if ir_name else f"Slot {patch['ir_cab_slot']}",
                "patch": patch,
                "source_url": COMMUNITY_SITE_URL,
            }
        )

    return {
        "source": COMMUNITY_SITE_URL,
        "query": clean_q,
        "sort": sort,
        "page": page,
        "limit": limit,
        "total": total,
        "presets": presets,
    }
