"""
Receipt text → structured items (a light rule-based NER: name / quantity+unit / price).

Handles common Indian receipt styles:
    Amul Milk 1L 64.00            → Amul Milk, 1 L, ₹64
    Tomato 1kg 32.00              → Tomato, 1 KG, ₹32
    Parle-G 1 pack 10.00          → Parle-G, 1 PACK, ₹10
    2 x Maggi Noodles 70g 28.00   → Maggi Noodles, 140 G, ₹28
    Onion 2.5 KG @38 95.00        → Onion, 2.5 KG, ₹95
    Eggs 12 Nos 84.00             → Eggs, 12 PIECE, ₹84
    Banana 1 dz 60                → Banana, 1 DOZEN, ₹60
Header/footer lines (GST, totals, payment, phone…) are ignored.
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass

UNIT_ALIASES = {
    "kg": "KG", "kgs": "KG", "kilo": "KG",
    "g": "G", "gm": "G", "gms": "G", "gram": "G", "grams": "G", "gr": "G",
    "l": "L", "ltr": "L", "ltrs": "L", "litre": "L", "liter": "L", "lt": "L",
    "ml": "ML", "mls": "ML",
    "pc": "PIECE", "pcs": "PIECE", "piece": "PIECE", "pieces": "PIECE", "nos": "PIECE", "no": "PIECE", "ea": "PIECE", "unit": "PIECE",
    "pack": "PACK", "pkt": "PACK", "packet": "PACK", "packs": "PACK", "pk": "PACK",
    "dz": "DOZEN", "doz": "DOZEN", "dozen": "DOZEN",
    "bunch": "PIECE", "bnch": "PIECE", "bundle": "PIECE",
}

CATEGORY_KEYWORDS = {
    "Dairy": ["milk", "curd", "dahi", "paneer", "butter", "cheese", "ghee", "cream", "yogurt", "egg"],
    "Produce": ["tomato", "onion", "potato", "banana", "apple", "coriander", "spinach", "carrot", "lemon", "chilli", "ginger", "garlic", "cucumber", "mango", "capsicum", "palak", "methi"],
    "Bakery": ["bread", "bun", "pav", "cake", "rusk"],
    "Meat & Fish": ["chicken", "mutton", "fish", "prawn"],
    "Frozen": ["frozen", "ice cream", "peas"],
    "Grains & Pulses": ["rice", "dal", "atta", "flour", "poha", "rava", "suji", "besan", "oats", "chana", "rajma", "moong", "maida"],
    "Spices": ["masala", "turmeric", "haldi", "chilli powder", "jeera", "cumin", "salt", "pepper", "mustard"],
    "Snacks": ["biscuit", "parle", "maggi", "noodles", "chips", "namkeen", "kurkure", "cookies", "bhujia", "peanut"],
    "Beverages": ["tea", "coffee", "juice", "cola", "water", "bournvita", "horlicks"],
    "Household": ["detergent", "dishwash", "vim", "surf", "soap", "cleaner", "tissue", "harpic", "lizol"],
    "Personal Care": ["shampoo", "toothpaste", "colgate", "dove", "lotion"],
}

# typical shelf life used to pre-fill expiry (days); None = doesn't expire meaningfully
SHELF_LIFE = {"Dairy": 5, "Produce": 6, "Bakery": 4, "Meat & Fish": 2, "Frozen": 60, "Grains & Pulses": 180,
              "Spices": 365, "Snacks": 90, "Beverages": 180, "Household": None, "Personal Care": None, "Other": 30}

SKIP = re.compile(r"(sub\s*total|grand\s*total|\btotal\b|gst|cgst|sgst|igst|vat|tax|cash|card|upi|paytm|change|tender|"
                  r"thank|visit|invoice|bill\s*no|receipt|date|time|phone|ph[:.]|gstin|fssai|items?\s*:|qty\s+rate|"
                  r"savings|discount|round\s*off|balance|amount\s*due|net\s*amt|^\W*$)", re.I)

NUM = r"\d+(?:[.,]\d+)?"
PRICE_RE = re.compile(rf"(?:₹|rs\.?|inr)?\s*({NUM})\s*$", re.I)
MULT_RE = re.compile(r"^\s*(\d+)\s*[x×*]\s+", re.I)
QTY_RE = re.compile(rf"(?<![\w.])({NUM})\s*({'|'.join(sorted(UNIT_ALIASES, key=len, reverse=True))})\b\.?", re.I)
RATE_RE = re.compile(rf"@\s*(?:₹|rs\.?)?\s*{NUM}", re.I)
TRAILING_COUNT_RE = re.compile(rf"\s({NUM})\s*$")


# item-specific shelf life beats the category default
SHELF_OVERRIDES = {"butter": 60, "ghee": 180, "cheese": 30, "egg": 14, "onion": 30, "potato": 30, "garlic": 30,
                   "banana": 5, "coriander": 3, "spinach": 3, "paneer": 4, "bread": 4, "curd": 5}


def shelf_life(name: str, category: str):
    n = name.lower()
    for k, days in SHELF_OVERRIDES.items():
        if k in n:
            return days
    return SHELF_LIFE.get(category)


@dataclass
class Line:
    name: str
    qty: float
    unit: str
    price: float | None
    category: str
    expiryDays: int | None
    raw: str


def _num(s: str) -> float:
    return float(s.replace(",", "."))


def categorize(name: str) -> str:
    n = name.lower()
    for cat, kws in CATEGORY_KEYWORDS.items():
        if any(k in n for k in kws):
            return cat
    return "Other"


def _clean_name(s: str) -> str:
    s = re.sub(r"[#*|_]+", " ", s)
    s = re.sub(r"\s{2,}", " ", s).strip(" -:.")
    # Title-case ALL CAPS receipt text, but keep brand-like mixed case (e.g. "Parle-G")
    return s.title() if s.isupper() else s


def parse_line(raw: str) -> Line | None:
    line = raw.strip()
    if len(line) < 3 or SKIP.search(line):
        return None
    m = PRICE_RE.search(line)
    if not m:
        return None
    price = _num(m.group(1))
    body = line[: m.start()].rstrip()
    body = RATE_RE.sub("", body).strip()

    mult = 1.0
    mm = MULT_RE.match(body)
    if mm:
        mult = float(mm.group(1))
        body = body[mm.end():]

    qty, unit = None, None
    qm = None
    for qm in QTY_RE.finditer(body):
        pass  # take the last quantity mention (sizes usually come after the name)
    if qm:
        qty, unit = _num(qm.group(1)), UNIT_ALIASES[qm.group(2).lower()]
        body = (body[: qm.start()] + body[qm.end():]).strip()
    else:
        tc = TRAILING_COUNT_RE.search(body)  # "BREAD 1 45" → count 1
        if tc and _num(tc.group(1)) < 100:
            qty, unit = _num(tc.group(1)), "PIECE"
            body = body[: tc.start()].strip()

    name = _clean_name(body)
    if not re.search(r"[A-Za-z]{2,}", name):
        return None
    if qty is None:
        qty, unit = 1.0, "PIECE"
    qty = round(qty * mult, 3)
    cat = categorize(name)
    return Line(name=name, qty=qty, unit=unit, price=price, category=cat, expiryDays=shelf_life(name, cat), raw=raw.strip())


def parse_receipt(text: str) -> dict:
    lines = [l for l in text.splitlines() if l.strip()]
    items = [p for p in (parse_line(l) for l in lines) if p]
    store = next((l.strip() for l in lines[:3] if re.search(r"[A-Za-z]{3,}", l) and not PRICE_RE.search(l) and not SKIP.search(l)), None)
    total = None
    for l in reversed(lines):
        if re.search(r"(grand\s*total|net\s*amt|amount\s*due|\btotal\b)", l, re.I) and not re.search(r"sub\s*total", l, re.I):
            pm = PRICE_RE.search(l)
            if pm:
                total = _num(pm.group(1))
                break
    return {"store": store, "lines": lines, "items": [asdict(i) for i in items], "total": total}
