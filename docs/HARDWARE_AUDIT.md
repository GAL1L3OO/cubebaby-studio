# Auditoria Técnica do Hardware — Cuvave / M-VAVE Cube Baby (Guitarra Elétrica)

## 1. Identificação da Versão Auditada

- **Modelo:** M-VAVE / Cuvave Cube Baby — Versão **Guitarra Elétrica (Edição Preta)**.
- **Aviso sobre variantes:** A M-VAVE comercializa também o *Cube Baby Bass* (baixo) e o *Cube Baby AC* (violão), cujos preamps e IRs são distintos. Este software modela exclusivamente a versão para guitarra elétrica.
- **Áudio digital:** 48 kHz / 24-bit, bateria interna de 780 mAh (~6h de uso, recarga 5V/2A), 161 × 57 × 17,5 mm, 260 g.
- **Interface física:** Sem tela e sem botões de menu. Feedback visual por LEDs nos knobs e nos 3 footswitches (`C`, `B`, `A`).

## 2. Cadeia de Sinal Fixa (Não Reordenável)

```text
IN (1/4" Mono) → TUNER → PREAMP (TYPE/GAIN/TONE) → MOD (Chorus OU Phaser) → DELAY (TIME/FB/MIX) → REVERB → IR CAB → VOLUME → OUT / Fone / Phone Rec / USB Audio
```

## 3. Controles Reais Documentados (10 Knobs + 3 Footswitches)

### Grupo C — PREAMP
- `TYPE`: 9 posições discretas de pré-amplificador:
  1. `Power-Zone Clean` (Clean)
  2. `US Gold 100 Clean` (Clean)
  3. `Two Stone Coral OD` (Overdrive)
  4. `Doctor3 B` (Overdrive)
  5. `Cali JP A` (Overdrive)
  6. `Day Tripper OD` (Distortion)
  7. `Shittcow Dist` (Distortion)
  8. `Wo Stone Coral OD` (Distortion)
  9. `Mr Smith Dist` (Distortion)
- `GAIN`: intensidade de ganho/saturação.
- `TONE`: controle único de brilho (não é EQ de 3 bandas).

### Grupo B — MOD + DELAY
- `MOD`: knob bipolar único:
  - Metade esquerda (CubeSuite `0–6`): **Chorus** (quanto mais à esquerda, mais intenso).
  - Centro ~12h (CubeSuite `7–8`): **Desligado** (LED apagado).
  - Metade direita (CubeSuite `9–15`): **Phaser** (quanto mais à direita, mais intenso).
- `TIME`: velocidade/tempo das repetições do Delay.
- `FB`: feedback (quantidade de repetições).
- `MIX`: proporção wet/dry do Delay (totalmente à esquerda = desligado).

### Grupo A — REVERB + IR CAB
- `REVERB`: proporção wet/dry única (totalmente à esquerda = desligado; sem controles de Decay/Tone).
- `IR CAB`: 9 posições discretas (Slot 1 = IR desligado; Slots 2–9 = 8 IRs de fábrica, substituíveis via CubeSuite):
  1. `IR OFF` (None)
  2. `Line 6 Vetta` (1x12)
  3. `Marshall 1960AV` (4x12)
  4. `Marshall 1960A T75 La610` (4x12)
  5. `VHT Deliverance` (2x12)
  6. `Soldano` (2x12)
  7. `Peavey 5150 + Mesa Oversized` (4x12)
  8. `JSX KT77 + Mesa Stiletto AKG C1000` (4x12)
  9. `Diezel V30 SM57 (Soldano HR Power Amp)` (4x12)

### Master
- `VOLUME`: volume final de saída.

## 4. Recursos Ausentes no Hardware (Separação Rigorosa)

O Cube Baby **não possui**:
- Compressor
- Noise Gate
- Equalizador de 3 bandas (Bass / Mid / Treble)
- Pedal de Overdrive/Booster separado antes do Preamp
- Flanger, Tremolo, Wah, Octaver ou Pitch Shifter
- Controles de Decay/Tone/Tipo no Reverb
- Tap Tempo no Delay
- Reordenação de blocos da cadeia de sinal
- Controle MIDI oficial ou Bluetooth MIDI (Bluetooth é apenas reprodução de áudio)

## 5. Comunicação USB e Formatos de Preset

- A edição via USB e importação de IRs de terceiros é feita oficialmente pelo software **M-VAVE CubeSuite**.
- A fabricante não publica especificação oficial aberta de protocolo USB/MIDI ou formato público de arquivo de preset.
- Por decisão de engenharia (zero protocolos fictícios), o **CubeBaby Studio** não inventa comandos MIDI/SysEx nem promete sincronização USB direta não oficial: todos os presets são armazenados localmente em SQLite/JSON aberto e convertidos em **instruções físicas exatas** (posições de relógio de `7h` a `5h`, acionamento de `LIVE` mode e salvamento nos slots `A`/`B`/`C`).
