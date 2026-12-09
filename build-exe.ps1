# Gera CubeBabyStudio.exe standalone no Windows via PyInstaller
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    Write-Host "Erro: Python nao encontrado no PATH." -ForegroundColor Red
    exit 1
}

Write-Host "Instalando/verificando PyInstaller..." -ForegroundColor Cyan
python -m pip install --upgrade pyinstaller

Write-Host "Compilando CubeBabyStudio.exe..." -ForegroundColor Cyan
python -m PyInstaller `
  --noconfirm `
  --clean `
  --onefile `
  --name "CubeBabyStudio" `
  --add-data "cubebaby_studio\ui;cubebaby_studio\ui" `
  main.py

Write-Host "Pronto! Executavel gerado em: $PSScriptRoot\dist\CubeBabyStudio.exe" -ForegroundColor Green
