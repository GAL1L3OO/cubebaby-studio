# Inicializa Git e prepara o envio do CubeBaby Studio para o GitHub
param(
    [string]$RepoUrl = "https://github.com/GAL1L3OO/cubebaby-studio.git",
    [string]$CommitMessage = "chore: update CubeBaby Studio"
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

Write-Host "Executando testes unitarios antes do commit..." -ForegroundColor Cyan
python -m unittest discover -s tests -v
if ($LASTEXITCODE -ne 0) {
    Write-Host "Testes falharam. Corrija antes de publicar." -ForegroundColor Red
    exit 1
}

git status --short
git add -u
git commit -m $CommitMessage
git remote remove origin 2>$null
git remote add origin $RepoUrl
Write-Host "Enviando para $RepoUrl..." -ForegroundColor Cyan
git push -u origin main
