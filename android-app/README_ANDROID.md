# CubeBaby Studio Android (USB-OTG Nativo)

App Android nativo em **Kotlin** usando a **Android MIDI API (`android.media.midi.MidiManager`)** e o mesmo protocolo SysEx da Cube Baby (`VID_301A&PID_5555`) já validado no PC.

## Como compilar no Windows (Android Studio)
1. Abra a pasta `android-app` no **Android Studio** (Hedgehog / Jellyfish ou superior).
2. Aguarde o Gradle sincronizar (SDK alvo 34, minSdk 26 — Android 8.0+).
3. Conecte seu celular Android com Depuração USB ativada e clique em **Run** (ou gere o APK em **Build > Build Bundle(s) / APK(s) > Build APK(s)**).
4. Para usar na pedaleira: conecte um adaptador **USB-OTG** no celular e ligue o cabo USB de dados na **Cube Baby**.
