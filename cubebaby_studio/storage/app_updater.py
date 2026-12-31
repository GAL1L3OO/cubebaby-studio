"""Auto-atualizador do CubeBaby Studio via GitHub Releases (pure stdlib).

Suporta:
- Verificação da última Release em GAL1L3OO/cubebaby-studio (comparação semver).
- Atualização automática in-place do executável Windows (`CubeBabyStudio.exe`)
  com validação de cabeçalho PE (`MZ`), script temporário de troca atômica e reinício.
- Fallback seguro com `git pull --ff-only` quando executado a partir do código-fonte.
"""

from __future__ import annotations

import json
import os
import platform
import re
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from cubebaby_studio import __version__
from cubebaby_studio.storage.security_utils import read_limited_response, validate_outbound_url

GITHUB_REPO = "GAL1L3OO/cubebaby-studio"
GITHUB_LATEST_RELEASE_URL = f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest"
ALLOWED_DOWNLOAD_HOSTS = {
    "github.com",
    "api.github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "github-releases.githubusercontent.com",
}
MAX_EXE_BYTES = 150 * 1024 * 1024  # 150 MB


def parse_version(version_str: str) -> tuple[int, ...]:
    """Converte string semver ('v2.1.0', '2.1.0-beta', etc.) em tupla comparável."""
    cleaned = (version_str or "").strip().lstrip("vV")
    nums = [int(n) for n in re.findall(r"\d+", cleaned)[:4]]
    return tuple(nums) if nums else (0,)


def is_newer_version(latest: str, current: str) -> bool:
    """Retorna True se `latest` for estritamente maior que `current`."""
    l_tup = list(parse_version(latest))
    c_tup = list(parse_version(current))
    max_len = max(len(l_tup), len(c_tup))
    l_tup.extend([0] * (max_len - len(l_tup)))
    c_tup.extend([0] * (max_len - len(c_tup)))
    return tuple(l_tup) > tuple(c_tup)


def _validate_github_download_url(url: str) -> str:
    safe_url = validate_outbound_url(url, allow_localhost=False)
    host = (urllib.parse.urlparse(safe_url).hostname or "").lower()
    if host not in ALLOWED_DOWNLOAD_HOSTS and not host.endswith(".githubusercontent.com"):
        raise ValueError(f"Host de download não autorizado para atualização: {host}")
    return safe_url


def check_for_updates(current_version: str | None = None, timeout: float = 10.0) -> dict[str, Any]:
    """Consulta a última GitHub Release e informa se há atualização disponível."""
    curr = (current_version or __version__).strip().lstrip("vV")
    is_frozen = bool(getattr(sys, "frozen", False))
    install_mode = "windows_exe" if (is_frozen and platform.system() == "Windows") else "source"

    try:
        url = validate_outbound_url(GITHUB_LATEST_RELEASE_URL, allow_localhost=False)
        req = urllib.request.Request(
            url,
            headers={
                "Accept": "application/vnd.github+json",
                "User-Agent": f"CubeBaby-Studio/{curr}",
            },
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = read_limited_response(resp, max_bytes=2 * 1024 * 1024)
        data = json.loads(raw.decode("utf-8", errors="replace"))
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return {
                "ok": True,
                "current_version": curr,
                "latest_version": curr,
                "update_available": False,
                "is_frozen": is_frozen,
                "install_mode": install_mode,
                "message": "Nenhuma release publicada ainda no GitHub.",
            }
        return {
            "ok": False,
            "current_version": curr,
            "error": f"GitHub respondeu HTTP {exc.code} ao verificar atualizações.",
            "is_frozen": is_frozen,
            "install_mode": install_mode,
        }
    except Exception as exc:
        return {
            "ok": False,
            "current_version": curr,
            "error": f"Não foi possível verificar atualizações: {exc}",
            "is_frozen": is_frozen,
            "install_mode": install_mode,
        }

    tag_name = str(data.get("tag_name") or "").strip()
    latest = tag_name.lstrip("vV") or curr
    release_url = str(data.get("html_url") or f"https://github.com/{GITHUB_REPO}/releases").strip()
    release_notes = str(data.get("body") or "").strip()

    exe_asset = None
    for asset in data.get("assets") or []:
        name = str(asset.get("name") or "")
        if name.lower().endswith(".exe"):
            exe_asset = asset
            break

    return {
        "ok": True,
        "current_version": curr,
        "latest_version": latest,
        "tag_name": tag_name or f"v{latest}",
        "update_available": is_newer_version(latest, curr),
        "release_url": release_url,
        "release_notes": release_notes[:4000],
        "asset_name": str(exe_asset.get("name") or "") if exe_asset else "",
        "asset_url": str(exe_asset.get("browser_download_url") or "") if exe_asset else "",
        "asset_size": int(exe_asset.get("size") or 0) if exe_asset else 0,
        "is_frozen": is_frozen,
        "install_mode": install_mode,
    }


def _schedule_process_exit(delay_seconds: float = 0.8) -> None:
    def _exit_later() -> None:
        time.sleep(delay_seconds)
        os._exit(0)

    threading.Thread(target=_exit_later, daemon=True, name="cubebaby-updater-exit").start()


def _apply_windows_exe_update(asset_url: str, timeout: float = 90.0) -> dict[str, Any]:
    safe_url = _validate_github_download_url(asset_url)
    current_exe = Path(sys.executable).resolve()
    staged_exe = current_exe.with_name(current_exe.name + ".new")

    req = urllib.request.Request(
        safe_url,
        headers={"User-Agent": f"CubeBaby-Studio/{__version__}"},
    )
    total = 0
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            # Verifica URL final após redirecionamento do GitHub
            final_url = resp.geturl()
            _validate_github_download_url(final_url)
            with open(staged_exe, "wb") as out_fh:
                first_chunk = True
                while True:
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    if first_chunk:
                        first_chunk = False
                        if not chunk.startswith(b"MZ"):
                            raise ValueError("O arquivo baixado não é um executável Windows válido.")
                    total += len(chunk)
                    if total > MAX_EXE_BYTES:
                        raise ValueError("Executável excedeu o limite máximo permitido (150 MB).")
                    out_fh.write(chunk)
    except Exception as exc:
        try:
            if staged_exe.exists():
                staged_exe.unlink()
        except OSError:
            pass
        return {"ok": False, "error": f"Falha ao baixar atualização: {exc}"}

    if total < 1024 * 1024:
        try:
            staged_exe.unlink()
        except OSError:
            pass
        return {"ok": False, "error": "Arquivo baixado parece incompleto. Atualização cancelada."}

    pid = os.getpid()
    backup_exe = current_exe.with_name(current_exe.name + ".bak")
    cmd_path = Path(tempfile.gettempdir()) / f"cubebaby_update_{pid}.cmd"

    script = (
        "@echo off\r\n"
        "setlocal\r\n"
        f'set "TARGET={current_exe}"\r\n'
        f'set "STAGED={staged_exe}"\r\n'
        f'set "BACKUP={backup_exe}"\r\n'
        "set /a TRIES=0\r\n"
        ":WAIT_LOOP\r\n"
        f'tasklist /FI "PID eq {pid}" 2>nul | find "{pid}" >nul\r\n'
        "if not errorlevel 1 (\r\n"
        "  set /a TRIES+=1\r\n"
        "  if %TRIES% LSS 30 (\r\n"
        "    timeout /t 1 /nobreak >nul\r\n"
        "    goto WAIT_LOOP\r\n"
        "  )\r\n"
        ")\r\n"
        'if exist "%BACKUP%" del /f /q "%BACKUP%" >nul 2>&1\r\n'
        'move /y "%TARGET%" "%BACKUP%" >nul 2>&1\r\n'
        'move /y "%STAGED%" "%TARGET%" >nul 2>&1\r\n'
        'if errorlevel 1 (\r\n'
        '  if exist "%BACKUP%" move /y "%BACKUP%" "%TARGET%" >nul 2>&1\r\n'
        "  goto CLEANUP\r\n"
        ")\r\n"
        'if exist "%BACKUP%" del /f /q "%BACKUP%" >nul 2>&1\r\n'
        'start "" "%TARGET%"\r\n'
        ":CLEANUP\r\n"
        'del /f /q "%~f0" >nul 2>&1\r\n'
    )
    cmd_path.write_text(script, encoding="utf-8")

    creationflags = 0x00000008 | 0x00000200 | 0x08000000  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW
    subprocess.Popen(
        ["cmd.exe", "/c", str(cmd_path)],
        creationflags=creationflags,
        close_fds=True,
    )
    _schedule_process_exit(0.8)
    return {
        "ok": True,
        "restarting": True,
        "bytes_downloaded": total,
        "message": "Atualização baixada! O CubeBaby Studio vai reiniciar automaticamente na nova versão.",
    }


def _apply_source_git_update() -> dict[str, Any]:
    repo_root = Path(__file__).resolve().parents[2]
    if not (repo_root / ".git").exists():
        return {
            "ok": False,
            "error": "Instalação em modo código-fonte sem repositório Git. Baixe a nova versão pelo link da Release.",
        }
    try:
        proc = subprocess.run(
            ["git", "pull", "--ff-only", "origin", "main"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            timeout=30,
        )
        if proc.returncode != 0:
            detail = (proc.stderr or proc.stdout or "").strip()
            return {"ok": False, "error": f"git pull falhou: {detail[:300]}"}
        return {
            "ok": True,
            "restarting": False,
            "message": "Código-fonte atualizado via git pull! Reinicie o servidor Python para aplicar.",
            "output": (proc.stdout or "").strip()[:400],
        }
    except Exception as exc:
        return {"ok": False, "error": f"Não foi possível executar git pull: {exc}"}


def download_and_apply_update(asset_url: str | None = None) -> dict[str, Any]:
    """Baixa e aplica a atualização automaticamente (EXE no Windows ou git pull em modo fonte)."""
    is_frozen = bool(getattr(sys, "frozen", False))
    if is_frozen and platform.system() == "Windows":
        target_url = (asset_url or "").strip()
        if not target_url:
            info = check_for_updates()
            if not info.get("ok"):
                return info
            target_url = str(info.get("asset_url") or "")
        if not target_url:
            return {"ok": False, "error": "Nenhum executável (.exe) encontrado na última Release do GitHub."}
        return _apply_windows_exe_update(target_url)

    return _apply_source_git_update()
