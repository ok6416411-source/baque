# Baque

Farben und Einsteiger-Grooves sind auf die Banda Animada de Samba in Chemnitz abgestimmt (kein offizielles Angebot der Gruppe, Logo und Fotos der Gruppe sind nicht enthalten).

Samba-Sequencer im Browser, kompatibel mit [Banana Drum](https://bananadrum.net). Reines HTML, CSS und JavaScript, ohne Build-Schritt.

- **Lokal starten:** `python3 -m http.server 8000` in diesem Ordner, dann `http://localhost:8000` öffnen (nicht per Doppelklick, Browser blockieren sonst die Klänge).
- **Online stellen:** diesen Ordner auf ein beliebiges statisches Hosting laden (GitHub Pages, Netlify, Vercel, eigener Webspace).

| Datei | Aufgabe |
| --- | --- |
| `js/instruments.js` | Instrumente, Schläge, Dämpfungsregeln |
| `js/model.js` | Beat-Daten und alle Bearbeitungen (Takte, Polyrhythmen, Kopieren) |
| `js/codec.js` | Banana-Drum-Links lesen und schreiben (`a=` und `a2=`), eigene Zusatzdaten in `x=` |
| `js/audio.js` | Abspielen, Mischung, Groove, Rendern |
| `js/export.js` | WAV, MP3, MIDI |
| `js/slide.js` | Nadel und gleitende Ansicht beim Abspielen |
| `js/sheet.js` | Notenblatt zum Drucken, PDF und JPG |
| `js/plan.js` | Auftrittsplan: Stücke, Übergänge, Viradas, Dauer |
| `js/library.js` | „Meine Beats“ und Abgleich zwischen Geräten |
| `js/account.js` | Anmeldung mit Name und Passwort, verschlüsselte Ablage |
| `js/app.js`, `js/ui.js` | Oberfläche |

Neue Instrumente bekommen einen Großbuchstaben als `id` und `ext: true`. Die Ids `0`–`9` und `a` gehören Banana Drum und dürfen sich nicht ändern. Lizenzen: `licenses.txt`.

## Anmeldung

Es ist nichts einzurichten. Aus Name und Passwort entstehen auf dem Gerät zwei Schlüssel (PBKDF2, 600.000 Runden). Damit werden die Beats verschlüsselt (AES-GCM) und auf sechs öffentlichen, voneinander unabhängigen Nostr-Relays abgelegt, ein Eintrag je Beat (Kind 30078). Die Betreiber sehen nur verschlüsselten Text und die IP-Adresse.

- Ein vergessenes Passwort lässt sich nicht zurücksetzen.
- Die Relays sind kostenlos und geben keine Garantie. Verliert eines Daten, bekommt es sie von den anderen oder vom nächsten angemeldeten Gerät wieder. Die Liste steht oben in `js/account.js`.
- Die Anmeldung braucht `https` (oder `localhost`).
