# CubeBaby Studio — Simulador e Engenheiro de Timbres (Cuvave / M-VAVE Cube Baby)

Aplicativo desktop local especializado na pedaleira **Cuvave / M-VAVE Cube Baby (Guitarra Elétrica)**, combinando:

- **Simulador Visual Fiel ao Hardware:** 10 knobs reais (`TYPE`, `GAIN`, `TONE`, `MOD`, `TIME`, `FB`, `MIX`, `REVERB`, `IR CAB`, `VOLUME`), 3 footswitches (`C`, `B`, `A`), indicadores LED, leitura em posição de relógio (`7h`–`5h`) e cadeia de sinal fixa atualizada em tempo real.
- **Engenheiro de Timbres Conversacional:** analisa músicas, artistas e solos (incluindo *November Rain*, *Hotel California*, *Comfortably Numb*, *Still Loving You*, *Nothing Else Matters*, *Molchat Doma* e *Kino*), compensa automaticamente pelo tipo de captador, seletor e afinação, e explica como contornar limitações reais do Cube Baby.
- **Integração Local com Ollama:** detecta automaticamente seu servidor Ollama (`http://127.0.0.1:11434`, com preferência automática por modelos como `qwen3.5:9b`) e valida toda resposta JSON contra os limites reais do pedal.
- **Biblioteca Local SQLite:** salve, edite, duplique, filtre, importe e exporte presets em JSON sem depender de internet.

## Execução Rápida no Windows (PowerShell 5.1)

Extraia o arquivo `cubebaby-studio.zip`, entre na pasta do projeto e execute:

```powershell
Set-Location .\cubebaby-studio
python .\main.py
```

Ou use o inicializador incluso:

```powershell
.\start-windows.ps1
```

*(Opcional)* Para acessar também pelo celular na mesma rede Wi-Fi (libera escuta em `0.0.0.0`):

```powershell
python .\main.py --lan
```

*(Opcional)* Para janela desktop nativa dedicada via `pywebview`:

```powershell
pip install pywebview
python .\main.py
```

## Executar Testes Automatizados

```powershell
python -m unittest discover -s tests -v
```

## Documentação Técnica

- `docs/HARDWARE_AUDIT.md` — Levantamento auditado dos recursos reais e limitações do Cube Baby.
- `docs/ARCHITECTURE.md` — Arquitetura modular, fluxo de validação e API REST local.
