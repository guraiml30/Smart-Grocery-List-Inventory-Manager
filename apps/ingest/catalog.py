"""Barcode catalogue stub (a real deployment would call Open Food Facts / a retailer API)."""


def ean_valid(code: str) -> bool:
    """GS1 check digit for EAN-8 / UPC-A (12) / EAN-13 / GTIN-14."""
    if not code.isdigit() or len(code) not in (8, 12, 13, 14):
        return False
    digits = [int(c) for c in code]
    check = digits.pop()
    total = sum(d * (3 if i % 2 == 0 else 1) for i, d in enumerate(reversed(digits)))
    return (10 - total % 10) % 10 == check


def with_check_digit(base12: str) -> str:
    total = sum(int(d) * (3 if i % 2 else 1) for i, d in enumerate(base12))
    return base12 + str((10 - total % 10) % 10)


_PRODUCTS = [
    # (12-digit base, name, unit, category, brand, size)
    ("890126215006", "Amul Taaza Milk", "L", "Dairy", "Amul", "1 L"),
    ("890126201001", "Amul Butter", "G", "Dairy", "Amul", "500 g"),
    ("890126203001", "Amul Ghee", "ML", "Dairy", "Amul", "500 ml"),
    ("890126204500", "Amul Masti Dahi", "G", "Dairy", "Amul", "400 g"),
    ("890171911001", "Parle-G Biscuits", "PACK", "Snacks", "Parle", "250 g"),
    ("890105800567", "Maggi 2-Minute Noodles", "PACK", "Snacks", "Nestlé", "70 g"),
    ("890105200210", "Tata Tea Gold", "G", "Beverages", "Tata", "250 g"),
    ("890105201010", "Tata Salt", "KG", "Spices", "Tata", "1 kg"),
    ("890172513371", "Aashirvaad Shudh Chakki Atta", "KG", "Grains & Pulses", "ITC", "5 kg"),
    ("890172518122", "Britannia Bread", "PACK", "Bakery", "Britannia", "400 g"),
    ("890600105002", "India Gate Basmati Rice", "KG", "Grains & Pulses", "KRBL", "5 kg"),
    ("890124211012", "Everest Garam Masala", "G", "Spices", "Everest", "100 g"),
    ("890124211025", "Everest Turmeric Powder", "G", "Spices", "Everest", "200 g"),
    ("890103014008", "Surf Excel Easy Wash", "KG", "Household", "HUL", "1 kg"),
    ("890103030812", "Vim Dishwash Liquid", "ML", "Household", "HUL", "500 ml"),
    ("890103000561", "Colgate Strong Teeth", "G", "Personal Care", "Colgate", "200 g"),
    ("890149101140", "Haldiram's Aloo Bhujia", "G", "Snacks", "Haldiram's", "400 g"),
    ("890425600190", "Fortune Sunflower Oil", "L", "Grains & Pulses", "Adani Wilmar", "1 L"),
    ("890402107700", "Mother Dairy Paneer", "G", "Dairy", "Mother Dairy", "200 g"),
    ("890182510000", "Kissan Mixed Fruit Jam", "G", "Other", "HUL", "500 g"),
    ("890105800801", "Nescafé Classic", "G", "Beverages", "Nestlé", "100 g"),
    ("890106390009", "Bournvita", "G", "Beverages", "Cadbury", "500 g"),
    ("890505600011", "Kellogg's Corn Flakes", "G", "Grains & Pulses", "Kellogg's", "475 g"),
    ("890402110005", "Mother Dairy Frozen Peas", "G", "Frozen", "Mother Dairy", "500 g"),
]

CATALOGUE = {with_check_digit(b): {"name": n, "unit": u, "category": c, "brand": br, "size": sz} for b, n, u, c, br, sz in _PRODUCTS}

# The seed data uses these codes for the demo household; accept them too.
for code, base in [("8901262150064", "890126215006"), ("8901262010016", "890126201001"), ("8901262030014", "890126203001"),
                   ("8901719110016", "890171911001"), ("8901052002106", "890105200210"), ("8901725133719", "890172513371"),
                   ("8901725181222", "890172518122"), ("8906001050020", "890600105002"), ("8901242110123", "890124211012")]:
    CATALOGUE.setdefault(code, CATALOGUE[with_check_digit(base)])


def lookup(code: str) -> dict | None:
    hit = CATALOGUE.get(code)
    return {**hit, "valid": ean_valid(code)} if hit else None
