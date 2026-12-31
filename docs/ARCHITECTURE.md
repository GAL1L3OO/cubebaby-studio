# Arquitetura Técnica — CubeBaby Studio v2.2.0

## 1. Princípios de Design

- **Zero dependências obrigatórias no Desktop:** Python 3.10+ (stdlib) + SQLite em modo `WAL` + interface HTML/CSS/JS pura (sem Electron/Node em runtime).
- **Fidelidade estrita ao hardware:** toda saída (manual, heurística, comunidade ou IA) passa obrigatoriamente por `CubeBabyPatch.validate()`, respeitando os 9 preamps, 9 slots IR Cab e resoluções reais do Cuvave / M-VAVE Cube Baby.
- **Privacidade e Segurança por padrão:** servidor local restrito a `127.0.0.1` (modo `--lan` protegido por PIN de 6 dígitos + cookie `HttpOnly; SameSite=Strict`), proteção anti-SSRF, segredos criptografados com **Windows DPAPI** e **Modo 100% Offline** tanto no PC quanto no Android.
- **Protocolo USB-MIDI SysEx real:** comunicação validada bit a bit via **WinMM persistente** (Windows) e **USB-OTG / MidiManager** (Android).

```text
cubebaby-studio/
├── main.py                                    # Launcher desktop (127.0.0.1 padrão, --lan com PIN)
├── build-exe.ps1                              # Build PyInstaller -> dist/CubeBabyStudio.exe
├── cubebaby_studio/
│   ├── hardware/
│   │   ├── hardware_spec.py                   # Specs reais, 9 amps, 9 IRs, validação e relógio 7h-5h
│   │   ├── cubebaby_sysex.py                  # SysEx real + PersistentMidiOutSession WinMM (<5 ms)
│   │   ├── midi_probe.py                      # Enumeração WinMM + MIDI_IO_LOCK global
│   │   └── device_detector.py                 # Detecção USB (VID/PID 301A:5555)
│   ├── engine/
│   │   ├── tone_engine.py                     # Catálogo curado, heurísticas e compensação de guitarra
│   │   ├── community_presets.py               # Catálogo online (cube-baby-presets.vercel.app)
│   │   └── nam_translator.py                  # Tradutor .nam / TONE3000 -> Cube Baby
│   ├── ai/cloud_ai_client.py                  # Engenheiro de Timbres (Gemini, Groq, OpenAI, OpenRouter/Ollama, Gratuita)
│   ├── storage/
│   │   ├── preset_store.py                    # SQLite WAL: presets, Setlists (A+B+C), .cbbank, backups diários
│   │   ├── asset_store.py                     # Biblioteca de IRs .wav e pacotes
│   │   ├── recording_store.py                 # Gravações WAV
│   │   ├── security_utils.py                  # Anti-SSRF, DPAPI, escrita atômica, sanitização
│   │   └── app_updater.py                     # Auto-atualizador in-app via GitHub Releases
│   ├── server/app_server.py                   # API REST local + CSRF + ETag/gzip + arquivos estáticos
│   └── ui/                                    # Interface CB-01 Studio Series (index.html, styles.css, app.js, extensions.js)
├── android-app/                               # App Android nativo (Kotlin + WebView CB-01 + USB-OTG + AppUpdater)
├── tests/test_cubebaby_studio.py              # Testes unitários e integração HTTP
└── docs/                                      # Arquitetura, auditoria de hardware e release notes
```

## 2. Principais Endpoints REST Locais

| Método | Rota | Função |
| --- | --- | --- |
| `GET` | `/api/health` | Status, versão atual e estado do PIN LAN |
| `GET` | `/api/hardware` | Manifesto completo do Cube Baby e tabela de limitações |
| `GET` | `/api/hardware/detect?quick=1` | Detecção USB rápida (sem PowerShell) ou completa |
| `GET` | `/api/hardware/midi/read-presets` | Lê os 3 slots (A, B, C) da Flash da Cube Baby via SysEx |
| `POST` | `/api/hardware/midi/live-param` | Envia 1 knob/footswitch para RAM via sessão WinMM persistente |
| `POST` | `/api/hardware/midi/live-patch` | Envia patch completo para RAM em sessão única |
| `POST` | `/api/hardware/midi/write-preset` | Grava 1 slot na Flash com Read-Modify-Write + verificação |
| `POST` | `/api/hardware/midi/write-bank` | Grava os 3 slots (A+B+C) na Flash em 1 clique |
| `GET / POST / DELETE` | `/api/presets` | CRUD SQLite de presets + busca paginada + JSON import/export |
| `GET / POST / DELETE` | `/api/setlists` | CRUD de Setlists / Bancos de Show (A+B+C) + backup/restore `.cbbank` |
| `GET` | `/api/community/presets` | Busca presets reais na comunidade (`cube-baby-presets.vercel.app`) |
| `POST` | `/api/engineer/generate` | Engenheiro de Timbres (offline ou IA + sugestões da comunidade) |
| `GET / POST` | `/api/system/update-check`, `/api/system/update-apply` | Verificação e atualização automática via GitHub Releases |
