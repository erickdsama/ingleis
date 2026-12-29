# Ingleis for phones

The Flutter app (Android and iOS). It talks to the same API as the web app, so an account, its
sessions and its review pile are the same in both.

Ingleis is self-hosted: the first screen asks for your server's address (for example
`192.168.1.20:8088`, the port the web app uses). Plain `http` is only accepted for machines on your
own network; anything else needs `https`.

## Run it

Flutter 3.50 or newer.

```sh
flutter pub get
flutter run                                                         # on a connected phone
flutter run --dart-define=INGLEIS_SERVER=https://ingleis.example    # skips the server question
flutter analyze && flutter test
```

To install it on Android without building, download `ingleis-apk` from the latest
[Mobile run](https://github.com/erickdsama/ingleis/actions/workflows/mobile.yml). It is signed with a
throwaway debug key, so uninstall the old one before installing a newer build. On an iPhone you need
a Mac with Xcode: open `ios/Runner.xcworkspace`, pick your team and run.

## Layout

| Folder | What |
| --- | --- |
| `lib/core` | API client, typed JSON views, app state, server address rules, `t(es, en)` |
| `lib/ui` | Theme and the shared pieces of the "Tarjetas" look |
| `lib/voice` | Microphone, recording upload, voice providers and `SessionEngine` |
| `lib/screens` | One file per screen |
| `android/.../MicTap.kt`, `ios/Runner/MicTap.swift` | Listen to the microphone WebRTC already has open |

`SessionEngine` mirrors `web/src/lib/sessionEngine.ts`, with the same thresholds, so both measure
talk time alike. The recording goes up as IMA ADPCM (about 8 KB/s).

## Not here yet

- Voices: Gemini Live and the local free voice. The app says so and points to the browser.
- Shadowing, real meetings, grammar tips, the skill map, spending detail, news sources and sharing
  situations: use the web app.
- Android pauses the talk when you leave the app or lock the phone. iOS keeps it running.
