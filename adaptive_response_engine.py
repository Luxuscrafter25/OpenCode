"""Backend contracts and validation for adaptive chat response blocks."""

import json
import re
import secrets
from functools import lru_cache
from urllib.parse import urlparse


SCHEMA_VERSION = "1.0"
MANIFEST_VERSION = "1.0"
MERMAID_RUNTIME_VERSION = "11.12.2"
APPEARANCE_SCHEMA = {
    "palette": "optional free-form label (string, max 80 chars)",
    "background": "optional #RGB or #RRGGBB; must be paired with text",
    "text": "optional #RGB or #RRGGBB; must be paired with background",
    "colors": "optional array of 1..12 #RGB or #RRGGBB colors",
    "category_colors": "optional map from exact category labels to Hex colors",
    "grid": "optional #RGB or #RRGGBB",
    "accent": "optional #RGB or #RRGGBB",
}
MAX_BLOCKS = 20
MAX_BLOCK_CHARS = 64000
MAX_TABLE_ROWS = 100
MAX_TABLE_COLUMNS = 16
MAX_CHART_POINTS = 60
MAX_MERMAID_CHARS = 32000
DEFAULT_CHART_COLORS = (
    "#6f9ee8", "#63b58b", "#d9a441", "#cb7659", "#a38bd1", "#57aeb1",
)


def _capability(
    capability_id, name, category, description, status="unavailable",
    schema=None, streaming=False, interactions=(), limitations="",
):
    return {
        "id": capability_id,
        "name": name,
        "category": category,
        "description": description,
        "status": status,
        "schema_version": SCHEMA_VERSION,
        "schema": schema or {"type": "object"},
        "streaming": bool(streaming),
        "interactions": list(interactions),
        "limitations": limitations,
    }


_CAPABILITY_LIST = [
    _capability("chart.bar", "Balkendiagramm", "visualization",
                "Vergleicht numerische Werte über Kategorien.", "available",
                {"labels": "string[]", "values": "number[]"}, True),
    _capability("chart.line", "Liniendiagramm", "visualization",
                "Zeigt einen Verlauf über geordnete Kategorien.", "available",
                {"labels": "string[]", "values": "number[]"}, True),
    _capability("chart.pie", "Kreisdiagramm", "visualization",
                "Zeigt Anteile eines Ganzen.", "available",
                {"labels": "string[]", "values": "nonnegative number[]"}, True),
    _capability("chart.scatter", "Streudiagramm", "visualization",
                "Zeigt Zusammenhänge zwischen numerischen Wertepaaren.", "available",
                {"points": "array<{x:number,y:number,label?:string}>"}, True),
    _capability("table.standard", "Tabelle", "data",
                "Zeigt beschriftete Spalten und strukturierte Daten.", "available",
                {"headers": "string[]", "rows": "array<scalar[]>"}, True),
    _capability("table.comparison", "Direkter Vergleich", "comparison",
                "Vergleicht Optionen anhand gemeinsamer Merkmale."),
    _capability("comparison.pros_cons", "Vor- und Nachteile", "comparison",
                "Stellt Vorteile und Nachteile gegenüber."),
    _capability("table.ranking", "Rangliste", "comparison",
                "Ordnet Einträge mit Rang und Kriterien."),
    _capability("diagram.flowchart", "Ablaufdiagramm", "diagram",
                "Zeigt Prozessschritte und Verbindungen.", "available",
                {"nodes": "array<{id:string,label:string}>",
                 "edges": "array<{from:string,to:string,label?:string}>"},
                True, limitations="Der vorhandene Renderer unterstützt nur einen begrenzten Knotensatz."),
    _capability("diagram.mermaid", "Mermaid-Diagramm", "diagram",
                "Rendert die von Mermaid unterstützten Diagrammtypen als validiertes SVG.",
                "available", {"source": "Mermaid-11.12.2-Definition, maximal 32.000 Zeichen"},
                True, limitations="Direktiven werden serverseitig abgelehnt; Mermaid validiert die Syntax vor SVG-Ausgabe."),
    _capability("timeline", "Zeitstrahl", "diagram",
                "Ordnet Ereignisse chronologisch."),
    _capability("diagram.hierarchy", "Hierarchie / Organigramm", "diagram",
                "Zeigt Eltern-Kind-Beziehungen."),
    _capability("diagram.network", "Netzwerkdiagramm", "diagram",
                "Zeigt beschriftete Knoten und Beziehungen."),
    _capability("math.formula", "Mathematische Formel", "mathematics",
                "Setzt einfache LaTeX-Ausdrücke.", "available",
                {"expression": "string"}, False,
                limitations="Unterstützt nur einen sicheren Teil der LaTeX-Syntax."),
    _capability("math.calculation", "Berechnung", "mathematics",
                "Zeigt Eingaben, Rechenschritte und Ergebnis."),
    _capability("math.function_plot", "Funktionsgraph", "mathematics",
                "Zeichnet eine Funktion mit benannten Achsen."),
    _capability("control.slider", "Schieberegler", "interaction",
                "Ändert einen begrenzten Zahlenwert.", interactions=("local_value",)),
    _capability("control.checkbox", "Kontrollkästchen", "interaction",
                "Markiert lokale Checklisten-Einträge.", interactions=("local_toggle",)),
    _capability("control.select", "Auswahlmenü", "interaction",
                "Wählt einen Wert aus einer begrenzten Liste.", interactions=("local_select",)),
    _capability("control.button", "Interaktiver Button", "interaction",
                "Löst ausschließlich registrierte lokale Aktionen aus."),
    _capability("media.image_group", "Bilder und Bildgruppen", "media",
                "Zeigt geprüfte Bildquellen als Gruppe."),
    _capability("cards.information", "Informationskarten", "data",
                "Fasst klar abgegrenzte Fakten in Karten zusammen."),
    _capability("map.location", "Landkarte", "geography",
                "Zeigt geographische Orte, sofern sichere Kartendaten verfügbar sind."),
    _capability("dashboard.metrics", "Kennzahlen-Dashboard", "data",
                "Ordnet geprüfte Kennzahlen mit Einheiten an.", "available",
                {"metrics": "array<{label:string,value:string|number,unit?:string}>"},
                False, limitations="Nur einfache, nicht interaktive Kennzahlen."),
    _capability("progress.indicator", "Fortschrittsanzeige", "data",
                "Zeigt einen nachvollziehbaren Fortschrittswert."),
    _capability("data.json", "JSON-Darstellung", "data",
                "Formatiert validierte JSON-Daten sicher."),
    _capability("code.block", "Code-Darstellung", "code",
                "Zeigt Code escaped und mit Syntaxhervorhebung an.", "available",
                {"language": "string", "code": "string"}, True),
    _capability("diagram.gantt", "Gantt-Diagramm", "planning",
                "Zeigt Aufgaben mit Zeiträumen und Abhängigkeiten."),
    _capability("chart.heatmap", "Heatmap", "visualization",
                "Zeigt numerische Intensität über zwei Dimensionen."),
    _capability("chart.radar", "Radar-Diagramm", "visualization",
                "Vergleicht mehrere Kennzahlen über gemeinsame Achsen."),
    _capability("chart.sankey", "Sankey-Diagramm", "visualization",
                "Zeigt gewichtete Flüsse zwischen Knoten."),
    _capability("diagram.tree", "Baumdiagramm", "diagram",
                "Zeigt hierarchische Verzweigungen."),
    _capability("diagram.mindmap", "Mindmap", "diagram",
                "Zeigt Ideen und ihre Beziehungen."),
    _capability("diagram.decision_tree", "Entscheidungsbaum", "diagram",
                "Zeigt Optionen und Entscheidungsergebnisse."),
    _capability("comparison.matrix", "Vergleichsmatrix", "comparison",
                "Vergleicht mehrere Optionen anhand mehrerer Kriterien."),
    _capability("analysis.swot", "SWOT-Analyse", "analysis",
                "Ordnet Stärken, Schwächen, Chancen und Risiken."),
    _capability("diagram.pyramid", "Pyramide", "diagram",
                "Zeigt geordnete Ebenen."),
    _capability("chart.funnel", "Funnel", "visualization",
                "Zeigt abnehmende Mengen über Stufen."),
    _capability("graph.network", "Netzwerkgraph", "diagram",
                "Zeigt beschriftete Knoten und gewichtete Beziehungen."),
    _capability("chart.boxplot", "Boxplot", "visualization",
                "Zeigt Quartile und Ausreißer einer Verteilung."),
    _capability("chart.histogram", "Histogramm", "visualization",
                "Zeigt Häufigkeiten numerischer Werte."),
    _capability("map.geographic", "Geografische Karte", "geography",
                "Zeigt Daten auf einer geografischen Karte."),
    _capability("calendar.events", "Kalender", "planning",
                "Ordnet datierte Ereignisse in einem Kalender."),
    _capability("board.kanban", "Kanban-Board", "planning",
                "Gruppiert Aufgaben nach Status."),
    _capability("code.diff", "Code-Diff", "code",
                "Zeigt Änderungen zwischen zwei Codeversionen."),
    _capability("file.create_pdf", "PDF-Datei", "file",
                "Erstellt ein geprüftes, dauerhaftes PDF aus vollständigem Markdown-Inhalt.",
                "available", {"title": "string", "content": "Markdown string"}, True),
    _capability("file.create_docx", "Word-Datei", "file",
                "Erstellt ein geprüftes, bearbeitbares Word-Dokument aus Markdown-Inhalt.",
                "available", {"title": "string", "content": "Markdown string"}, True),
    _capability("file.create_xlsx", "Excel-Datei", "file",
                "Erstellt eine geprüfte Excel-Arbeitsmappe aus strukturierten Tabellendaten.",
                "available", {"title": "string", "content": "Markdown tables"}, True),
    _capability("file.create_pptx", "PowerPoint-Datei", "file",
                "Erstellt eine geprüfte Präsentation aus gegliedertem Folieninhalt.",
                "available", {"title": "string", "content": "Markdown slides"}, True),
    _capability("file.export_pdf", "PDF-Export", "file",
                "Exportiert vorhandenen Dokumentinhalt als geprüftes PDF.",
                "available", {"title": "string", "content": "Markdown string"}, True),
    _capability("file.export_csv", "CSV-Export", "file",
                "Exportiert eine validierte Tabelle als UTF-8-CSV.",
                "available", {"title": "string", "content": "Markdown table"}, True),
    _capability("file.get_metadata", "Dateimetadaten", "file",
                "Liefert Metadaten einer dem angemeldeten Nutzer gehörenden Datei.",
                "available", {"artifact_id": "string"}, False),
    _capability("file.validate", "Dateiprüfung", "file",
                "Prüft Struktur und Inhalt einer generierten Datei vor der Bereitstellung.",
                "available", {"format": "pdf|docx|xlsx|pptx|csv", "content": "base64"},
                False),
    _capability("diagram.architecture", "Systemarchitektur", "diagram",
                "Zeigt Systemkomponenten und Kommunikationswege."),
    _capability("text.markdown", "Markdown-Text", "text",
                "Rendert sicheren, gestreamten Antworttext.", "available",
                {"content": "string"}, True),
    _capability("sources.list", "Quellen", "research",
                "Zeigt validierte Webquellen.", "available",
                {"sources": "array<{url:string,title?:string,domain?:string}>"},
                True),
    _capability("research.metrics", "Recherche-Status", "research",
                "Zeigt gefundene, gelesene und zitierte Quellen.", "available",
                {"found": "integer", "read": "integer", "cited": "integer"},
                True),
]

CAPABILITY_REGISTRY = {item["id"]: item for item in _CAPABILITY_LIST}


def register_capability(capability):
    """Register a capability only when its public contract is complete."""
    if not isinstance(capability, dict):
        raise ValueError("Capability muss ein Objekt sein.")
    capability_id = str(capability.get("id") or "")
    if not re.fullmatch(r"[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+", capability_id):
        raise ValueError("Capability-ID ist ungültig.")
    if capability_id in CAPABILITY_REGISTRY:
        raise ValueError("Capability-ID ist bereits registriert.")
    if capability.get("status") not in ("available", "partial", "unavailable", "disabled"):
        raise ValueError("Capability-Status ist ungültig.")
    required = ("name", "category", "description", "schema", "schema_version")
    if any(not capability.get(field) for field in required):
        raise ValueError("Capability-Vertrag ist unvollständig.")
    CAPABILITY_REGISTRY[capability_id] = dict(capability)
    compact_capability_manifest.cache_clear()


@lru_cache(maxsize=1)
def compact_capability_manifest():
    """Return a versioned, schema-free manifest suitable for model context."""
    capabilities = []
    for capability in CAPABILITY_REGISTRY.values():
        capabilities.append({
            "id": capability["id"],
            "name": capability["name"],
            "category": capability["category"],
            "status": capability["status"],
            "description": capability["description"],
            "schema_version": capability["schema_version"],
            "streaming": capability["streaming"],
        })
    return {
        "manifest_version": MANIFEST_VERSION,
        "application": "OpenChat",
        "diagram_runtime": {
            "name": "Mermaid",
            "version": MERMAID_RUNTIME_VERSION,
            "security_level": "strict",
        },
        "appearance_schema": APPEARANCE_SCHEMA,
        "capabilities": capabilities,
    }


def _candidate_ids(question, file_formats=None):
    text = str(question or "").lower()
    candidates = set()
    patterns = (
        (r"\b(?:balken|bar\s*chart|säulen|column\s*chart)\b", "chart.bar"),
        (r"\b(?:linien|verlauf|line\s*chart|zeitreihe)\b", "chart.line"),
        (r"\b(?:kreisdiagramm|tortendiagramm|anteile|pie\s*chart)\b", "chart.pie"),
        (r"\b(?:streudiagramm|scatter|zusammenhang|korrelation)\b", "chart.scatter"),
        (r"\b(?:tabelle|tabellarisch|vergleich|gegenüberstellung|vergleichstabelle)\b",
         "table.standard"),
        (r"\b(?:flussdiagramm|ablaufdiagramm|flowchart|prozessdiagramm)\b",
         "diagram.flowchart"),
        (r"\b(?:formel|gleichung|latex)\b", "math.formula"),
        (r"\b(?:quelle|quellen|recherche)\b", "sources.list"),
    )
    for pattern, capability_id in patterns:
        if re.search(pattern, text):
            candidates.add(capability_id)
    if re.search(
        r"\b(?:diagramm|diagram|visualis\w*|visualiz\w*|chart|grafik|"
        r"flowchart|mind\s*map|sequenzdiagram\w*|sequence diagram|"
        r"graph|network|netzwerk)\b",
        text,
    ):
        candidates.update(("chart.bar", "chart.line", "chart.pie", "chart.scatter"))
    if re.search(r"\b(?:datenanalyse|daten analys|dashboard|kennzahl)\b", text):
        candidates.update((
            "chart.bar", "chart.line", "table.standard", "dashboard.metrics",
        ))
    if re.search(r"\b(?:organigramm|hierarchie|mindmap|netzwerk|architektur)\b", text):
        candidates.add("diagram.flowchart")
    if re.search(
        r"\b(?:diagramm|diagram|visualis\w*|flowchart|mermaid|"
        r"sequenzdiagramm|sequenzdiagram|klassendiagramm|class diagram|"
        r"zustandsdiagramm|state diagram|entity[- ]relationship|"
        r"gantt|mindmap|timeline|zeitstrahl|quadrant|git graph|sankey|"
        r"architecture diagram|systemarchitektur|netzwerkgraph|baumdiagramm)\b",
        text,
    ):
        candidates.add("diagram.mermaid")
    for file_format in file_formats or ():
        if file_format == "csv":
            candidates.add("file.export_csv")
        elif file_format in ("pdf", "docx", "xlsx", "pptx"):
            candidates.add("file.create_" + file_format)
    if "pdf" in (file_formats or ()):
        candidates.add("file.export_pdf")
    return sorted(
        capability_id for capability_id in candidates
        if capability_id in CAPABILITY_REGISTRY
        and CAPABILITY_REGISTRY[capability_id]["status"] == "available"
    )


def response_planning_prompt(question, file_formats=None):
    """Add model planning context only for requests likely to benefit from blocks."""
    text = str(question or "").lower()
    file_formats = tuple(
        file_format for file_format in (file_formats or ())
        if file_format in ("pdf", "docx", "xlsx", "pptx", "csv")
    )
    has_planning_intent = bool(re.search(
        r"\b(?:diagramm|diagram|visualis\w*|chart|grafik|tabelle|vergleich|"
        r"rangliste|pros and cons|vorteile|nachteile|zeitstrahl|timeline|"
        r"ablaufdiagramm|flowchart|organigramm|hierarchie|netzwerk|network|"
        r"graph|mind\s*map|sequence diagram|class diagram|state diagram|er diagram|"
        r"formel|gleichung|berechnung|dashboard|kennzahl|heatmap|radar|sankey|"
        r"gantt|kanban|boxplot|histogramm|histogram|funnel|pyramide|"
        r"karte|kalender|swot|streudiagramm|kreisdiagramm|balkendiagramm|"
        r"liniendiagramm|funktionsgraph|entscheidung(?:sbaum)?|systemarchitektur)\b",
        text,
    ))
    candidates = _candidate_ids(text, file_formats)
    if not candidates and not has_planning_intent:
        return ""
    manifest = compact_capability_manifest()
    schemas = {
        capability_id: {
            "data": CAPABILITY_REGISTRY[capability_id]["schema"],
            "appearance": APPEARANCE_SCHEMA,
        }
        for capability_id in candidates
    }
    return (
        "\n\n## OpenChat Adaptive Response Engine "
        + MANIFEST_VERSION + "\n"
        "Wähle anhand der Nutzerintention, ob eine registrierte Darstellung echten Mehrwert bietet. "
        "Verwende nur Capabilities mit status=available; erfinde keine Funktionen für partial, "
        "unavailable oder disabled. Text und mehrere Blöcke dürfen kombiniert werden. "
        "Wenn du einen unterstützten strukturierten Block verwendest, gib ihn als eigenen "
        "Fenced-Block mit exakt diesem Marker aus: ```openchat-block, danach JSON, danach ```. "
        "JSON-Grundform: {\"type\":\"chart.bar\",\"title\":\"...\",\"appearance\":{...},"
        "\"data\":{...}}. "
        "Verwende die folgenden Schemata. Keine HTML-, CSS-, JavaScript- oder Aktionsdefinitionen. "
        "Wähle für eine Antwort eine passende Farbgestaltung anhand Thema, Datenbedeutung und "
        "Lesbarkeit. Nutze dieselbe appearance für alle visuellen Blöcke dieser Antwort und ordne "
        "gleichen Kategorien in allen Blöcken dieselben Farben zu. appearance ist optional und "
        "darf palette (freier Name), background und text (gemeinsam), colors (Hex-Farben), "
        "category_colors (exakte Kategoriebezeichnungen auf Hex-Farben), grid und accent "
        "enthalten. Verwende nur Hex-Farben im Format #RGB oder #RRGGBB; "
        "keine CSS-Funktionen, Variablen oder Farb-Wörter. Sorge für ausreichenden Kontrast. "
        "Nutze category_colors für wiederkehrende Kategorien, damit dieselbe Kategorie in "
        "allen Blöcken dieselbe Farbe erhält. "
        "Diagrammregeln: Wenn eine Visualisierung sinnvoll oder ausdrücklich gewünscht ist, "
        "liefere sie über eine verfügbare Capability und nicht standardmäßig als sichtbaren "
        "Diagramm- oder Mermaid-Codeblock. Nutze diagram.mermaid für Prozess-, Sequenz-, "
        "Klassen-, Zustands-, ER-, Gantt-, Mindmap-, Timeline-, Quadrant-, Git-, Sankey-, "
        "Architektur- und andere von Mermaid 11.12.2 unterstützte Diagrammarten. Nutze native "
        "chart.*-Capabilities für passende Zahlenreihen statt Mermaid-Code. Gib Mermaid-"
        "Quelltext nur aus, wenn der Nutzer ausdrücklich den Code anfordert; verwende dann "
        "einen kopierbaren ```mermaid-source Codeblock. Bei fehlenden Daten frage nach oder "
        "kennzeichne Beispieldaten als illustrativ. "
        "Erfinde keine Messwerte oder verifizierten Quellen. Nutze nur Daten aus der Anfrage "
        "oder kennzeichne Beispiele klar als illustrative Werte. Schreibe drei aufeinanderfolgende "
        "Backticks in JSON-Strings als \\u0060-Escapes. Wenn die passende Capability nicht "
        "available ist, antworte mit einer sicheren textuellen Alternative und behaupte nicht, "
        "dass der Renderer existiert. "
        "Die Block-ID, Reihenfolge, Datenherkunft und Nachrichtenzuordnung vergibt OpenChat.\n"
        + (
            "Dateiregeln: Der Nutzer hat ausdrücklich folgende Dateiformate angefordert: "
            + ", ".join(file_formats)
            + ". Erzeuge für jedes Format einen eigenen strukturierten Block mit dem dazu "
            "passenden file.create_*- oder file.export_csv-Typ und data.title sowie data.content. "
            "data.content muss den vollständigen Dateiinhalt enthalten, nicht nur eine "
            "Beschreibung oder einen Download-Link. Nutze für Excel echte Markdown-Tabellen "
            "mit Spaltenkopf und allen Zeilen; setze sichere Formeln nur dort ein, wo sie "
            "inhaltlich sinnvoll sind. Nutze für PowerPoint Folienabschnitte mit "
            "'## Folie: Titel' und verteile Inhalte lesbar. Bei mehreren Formaten muss "
            "derselbe vollständige Ausgangsinhalt verwendet werden. Keine Zeilen, Aufgaben, "
            "Zahlen, Formeln, Überschriften oder Quellen aus Nutzerdaten auslassen. "
            "Behaupte nicht, eine Datei sei erstellt, bevor OpenChat sie validiert und gespeichert hat. "
            "Gib keinen Generatorcode als sichtbaren Codeblock aus. "
            if file_formats else ""
        )
        + "Manifest: " + json.dumps(manifest, ensure_ascii=False, separators=(",", ":")) + "\n"
        "Schemata: " + json.dumps(schemas, ensure_ascii=False, separators=(",", ":"))
    )


def _scalar(value, field):
    if value is None or isinstance(value, (dict, list)):
        raise ValueError("%s muss ein einfacher Wert sein." % field)
    if isinstance(value, float) and not (float("-inf") < value < float("inf")):
        raise ValueError("%s muss endlich sein." % field)
    text = str(value)
    if len(text) > 4000:
        raise ValueError("%s ist zu lang." % field)
    return value


def _string_list(values, field, limit):
    if not isinstance(values, list) or not values or len(values) > limit:
        raise ValueError("%s muss eine nichtleere Liste mit höchstens %d Einträgen sein." %
                         (field, limit))
    result = []
    for value in values:
        if not isinstance(value, str) or not value.strip() or len(value) > 160:
            raise ValueError("%s enthält eine ungültige Beschriftung." % field)
        result.append(value.strip())
    return result


def _hex_rgb(value):
    if not isinstance(value, str) or not re.fullmatch(r"#[0-9A-Fa-f]{3}(?:[0-9A-Fa-f]{3})?", value):
        raise ValueError("Farben müssen Hex-Farben im Format #RGB oder #RRGGBB sein.")
    digits = value[1:]
    if len(digits) == 3:
        digits = "".join(char * 2 for char in digits)
    return tuple(int(digits[index:index + 2], 16) / 255.0 for index in (0, 2, 4))


def _relative_luminance(rgb):
    channels = tuple(
        value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4
        for value in rgb
    )
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


def _contrast_ratio(first, second):
    luminances = sorted(
        (_relative_luminance(_hex_rgb(first)), _relative_luminance(_hex_rgb(second))),
        reverse=True,
    )
    return (luminances[0] + 0.05) / (luminances[1] + 0.05)


def normalize_appearance(appearance):
    """Validate a model-selected, CSS-safe color palette and its contrast."""
    if appearance is None:
        return None
    if not isinstance(appearance, dict):
        raise ValueError("appearance muss ein Objekt sein.")
    allowed = {
        "palette", "background", "text", "colors", "category_colors", "grid", "accent",
    }
    if set(appearance) - allowed:
        raise ValueError("appearance enthält unbekannte Eigenschaften.")
    result = {}
    palette = appearance.get("palette")
    if palette is not None:
        if not isinstance(palette, str) or not palette.strip() or len(palette) > 80:
            raise ValueError("Der Palettenname ist ungültig.")
        result["palette"] = palette.strip()
    background = appearance.get("background")
    text = appearance.get("text")
    if (background is None) != (text is None):
        raise ValueError("background und text müssen gemeinsam angegeben werden.")
    if background is not None:
        _hex_rgb(background)
        _hex_rgb(text)
        if _contrast_ratio(background, text) < 4.5:
            raise ValueError("Text- und Hintergrundfarbe haben zu wenig Kontrast.")
        result["background"] = background.lower()
        result["text"] = text.lower()
    colors = appearance.get("colors")
    if colors is not None:
        if not isinstance(colors, list) or not 1 <= len(colors) <= 12:
            raise ValueError("colors muss 1 bis 12 Hex-Farben enthalten.")
        for color in colors:
            _hex_rgb(color)
        result["colors"] = [color.lower() for color in colors]
    category_colors = appearance.get("category_colors")
    if category_colors is not None:
        if not isinstance(category_colors, dict) or len(category_colors) > 100:
            raise ValueError("category_colors muss eine Zuordnung mit höchstens 100 Einträgen sein.")
        normalized_category_colors = {}
        for label, color in category_colors.items():
            if not isinstance(label, str) or not label.strip() or len(label) > 160:
                raise ValueError("category_colors enthält eine ungültige Kategorienbezeichnung.")
            _hex_rgb(color)
            normalized_category_colors[label] = color.lower()
        result["category_colors"] = normalized_category_colors
    for field in ("grid", "accent"):
        color = appearance.get(field)
        if color is not None:
            _hex_rgb(color)
            result[field] = color.lower()
    backgrounds = (
        [result["background"]]
        if "background" in result
        else ["#111110", "#f7f5f1", "#191817", "#efede8"]
    )
    contrast_colors = list(result.get("colors", []))
    if "background" in result and "colors" not in result:
        contrast_colors.extend(DEFAULT_CHART_COLORS)
    if "accent" in result:
        contrast_colors.append(result["accent"])
    contrast_colors.extend(result.get("category_colors", {}).values())
    for color in contrast_colors:
        if any(_contrast_ratio(color, surface) < 3.0 for surface in backgrounds):
            raise ValueError("appearance enthält eine Farbe mit zu geringem Kontrast.")
    if "grid" in result and any(
        _contrast_ratio(result["grid"], surface) < 1.35 for surface in backgrounds
    ):
        raise ValueError("grid ist auf der gewählten Oberfläche kaum sichtbar.")
    if not result:
        raise ValueError("appearance darf nicht leer sein.")
    return result


def _validate_data(capability_id, data):
    if not isinstance(data, dict):
        raise ValueError("Blockdaten müssen ein Objekt sein.")
    if re.fullmatch(r"file\.create_(?:pdf|docx|xlsx|pptx)|file\.export_(?:pdf|csv)",
                    capability_id):
        title = data.get("title")
        content = data.get("content")
        if not isinstance(title, str) or not title.strip() or len(title) > 120:
            raise ValueError("Dateititel muss 1 bis 120 Zeichen enthalten.")
        if not isinstance(content, str) or not content.strip() or len(content) > 60000:
            raise ValueError("Dateiinhalt muss 1 bis 60.000 Zeichen enthalten.")
        return {"title": title.strip(), "content": content}
    if capability_id == "file.get_metadata":
        artifact_id = data.get("artifact_id")
        if not isinstance(artifact_id, str) or not re.fullmatch(
                r"[A-Za-z0-9_-]{16,64}", artifact_id):
            raise ValueError("Dateireferenz ist ungültig.")
        return {"artifact_id": artifact_id}
    if capability_id == "file.validate":
        file_format = data.get("format")
        content = data.get("content")
        if file_format not in ("pdf", "docx", "xlsx", "pptx", "csv"):
            raise ValueError("Dateiformat für die Prüfung ist ungültig.")
        if not isinstance(content, str) or len(content) > 28000000:
            raise ValueError("Dateiinhalt für die Prüfung ist ungültig.")
        return {"format": file_format, "content": content}
    if capability_id in ("chart.bar", "chart.line", "chart.pie"):
        labels = _string_list(data.get("labels"), "labels", MAX_CHART_POINTS)
        values = data.get("values")
        if (not isinstance(values, list) or len(values) != len(labels)
                or any(not isinstance(value, (int, float)) or isinstance(value, bool)
                       or not float("-inf") < value < float("inf") for value in values)):
            raise ValueError("Diagrammwerte müssen endliche Zahlen passend zu den Labels sein.")
        if capability_id == "chart.pie" and any(value < 0 for value in values):
            raise ValueError("Kreisdiagrammwerte dürfen nicht negativ sein.")
        return {"labels": labels, "values": values}
    if capability_id == "chart.scatter":
        points = data.get("points")
        if not isinstance(points, list) or not points or len(points) > MAX_CHART_POINTS:
            raise ValueError("Streudiagramm benötigt 1 bis %d Punkte." % MAX_CHART_POINTS)
        normalized = []
        for point in points:
            if not isinstance(point, dict):
                raise ValueError("Streudiagrammpunkt ist ungültig.")
            x, y = point.get("x"), point.get("y")
            if any(not isinstance(value, (int, float)) or isinstance(value, bool)
                   or not float("-inf") < value < float("inf") for value in (x, y)):
                raise ValueError("Streudiagramm-Koordinaten müssen endliche Zahlen sein.")
            label = point.get("label", "")
            if not isinstance(label, str) or len(label) > 160:
                raise ValueError("Streudiagramm-Beschriftung ist ungültig.")
            normalized.append({"x": x, "y": y, "label": label})
        return {"points": normalized}
    if capability_id == "table.standard":
        headers = _string_list(data.get("headers"), "headers", MAX_TABLE_COLUMNS)
        rows = data.get("rows")
        if not isinstance(rows, list) or not rows or len(rows) > MAX_TABLE_ROWS:
            raise ValueError("Tabelle benötigt 1 bis %d Zeilen." % MAX_TABLE_ROWS)
        normalized_rows = []
        for row in rows:
            if not isinstance(row, list) or len(row) != len(headers):
                raise ValueError("Tabellenzeile passt nicht zu den Spalten.")
            normalized_rows.append([_scalar(value, "Tabellenzelle") for value in row])
        return {"headers": headers, "rows": normalized_rows}
    if capability_id == "diagram.flowchart":
        nodes = data.get("nodes")
        edges = data.get("edges", [])
        if not isinstance(nodes, list) or not nodes or len(nodes) > 30:
            raise ValueError("Ablaufdiagramm benötigt 1 bis 30 Knoten.")
        normalized_nodes = []
        node_ids = set()
        for node in nodes:
            if not isinstance(node, dict):
                raise ValueError("Ablaufdiagrammknoten ist ungültig.")
            node_id = node.get("id")
            label = node.get("label")
            if (not isinstance(node_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", node_id)
                    or node_id in node_ids or not isinstance(label, str)
                    or not label.strip() or len(label) > 160):
                raise ValueError("Ablaufdiagrammknoten enthält ungültige Daten.")
            node_ids.add(node_id)
            normalized_nodes.append({"id": node_id, "label": label.strip()})
        if not isinstance(edges, list) or len(edges) > 60:
            raise ValueError("Ablaufdiagrammkanten sind ungültig.")
        normalized_edges = []
        for edge in edges:
            if not isinstance(edge, dict):
                raise ValueError("Ablaufdiagrammkante ist ungültig.")
            source, target = edge.get("from"), edge.get("to")
            label = edge.get("label", "")
            if (not isinstance(source, str) or not isinstance(target, str)
                    or source not in node_ids or target not in node_ids
                    or source == target
                    or not isinstance(label, str) or len(label) > 160):
                raise ValueError("Ablaufdiagrammkante verweist auf ungültige Knoten.")
            normalized_edges.append({
                "from": source, "to": target, "label": label,
            })
        return {"nodes": normalized_nodes, "edges": normalized_edges}
    if capability_id == "diagram.mermaid":
        source = data.get("source")
        if (not isinstance(source, str) or not source.strip()
                or len(source) > MAX_MERMAID_CHARS):
            raise ValueError("Mermaid-Definition muss 1 bis 32.000 Zeichen enthalten.")
        if any(ord(char) < 32 and char not in "\r\n\t" for char in source):
            raise ValueError("Mermaid-Definition enthält ungültige Steuerzeichen.")
        if re.search(r"%%\s*\{", source):
            raise ValueError("Mermaid-Direktiven sind nicht erlaubt.")
        return {"source": source.strip()}
    if capability_id == "math.formula":
        expression = data.get("expression")
        if not isinstance(expression, str) or not expression.strip() or len(expression) > 1000:
            raise ValueError("Formelausdruck ist ungültig.")
        return {"expression": expression.strip()}
    if capability_id == "dashboard.metrics":
        metrics = data.get("metrics")
        if not isinstance(metrics, list) or not metrics or len(metrics) > 12:
            raise ValueError("Kennzahlen-Dashboard benötigt 1 bis 12 Werte.")
        normalized_metrics = []
        for metric in metrics:
            if not isinstance(metric, dict):
                raise ValueError("Kennzahl ist ungültig.")
            label = metric.get("label")
            unit = metric.get("unit", "")
            if (not isinstance(label, str) or not label.strip() or len(label) > 160
                    or not isinstance(unit, str) or len(unit) > 32):
                raise ValueError("Kennzahlbeschriftung oder Einheit ist ungültig.")
            value = _scalar(metric.get("value"), "Kennzahlwert")
            normalized_metrics.append({
                "label": label.strip(), "value": value, "unit": unit,
            })
        return {"metrics": normalized_metrics}
    if capability_id == "code.block":
        language = data.get("language", "text")
        code = data.get("code")
        if not isinstance(language, str) or not re.fullmatch(r"[A-Za-z0-9_+#.-]{1,32}", language):
            raise ValueError("Codesprache ist ungültig.")
        if not isinstance(code, str) or len(code) > 32000:
            raise ValueError("Codeblock ist ungültig oder zu groß.")
        return {"language": language, "code": code}
    if capability_id == "sources.list":
        sources = data.get("sources")
        if not isinstance(sources, list) or len(sources) > 30:
            raise ValueError("Quellenliste ist ungültig.")
        normalized = []
        for source in sources:
            if not isinstance(source, dict):
                raise ValueError("Quelle ist ungültig.")
            url = source.get("url")
            parsed = urlparse(str(url or ""))
            if parsed.scheme not in ("http", "https") or not parsed.hostname:
                raise ValueError("Quellen-URL muss HTTP oder HTTPS verwenden.")
            normalized.append({
                "url": url,
                "title": str(source.get("title") or "")[:300],
                "domain": str(source.get("domain") or parsed.hostname)[:180],
            })
        return {"sources": normalized}
    if capability_id == "research.metrics":
        result = {}
        for key in ("found", "read", "cited"):
            value = data.get(key, 0)
            if not isinstance(value, int) or isinstance(value, bool) or value < 0 or value > 10000:
                raise ValueError("Recherchekennzahl %s ist ungültig." % key)
            result[key] = value
        return result
    if capability_id == "text.markdown":
        content = data.get("content")
        if not isinstance(content, str) or len(content) > 32000:
            raise ValueError("Markdown-Block ist ungültig oder zu groß.")
        return {"content": content}
    raise ValueError("Für diese Capability ist keine Validierung verfügbar.")


def normalize_block(
    payload, message_id, order, provenance=None, trusted_sources=None,
):
    """Validate model data and attach backend-owned block identity and provenance."""
    if not isinstance(payload, dict):
        raise ValueError("Strukturierter Block muss ein JSON-Objekt sein.")
    capability_id = payload.get("type")
    if not isinstance(capability_id, str):
        raise ValueError("Capability-ID muss Text sein.")
    capability = CAPABILITY_REGISTRY.get(capability_id)
    if not capability:
        raise ValueError("Unbekannte Capability.")
    if capability["status"] != "available":
        raise ValueError("Capability ist nicht verfügbar.")
    if payload.get("schema_version", SCHEMA_VERSION) != SCHEMA_VERSION:
        raise ValueError("Schema-Version wird nicht unterstützt.")
    title = payload.get("title", "")
    if not isinstance(title, str) or len(title) > 160:
        raise ValueError("Blocktitel ist ungültig.")
    normalized_provenance = provenance or {
        "origin": "model_generated",
        "source_ids": [],
    }
    if not isinstance(normalized_provenance, dict):
        raise ValueError("Datenherkunft ist ungültig.")
    if normalized_provenance.get("origin") not in (
        "user_input", "file_data", "computed", "tool_result",
        "web_research", "model_generated", "illustrative",
    ):
        raise ValueError("Datenherkunft ist ungültig.")
    source_ids = normalized_provenance.get("source_ids", [])
    if not isinstance(source_ids, list) or any(
        not isinstance(item, str) or len(item) > 160 for item in source_ids
    ):
        raise ValueError("Quellenreferenz ist ungültig.")
    data = _validate_data(capability_id, payload.get("data"))
    appearance = normalize_appearance(payload.get("appearance"))
    if capability_id == "sources.list":
        if not isinstance(trusted_sources, list):
            raise ValueError("Quellenblöcke benötigen serverseitig geprüfte Quellen.")
        trusted_by_url = {
            str(source.get("url") or ""): source
            for source in trusted_sources if isinstance(source, dict)
        }
        selected = []
        for source in data["sources"]:
            trusted = trusted_by_url.get(source["url"])
            if not trusted:
                raise ValueError("Quellenblock enthält eine nicht verifizierte URL.")
            selected.append({
                "url": str(trusted.get("url") or ""),
                "title": str(trusted.get("title") or trusted.get("domain") or "")[:300],
                "domain": str(trusted.get("domain") or "")[:180],
            })
        data["sources"] = selected
    return {
        "schema_version": SCHEMA_VERSION,
        "message_id": str(message_id),
        "block_id": "block-" + secrets.token_urlsafe(12),
        "type": capability_id,
        "order": int(order),
        "status": "complete",
        "title": title.strip(),
        "data": data,
        "appearance": appearance,
        "provenance": {
            "origin": normalized_provenance["origin"],
            "source_ids": source_ids[:30],
        },
        "interactions": [],
        "metadata": {},
    }


def _fallback_fence(payload):
    return "```json\n" + payload.strip() + "\n```"


class StructuredBlockStreamParser:
    """Extract validated-protocol candidate fences without buffering ordinary prose."""

    start_marker = "```openchat-block"
    end_marker = "```"

    def __init__(self, max_chars=MAX_BLOCK_CHARS):
        self.max_chars = max_chars
        self.buffer = ""
        self.in_block = False

    def feed(self, text):
        self.buffer += str(text or "")
        events = []
        while self.buffer:
            if not self.in_block:
                marker_index = self.buffer.find(self.start_marker)
                if marker_index >= 0:
                    if marker_index:
                        events.append({"kind": "text", "text": self.buffer[:marker_index]})
                    self.buffer = self.buffer[marker_index + len(self.start_marker):]
                    self.buffer = re.sub(r"^\r?\n", "", self.buffer, count=1)
                    self.in_block = True
                    continue
                keep = 0
                max_suffix = min(len(self.buffer), len(self.start_marker) - 1)
                for size in range(1, max_suffix + 1):
                    if self.buffer.endswith(self.start_marker[:size]):
                        keep = size
                safe_end = len(self.buffer) - keep
                if safe_end:
                    events.append({"kind": "text", "text": self.buffer[:safe_end]})
                    self.buffer = self.buffer[safe_end:]
                break

            marker_index = self.buffer.find(self.end_marker)
            if marker_index < 0:
                if len(self.buffer) > self.max_chars:
                    events.append({
                        "kind": "text",
                        "text": _fallback_fence(self.buffer[:self.max_chars])
                            + "\n[Strukturierter Block wegen Größenlimit nicht verarbeitet.]\n",
                    })
                    self.buffer = self.buffer[self.max_chars:]
                    self.in_block = False
                    continue
                break
            payload = self.buffer[:marker_index]
            self.buffer = self.buffer[marker_index + len(self.end_marker):]
            self.in_block = False
            events.append({"kind": "candidate", "payload": payload.strip()})
        return events

    def finish(self):
        if self.in_block:
            remaining = _fallback_fence(self.buffer)
            self.buffer = ""
            self.in_block = False
            return remaining
        remaining = self.buffer
        self.buffer = ""
        return remaining
