# CubeBaby Studio v2.1.0

Versão **2.1.0** do **CubeBaby Studio** para **Cuvave / M-VAVE Cube Baby (Guitarra)** — desktop Windows e Android USB-OTG.

## Novidades da v2.1.0

### Atualização Automática (PC + Android)
- **Windows (`CubeBabyStudio.exe`)**: checagem automática via GitHub Releases, botão **Atualizar** no topo, download validado (cabeçalho PE `MZ`, limite de 150 MB), substituição automática do executável e reinício sem apagar dados/presets.
- **Android (`APK`)**: banner automático quando sai nova versão + botão **Verificar / Instalar** no menu de diagnóstico, baixando o APK para cache privado e abrindo o instalador nativo via `FileProvider` (atualiza por cima sem perder presets).

### Biblioteca Online da Comunidade
- Integração funcional com a biblioteca online (`cube-baby-presets.vercel.app`) para buscar, visualizar e baixar presets diretamente para a biblioteca local SQLite.
- Integração automática de sugestões da comunidade nas respostas do Engenheiro de Timbres (respeitando o **Modo 100% Offline** quando ativado).

### Segurança e Privacidade
- `security_utils.py` (stdlib pura): proteção anti-SSRF (`file://`, loopback e redes privadas bloqueadas), criptografia de chaves de API e token GitHub em disco via **Windows DPAPI**, escrita atômica e sanitização de cabeçalhos `Content-Disposition`.
- Servidor escutando apenas em `127.0.0.1` por padrão; modo `--lan` protegido por **PIN de 6 dígitos** com cookie `HttpOnly; SameSite=Strict`.
- Exclusões de gravações e IRs movidas para `DELETE`, proteção CSRF (`Origin` + `Content-Type: application/json`) e limite de 25 MB por requisição.

### Performance, MIDI e Usabilidade
- `MIDI_IO_LOCK` global e envio de patch completo em sessão única (`POST /api/hardware/midi/live-patch`).
- Polling USB leve (`?quick=1`) com pausa automática quando a aba está oculta.
- SQLite em modo `WAL`, índices em `updated_at`/`tone_type`, paginação com contagem real e backup automático diário em `data/backups/` (mantendo os últimos 7).
- Desfazer/Refazer (`Ctrl+Z` / `Ctrl+Y`), gravador via `AudioWorkletNode`, metrônomo com agendador lookahead (zero jitter), modal de configuração de IA Online e toggle **Modo 100% Offline**.

### Android USB-OTG (`CubeBabyStudio-Android-v2.1.0.apk`)
- **Biblioteca da Comunidade Online nativa em Kotlin** (`CommunityPresetsClient.kt`): busca, ordenação, paginação, contador de votos, aplicação direta no pedal via USB-OTG e salvamento local sem bloqueios de CORS do WebView.
- **Aba Presets renovada**: sub-abas **Meus Presets** (com filtro de busca instantânea) e **Comunidade Online**, além de modal de confirmação antes de apagar presets locais.
- **Desfazer / Refazer no pedal**: botões no topo do CB-01 com histórico de até 50 passos (knobs, footswitches e carregamento de presets).
- **Modo 100% Offline** no menu de diagnóstico/configurações (bloqueando Comunidade Online e IA externa) e pausa automática do polling USB quando o app vai para segundo plano.
- WebView endurecida (`allowBackup="false"`, `allowFileAccess = false`, `shouldOverrideUrlLoading` restrito à origem local), permissão `RECORD_AUDIO` solicitada sob demanda, suporte a `/api/hardware/midi/live-patch` no `android_bridge.js` e sincronização thread-safe nas operações SysEx.
