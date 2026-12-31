# CubeBaby Studio v2.2.0

Versão **2.2.0** do **CubeBaby Studio** para **Cuvave / M-VAVE Cube Baby (Guitarra)** — desktop Windows (`CubeBabyStudio.exe`) e Android USB-OTG (`APK`).

## Novidades da v2.2.0 (Pacote Pro Studio P0 + P1)

### Controle MIDI em Tempo Real (Estilo HX Edit / Boss Tone Studio)
- **Sessão WinMM MIDI OUT Persistente** (`PersistentMidiOutSession` em `cubebaby_sysex.py`): mantém a porta MIDI da Cube Baby aberta entre ajustes de knobs (com reconexão automática se o cabo for desconectado), derrubando a latência de envio em tempo real para **< 10 ms**.
- **Coalescing + Throttle de Knobs (35 ms)** no frontend: arrastar qualquer knob envia movimentos suaves sem enfileirar requisições HTTP e sempre garante o valor final exato ao soltar.

### Fluxo de Palco e Comparação (PC + Android)
- **Setlists / Bancos de Show (A + B + C) & Backup `.cbbank`**: salve combinações nomeadas dos 3 slots da Cube Baby no SQLite, grave o banco completo na Flash em **1 clique** e exporte/importe arquivos de backup `.cbbank`.
- **Comparador A/B Instantâneo** (PC e Android): alterne entre duas regulagens no pedal com 1 clique (`Comp: A / B` + `A→B`) para comparar IRs, amps ou níveis de ganho sem perder o timbre original.
- **MIDI Learn (Web MIDI)**: mapeie pedais controladores externos (como o **M-VAVE Chocolate**) via mensagens PC/CC para trocar Slots A/B/C, acionar Footswitches, alternar Comparação A/B ou ligar/desligar o Monitor PC.

### Motor de Áudio 48 kHz & Analisador de IRs
- **WebAudio travado em 48 kHz** (`latencyHint: "interactive", sampleRate: 48000`) casando com o USB Audio nativo da Cube Baby para evitar resampling no Windows.
- **Leitura de latência real (ms) e indicador de Clipping (`CLIP`)** em tempo real na barra do monitor.
- **Analisador FFT de Resposta de Frequência (60 Hz – 12 kHz)** para inspecionar visualmente qualquer arquivo IR `.wav` diretamente no IR Studio.

### Atualização Automática & Documentação
- **Auto-atualizador in-app** via GitHub Releases no Windows (baixa e substitui o `CubeBabyStudio.exe` automaticamente) e no Android (baixa e abre o instalador nativo via `FileProvider` sem perder presets).
- `docs/ARCHITECTURE.md` e `docs/HARDWARE_AUDIT.md` atualizados para a arquitetura v2.2.0.
