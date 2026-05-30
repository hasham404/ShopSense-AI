# ShopSense — How to Run

## One-time setup

### 1. Install Node dependencies
```bash
cd D:\finalyearproject-me\latest
npm install
```

### 2. Install Python dependencies (use Python 3.11 or 3.12)
```bash
cd services/nlp
pip install -r requirements.txt
```

### 3. Seed the database (load all datasets into MongoDB)
```bash
cd D:\finalyearproject-me\latest
node scripts/seed.js
```
This loads ~78,000+ products from your 8 datasets into MongoDB.

---

## Running the project (3 terminals)

### Terminal 1 — NLP Service (Python)
```bash
cd D:\finalyearproject-me\latest\services\nlp
python main.py
```
Runs on http://localhost:8000

### Terminal 2 — Backend (Node)
```bash
cd D:\finalyearproject-me\latest
node server/server.js
```
Runs on http://localhost:3001

### Terminal 3 — Frontend (React)
```bash
cd D:\finalyearproject-me\latest
npm run client
```
Runs on http://localhost:5173  ← open this in your browser

---

## OR run everything at once (2 terminals)
```bash
# Terminal 1: NLP
cd services/nlp && python main.py

# Terminal 2: Node + React together
npm run dev
```

---

## Search flow
1. You type a query → Express server is called
2. Express calls Python NLP service to parse intent + extract filters
3. Express fetches **live products from Shopify stores** first (real-time scraping)
4. Express queries **MongoDB** for database products
5. Hybrid ranking (BM25 + TF-IDF + semantic + attribute score) applied
6. Live products shown at top, database products below
7. Each product shows: image, brand, source link to real product page

## For image search
Upload any photo in the search bar → CLIP model compares your image to product images visually
