"""Cliente de Agente de IA Online (pure stdlib urllib) para geração de timbres da Cuvave Cube Baby.

Provedores suportados nativamente (sem dependências externas):
- Google Gemini API (padrão: gemini-2.5-flash)
- Groq Cloud (padrão: llama-3.3-70b-versatile, compatível com OpenAI)
- OpenAI API (padrão: gpt-4o-mini)
- OpenRouter / Qualquer endpoint OpenAI-compatible

A chave de API é armazenada apenas localmente em `data/ai_config.json` (ou via variáveis de ambiente
GEMINI_API_KEY / GROQ_API_KEY / OPENAI_API_KEY) e toda resposta JSON é validada rigorosamente
contra os limites físicos reais do Cuvave Cube Baby via CubeBabyPatch.
"""

from __future__ import annotations

import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional

from cubebaby_studio.engine.tone_engine import GuitarContext, ToneEngine
from cubebaby_studio.hardware import (
    CubeBabyPatch,
    IR_CAB_MODELS,
    PREAMP_MODELS,
    SIGNAL_CHAIN_ORDER,
    UNSUPPORTED_HARDWARE_FEATURES,
)
from cubebaby_studio.storage.security_utils import (
    atomic_write_text,
    protect_secret,
    read_limited_response,
    unprotect_secret,
    validate_outbound_url,
)

PROVIDER_PRESETS: Dict[str, Dict[str, Any]] = {
    "free_ai": {
        "label": "IA Online Gratuita (Sem API Key — Pollinations)",
        "default_model": "openai",
        "models": ["openai", "mistral", "llama"],
        "base_url": "https://text.pollinations.ai/openai",
        "env_var": "",
        "requires_key": False,
        "key_url": "",
    },
    "gemini": {
        "label": "Google Gemini (AI Studio)",
        "default_model": "gemini-3.5-flash-lite",
        "models": ["gemini-3.5-flash-lite", "gemini-2.5-flash-lite", "gemini-2.0-flash"],
        "base_url": "https://generativelanguage.googleapis.com/v1beta",
        "env_var": "GEMINI_API_KEY",
        "key_url": "https://aistudio.google.com/apikey",
    },
    "groq": {
        "label": "Groq Cloud (Ultra-rápido)",
        "default_model": "llama-3.3-70b-versatile",
        "models": ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
        "base_url": "https://api.groq.com/openai/v1",
        "env_var": "GROQ_API_KEY",
        "key_url": "https://console.groq.com/keys",
    },
    "openai": {
        "label": "OpenAI (ChatGPT API)",
        "default_model": "gpt-4o-mini",
        "models": ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4o"],
        "base_url": "https://api.openai.com/v1",
        "env_var": "OPENAI_API_KEY",
        "key_url": "https://platform.openai.com/api-keys",
    },
    "openrouter": {
        "label": "OpenRouter / Custom OpenAI-Compatible",
        "default_model": "google/gemini-2.0-flash-001",
        "models": ["google/gemini-2.0-flash-001", "openai/gpt-4o-mini", "meta-llama/llama-3.3-70b-instruct"],
        "base_url": "https://openrouter.ai/api/v1",
        "env_var": "OPENROUTER_API_KEY",
        "key_url": "https://openrouter.ai/keys",
    },
}


def _build_hardware_system_prompt() -> str:
    preamp_lines = "\n".join(
        f"  {slot}: {info['name']} ({info['category']}) — {info['character']}"
        for slot, info in PREAMP_MODELS.items()
    )
    ir_lines = "\n".join(
        f"  {slot}: {info['name']} [{info['cab_type']}] — {info['character']}"
        for slot, info in IR_CAB_MODELS.items()
    )
    return (
        "Você é um engenheiro de timbres especialista em guitarra elétrica e na pedaleira Cuvave / M-VAVE Cube Baby.\n"
        "REGRAS ABSOLUTAS DE HARDWARE:\n"
        "- Cadeia de sinal FIXA: Tuner -> PREAMP -> MOD -> DELAY -> REVERB -> IR CAB -> VOLUME.\n"
        "- O Cube Baby NÃO possui Compressor, Noise Gate, EQ de 3 bandas (apenas 1 knob TONE), Flanger, Wah ou pedal de Overdrive separado.\n"
        "- NUNCA invente controles inexistentes.\n"
        "- Se não tiver certeza sobre a gravação original da música, informe claramente no campo limitations_notice.\n\n"
        f"9 PREAMPS REAIS (type_slot 1..9):\n{preamp_lines}\n\n"
        f"9 SLOTS IR CAB REAIS (ir_cab_slot 1..9; 1=OFF):\n{ir_lines}\n\n"
        "CONTROLES NUMÉRICOS REAIS:\n"
        "- type_slot: inteiro 1..9\n"
        "- gain: inteiro 0..100\n"
        "- tone: inteiro 0..100\n"
        "- mod: inteiro 0..100 (0..43 = Chorus [menor = mais intenso], 44..56 = OFF, 57..100 = Phaser [maior = mais intenso])\n"
        "- delay_time: inteiro 0..100\n"
        "- delay_fb: inteiro 0..100\n"
        "- delay_mix: inteiro 0..100 (0 = desligado)\n"
        "- reverb: inteiro 0..100 (0 = desligado)\n"
        "- ir_cab_slot: inteiro 1..9 (1 = desligado)\n"
        "- volume: inteiro 0..100\n\n"
        "Responda EXCLUSIVAMENTE com um objeto JSON válido contendo estas chaves:\n"
        "{\n"
        '  "song_name": "string",\n'
        '  "artist": "string",\n'
        '  "section": "string",\n'
        '  "tone_type": "clean|crunch|overdrive|high_gain|lead_sustain",\n'
        '  "original_tuning": "string",\n'
        '  "original_rig": "string",\n'
        '  "analysis_summary": "string em pt-BR",\n'
        '  "recommended_guitar_setup": "string em pt-BR",\n'
        '  "dynamics_notes": "string em pt-BR",\n'
        '  "clarification_question": "string ou null",\n'
        '  "limitations_notice": "string ou null",\n'
        '  "hardware_compensations": [{"feature": "string", "limitation": "string", "strategy": "string"}],\n'
        '  "patch": {"type_slot": 1, "gain": 50, "tone": 50, "mod": 50, "delay_time": 45, "delay_fb": 30, "delay_mix": 0, "reverb": 25, "ir_cab_slot": 3, "volume": 72}\n'
        "}"
    )


def _mask_key(key: str) -> str:
    k = (key or "").strip()
    if len(k) <= 8:
        return "****" if k else ""
    return f"{k[:4]}...{k[-4:]}"


class CloudAIClient:
    """Agente de IA Online com suporte a Gemini, Groq, OpenAI e OpenRouter + configuração local segura."""

    def __init__(self, config_path: Optional[Path] = None, timeout_sec: float = 45.0) -> None:
        default_root = Path(sys.executable).resolve().parent if getattr(sys, "frozen", False) else Path(__file__).resolve().parent.parent.parent
        self.config_path = config_path or (default_root / "data" / "ai_config.json")
        self.timeout_sec = timeout_sec
        self._lock = threading.Lock()
        self._config = self._load_config()

    def _load_config(self) -> Dict[str, str]:
        default_provider = "free_ai"
        cfg = {
            "provider": default_provider,
            "model": PROVIDER_PRESETS[default_provider]["default_model"],
            "base_url": PROVIDER_PRESETS[default_provider]["base_url"],
            "api_key": "",
        }
        if self.config_path.is_file():
            try:
                saved = json.loads(self.config_path.read_text(encoding="utf-8"))
                if isinstance(saved, dict):
                    for k in ("provider", "model", "base_url"):
                        if saved.get(k) is not None:
                            cfg[k] = str(saved[k]).strip()
                    if saved.get("api_key") is not None:
                        cfg["api_key"] = unprotect_secret(str(saved["api_key"]))
            except Exception:
                pass
        if cfg["provider"] not in PROVIDER_PRESETS:
            cfg["provider"] = default_provider
        return cfg

    def _resolve_api_key(self) -> str:
        if self._config.get("api_key"):
            return self._config["api_key"]
        preset = PROVIDER_PRESETS.get(self._config["provider"], PROVIDER_PRESETS["gemini"])
        env_name = preset.get("env_var", "")
        return os.environ.get(env_name, "").strip() if env_name else ""

    def get_public_config(self) -> Dict[str, Any]:
        """Retorna configuração atual sem expor a API key completa."""
        key = self._resolve_api_key()
        provider = self._config["provider"]
        preset_requires_key = bool(PROVIDER_PRESETS[provider].get("requires_key", True))
        return {
            "requires_key": preset_requires_key,
            "configured": True if not preset_requires_key else bool(key),
            "provider": provider,
            "provider_label": PROVIDER_PRESETS[provider]["label"],
            "model": self._config["model"] or PROVIDER_PRESETS[provider]["default_model"],
            "base_url": self._config["base_url"] or PROVIDER_PRESETS[provider]["base_url"],
            "api_key_masked": _mask_key(key),
            "providers": PROVIDER_PRESETS,
        }

    def save_config(
        self,
        provider: str,
        model: Optional[str] = None,
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
    ) -> Dict[str, Any]:
        prov = (provider or "free_ai").strip().lower()
        if prov not in PROVIDER_PRESETS:
            raise ValueError(f"Provedor inválido: {prov}. Use: {', '.join(PROVIDER_PRESETS.keys())}")
        preset = PROVIDER_PRESETS[prov]
        resolved_base = (base_url or "").strip().rstrip("/") or preset["base_url"]
        validate_outbound_url(resolved_base, allow_localhost=(prov == "openrouter"))
        with self._lock:
            plain_key = self._config.get("api_key", "") if api_key is None else api_key.strip()
            new_cfg = {
                "provider": prov,
                "model": (model or "").strip() or preset["default_model"],
                "base_url": resolved_base,
                "api_key": plain_key,
            }
            disk_cfg = dict(new_cfg)
            disk_cfg["api_key"] = protect_secret(plain_key)
            self._config = new_cfg
            atomic_write_text(self.config_path, json.dumps(disk_cfg, ensure_ascii=False, indent=2), private=True)
        return self.get_public_config()

    @staticmethod
    def parse_structured_response(raw_text: str) -> Dict[str, Any]:
        cleaned = raw_text.strip()
        if cleaned.startswith("```"):
            cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
            cleaned = re.sub(r"\s*```$", "", cleaned)
        match = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
        if not match:
            raise ValueError("Resposta da IA online não contém um objeto JSON válido.")
        parsed = json.loads(match.group(0))
        if not isinstance(parsed, dict) or "patch" not in parsed:
            raise ValueError("JSON retornado pela IA online não contém o bloco obrigatório 'patch'.")
        return parsed

    def _call_gemini(self, system_prompt: str, user_prompt: str, api_key: str, model: str, base_url: str) -> str:
        safe_base = validate_outbound_url(base_url.rstrip("/"), allow_localhost=False)
        url = f"{safe_base}/models/{urllib.parse.quote(model)}:generateContent"
        payload = {
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {
                "temperature": 0.25,
                "responseMimeType": "application/json",
            },
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": api_key,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_sec) as resp:
                data = json.loads(read_limited_response(resp).decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="ignore")[:300]
            raise ConnectionError(f"Erro HTTP {exc.code} na API Gemini: {detail}") from exc
        except urllib.error.URLError as exc:
            raise ConnectionError(f"Falha de rede ao acessar API Gemini: {exc}") from exc

        candidates = data.get("candidates") or []
        if not candidates:
            raise RuntimeError("A API Gemini retornou resposta vazia.")
        parts = candidates[0].get("content", {}).get("parts") or []
        return "".join(str(p.get("text") or "") for p in parts)

    def _call_openai_compatible(self, system_prompt: str, user_prompt: str, api_key: str, model: str, base_url: str) -> str:
        clean_base = validate_outbound_url(base_url.rstrip("/"), allow_localhost=(self._config.get("provider") == "openrouter"))
        url = clean_base if clean_base.endswith("/openai") else f"{clean_base}/chat/completions"
        payload = {
            "model": model,
            "temperature": 0.25,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        headers = {
            "Content-Type": "application/json",
            "User-Agent": "CubeBabyStudio/1.0",
        }
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_sec) as resp:
                data = json.loads(read_limited_response(resp).decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="ignore")[:300]
            raise ConnectionError(f"Erro HTTP {exc.code} na API ({model}): {detail}") from exc
        except urllib.error.URLError as exc:
            raise ConnectionError(f"Falha de rede ao acessar API online: {exc}") from exc

        choices = data.get("choices") or []
        if not choices:
            raise RuntimeError("API online retornou resposta sem escolhas.")
        return str(choices[0].get("message", {}).get("content") or "")

    def test_connection(self) -> Dict[str, Any]:
        """Executa uma chamada mínima para validar a API key e o modelo configurado."""
        provider = self._config["provider"]
        requires_key = bool(PROVIDER_PRESETS[provider].get("requires_key", True))
        key = self._resolve_api_key()
        if requires_key and not key:
            return {"ok": False, "error": "Nenhuma API key configurada. Cole sua chave do Gemini, Groq ou OpenAI."}
        model = self._config["model"] or PROVIDER_PRESETS[provider]["default_model"]
        base_url = self._config["base_url"] or PROVIDER_PRESETS[provider]["base_url"]
        t0 = time.monotonic()
        try:
            if provider == "gemini":
                text = self._call_gemini('Responda apenas {"status":"ok"}', "ping", key, model, base_url)
            else:
                text = self._call_openai_compatible('Responda apenas {"status":"ok"}', "ping", key, model, base_url)
            ms = round((time.monotonic() - t0) * 1000)
            return {"ok": True, "provider": provider, "model": model, "latency_ms": ms, "sample": text[:80]}
        except Exception as exc:
            return {"ok": False, "provider": provider, "model": model, "error": str(exc)}

    def generate_preset(
        self,
        user_query: str,
        guitar_context: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Consulta o Agente de IA Online e valida 100% dos controles contra o hardware da Cube Baby."""
        provider = self._config["provider"]
        requires_key = bool(PROVIDER_PRESETS[provider].get("requires_key", True))
        api_key = self._resolve_api_key()
        if requires_key and not api_key:
            raise ConnectionError(
                "Agente de IA Online sem API Key configurada. Clique em 'IA Online' no topo para configurar Gemini, Groq ou OpenAI."
            )

        model = self._config["model"] or PROVIDER_PRESETS[provider]["default_model"]
        base_url = self._config["base_url"] or PROVIDER_PRESETS[provider]["base_url"]
        guitar = GuitarContext.from_dict(guitar_context)

        user_prompt = (
            f"Pedido do guitarrista: {user_query}\n"
            f"Equipamento informado pelo usuário:\n"
            f"- Guitarra: {guitar.guitar_model}\n"
            f"- Captador: {guitar.pickup_type}\n"
            f"- Posição do seletor: {guitar.pickup_position}\n"
            f"- Afinação atual: {guitar.tuning}\n"
            "Gere o JSON completo do timbre otimizado e 100% compatível com o Cuvave Cube Baby."
        )
        system_prompt = _build_hardware_system_prompt()

        if provider == "gemini":
            raw_content = self._call_gemini(system_prompt, user_prompt, api_key, model, base_url)
        else:
            raw_content = self._call_openai_compatible(system_prompt, user_prompt, api_key, model, base_url)

        parsed = self.parse_structured_response(raw_content)
        patch = CubeBabyPatch.from_dict(parsed.get("patch", {})).validate()
        valid_tone_types = {"clean", "crunch", "overdrive", "high_gain", "lead_sustain"}
        tone_type = str(parsed.get("tone_type", "overdrive")).lower()
        if tone_type not in valid_tone_types:
            tone_type = "overdrive"

        compensations = parsed.get("hardware_compensations")
        if not isinstance(compensations, list) or not compensations:
            compensations = [
                {
                    "feature": UNSUPPORTED_HARDWARE_FEATURES["eq_3_band"]["label"],
                    "limitation": UNSUPPORTED_HARDWARE_FEATURES["eq_3_band"]["status"],
                    "strategy": UNSUPPORTED_HARDWARE_FEATURES["eq_3_band"]["compensation"],
                }
            ]

        return {
            "matched_catalog": True,
            "engine_source": f"cloud_ai:{provider}/{model}",
            "song_name": str(parsed.get("song_name") or user_query[:80]),
            "artist": str(parsed.get("artist") or "Identificado pela IA Online"),
            "section": str(parsed.get("section") or "Geral"),
            "tone_type": tone_type,
            "original_tuning": str(parsed.get("original_tuning") or guitar.tuning),
            "original_rig": str(parsed.get("original_rig") or f"Analisado pela IA Online ({provider}/{model})."),
            "analysis_summary": str(parsed.get("analysis_summary") or "Configuração gerada pelo agente de IA online."),
            "recommended_guitar_setup": str(parsed.get("recommended_guitar_setup") or "Ajuste volume e tone da guitarra conforme dinâmica."),
            "dynamics_notes": str(parsed.get("dynamics_notes") or "Controle a saturação pela intensidade da palhetada."),
            "guitar_context": guitar.to_dict(),
            "guitar_adjustments": [
                f"Configuração gerada pela IA Online considerando {guitar.guitar_model} ({guitar.pickup_type}, posição {guitar.pickup_position}, afinação {guitar.tuning})."
            ],
            "hardware_compensations": compensations,
            "signal_chain": SIGNAL_CHAIN_ORDER,
            "patch": patch.to_dict(),
            "physical_instructions": patch.generate_physical_instructions(target_slot="A"),
            "clarification_question": parsed.get("clarification_question"),
            "limitations_notice": parsed.get("limitations_notice"),
        }

    def generate_with_fallback(
        self,
        user_query: str,
        guitar_context: Optional[Dict[str, Any]] = None,
        mode: str = "auto",
        offline_engine: Optional[ToneEngine] = None,
    ) -> Dict[str, Any]:
        """Orquestra geração entre Agente de IA Online e Motor Determinístico Offline."""
        engine = offline_engine or ToneEngine()
        selected_mode = (mode or "auto").lower()

        if selected_mode == "offline":
            return engine.generate(user_query, guitar_context)

        if selected_mode == "cloud":
            return self.generate_preset(user_query, guitar_context)

        # Modo 'auto': se existir API key configurada e a música não estiver no catálogo curado, usa IA Online;
        # se estiver no catálogo curado, usa instantaneamente (a menos que usuário escolha modo 'cloud').
        if engine.match_curated_profile(user_query) is not None:
            return engine.generate(user_query, guitar_context)

        try:
            return self.generate_preset(user_query, guitar_context)
        except Exception as exc:
            fallback = engine.generate(user_query, guitar_context)
            fallback["ai_fallback_reason"] = str(exc)
            return fallback

    def chat_with_engineer(
        self,
        messages: List[Dict[str, str]],
        guitar_context: Optional[Dict[str, Any]] = None,
        current_patch: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Chat conversacional contínuo com o engenheiro de timbres (Gemini / Groq / OpenAI)."""
        provider = self._config["provider"]
        requires_key = bool(PROVIDER_PRESETS[provider].get("requires_key", True))
        api_key = self._resolve_api_key()
        if requires_key and not api_key:
            raise ConnectionError(
                "Configure sua API Key no botão 'IA Online' no topo (ou selecione IA Online Gratuita Sem Chave)."
            )
        model = self._config["model"] or PROVIDER_PRESETS[provider]["default_model"]
        base_url = self._config["base_url"] or PROVIDER_PRESETS[provider]["base_url"]
        guitar = GuitarContext.from_dict(guitar_context)

        system_prompt = (
            "Você é um engenheiro de guitarra e especialista na pedaleira Cuvave / M-VAVE Cube Baby conversando "
            "diretamente com o guitarrista em português do Brasil.\n"
            "Ajude com dicas práticas de equalização, escolha de captador, dinâmica, combinação de IR Cab + Preamp "
            "e ajuste de timbres.\n"
            "Respeite estritamente o hardware real do Cube Baby (9 preamps 1..9, 9 IRs 1..9, 10 knobs, sem compressor/noise gate/EQ 3 bandas).\n"
            "Responda SEMPRE em JSON válido com exatamente estas 2 chaves:\n"
            "{\n"
            '  "reply": "sua resposta conversacional clara e direta em pt-BR",\n'
            '  "suggested_patch": null OU {"type_slot": 1..9, "gain": 0..100, "tone": 0..100, "mod": 0..100, "delay_time": 0..100, "delay_fb": 0..100, "delay_mix": 0..100, "reverb": 0..100, "ir_cab_slot": 1..9, "volume": 0..100}\n'
            "}\n"
            "Preencha suggested_patch sempre que sugerir um ajuste concreto de timbre; caso seja apenas uma dúvida teórica, use null."
        )

        history_lines = []
        for msg in (messages or [])[-10:]:
            role = "Guitarrista" if msg.get("role") == "user" else "Engenheiro"
            history_lines.append(f"{role}: {str(msg.get('content') or '').strip()}")

        patch_summary = json.dumps(current_patch, ensure_ascii=False) if current_patch else "não informado"
        user_prompt = (
            f"Equipamento atual: {guitar.guitar_model} ({guitar.pickup_type}, seletor: {guitar.pickup_position}, afinação: {guitar.tuning}).\n"
            f"Estado atual da Cube Baby virtual: {patch_summary}\n\n"
            "Histórico da conversa:\n" + "\n".join(history_lines)
        )

        if provider == "gemini":
            raw_content = self._call_gemini(system_prompt, user_prompt, api_key, model, base_url)
        else:
            raw_content = self._call_openai_compatible(system_prompt, user_prompt, api_key, model, base_url)

        cleaned = raw_content.strip()
        if cleaned.startswith("```"):
            cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
            cleaned = re.sub(r"\s*```$", "", cleaned)

        reply_text = cleaned
        suggested_patch = None
        try:
            match = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
            if match:
                parsed = json.loads(match.group(0))
                if isinstance(parsed, dict):
                    reply_text = str(parsed.get("reply") or cleaned)
                    if isinstance(parsed.get("suggested_patch"), dict):
                        suggested_patch = CubeBabyPatch.from_dict(parsed["suggested_patch"]).to_dict()
        except Exception:
            pass

        return {
            "ok": True,
            "provider": provider,
            "model": model,
            "reply": reply_text,
            "suggested_patch": suggested_patch,
        }
