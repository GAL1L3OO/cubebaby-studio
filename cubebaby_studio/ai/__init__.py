"""Integração com Agente de IA Online (Google Gemini, Groq, OpenAI e OpenAI-compatible) para geração de presets."""

from .cloud_ai_client import CloudAIClient, PROVIDER_PRESETS

__all__ = ["CloudAIClient", "PROVIDER_PRESETS"]
