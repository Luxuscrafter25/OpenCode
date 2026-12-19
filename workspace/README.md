# OpenChat Data Analysis

Lokale Datenanalyse-Anwendung für CSV- und JSON-Dateien.

## Start

```bash
cd workspace
npm install
npm start
```

Die Anwendung läuft standardmäßig auf `http://localhost:8001`.

## API

- `POST /api/upload` – CSV-/JSON-Datei hochladen
- `GET /api/preview` – Datenvorschau
- `GET /api/stats` – Statistiken
- `POST /api/filter` – Suche und Wertefilter
- `POST /api/aggregate` – Aggregation für Diagramme
- `POST /api/export/csv` – gefilterte Daten als CSV
- `POST /api/export/pdf` – gefilterte Daten als PDF
