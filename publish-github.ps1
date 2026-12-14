# Inicializa Git e prepara o envio do CubeBaby Studio para o GitHub
param(
    [string]$RepoUrl = "https://github.com/GAL1L3OO/cubebaby-studio.git"
)
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "Erro: Git nao encontrado no PATH." -ForegroundColor Red
    exit 1
}

if (-not (Test-Path ".git")) {
    git init
    git branch -M main
}
git add .
git commit -m "feat: CubeBaby Studio (USB-MIDI SysEx, AI Tone Engineer, DSP Rack, Tuner)"
git remote remove origin 2>$null
git remote add origin $RepoUrl
Write-Host "Enviando para $RepoUrl..." -ForegroundColor Cyan
git push -u origin main
