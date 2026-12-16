# Homescreen

Ein Vollbild-Startbildschirm für Windows mit Widgets: Uhr, Wetter, Kalender, CPU/RAM/GPU, Spotify, Discord, Spiele-Schnellstart und Notizen. Startet auf Wunsch mit Windows und lässt sich per Tastenkürzel (Strg + Alt + H) ein- und ausblenden.

![Vorschau](docs/vorschau.jpg)

## Funktionen

- **Widgets** lassen sich per Drag & Drop verschieben, in der Größe ändern und ausblenden.
- **Designs:** 10 Akzentfarben, mehrere Hintergründe und Jahreszeiten-Effekte (Schnee, Blüten, Sonnenlicht, Laub, Sterne), auf Wunsch automatisch nach Jahreszeit.
- **Spotify:** Song, Cover und Steuerung über die Windows-Mediensteuerung, ohne Anmeldung.
- **Discord:** zeigt, ob Discord läuft. Optional siehst du über das Server-Widget, wer online ist.
- **Spiele:** Kacheln für League of Legends, Steam und andere. Neue Spiele fügst du hinzu, indem du eine Verknüpfung auf das Fenster ziehst.
- **Kalender:** eigene Termine, optional mit Google-/Outlook-Kalender per ICS-Link.
- **Fenster:** Vollbild oder kleines Fenster, minimieren und auf einen anderen Bildschirm schieben.

Die Bedienung ist in der [ANLEITUNG.md](ANLEITUNG.md) beschrieben.

## Technik

[Tauri 2](https://tauri.app) mit einer Oberfläche in HTML, CSS und JavaScript (`src/`) und einem Windows-Teil in Rust (`src-tauri/`).

```bash
npm install
npm run dev     # zum Ausprobieren
npm run build   # erstellt den Installer
```
