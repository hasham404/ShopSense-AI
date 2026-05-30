/**
 * ShopSense - Live Shopify Scraper
 * Fetches real-time products from Pakistani Shopify stores.
 * Called first on every search — DB is the fallback.
 */

import fetch from 'node-fetch';

// ─── Configured Pakistani Shopify Stores ──────────────────────────────────────
const SHOPIFY_STORES = [
  { url: 'https://outfitters.com.pk', name: 'Outfitters', categories: ['clothing', 'fashion', 'shoes'] },
  { url: 'https://limelight.pk', name: 'Limelight', categories: ['clothing', 'fashion'] },
  { url: 'https://edenrobe.com', name: 'Edenrobe', categories: ['clothing', 'fashion'] },
  { url: 'https://beechtree.pk', name: 'Beechtree', categories: ['clothing', 'fashion'] },
  { url: 'https://khaadi.com', name: 'Khaadi', categories: ['clothing', 'fashion'] },
  { url: 'https://habitt.com', name: 'Habitt', categories: ['furniture', 'home', 'decor'] },
  { url: 'https://shophive.com', name: 'ShopHive', categories: ['electronics', 'laptop', 'phone'] },
  { url: 'https://ishopping.pk', name: 'iShopping', categories: ['electronics', 'phone', 'laptop'] },
  { url: 'https://symbios.pk', name: 'Symbios', categories: ['electronics', 'phone', 'laptop', 'appliances'] },
  { url: 'https://goto.com.pk', name: 'Goto', categories: ['electronics', 'phone', 'laptop', 'home'] },
  { url: 'https://naheed.pk', name: 'Naheed', categories: ['groceries', 'health', 'beauty'] },
  { url: 'https://herbiotics.com.pk', name: 'Herbiotics', categories: ['health', 'beauty', 'skincare'] },
];

// ─── Category → query keyword mapping ─────────────────────────────────────────
const CATEGORY_KEYWORDS = {
  clothing: ['shirt', 'dress', 'kurta', 'jeans', 'suit', 'pants', 'jacket', 'sweater', 'hoodie', 'top', 'skirt', 'trouser', 'fabric', 'lawn', 'cotton', 'embroidered'],
  fashion: ['shirt', 'dress', 'kurta', 'jeans', 'suit', 'fashion', 'women', 'men', 'kids'],
  shoes: ['shoes', 'sneakers', 'boots', 'heels', 'sandals', 'loafers', 'footwear', 'chappal'],
  electronics: ['phone', 'laptop', 'tablet', 'headphones', 'earbuds', 'speaker', 'charger', 'monitor', 'keyboard', 'mouse'],
  laptop: ['laptop', 'notebook', 'macbook', 'gaming laptop', 'ultrabook'],
  phone: ['phone', 'smartphone', 'mobile', 'iphone', 'samsung', 'xiaomi'],
  furniture: ['sofa', 'chair', 'table', 'bed', 'wardrobe', 'shelf', 'desk', 'cabinet', 'couch'],
  home: ['curtain', 'pillow', 'bedsheet', 'lamp', 'rug', 'vase', 'frame', 'candle', 'decor'],
  health: ['supplement', 'vitamin', 'protein', 'medicine', 'cream', 'serum', 'capsule'],
  beauty: ['skincare', 'moisturizer', 'serum', 'foundation', 'lipstick', 'perfume', 'shampoo'],
  skincare: ['moisturizer', 'serum', 'sunscreen', 'toner', 'cleanser', 'face wash'],
  groceries: ['grocery', 'food', 'snack', 'juice', 'oil', 'rice'],
  appliances: ['refrigerator', 'microwave', 'washing machine', 'iron', 'blender', 'air conditioner'],
};

// ─── Score: how relevant is a store for a given query ─────────────────────────
function scoreStoreForQuery(store, query) {
  const q = query.toLowerCase();
  let score = 0;
  for (const cat of store.categories) {
    const keywords = CATEGORY_KEYWORDS[cat] || [];
    for (const kw of keywords) {
      if (q.includes(kw)) score += 2;
    }
    // Generic match if category word appears in query
    if (q.includes(cat)) score += 5;
  }
  return score;
}

// ─── Normalize Shopify product → standard format ───────────────────────────────
function normalizeShopifyProduct(raw, storeName, storeUrl) {
  const variant = raw.variants?.[0] || {};
  const image = raw.images?.[0]?.src || raw.image?.src || '';
  const price = variant.price || raw.price || '';
  const compareAtPrice = variant.compare_at_price || '';

  return {
    _id: `live_${raw.id || Math.random()}`,
    title: raw.title || '',
    category: (raw.product_type || raw.tags?.split(',')[0] || '').trim(),
    brand: storeName,
    price: price ? `Rs ${parseFloat(price).toLocaleString('en-PK')}` : '',
    compare_at_price: compareAtPrice ? `Rs ${parseFloat(compareAtPrice).toLocaleString('en-PK')}` : '',
    rating: '',
    description: (raw.body_html || '').replace(/<[^>]+>/g, '').substring(0, 400),
    url: `${storeUrl}/products/${raw.handle}`,
    site_name: storeName,
    image_url: image,
    image: image,
    _live: true,
    _liveScore: 0,
    _finalScore: 0,
  };
}

// ─── Fetch products from a single Shopify store ────────────────────────────────
async function fetchFromStore(store, query, options = {}) {
  const { timeout = 6000, perStoreLimit = 20 } = options;
  const products = [];

  try {
    // Try search suggest endpoint first (more relevant results)
    const searchUrl = `${store.url}/search/suggest.json?q=${encodeURIComponent(query)}&resources[type]=product&resources[limit]=${perStoreLimit}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);

    try {
      const res = await fetch(searchUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ShopSense/1.0)', Accept: 'application/json' },
        signal: ctrl.signal,
      });
      clearTimeout(timer);

      if (res.ok) {
        const data = await res.json();
        const items = data?.resources?.results?.products || [];
        for (const item of items.slice(0, perStoreLimit)) {
          products.push(normalizeShopifyProduct(item, store.name, store.url));
        }
        if (products.length > 0) return products;
      }
    } catch {
      clearTimeout(timer);
    }

    // Fallback: /products.json with title filter
    const ctrl2 = new AbortController();
    const timer2 = setTimeout(() => ctrl2.abort(), timeout);
    const productsUrl = `${store.url}/products.json?limit=${perStoreLimit}&title=${encodeURIComponent(query)}`;

    try {
      const res2 = await fetch(productsUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ShopSense/1.0)', Accept: 'application/json' },
        signal: ctrl2.signal,
      });
      clearTimeout(timer2);

      if (res2.ok) {
        const data2 = await res2.json();
        const items2 = data2?.products || [];
        for (const item of items2.slice(0, perStoreLimit)) {
          products.push(normalizeShopifyProduct(item, store.name, store.url));
        }
      }
    } catch {
      clearTimeout(timer2);
    }
  } catch (err) {
    // Store unreachable — silently skip
  }

  return products;
}

// ─── Score live products for query relevance ───────────────────────────────────
function scoreLiveProduct(product, query) {
  const q = query.toLowerCase();
  const title = (product.title || '').toLowerCase();
  const desc = (product.description || '').toLowerCase();
  const cat = (product.category || '').toLowerCase();

  let score = 0;
  // Filter out stop words and short tokens — "small" matching shirt sizes is a false positive
  const tokens = q.split(/\s+/).filter(t => t.length > 3 && !STOP_WORDS.has(t));

  for (const token of tokens) {
    if (title.includes(token)) score += 3;
    if (cat.includes(token)) score += 2;
    if (desc.includes(token)) score += 1;
  }

  // Boost exact phrase match in title
  if (title.includes(q)) score += 5;

  return score;
}

// ─── Stop words to ignore during live product scoring ─────────────────────────
const STOP_WORDS = new Set([
  'i', 'a', 'an', 'the', 'and', 'or', 'for', 'in', 'on', 'at', 'to', 'of',
  'my', 'me', 'we', 'is', 'it', 'its', 'be', 'do', 'so', 'up',
  'need', 'want', 'find', 'show', 'get', 'buy', 'some', 'any', 'with',
  'that', 'this', 'from', 'good', 'best', 'nice', 'have', 'can', 'will',
]);

// ─── Main: Fetch from all relevant stores in parallel ─────────────────────────
export async function fetchRealtimeShopifyProducts(query, options = {}) {
  if (!query?.trim()) return [];

  const {
    limit = 15,
    timeout = 8000,
    perStoreLimit = 10,
    minScore = 2,
    category = null,
  } = options;

  // Select stores relevant to this query — only pick stores with score > 0
  const scoredStores = SHOPIFY_STORES
    .map(store => ({ store, relevance: scoreStoreForQuery(store, query) }))
    .filter(s => s.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance);

  // If category is known, filter stores to those matching the category
  let relevantStores = scoredStores;
  if (category && scoredStores.length > 0) {
    const catFiltered = scoredStores.filter(s =>
      s.store.categories.some(c => c === category || category.includes(c) || c.includes(category))
    );
    if (catFiltered.length > 0) relevantStores = catFiltered;
  }

  // Fallback: if no store scored > 0, pick top 3 by any relevance
  if (relevantStores.length === 0) {
    relevantStores = SHOPIFY_STORES
      .map(store => ({ store, relevance: scoreStoreForQuery(store, query) }))
      .sort((a, b) => b.relevance - a.relevance)
      .slice(0, 3);
  }

  const topStores = relevantStores.slice(0, 4).map(s => s.store);

  // Fetch from all selected stores in parallel
  const fetchPromises = topStores.map(store =>
    fetchFromStore(store, query, { timeout, perStoreLimit })
      .catch(() => [])
  );

  const results = await Promise.allSettled(fetchPromises);
  let allProducts = [];
  for (const result of results) {
    if (result.status === 'fulfilled') {
      allProducts.push(...result.value);
    }
  }

  // Score and filter
  allProducts = allProducts.map(p => ({
    ...p,
    _liveScore: scoreLiveProduct(p, query),
  }));

  if (minScore > 0) {
    allProducts = allProducts.filter(p => p._liveScore >= minScore);
  }

  // Deduplicate by title similarity
  const seen = new Set();
  const deduped = [];
  for (const p of allProducts) {
    const key = (p.title || '').toLowerCase().substring(0, 40).trim();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(p);
    }
  }

  // Sort by live score
  deduped.sort((a, b) => (b._liveScore || 0) - (a._liveScore || 0));

  return deduped.slice(0, limit);
}

// ─── Augment existing results with live products ───────────────────────────────
export async function augmentWithRealtimeShopify(existingProducts, query, options = {}) {
  const { limit = 5 } = options;
  try {
    const liveProducts = await fetchRealtimeShopifyProducts(query, { limit, timeout: 6000 });
    if (!liveProducts.length) return existingProducts;

    const existingTitles = new Set(
      existingProducts.map(p => (p.title || '').toLowerCase().substring(0, 40))
    );

    const newLive = liveProducts.filter(p => {
      const key = (p.title || '').toLowerCase().substring(0, 40);
      return !existingTitles.has(key);
    });

    return [...newLive, ...existingProducts];
  } catch {
    return existingProducts;
  }
}
