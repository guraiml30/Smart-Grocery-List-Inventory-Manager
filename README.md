# PantryPal: Smart Grocery List & Inventory Manager

A full-stack app for households. It tracks your pantry **per purchase lot with expiry dates**, **predicts when you'll run out** from your actual usage, auto-builds the grocery list from low stock, upcoming expiries and recipes, **scans barcodes and receipts**, tracks **prices by store**, and keeps **one shared list in sync across family members**. It's an installable **PWA**, and the list keeps working offline in the supermarket.

---

## ▶ Run it (Windows)

You need **Docker Desktop**, open and showing **"Engine running"**.

1. Extract the zip, e.g. to `D:\Python\pantrypal`.
2. In VS Code choose **File → Open Folder → `pantrypal`**, then open **Terminal → New Terminal**.
3. Run:
   ```
   .\runall.cmd
   ```
   Or double-click **`runall.cmd`**.

`runall` builds and starts five services (db, redis, ingest, api, web), waits until they're healthy and opens **http://localhost:3100**. The first run takes about 5–10 minutes. No `.env` file is needed.

**Demo family**, with one shared household (*Sharma Family*, invite code `SHARMA26`):

| Who | Email | Password |
|---|---|---|
| Aarav (owner) | `demo@pantrypal.dev` | `demo1234` |
| Riya (member) | `riya@pantrypal.dev` | `demo1234` |

The login page has one-click buttons for both. Open one in Chrome and the other in Edge (or an incognito window): when one of them ticks an item, the other sees it within about 4 seconds.

**Other commands:** `.\runall.cmd status` · `.\runall.cmd logs api` · `.\runall.cmd test` · `.\runall.cmd stop` · `.\runall.cmd reset`
**Without the script:** run `docker compose up -d --build` from the `pantrypal` folder. **macOS/Linux:** `./runall.sh`.

> **Ports:** web **3100**, API **3101**. Postgres, Redis and the ingest service are internal, so PantryPal can run alongside LearnHub (3000/3001), SpendWise (5173/4000) and the Job Tracker.

---

## Architecture

```
  Next.js 14 + Tailwind PWA :3100  (service worker app shell · IndexedDB offline list + outbox)
        │ /api/* same-origin proxy (httpOnly JWT cookie + X-Household-Id)
        ▼
  NestJS API :3101  ── Prisma ── PostgreSQL 16
   auth · households · inventory (lots, FEFO consume, waste) · list (aisles, merge, sync)
   suggestions · recipes · prices · import · notifications
        │                    │
        │ BullMQ on Redis    └── FastAPI ingest :8000 (internal)
        ▼                        /ocr/receipt (stub engine) · /parse/receipt (rule-based NER)
   07:00 daily digest            /barcode/{code} (EAN check digit + catalogue)
   → notifications
```

```
apps/api/src/common/logic.ts   pure, unit-tested domain logic (units, FEFO, usage rate, suggestions, recipe gaps, price trends)
apps/api/src/*                 NestJS modules (auth, households, inventory, list, smart, recipes, prices, import) + seed
apps/ingest                    parser.py (receipt NER) · catalog.py (barcodes) · app.py (FastAPI)
apps/web                       app/(app)/{page,list,pantry,scan,recipes,prices,household} · lib/offline.ts (IndexedDB)
```

## Features

| Area | What it does |
|---|---|
| **Households** | A personal household is created at signup, or you join one with an invite code. The owner and members share everything. You can belong to several households (home, hostel room, café) and switch between them from the header. **Every query is scoped by a guard that checks membership**, so one household can never see another's data. |
| **Pantry (lots)** | Each purchase is a separate *lot* with its own quantity, unit and expiry. Stock is the sum of what's left across lots, with units converted (g↔kg, ml↔L, tbsp/tsp→ml, dozen→pieces). **Use** takes from the lot that expires first (FEFO) across any convertible unit. **Discard** records waste. Colour-coded expiry badges and status filters (expiring, expired, low, out). |
| **Smart suggestions** | ① **Low stock**: below your minimum. ② **Predicted run-out**: from your consumption over the last 30 days ("at ~0.6 L/day you'll run out in 2 days"). ③ **Expiring / expired**: within your household's window. Restock quantities are rounded to sensible shop sizes. Tick the ones you want and add them to the list. |
| **Grocery list** | Grouped by aisle in store-walk order. Adding something that's already on the list merges the quantity (with unit conversion) instead of duplicating it. It shows the last price paid and an estimated total. **Bought** puts the item into the pantry and records its price. **Finish shopping** moves everything you ticked into the pantry. |
| **Shared sync** | The list polls a cheap `version` endpoint every 4 seconds and only downloads changes. |
| **Offline** | The last list is cached in IndexedDB. Ticks, additions and removals made offline go into an outbox and replay automatically when you're back online. The service worker caches the app shell. |
| **Scan: barcodes** | Uses the camera with the browser's built-in `BarcodeDetector` (Chrome on Android), or you type the digits. Lookup checks your own household first, then a product catalogue, and validates the EAN check digit. Unknown codes are remembered once you name the product. |
| **Scan: receipts** | Photo → OCR (a stub engine you can swap for Tesseract, Vision or Textract) → **rule-based NER** extracts name, quantity and unit, and price from lines like `2 x Maggi Noodles 70g 28.00` or `Onion 2.5 KG @38 95.00`. Lines are matched to existing pantry items and categorised, and expiry is pre-filled from typical shelf life. You review and edit, then commit, which creates the lots and price history. You can also paste text from any real OCR app. |
| **Recipes** | Recipes are sorted by what you can cook right now. Servings scale every ingredient. **Add missing** puts only the shortfall on the list. **I cooked this** deducts the ingredients from the pantry (FEFO). |
| **Prices** | Unit price per item, a trend arrow comparing the latest price with earlier ones, the cheapest store per unit, and the last 5 prices with a sparkline. |
| **Jobs** | A BullMQ repeatable job at **07:00** (Asia/Kolkata by default) runs a digest for every household and creates notifications, deduplicated per item per day. It also runs once at start-up. You can run it now from the Household page. |
| **Dashboard** | In stock, expiring, low or out, list size with estimated cost, **spend this month** and **waste this month** (₹ value of discarded food). |
| **Security** | bcrypt, a JWT in an httpOnly SameSite cookie, class-validator DTOs on every endpoint, household membership checks on every row, owner-only settings, rate limiting (10/min on auth), and upload type and size limits (8 MB, images or PDF). |

## Changes from the original spec

- **Prisma schema.** The `Unit` enum had both `G` and `GRAM`; it now has just `G` (plus `DOZEN`). Cascades were added, along with uniqueness (one membership per user per household, unique item names per household), an invite code, `minQty`, `discardedQty`, and the `UsageEvent` and `Notification` models.
- **Inventory endpoints.** `createItem`, `addLot`, `consume` and the list endpoints trusted whatever `householdId` or `lotId` the client sent, so any user could change any household's data. Every query is now scoped through the household guard.
- **Low stock.** It was defined as `stock < 1`, ignoring units, so 500 g of rice counted as "low". It now uses a per-item minimum in the item's own unit, with unit conversion.
- **Recipe button.** "Recipes add missing ingredients" added *every* ingredient. Now only the shortfall is added, scaled to the servings and merged into existing list entries.
- **Daily digest.** The spec scheduled one repeating job per household (`scheduleDaily(householdId)`), which piles up duplicates and was never cleaned up. There's now one repeatable job that fans out over all households, and its notifications are deduplicated.
- **Receipt OCR.** The stub returned hard-coded items. It now returns OCR *text*, and a real parser extracts the items, so swapping in a real OCR engine needs no other changes.

## Tests

- `apps/api/test/logic.test.ts`: 11 tests covering unit conversion, FEFO consumption across mixed units, shortfall, usage rate, all four suggestion types, purchase rounding, recipe scaling and gaps, and price trends.
- `apps/api/test/api.test.ts`: Supertest checks that requests without a session get 401, a user who isn't in the requested household gets 403, and invalid registration gets 400.
- `apps/ingest/test_ingest.py`: 20 pytest cases covering nine receipt line formats, footer and header skipping, categories and shelf life, a full receipt, the EAN check digit, and the API contract.
- `apps/web/e2e/shopping.spec.ts`: Playwright flows for scan → list → check → finish shopping, and receipt → pantry.
- Run them with `.\runall.cmd test`, which uses containers, so you don't need Node or Python installed.
