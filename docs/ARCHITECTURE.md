# Arquitetura Técnica — Project CubeBaby Studio

## 1. Princípios de Design

- **100% offline para operação e gerenciamento:** zero dependências externas obrigatórias; funciona apenas com Python 3.10+ (stdlib).
- **Fidelidade estrita ao hardware:** toda saída (manual, heurística ou gerada via Ollama) passa obrigatoriamente por `CubeBabyPatch.validate()`, impossibilitando controles ou slots inexistentes no Cube Baby.
- **Baixo consumo de recursos:** servidor HTTP local leve (`ThreadingHTTPServer`) + SQLite local + interface HTML/CSS/JS pura sem frameworks pesados.
- **Separação modular em camadas:**

```text
cubebaby-studio/
├── main.py                              # Launcher desktop (pywebview ou Edge/Chrome --app)
├── start-windows.ps1                    # Inicializador PowerShell 5.1
├── cubebaby_studio/
│   ├── hardware/hardware_spec.py        # Camada de Hardware: specs reais, 9 amps, 9 IRs, validação e relógio 7h-5h
│   ├── engine/tone_engine.py            # Camada de Engenharia: catálogo curado, heurísticas e compensação de guitarra
│   ├── ai/ollama_client.py              # Camada de IA Local: integração REST Ollama (http://127.0.0.1:11434) + fallback
│   ├── storage/preset_store.py          # Camada de Persistência: SQLite local + JSON Import/Export
│   ├── server/app_server.py             # Camada de API REST local + arquivos estáticos
│   └── ui/                              # Camada Visual Pro-Audio Dark Theme (index.html, styles.css, app.js)
├── tests/test_cubebaby_studio.py        # Testes unitários e de integração HTTP
└── docs/
    ├── HARDWARE_AUDIT.md
    └── ARCHITECTURE.md
```

## 2. Fluxo de Decisão do Engenheiro de Timbres

1. **Entrada:** Texto livre do usuário (música/artista/trecho) + `GuitarContext` (modelo da guitarra, tipo de captador, posição do seletor, afinação).
2. **Roteamento (`mode`):**
   - `auto`: verifica primeiro o catálogo curado auditado (resposta instantânea e determinística); se a música não estiver catalogada, tenta o **Ollama Local** (ex.: `qwen3.5:9b`); se o Ollama estiver offline, aplica o motor heurístico determinístico com aviso explícito de limitação.
   - `offline`: usa exclusivamente o motor determinístico local.
   - `ollama`: envia prompt de sistema rígido com os 9 amps, 9 IRs e limitações reais ao Ollama local em modo JSON.
3. **Validação e Compensação:** todo patch é validado em `CubeBabyPatch`, recebe ajustes determinísticos por captador/seletor/afinação e gera instruções passo a passo para programação física no modo `LIVE`.

## 3. Endpoints REST Locais

| Método | Rota | Função |
| --- | --- | --- |
| `GET` | `/api/hardware` | Manifesto completo do Cube Baby e tabela de limitações |
| `GET` | `/api/ollama/status` | Verifica Ollama local e lista modelos instalados |
| `POST` | `/api/engineer/generate` | Gera análise, patch validado e instruções físicas |
| `POST` | `/api/patch/instructions` | Recalcula instruções físicas em tempo real para o estado da pedaleira |
| `GET` | `/api/presets` | Lista/filtra presets salvos no SQLite |
| `POST` | `/api/presets` | Cria novo preset |
| `PUT` | `/api/presets/<id>` | Atualiza preset existente |
| `POST` | `/api/presets/<id>/duplicate` | Duplica preset |
| `DELETE` | `/api/presets/<id>` | Remove preset |
| `GET` | `/api/presets/export` | Exporta biblioteca ou preset individual em JSON |
| `POST` | `/api/presets/import` | Importa presets de arquivo JSON validado |
