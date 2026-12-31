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

## 5. Comunicação USB-MIDI SysEx Real e Formatos de Preset

- Embora a fabricante não publique documentação oficial aberta, o protocolo **USB-MIDI SysEx** usado pelo M-VAVE CubeSuite foi auditado e validado bit a bit contra capturas USBPcap reais (`tests/test_cubebaby_studio.py`).
- **Enquadramento verificado:** `F0 00 32 <stream 7-bit empacotado com tag 0x01> F7` com checksum em complemento de 1 (`~sum & 0xFF`).
- **Operações suportadas nativamente no Windows (WinMM persistente) e Android (USB-OTG):**
  - **Leitura da Flash (48 bytes = Slots A, B, C):** comando `0x23` no endereço `0x05:0x00000000`.
  - **Gravação da Flash (Read-Modify-Write ou Banco completo A+B+C):** comando `0x22` com verificação de `ACK` (`F0 00 32 01 08 00 00 00 00 7F 01 F7`) e leitura de confirmação.
  - **Live Sync em RAM (tempo real):** comando `0x22` no endereço `0x05:0x80000000 + slot*16 + param_id` com sessão WinMM MIDI OUT persistente (`PersistentMidiOutSession`) e coalescing no frontend.
- **Mapeamento exato dos Footswitches em SysEx:**
  - `0x0A` = **Footswitch A** (Reverb + IR Cab)
  - `0x0B` = **Footswitch B** (Mod + Delay)
  - `0x0C` = **Footswitch C** (Preamp / Amp + Tone)
- Além da sincronização direta via USB, todos os presets e **Setlists / Bancos de Show (A+B+C)** ficam salvos localmente em SQLite e podem ser exportados em JSON aberto ou backup de banco `.cbbank`.
