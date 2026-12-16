# Homescreen für Windows – Anleitung

## 1. Installieren (2 Minuten)

1. **`Homescreen_1.1.2_x64-setup.exe`** doppelt anklicken.
2. Windows zeigt eventuell eine blaue Warnung: *„Der Computer wurde durch Windows geschützt“*.
   Das passiert bei allen Programmen ohne gekaufte Signatur.
   Klicke auf **„Weitere Informationen“** und dann auf **„Trotzdem ausführen“**.
3. Den Installer durchklicken (keine Administratorrechte nötig).
4. Der Homescreen startet im Vollbild.

> Falls eine Meldung zu „WebView2“ kommt: einfach bestätigen. Das ist ein Baustein von Microsoft, den Windows 10/11 meistens schon hat.

## 2. Mit Windows starten lassen

**Einstellungen (Zahnrad links) → Allgemein → „Mit Windows starten“** einschalten.
Ab dem nächsten Neustart erscheint der Homescreen automatisch.

## 3. Bedienung

| Was | Wie |
|---|---|
| Ein-/Ausblenden | **Strg + Alt + H** (änderbar unter Einstellungen → Allgemein) |
| Minimieren | Strich-Knopf oben rechts (neben „Layout“) |
| Kleines Fenster / Vollbild | Pfeile-Knopf oben rechts. Im Fenster-Modus an der Titelleiste ziehen, um es zu verschieben |
| Anderer Bildschirm | Bildschirm-Knopf oben rechts. Schiebt den Homescreen auf den nächsten Monitor und merkt sich das für den nächsten Start |
| Ausblenden per Maus | Strich-Symbol unten links neben deinem Namen |
| Programm ganz beenden | Rechtsklick auf das Homescreen-Symbol unten rechts in der Taskleiste → **Beenden** |
| Suchen / Spiel starten | **Strg + K**, Namen tippen, Enter |
| Widgets verschieben | Oben **„Layout“** klicken → Karte am Griff **„Verschieben“** ziehen → **„Fertig“** |
| Widget-Größe | Im Layout-Modus oder unter Einstellungen → Widgets |
| Farben | Einstellungen → Farben & Design |
| Schnee / Blüten / Laub | Einstellungen → Jahreszeiten-Effekte („Automatisch“ wechselt je nach Jahreszeit) |

Das X am Fenster schließt den Homescreen nicht, es versteckt ihn nur.

## 4. Widgets einrichten

**Wetter**: ist schon auf Herrenberg eingestellt. Einen anderen Ort kannst du unter Einstellungen → Wetter suchen.

**Spotify**: Hier musst du nichts einrichten. Starte einfach Musik in der Spotify-App. Song, Cover, Play/Pause und Weiter erscheinen automatisch.

**Discord**: Das Widget zeigt dir immer, ob Discord läuft. Wenn du sehen willst, wer online ist:
1. In Discord: Rechtsklick auf deinen Server → **Servereinstellungen → Widget**.
2. **„Server-Widget aktivieren“** einschalten.
3. Die **Server-ID** auf derselben Seite kopieren.
4. Im Homescreen: Einstellungen → Discord & Spotify → Server-ID einfügen.

(Discord lässt fremde Programme nicht an deine private Freundesliste. Der Server-Weg ist der offizielle.)

**Spiele / League of Legends**: Die Kachel ist schon da. Wenn LoL nicht startet, ist Riot woanders installiert:
Rechtsklick auf die LoL-Verknüpfung → Eigenschaften → das Feld **„Ziel“** kopieren → in Einstellungen → Spiele eintragen.
**Am einfachsten:** eine Verknüpfung vom Desktop direkt auf das Homescreen-Fenster ziehen. Dann wird sie als Spiel-Kachel hinzugefügt.

**Kalender**: Auf einen Tag klicken, unten Uhrzeit und Text eingeben, dann auf **+** klicken.
Google-Kalender einblenden: Einstellungen → Kalender (dort steht, wo du die ICS-Adresse findest).

**CPU / RAM / GPU**: läuft automatisch. Die GPU-Anzeige nutzt dieselben Werte wie der Task-Manager.

**Notizen**: einfach lostippen, es wird automatisch gespeichert. Die erste Zeile ist der Titel.

## 5. Sicherung

Einstellungen → Sicherung → **Exportieren** speichert alles (Einstellungen, Notizen, Termine) als Datei.

## 6. Deinstallieren

Windows-Einstellungen → Apps → „Homescreen“ → Deinstallieren.

---

## Für später: Programm selbst ändern und neu bauen

Der Quellcode liegt im Ordner `homescreen-quellcode`:

- `src/` ist die Oberfläche (HTML/CSS/JavaScript, hier steckt das Design)
- `src-tauri/` ist der Windows-Teil (Rust: Autostart, Tastenkürzel, Systemwerte, Musiksteuerung)

Neu bauen unter Windows:
1. [Node.js](https://nodejs.org) (LTS) und [Rust](https://rustup.rs) installieren.
2. Im Ordner eine Eingabeaufforderung öffnen und `npm install` ausführen.
3. Zum Ausprobieren `npm run dev` und für einen neuen Installer `npm run build`.
   Der Installer liegt dann in `src-tauri\target\release\bundle\nsis\`.
