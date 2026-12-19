"""Deterministic content signals used to select PowerPoint themes and layouts."""

import math
import re


_THEME_RULES = (
    ("natur-wald", (
        "climate", "climate change", "climate-change", "klima", "klimawandel",
        "klimaschutz", "sustainability", "sustainable", "nachhaltigkeit",
        "renewable", "erneuerbare", "ecosystem", "emissions", "biodiversity",
        "biodiversität", "nature", "natur", "environment", "umwelt",
    )),
    ("akademisch", (
        "academic", "akademisch", "university", "universität", "wissenschaft",
        "research", "forschung", "study", "studie", "dissertation", "experiment",
    )),
    ("business-blau", (
        "business", "geschäftsbericht", "geschaeftsbericht", "enterprise",
        "financial", "finanzbericht", "strategy", "strategie", "annual report",
        "quarterly report", "revenue", "roi",
    )),
    ("modern-dunkel", (
        "software", "cloud", "cybersecurity", "cybersicherheit", "technology",
        "technologie", "artificial intelligence", "künstliche intelligenz",
        "generative ai", "machine learning", "ai", "ki", "ki-system",
        "security", "data platform",
    )),
    ("editorial-bordeaux", (
        "editorial", "magazine", "publishing", "publikation", "culture",
        "kultur", "history", "geschichte", "storytelling",
    )),
    ("kreativ", (
        "creative", "kreativ", "branding", "brand identity", "design concept",
        "kunst", "arts", "marketing campaign",
    )),
)

_YEAR = re.compile(r"\b(?:19|20)\d{2}\b")
_QUARTER = re.compile(r"\bq[1-4](?:\s*(?:19|20)\d{2})?\b", re.IGNORECASE)
_MONTH = re.compile(
    r"\b(?:jan(?:uary|uar)?|feb(?:ruary|ruar)?|mar(?:ch|z)?|märz|apr(?:il|il)?|"
    r"may|mai|jun(?:e|i)?|jul(?:y|i)?|aug(?:ust)?|sep(?:tember|t)?|"
    r"oct(?:ober|ober)?|okt(?:ober)?|nov(?:ember)?|dec(?:ember)?|dez(?:ember)?)\b",
    re.IGNORECASE,
)


def _contains(text, phrase):
    return bool(re.search(r"(?<!\w)%s(?!\w)" % re.escape(phrase), text, re.IGNORECASE))


def infer_theme_key(title, text=""):
    """Return a known theme key only when the deck topic gives a clear signal."""
    title_text = str(title or "").casefold()
    body_text = str(text or "").casefold()
    ranked = []
    for theme_key, terms in _THEME_RULES:
        title_hits = sum(1 for term in terms if _contains(title_text, term))
        body_hits = sum(1 for term in terms if _contains(body_text, term))
        ranked.append((title_hits * 3 + min(body_hits, 3), title_hits, theme_key))
    ranked.sort(reverse=True)
    if not ranked or ranked[0][0] < 3:
        return None
    if len(ranked) > 1 and ranked[0][:2] == ranked[1][:2]:
        return None
    return ranked[0][2]


def infer_layout(slide):
    """Infer a visual layout from ordered steps, dates, or concise labeled items."""
    items = [
        item for item in slide.get("items", [])
        if item.get("type") in ("bullet", "text")
    ]
    count = len(items)
    if count < 3:
        return None

    dated_items = sum(
        bool(
            _YEAR.search(str(item.get("text", "")))
            or _QUARTER.search(str(item.get("text", "")))
            or _MONTH.search(str(item.get("text", "")))
        )
        for item in items
    )
    if dated_items >= max(2, math.ceil(count * 0.5)):
        return "timeline"

    ordered_items = sum(bool(item.get("ordered")) for item in items)
    if ordered_items >= max(3, math.ceil(count * 0.8)) and count <= 7:
        return "process"

    if 5 <= count <= 6:
        labeled = sum(bool(re.match(
            r"^(?:[^:.!?|]{2,36}:\s+\S|\*\*[^*]{2,60}\*\*)",
            str(item.get("raw", item.get("text", ""))),
        )) for item in items)
        average_words = sum(
            len(str(item.get("text", "")).split()) for item in items
        ) / float(count)
        if labeled >= math.ceil(count * 0.6) and average_words <= 16:
            return "infographic"
    return None
