"""Utilitários de segurança, privacidade e escrita atômica (pure stdlib).

Inclui:
- Validação anti-SSRF para URLs externas (bloqueia file://, loopback, redes privadas e link-local).
- Leitura limitada de respostas HTTP para evitar exaustão de memória.
- Proteção de segredos em disco via Windows DPAPI (CryptProtectData / CryptUnprotectData).
- Escrita atômica de arquivos JSON/texto com permissão restrita em sistemas POSIX.
- Sanitização de nomes de arquivo para cabeçalhos Content-Disposition.
"""

from __future__ import annotations

import base64
import ctypes
import ipaddress
import os
import platform
import re
import socket
import tempfile
import urllib.parse
from pathlib import Path
from typing import Any

DPAPI_PREFIX = "dpapi:"
_LOCALHOST_NAMES = {"localhost", "127.0.0.1", "::1"}


def _is_blocked_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return bool(
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def validate_outbound_url(url: str, *, allow_localhost: bool = False) -> str:
    """Valida URL de saída contra SSRF e esquemas perigosos (como file://).

    Por padrão exige https:// e bloqueia IPs privados, loopback e link-local.
    Se `allow_localhost=True`, permite http:// apenas para localhost/127.0.0.1/::1
    (ex.: servidor Ollama local).
    """
    raw = (url or "").strip()
    if not raw:
        raise ValueError("URL vazia.")
    parsed = urllib.parse.urlparse(raw)
    scheme = (parsed.scheme or "").lower()
    host = (parsed.hostname or "").strip().lower()

    if not host:
        raise ValueError("URL sem host válido.")

    if allow_localhost and host in _LOCALHOST_NAMES:
        if scheme not in ("http", "https"):
            raise ValueError("Apenas esquemas http:// ou https:// são permitidos para localhost.")
        return raw

    if scheme != "https":
        raise ValueError("Apenas URLs HTTPS externas são permitidas por segurança.")

    # Primeiro verifica se o host já é um IP literal
    try:
        ip_literal = ipaddress.ip_address(host)
        if _is_blocked_ip(ip_literal):
            raise ValueError("Acesso a endereços IP privados ou locais bloqueado por segurança.")
        return raw
    except ValueError as exc:
        if "bloqueado" in str(exc):
            raise

    # Resolve DNS para impedir DNS rebinding / hostnames apontando para rede interna
    try:
        infos = socket.getaddrinfo(host, parsed.port or 443, type=socket.SOCK_STREAM)
    except OSError:
        # Se estiver offline ou DNS indisponível, deixa a chamada de rede reportar erro de conexão,
        # mas rejeita nomes óbvios locais (.local, .internal, localhost)
        if host in _LOCALHOST_NAMES or host.endswith((".local", ".internal", ".localhost")):
            raise ValueError("Host local/interno bloqueado por segurança.")
        return raw

    for info in infos:
        addr_str = info[4][0]
        try:
            ip_obj = ipaddress.ip_address(addr_str)
        except ValueError:
            continue
        if _is_blocked_ip(ip_obj):
            raise ValueError("Destino resolve para endereço privado/local e foi bloqueado por segurança.")

    return raw


def read_limited_response(resp: Any, max_bytes: int = 2 * 1024 * 1024) -> bytes:
    """Lê resposta HTTP garantindo limite máximo de bytes."""
    data = resp.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise ValueError(f"Resposta remota excedeu o limite máximo permitido ({max_bytes // (1024 * 1024)} MB).")
    return data


def sanitize_content_disposition_filename(filename: str, fallback: str = "download.bin") -> str:
    """Remove caracteres perigosos de nomes de arquivo usados em Content-Disposition."""
    base = Path(filename or fallback).name
    cleaned = re.sub(r'[\r\n"\\/:*?<>|\x00-\x1f]+', "_", base).strip(" ._")
    return cleaned or fallback


def atomic_write_text(path: Path, content: str, *, private: bool = False) -> None:
    """Grava texto de forma atômica (arquivo temporário + os.replace)."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        if private and platform.system() != "Windows":
            try:
                os.chmod(tmp_name, 0o600)
            except OSError:
                pass
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(content)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


# ==================== WINDOWS DPAPI SECRET PROTECTION ====================
class _DATA_BLOB(ctypes.Structure):
    _fields_ = [
        ("cbData", ctypes.c_uint32),
        ("pbData", ctypes.POINTER(ctypes.c_ubyte)),
    ]


def _dpapi_protect(plaintext: bytes) -> bytes:
    crypt32 = ctypes.windll.crypt32  # type: ignore[attr-defined]
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    buf = (ctypes.c_ubyte * len(plaintext)).from_buffer_copy(plaintext)
    blob_in = _DATA_BLOB(len(plaintext), buf)
    blob_out = _DATA_BLOB()
    # CRYPTPROTECT_UI_FORBIDDEN = 0x01
    if not crypt32.CryptProtectData(ctypes.byref(blob_in), None, None, None, None, 0x01, ctypes.byref(blob_out)):
        raise OSError("CryptProtectData falhou")
    try:
        return ctypes.string_at(blob_out.pbData, blob_out.cbData)
    finally:
        kernel32.LocalFree(blob_out.pbData)


def _dpapi_unprotect(ciphertext: bytes) -> bytes:
    crypt32 = ctypes.windll.crypt32  # type: ignore[attr-defined]
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    buf = (ctypes.c_ubyte * len(ciphertext)).from_buffer_copy(ciphertext)
    blob_in = _DATA_BLOB(len(ciphertext), buf)
    blob_out = _DATA_BLOB()
    if not crypt32.CryptUnprotectData(ctypes.byref(blob_in), None, None, None, None, 0x01, ctypes.byref(blob_out)):
        raise OSError("CryptUnprotectData falhou")
    try:
        return ctypes.string_at(blob_out.pbData, blob_out.cbData)
    finally:
        kernel32.LocalFree(blob_out.pbData)


def protect_secret(secret: str) -> str:
    """Criptografa segredo em disco com DPAPI no Windows; retorna vazio se vazio."""
    raw = (secret or "").strip()
    if not raw:
        return ""
    if raw.startswith(DPAPI_PREFIX):
        return raw
    if platform.system() == "Windows":
        try:
            enc = _dpapi_protect(raw.encode("utf-8"))
            return DPAPI_PREFIX + base64.b64encode(enc).decode("ascii")
        except Exception:
            return raw
    return raw


def unprotect_secret(stored: str) -> str:
    """Descriptografa segredo protegido com DPAPI (mantém compatibilidade com texto legado)."""
    raw = (stored or "").strip()
    if not raw:
        return ""
    if raw.startswith(DPAPI_PREFIX):
        if platform.system() != "Windows":
            return ""
        try:
            enc = base64.b64decode(raw[len(DPAPI_PREFIX):])
            return _dpapi_unprotect(enc).decode("utf-8")
        except Exception:
            return ""
    return raw
