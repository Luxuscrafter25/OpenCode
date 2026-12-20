# Zielarchitektur: Chat-, Lern- und Code-Plattform

## Entscheidungen

- Ein gemeinsames Konto und eine Anmeldung für Chat, Lernen und Code; die Verläufe bleiben getrennt.
- Lern-Websites sind öffentlich für jeden erreichbar, der den Link und Netzwerkzugriff hat. Vor dem Veröffentlichen muss die Anwendung deutlich warnen und bestätigen lassen, welche Inhalte öffentlich werden. Öffentliche Seiten werden nicht automatisch in einer öffentlichen Liste oder Suchmaschine veröffentlicht.
- Lern-Websites erhalten einen dauerhaften Zufalls-Port aus `9000–9200`. Im Ruhezustand antwortet dieser Port mit einer Weiterleitung zu Port `8000`; dort kann die Website wieder gestartet werden. Beim Start wechselt derselbe Listener in den Website-Modus. Nach 30 Minuten ohne Seitenaufrufe wechselt er zurück in den Weiterleitungsmodus.
- Damit der alte Direktlink nach dem Stop noch antworten kann, muss ein kleiner Listener auf dem Port bestehen bleiben. Er wird nicht beendet und anschließend neu gebunden; ein solcher Prozesswechsel wäre rennbedingungsanfällig. Funktional endet die Weiterleitung, sobald der Website-Modus aktiv ist.
- Ein dauerhaft reservierter Port je Website bedeutet höchstens **201 gleichzeitig registrierte Websites** in diesem Portbereich. Website-Dateien und Einträge können erst nach Freigabe des zugehörigen Ports gelöscht werden.
- Pro Datei gelten höchstens 50 MB. Die Anzahl der Dateien pro Chat erhält keine feste Grenze; begrenzter Datenträgerplatz wird mit einem sichtbaren Speicherfehler behandelt.
- Der normale Chat begrenzt angehängte Bilder auf zusammen 16 MB pro Nachricht; die Bildanzahl selbst ist nicht fest begrenzt.
- NVIDIA ist der einzige KI-Anbieter. Ein Modell wird nur für Aufgaben angeboten, deren API-Fähigkeit tatsächlich verfügbar ist. Bildgenerierung wird nur aktiviert, wenn ein passender NVIDIA-Endpunkt konfiguriert und erreichbar ist.

## Bestand und Ausgangspunkt

Die Anwendung ist ein Python-Modul mit einem `ThreadingHTTPServer` auf Port `8000`. Der gemeinsame HTTP-Handler dispatcht Chat-, Lern- und Code-Routen an die vorhandenen Feature-Handler: `/`, `/lernen` und `/code` sowie `/api/lern/*` und `/api/code/*`. Konten, Sessions und normale Chats liegen in `chat.db`; Lern-Chats und Lern-Upload-Metadaten werden getrennt in `learn_chats.db`, Code-Chats in `code_chats.db` gespeichert ([server.py](./server.py)).

Code-Previews werden über denselben zentralen HTTP-Listener unter `/preview/<chat-id>/` geroutet; `<chat-id>/` ist ebenfalls ein UUID-basierter Alias. Ein Supervisor im isolierten Container verwaltet sowohl normale Terminal-Ausführungen als auch Webserver. Normale Befehle erhalten eine Execution-ID, getrennte begrenzte stdout/stderr-Logs, ein Laufzeitlimit und einen kontrollierten Stop-Pfad; sie benötigen keinen HTTP-Health-Check. Webserver erhalten ein dynamisch vergebenes internes `PORT`; automatische Kandidaten werden erst dann als Preview registriert, wenn ein echter HTTP-Health-Check erfolgreich ist. Interne Ports werden weder veröffentlicht noch in Preview-APIs zurückgegeben. Der Proxy verbindet sich ausschließlich mit Loopback-Endpunkten im zugehörigen Container; HTTP-Unterpfade, Assets und WebSocket-Upgrades bleiben unter der Chat-UUID. Private/public Sichtbarkeit wird serverseitig pro Anfrage geprüft. Terminalverlauf und aktiver Tab werden dem jeweiligen Chat zugeordnet; neue Sitzungen öffnen standardmäßig den Chat-Tab.

Die Anmeldung verwendet `POST /api/login`; bei HTTPS-Terminierung durch einen lokalen Tunnel oder Reverse Proxy wertet der gemeinsame Handler `X-Forwarded-Proto` nur bei Loopback-Verbindungen aus. Damit stimmen Origin-Prüfung und `Secure`-Cookie mit dem öffentlichen HTTPS-Ursprung überein, ohne weitergeleitete Header von entfernten Clients zu vertrauen. `OPTIONS` wird für Login, Registrierung und Logout ausdrücklich beantwortet.

Die drei Seiten liegen als `public/index.html`, `public/lern.html` und `public/code.html` im öffentlichen Frontend-Verzeichnis. Sie laden gemeinsame Design-Tokens aus `public/css/design-system.css` und seitenspezifische Styles aus `public/css/`; `public/js/openchat-ui.js` stellt die drei gleichursprünglichen Hauptnavigationen bereit. Die größeren App-Skripte liegen in `public/js/` und werden über die gleichursprünglichen Routen `/css/...` und `/js/...` ausgeliefert; bisherige Top-Level-Asset-URLs bleiben als Kompatibilitäts-Aliase verfügbar. Chat, Lernen und Code unterstützen auf Desktop einklappbare Seitenleisten; auf Mobilgeräten bleiben die vorhandenen Drawer-Toggles aktiv. Lernen- und Code-Werkzeuge erscheinen als bedienbare Schnellaktionen in der jeweiligen Seitenleiste; die eingeklappte Ansicht behält Icon-Ziele bei. Die vorhandenen seitenbezogenen HTML-Strukturen bleiben bestehen; die App-Logik ist damit aus den HTML-Dateien ausgelagert, aber noch nicht in kleinere Komponentenmodule aufgeteilt. Der Chat-Composer bietet validierte Erstellungsmodi, deren jeweilige Anweisung nur für die aktuelle Anfrage in den bestehenden Chat-Kontext eingeht; Bildanhänge im Chat bleiben auf PNG, JPEG und WebP begrenzt. Andere Dokumente werden weiterhin über den bestehenden Lern-Upload verarbeitet.

Der normale Chat, die Lern-APIs und der Code-Bereich verwenden dieselbe Anmeldung aus `chat.db`. Normale, Lern- und Code-Chats bleiben getrennt und werden an `user_id` gebunden. Bestehende Code-Chats ohne Besitzer werden nur dann automatisch dem Konto zugeordnet, wenn genau ein Konto existiert; bei mehreren Konten bleiben sie verborgen, statt zwischen Konten offengelegt zu werden. Die Lernverläufe lassen sich laden, fortsetzen und löschen; Lern-Uploads sind an das Konto gebunden. Der Lern-Upload nimmt den Multipart-Request in den Speicher und begrenzt ihn auf 50 MB. PDF-, DOCX-, PPTX-, XLSX-, CSV- und Textdateien werden vor der Modellanfrage ausgelesen; Bilder werden bei Verfügbarkeit des Vision-Modells an Nemotron 3.5 Super VL gesendet. Scans ohne extrahierbaren PDF-Text werden ausdrücklich als nicht lesbar gemeldet. Die normalen Chat-Bilder sind auf zusammen 16 MB pro Nachricht begrenzt. Das Chat-Exportmenü erzeugt DOCX-, PPTX- und XLSX-Dateien. Lernanfragen, die ein PDF, Word-Dokument oder eine Präsentation erstellen sollen, erzeugen nach der Antwort automatisch eine formatierte Datei. Der gespeicherte Lerninhalt kann erneut exportiert werden; Binärdateien werden nicht dauerhaft auf dem Server gespeichert.

Persönliche Profile, die nutzerdefinierte Antwortweise, optionale Memory-Notizen, Feedback, importierte Skills und Artefaktverweise liegen in SQLite in `chat.db`. Die Antwortweise gilt in Chat, Lernen und Code; sie kann aktuelle Nutzeranfragen sowie System- und Sicherheitsregeln nicht überschreiben. Personalisierung ist standardmäßig aus; beim Ausschalten werden Memory-Notiz und Feedback gelöscht, die ausdrücklich gespeicherte Antwortweise bleibt aktiv. GitHub-Skills werden nur aus öffentlichen Repositories als begrenzte UTF-8-`SKILL.md` geladen und als Text gespeichert; Repository-Skripte werden nie ausgeführt. Die ausgewählten Skill-Inhalte sind pro Anfrage begrenzt und können System- oder Sicherheitsregeln nicht überschreiben. Code-APIs sind durch die gemeinsame Anmeldung geschützt und Code-Verläufe werden benutzergebunden gespeichert.

Die Modellauswahl ist dynamisch: Der Server fragt den authentifizierten NVIDIA-API-Endpunkt `/v1/models` ab, testet Chat-Kandidaten und liefert das Ergebnis an die Auswahl in `public/index.html` und `public/code.html`. Nemotron 3.5 Super VL steht an erster Stelle der Empfehlungen und wird bei Bildnachrichten automatisch verwendet, sofern es im Live-Katalog verfügbar ist. Der öffentliche Katalog auf [build.nvidia.com/models](https://build.nvidia.com/models) enthält zusätzlich OCR-, Bild-, Video-, Audio- und Spezialmodelle. Ein Eintrag im öffentlichen Katalog beweist nicht, dass er für den API-Key über `/chat/completions` verfügbar ist.

Der Hauptchat kann über denselben Pi-Websuchdienst aktuelle Internetquellen planen, suchen und lesen wie die Lern-KI. Suchstatus und Fortschritt erscheinen im Antwort-Stream; gefundene Quellen werden an den Modellkontext angehängt und als klickbare Quellenliste in der gespeicherten Antwort ausgegeben. Die bestehende Obergrenze von 50 Suchanfragen pro Prompt gilt auch hier.

### Live-Diktat im Hauptchat und in der Lern-KI

Beide Seiten nehmen Mikrofon-Audio im Browser als 16-kHz-Mono-PCM mit 16-Bit-Samples auf und übertragen kurze Chunks über authentifizierte, sitzungsgebundene Lern-API-Endpunkte. Der Pi kennzeichnet das Format explizit als `LINEAR_PCM` und streamt es mit `nvidia-riva-client` per TLS/gRPC an NVIDIA NVCF (`grpc.nvcf.nvidia.com:443`); der API-Key bleibt ausschließlich in `config.json` beziehungsweise der Server-Umgebung. Standardmäßig ist die NVIDIA-Function-ID für [Parakeet 1.1B RNNT Multilingual](https://build.nvidia.com/nvidia/parakeet-1_1b-rnnt-multilingual-asr) hinterlegt; `NVIDIA_ASR_FUNCTION_ID` kann in `config.json` oder als Umgebungsvariable angepasst werden. Die Streaming-Anfrage benötigt einen vom Modell unterstützten Sprachcode; standardmäßig wird `de-DE` verwendet. `NVIDIA_ASR_LANGUAGE_CODE` kann in `config.json` oder als Umgebungsvariable auf einen anderen unterstützten Code gesetzt werden. Audio und Transkript werden vom Diktat-Endpunkt nicht in der Chat-Datenbank gespeichert; erst beim Senden wird der übernommene Text Teil einer normalen Chat- oder Lernanfrage. Sitzungen sind auf 15 Minuten und 32 MB Audio begrenzt.

Der Browser gestattet Mikrofonzugriff nur auf einem sicheren Ursprung. Läuft der Browser auf demselben Gerät wie der Server, gilt `localhost` als sicher und kann ohne Zertifikat verwendet werden. Beim Zugriff von einem anderen Gerät über die LAN-IP oder einen Hostnamen blockiert der Browser Mikrofonzugriff über HTTP; dafür ist HTTPS mit einem auf diesem Gerät vertrauenswürdigen Zertifikat erforderlich. Werden `TLS_CERT_FILE` und `TLS_KEY_FILE` gemeinsam gesetzt, startet der gemeinsame HTTP-Dienst mit HTTPS auf Port `8000`; relative Zertifikatspfade beziehen sich auf das Verzeichnis von `server.py`. `TLS_HOST` ist der im Browser aufzurufende Hostname und muss zum vertrauenswürdigen Zertifikat passen. Ohne diese TLS-Konfiguration bleibt der HTTP-Betrieb unverändert; Diktat ist dann nur über einen sicheren Ursprung wie `localhost` verfügbar.

### Skills, Personalisierung und Artefakte

Hauptchat, Lern-KI und Code-Bereich bieten eigene Skill-Modi sowie den Zugriff auf die persönliche, benutzergebundene Skill-Bibliothek. Pro Chat können mehrere Skills aktiviert werden; die Auswahl wird im jeweiligen SQLite-Chatdatensatz gespeichert, beim Wiederöffnen geladen und bei jeder Nachricht gemeinsam in den Modellkontext eingefügt. Zusammen dürfen die ausgewählten Skill-Anweisungen höchstens 64 KB umfassen. Eingebaute Modi umfassen Web-Recherche/Reiseplanung, Lerncoach/Lernzettel und Code-Erklärung/Review. Die Reiseplanung löst die Pi-Websuche ausdrücklich aus. Ein öffentlicher GitHub-Link wird auf Besitzer/Repository geprüft; mehrere `SKILL.md`-Dateien müssen über ihren Pfad ausgewählt werden. Im Profil können Anzeigename und optionale Memory-Notiz gepflegt werden. Erst nach ausdrücklicher Einwilligung werden Memory und Daumenbewertungen zur Anpassung von Antwortstil und Lern-/Präsentationsausgaben herangezogen; Opt-out löscht Feedback und Memory, Profile können zurückgesetzt werden. Die Artefaktbibliothek speichert benutzergebundene Verweise auf Antworten, recherchierte Quellen und lizenzierte Bilder. Ein Bibliothekseintrag öffnet den zugehörigen Chat oder die Quelle; Lern-Dokumente können dort erneut als Datei erzeugt werden. Der Server implementiert derzeit keine Bild- oder Videogenerierung: Vision-Modelle analysieren Bilder, und Präsentationen können lizenzierte Webbilder einbetten.

## Zielbild

```text
Browser
  └─ OpenChat :8000
       ├─ /              ─ Chat
       ├─ /lernen        ─ Lernbereich
       ├─ /code          ─ Codebereich
       └─ gemeinsame Authentifizierung / API-Schicht
            ├─ chat.db: Konten, Sessions, normale Chats
            ├─ learn_chats.db: getrennte Lernverläufe, Lern-Upload-Metadaten
            ├─ code_chats.db: Code-Verläufe mit user_id
            ├─ private Dateispeicherung + Verarbeitungswarteschlange
            ├─ NVIDIA-Chat-/Vision-Adapter
            ├─ NVIDIA-Bildgenerierungsadapter
            └─ Dokument-Export (PDF, DOCX, XLSX)
  └─ Website-Port 9000–9200 ─ Port-Supervisor
                                ├─ aktiv: nur veröffentlichte statische Website
                                └─ inaktiv: Weiterleitung zu 8000 mit Neustartmöglichkeit
```

Die Anwendung bleibt ein modularer Monolith mit einem App-Listener; die Chat-, Lern- und Code-Handler bleiben als Feature-Grenzen erhalten. Die Port-Supervisoren für veröffentlichte Lern-Websites sind klar abgegrenzte Komponenten, aber es ist kein zusätzlicher Microservice-Stack nötig. Generierte Websites werden als statische Dateien ausgeliefert; generierter Python-, Shell- oder sonstiger Server-Code wird nicht ausgeführt.

## Daten- und Verarbeitungsschnittstellen

### Anmeldung und getrennte Verläufe

- Ein gemeinsamer Authentifizierungsdienst liest die bestehende Session aus `chat.db` und schützt alle schreibenden sowie privaten Lese-APIs auf dem gemeinsamen App-Ursprung.
- Normale Chats behalten ihre bestehenden Tabellen. Lern-Chats liegen in `learn_chats.db` und Code-Chats in `code_chats.db`. Alle drei Bereiche prüfen bei Laden, Fortsetzen, Auflisten und Speichern den Eigentümer. Persönliche Skills, Opt-in-Profil, Feedback und Artefaktverweise werden in `chat.db` gespeichert.
- Uploads, generierte Dateien und Lern-Websites werden einem Benutzer und einem Chat zugeordnet. IDs allein sind keine Berechtigung.
- Alle drei App-Bereiche teilen denselben Ursprung und dasselbe Session-Cookie. Schreibende Requests werden im gemeinsamen Handler gegen Schema und vollständigen Host einschließlich Port geprüft. Ein zusätzlicher CSRF-Token bleibt ein separates Sicherheits-Upgrade. Ein öffentlicher Website-Port erhält keine Chat- oder Dateischnittstellen und protokolliert keine Cookie-Header.

### Uploads, Analyse und Dateien

1. Der Browser lädt jede Datei einzeln oder in begrenzten Chunks hoch; der Server streamt in ein privates Verzeichnis statt den gesamten Request zu puffern.
2. Der Server prüft Dateigröße je Datei, Dateisignatur, erlaubte Typen und Benutzerbesitz. Dateinamen werden nie als Pfad verwendet. ZIP-basierte Formate werden gegen übergroße entpackte Inhalte geschützt.
3. Ein persistenter Verarbeitungsstatus unterscheidet `uploaded`, `processing`, `ready` und `failed`. Fehler bleiben für den Nutzer sichtbar.
4. Extraktionsadapter lesen Bilder (OCR), PDF, DOCX und XLSX. Nicht unterstützte Formate werden nicht ausgeführt; die Oberfläche meldet klar, ob nur Speicherung/Download oder Analyse unterstützt wird.
5. Text wird abschnittsweise indexiert und passend zur Frage abgerufen. Große Dokumente und viele Bilder werden nicht ungekürzt in eine einzelne Modellanfrage gepackt.
6. Bildanfragen verwenden nur einen als Vision-fähig markierten und über den vorgesehenen NVIDIA-Endpunkt verfügbaren Modus. Wenn das Modell Bilder nicht unterstützt, wird OCR als gekennzeichneter Ersatz verwendet oder die Analyse mit einer klaren Meldung abgebrochen.
7. Nutzende werden vor dem Senden von Datei-/Bildinhalten an NVIDIA darauf hingewiesen. API-Schlüssel bleiben ausschließlich serverseitig.

Pro Datei gilt 50 MB; es gibt keine zusätzliche feste Dateianzahl pro Chat. Festplattenmangel wird vor bzw. während des Schreibens abgefangen und als Fehler gemeldet. Uploads werden nicht stillschweigend verworfen.

### Modellkatalog und Fähigkeiten

- **Chat/Vision:** Der authentifizierte `/v1/models`-Endpunkt plus erfolgreicher Aufgabentest ist die Quelle für tatsächlich nutzbare Chatmodelle. Ein explizites Fähigkeitenregister unterscheidet Text, Bild-/Videoeingabe und Ausgabeformate; Modellnamen oder Teilzeichenfolgen sind kein Fähigkeitstest.
- **Bildgenerierung:** Ein separater NVIDIA-Adapter verwendet den jeweiligen Modell-Endpunkt und dessen Request-/Response-Schema. Die aktuelle Chat-Completions-Route reicht dafür nicht aus. Beispielsweise dokumentiert NVIDIA für [Nemotron 3.5 Super VL](https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b) Bild-/Videoeingabe und Textausgabe; [Cosmos3 Nano](https://build.nvidia.com/nvidia/cosmos3-nano) dokumentiert einen eigenen NVIDIA-Endpunkt und Bild-/Videogenerierung. Beides muss zusätzlich mit dem eingesetzten Key/Endpunkt verifiziert werden.
- Der öffentliche Katalog ist Produktinformation, kein Laufzeit-Verfügbarkeitsnachweis. Die HTML-Oberflächen erhalten Modelllisten weiterhin über die Server-API und enthalten keine API-Schlüssel oder statischen Annahmen über die Account-Verfügbarkeit.

### Exporte

Implementiert sind Export-Endpunkte für DOCX, PPTX und XLSX im normalen Chat sowie PDF-, DOCX- und PPTX-Exporte im Lernbereich. Die erzeugten Binärdateien werden nicht dauerhaft gespeichert; der gespeicherte Dokumentinhalt kann erneut exportiert werden. Die Artefaktbibliothek speichert persönliche Verweise auf Antworten, Recherchequellen und Bilder und öffnet die zugehörigen Chats oder externen Quellen. Es werden keine Bild-/Videodateien generiert oder dauerhaft gehostet. Der Code-Assistent kann Office-Dateien direkt im Arbeitsverzeichnis erstellen.

**Code-Arbeitsbereiche:** Jeder Code-Chat verwendet `code_workspace/<chat-id>` als eigenes Arbeitsverzeichnis. Dateiwerkzeuge und Befehle arbeiten relativ zu diesem Verzeichnis; der angemeldete Besitzer kann den vollständigen Chat-Workspace über `/api/code/chat/<chat-id>/download` als ZIP herunterladen. Bestehende Dateien direkt im bisherigen gemeinsamen `code_workspace` bleiben erhalten.

**HTML im Code-Bereich:** Explizite HTML-Dateiaufträge sollen eine echte `.html`-Datei im jeweiligen Chat-Arbeitsverzeichnis erzeugen und nicht nur einen Codeblock in der Antwort. Erkannte HTML-Dateien mit gültiger Dokumentstruktur werden als benutzergebundene Code-Artefakte registriert und können dort in Vorschau und Quellcode geöffnet werden; zugehörige CSS-/JavaScript-Dateien bleiben im selben Artefakt sichtbar.

**PowerPoint-Design:** Das separate Modul [pptx_design.py](./pptx_design.py) wählt aus 60 Farbstilen oder einem eigenen Farbkonzept und ordnet Folien anhand von Inhalt und Daten unterschiedlichen Layouts zu. Dazu gehören Titel, Agenda, Abschnitte, Karten, Vergleich, Prozess, Timeline, Funnel, Quadrant, Flowchart, Infografik, Dashboard, Kennzahlen, Zitat, Tabelle und Diagramm. Numerische Tabellen können ohne Layout-Metadaten als editierbare native Charts erscheinen; Zeitreihen und Anteilswerte erhalten eine passende Diagrammart. Geometrie- und Textprüfungen korrigieren sicher erkennbare Rand- und Überlauffehler und melden nicht eindeutig lösbare Konflikte. Hochgeladene PPTX-Dateien können bei Designaufträgen direkt überarbeitet werden; Folieninhalte, Folienzahl, Tabellen und native Charts bleiben dabei erhalten. Folge-Prompts im bestehenden Präsentationschat können das vollständige Deck überarbeiten und erneut als PPTX exportieren. Folienübergänge (Überblenden/Schieben) sind unterstützt; Objektanimationen sind nicht umgesetzt. PDF- und Word-Exporte bleiben davon unabhängig.

Die Qualitätsprüfung arbeitet derzeit mit PPTX-Geometrie und konservativen Textmetriken. Der Server rendert Folien nicht zu Bildern und kann deshalb keine pixelbasierte visuelle Endkontrolle ausführen. Dafür ist ein separat verfügbarer PowerPoint-/LibreOffice-Renderer erforderlich; in dieser Umgebung stand keiner zur Verfügung.

**Internetrecherche für Lernantworten und Präsentationen:** Bei ausdrücklich gewünschter Web-/Internetrecherche wird die Suche sofort ausgelöst. Ein NVIDIA-Auftrag formuliert gezielte Suchanfragen aus der letzten Nutzernachricht; falls der erzwungene Suchplan fehlerhaft ist, wird die ursprüngliche Anfrage als Such-Fallback verwendet. Der Pi-Server liest Suchtreffer über Bing aus und schließt Wikipedia-/Wikimedia-Artikelseiten aus. Bis zu vier gefundene Webseiten werden zusätzlich mit Zeitlimit, einem Größenlimit von 8 MB pro Seite und Schutz vor privaten oder internen Netzwerkzielen abgerufen; aus jeder Seite werden bis zu 10.000 Zeichen lesbarer Text dem Antwortmodell als nicht vertrauenswürdige Quelle mitgegeben. Nicht lesbare Seiten werden, wenn möglich, durch den Suchauszug ersetzt. Pro Prompt sind höchstens sechs Web- und Bildsuchen zusammen zugelassen; höchstens fünf Anfragen laufen gleichzeitig. Für neue PowerPoint-Präsentationen wird pro Deck höchstens eine Openverse-Bildsuche nach CC0-, Public-Domain-, CC BY- oder CC BY-SA-Bildern ausgeführt; Wikimedia Commons dient als Fallback. Bildquelle und Lizenz bleiben im PPTX erhalten. Such- und Seitenabrufstatus werden als JSON-Zeilen in `suche.log` protokolliert und auch in der Konsole ausgegeben; die Konsole zeigt außerdem jede HTTP-Anfrage mit Methode, Pfad ohne Query-Parameter, Statuscode und Dauer sowie Code-Datei-Erstellungen/-Änderungen und erzeugte Chat-/Lern-Exporte. Prompts, Datei-Inhalte und Suchanfragen erscheinen nicht in diesen Konsolenlogs. `suche.log` wird nicht versioniert. Die Oberfläche zeigt gefaltete Internetquellen und Recherchefehler.

### Lern-Websites und Ports

- Website-Metadaten enthalten Eigentümer, zufällige öffentliche ID, zugewiesenen Port, Veröffentlichungsstatus, Dateipfad und letzte Aktivität.
- Ports werden durch Binden eines Sockets reserviert, nicht durch eine vorherige freie-Port-Abfrage; dadurch wird ein Doppelbelegungsrennen vermieden.
- Der Port-Supervisor liefert im aktiven Modus nur Dateien aus dem zugehörigen Website-Verzeichnis aus. Pfad-Traversal, Symlinks außerhalb des Website-Verzeichnisses, ausführbare Serverdateien und API-Routen werden abgewiesen.
- Öffentliche Seiten erhalten `X-Robots-Tag: noindex`; die zufällige URL ist kein Ersatz für die bewusste Veröffentlichungsbestätigung.
- Nach 30 Minuten ohne erfolgreiche Seiten-/Asset-Anfrage schaltet der Supervisor in den Weiterleitungsmodus. Port `8000` zeigt die Website und eine Start-Aktion; Start schaltet den Port wieder auf Website-Auslieferung. Die Registerkarte „Lernen“ listet die eigenen Websites mit Status und Neustart.
- Unbekannte oder nicht zugeordnete Ports können nur dann zu `8000` weiterleiten, wenn dort ein Listener aktiv ist. Nach Ausfall des gesamten Servers kann kein Port einen Redirect liefern.
- „Öffentlich“ bedeutet: ohne Anmeldung abrufbar, sofern Netzwerk, Firewall und Router den Host/Port erreichbar machen. Für weltweite Erreichbarkeit sind zusätzlich DNS, HTTPS und eine entsprechende Firewall-/Router-Konfiguration nötig.

## Phasen zur Umsetzung

1. **Sicherheit und Identität:** NVIDIA-Schlüssel serverseitig konfigurieren; Session-/Origin-/CSRF-Schutz weiter vereinheitlichen; prüfen, ob alte unzugeordnete Code-Chats bei mehreren Konten sicher migriert werden können.
2. **Dateipipeline:** Streaming-Upload mit 50 MB je Datei, Besitz-/Typprüfung, persistente Upload-Metadaten, Extraktion für Bilder/PDF/DOCX/XLSX und sichtbare Verarbeitungsfehler.
3. **Lernverläufe und Modellfähigkeiten:** persistente, getrennte Lern-Chats; sichere Einbindung extrahierter Inhalte; Vision-fähige NVIDIA-Modelle und dokumentierte Aufgabentests.
4. **Ergebnisse:** authentifizierte PDF-/Word-/Excel-Downloads; NVIDIA-Bildgenerierung nur über getestete, konfigurierte NVIDIA-Endpunkte.
5. **Website-Lifecycle:** statische Veröffentlichung mit Bestätigungsdialog, Portreservierung 9000–9200, Supervisor/Weiterleitung, 30-Minuten-Idle-Schaltung sowie Liste/Neustart in „Lernen“.
6. **Abnahme:** Migration vorhandener Daten; Tests für Benutzergrenzen, ungültige Dateien, Fehler bei vollem Datenträger, Modell-Endpunkte, Exportdateien, Portkollisionen, Idle-Übergang, Neustart und öffentliche Zugriffe.

## Verifizierungsstand

- Die Server-Regressionstests liefen erfolgreich: **75/75 bestanden**. PowerPoint-Tests prüfen semantische Diagrammauswahl, editierbare native Charts und Shapes, neue visuelle Layouts, Geometrie-/Textkorrekturen sowie die authentifizierte Überarbeitung hochgeladener Präsentationen. Weitere Tests prüfen Anmeldung, getrennte und benutzergebundene Chats, Profil-Opt-in/Opt-out, Skill-Besitz, Artefaktzugriff, Feedback-Personalisierung sowie PDF-, DOCX- und PPTX-Exporte. Mock-Tests prüfen außerdem wechselnde PPTX-Themes und Layouts, die 50-Suchen-Grenze, erzwungene explizite Suchen, das Suchprotokoll, Quellenpersistenz und eingebettete Wikimedia-Bilder. Der Testlauf verwendet keine echten NVIDIA- oder Suchmaschinen-Aufrufe.
- Ein isolierter Mock-Test bestätigte, dass ein Visionmodell nur nach erfolgreichem Chat-Aufgabentest in der Chat-Auswahl bleibt und ein Bildgenerierungsmodell nicht fälschlich als Chatmodell erscheint.
- Die offizielle NVIDIA-Modellübersicht und die Modellseiten für Vision sowie Bild-/Videogenerierung wurden gelesen.
- Es wurde kein echter NVIDIA-API-Aufruf ausgeführt. Damit sind API-Key-Zugriff, Account-Verfügbarkeit und Bildübertragung an den NVIDIA-Endpunkt noch nicht live bestätigt.
- Der eingebettete NVIDIA-Schlüssel wurde aus `server.py` entfernt. `config.json` wird beim Start um `NVIDIA_API_KEY`, `NVIDIA_ASR_FUNCTION_ID`, `TLS_CERT_FILE`, `TLS_KEY_FILE` und `TLS_HOST` ergänzt; der Server liest den API-Key und die Function-ID mit Umgebungsvariable als Fallback. `config.json` ist in `.gitignore` eingetragen. Vor einem Live-Test muss der bisherige Schlüssel rotiert und ein neuer lokal konfiguriert werden. Der Schlüsselwert wird hier absichtlich nicht wiedergegeben.
