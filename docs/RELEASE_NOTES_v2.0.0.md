# CubeBaby Studio v2.0.0

Atualização focada em **compatibilidade universal USB/MIDI** no Windows e no Android (OTG), corrigindo o reconhecimento em diferentes lotes da pedaleira Cuvave / M-VAVE Cube Baby.

## O que mudou na v2.0.0

### Windows (`CubeBabyStudio.exe`)
- **Suporte ampliado a hardware USB/MIDI**: adicionados chips **JieLi (`4C4A:4155`)**, revisões Smartlink (`301A:5556` / `301A:5557`) e nomes genéricos do Windows em PT-BR/EN (`Dispositivo de Áudio USB`, `USB Audio Device`, `JL_Audio`, `USB-MIDI`).
- **Descoberta ativa por SysEx**: mesmo quando o Windows exibe a pedaleira com nome genérico, o Studio testa automaticamente portas MIDI válidas com leitura SysEx segura e ativa o status **Conectada (SysEx)** ao receber os 74 bytes dos presets.

### Android USB-OTG (`CubeBabyStudio-Android-v2.0.0.apk`)
- **Interface completa igual à versão de PC**: todas as 5 abas (Estúdio & IA, Pedais & Rack Ao Vivo, Afinador & Palco, Gravar/IRs/NAM e Biblioteca & USB) rodando nativamente via WebViewAssetLoader.
- **Correção crítica de permissão USB no Android 14/15 (`targetSdk 34`)**: `PendingIntent` explícito para evitar bloqueio silencioso ao solicitar permissão OTG.
- **Filtros USB ampliados**: suporte direto aos chips Smartlink (`301A`) e JieLi (`4C4A`) no `device_filter.xml` e reconexão automática ao plugar o cabo OTG (`ACTION_USB_DEVICE_ATTACHED`).
- **Correção da leitura dos Slots A/B/C**: formato JSON alinhado ao frontend (`presets.A/B/C.patch`) e sincronização instantânea de status USB na interface.
