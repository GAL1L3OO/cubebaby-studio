# CubeBaby Studio - Inicializador PowerShell 5.1 (Windows)
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    Write-Host "Erro: Python 3.10+ nao encontrado no PATH." -ForegroundColor Red
    exit 1
}

Write-Host "Iniciando CubeBaby Studio..." -ForegroundColor Cyan
python .\main.py
