"""Ingest microservice: receipt OCR (stub engine) + receipt parsing (rule-based NER) + barcode lookup."""
import hashlib

from fastapi import FastAPI, File, HTTPException, UploadFile
from pydantic import BaseModel, Field

from catalog import ean_valid, lookup
from parser import parse_receipt

app = FastAPI(title="PantryPal Ingest", version="1.0.0")

# Stub OCR output. Swap `ocr_image` for Tesseract / Google Vision / AWS Textract: the parser is engine-agnostic.
SAMPLE_RECEIPTS = [
    """RELIANCE SMART
Andheri West, Mumbai
Bill No: 4471  Date: 03/12/2026
Amul Milk 1L 64.00
Tomato 1kg 32.00
Parle-G 1 pack 10.00
2 x Maggi Noodles 70g 28.00
Onion 2.5 KG @38 95.00
Eggs 12 Nos 84.00
Sub Total 313.00
GST 0.00
TOTAL 313.00
Paid by UPI""",
    """DMART AVENUE
Store #214 Pune
Date 29-11-2026
TOOR DAL 1 KG 165.00
BASMATI RICE 5 KG 649.00
AMUL BUTTER 500 G 285.00
VIM DISHWASH 500 ML 105.00
BANANA 1 DZ 60.00
Grand Total 1264.00
Card **** 4417""",
    """FRESH MART
Koramangala
03/12/26 18:42
Paneer 200g 95.00
Coriander 1 bunch 10.00
Curd 400 g 45.00
Bread 1 45.00
Total 195.00""",
]


class TextIn(BaseModel):
    text: str = Field(min_length=1, max_length=20_000)


def ocr_image(data: bytes) -> str:
    """Deterministic stub: the same image always yields the same sample receipt."""
    idx = int(hashlib.sha1(data).hexdigest(), 16) % len(SAMPLE_RECEIPTS)
    return SAMPLE_RECEIPTS[idx]


@app.get("/health")
def health():
    return {"ok": True, "service": "ingest"}


@app.post("/ocr/receipt")
async def ocr_receipt(file: UploadFile = File(...)):
    data = await file.read()
    if not data:
        raise HTTPException(400, "Empty file")
    if len(data) > 8 * 1024 * 1024:
        raise HTTPException(413, "File too large (max 8 MB)")
    return {"engine": "stub", **parse_receipt(ocr_image(data))}


@app.post("/parse/receipt")
def parse(body: TextIn):
    return parse_receipt(body.text)


@app.get("/barcode/{code}")
def barcode(code: str):
    hit = lookup(code)
    if not hit:
        raise HTTPException(404, {"message": "Unknown barcode", "valid": ean_valid(code)})
    return hit
