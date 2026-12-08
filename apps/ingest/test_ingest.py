import pytest

from catalog import ean_valid, lookup, with_check_digit
from parser import parse_line, parse_receipt


@pytest.mark.parametrize(
    "line,name,qty,unit,price",
    [
        ("Amul Milk 1L 64.00", "Amul Milk", 1, "L", 64.0),
        ("Tomato 1kg 32.00", "Tomato", 1, "KG", 32.0),
        ("Parle-G 1 pack 10.00", "Parle-G", 1, "PACK", 10.0),
        ("2 x Maggi Noodles 70g 28.00", "Maggi Noodles", 140, "G", 28.0),
        ("Onion 2.5 KG @38 95.00", "Onion", 2.5, "KG", 95.0),
        ("Eggs 12 Nos 84.00", "Eggs", 12, "PIECE", 84.0),
        ("BANANA 1 DZ 60.00", "Banana", 1, "DOZEN", 60.0),
        ("Bread 1 45.00", "Bread", 1, "PIECE", 45.0),
        ("VIM DISHWASH 500 ML 105.00", "Vim Dishwash", 500, "ML", 105.0),
    ],
)
def test_parse_line(line, name, qty, unit, price):
    p = parse_line(line)
    assert p is not None
    assert (p.name, p.qty, p.unit, p.price) == (name, qty, unit, price)


@pytest.mark.parametrize("line", ["Sub Total 313.00", "GST 0.00", "TOTAL 313.00", "Bill No: 4471", "Paid by UPI", "Card **** 4417", "---------"])
def test_skips_non_item_lines(line):
    assert parse_line(line) is None


def test_categories_and_shelf_life():
    milk = parse_line("Amul Milk 1L 64.00")
    rice = parse_line("BASMATI RICE 5 KG 649.00")
    assert (milk.category, milk.expiryDays) == ("Dairy", 5)
    assert parse_line("AMUL BUTTER 500 G 285.00").expiryDays == 60
    assert parse_line("Coriander 1 bunch 10.00").name == "Coriander"
    assert (rice.category, rice.expiryDays) == ("Grains & Pulses", 180)


def test_full_receipt():
    r = parse_receipt("RELIANCE SMART\nDate: 03/12/2026\nAmul Milk 1L 64.00\nTomato 1kg 32.00\nSub Total 96.00\nTOTAL 96.00")
    assert r["store"] == "RELIANCE SMART"
    assert r["total"] == 96.0
    assert [i["name"] for i in r["items"]] == ["Amul Milk", "Tomato"]


def test_ean_checksum_and_lookup():
    code = with_check_digit("890126215006")
    assert ean_valid(code)
    assert not ean_valid(code[:-1] + str((int(code[-1]) + 1) % 10))
    assert lookup(code)["name"] == "Amul Taaza Milk"
    assert lookup("0000000000000") is None


def test_api_contract():
    pytest.importorskip("fastapi")
    pytest.importorskip("httpx")
    from fastapi.testclient import TestClient

    from app import app

    c = TestClient(app)
    r = c.post("/ocr/receipt", files={"file": ("r.jpg", b"fake image bytes", "image/jpeg")})
    assert r.status_code == 200 and r.json()["items"]
    assert c.get("/barcode/1234567890123").status_code == 404
