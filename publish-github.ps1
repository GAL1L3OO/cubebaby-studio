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

$repoUri = [Uri]$RepoUrl
$repoParts = $repoUri.AbsolutePath.Trim('/').Split('/')
if ($repoParts.Count -lt 2) {
    throw "RepoUrl invalida. Use o formato https://github.com/OWNER/REPO.git"
}
$repoOwner = $repoParts[0]
$repoName = $repoParts[1] -replace '\.git$', ''
$repoFullName = "$repoOwner/$repoName"

if (-not (Test-Path ".git")) {
    git init
    git branch -M main
}
git add .
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
    git commit -m "feat: CubeBaby Studio (USB-MIDI SysEx, AI Tone Engineer, DSP Rack, Tuner)"
}
$existingOrigin = git remote | Select-String '^origin$'
if ($existingOrigin) {
    git remote remove origin
}
git remote add origin $RepoUrl

$remoteCheckErrorAction = $ErrorActionPreference
$ErrorActionPreference = "Continue"
git ls-remote $RepoUrl *> $null
$remoteAvailable = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $remoteCheckErrorAction
if (-not $remoteAvailable) {
    $ghCommand = Get-Command gh -ErrorAction SilentlyContinue
    $ghPath = $null
    if (-not $ghCommand) {
        $ghCandidate = Join-Path ${env:ProgramFiles} "GitHub CLI\gh.exe"
        if (Test-Path $ghCandidate) {
            $ghPath = $ghCandidate
        }
    } else {
        $ghPath = $ghCommand.Source
    }
    if (-not $ghPath) {
        throw "Repositorio remoto nao existe e o GitHub CLI (gh) nao foi encontrado para cria-lo."
    }
    & $ghPath auth status
    if ($LASTEXITCODE -ne 0) {
        throw "Repositorio remoto nao existe e o GitHub CLI nao esta autenticado. Execute: gh auth login"
    }
    Write-Host "Criando repositorio GitHub $repoFullName..." -ForegroundColor Cyan
    & $ghPath repo create $repoFullName --public --description "CubeBaby Studio: USB-MIDI SysEx, gerador de IR, gravador WAV e rack DSP em Python + HTML/CSS/JS"
    if ($LASTEXITCODE -ne 0) {
        throw "Falha ao criar o repositorio GitHub $repoFullName."
    }
}

Write-Host "Enviando para $RepoUrl..." -ForegroundColor Cyan
git push -u origin main
