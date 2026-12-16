# Updates

Hier liegen der aktuelle Installer und `latest.json`. Der Homescreen prüft beim Start diese Datei und bietet neue Versionen zum Installieren an.

So veröffentlichst du ein Update:
1. Die Versionsnummer in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` und `package.json` erhöhen.
2. Mit gesetztem Signatur-Schlüssel (`TAURI_SIGNING_PRIVATE_KEY`) bauen.
3. Den neuen Installer hier ablegen und in `latest.json` die Version, die Signatur (Inhalt der `.sig`-Datei) und den Link eintragen.
