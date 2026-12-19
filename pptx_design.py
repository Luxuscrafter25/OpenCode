# -*- coding: utf-8 -*-
"""Designsystem für PowerPoint-Exporte (Pi Chat / Lern-KI).

Die KI liefert Inhalt und Struktur als Markdown (`## Folie: Titel`, optionale
Metazeilen wie `**Layout:**`, `**Kennzahl:**`, `**Notiz:**`). Das Aussehen
bestimmt ausschließlich dieses Modul:

* feste Themes mit Rollenfarben und Schriftpaar, Theme-Farben/-Schriften werden
  in das echte Office-Theme der Datei geschrieben
* Layoutbibliothek auf Basis angepasster Folienlayouts (Titel, Abschnitt, Inhalt)
* Kontrastprüfung (WCAG AA, 4,5:1) für jede Textfarbe
* feste Schriftgrößenskala; zu viel Text wird verteilt statt verkleinert
* native, bearbeitbare PowerPoint-Diagramme und Tabellen
* Folienübergänge, Sprechernotizen, Bildnachweise

Das Modul kennt den Server nicht. Bildzugriff wird über `helpers` injiziert.
"""
import io
import math
import re
import zlib
import zipfile
from urllib.parse import urlparse

from lxml import etree
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LABEL_POSITION, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_SHAPE, MSO_SHAPE_TYPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.opc.constants import RELATIONSHIP_TYPE as RT
from pptx.oxml.ns import qn
from pptx.util import Inches, Pt

# ---------------------------------------------------------------------------
# Raster und Größenskala
# ---------------------------------------------------------------------------
SLIDE_W = 13.333
SLIDE_H = 7.5
MARGIN = 0.72
CW = SLIDE_W - 2 * MARGIN          # Inhaltsbreite
TITLE_TOP, TITLE_H = 0.42, 1.2     # Titelbereich (unterkante 1,62)
CONTENT_TOP = 2.05
CONTENT_BOTTOM = 6.7
CONTENT_H = CONTENT_BOTTOM - CONTENT_TOP
FOOTER_Y = 6.97

COVER_SIZES = (54, 50, 46, 44, 40, 36, 32)
TITLE_SIZES = (38, 36, 34, 32, 30, 28)
BODY_SIZES = (24, 22, 20, 18, 16)
MIN_SIZE = 14
CAPTION_SIZE = 12
MAX_BULLETS = 6
MAX_TABLE_ROWS = 8

# Mittlere Zeichenbreite (in em) je Schrift, zur Überlaufschätzung.
FONT_FACTOR = {
    "Calibri": 0.48, "Arial": 0.53, "Georgia": 0.55,
    "Trebuchet MS": 0.52, "Cambria": 0.52, "Verdana": 0.60,
}

# ---------------------------------------------------------------------------
# Farbwerkzeuge (WCAG)
# ---------------------------------------------------------------------------


def _norm(value):
    value = str(value or "").strip().lstrip("#").upper()
    return value if re.fullmatch(r"[0-9A-F]{6}", value) else "000000"


def _rgb(value):
    value = _norm(value)
    return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4))


def _hex(rgb):
    return "%02X%02X%02X" % tuple(max(0, min(255, int(round(c)))) for c in rgb)


def luminance(value):
    channels = []
    for c in _rgb(value):
        c = c / 255.0
        channels.append(c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


def contrast(a, b):
    la, lb = luminance(a), luminance(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def blend(a, b, t):
    ra, rb = _rgb(a), _rgb(b)
    return _hex(tuple(ra[i] + (rb[i] - ra[i]) * t for i in range(3)))


def ensure_contrast(fg, backgrounds, minimum=4.5):
    """Passt `fg` an, bis es gegen alle Hintergründe `minimum` erreicht."""
    if isinstance(backgrounds, str):
        backgrounds = [backgrounds]
    fg = _norm(fg)
    if all(contrast(fg, bg) >= minimum for bg in backgrounds):
        return fg
    white = min(contrast("FFFFFF", bg) for bg in backgrounds)
    black = min(contrast("000000", bg) for bg in backgrounds)
    target = "FFFFFF" if white >= black else "000000"
    for step in range(1, 21):
        candidate = blend(fg, target, step / 20.0)
        if all(contrast(candidate, bg) >= minimum for bg in backgrounds):
            return candidate
    return target


def on_color(background):
    """Beste Textfarbe (weiß/fast schwarz/schwarz) auf einer Fläche."""
    for candidate in ("FFFFFF", "0F172A", "000000"):
        if contrast(candidate, background) >= 4.5:
            return candidate
    return "FFFFFF" if contrast("FFFFFF", background) >= contrast("000000", background) else "000000"


def is_dark(value):
    return luminance(value) < 0.18


# ---------------------------------------------------------------------------
# Themes
# ---------------------------------------------------------------------------
_THEME_DEFS = {
    "modern-dunkel": dict(
        name="Modern Dunkel", bg="0B1220", surface="16213A", primary="2563EB",
        accent="22D3EE", text="E2E8F0", muted="94A3B8", title="F8FAFC",
        cover_bg="070D1A", cover_fg="F8FAFC", head_font="Trebuchet MS",
        body_font="Calibri", rounded=True),
    "clean-hell": dict(
        name="Clean Hell", bg="FFFFFF", surface="F1F5F9", primary="1E3A8A",
        accent="0EA5E9", text="1F2937", muted="5B6778", title="0F172A",
        cover_bg="F8FAFC", cover_fg="0F172A", head_font="Calibri",
        body_font="Calibri", rounded=True),
    "akademisch": dict(
        name="Akademisch", bg="FAF7F2", surface="EFE8DC", primary="7A1F2B",
        accent="B8860B", text="2B2B2B", muted="6B6359", title="4A1018",
        cover_bg="7A1F2B", cover_fg="FAF7F2", head_font="Georgia",
        body_font="Calibri", rounded=False),
    "business-blau": dict(
        name="Business Blau", bg="FFFFFF", surface="EEF3FB", primary="0B3D91",
        accent="F59E0B", text="1B2433", muted="5B677A", title="0B3D91",
        cover_bg="0B3D91", cover_fg="FFFFFF", head_font="Arial",
        body_font="Calibri", rounded=True),
    "kreativ": dict(
        name="Kreativ", bg="FFF8F1", surface="FFE8D6", primary="6D28D9",
        accent="F97316", text="2A1B3D", muted="6F5E85", title="5B21B6",
        cover_bg="6D28D9", cover_fg="FFFFFF", head_font="Trebuchet MS",
        body_font="Calibri", rounded=True),
    "minimal-schwarz-weiss": dict(
        name="Minimal Schwarz-Weiß", bg="FFFFFF", surface="F3F3F3", primary="111111",
        accent="E11D48", text="1A1A1A", muted="5E5E5E", title="000000",
        cover_bg="111111", cover_fg="FFFFFF", head_font="Arial",
        body_font="Arial", rounded=False),
    "natur-wald": dict(
        name="Natur Wald", bg="F7F8F3", surface="E8EEE5", primary="245344",
        accent="B7D66B", text="25332D", muted="59665E", title="193E33",
        cover_bg="173E35", cover_fg="FFFFFF", head_font="Georgia",
        body_font="Calibri", rounded=False),
    "editorial-bordeaux": dict(
        name="Editorial Bordeaux", bg="F8F5F2", surface="EEE7E1", primary="762B3F",
        accent="274766", text="29252A", muted="6B6060", title="642236",
        cover_bg="1C3450", cover_fg="FFFFFF", head_font="Georgia",
        body_font="Arial", rounded=False),
    "warm-sand": dict(
        name="Warm Sand", bg="FBF6ED", surface="F0E7D8", primary="8A4B32",
        accent="C69A3A", text="332B26", muted="72645A", title="713A28",
        cover_bg="633A2B", cover_fg="FFFFFF", head_font="Georgia",
        body_font="Calibri", rounded=True),
    "data-viz-dark": dict(
        name="Data Viz Dark", bg="0B1020", surface="151E32", primary="536DFE",
        accent="22D3EE", text="E5E7EB", muted="A1A1AA", title="F8FAFC",
        cover_bg="070B16", cover_fg="FFFFFF", head_font="Arial",
        body_font="Calibri", rounded=False),
}

_ADDITIONAL_THEME_VARIANTS = (
    ("Nordic Aurora", "F2F7F6", "E4EFEB", "155E63", "55B99A", "123F45", "Calibri", "Calibri", True),
    ("Midnight Teal", "101D24", "1A3038", "168A8A", "46D6C8", "0B2029", "Trebuchet MS", "Calibri", True),
    ("Cyber Neon", "101018", "1E1E2B", "7C3AED", "A3FF12", "090912", "Arial", "Arial", False),
    ("Deep Ocean", "0C1B2A", "142C40", "168AAD", "52D6D0", "071522", "Trebuchet MS", "Calibri", False),
    ("Graphite Lime", "171A18", "262C28", "8CBF26", "D6F36A", "101310", "Arial", "Arial", False),
    ("Cosmic Violet", "171128", "271B3E", "8B5CF6", "F0ABFC", "100B20", "Trebuchet MS", "Calibri", True),
    ("Arctic Blue", "F2F8FC", "E3EFF8", "1769AA", "42B7D7", "124B78", "Calibri", "Calibri", True),
    ("Midnight Rose", "21131C", "34202D", "C04470", "F29BB5", "190D16", "Georgia", "Calibri", False),
    ("Obsidian Gold", "171615", "282522", "B58A3A", "E5C575", "11100F", "Georgia", "Arial", False),
    ("Electric Indigo", "11142A", "20264A", "4F46E5", "38BDF8", "0B1023", "Arial", "Calibri", True),
    ("Sakura", "FFF7F8", "F9E6EA", "B8325B", "E987A8", "812344", "Georgia", "Calibri", True),
    ("Mediterranean", "F4FAF9", "E1F0ED", "087E78", "E2A83B", "07524F", "Georgia", "Calibri", False),
    ("Alpine Mist", "F5F8F5", "E7EEE8", "3F6B54", "A9C88A", "2C4E3D", "Georgia", "Calibri", False),
    ("Coral Studio", "FFF7F2", "FCE6DB", "C64D3B", "F28B68", "87372E", "Trebuchet MS", "Calibri", True),
    ("Lemon Editorial", "FFFDF2", "F5F0D8", "55522B", "C9A92E", "403E21", "Georgia", "Arial", False),
    ("Lavender Paper", "FAF8FF", "EEE9F8", "614B8D", "A58AD1", "443361", "Georgia", "Calibri", True),
    ("Citrus Fresh", "F7FBF1", "EAF2D9", "3D6B35", "D59E22", "2B5028", "Arial", "Calibri", True),
    ("Coastal Light", "F4FAFC", "E2F0F5", "28627A", "E18B62", "1C4659", "Calibri", "Calibri", False),
    ("Rose Quartz", "FCF7F8", "F3E8EC", "8F526B", "C98BA2", "633A4B", "Georgia", "Calibri", True),
    ("Mint Atelier", "F3FAF7", "E1F1EA", "27745A", "67B99B", "1B503F", "Trebuchet MS", "Calibri", True),
    ("Terracotta", "FBF5F1", "F0E3D9", "A64E35", "D18A55", "713826", "Georgia", "Calibri", False),
    ("Desert Dusk", "F8F2E9", "EDE0CF", "80523A", "C68D54", "593A2D", "Georgia", "Arial", False),
    ("Monsoon", "F4F7F8", "E3EAED", "355B6B", "5E9E9B", "263F4B", "Arial", "Calibri", False),
    ("Moss & Stone", "F5F6F1", "E6E9DE", "4E6246", "9A9F68", "354433", "Georgia", "Calibri", False),
    ("Harvest", "FFF8E9", "F2E7CA", "875321", "D19332", "603D20", "Georgia", "Calibri", True),
    ("Cocoa & Cream", "FBF7F2", "EEE5DA", "6D493B", "B67C5A", "4A332B", "Georgia", "Calibri", True),
    ("Slate Executive", "F5F7FA", "E6EBF1", "34465E", "4D84B5", "243246", "Arial", "Arial", False),
    ("Royal Burgundy", "FAF5F6", "EFE2E5", "7C263D", "B77B4B", "541A2B", "Georgia", "Calibri", False),
    ("Cobalt Signal", "F4F7FC", "E3EAF8", "1649A0", "E9A23B", "10336F", "Arial", "Calibri", True),
    ("Emerald Ledger", "F3F8F5", "E0ECE5", "146447", "B28B35", "104A36", "Georgia", "Arial", False),
    ("Copperline", "F8F5F2", "ECE5DF", "8B4F38", "C37C48", "603726", "Arial", "Calibri", False),
    ("Blueprint", "101E35", "1A3152", "2878C8", "F2C14E", "0A1528", "Arial", "Calibri", False),
    ("Signal Red", "171719", "28282B", "E23D3D", "FFC857", "101012", "Arial", "Arial", False),
    ("Studio Monochrome", "FFFFFF", "F0F0F0", "222222", "747474", "111111", "Arial", "Arial", False),
    ("Terminal Green", "101914", "1D2A21", "3F8F5B", "B5E48C", "0A120D", "Consolas", "Consolas", False),
    ("Aurora Gradient", "111827", "202D42", "7C4DFF", "20D6C7", "0A1220", "Trebuchet MS", "Calibri", True),
    ("Neon Tangerine", "171717", "282522", "F97316", "FACC15", "101010", "Arial", "Arial", True),
    ("Violet Atelier", "F8F5FC", "ECE5F4", "68429A", "D57BA8", "49306D", "Georgia", "Calibri", True),
    ("Blue Hour", "111827", "1C2A42", "4976B8", "E5B86B", "0B1322", "Georgia", "Calibri", False),
    ("Glacier", "F3FAFC", "E0F0F4", "397B8C", "79C8CF", "245666", "Calibri", "Calibri", True),
    ("Palm House", "F6F8F0", "E8EEDC", "446B45", "C6A84A", "2E4C35", "Georgia", "Calibri", False),
    ("Paper & Ink", "F7F5EF", "EAE7DE", "292D35", "A24732", "1A1D23", "Georgia", "Arial", False),
    ("Fjord", "EFF6F8", "DDE9EE", "365D70", "6AA6A3", "274451", "Arial", "Calibri", False),
    ("Peach Sorbet", "FFF8F4", "FBE8DE", "A84F45", "E99772", "773A36", "Trebuchet MS", "Calibri", True),
    ("Orchid Night", "191326", "2A1D3D", "A34FC4", "F0A6CA", "100B19", "Georgia", "Calibri", False),
    ("Steel & Amber", "F4F6F8", "E3E8ED", "46566A", "D49A2A", "303B49", "Arial", "Arial", False),
    ("Redwood", "F7F3EE", "EAE0D5", "704335", "B56D4D", "4C3028", "Georgia", "Calibri", False),
    ("Prism", "F7F7FC", "E9E8F4", "5845A5", "D65B8D", "3D3175", "Trebuchet MS", "Calibri", True),
    ("Industrial Blue", "F1F4F6", "DEE5E9", "31556D", "D17B35", "233E50", "Arial", "Arial", False),
    ("Night Market", "151521", "242437", "E04F8B", "F6B73C", "0D0D17", "Trebuchet MS", "Calibri", True),
)


def _theme_identifier(text):
    value = str(text or "").lower()
    value = value.replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    return re.sub(r"[^a-z0-9]", "", value)


for _theme_index, _variant in enumerate(_ADDITIONAL_THEME_VARIANTS, 1):
    (_name, _bg, _surface, _primary, _accent, _cover_bg,
     _head_font, _body_font, _rounded) = _variant
    _key = "extra-%02d-%s" % (_theme_index, _theme_identifier(_name))
    _foreground = "F1F5F9" if is_dark(_bg) else "1F2937"
    _muted = "A8B3C5" if is_dark(_bg) else "64748B"
    _THEME_DEFS[_key] = dict(
        name=_name, bg=_bg, surface=_surface, primary=_primary, accent=_accent,
        text=_foreground, muted=_muted, title=_foreground, cover_bg=_cover_bg,
        cover_fg=on_color(_cover_bg), head_font=_head_font, body_font=_body_font,
        rounded=_rounded,
    )

THEME_NAMES = [definition["name"] for definition in _THEME_DEFS.values()]
DEFAULT_THEME = "clean-hell"


def _theme_key(text):
    value = _theme_identifier(text)
    if not value:
        return None
    for key, definition in _THEME_DEFS.items():
        if (_theme_identifier(key) in value or _theme_identifier(definition["name"]) in value):
            return key
    rules = (
        ("dunkel", "modern-dunkel"), ("dark", "modern-dunkel"), ("modern", "modern-dunkel"),
        ("akadem", "akademisch"), ("wissenschaft", "akademisch"),
        ("business", "business-blau"), ("blau", "business-blau"),
        ("kreativ", "kreativ"), ("minimal", "minimal-schwarz-weiss"),
        ("schwarz", "minimal-schwarz-weiss"), ("clean", "clean-hell"), ("hell", "clean-hell"),
    )
    for needle, key in rules:
        if needle in value:
            return key
    return None



# ---------------------------------------------------------------------------
# Stile: Struktur und Dekor, unabhängig von den Farb-Themes
# ---------------------------------------------------------------------------
# cover  = Gestaltung der Titel-/Schlussfolie
# section= Aufbau der Abschnittsfolien
# mark   = Markierung unter/neben dem Folientitel
# deco   = Hintergrunddekor der Inhaltsfolien
# card   = Kartenstil (filled, outline, topbar, leftbar)
# alt    = Hintergrund wechselt zwischen Folien
_STYLE_DEFS = {
    "klassisch-orbs": dict(name="Klassisch Orbs", cover="orbs", section="left", mark="bar", deco="none", card="filled", alt=True),
    "magazin": dict(name="Magazin", cover="band", section="split", mark="long", deco="ribbon", card="leftbar", alt=False),
    "rahmen": dict(name="Rahmen", cover="frame", section="center", mark="dots", deco="frame", card="outline", alt=False),
    "skyline": dict(name="Skyline", cover="skyline", section="bar", mark="bar", deco="bottom-band", card="topbar", alt=True),
    "mosaik": dict(name="Mosaik", cover="blocks", section="top", mark="tag", deco="dotrow", card="filled", alt=False),
    "diagonale": dict(name="Diagonale", cover="diagonal", section="left", mark="side", deco="corner-tri", card="leftbar", alt=True),
    "ring": dict(name="Ring", cover="ring", section="center", mark="long", deco="half-circle", card="outline", alt=False),
    "punktraster": dict(name="Punktraster", cover="dots", section="split", mark="dots", deco="dotrow", card="topbar", alt=True),
    "treppe": dict(name="Treppe", cover="stairs", section="bar", mark="tag", deco="left-stripe", card="filled", alt=False),
    "zentriert": dict(name="Zentriert", cover="centered", section="center", mark="none", deco="top-band", card="topbar", alt=True),
    "dreieck": dict(name="Dreieck", cover="tri", section="left", mark="bar", deco="chevrons", card="filled", alt=False),
    "kopfband": dict(name="Kopfband", cover="band", section="top", mark="none", deco="top-band", card="outline", alt=False),
    "seitenband": dict(name="Seitenband", cover="split", section="split", mark="side", deco="left-stripe", card="leftbar", alt=True),
    "lesezeichen": dict(name="Lesezeichen", cover="orbs", section="bar", mark="dots", deco="ribbon", card="topbar", alt=False),
    "doppellinie": dict(name="Doppellinie", cover="frame", section="left", mark="long", deco="double-rule", card="outline", alt=True),
    "ecken": dict(name="Ecken", cover="tri", section="center", mark="none", deco="corner-tri", card="filled", alt=True),
    "orbit": dict(name="Orbit", cover="ring", section="top", mark="dots", deco="side-circles", card="filled", alt=False),
    "bauhaus": dict(name="Bauhaus", cover="blocks", section="bar", mark="side", deco="bottom-band", card="leftbar", alt=True),
    "linienraster": dict(name="Linienraster", cover="lines", section="left", mark="long", deco="double-rule", card="topbar", alt=False),
    "sonne": dict(name="Sonne", cover="sun", section="center", mark="bar", deco="corner-circle", card="filled", alt=True),
    "raute": dict(name="Raute", cover="diamonds", section="top", mark="dots", deco="chevrons", card="outline", alt=False),
    "streifen": dict(name="Streifen", cover="stripes", section="split", mark="side", deco="top-band", card="leftbar", alt=True),
    "terrasse": dict(name="Terrasse", cover="stairs", section="left", mark="tag", deco="frame", card="topbar", alt=False),
    "klar": dict(name="Klar", cover="centered", section="bar", mark="long", deco="none", card="outline", alt=False),
    "hexagon": dict(name="Hexagon", cover="hex", section="left", mark="block", deco="hex-row", card="filled", alt=True),
    "bogen": dict(name="Bogen", cover="arcs", section="center", mark="double", deco="bottom-steps", card="outline", alt=False),
    "pixel": dict(name="Pixel", cover="cornerblocks", section="top", mark="block", deco="corner-blocks", card="topbar", alt=True),
    "kreuzraster": dict(name="Kreuzraster", cover="cross", section="bar", mark="dots", deco="edge-dots", card="leftbar", alt=False),
    "wabe": dict(name="Wabe", cover="hex", section="split", mark="bar", deco="hex-row", card="topbar", alt=False),
    "quartal": dict(name="Quartal", cover="arcs", section="left", mark="long", deco="bottom-steps", card="filled", alt=True),
    "kachel": dict(name="Kachel", cover="cornerblocks", section="bar", mark="side", deco="corner-blocks", card="outline", alt=False),
    "gitter": dict(name="Gitter", cover="cross", section="top", mark="tag", deco="frame", card="filled", alt=True),
    "signal": dict(name="Signal", cover="skyline", section="center", mark="double", deco="edge-dots", card="leftbar", alt=False),
    "atlas": dict(name="Atlas", cover="sun", section="split", mark="block", deco="double-rule", card="topbar", alt=True),
    "monolith": dict(name="Monolith", cover="split", section="left", mark="none", deco="left-stripe", card="outline", alt=False),
    "kontur": dict(name="Kontur", cover="ring", section="bar", mark="double", deco="frame", card="topbar", alt=True),
    "fluss": dict(name="Fluss", cover="diagonal", section="center", mark="long", deco="bottom-steps", card="filled", alt=False),
    "mosaikwand": dict(name="Mosaikwand", cover="blocks", section="split", mark="dots", deco="corner-blocks", card="leftbar", alt=True),
    "pfeil": dict(name="Pfeil", cover="tri", section="top", mark="block", deco="chevrons", card="outline", alt=False),
    "galerie": dict(name="Galerie", cover="frame", section="center", mark="none", deco="none", card="filled", alt=False),
    "notizbuch": dict(name="Notizbuch", cover="lines", section="bar", mark="tag", deco="left-stripe", card="topbar", alt=False),
    "morgenrot": dict(name="Morgenrot", cover="sun", section="left", mark="bar", deco="corner-circle", card="leftbar", alt=True),
    "polar": dict(name="Polar", cover="stripes", section="center", mark="long", deco="top-band", card="outline", alt=False),
    "bluetenblatt": dict(name="Blütenblatt", cover="dots", section="top", mark="double", deco="side-circles", card="filled", alt=True),
    "kristall": dict(name="Kristall", cover="diamonds", section="split", mark="side", deco="corner-tri", card="topbar", alt=False),
    "block-nacht": dict(name="Block Nacht", cover="band", section="bar", mark="block", deco="bottom-band", card="filled", alt=True),
    "bruecke": dict(name="Brücke", cover="stairs", section="center", mark="long", deco="double-rule", card="outline", alt=False),
    "kompass": dict(name="Kompass", cover="hex", section="top", mark="dots", deco="dotrow", card="leftbar", alt=True),
    "grundriss": dict(name="Grundriss", cover="lines", section="left", mark="double", deco="frame", card="outline", alt=False),
    "zenit": dict(name="Zenit", cover="skyline", section="top", mark="block", deco="top-band", card="topbar", alt=True),
}
STYLE_NAMES = [d["name"] for d in _STYLE_DEFS.values()]
DEFAULT_STYLE = "klassisch-orbs"

# Stimmungen: Stichwörter -> passende Themes (nach Namen)
_MOODS = (
    (("ki ", "daten", "software", "digital", "tech", "code", "cyber", "algorithm", "computer",
      "cloud", "netzwerk", "roboter", "internet", "app", "programmier", "künstliche", "ai "),
     ("Modern Dunkel", "Data Viz Dark", "Cyber Neon", "Electric Indigo", "Aurora Gradient",
      "Terminal Green", "Blueprint", "Cosmic Violet", "Midnight Teal", "Deep Ocean")),
    (("natur", "umwelt", "klima", "pflanze", "tier", "wald", "öko", "nachhalt", "biolog",
      "garten", "landwirt", "wetter", "energie"),
     ("Natur Wald", "Nordic Aurora", "Alpine Mist", "Moss & Stone", "Palm House", "Mint Atelier",
      "Citrus Fresh", "Mediterranean", "Glacier")),
    (("unternehmen", "firma", "markt", "strategie", "umsatz", "vertrieb", "marketing", "business",
      "kunde", "finanz", "wirtschaft", "projekt", "budget", "management", "bilanz"),
     ("Business Blau", "Slate Executive", "Cobalt Signal", "Industrial Blue", "Steel & Amber",
      "Clean Hell", "Emerald Ledger", "Royal Burgundy", "Blue Hour")),
    (("geschichte", "literatur", "philosoph", "studie", "forschung", "universität", "theorie",
      "recht", "politik", "kultur", "sprache", "antike", "religion", "gesellschaft"),
     ("Akademisch", "Editorial Bordeaux", "Paper & Ink", "Lemon Editorial", "Lavender Paper",
      "Blue Hour", "Royal Burgundy", "Redwood")),
    (("design", "kunst", "kreativ", "musik", "film", "mode", "foto", "spiel", "party", "reise",
      "kinder", "marke", "event", "social"),
     ("Kreativ", "Sakura", "Coral Studio", "Peach Sorbet", "Prism", "Night Market",
      "Neon Tangerine", "Violet Atelier", "Rose Quartz", "Orchid Night")),
    (("essen", "kochen", "ernährung", "rezept", "wein", "kaffee", "handwerk", "architektur",
      "wohnen", "café", "restaurant", "backen"),
     ("Warm Sand", "Terracotta", "Desert Dusk", "Harvest", "Cocoa & Cream", "Redwood",
      "Copperline", "Midnight Rose", "Obsidian Gold")),
    (("medizin", "gesundheit", "physik", "chemie", "mathe", "labor", "wasser", "ozean", "meer",
      "weltraum", "planet", "astronom", "universum", "biologie", "anatomie"),
     ("Arctic Blue", "Coastal Light", "Fjord", "Monsoon", "Deep Ocean", "Glacier", "Clean Hell",
      "Cosmic Violet", "Midnight Teal")),
)


def _style_key(text):
    value = _theme_identifier(text)
    if not value:
        return None
    for key, definition in _STYLE_DEFS.items():
        if _theme_identifier(key) in value or _theme_identifier(definition["name"]) in value:
            return key
    return None


def choose_design(title, content, theme_key=None, style_key=None):
    """Wählt automatisch Theme und Stil passend zum Thema (deterministisch je Titel)."""
    text = (" %s %s " % (title, str(content or "")[:4000])).lower()
    seed = zlib.crc32(("%s|%s" % (title, str(content or "")[:600])).encode("utf-8"))
    if not style_key:
        keys = list(_STYLE_DEFS)
        style_key = keys[(seed >> 3) % len(keys)]
    if not theme_key:
        best, best_score = None, 0
        for words, names in _MOODS:
            score = sum(text.count(w) for w in words)
            if score > best_score:
                best, best_score = names, score
        if best:
            pool = [k for k, d in _THEME_DEFS.items() if d["name"] in best]
        else:
            pool = list(_THEME_DEFS)
        theme_key = pool[(seed >> 11) % len(pool)]
    return theme_key, style_key



def _finalize_theme(raw):
    t = dict(raw)
    for key in ("bg", "surface", "primary", "accent", "text", "muted", "title",
                "cover_bg", "cover_fg"):
        t[key] = _norm(t[key])
    t["dark"] = is_dark(t["bg"])
    both = [t["bg"], t["surface"]]
    t["text"] = ensure_contrast(t["text"], both)
    t["muted"] = ensure_contrast(t["muted"], both)
    t["title"] = ensure_contrast(t["title"], both)
    t["on_primary"] = on_color(t["primary"])
    t["on_accent"] = on_color(t["accent"])
    t["accent_text"] = ensure_contrast(t["accent"], both)
    t["primary_text"] = ensure_contrast(t["primary"], both)
    t["section_bg"] = t["primary"]
    t["section_fg"] = on_color(t["section_bg"])
    t["section_accent"] = ensure_contrast(t["accent"], t["section_bg"])
    t["cover_fg"] = ensure_contrast(t["cover_fg"], t["cover_bg"])
    t["cover_muted"] = ensure_contrast(blend(t["cover_fg"], t["cover_bg"], 0.25), t["cover_bg"])
    t["cover_accent"] = ensure_contrast(t["accent"], t["cover_bg"])
    t["border"] = blend(t["bg"], t["muted"], 0.25)
    t["factor_body"] = FONT_FACTOR.get(t["body_font"], 0.55)
    t["factor_head"] = FONT_FACTOR.get(t["head_font"], 0.55) * 1.08
    t["radius"] = 0.14 if t.get("rounded") else 0.0
    chart = [t["primary"], t["accent"], blend(t["primary"], t["accent"], 0.5),
             t["muted"], blend(t["primary"], t["bg"], 0.45), blend(t["accent"], t["bg"], 0.45)]
    t["chart_colors"] = [ensure_contrast(c, t["bg"], 3.0) for c in chart]
    return t


def theme_from_palette(palette):
    """Eigenes Theme aus alten Farbkonzept-Zeilen (Bestandsdaten ohne Theme-Zeile)."""
    base = dict(_THEME_DEFS[DEFAULT_THEME])
    mapping = {"primary": "primary", "secondary": "accent", "background": "bg",
               "light": "surface", "text": "text"}
    for source, target in mapping.items():
        if palette.get(source):
            base[target] = palette[source]
    base["title"] = base["primary"]
    base["cover_bg"] = base["primary"]
    base["cover_fg"] = palette.get("white") or "FFFFFF"
    base["name"] = "Eigenes Farbkonzept"
    return base


# ---------------------------------------------------------------------------
# Textmessung (Zeichenbudget)
# ---------------------------------------------------------------------------


def count_lines(text, width, size, factor):
    char_w = size / 72.0 * factor
    per_line = max(1, int(width / char_w))
    total = 0
    for paragraph in str(text).split("\n"):
        lines, current = 1, 0
        for word in paragraph.split():
            length = len(word)
            if current == 0:
                current = length
            elif current + 1 + length <= per_line:
                current += 1 + length
            else:
                lines += 1
                current = length
            while current > per_line:
                lines += 1
                current -= per_line
        total += lines
    return total


def text_height(text, width, size, factor, spacing=1.2):
    return count_lines(text, width, size, factor) * size * spacing / 72.0


def fit_size(text, width, max_height, sizes, factor, spacing=1.2):
    for size in sizes:
        if text_height(text, width, size, factor, spacing) <= max_height:
            return size
    return None


# ---------------------------------------------------------------------------
# Parser: Markdown -> Foliendaten
# ---------------------------------------------------------------------------


def _clean(value):
    value = re.sub(r"\*\*(.*?)\*\*", r"\1", str(value))
    value = re.sub(r"(?<!\*)\*([^*]+)\*(?!\*)", r"\1", value)
    return re.sub(r"`([^`]+)`", r"\1", value).strip()


def _tables(lines):
    rows = []
    for line in lines:
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if all(re.fullmatch(r":?-{3,}:?", cell.replace(" ", "")) for cell in cells if cell or True) \
                and any(cells):
            continue
        rows.append([_clean(cell) for cell in cells])
    return rows


def _layout_from_text(text):
    value = str(text or "").lower()
    rules = (
        (r"abschluss|fragen|danke|schlussfolie|schluss\b", "closing"),
        (r"agenda|gliederung|inhaltsverzeichnis|überblick-folie", "agenda"),
        (r"abschnitt|trenner|kapitel", "section"),
        (r"dashboard|leistungsübersicht|leistungsuebersicht|kennzahlenübersicht|kennzahlenuebersicht", "dashboard"),
        (r"kennzahl|große zahl|grosse zahl|zahl\b", "kpi"),
        (r"zitat", "quote"),
        (r"diagramm|chart|balken|säulen|saeulen|linien|torte|kreisdiagramm", "chart"),
        (r"tabelle", "table"),
        (r"zeitstrahl|timeline|zeitleiste", "timeline"),
        (r"flow|flussdiagramm|flussdiagram|workflow|ablaufdiagramm", "flow"),
        (r"prozess|ablauf|schritte|roadmap", "process"),
        (r"vergleich|gegenüber|gegenueber|pro.{0,6}contra", "compare"),
        (r"infografik|infographic|visualisierung|übersichtsgrafik|uebersichtsgrafik", "infographic"),
        (r"funnel|trichter", "funnel"),
        (r"quadrant|2x2|2\s*x\s*2", "quadrant"),
        (r"drei\s+spalten|3\s*spalten|dreispaltig", "cards3"),
        (r"zwei\s+spalten|2\s*spalten|zweispaltig", "cards2"),
        (r"karten|kacheln|spalten", "cards"),
        (r"vollbild|fullbleed|vollflächig|vollflaechig", "fullbleed"),
        (r"bild", "image"),
        (r"titelfolie|titel\b|cover", "cover"),
        (r"stichpunkt|liste", "bullets"),
    )
    for pattern, key in rules:
        if re.search(pattern, value):
            return key
    return None


def _chart_kind(text):
    value = str(text or "").lower()
    if re.search(r"torte|kreis|pie|donut", value):
        return "pie"
    if re.search(r"linie|line|verlauf", value):
        return "line"
    if re.search(r"gestapelt|stacked", value):
        return "stacked"
    if re.search(r"säule|saeule|column", value):
        return "column"
    if re.search(r"balken|horizontal|ranking", value):
        return "bar"
    return "bar"


def _meta(line):
    match = re.match(r"^\*\*\s*([^*:]{2,40}?)\s*:?\s*\*\*\s*:?\s*(.*)$", line)
    if not match:
        match = re.match(
            r"^(Theme|Stil|Style|Animation|Animationen|Layout|Design|Bild|Kennzahl|Kennzahlen|Diagramm|Notiz|Notizen|"
            r"Sprechernotiz|Übergang|Uebergang)\s*:\s*(.*)$", line, re.IGNORECASE)
    if not match:
        return None
    label, value = match.group(1).strip().lower(), match.group(2).strip()
    if label == "theme":
        return "theme", value
    if label in ("stil", "style"):
        return "style", value
    if label.startswith("animation"):
        return "animation", value
    if "übergang" in label or "uebergang" in label:
        return "transition", value
    if label.startswith("layout"):
        return "layout", value
    if label.startswith("bild"):
        return "image", value
    if label.startswith("kennzahl"):
        return "kpi", value
    if label.startswith("diagramm"):
        return "chart", value
    if "notiz" in label:
        return "notes", value
    if "design" in label:
        return "design", value
    return None


def _split_head(raw):
    raw = str(raw).strip()
    match = re.match(r"^\*\*(.{1,60}?)\*\*\s*[:–—-]?\s*(.*)$", raw)
    if match and match.group(2):
        return _clean(match.group(1)).rstrip(":"), _clean(match.group(2))
    match = re.match(r"^([^:.!?|]{2,36}):\s+(\S.*)$", _clean(raw))
    if match:
        return match.group(1).strip(), match.group(2).strip()
    return None, _clean(raw)


def _parse_number(value):
    text = str(value or "").strip()
    match = re.match(r"^[-+]?\s*\d[\d.,\s]*", text)
    if not match:
        return None
    number = match.group(0).replace(" ", "").strip()
    if re.fullmatch(r"[-+]?\d{1,3}(\.\d{3})+(,\d+)?", number):
        number = number.replace(".", "").replace(",", ".")
    elif "," in number and "." in number:
        number = number.replace(",", "")
    elif "," in number:
        number = number.replace(",", ".")
    try:
        return float(number)
    except ValueError:
        return None


def parse_deck(content, title):
    deck = {"theme": None, "style": None, "animation": None, "transition": None, "palette_lines": []}
    slides = []
    current = None
    lines = str(content or "").splitlines()
    index = 0
    while index < len(lines):
        line = lines[index].strip()
        index += 1
        heading = re.match(r"^(#{1,2})\s+(.*)$", line)
        if heading and (len(heading.group(1)) == 2
                        or re.match(r"^Folie(?:\s+\d+)?\s*:", heading.group(2), re.IGNORECASE)):
            if current:
                slides.append(current)
            slide_title = re.sub(
                r"^Folie(?:\s+\d+)?\s*:\s*", "", heading.group(2).strip(), flags=re.IGNORECASE)
            current = {"title": _clean(slide_title) or title, "hint": None, "image_id": "",
                       "items": [], "kpis": [], "quote": None, "chart": None, "notes": ""}
            continue
        meta = _meta(line)
        if meta:
            key, value = meta
            if key == "theme":
                deck["theme"] = deck["theme"] or value
                continue
            if key == "animation":
                deck["animation"] = deck["animation"] or value
                continue
            if key == "style":
                deck["style"] = deck["style"] or value
                continue
            if key == "transition":
                deck["transition"] = value
                continue
            if current is None:
                continue
            if key == "layout":
                current["hint"] = _layout_from_text(value) or current["hint"]
            elif key == "design":
                explicit = re.search(r"layout\s*:\s*([^;]+)", value, re.IGNORECASE)
                hint = _layout_from_text(explicit.group(1) if explicit else value)
                if hint and not current["hint"]:
                    current["hint"] = hint
            elif key == "image":
                image = re.match(r"([a-z0-9_-]+)", value, re.IGNORECASE)
                if image:
                    current["image_id"] = image.group(1).lower()
            elif key == "kpi":
                if "|" in value:
                    number, label = [part.strip() for part in value.split("|", 1)]
                else:
                    parts = re.split(r"\s+[–—-]\s+", value, maxsplit=1)
                    number, label = parts[0].strip(), (parts[1].strip() if len(parts) > 1 else "")
                if number:
                    current["kpis"].append((_clean(number)[:24], _clean(label)[:90]))
            elif key == "chart":
                current["chart"] = _chart_kind(value)
            elif key == "notes":
                current["notes"] = (current["notes"] + " " + _clean(value)).strip()
            continue
        if current is None:
            if line:
                deck["palette_lines"].append(line)
            continue
        if not line or re.fullmatch(r"-{3,}", line):
            continue
        if line.startswith(">"):
            quote = line.lstrip("> ").strip()
            if current["quote"] is None:
                current["quote"] = quote
            else:
                current["quote"] += " " + quote
            continue
        group = re.match(r"^#{3,6}\s+(.*)$", line)
        if group:
            current["items"].append({"type": "group", "text": _clean(group.group(1))})
            continue
        if "|" in line:
            block = [line]
            while index < len(lines) and "|" in lines[index]:
                block.append(lines[index].strip())
                index += 1
            rows = _tables(block)
            if len(block) > 1 and rows:
                current["items"].append({"type": "table", "rows": rows})
                continue
            line = " ".join(block)
        is_bullet = bool(re.match(r"^(?:[-*+]|\d+[.)])\s+", line))
        raw = re.sub(r"^(?:[-*+]|\d+[.)])\s+", "", line)
        text = _clean(raw)
        if text:
            current["items"].append(
                {"type": "bullet" if is_bullet else "text", "text": text, "raw": raw})
    if current:
        slides.append(current)
    if not slides:
        fallback = {"title": title, "hint": None, "image_id": "", "items": [], "kpis": [],
                    "quote": None, "chart": None, "notes": ""}
        for line in deck["palette_lines"]:
            if re.match(r"^#\s+", line):
                fallback["title"] = _clean(re.sub(r"^#\s+", "", line)) or title
                continue
            if re.search(r"#[0-9a-f]{6}", line, re.IGNORECASE) or _meta(line):
                continue
            raw = re.sub(r"^(?:[-*+]|\d+[.)])\s+", "", line)
            if _clean(raw):
                fallback["items"].append({"type": "bullet", "text": _clean(raw), "raw": raw})
        slides.append(fallback)
        deck["palette_lines"] = []
    return deck, slides


def legacy_palette(lines):
    palette = {}
    for line in lines:
        colors = re.findall(r"#[0-9a-fA-F]{6}\b", line)
        if not colors:
            continue
        label = re.sub(r"[*`]", "", line).lower()
        value = colors[0][1:].upper()
        if "primär" in label or "hauptfarbe" in label:
            palette["primary"] = value
        elif "sekundär" in label or "akzent" in label or "hervorhebung" in label:
            palette["secondary"] = value
        elif "fliesstext" in label or "fließtext" in label or "textfarbe" in label:
            palette["text"] = value
        elif "schrift auf dunklem" in label:
            palette["white"] = value
        elif "hintergrund" in label:
            palette["background"] = value
            if len(colors) > 1:
                palette["light"] = colors[1][1:].upper()
    return palette


# ---------------------------------------------------------------------------
# Foliendramaturgie: Layoutwahl, Aufteilen, Abwechslung
# ---------------------------------------------------------------------------


def _text_items(slide):
    return [i for i in slide["items"] if i["type"] in ("bullet", "text")]


def _groups(slide):
    groups, current = [], None
    for item in slide["items"]:
        if item["type"] == "group":
            current = {"title": item["text"], "items": []}
            groups.append(current)
        elif item["type"] in ("bullet", "text") and current is not None:
            current["items"].append(item)
    return groups


def _numeric_table(rows):
    if len(rows) < 3 or len(rows[0]) < 2:
        return False
    data = rows[1:]
    columns = max(len(r) for r in rows)
    numeric = 0
    for column in range(1, columns):
        values = [_parse_number(r[column]) if column < len(r) else None for r in data]
        if sum(v is not None for v in values) >= max(2, int(len(values) * 0.8)):
            numeric += 1
    return numeric >= 1 and len(data) <= 12 and numeric <= 6


def infer_chart_kind(rows, title=""):
    """Choose a chart that matches the table's semantics and numeric shape."""
    if not _numeric_table(rows):
        return None
    header = " ".join(str(cell) for cell in rows[0]).lower()
    context = (str(title or "") + " " + header).lower()
    categories = [str(row[0]).strip() for row in rows[1:] if row]
    values = [
        _parse_number(row[1]) for row in rows[1:]
        if len(row) > 1 and _parse_number(row[1]) is not None
    ]
    if not values:
        return None
    if (len(values) <= 6 and all(value >= 0 for value in values)
            and (re.search(r"anteil|verteilung|marktanteil|prozent|share|mix|composition", context)
                 or 98 <= sum(values) <= 102)):
        return "pie"
    if re.search(r"zeit|trend|entwicklung|verlauf|jahr|monat|quartal|date|year|month", context) \
            or any(re.search(r"\b(?:19|20)\d{2}\b|\bQ[1-4]\b", item, re.IGNORECASE)
                   for item in categories):
        return "line"
    return "bar"


def choose_kind(slide, index, total):
    hint = slide["hint"]
    tables = [i for i in slide["items"] if i["type"] == "table"]
    texts = _text_items(slide)
    if index == 0 and total > 1 and (
            hint in (None, "cover", "bullets", "image", "closing")
            or (hint == "fullbleed" and not slide["image_id"])):
        return "cover"
    if hint == "closing":
        return "closing"
    if hint == "dashboard":
        return "dashboard"
    if hint == "infographic":
        if tables:
            return "chart" if slide["chart"] and _numeric_table(tables[0]["rows"]) else "table"
        return "infographic"
    if hint == "timeline":
        if texts:
            return "process"
    if slide["kpis"]:
        return "kpi"
    if slide["quote"]:
        return "quote"
    if tables:
        if _numeric_table(tables[0]["rows"]) and (
                hint == "chart" or slide["chart"] or infer_chart_kind(
                    tables[0]["rows"], slide["title"])):
            return "chart"
        return "table"
    if hint in ("funnel", "timeline", "quadrant", "flow", "infographic"):
        return hint
    if hint == "section":
        return "section"
    if hint == "agenda":
        return "agenda"
    if hint == "process" and texts:
        return "process"
    groups = _groups(slide)
    if hint in ("compare", "cards2", "cards3") and groups:
        return "groups"
    if groups and len(groups) >= 2:
        return "groups"
    if hint == "fullbleed" and slide["image_id"]:
        return "fullbleed"
    if hint in ("cards", "cards2", "cards3", "compare") and len(texts) >= 2:
        return "cards"
    if len(texts) == 1 and not slide["image_id"]:
        return "statement"
    if 2 <= len(texts) <= 4 and not slide["image_id"] and sum(
            1 for t in texts if _split_head(t.get("raw", t["text"]))[0]) >= 2:
        return "cards"
    return "bullets"


def _balanced_chunks(seq, parts):
    size = math.ceil(len(seq) / float(parts))
    return [seq[i:i + size] for i in range(0, len(seq), size)]


def _suffix(title, number, parts):
    return "%s (%d/%d)" % (title, number, parts) if parts > 1 else title


def bullets_fit(texts, width, height, factor):
    """Kleinste nötige Schrift, bei der alle Zeilen untergebracht werden."""
    for size in BODY_SIZES:
        total = sum(text_height(t, width - 0.45, size, factor) + 0.26 for t in texts)
        if total <= height:
            return size
    return None


def cards_geometry(count, area_h=CONTENT_H, area_w=CW):
    columns = 2 if count in (2, 4) else 3
    columns = min(columns, count) if count < 3 else columns
    rows = math.ceil(count / float(columns))
    gap = 0.3
    width = (area_w - gap * (columns - 1)) / columns
    height = min(3.9, (area_h - gap * (rows - 1)) / rows)
    return columns, rows, gap, width, height


def cards_size(items, count, factor):
    columns, rows, gap, width, height = cards_geometry(count)
    inner_w, inner_h = width - 0.64, height - 1.15
    for head_size, body_size in ((20, 18), (18, 16), (16, 14)):
        fits = True
        for item in items:
            head, body = _split_head(item.get("raw", item["text"]))
            used = 0.0
            if head:
                used += text_height(head, inner_w, head_size, factor * 1.08) + 0.08
            used += text_height(body, inner_w, body_size, factor)
            if used > inner_h:
                fits = False
                break
        if fits:
            return head_size, body_size
    return None


def plan_slides(slides, theme, report):
    plan = []
    total = len(slides)
    section_no = 0
    factor = theme["factor_body"]
    titles = [s["title"] for s in slides]
    for index, slide in enumerate(slides):
        kind = choose_kind(slide, index, total)
        base = dict(slide, kind=kind)
        pieces = []
        texts = _text_items(slide)
        if kind == "section":
            section_no += 1
            base["section_no"] = section_no
        if kind == "agenda" and not texts:
            auto = []
            for other_index in range(index + 1, total):
                other = slides[other_index]
                if other["hint"] in ("closing", "agenda") or not other["title"]:
                    continue
                auto.append({"type": "bullet", "text": other["title"], "raw": other["title"]})
            base["items"] = auto[:12]
        if kind in ("bullets", "cards"):
            if kind == "bullets":
                width = CW - (5.2 if slide["image_id"] else 0.0)
                parts = max(1, math.ceil(len(texts) / float(MAX_BULLETS)))
                while parts < 5:
                    chunks = _balanced_chunks(texts, parts)
                    if all(bullets_fit([t["text"] for t in c], width, CONTENT_H, factor)
                           for c in chunks):
                        break
                    parts += 1
            else:
                parts = max(1, math.ceil(len(texts) / 6.0))
                while parts < 5:
                    chunks = _balanced_chunks(texts, parts)
                    if all(cards_size(c, len(c), factor) for c in chunks):
                        break
                    parts += 1
            chunks = _balanced_chunks(texts, parts) if texts else [[]]
            for number, chunk in enumerate(chunks, 1):
                piece = dict(base, items=chunk, title=_suffix(slide["title"], number, len(chunks)))
                if number > 1:
                    piece["image_id"] = ""
                    piece["notes"] = ""
                pieces.append(piece)
            if len(chunks) > 1:
                report.append("Folie '%s' wurde auf %d Folien verteilt." % (slide["title"], len(chunks)))
        elif kind == "groups":
            groups = _groups(slide)
            chunks = _balanced_chunks(groups, math.ceil(len(groups) / 3.0)) if len(groups) > 4 else [groups]
            for number, chunk in enumerate(chunks, 1):
                pieces.append(dict(base, groups=chunk, title=_suffix(slide["title"], number, len(chunks)),
                                   notes=slide["notes"] if number == 1 else ""))
        elif kind == "table":
            table = next(i for i in slide["items"] if i["type"] == "table")
            header, data = table["rows"][0], table["rows"][1:]
            if len(data) > MAX_TABLE_ROWS:
                parts = math.ceil(len(data) / float(MAX_TABLE_ROWS))
                chunks = _balanced_chunks(data, parts)
            else:
                chunks = [data]
            for number, chunk in enumerate(chunks, 1):
                pieces.append(dict(base, rows=[header] + chunk,
                                   title=_suffix(slide["title"], number, len(chunks)),
                                   notes=slide["notes"] if number == 1 else ""))
        elif kind == "chart":
            table = next(i for i in slide["items"] if i["type"] == "table")
            base["rows"] = table["rows"]
            pieces.append(base)
        elif kind == "process":
            chunks = _balanced_chunks(texts, math.ceil(len(texts) / 7.0)) if len(texts) > 7 else [texts]
            for number, chunk in enumerate(chunks, 1):
                pieces.append(dict(base, items=chunk, title=_suffix(slide["title"], number, len(chunks)),
                                   notes=slide["notes"] if number == 1 else ""))
        elif kind == "kpi":
            kpis = slide["kpis"]
            chunks = _balanced_chunks(kpis, math.ceil(len(kpis) / 4.0))
            for number, chunk in enumerate(chunks, 1):
                pieces.append(dict(base, kpis=chunk, title=_suffix(slide["title"], number, len(chunks)),
                                   notes=slide["notes"] if number == 1 else ""))
        elif kind in ("funnel", "timeline", "flow", "quadrant", "infographic", "dashboard"):
            maximum = {"funnel": 5, "timeline": 5, "flow": 4,
                       "quadrant": 4, "infographic": 6, "dashboard": 6}[kind]
            sequence = slide["kpis"] if kind == "dashboard" and slide["kpis"] else texts
            chunks = (_balanced_chunks(sequence, math.ceil(len(sequence) / float(maximum)))
                      if sequence else [[]])
            for number, chunk in enumerate(chunks, 1):
                updates = {"title": _suffix(slide["title"], number, len(chunks)),
                           "notes": slide["notes"] if number == 1 else ""}
                if kind == "dashboard" and slide["kpis"]:
                    updates["kpis"] = chunk
                else:
                    updates["items"] = chunk
                pieces.append(dict(base, **updates))
            if len(chunks) > 1:
                report.append("Folie '%s' wurde für das Layout '%s' auf %d Folien verteilt." % (
                    slide["title"], kind, len(chunks)))
        else:
            pieces.append(base)
        plan.extend(pieces)
    # Abwechslung: nie mehr als zwei gleiche Layouts hintereinander.
    swap = {"bullets": "cards", "cards": "bullets"}
    for index in range(2, len(plan)):
        a, b, c = plan[index - 2], plan[index - 1], plan[index]
        if a["kind"] == b["kind"] == c["kind"] and c["kind"] in swap:
            texts = c["items"]
            if c["kind"] == "bullets" and 2 <= len(texts) <= 6 and not c["image_id"] \
                    and cards_size(texts, len(texts), factor):
                c["kind"] = "cards"
            elif c["kind"] == "cards" and bullets_fit([t["text"] for t in texts], CW, CONTENT_H, factor):
                c["kind"] = "bullets"
    return plan


# ---------------------------------------------------------------------------
# Office-Theme, Master und Layouts
# ---------------------------------------------------------------------------
A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main"


def _a(tag):
    return "{%s}%s" % (A_NS, tag)


def apply_theme(prs, theme):
    master = prs.slide_master
    theme_part = master.part.part_related_by(RT.THEME)
    root = etree.fromstring(theme_part.blob)
    root.set("name", theme["name"])
    elements = root.find(_a("themeElements"))
    scheme = elements.find(_a("clrScheme"))
    scheme.set("name", theme["name"])
    if theme["dark"]:
        values = [theme["bg"], theme["text"], theme["surface"], theme["title"]]
    else:
        values = [theme["text"], theme["bg"], theme["title"], theme["surface"]]
    values += [theme["primary"], theme["accent"], blend(theme["primary"], theme["accent"], 0.5),
               theme["muted"], blend(theme["primary"], theme["bg"], 0.4),
               blend(theme["accent"], theme["bg"], 0.4), theme["primary_text"], theme["muted"]]
    names = ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4",
             "accent5", "accent6", "hlink", "folHlink"]
    for child in list(scheme):
        scheme.remove(child)
    for name, value in zip(names, values):
        node = etree.SubElement(scheme, _a(name))
        etree.SubElement(node, _a("srgbClr")).set("val", value)
    fonts = elements.find(_a("fontScheme"))
    fonts.set("name", theme["name"])
    fonts.find(_a("majorFont")).find(_a("latin")).set("typeface", theme["head_font"])
    fonts.find(_a("minorFont")).find(_a("latin")).set("typeface", theme["body_font"])
    theme_part._blob = etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)
    clr_map = master._element.find(qn("p:clrMap"))
    if theme["dark"]:
        clr_map.set("bg1", "dk1")
        clr_map.set("tx1", "lt1")
        clr_map.set("bg2", "dk2")
        clr_map.set("tx2", "lt2")


def _style_layout_placeholder(placeholder, size, color, bold, align="l", anchor=None):
    txbody = placeholder._element.txBody
    lst = txbody.find(qn("a:lstStyle"))
    for child in list(lst):
        lst.remove(child)
    level = etree.SubElement(lst, qn("a:lvl1pPr"))
    level.set("algn", align)
    level.set("marL", "0")
    level.set("indent", "0")
    etree.SubElement(level, qn("a:buNone"))
    run = etree.SubElement(level, qn("a:defRPr"))
    run.set("sz", str(int(size * 100)))
    run.set("b", "1" if bold else "0")
    fill = etree.SubElement(run, qn("a:solidFill"))
    etree.SubElement(fill, qn("a:srgbClr")).set("val", color)
    body_pr = txbody.find(qn("a:bodyPr"))
    for inset in ("lIns", "rIns", "tIns", "bIns"):
        body_pr.set(inset, "0")
    if anchor:
        body_pr.set("anchor", anchor)


def _geometry(shape, x, y, w, h):
    shape.left, shape.top, shape.width, shape.height = Inches(x), Inches(y), Inches(w), Inches(h)


def prepare_master(prs, theme):
    apply_theme(prs, theme)
    master = prs.slide_master
    master.background.fill.solid()
    master.background.fill.fore_color.rgb = RGBColor.from_string(theme["bg"])
    for placeholder in master.placeholders:
        kind = placeholder.placeholder_format.type
        name = str(kind)
        if "TITLE" in name:
            _geometry(placeholder, MARGIN, TITLE_TOP, CW, TITLE_H)
        elif "BODY" in name:
            _geometry(placeholder, MARGIN, CONTENT_TOP, CW, CONTENT_H)
        elif "DATE" in name:
            _geometry(placeholder, MARGIN, FOOTER_Y, 2.5, 0.3)
        elif "FOOTER" in name:
            _geometry(placeholder, 4.4, FOOTER_Y, 4.5, 0.3)
        elif "SLIDE_NUMBER" in name:
            _geometry(placeholder, SLIDE_W - MARGIN - 2.0, FOOTER_Y, 2.0, 0.3)
    styles = master._element.find(qn("p:txStyles"))
    title_style = styles.find(qn("p:titleStyle")).find(qn("a:lvl1pPr"))
    title_run = title_style.find(qn("a:defRPr"))
    title_run.set("sz", "3400")
    title_run.set("b", "1")
    for color in title_run.iter(qn("a:schemeClr")):
        color.set("val", "tx2")
    body_style = styles.find(qn("p:bodyStyle"))
    for level, size in zip(range(1, 6), (2400, 2200, 2000, 1800, 1600)):
        node = body_style.find(qn("a:lvl%dpPr" % level))
        if node is not None:
            run = node.find(qn("a:defRPr"))
            if run is not None:
                run.set("sz", str(size))
    keep = {"Title Slide": "Titelfolie", "Section Header": "Abschnitt",
            "Title Only": "Inhalt", "Blank": "Leer"}
    for layout in list(prs.slide_layouts):
        if layout.name not in keep:
            prs.slide_layouts.remove(layout)
    layouts = {}
    for layout in prs.slide_layouts:
        label = keep[layout.name]
        layout.name = label
        layouts[label] = layout
    cover = layouts["Titelfolie"]
    cover.background.fill.solid()
    cover.background.fill.fore_color.rgb = RGBColor.from_string(theme["cover_bg"])
    for placeholder in cover.placeholders:
        name = str(placeholder.placeholder_format.type)
        if "CENTER_TITLE" in name or "TITLE" in name:
            _geometry(placeholder, 0.9, 1.1, 7.0, 3.7)
            _style_layout_placeholder(placeholder, 48, theme["cover_fg"], True, "l", "b")
        elif "SUBTITLE" in name:
            _geometry(placeholder, 0.9, 5.3, 7.0, 1.3)
            _style_layout_placeholder(placeholder, 22, theme["cover_muted"], False, "l", "t")
    section = layouts["Abschnitt"]
    section.background.fill.solid()
    section.background.fill.fore_color.rgb = RGBColor.from_string(theme["section_bg"])
    for placeholder in section.placeholders:
        name = str(placeholder.placeholder_format.type)
        if "TITLE" in name:
            _geometry(placeholder, 0.9, 3.4, 10.5, 1.6)
            _style_layout_placeholder(placeholder, 44, theme["section_fg"], True, "l", "t")
        elif "BODY" in name:
            _geometry(placeholder, 0.9, 5.2, 10.5, 1.0)
            _style_layout_placeholder(placeholder, 22, theme["section_fg"], False, "l", "t")
    content = layouts["Inhalt"]
    for placeholder in content.placeholders:
        name = str(placeholder.placeholder_format.type)
        if "TITLE" in name:
            _geometry(placeholder, MARGIN, TITLE_TOP, CW, TITLE_H)
            _style_layout_placeholder(placeholder, 34, theme["title"], True, "l", "b")
    return layouts


# ---------------------------------------------------------------------------
# Zeichenhelfer
# ---------------------------------------------------------------------------


class P(object):
    def __init__(self, text, size, color, bold=False, italic=False, head=False,
                 after=0.0, line=1.0, link=None, align=None, runs=None):
        self.runs = runs  # optional: Liste aus (Text, fett)
        self.text, self.size, self.color = str(text), size, color
        self.bold, self.italic, self.head = bold, italic, head
        self.after, self.line, self.link, self.align = after, line, link, align


class Renderer(object):
    def __init__(self, prs, layouts, theme, images, deck_title, report, style=None):
        self.prs, self.layouts, self.t = prs, layouts, theme
        self.style = style or _STYLE_DEFS[DEFAULT_STYLE]
        self._bk = 2
        self.images, self.deck_title, self.report = images, deck_title, report
        self.total = 0
        self.number = 0
        self.transition = "fade"
        self.image_side = "right"

    # -- Grundbausteine -----------------------------------------------------
    def rgb(self, value):
        return RGBColor.from_string(_norm(value))

    def shape(self, slide, kind, x, y, w, h, fill, line=None, radius=None, alpha=None, back=False):
        shape = slide.shapes.add_shape(kind, Inches(x), Inches(y), Inches(w), Inches(h))
        shape.fill.solid()
        shape.fill.fore_color.rgb = self.rgb(fill)
        if line:
            shape.line.color.rgb = self.rgb(line)
        else:
            shape.line.fill.background()
        shape.shadow.inherit = False
        style = shape._element.find(qn("p:style"))
        if style is not None:  # LibreOffice zeichnet sonst trotz leerer effectLst Schatten
            style.find(qn("a:effectRef")).set("idx", "0")
        if kind == MSO_SHAPE.ROUNDED_RECTANGLE:
            shape.adjustments[0] = min(0.5, (radius if radius is not None else self.t["radius"])
                                       / max(0.01, min(w, h)))
        if alpha is not None:
            fill_node = shape._element.spPr.find(qn("a:solidFill"))
            etree.SubElement(fill_node[0], qn("a:alpha")).set("val", str(int(alpha * 1000)))
        if back:
            self.to_back(slide, shape)
        return shape

    def card(self, slide, x, y, w, h, fill=None, radius=None):
        t = self.t
        radius = t["radius"] if radius is None else radius
        kind = MSO_SHAPE.ROUNDED_RECTANGLE if radius > 0 else MSO_SHAPE.RECTANGLE
        mode = self.style.get("card", "filled")
        line = None
        if fill is None:
            try:
                slide_bg = _hex(slide.background.fill.fore_color.rgb)
            except (AttributeError, TypeError, ValueError):
                slide_bg = t["bg"]
            if mode == "outline":
                fill, line = slide_bg, blend(t["bg"], t["muted"], 0.5)
            else:
                fill = t["bg"] if slide_bg == t["surface"] else t["surface"]
        shape = self.shape(slide, kind, x, y, w, h, fill, line=line, radius=radius)
        if line:
            shape.line.width = Pt(1.5)
        if mode == "topbar":
            self.shape(slide, MSO_SHAPE.RECTANGLE, x + radius, y, w - 2 * radius, 0.07, t["accent"])
        elif mode == "leftbar":
            self.shape(slide, MSO_SHAPE.RECTANGLE, x, y + radius, 0.08, h - 2 * radius, t["accent"])
        return shape

    def to_back(self, slide, shape, position=2):
        tree = slide.shapes._spTree
        tree.remove(shape._element)
        tree.insert(position, shape._element)

    def text(self, slide, x, y, w, h, paragraphs, anchor="top", align="l"):
        box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
        frame = box.text_frame
        frame.word_wrap = True
        frame.auto_size = MSO_AUTO_SIZE.NONE
        frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
        frame.vertical_anchor = {"top": MSO_ANCHOR.TOP, "middle": MSO_ANCHOR.MIDDLE,
                                 "bottom": MSO_ANCHOR.BOTTOM}[anchor]
        for position, p in enumerate(paragraphs):
            paragraph = frame.paragraphs[0] if position == 0 else frame.add_paragraph()
            paragraph.alignment = {"l": PP_ALIGN.LEFT, "c": PP_ALIGN.CENTER,
                                   "r": PP_ALIGN.RIGHT}[p.align or align]
            paragraph.space_after = Pt(p.after)
            paragraph.line_spacing = p.line
            for run_text, run_bold in (p.runs or [(p.text, p.bold)]):
                run = paragraph.add_run()
                run.text = run_text
                font = run.font
                font.name = "+mj-lt" if p.head else "+mn-lt"
                font.size = Pt(p.size)
                font.bold = run_bold
                font.italic = p.italic
                font.color.rgb = self.rgb(p.color)
                if p.link:
                    run.hyperlink.address = p.link
        return box

    def new_slide(self, layout_name, background=None, notes=""):
        slide = self.prs.slides.add_slide(self.layouts[layout_name])
        if background:
            slide.background.fill.solid()
            slide.background.fill.fore_color.rgb = self.rgb(background)
        self.number += 1
        self._bk = 2
        if notes:
            slide.notes_slide.notes_text_frame.text = notes
        self.add_transition(slide)
        return slide

    def add_transition(self, slide):
        if not self.transition:
            return
        node = etree.Element(qn("p:transition"))
        node.set("spd", "med")
        kind = self.transition
        if kind == "push":
            etree.SubElement(node, qn("p:push")).set("dir", "l")
        elif kind == "wipe":
            etree.SubElement(node, qn("p:wipe")).set("dir", "l")
        elif kind == "cover":
            etree.SubElement(node, qn("p:cover")).set("dir", "l")
        elif kind == "split":
            child = etree.SubElement(node, qn("p:split"))
            child.set("orient", "vert")
            child.set("dir", "out")
        elif kind == "dissolve":
            etree.SubElement(node, qn("p:dissolve"))
        elif kind == "zoom":
            etree.SubElement(node, qn("p:zoom")).set("dir", "in")
        else:
            etree.SubElement(node, qn("p:fade"))
        anchor = slide._element.find(qn("p:clrMapOvr"))
        if anchor is None:
            anchor = slide._element.find(qn("p:cSld"))
        anchor.addnext(node)


    # -- Stilbausteine ------------------------------------------------------
    def deco_shape(self, slide, kind, x, y, w, h, fill, alpha=None, rotation=None, flip=False):
        """Dekorform hinter allen Inhalten (Erstellreihenfolge = Stapelreihenfolge)."""
        shape = self.shape(slide, kind, x, y, w, h, fill, alpha=alpha)
        if rotation:
            shape.rotation = rotation
        if flip:
            shape._element.spPr.find(qn("a:xfrm")).set("flipH", "1")
        self.to_back(slide, shape, self._bk)
        self._bk += 1
        return shape

    def title_mark(self, slide):
        t, mark = self.t, self.style.get("mark", "bar")
        R, O = MSO_SHAPE.RECTANGLE, MSO_SHAPE.OVAL
        if mark == "bar":
            self.shape(slide, R, MARGIN, 1.74, 0.9, 0.06, t["accent"])
        elif mark == "long":
            self.shape(slide, R, MARGIN, 1.76, CW, 0.02, blend(t["bg"], t["muted"], 0.35))
            self.shape(slide, R, MARGIN, 1.74, 0.9, 0.06, t["accent"])
        elif mark == "side":
            self.shape(slide, R, 0.38, 0.5, 0.1, 1.12, t["accent"])
        elif mark == "dots":
            for i, a in enumerate((None, 60, 30)):
                self.shape(slide, O, MARGIN + i * 0.27, 1.72, 0.15, 0.15, t["accent"], alpha=a)
        elif mark == "block":
            self.shape(slide, R, MARGIN, 1.72, 0.16, 0.16, t["accent"])
            self.shape(slide, R, MARGIN + 0.26, 1.78, 0.6, 0.04, t["primary"])
        elif mark == "double":
            self.shape(slide, R, MARGIN, 1.72, 0.9, 0.04, t["accent"])
            self.shape(slide, R, MARGIN, 1.83, 0.5, 0.04, t["accent"])
        elif mark == "tag":
            self.shape(slide, MSO_SHAPE.ROUNDED_RECTANGLE, MARGIN, 0.2, 1.0, 0.11, t["accent"], radius=0.05)

    def deco(self, slide, kind):
        t = self.t
        R, O = MSO_SHAPE.RECTANGLE, MSO_SHAPE.OVAL
        a, p, edge = t["accent"], t["primary"], blend(t["bg"], t["muted"], 0.35)
        d = self.deco_shape
        if kind == "corner-circle":
            d(slide, O, SLIDE_W - 2.6, -1.9, 4.6, 4.6, a, alpha=10)
        elif kind == "top-band":
            d(slide, R, 0, 0, SLIDE_W, 0.2, p)
            d(slide, R, 0, 0, 2.4, 0.2, a)
        elif kind == "left-stripe":
            d(slide, R, 0, 0, 0.26, SLIDE_H, p)
            d(slide, R, 0, 0, 0.26, 1.6, a)
        elif kind == "ribbon":
            d(slide, R, MARGIN, 0, 0.55, 0.38, a)
        elif kind == "double-rule":
            d(slide, R, MARGIN, 0.3, CW, 0.015, edge)
            d(slide, R, MARGIN, 0.27, 0.9, 0.05, a)
        elif kind == "frame":
            for x, y, w, h in ((0.2, 0.2, SLIDE_W - 0.4, 0.03), (0.2, SLIDE_H - 0.23, SLIDE_W - 0.4, 0.03),
                               (0.2, 0.2, 0.03, SLIDE_H - 0.4), (SLIDE_W - 0.23, 0.2, 0.03, SLIDE_H - 0.4)):
                d(slide, R, x, y, w, h, edge)
        elif kind == "dotrow":
            for i in range(9):
                d(slide, O, SLIDE_W - MARGIN - 1.8 + i * 0.2, 0.2, 0.1, 0.1, a, alpha=55)
        elif kind == "bottom-band":
            d(slide, R, 0, SLIDE_H - 0.12, SLIDE_W, 0.12, p)
            d(slide, R, 0, SLIDE_H - 0.12, 2.2, 0.12, a)
        elif kind == "half-circle":
            d(slide, O, SLIDE_W - 3.2, SLIDE_H - 3.0, 5.0, 5.0, a, alpha=8)
        elif kind == "side-circles":
            d(slide, O, -1.6, 4.6, 3.6, 3.6, p, alpha=9)
            d(slide, O, -0.4, 5.9, 1.8, 1.8, a, alpha=12)
        elif kind == "chevrons":
            for i, al in enumerate((70, 45, 25)):
                d(slide, MSO_SHAPE.CHEVRON, SLIDE_W - MARGIN - 1.0 + i * 0.32, 0.14, 0.26, 0.26, a, alpha=al)
        elif kind == "corner-tri":
            d(slide, MSO_SHAPE.RIGHT_TRIANGLE, SLIDE_W - 0.9, 0, 0.9, 0.9, a, rotation=180)
        elif kind == "hex-row":
            for i, al in enumerate((80, 60, 40, 25, 12)):
                d(slide, MSO_SHAPE.HEXAGON, SLIDE_W - MARGIN - 1.7 + i * 0.36, 0.12, 0.3, 0.26, a, alpha=al)
        elif kind == "bottom-steps":
            for i, hh in enumerate((0.08, 0.14, 0.1, 0.2, 0.12, 0.17, 0.09, 0.22)):
                d(slide, R, SLIDE_W - 0.55 * (8 - i), SLIDE_H - hh, 0.45, hh, a, alpha=45)
        elif kind == "corner-blocks":
            d(slide, R, SLIDE_W - 0.3, 0, 0.3, 0.3, p)
            d(slide, R, SLIDE_W - 0.6, 0, 0.3, 0.3, a)
            d(slide, R, SLIDE_W - 0.3, 0.3, 0.3, 0.3, a, alpha=50)
        elif kind == "edge-dots":
            for i in range(11):
                d(slide, O, SLIDE_W - 0.25, 1.0 + i * 0.5, 0.1, 0.1, a, alpha=40)

    def cover_deco(self, slide, kind):
        t = self.t
        R, O = MSO_SHAPE.RECTANGLE, MSO_SHAPE.OVAL
        ca, cf, cb = t["cover_accent"], t["cover_fg"], t["cover_bg"]
        d = self.deco_shape
        W, H = SLIDE_W, SLIDE_H
        if kind == "orbs":
            d(slide, O, 8.6, -1.6, 7.2, 7.2, ca, alpha=16)
            d(slide, O, 10.4, 3.9, 4.6, 4.6, cf, alpha=8)
        elif kind == "band":
            d(slide, R, 9.9, 0, W - 9.9, H, ca, alpha=14)
            d(slide, R, 9.9, 0, 0.06, H, ca)
        elif kind == "frame":
            for x, y, w, h in ((0.35, 0.35, W - 0.7, 0.04), (0.35, H - 0.39, W - 0.7, 0.04),
                               (0.35, 0.35, 0.04, H - 0.7), (W - 0.39, 0.35, 0.04, H - 0.7)):
                d(slide, R, x, y, w, h, cf, alpha=45)
            for x, y in ((0.27, 0.27), (W - 0.51, 0.27), (0.27, H - 0.51), (W - 0.51, H - 0.51)):
                d(slide, R, x, y, 0.24, 0.24, ca)
        elif kind == "skyline":
            heights = (1.6, 2.6, 2.1, 3.4, 2.8, 4.3, 3.1, 3.9)
            for i, hh in enumerate(heights):
                d(slide, R, 8.2 + i * 0.64, H - hh, 0.5, hh, ca, alpha=12 + (i % 3) * 5)
        elif kind == "blocks":
            pattern = ((R, ca, 100), (O, cf, 14), (R, cf, 10), (O, ca, 30), (R, ca, 24),
                       (O, cf, 8), (R, cf, 14), (O, ca, 100), (R, ca, 14))
            for i, (kd, col, al) in enumerate(pattern):
                d(slide, kd, 9.4 + (i % 3) * 1.27, 1.2 + (i // 3) * 1.27, 1.15, 1.15, col,
                  alpha=None if al == 100 else al)
        elif kind == "diagonal":
            d(slide, R, 7.2, 2.0, 9.5, 2.6, ca, alpha=14, rotation=-30)
            d(slide, R, 8.6, 3.9, 9.5, 0.9, cf, alpha=9, rotation=-30)
        elif kind == "ring":
            d(slide, O, 7.9, -0.6, 7.4, 7.4, ca, alpha=18)
            d(slide, O, 8.5, 0.0, 6.2, 6.2, cb)
            d(slide, O, 9.3, 0.8, 4.6, 4.6, cf, alpha=8)
        elif kind == "dots":
            for r in range(6):
                for c in range(8):
                    d(slide, O, 9.0 + c * 0.5, 1.0 + r * 0.5, 0.14, 0.14, ca, alpha=20 + c * 5)
        elif kind == "stairs":
            for i in range(5):
                hh = 1.0 + i * 0.55
                d(slide, R, 8.3 + i * 1.0, H - hh, 1.0, hh, ca, alpha=10 + i * 4)
        elif kind == "centered":
            d(slide, O, W / 2 - 3.4, H / 2 - 3.4, 6.8, 6.8, cf, alpha=5)
            d(slide, R, W / 2 - 0.6, 0.8, 1.2, 0.05, ca)
            d(slide, R, W / 2 - 0.6, H - 0.85, 1.2, 0.05, ca)
        elif kind == "tri":
            d(slide, MSO_SHAPE.RIGHT_TRIANGLE, W - 6.0, H - 4.2, 6.0, 4.2, ca, alpha=14, flip=True)
            d(slide, MSO_SHAPE.RIGHT_TRIANGLE, W - 3.6, H - 2.6, 3.6, 2.6, cf, alpha=8, flip=True)
        elif kind == "split":
            d(slide, R, 8.7, 0, W - 8.7, H, blend(cb, cf, 0.1))
            d(slide, O, 9.6, 1.3, 3.2, 3.2, ca, alpha=30)
            d(slide, O, 11.2, 3.9, 1.8, 1.8, cf, alpha=14)
        elif kind == "lines":
            for i in range(14):
                d(slide, R, 8.6 + (i % 3) * 0.4, 0.9 + i * 0.4, 4.7 - (i % 3) * 0.4, 0.03, ca, alpha=35)
        elif kind == "sun":
            for rad, al in ((3.6, 6), (2.7, 9), (1.8, 12), (0.9, 22)):
                d(slide, O, 11.2 - rad, 3.0 - rad, 2 * rad, 2 * rad, ca, alpha=al)
        elif kind == "diamonds":
            for r in range(3):
                for c in range(4):
                    d(slide, MSO_SHAPE.DIAMOND, 9.0 + c * 1.05, 1.4 + r * 1.05, 0.9, 0.9,
                      ca if (r + c) % 3 == 0 else cf, alpha=26 if (r + c) % 3 == 0 else 10)
        elif kind == "hex":
            for x, y, sz, al, col in ((9.0, 0.9, 2.2, 16, ca), (10.9, 2.0, 2.2, 10, cf),
                                       (9.0, 3.2, 2.2, 8, cf), (10.9, 4.3, 2.2, 22, ca)):
                d(slide, MSO_SHAPE.HEXAGON, x, y, sz, sz * 0.87, col, alpha=al)
        elif kind == "arcs":
            for rad, al in ((5.2, 7), (3.9, 11), (2.6, 16)):
                d(slide, O, W - rad, H - rad, 2 * rad, 2 * rad, ca, alpha=al)
        elif kind == "cornerblocks":
            for r in range(4):
                for c in range(4 - r):
                    d(slide, R, W - 0.95 * (c + 1), r * 0.95, 0.88, 0.88, ca if (r + c) % 2 == 0 else cf,
                      alpha=26 if (r + c) % 2 == 0 else 10)
        elif kind == "cross":
            for r in range(4):
                for c in range(4):
                    d(slide, MSO_SHAPE.CROSS, 9.4 + c * 0.9, 1.3 + r * 0.9, 0.5, 0.5, ca, alpha=14 + (r + c) * 4)
        elif kind == "stripes":
            for i in range(14):
                d(slide, R, 8.6 + i * 0.34, 0, 0.16, H, ca, alpha=8 + i)

    def drop_placeholders(self, slide, keep=("title",)):
        for placeholder in list(slide.placeholders):
            name = str(placeholder.placeholder_format.type).lower()
            if not any(k in name for k in keep):
                placeholder._element.getparent().remove(placeholder._element)

    def set_title(self, slide, text, sizes, color=None, factor=None, width=CW, lines=2,
                  geom=None, align=None):
        factor = factor or self.t["factor_head"]
        text = text if len(text) <= 118 else text[:115].rsplit(" ", 1)[0] + "…"
        size = sizes[-1]
        for candidate in sizes:
            if count_lines(text, width, candidate, factor) <= lines:
                size = candidate
                break
        title = slide.shapes.title
        if geom:
            _geometry(title, *geom)
        elif slide.slide_layout.name == "Abschnitt":
            _geometry(title, 0.9, 3.4, 10.5, 1.6)
        else:
            _geometry(title, MARGIN, TITLE_TOP, width, TITLE_H)
        frame = title.text_frame
        frame.text = text
        frame.word_wrap = True
        frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
        if align == "c":
            frame.paragraphs[0].alignment = PP_ALIGN.CENTER
        for run in frame.paragraphs[0].runs:
            run.font.size = Pt(size)
            run.font.bold = True
            if color:
                run.font.color.rgb = self.rgb(color)
        return size

    def footer(self, slide, color, show_title=True):
        if show_title:
            self.text(slide, MARGIN, FOOTER_Y, 7.5, 0.3,
                      [P(self.deck_title[:70], CAPTION_SIZE, color)], anchor="middle")
        label = "%02d / %02d" % (self.number, self.total)
        self.text(slide, SLIDE_W - MARGIN - 1.6, FOOTER_Y, 1.6, 0.3,
                  [P(label, CAPTION_SIZE, color, align="r")], anchor="middle")

    def content_slide(self, plan, with_footer=True):
        alternate = self.style.get("alt", True) and (self.number + 1) % 2 == 0
        background = self.t["surface"] if alternate else self.t["bg"]
        slide = self.new_slide("Inhalt", background=background, notes=plan.get("notes", ""))
        self.drop_placeholders(slide)
        self.deco(slide, self.style.get("deco", "none"))
        self.set_title(slide, plan["title"], TITLE_SIZES)
        self.title_mark(slide)
        if with_footer:
            self.footer(slide, self.t["muted"])
        return slide

    # -- Bilder ---------------------------------------------------------------
    def picture(self, slide, image_id, x, y, w, h, round_corners=True, caption_color=None,
                caption_y=None, caption_x=None, caption_w=None):
        asset = self.images["assets"].get(str(image_id or "").lower())
        if not asset or not self.images["download"]:
            return False
        try:
            raw = self.images["download"](asset["image_url"])
            from PIL import Image
            with Image.open(io.BytesIO(raw)) as opened:
                image = opened.convert("RGB")
                target = w / h
                ratio = image.width / image.height
                if ratio > target:
                    cut = max(1, int(image.height * target))
                    left = (image.width - cut) // 2
                    image = image.crop((left, 0, left + cut, image.height))
                else:
                    cut = max(1, int(image.width / target))
                    top = (image.height - cut) // 2
                    image = image.crop((0, top, image.width, top + cut))
                stream = io.BytesIO()
                image.save(stream, format="JPEG", quality=88, optimize=True)
            stream.seek(0)
        except Exception as error:  # Bildfehler dürfen den Export nie verhindern
            self.report.append("Bild %s konnte nicht eingebettet werden (%s)." % (
                image_id, type(error).__name__))
            return False
        picture = slide.shapes.add_picture(stream, Inches(x), Inches(y), Inches(w), Inches(h))
        picture.name = "Bild %s" % image_id
        if round_corners and self.t["radius"] > 0:
            picture.auto_shape_type = MSO_SHAPE.ROUNDED_RECTANGLE
            geometry = picture._element.spPr.find(qn("a:prstGeom"))
            av = geometry.find(qn("a:avLst"))
            if av is None:
                av = etree.SubElement(geometry, qn("a:avLst"))
            for child in list(av):
                av.remove(child)
            guide = etree.SubElement(av, qn("a:gd"))
            guide.set("name", "adj")
            guide.set("fmla", "val %d" % int(min(50000, self.t["radius"] / min(w, h) * 100000)))
        if caption_y is not None:
            source = self.images["sources"].get(str(asset.get("source_id", "")), {})
            credit = source.get("author") or source.get("credit") or "Urheber nicht angegeben"
            license_name = asset.get("license") or source.get("license") or "Lizenzangabe"
            caption = "%s · %s · %s" % (
                str(source.get("title", "Wikimedia Commons"))[:48], str(credit)[:40],
                str(license_name)[:40])
            self.text(slide, caption_x if caption_x is not None else x, caption_y,
                      caption_w if caption_w is not None else w, 0.62,
                      [P(caption, CAPTION_SIZE, caption_color or self.t["muted"],
                         link=source.get("url") if str(source.get("url", "")).startswith(
                             ("http://", "https://")) else None)])
        return True

    # -- Layouts --------------------------------------------------------------
    def cover(self, plan, closing=False):
        t = self.t
        slide = self.new_slide("Titelfolie", background=t["cover_bg"], notes=plan.get("notes", ""))
        texts = [i["text"] for i in plan["items"] if i["type"] in ("bullet", "text")][:3]
        has_image = bool(plan.get("image_id")) and self.picture(
            slide, plan["image_id"], 7.9, 0, SLIDE_W - 7.9, SLIDE_H, round_corners=False)
        if has_image:
            picture = slide.shapes[-1]
            self.to_back(slide, picture)
        else:
            self.cover_deco(slide, self.style.get("cover", "orbs"))
        cover_kind = self.style.get("cover", "orbs")
        widths = {"band": 8.6, "frame": 10.4, "skyline": 7.8, "blocks": 8.2, "diagonal": 8.0,
                  "ring": 7.4, "dots": 8.0, "stairs": 7.6, "centered": 10.4, "tri": 8.4,
                  "split": 7.4, "lines": 7.6, "sun": 7.4, "diamonds": 8.0, "stripes": 7.8,
                  "hex": 8.0, "arcs": 8.4, "cornerblocks": 8.4, "cross": 8.2}
        centered = (not has_image) and cover_kind == "centered"
        text_w = 6.7 if has_image else widths.get(cover_kind, 10.4)
        text_x = (SLIDE_W - text_w) / 2 if centered else 0.9
        title = plan["title"] if len(plan["title"]) <= 130 else plan["title"][:127].rsplit(" ", 1)[0] + "…"
        title_h = 3.7
        size = COVER_SIZES[-1]
        for candidate in COVER_SIZES:
            if count_lines(title, text_w, candidate, t["factor_head"] * 1.1) * candidate * 1.15 / 72 <= title_h:
                size = candidate
                break
        rule_x = (SLIDE_W - 1.1) / 2 if centered else 0.9
        self.shape(slide, MSO_SHAPE.RECTANGLE, rule_x, 4.98, 1.1, 0.09, t["cover_accent"])
        title_shape = slide.shapes.title
        _geometry(title_shape, text_x, 1.1, text_w, title_h)
        frame = title_shape.text_frame
        frame.text = title
        frame.word_wrap = True
        frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
        if centered:
            frame.paragraphs[0].alignment = PP_ALIGN.CENTER
        for run in frame.paragraphs[0].runs:
            run.font.size = Pt(size)
            run.font.bold = True
            run.font.color.rgb = self.rgb(t["cover_fg"])
        subtitle = [p for p in slide.placeholders if "SUBTITLE" in str(p.placeholder_format.type)]
        if texts:
            box = subtitle[0]
            _geometry(box, text_x, 5.3, text_w, 1.4)
            box.text_frame.word_wrap = True
            box.text_frame.margin_left = box.text_frame.margin_right = 0
            box.text_frame.margin_top = box.text_frame.margin_bottom = 0
            for position, line in enumerate(texts):
                paragraph = box.text_frame.paragraphs[0] if position == 0 else box.text_frame.add_paragraph()
                paragraph.text = line[:160]
                if centered:
                    paragraph.alignment = PP_ALIGN.CENTER
                paragraph.space_after = Pt(6)
                for run in paragraph.runs:
                    run.font.size = Pt(22 if position == 0 else 18)
                    run.font.color.rgb = self.rgb(t["cover_muted"])
        else:
            for box in subtitle:
                box._element.getparent().remove(box._element)
        self.drop_placeholders(slide, keep=("title", "subtitle"))
        return slide

    def section(self, plan):
        t = self.t
        variant = self.style.get("section", "left")
        slide = self.new_slide("Abschnitt", background=t["section_bg"], notes=plan.get("notes", ""))
        texts = [i["text"] for i in plan["items"] if i["type"] in ("bullet", "text")][:1]
        number = "%02d" % plan.get("section_no", 1)
        acc, fg = t["section_accent"], t["section_fg"]
        R, O = MSO_SHAPE.RECTANGLE, MSO_SHAPE.OVAL
        align = None
        sizes = (44, 40, 36, 32)
        lines = 2
        if variant == "center":
            num = (1.4, 1.2, 10.5, 1.8, 96, "c")
            self.text(slide, 1.4, 1.2, 10.5, 1.8, [P(number, 96, acc, bold=True, head=True, align="c")], anchor="bottom")
            self.shape(slide, R, (SLIDE_W - 1.1) / 2, 3.28, 1.1, 0.08, acc)
            tgeom, bgeom, align = (1.4, 3.4, 10.5, 1.6), (1.4, 5.2, 10.5, 1.0), "c"
            width = 10.5
        elif variant == "split":
            self.deco_shape(slide, R, 0, 0, 4.8, SLIDE_H, fg, alpha=10)
            self.text(slide, 0.6, 2.2, 3.8, 3.0, [P(number, 120, acc, bold=True, head=True, align="c")], anchor="middle")
            self.shape(slide, R, 5.5, 2.0, 1.1, 0.08, acc)
            tgeom, bgeom, width = (5.5, 2.3, 7.1, 2.2), (5.5, 4.6, 7.1, 1.2), 7.1
            sizes, lines = (40, 36, 32, 30, 28), 3
        elif variant == "bar":
            self.deco_shape(slide, O, 0.9, 2.6, 2.2, 2.2, fg, alpha=14)
            self.text(slide, 0.9, 2.6, 2.2, 2.2, [P(number, 64, acc, bold=True, head=True, align="c")], anchor="middle")
            self.shape(slide, R, 3.4, 2.6, 0.07, 2.2, acc)
            tgeom, bgeom, width = (3.7, 2.5, 8.9, 1.5), (3.7, 4.2, 8.9, 1.0), 8.9
            sizes = (40, 36, 32, 28)
        elif variant == "top":
            self.text(slide, 0.9, 0.9, 8.0, 3.0, [P(number, 140, acc, bold=True, head=True)], anchor="bottom")
            self.shape(slide, R, 0.9, 4.2, 1.1, 0.08, acc)
            tgeom, bgeom, width = (0.9, 4.5, 11.5, 1.5), (0.9, 6.0, 11.5, 0.8), 11.5
            sizes = (44, 40, 36, 32)
        else:
            self.text(slide, 0.9, 1.5, 4.0, 1.8, [P(number, 96, acc, bold=True, head=True)], anchor="bottom")
            self.shape(slide, R, 0.9, 3.28, 1.1, 0.08, acc)
            tgeom, bgeom, width = (0.9, 3.4, 10.5, 1.6), (0.9, 5.2, 10.5, 1.0), 10.5
        self.set_title(slide, plan["title"], sizes, color=fg, width=width, lines=lines,
                       geom=tgeom, align=align)
        body = [p for p in slide.placeholders if "BODY" in str(p.placeholder_format.type)]
        if texts and body:
            _geometry(body[0], *bgeom)
            frame = body[0].text_frame
            frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
            frame.text = texts[0][:160]
            if align == "c":
                frame.paragraphs[0].alignment = PP_ALIGN.CENTER
            for run in frame.paragraphs[0].runs:
                run.font.color.rgb = self.rgb(fg)
                run.font.size = Pt(22)
        self.drop_placeholders(slide, keep=("title", "body"))
        for placeholder in list(slide.placeholders):
            if "BODY" in str(placeholder.placeholder_format.type) and not placeholder.text_frame.text:
                placeholder._element.getparent().remove(placeholder._element)
        self.footer(slide, ensure_contrast(blend(fg, t["section_bg"], 0.2), t["section_bg"]),
                    show_title=False)
        return slide

    def bullets(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        item_list = [i for i in plan["items"] if i["type"] in ("bullet", "text")]
        texts = [i["text"] for i in item_list]
        texts_raw = [i.get("raw", i["text"]) for i in item_list]
        image_id = plan.get("image_id")
        image_w, gap = 4.6, 0.55
        text_x, text_w = MARGIN, CW
        if image_id:
            side = self.image_side
            self.image_side = "left" if side == "right" else "right"
            image_x = MARGIN if side == "left" else SLIDE_W - MARGIN - image_w
            text_x = MARGIN + image_w + gap if side == "left" else MARGIN
            text_w = CW - image_w - gap
            drawn = self.picture(slide, image_id, image_x, CONTENT_TOP, image_w, 3.95,
                                 caption_y=CONTENT_TOP + 4.02, caption_w=image_w)
            if not drawn:
                text_x, text_w = MARGIN, CW
        size = bullets_fit(texts, text_w, CONTENT_H, t["factor_body"]) or MIN_SIZE
        heights = [text_height(x, text_w - 0.45, size, t["factor_body"]) + 0.26 for x in texts]
        extra = CONTENT_H - sum(heights)
        gap_rows = max(0.0, min(0.3, extra / max(1, len(texts) - 1))) if len(texts) > 1 else 0.0
        y = CONTENT_TOP
        for position, (line, height) in enumerate(zip(texts, heights)):
            self.shape(slide, MSO_SHAPE.OVAL, text_x, y + 0.13 + (size * 0.5 / 72) - 0.07, 0.16, 0.16, t["accent"])
            head, body = _split_head(texts_raw[position])
            runs = [(head + ": ", True), (body, False)] if head and body else None
            self.text(slide, text_x + 0.45, y + 0.12, text_w - 0.45, height - 0.12,
                      [P(line, size, t["text"], line=1.0, runs=runs)])
            if position < len(texts) - 1:
                self.shape(slide, MSO_SHAPE.RECTANGLE, text_x, y + height + gap_rows / 2 - 0.005,
                           text_w, 0.012, t["border"])
            y += height + gap_rows
        return slide

    def statement(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        text = next(i["text"] for i in plan["items"] if i["type"] in ("bullet", "text"))
        width = CW - 1.5
        size = fit_size(text, width, 3.6, (36, 32, 28, 24, 22, 20), t["factor_body"]) or 20
        box_h = min(CONTENT_H, max(2.4, text_height(text, width, size, t["factor_body"]) + 1.0))
        top = CONTENT_TOP + (CONTENT_H - box_h) / 2
        self.card(slide, MARGIN, top, CW, box_h)
        self.shape(slide, MSO_SHAPE.RECTANGLE, MARGIN, top, 0.14, box_h, t["accent"])
        self.text(slide, MARGIN + 0.8, top + 0.4, width, box_h - 0.8, [P(text, size, t["text"])],
                  anchor="middle")
        return slide

    def cards(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        items = [i for i in plan["items"] if i["type"] in ("bullet", "text")]
        count = len(items)
        columns, rows, gap, width, height = cards_geometry(count)
        head_size, body_size = cards_size(items, count, t["factor_body"]) or (16, 14)
        inner_w = width - 0.64
        needed = 0.0
        for item in items:
            head, body = _split_head(item.get("raw", item["text"]))
            used = text_height(body, inner_w, body_size if head else body_size + 2, t["factor_body"])
            if head:
                used += text_height(head, inner_w, head_size, t["factor_head"]) + 0.08
            needed = max(needed, used)
        height = min(height, max(2.7, 1.0 + needed + 0.35))
        for position, item in enumerate(items):
            column, row = position % columns, position // columns
            x = MARGIN + column * (width + gap)
            y = CONTENT_TOP + row * (height + gap)
            self.card(slide, x, y, width, height)
            badge = self.shape(slide, MSO_SHAPE.OVAL, x + 0.32, y + 0.3, 0.5, 0.5, t["accent"])
            frame = badge.text_frame
            frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
            frame.vertical_anchor = MSO_ANCHOR.MIDDLE
            paragraph = frame.paragraphs[0]
            paragraph.alignment = PP_ALIGN.CENTER
            run = paragraph.add_run()
            run.text = str(position + 1)
            run.font.size = Pt(16)
            run.font.bold = True
            run.font.color.rgb = self.rgb(t["on_accent"])
            head, body = _split_head(item.get("raw", item["text"]))
            paragraphs = []
            if head:
                paragraphs.append(P(head, head_size, t["title"], bold=True, head=True, after=4))
            paragraphs.append(P(body, body_size if head else body_size + 2, t["text"]))
            self.text(slide, x + 0.32, y + 1.0, width - 0.64, height - 1.15, paragraphs)
        return slide

    def groups(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        groups = plan["groups"]
        count = len(groups)
        gap = 0.45 if count == 2 else 0.3
        width = (CW - gap * (count - 1)) / count
        height = CONTENT_H
        sizes = (24, 22, 20, 18, 16, 14)
        chosen = sizes[-1]
        for size in sizes:
            ok = True
            for group in groups:
                used = text_height(group["title"], width - 0.6, size + 4, t["factor_head"]) + 0.2
                used += sum(text_height(i["text"], width - 1.0, size, t["factor_body"]) + 0.14
                            for i in group["items"])
                if used > height - 0.5:
                    ok = False
                    break
            if ok:
                chosen = size
                break
        needed = 0.0
        for group in groups:
            used = text_height(group["title"], width - 0.6, chosen + 4, t["factor_head"]) + 0.55
            used += sum(text_height(i["text"], width - 1.0, chosen, t["factor_body"]) + 0.16
                        for i in group["items"])
            needed = max(needed, used)
        height = min(height, max(3.2, needed + 0.5))
        colors = [t["primary"], t["accent"], t["muted"], t["primary"]]
        for position, group in enumerate(groups):
            x = MARGIN + position * (width + gap)
            self.card(slide, x, CONTENT_TOP, width, height)
            bar_color = colors[position % len(colors)]
            self.shape(slide, MSO_SHAPE.RECTANGLE, x, CONTENT_TOP, width, 0.12, bar_color)
            self.text(slide, x + 0.3, CONTENT_TOP + 0.3, width - 0.6, 0.9,
                      [P(group["title"], chosen + 4, t["title"], bold=True, head=True)])
            y = CONTENT_TOP + 0.3 + max(
                0.9,
                text_height(group["title"], width - 0.6, chosen + 4, t["factor_head"]),
            ) + 0.25
            for item in group["items"]:
                line_h = text_height(item["text"], width - 1.0, chosen, t["factor_body"])
                self.shape(slide, MSO_SHAPE.OVAL, x + 0.32, y + chosen * 0.5 / 72 + 0.02, 0.13, 0.13,
                           t["accent"])
                self.text(slide, x + 0.62, y, width - 0.92, line_h + 0.05, [P(item["text"], chosen, t["text"])])
                y += line_h + 0.16
        if count == 2:
            cx = MARGIN + width + gap / 2
            badge = self.shape(slide, MSO_SHAPE.OVAL, cx - 0.32, CONTENT_TOP + height / 2 - 0.32, 0.64, 0.64,
                               t["primary"])
            frame = badge.text_frame
            frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
            frame.vertical_anchor = MSO_ANCHOR.MIDDLE
            paragraph = frame.paragraphs[0]
            paragraph.alignment = PP_ALIGN.CENTER
            run = paragraph.add_run()
            run.text = "VS"
            run.font.size = Pt(14)
            run.font.bold = True
            run.font.color.rgb = self.rgb(t["on_primary"])
        return slide

    def kpi(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        kpis = plan["kpis"]
        texts = [i["text"] for i in plan["items"] if i["type"] in ("bullet", "text")][:3]
        count = len(kpis)
        gap = 0.3
        width = (CW - gap * (count - 1)) / count
        height = 3.2 if texts else 4.2
        number_color = t["primary_text"]
        for position, (number, label) in enumerate(kpis):
            x = MARGIN + position * (width + gap)
            self.card(slide, x, CONTENT_TOP, width, height)
            self.shape(slide, MSO_SHAPE.RECTANGLE, x + 0.3, CONTENT_TOP + 0.35, 0.7, 0.08, t["accent"])
            size = fit_size(number, width - 0.6, 1.4, (66, 58, 50, 44, 38, 32), t["factor_head"], 1.05) or 32
            self.text(slide, x + 0.3, CONTENT_TOP + 0.65, width - 0.6, 1.5,
                      [P(number, size, number_color, bold=True, head=True)], anchor="middle")
            label_size = fit_size(label, width - 0.6, height - 2.5, (20, 18, 16, 14), t["factor_body"]) or 14
            self.text(slide, x + 0.3, CONTENT_TOP + 2.25, width - 0.6, height - 2.4,
                      [P(label, label_size, t["text"])])
        if texts:
            y = CONTENT_TOP + height + 0.3
            avail = CONTENT_BOTTOM - y
            size = bullets_fit(texts, CW, avail, t["factor_body"]) or 16
            size = min(size, 20)
            paragraphs = [P(x, size, t["text"], after=6) for x in texts]
            self.text(slide, MARGIN, y, CW, avail, paragraphs)
        return slide

    def quote(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        raw = plan["quote"].strip()
        author = ""
        match = re.match(r"^(.*?)\s+[–—-]\s+([^–—-]{2,60})$", raw)
        if match:
            raw, author = match.group(1), match.group(2).strip()
        raw = raw.strip("„“”\"« »")
        width = CW - 2.4
        size = fit_size(raw, width, 3.1, (34, 30, 28, 26, 24, 22, 20), t["factor_head"], 1.25) or 20
        self.card(slide, MARGIN, CONTENT_TOP, CW, CONTENT_H)
        self.text(slide, MARGIN + 0.5, CONTENT_TOP + 0.05, 1.5, 1.5,
                  [P("“", 110, t["primary_text"], bold=True, head=True)])
        self.text(slide, MARGIN + 1.3, CONTENT_TOP + 1.0, width, 3.1,
                  [P(raw, size, t["title"], italic=True, head=True, line=1.1)], anchor="top")
        if author:
            self.shape(slide, MSO_SHAPE.RECTANGLE, MARGIN + 1.3, CONTENT_BOTTOM - 1.0, 0.8, 0.06, t["accent"])
            self.text(slide, MARGIN + 1.3, CONTENT_BOTTOM - 0.85, width, 0.5,
                      [P(author, 20, t["muted"], bold=True)])
        return slide

    def table(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        rows = plan["rows"]
        row_count = len(rows)
        column_count = min(max(len(r) for r in rows), 5)
        size = 20 if row_count <= 4 else (18 if row_count <= 6 else (16 if row_count <= 8 else 14))
        shape = slide.shapes.add_table(row_count, column_count, Inches(MARGIN), Inches(CONTENT_TOP),
                                       Inches(CW), Inches(min(CONTENT_H, 0.62 * row_count)))
        table = shape.table
        properties = shape._element.graphic.graphicData.tbl.tblPr
        style = properties.find(qn("a:tableStyleId"))
        if style is not None:
            style.text = "{2D5ABB26-0587-4C30-8999-92F81FD0307C}"
        widths = []
        for column in range(column_count):
            longest = max(len(str(r[column])) if column < len(r) else 0 for r in rows)
            widths.append(max(8, min(48, longest)))
        total = float(sum(widths))
        for column in range(column_count):
            table.columns[column].width = Inches(CW * widths[column] / total)
        available = CONTENT_H / row_count
        right_columns = set()
        for column in range(1, column_count):
            cells = [str(r[column]) if column < len(r) else "" for r in rows[1:]]
            if cells and all(_parse_number(c) is not None and len(c) < 18 for c in cells):
                right_columns.add(column)
        for row_index, row in enumerate(rows):
            table.rows[row_index].height = Inches(min(0.8, max(0.5, available)))
            for column in range(column_count):
                cell = table.cell(row_index, column)
                value = str(row[column])[:220] if column < len(row) else ""
                cell.text = value
                cell.margin_left = cell.margin_right = Inches(0.14)
                cell.margin_top = cell.margin_bottom = Inches(0.06)
                cell.vertical_anchor = MSO_ANCHOR.MIDDLE
                cell.fill.solid()
                if row_index == 0:
                    cell.fill.fore_color.rgb = self.rgb(t["primary"])
                    color = t["on_primary"]
                else:
                    cell.fill.fore_color.rgb = self.rgb(t["surface"] if row_index % 2 == 0 else t["bg"])
                    color = t["text"]
                numeric = column in right_columns
                for paragraph in cell.text_frame.paragraphs:
                    paragraph.alignment = PP_ALIGN.RIGHT if numeric else PP_ALIGN.LEFT
                    for run in paragraph.runs:
                        run.font.name = "+mn-lt"
                        run.font.size = Pt(size)
                        run.font.bold = row_index == 0
                        run.font.color.rgb = self.rgb(color)
                tc_pr = cell._tc.get_or_add_tcPr()
                border = etree.Element(qn("a:lnB"))
                border.set("w", "9525")
                fill = etree.SubElement(border, qn("a:solidFill"))
                etree.SubElement(fill, qn("a:srgbClr")).set("val", t["border"])
                tc_pr.insert(0, border)
        return slide

    def chart(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        rows = plan["rows"]
        header, data = rows[0], rows[1:]
        columns = max(len(r) for r in rows)
        series_columns = []
        for column in range(1, columns):
            values = [_parse_number(r[column]) if column < len(r) else None for r in data]
            if sum(v is not None for v in values) >= max(2, int(len(values) * 0.8)):
                series_columns.append(column)
        kind = plan.get("chart") or infer_chart_kind(rows, plan.get("title")) or "bar"
        if kind == "pie":
            series_columns = series_columns[:1]
        chart_data = CategoryChartData()
        chart_data.categories = [str(r[0])[:40] for r in data]
        for column in series_columns:
            name = header[column] if column < len(header) else "Reihe %d" % column
            chart_data.add_series(
                str(name)[:40] or "Reihe",
                [(_parse_number(r[column]) if column < len(r) and _parse_number(r[column]) is not None
                  else 0) for r in data])
        texts = [i["text"] for i in plan["items"] if i["type"] in ("bullet", "text")][:4]
        chart_w = 7.7 if texts else CW
        chart_type = {
            "bar": XL_CHART_TYPE.BAR_CLUSTERED,
            "column": XL_CHART_TYPE.COLUMN_CLUSTERED,
            "stacked": XL_CHART_TYPE.COLUMN_STACKED,
            "line": XL_CHART_TYPE.LINE_MARKERS,
            "pie": XL_CHART_TYPE.PIE,
        }.get(kind, XL_CHART_TYPE.BAR_CLUSTERED)
        frame = slide.shapes.add_chart(chart_type, Inches(MARGIN), Inches(CONTENT_TOP), Inches(chart_w),
                                       Inches(CONTENT_H), chart_data)
        chart = frame.chart
        chart.has_title = False
        chart.font.size = Pt(14)
        chart.font.color.rgb = self.rgb(t["text"])
        chart.font.name = t["body_font"]
        colors = t["chart_colors"]
        plot = chart.plots[0]
        multi = len(series_columns) > 1
        chart.has_legend = multi or kind == "pie"
        if chart.has_legend:
            chart.legend.position = XL_LEGEND_POSITION.BOTTOM
            chart.legend.include_in_layout = False
            chart.legend.font.size = Pt(14)
            chart.legend.font.color.rgb = self.rgb(t["text"])
        plot.has_data_labels = True
        labels = plot.data_labels
        labels.show_value = True
        labels.font.size = Pt(14)
        labels.font.color.rgb = self.rgb(t["text"])
        labels.number_format = "General"
        labels.number_format_is_linked = False
        if kind == "pie":
            labels.position = XL_LABEL_POSITION.OUTSIDE_END
            series = plot.series[0]
            for point_index in range(len(data)):
                point = series.points[point_index]
                point.format.fill.solid()
                point.format.fill.fore_color.rgb = self.rgb(colors[point_index % len(colors)])
        else:
            labels.position = XL_LABEL_POSITION.OUTSIDE_END if kind == "bar" else XL_LABEL_POSITION.ABOVE
            if kind in ("bar", "column", "stacked"):
                plot.gap_width = 60
                plot.vary_by_categories = False
            for position, series in enumerate(plot.series):
                color = colors[position % len(colors)]
                if kind in ("bar", "column", "stacked"):
                    series.format.fill.solid()
                    series.format.fill.fore_color.rgb = self.rgb(color)
                else:
                    series.format.line.color.rgb = self.rgb(color)
                    series.format.line.width = Pt(3)
                    series.smooth = False
                    series.marker.format.fill.solid()
                    series.marker.format.fill.fore_color.rgb = self.rgb(color)
                    series.marker.format.line.color.rgb = self.rgb(color)
            value_axis, category_axis = chart.value_axis, chart.category_axis
            value_axis.has_major_gridlines = True
            value_axis.major_gridlines.format.line.color.rgb = self.rgb(t["border"])
            value_axis.format.line.fill.background()
            value_axis.tick_labels.font.size = Pt(14)
            value_axis.tick_labels.font.color.rgb = self.rgb(t["muted"])
            category_axis.tick_labels.font.size = Pt(14)
            category_axis.tick_labels.font.color.rgb = self.rgb(t["text"])
            category_axis.format.line.color.rgb = self.rgb(t["border"])
        if texts:
            x = MARGIN + chart_w + 0.4
            width = CW - chart_w - 0.4
            size = min(20, bullets_fit(texts, width, CONTENT_H, t["factor_body"]) or 16)
            card_h = min(CONTENT_H, sum(text_height(i, width - 0.6, size, t["factor_body"]) + 0.17
                                        for i in texts) + 0.8)
            self.card(slide, x, CONTENT_TOP, width, card_h)
            self.text(slide, x + 0.3, CONTENT_TOP + 0.35, width - 0.6, card_h - 0.7,
                      [P(item, size, t["text"], after=10) for item in texts])
        return slide

    def process(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        items = [i for i in plan["items"] if i["type"] in ("bullet", "text")]
        count = len(items)
        accent_fill, on_accent = t["accent"], t["on_accent"]
        if count <= 5:
            col_w = CW / count
            line_y = CONTENT_TOP + 0.4
            self.shape(slide, MSO_SHAPE.RECTANGLE, MARGIN + 0.35, line_y - 0.015,
                       CW - col_w + 0.1, 0.03, t["border"])
            heads = [_split_head(i.get("raw", i["text"])) for i in items]
            inner = col_w - 0.35
            size_pair = (18, 16)
            for pair in ((24, 20), (22, 18), (20, 18), (18, 16), (16, 14)):
                if all(text_height((h or "") + " ", inner, pair[0], t["factor_head"])
                       + text_height(b, inner, pair[1], t["factor_body"]) <= CONTENT_H - 1.3
                       for h, b in heads):
                    size_pair = pair
                    break
            for position, (head, body) in enumerate(heads):
                x = MARGIN + position * col_w
                badge = self.shape(slide, MSO_SHAPE.OVAL, x, line_y - 0.35, 0.7, 0.7, accent_fill)
                frame = badge.text_frame
                frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
                frame.vertical_anchor = MSO_ANCHOR.MIDDLE
                paragraph = frame.paragraphs[0]
                paragraph.alignment = PP_ALIGN.CENTER
                run = paragraph.add_run()
                run.text = str(position + 1)
                run.font.size = Pt(22)
                run.font.bold = True
                run.font.color.rgb = self.rgb(on_accent)
                paragraphs = []
                if head:
                    paragraphs.append(P(head, size_pair[0], t["title"], bold=True, head=True, after=6))
                paragraphs.append(P(body, size_pair[1] if head else size_pair[1] + 2, t["text"]))
                self.text(slide, x, line_y + 0.65, inner, CONTENT_H - 1.2, paragraphs)
        else:
            pitch = CONTENT_H / count
            self.shape(slide, MSO_SHAPE.RECTANGLE, MARGIN + 0.27, CONTENT_TOP + 0.3, 0.03,
                       pitch * (count - 1), t["border"])
            for position, item in enumerate(items):
                y = CONTENT_TOP + position * pitch
                badge = self.shape(slide, MSO_SHAPE.OVAL, MARGIN, y + 0.02, 0.56, 0.56, accent_fill)
                frame = badge.text_frame
                frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
                frame.vertical_anchor = MSO_ANCHOR.MIDDLE
                paragraph = frame.paragraphs[0]
                paragraph.alignment = PP_ALIGN.CENTER
                run = paragraph.add_run()
                run.text = str(position + 1)
                run.font.size = Pt(16)
                run.font.bold = True
                run.font.color.rgb = self.rgb(on_accent)
                size = fit_size(item["text"], CW - 0.95, pitch - 0.1, (20, 18, 16, 14), t["factor_body"]) or 14
                self.text(slide, MARGIN + 0.85, y, CW - 0.85, pitch - 0.05,
                          [P(item["text"], size, t["text"])], anchor="top")
        return slide

    def timeline(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        items = [item for item in plan["items"] if item["type"] in ("bullet", "text")]
        if not items:
            return slide
        count = len(items)
        left, right = MARGIN + 0.4, SLIDE_W - MARGIN - 0.4
        rail_y = CONTENT_TOP + 0.48
        if count > 1:
            self.shape(slide, MSO_SHAPE.RECTANGLE, left, rail_y - 0.025,
                       right - left, 0.05, t["border"])
        slot = (right - left) / max(1, count - 1)
        card_w = min(2.35, CW / count - 0.1)
        card_top = rail_y + 0.45
        for position, item in enumerate(items):
            center = left + position * slot if count > 1 else (left + right) / 2
            marker = self.shape(slide, MSO_SHAPE.OVAL, center - 0.16, rail_y - 0.16,
                                0.32, 0.32, t["primary"])
            marker.name = "Zeitstrahl-Marker %d" % (position + 1)
            self.shape(slide, MSO_SHAPE.RECTANGLE, center - 0.015, rail_y + 0.16,
                       0.03, 0.2, t["accent"])
            x = max(MARGIN, min(SLIDE_W - MARGIN - card_w, center - card_w / 2))
            self.card(slide, x, card_top, card_w, CONTENT_BOTTOM - card_top - 0.08)
            heading, body = _split_head(item.get("raw", item["text"]))
            heading = heading or "Schritt %d" % (position + 1)
            self.text(slide, x + 0.2, card_top + 0.2, card_w - 0.4, 0.62,
                      [P(heading, 18, t["title"], bold=True, head=True)])
            self.text(slide, x + 0.2, card_top + 0.9, card_w - 0.4,
                      CONTENT_BOTTOM - card_top - 1.15,
                      [P(body, 16, t["text"])])
        return slide

    def funnel(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        items = [item for item in plan["items"] if item["type"] in ("bullet", "text")]
        if not items:
            return slide
        count = len(items)
        max_width = min(CW * 0.84, 9.2)
        min_width = max(4.0, max_width * 0.52)
        gap = 0.08
        height = min(0.82, (CONTENT_H - gap * (count - 1)) / count)
        for position, item in enumerate(items):
            ratio = position / max(1, count - 1)
            width = max_width - (max_width - min_width) * ratio
            x = (SLIDE_W - width) / 2
            y = CONTENT_TOP + position * (height + gap)
            fill = t["chart_colors"][position % len(t["chart_colors"])]
            segment = self.shape(slide, MSO_SHAPE.TRAPEZOID, x, y, width, height,
                                 fill)
            segment.rotation = 180
            segment.name = "Trichter-Stufe %d" % (position + 1)
            heading, body = _split_head(item.get("raw", item["text"]))
            label = heading or "Stufe %d" % (position + 1)
            text = label if not body else "%s · %s" % (label, body)
            self.text(slide, x + 0.28, y + 0.08, width - 0.56, height - 0.16,
                      [P(text, 16, on_color(fill), bold=True, align="c")],
                      anchor="middle", align="c")
        return slide

    def flow(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        items = [item for item in plan["items"] if item["type"] in ("bullet", "text")]
        if not items:
            return slide
        count = len(items)
        gap = 0.3
        width = (CW - gap * (count - 1)) / count
        height = min(2.75, CONTENT_H - 0.4)
        top = CONTENT_TOP + (CONTENT_H - height) / 2
        for position, item in enumerate(items):
            x = MARGIN + position * (width + gap)
            self.card(slide, x, top, width, height)
            badge = self.shape(slide, MSO_SHAPE.OVAL, x + 0.22, top + 0.22,
                               0.44, 0.44, t["accent"])
            badge.name = "Prozessschritt %d" % (position + 1)
            heading, body = _split_head(item.get("raw", item["text"]))
            self.text(slide, x + 0.22, top + 0.84, width - 0.44, 0.68,
                      [P(heading or "Schritt %d" % (position + 1), 18, t["title"],
                         bold=True, head=True)])
            self.text(slide, x + 0.22, top + 1.58, width - 0.44, height - 1.82,
                      [P(body, 15, t["text"])])
            if position < count - 1:
                arrow = self.shape(slide, MSO_SHAPE.CHEVRON,
                                   x + width + 0.04, top + height / 2 - 0.18,
                                   gap - 0.08, 0.36, t["primary"])
                arrow.name = "Prozessverbindung %d" % (position + 1)
        return slide

    def quadrant(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        items = [item for item in plan["items"] if item["type"] in ("bullet", "text")]
        gap = 0.28
        width = (CW - gap) / 2
        height = (CONTENT_H - gap) / 2
        for position, item in enumerate(items[:4]):
            column, row = position % 2, position // 2
            x = MARGIN + column * (width + gap)
            y = CONTENT_TOP + row * (height + gap)
            self.card(slide, x, y, width, height)
            self.shape(slide, MSO_SHAPE.RECTANGLE, x, y, 0.1, height,
                       t["chart_colors"][position % len(t["chart_colors"])])
            heading, body = _split_head(item.get("raw", item["text"]))
            self.text(slide, x + 0.34, y + 0.26, width - 0.62, 0.62,
                      [P(heading or "Bereich %d" % (position + 1), 20, t["title"],
                         bold=True, head=True)])
            self.text(slide, x + 0.34, y + 1.0, width - 0.62, height - 1.25,
                      [P(body, 17, t["text"])])
        return slide

    def infographic(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        items = [item for item in plan["items"] if item["type"] in ("bullet", "text")]
        if not items and plan.get("kpis"):
            return self.kpi(plan)
        if not items:
            return slide
        count = len(items)
        columns = 2 if count <= 2 else 3
        rows = math.ceil(count / float(columns))
        gap = 0.28
        width = (CW - gap * (columns - 1)) / columns
        height = (CONTENT_H - gap * (rows - 1)) / rows
        for position, item in enumerate(items):
            column, row = position % columns, position // columns
            x = MARGIN + column * (width + gap)
            y = CONTENT_TOP + row * (height + gap)
            self.card(slide, x, y, width, height)
            self.shape(slide, MSO_SHAPE.RECTANGLE, x, y, width, 0.1,
                       t["chart_colors"][position % len(t["chart_colors"])])
            badge = self.shape(slide, MSO_SHAPE.OVAL, x + 0.22, y + 0.26,
                               0.48, 0.48, t["primary"])
            badge.name = "Infografik-Punkt %d" % (position + 1)
            heading, body = _split_head(item.get("raw", item["text"]))
            self.text(slide, x + 0.84, y + 0.23, width - 1.06, 0.68,
                      [P(heading or "Punkt %d" % (position + 1), 18, t["title"],
                         bold=True, head=True)])
            self.text(slide, x + 0.26, y + 1.02, width - 0.52, height - 1.22,
                      [P(body, 16, t["text"])])
        return slide

    def dashboard(self, plan):
        if plan.get("kpis"):
            return self.kpi(plan)
        return self.infographic(plan)

    def agenda(self, plan):
        t = self.t
        slide = self.content_slide(plan)
        items = [i["text"] for i in plan["items"] if i["type"] in ("bullet", "text")][:12]
        per_column = 6 if len(items) > 6 else len(items)
        columns = math.ceil(len(items) / float(per_column)) if items else 1
        col_w = (CW - 0.5 * (columns - 1)) / columns
        pitch = min(0.8, CONTENT_H / max(1, per_column))
        number_color = t["primary_text"]
        for position, line in enumerate(items):
            column, row = position // per_column, position % per_column
            x = MARGIN + column * (col_w + 0.5)
            y = CONTENT_TOP + row * pitch
            self.text(slide, x, y, 0.95, pitch - 0.1,
                      [P("%02d" % (position + 1), 28, number_color, bold=True, head=True)], anchor="middle")
            size = fit_size(line, col_w - 1.2, pitch - 0.1, (24, 22, 20, 18, 16), t["factor_body"]) or 16
            self.text(slide, x + 1.0, y, col_w - 1.0, pitch - 0.1, [P(line, size, t["text"])],
                      anchor="middle")
            self.shape(slide, MSO_SHAPE.RECTANGLE, x, y + pitch - 0.06, col_w, 0.012, t["border"])
        return slide

    def fullbleed(self, plan):
        t = self.t
        slide = self.new_slide("Inhalt", notes=plan.get("notes", ""))
        self.drop_placeholders(slide)
        texts = [i["text"] for i in plan["items"] if i["type"] in ("bullet", "text")][:4]
        drawn = self.picture(slide, plan.get("image_id"), 0, 0, SLIDE_W, SLIDE_H, round_corners=False)
        if drawn:
            self.to_back(slide, slide.shapes[-1])
        self.shape(slide, MSO_SHAPE.RECTANGLE, 0, 0, SLIDE_W, SLIDE_H, "000000", alpha=58, back=False)
        overlay = slide.shapes[-1]
        self.to_back(slide, overlay, 3 if drawn else 2)
        self.set_title(slide, plan["title"], (40, 36, 34, 32, 30), color="FFFFFF", width=CW)
        self.shape(slide, MSO_SHAPE.RECTANGLE, MARGIN, 1.74, 0.9, 0.06, ensure_contrast(t["accent"], "1A1A1A"))
        if texts:
            size = bullets_fit(texts, CW, CONTENT_H - 0.9, t["factor_body"]) or 16
            self.text(slide, MARGIN, CONTENT_TOP, CW, CONTENT_H - 0.9,
                      [P(x, min(size, 24), "FFFFFF", after=10) for x in texts])
        asset_ok = drawn
        if asset_ok:
            asset = self.images["assets"].get(plan["image_id"].lower(), {})
            source = self.images["sources"].get(str(asset.get("source_id", "")), {})
            credit = source.get("author") or source.get("credit") or "Urheber nicht angegeben"
            license_name = asset.get("license") or source.get("license") or "Lizenzangabe"
            caption = "%s · %s · %s" % (str(source.get("title", "Wikimedia Commons"))[:48],
                                        str(credit)[:40], str(license_name)[:40])
            self.text(slide, MARGIN, 6.5, CW - 1.8, 0.4, [P(caption, CAPTION_SIZE, "FFFFFF")],
                      anchor="bottom")
        self.footer(slide, "FFFFFF", show_title=False)
        return slide

    def sources(self, entries, page, pages, title):
        t = self.t
        slide = self.new_slide("Inhalt")
        self.drop_placeholders(slide)
        suffix = " %d" % (page + 1) if pages > 1 else ""
        self.set_title(slide, title + suffix, TITLE_SIZES)
        self.shape(slide, MSO_SHAPE.RECTANGLE, MARGIN, 1.74, 0.9, 0.06, t["accent"])
        pitch = 0.58
        link_color = t["primary_text"]
        for position, source in enumerate(entries):
            y = CONTENT_TOP + position * pitch
            source_title = "[%s] %s" % (source.get("id", page * 8 + position + 1), source.get("title", "Quelle"))
            self.text(slide, MARGIN + 0.1, y, CW - 0.2, 0.3,
                      [P(source_title[:160], 16, link_color, bold=True, link=str(source["url"]))])
            detail = str(source.get("domain") or urlparse(source["url"]).hostname)
            if source.get("license"):
                detail += " · " + str(source["license"])
            self.text(slide, MARGIN + 0.1, y + 0.3, CW - 0.2, 0.24, [P(detail[:200], CAPTION_SIZE, t["muted"])])
            if position < len(entries) - 1:
                self.shape(slide, MSO_SHAPE.RECTANGLE, MARGIN + 0.1, y + pitch - 0.04, CW - 0.2, 0.01, t["border"])
        self.footer(slide, t["muted"])
        return slide


def _shape_text_height(shape):
    frame = shape.text_frame
    width = max(0.1, shape.width / float(Inches(1)))
    left = frame.margin_left or 0
    right = frame.margin_right or 0
    top = frame.margin_top or 0
    bottom = frame.margin_bottom or 0
    content_width = max(0.1, width - (left + right) / float(Inches(1)))
    available_height = max(0.0, shape.height / float(Inches(1)) - (
        top + bottom) / float(Inches(1)))
    required = 0.0
    max_size = 0.0
    for paragraph in frame.paragraphs:
        sizes = [run.font.size.pt for run in paragraph.runs if run.font.size is not None]
        size = max(sizes) if sizes else 16.0
        max_size = max(max_size, size)
        font_names = [run.font.name for run in paragraph.runs if run.font.name]
        factor = FONT_FACTOR.get(font_names[0], 0.55) if font_names else 0.55
        spacing = paragraph.line_spacing
        if isinstance(spacing, (int, float)) and not hasattr(spacing, "pt"):
            line_spacing = max(1.0, spacing)
        elif spacing is not None:
            line_spacing = max(1.0, spacing.pt / size)
        else:
            line_spacing = 1.15
        if line_spacing <= 0:
            line_spacing = 1.15
        required += text_height(paragraph.text, content_width, size, factor, line_spacing)
        if paragraph.space_after is not None:
            required += paragraph.space_after.pt / 72.0
    return required, available_height, max_size


def _repair_and_audit_presentation(presentation, report):
    """Repair safe text/object bounds, fit text, and report unresolved collisions."""
    slide_width, slide_height = int(presentation.slide_width), int(presentation.slide_height)
    repaired = 0
    overflow_count = 0
    collision_count = 0
    for slide_number, slide in enumerate(presentation.slides, 1):
        text_bounds = []
        for shape in slide.shapes:
            has_text = bool(getattr(shape, "has_text_frame", False) and shape.text.strip())
            is_visual = has_text or bool(getattr(shape, "has_table", False)) \
                or bool(getattr(shape, "has_chart", False)) \
                or shape.shape_type == MSO_SHAPE_TYPE.PICTURE
            if not is_visual:
                continue
            original = (shape.left, shape.top, shape.width, shape.height)
            shape.width = min(max(1, shape.width), slide_width)
            shape.height = min(max(1, shape.height), slide_height)
            shape.left = min(max(0, shape.left), slide_width - shape.width)
            shape.top = min(max(0, shape.top), slide_height - shape.height)
            if original != (shape.left, shape.top, shape.width, shape.height):
                repaired += 1
                report.append("Folie %d: Objekt in den Folienbereich angepasst." % slide_number)
            if not has_text:
                continue
            for attempt in range(3):
                required, available, max_size = _shape_text_height(shape)
                if required <= available or max_size <= 12:
                    break
                scale = min(0.92, available * 0.92 / max(required, 0.01))
                for paragraph in shape.text_frame.paragraphs:
                    for run in paragraph.runs:
                        if run.font.size is not None:
                            run.font.size = Pt(max(12, int(run.font.size.pt * scale)))
                repaired += 1
            required, available, _ = _shape_text_height(shape)
            if required > available + 0.04:
                overflow_count += 1
                report.append("Folie %d: Textüberlauf bleibt nach Schriftanpassung möglich." % slide_number)
            text_bounds.append((shape, shape.left, shape.top,
                                shape.left + shape.width, shape.top + shape.height))
        for position, first in enumerate(text_bounds):
            _, left_a, top_a, right_a, bottom_a = first
            for second in text_bounds[position + 1:]:
                _, left_b, top_b, right_b, bottom_b = second
                overlap_w = min(right_a, right_b) - max(left_a, left_b)
                overlap_h = min(bottom_a, bottom_b) - max(top_a, top_b)
                if overlap_w <= Inches(0.03) or overlap_h <= Inches(0.03):
                    continue
                contained = ((left_a <= left_b and top_a <= top_b
                              and right_a >= right_b and bottom_a >= bottom_b)
                             or (left_b <= left_a and top_b <= top_a
                                 and right_b >= right_a and bottom_b >= bottom_a))
                if not contained:
                    collision_count += 1
                    report.append("Folie %d: Überlappung zwischen Textfeldern prüfen." % slide_number)
    return {
        "slides": len(presentation.slides),
        "repairs": repaired,
        "overflows": overflow_count,
        "collisions": collision_count,
        "layout": "passed" if not overflow_count and not collision_count else "review",
    }

# ---------------------------------------------------------------------------
# Animationen: automatisch ablaufende Einblendungen (ohne Klick)
# ---------------------------------------------------------------------------
_TRANSITIONS = ("fade", "push", "wipe", "cover", "split", "dissolve", "zoom")
# Effekt -> (presetID, presetSubtype, Dauer ms)
_EFFECTS = {
    "fade": (10, 0, 600), "wipe": (22, 8, 600), "wipeup": (22, 1, 600), "dissolve": (9, 0, 700),
    "fly_l": (2, 8, 700), "fly_r": (2, 2, 700), "fly_t": (2, 1, 700), "fly_b": (2, 4, 700),
    "float_up": (42, 0, 700), "float_down": (47, 0, 700), "zoom": (53, 16, 600), "spin": (31, 16, 800),
}
# Animationsfamilien: Rolle -> Effekte (werden reihum verwendet)
_FAMILIES = {
    "dynamisch": {"title": ["fly_l"], "card": ["float_up"], "text": ["fly_r", "fly_l"],
                  "media": ["zoom"], "small": ["fade"]},
    "sanft": {"title": ["float_down"], "card": ["float_up"], "text": ["float_up", "fade"],
              "media": ["fade"], "small": ["fade"]},
    "wirbel": {"title": ["wipe"], "card": ["spin", "zoom"], "text": ["fly_b", "fly_t"],
               "media": ["spin"], "small": ["zoom"]},
    "kino": {"title": ["wipe"], "card": ["fly_b"], "text": ["wipeup", "fade"],
             "media": ["wipe"], "small": ["fade"]},
    "pop": {"title": ["zoom"], "card": ["zoom"], "text": ["zoom", "fade"],
            "media": ["zoom"], "small": ["zoom"]},
}
for _name in ("fade", "wipe", "wipeup", "dissolve"):
    _FAMILIES[_name] = {r: [_name] for r in ("title", "card", "text", "media", "small")}
_AUTO_FAMILIES = ("dynamisch", "sanft", "wirbel", "kino", "pop")


def _animation_name(text):
    value = re.sub(r"[^a-zäöüß]", "", str(text or "").lower())
    if not value:
        return None
    if value.startswith(("kein", "aus", "ohne", "none")):
        return "off"
    for prefix, name in (("dynam", "dynamisch"), ("sanft", "sanft"), ("wirbel", "wirbel"),
                         ("kino", "kino"), ("pop", "pop"), ("fliegen", "dynamisch"),
                         ("wisch", "wipe"), ("wipe", "wipe"), ("auflös", "dissolve"),
                         ("dissolve", "dissolve"), ("einblend", "fade"), ("fade", "fade"),
                         ("überblend", "fade"), ("hoch", "wipeup"), ("up", "wipeup")):
        if value.startswith(prefix):
            return name
    return None


def _anim_num(spid, attr, start, end, dur, nid):
    def val(v):
        return '<p:strVal val="%s"/>' % v if isinstance(v, str) else '<p:fltVal val="%s"/>' % v
    return ('<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="%d" dur="%d" '
            'fill="hold"/><p:tgtEl><p:spTgt spid="%d"/></p:tgtEl><p:attrNameLst><p:attrName>%s'
            '</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val>%s</p:val></p:tav>'
            '<p:tav tm="100000"><p:val>%s</p:val></p:tav></p:tavLst></p:anim>'
            % (nid(), dur, spid, attr, val(start), val(end)))


def _effect_xml(effect, spid, delay, nid):
    preset, subtype, dur = _EFFECTS[effect]
    fade = ('<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="%d" dur="%d"/><p:tgtEl>'
            '<p:spTgt spid="%d"/></p:tgtEl></p:cBhvr></p:animEffect>')
    inner = ""
    if effect in ("fade", "dissolve", "wipe", "wipeup"):
        flt = {"fade": "fade", "dissolve": "dissolve", "wipe": "wipe(left)", "wipeup": "wipe(up)"}[effect]
        inner = ('<p:animEffect transition="in" filter="%s"><p:cBhvr><p:cTn id="%d" dur="%d"/><p:tgtEl>'
                 '<p:spTgt spid="%d"/></p:tgtEl></p:cBhvr></p:animEffect>' % (flt, nid(), dur, spid))
    elif effect.startswith("fly_"):
        side = effect[-1]
        attr, start = {"l": ("ppt_x", "0-#ppt_w/2"), "r": ("ppt_x", "1+#ppt_w/2"),
                       "t": ("ppt_y", "0-#ppt_h/2"), "b": ("ppt_y", "1+#ppt_h/2")}[side]
        inner = _anim_num(spid, attr, start, "#%s" % attr, dur, nid)
    elif effect in ("float_up", "float_down"):
        sign = "+" if effect == "float_up" else "-"
        inner = (_anim_num(spid, "ppt_y", "#ppt_y%s0.12" % sign, "#ppt_y", dur, nid)
                 + fade % (nid(), dur, spid))
    elif effect == "zoom":
        inner = (_anim_num(spid, "ppt_w", 0, "#ppt_w", dur, nid)
                 + _anim_num(spid, "ppt_h", 0, "#ppt_h", dur, nid) + fade % (nid(), dur, spid))
    elif effect == "spin":
        inner = (_anim_num(spid, "ppt_w", 0, "#ppt_w", dur, nid)
                 + _anim_num(spid, "ppt_h", 0, "#ppt_h", dur, nid)
                 + _anim_num(spid, "style.rotation", 90, 0, dur, nid) + fade % (nid(), dur, spid))
    return ('<p:par><p:cTn id="%d" presetID="%d" presetClass="entr" presetSubtype="%d" fill="hold" '
            'nodeType="withEffect"><p:stCondLst><p:cond delay="%d"/></p:stCondLst><p:childTnLst>'
            '<p:set><p:cBhvr><p:cTn id="%d" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/>'
            '</p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="%d"/></p:tgtEl><p:attrNameLst>'
            '<p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to>'
            '<p:strVal val="visible"/></p:to></p:set>%s</p:childTnLst></p:cTn></p:par>'
            % (nid(), preset, subtype, delay, nid(), spid, inner))


def animate_slide(slide, name):
    """Bewegt Titel und Inhalte nacheinander automatisch ins Bild (kein Klick nötig)."""
    family = _FAMILIES.get(name)
    if not family:
        return 0
    tree = slide.shapes._spTree
    title = slide.shapes.title
    started = title is None
    targets = []
    for element in list(tree):
        tag = etree.QName(element).localname
        if tag not in ("sp", "pic", "graphicFrame", "cxnSp"):
            continue
        shape = next((x for x in slide.shapes if x._element is element), None)
        if shape is None:
            continue
        if not started:
            if element is title._element:
                started = True
            else:
                continue
        try:
            w, h, top = shape.width / 914400.0, shape.height / 914400.0, shape.top / 914400.0
        except (TypeError, ValueError):
            continue
        has_text = bool(getattr(shape, "has_text_frame", False) and shape.text_frame.text.strip())
        if top > 6.9 or (not has_text and tag == "sp" and (w < 0.2 or h < 0.2)):
            continue
        if title is not None and element is title._element:
            role = "title"
        elif tag in ("pic", "graphicFrame"):
            role = "media"
        elif has_text:
            role = "text"
        elif w >= 0.9 and h >= 0.9:
            role = "card"
        else:
            role = "small"
        targets.append((shape.shape_id, role))
    if not targets:
        return 0
    step = min(200, int(1600 / max(1, len(targets))))
    counter = [2]

    def nid():
        counter[0] += 1
        return counter[0]

    seen = {}
    effects = []
    for position, (spid, role) in enumerate(targets):
        options = family[role]
        index = seen.get(role, 0)
        seen[role] = index + 1
        effects.append(_effect_xml(options[index % len(options)], spid, position * step, nid))
    outer, middle = nid(), nid()
    xml = (
        '<p:timing xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:tnLst>'
        '<p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>'
        '<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq">'
        '<p:childTnLst><p:par><p:cTn id="%d" fill="hold"><p:stCondLst><p:cond delay="indefinite"/>'
        '<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst>'
        '<p:par><p:cTn id="%d" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst>'
        '<p:childTnLst>%s</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>'
        '</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/>'
        '</p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl>'
        '<p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par>'
        '</p:tnLst></p:timing>'
    ) % (outer, middle, "".join(effects))
    node = etree.fromstring(xml)
    root = slide._element
    anchor = root.find(qn("p:transition"))
    if anchor is None:
        anchor = root.find(qn("p:clrMapOvr"))
    if anchor is None:
        anchor = root.find(qn("p:cSld"))
    anchor.addnext(node)
    return len(targets)


def improve_existing_presentation(presentation_bytes, title=None):
    """Restyle a supplied deck in place while preserving its editable objects."""
    if not isinstance(presentation_bytes, (bytes, bytearray)) or not presentation_bytes:
        raise ValueError("Die vorhandene PowerPoint-Datei ist leer oder ungültig.")
    from pptx.exc import PackageNotFoundError

    try:
        presentation = Presentation(io.BytesIO(presentation_bytes))
    except (PackageNotFoundError, OSError, ValueError, EOFError, zipfile.BadZipFile) as error:
        raise ValueError("Die vorhandene PowerPoint-Datei konnte nicht geöffnet werden.") from error
    if not presentation.slides:
        raise ValueError("Die vorhandene PowerPoint-Datei enthält keine Folien.")
    theme = _finalize_theme(_THEME_DEFS[DEFAULT_THEME])
    apply_theme(presentation, theme)
    if title:
        presentation.core_properties.title = str(title)[:120]
    report = ["Vorhandene Folien und native PowerPoint-Objekte wurden beibehalten."]
    for slide in presentation.slides:
        try:
            background = _hex(slide.background.fill.fore_color.rgb)
        except (AttributeError, TypeError, ValueError):
            background = theme["bg"]
        foreground = ensure_contrast(theme["text"], background)
        heading_color = ensure_contrast(theme["title"], background)
        for shape in slide.shapes:
            if getattr(shape, "has_table", False):
                table = shape.table
                for row_index, row in enumerate(table.rows):
                    for cell in row.cells:
                        for paragraph in cell.text_frame.paragraphs:
                            for run in paragraph.runs:
                                run.font.name = theme["body_font"]
                                run.font.size = Pt(15)
                                run.font.bold = row_index == 0 or run.font.bold
                                run.font.color.rgb = RGBColor.from_string(foreground)
                continue
            if not getattr(shape, "has_text_frame", False) or not shape.text.strip():
                continue
            is_title = shape.top < Inches(1.65) or (
                getattr(shape, "is_placeholder", False)
                and "TITLE" in str(shape.placeholder_format.type).upper())
            font_name = theme["head_font"] if is_title else theme["body_font"]
            font_size = 30 if is_title else 18
            color = heading_color if is_title else foreground
            for paragraph in shape.text_frame.paragraphs:
                paragraph.space_after = Pt(6 if is_title else 4)
                for run in paragraph.runs:
                    run.font.name = font_name
                    run.font.size = Pt(font_size)
                    run.font.color.rgb = RGBColor.from_string(color)
    metrics = _repair_and_audit_presentation(presentation, report)
    report.append(
        "Qualitätsprüfung: %d sichere Korrekturen, %d mögliche Textüberläufe, "
        "%d Textfeldüberlappungen." % (
            metrics["repairs"], metrics["overflows"], metrics["collisions"]))
    output = io.BytesIO()
    presentation.save(output)
    return output.getvalue(), report


# ---------------------------------------------------------------------------
# Einstieg
# ---------------------------------------------------------------------------


def build_presentation(title, content, web_images=None, sources=None, helpers=None):
    """Erzeugt die PPTX. Rückgabe: (Bytes, Liste mit Hinweisen)."""
    helpers = helpers or {}
    safe_url = helpers.get("safe_image_url") or (lambda value: False)
    download = helpers.get("download_image")
    report = []
    title = re.sub(r"\s+", " ", str(title or "Präsentation")).strip()[:120] or "Präsentation"
    deck, slides = parse_deck(content, title)

    key = _theme_key(deck["theme"])
    palette = legacy_palette(deck["palette_lines"])
    style_key = _style_key(deck.get("style"))
    outline = " ".join(sl["title"] for sl in slides)
    auto_theme, style_key = choose_design(title, outline + " " + content, key, style_key)
    if len(palette) >= 2:
        raw_theme = theme_from_palette(palette)
    else:
        raw_theme = _THEME_DEFS[key or auto_theme]
    theme = _finalize_theme(raw_theme)
    style = _STYLE_DEFS[style_key]
    report.append("Design: Theme „%s“ · Stil „%s“ (automatisch gewählt, falls nicht vorgegeben)." % (
        theme["name"], style["name"]))

    assets = {}
    for asset in web_images or []:
        if not isinstance(asset, dict):
            continue
        asset_id = str(asset.get("id") or "").lower()
        if re.fullmatch(r"img-\d+", asset_id) and safe_url(str(asset.get("image_url") or "")):
            assets[asset_id] = asset
    available = sorted(assets, key=lambda value: int(value.split("-", 1)[1]))
    used = set()
    for slide in slides:
        image_id = str(slide.get("image_id") or "").lower()
        if image_id in assets and image_id not in used:
            used.add(image_id)
            slide["image_id"] = image_id
        else:
            slide["image_id"] = ""
    for slide in slides:
        if slide["image_id"] or any(i["type"] == "table" for i in slide["items"]) \
                or slide["kpis"] or slide["quote"] or slide["hint"] in ("section", "agenda", "closing"):
            continue
        candidate = next((c for c in available if c not in used), None)
        if candidate:
            slide["image_id"] = candidate
            used.add(candidate)
    sources_by_id = {str(s.get("id")): s for s in (sources or [])
                     if isinstance(s, dict) and str(s.get("id", "")).isdigit()}

    valid_sources = []
    for source in sources or []:
        if not isinstance(source, dict):
            continue
        parsed = urlparse(str(source.get("url") or ""))
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password:
            continue
        valid_sources.append(source)
    valid_sources = valid_sources[:16]

    prs = Presentation()
    prs.slide_width = Inches(SLIDE_W)
    prs.slide_height = Inches(SLIDE_H)
    prs.core_properties.title = title
    layouts = prepare_master(prs, theme)

    plan = plan_slides(slides, theme, report)
    renderer = Renderer(prs, layouts, theme, {"assets": assets, "sources": sources_by_id,
                                              "download": download}, title, report, style)
    transition = re.sub(r"[^a-zäöüß]", "", str(deck["transition"] or "").lower())
    style_index = list(_STYLE_DEFS).index(style_key)
    renderer.transition = _TRANSITIONS[style_index % len(_TRANSITIONS)]
    if transition.startswith(("kein", "aus", "ohne", "none")):
        renderer.transition = None
    else:
        for prefix, name in (("schieb", "push"), ("push", "push"), ("wisch", "wipe"), ("wipe", "wipe"),
                             ("abdeck", "cover"), ("cover", "cover"), ("teil", "split"),
                             ("split", "split"), ("auflös", "dissolve"), ("dissolve", "dissolve"),
                             ("zoom", "zoom"), ("überblend", "fade"), ("fade", "fade")):
            if transition.startswith(prefix):
                renderer.transition = name
                break
    renderer.total = len(plan) + (len(valid_sources) + 7) // 8

    for item in plan:
        kind = item["kind"]
        if kind == "cover":
            renderer.cover(item)
            # Fußzeile auf der Titelfolie bewusst ohne Seitenzahl
        elif kind == "closing":
            renderer.cover(item, closing=True)
        else:
            getattr(renderer, {"statement": "statement", "bullets": "bullets", "cards": "cards",
                               "groups": "groups", "kpi": "kpi", "quote": "quote", "table": "table",
                               "chart": "chart", "process": "process", "agenda": "agenda",
                               "section": "section", "fullbleed": "fullbleed",
                               "timeline": "timeline", "funnel": "funnel", "flow": "flow",
                               "quadrant": "quadrant", "infographic": "infographic",
                               "dashboard": "dashboard"}[kind])(item)
    for page, start in enumerate(range(0, len(valid_sources), 8)):
        renderer.sources(valid_sources[start:start + 8], page, (len(valid_sources) + 7) // 8,
                         "Internet-Quellen")
    metrics = _repair_and_audit_presentation(prs, report)
    report.append(
        "Qualitätsprüfung: %d sichere Korrekturen, %d mögliche Textüberläufe, "
        "%d Textfeldüberlappungen." % (
            metrics["repairs"], metrics["overflows"], metrics["collisions"]))
    animation = _animation_name(deck.get("animation"))
    if animation is None:
        animation = _AUTO_FAMILIES[style_index % len(_AUTO_FAMILIES)]
    if animation != "off":
        for slide in prs.slides:
            animate_slide(slide, animation)
        report.append("Animation: %s, Übergang: %s." % (animation, renderer.transition or "keiner"))
    stream = io.BytesIO()
    prs.save(stream)
    return stream.getvalue(), report