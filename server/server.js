/**
 * ShopSense - Main Express Server
 * Handles search, auth, history, wishlist, recommendations
 * Priority: live Shopify scraping → MongoDB fallback
 */

import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import path from 'path';
import fetch from 'node-fetch';
import { fetchRealtimeShopifyProducts, augmentWithRealtimeShopify } from './realtime-shopify.js';
import { hybridRankProducts, NLP_SEMANTIC_MATCH_MIN } from './ranking-service.js';
import { categoryConfig } from './category-config.js';
import { parseIntent, rerankProducts } from './nlp-engine.js';
import { evaluatePhysicalQueryPlausibility } from './query-plausibility.js';
import { startEmailScheduler, sendRecommendationsToAllUsers } from './email-service.js';
import { processConversation } from './chat-engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const app = express();
const PORT = process.env.PORT || 3001;
const NLP_URL = process.env.NLP_SERVICE_URL || 'http://localhost:8000';
const JWT_SECRET = process.env.JWT_SECRET || 'shopsense_secret_dev';

// ─── Middleware ────────────────────────────────────────────────────────────────
app.use(cors({ origin: '*', credentials: true }));
app.use(express.json({ limit: '10mb' }));

// ─── Rate Limiting ─────────────────────────────────────────────────────────────
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // Limit each IP to 10 requests per windowMs
  message: { error: 'Too many login/signup attempts from this IP, please try again after 15 minutes.' }
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 20, // Limit each IP to 20 requests per minute
  message: { error: 'You are using AI features too fast. Please slow down.' }
});

const autocompleteLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 100, // Limit each IP to 100 requests per minute
  message: { error: 'Too many requests. Please wait a moment.' }
});

// Apply Rate Limiters
app.use('/api/auth/', authLimiter);
app.use('/api/search/nlp', aiLimiter);
app.use('/api/search/multimodal', aiLimiter);
app.use('/chat', aiLimiter);
app.use('/notify/send', authLimiter); // Reusing authLimiter (10 per 15 min) for emails
app.use('/api/search/suggestions', autocompleteLimiter);
app.use('/api/track/view', autocompleteLimiter);

// ─── MongoDB Models ────────────────────────────────────────────────────────────
const productSchema = new mongoose.Schema({
  title: String,
  category: String,
  brand: String,
  price: String,
  rating: String,
  description: String,
  url: String,
  site_name: String,
  image_url: String,
  image: String,        // habitt uses 'image' field
  date_scraped: String,
  embeddings: [Number],
}, { timestamps: true });
productSchema.index({ title: 'text', description: 'text', category: 'text' });
productSchema.index({ category: 1 });
productSchema.index({ brand: 1 });

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
}, { timestamps: true });

const searchHistorySchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  query: String,
  mode: { type: String, default: 'nlp' },
  resultCount: Number,
  timestamp: { type: Date, default: Date.now },
});

const viewHistorySchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  productId: String,
  productTitle: String,
  productUrl: String,
  productImage: String,
  productBrand: String,
  productPrice: String,
  timestamp: { type: Date, default: Date.now },
  viewCount: { type: Number, default: 1 },
});

const wishlistSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  products: [{
    productId: String,
    title: String,
    url: String,
    image: String,
    brand: String,
    price: String,
    category: String,
    addedAt: { type: Date, default: Date.now },
  }],
});

const Product = mongoose.model('Product', productSchema);
const User = mongoose.model('User', userSchema);
const SearchHistory = mongoose.model('SearchHistory', searchHistorySchema);
const ViewHistory = mongoose.model('ViewHistory', viewHistorySchema);
const Wishlist = mongoose.model('Wishlist', wishlistSchema);

// ─── DB Connection ─────────────────────────────────────────────────────────────
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/shopsense';
mongoose.connect(MONGODB_URI)
  .then(() => {
    console.log('✅ MongoDB connected');
    startEmailScheduler();
  })
  .catch(err => console.error('❌ MongoDB error:', err.message));

// ─── Service startup checks ────────────────────────────────────────────────────
async function warmServices() {
  try {
    await parseIntent('laptop');
    console.log('✅ NLP Engine running');
  } catch {
    // silent — fallback to keyword search
  }
  console.log('✅ NLP Service running\n');
}
setTimeout(warmServices, 1500);

// ─── Auth Middleware ───────────────────────────────────────────────────────────
function authMiddleware(req, res, next) {
  const header = req.headers.authorization;
  if (!header) return res.status(401).json({ error: 'No token' });
  const token = header.replace('Bearer ', '');
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
}

function optionalAuth(req, res, next) {
  const header = req.headers.authorization;
  if (header) {
    try {
      req.user = jwt.verify(header.replace('Bearer ', ''), JWT_SECRET);
    } catch {}
  }
  next();
}

// ─── Helpers ───────────────────────────────────────────────────────────────────
/** Sync keys with `CLIP_VISUAL_CLASSES` in `services/nlp/main.py` (CLIP zero-shot → Mongo retrieval). */
const VISUAL_PRIMARY_MONGO_TEXT = {
  sofa_seating:
    'sofa couch sectional loveseat settee chaise lounge upholstery living room seating sleeper divan daybed',
  chair: 'chair armchair office chair dining chair ergonomic stool folding recliner bean bag seating',
  bed: 'bed mattress bed frame headboard bedroom bunk cot spring foam duvet comforter',
  table_desk: 'table desk dining coffee console side study computer workstation vanity',
  laptop:
    'laptop notebook macbook ultrabook chromebook gaming laptop rtx gtx geforce intel ryzen legion rog alienware predator',
  phone: 'phone smartphone mobile iphone samsung android handset cellular galaxy pixel oppo vivo',
  tv_monitor: 'television tv monitor screen led lcd oled smart tv curved ultrawide display',
  headphones: 'headphone headphones earphone earbuds tws headset airpods wireless audio',
  watch: 'watch wristwatch smartwatch chronograph analog digital timepiece',
  bag: 'bag handbag backpack purse wallet clutch tote luggage suitcase satchel crossbody',
  shoes: 'shoes shoe sneakers boots sandals heels loafers footwear chappal slippers pumps',
  clothing: 'dress shirt kurta kurti pants trouser jeans jacket sweater hoodie lawn cotton outfit apparel fashion',
  beauty: 'lipstick foundation mascara makeup cosmetics perfume fragrance concealer serum skincare',
  kitchen: 'kitchen cookware pot pan blender appliance microwave kettle dish plate glass utensil',
  home_decor: 'cushion pillow cover throw rug curtain lamp vase decor bedsheet comforter duvet clock frame',
  jewelry: 'jewelry jewellery necklace ring earrings bracelet bangle pendant chain choker',
  sports: 'sports fitness gym yoga bicycle cycle dumbbell equipment athletic protein',
  toys: 'toy toys doll puzzle lego game board stuffed teddy kids children',
};

const VISUAL_PRIMARY_TITLE_REGEX = {
  sofa_seating: /sofa|couch|sectional|loveseat|settee|chaise|divan|daybed|chesterfield/i,
  chair: /\bchair\b|armchair|stool|recliner|rocking chair|office chair/i,
  bed: /\bbed\b|mattress|headboard|bunk|cot\b/i,
  table_desk: /table|desk|workstation|dining set/i,
  laptop: /laptop|notebook|macbook|chromebook|ultrabook|geforce|rtx\b|gtx\b|gaming laptop/i,
  phone: /phone|smartphone|iphone|galaxy pixel|mobile|android handset/i,
  tv_monitor: /television|\btv\b|monitor|oled|smart tv|curved display/i,
  headphones: /headphone|earbud|headset|airpods|tws|earphone/i,
  watch: /\bwatch\b|wristwatch|smartwatch|chronograph/i,
  bag: /handbag|backpack|wallet|purse|tote|luggage|crossbody|satchel/i,
  shoes: /shoe|sneaker|boot|sandal|loafer|heel|footwear|slipper|chappal/i,
  clothing: /dress\b|shirt|kurta|kurti|trouser|jeans|jacket|hoodie|lawn|outfit|apparel/i,
  beauty: /lipstick|foundation|mascara|makeup|cosmetic|perfume|skincare|serum/i,
  kitchen: /kitchen|cookware|blender|microwave|kettle|pot\b|pan\b|dish\b|utensil/i,
  home_decor: /cushion|pillow|rug|curtain|lamp|vase|bedsheet|comforter|throw|decor/i,
  jewelry: /necklace|bracelet|earring|ring\b|jewelry|jewellery|pendant|bangle/i,
  sports: /sport|fitness|gym|yoga|bicycle|dumbbell|athletic|protein powder/i,
  toys: /toy|doll|puzzle|lego|board game|teddy|stuffed/i,
};

async function callNLP(endpoint, body, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${NLP_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`NLP ${endpoint} → ${res.status}`);
    return await res.json();
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

function normalizeProduct(p) {
  return {
    _id: p._id?.toString() || p.id || String(Math.random()),
    title: p.title || '',
    category: p.category || '',
    brand: p.brand || '',
    price: p.price || '',
    rating: p.rating || '',
    description: (p.description || '').replace(/<[^>]+>/g, '').substring(0, 500),
    url: p.url || p.product_url || '',
    site_name: p.site_name || '',
    image_url: p.image_url || p.image || p.imageUrl || '',
    _semanticScore: p._semanticScore || 0,
    _finalScore: p._finalScore || 0,
    _live: p._live || false,
    _liveScore: p._liveScore || 0,
  };
}

function parsePrice(priceStr) {
  if (!priceStr) return null;
  const cleaned = String(priceStr)
    .replace(/rs\.?|pkr|,/gi, '')
    .replace(/\s+/g, '')
    .split('\n')[0]
    .trim();
  const num = parseFloat(cleaned);
  return isNaN(num) ? null : num;
}

// ─── Search: NLP + Database + Live Shopify ────────────────────────────────────
app.get('/api/search/nlp', optionalAuth, async (req, res) => {
  const { q, limit = 30, session_id, page = 1, minPrice, maxPrice, category: filterCat, brand: filterBrand, sortBy } = req.query;
  if (!q?.trim()) return res.status(400).json({ error: 'Query required' });

  try {
    // 1. Parse query intent via NLP Engine, fallback to keyword search
    let parsedQuery = null;
    let queryEmbedding = null;
    let intentData = null;
    try {
      const nlpResult = await parseIntent(q);
      parsedQuery = nlpResult.parsed;
      queryEmbedding = nlpResult.embedding;
      intentData = parsedQuery;
    } catch {
      try {
        const parsed = await callNLP('/parse', { query: q }, 60000);
        parsedQuery = parsed.parsed;
        queryEmbedding = parsed.embedding;
      } catch {
        // keyword search fallback
      }
    }

    const queryFilters = parsedQuery?.extracted_filters || {};
    const category = filterCat || queryFilters.category;
    const brand = filterBrand || queryFilters.brand;
    const priceFilter = queryFilters.price || {};
    const minP = minPrice ? parseFloat(minPrice) : (priceFilter.min || null);
    const maxP = maxPrice ? parseFloat(maxPrice) : (priceFilter.max || null);

    const physics = evaluatePhysicalQueryPlausibility(q, { category: category || null });
    const llmUnrealistic = parsedQuery?.is_realistic === false;
    if (llmUnrealistic || !physics.ok) {
      const reason = llmUnrealistic
        ? (parsedQuery.unrealism_reason || 'This request does not look like a realistic shopping query.')
        : physics.reason;
      if (req.user) {
        SearchHistory.create({
          userId: req.user.id,
          query: q,
          mode: 'nlp',
          resultCount: 0,
        }).catch(() => {});
      }
      return res.json({
        products: [],
        total: 0,
        query: q,
        parsedQuery: parsedQuery || null,
        aiIntent: parsedQuery
          ? {
              intent: parsedQuery.intent,
              expandedQuery: parsedQuery.expanded_query,
              confidence: parsedQuery.confidence,
              poweredBy: intentData ? 'nlp-engine' : 'nlp',
              unrealisticQuery: true,
              unrealisticReason: reason,
            }
          : {
              poweredBy: 'physics',
              unrealisticQuery: true,
              unrealisticReason: reason,
            },
        liveCount: 0,
        dbCount: 0,
        unrealisticQuery: true,
        unrealisticReason: reason,
        noProductsMessage: 'No products found',
      });
    }

    // 2. Build MongoDB query — retrieval-first, semantic-second philosophy.
    // When NLP detects an intent (category/brand), we use it as the RETRIEVAL filter
    // and let the cross-encoder semantically rank the candidates. This way queries
    // like "something to sit on" work: NLP → category=chair → retrieve all chairs
    // → cross-encoder picks the most "sittable" ones semantically.
    // Keyword text search is ONLY used when NLP can't determine intent (rare).
    const mongoQuery = {};

    if (category) {
      // Build broad regex from CATEGORY_MAP so "clothing" matches
      // "Ready to Wear", "Kurtas", "Lawn Collection" etc.
      const catLower = category.toLowerCase();
      const catData = categoryConfig.CATEGORY_MAP[catLower];
      if (catData) {
        const terms = [...new Set([catLower, ...catData.keywords, ...catData.aliases])]
          .filter(t => t.length > 2)
          .map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        mongoQuery.category = { $regex: terms.join('|'), $options: 'i' };
      } else {
        mongoQuery.category = { $regex: category, $options: 'i' };
      }
    }

    if (brand) {
      mongoQuery.brand = { $regex: brand, $options: 'i' };
    }

    // Only use $text keyword search if NLP couldn't extract any structured intent.
    // This handles edge cases like model numbers ("RTX 4090", "iPhone 15 Pro").
    const hasStructuredIntent = !!(category || brand);

    // Add a title-based relevance boost query when we have a cleaned query.
    // This ensures products whose titles match the actual query terms rank higher
    // in the retrieval pool, reducing noise from category-only matches like
    // "Laptop Accessories" when searching for "gaming laptop".
    const cleanedQ = parsedQuery?.cleaned_query || q;
    const queryWords = cleanedQ.toLowerCase().split(/\s+/)
      .filter(w => w.length > 2 && !['the','for','and','with','from','that'].includes(w));
    let titleBoostQuery = null;
    if (queryWords.length > 0 && hasStructuredIntent) {
      const titlePattern = queryWords.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
      titleBoostQuery = { title: { $regex: titlePattern, $options: 'i' } };
    }
    if (q.trim() && !hasStructuredIntent) {
      // Use NLP-cleaned query — prevents filler words from matching wrong products.
      mongoQuery.$text = { $search: cleanedQ };
    }

    const lim = Math.min(parseInt(limit) || 30, 200);

    // 3. Fetch candidates from DB.
    // When category/brand is known we fetch MORE candidates (200) so the
    // cross-encoder has a rich set to rerank semantically.
    const retrievalLimit = hasStructuredIntent ? 200 : (lim * 3);
    let dbProducts = [];
    try {
      if (hasStructuredIntent && queryWords.length > 0) {
        // Strategy: Use a combined text+category query so MongoDB returns
        // results ordered by text relevance. This puts actual "gaming laptops"
        // before "laptop batteries" in the candidate pool.
        // First try: $text search with category filter for relevance-ordered results.
        let textAndCatProducts = [];
        try {
          textAndCatProducts = await Product.find(
            { ...mongoQuery, $text: { $search: cleanedQ } },
            { score: { $meta: 'textScore' } }
          ).sort({ score: { $meta: 'textScore' } }).limit(retrievalLimit).lean();
        } catch {}

        if (textAndCatProducts.length >= 20) {
          dbProducts = textAndCatProducts;
        } else {
          // Fallback: title regex match prioritized, then fill with category-only.
          // This handles queries like "laptop for coding" where "coding" won't appear
          // in laptop titles — we still want to fetch actual laptops (category match)
          // and let the cross-encoder score them semantically.
          const titleMatchQuery = titleBoostQuery
            ? { ...mongoQuery, ...titleBoostQuery }
            : mongoQuery;
          const titleMatches = await Product.find(titleMatchQuery).limit(Math.min(retrievalLimit, 100)).lean();
          const titleMatchIds = new Set(titleMatches.map(p => p._id.toString()));

          // Always fill remaining slots with category-only matches
          const remaining = await Product.find(mongoQuery)
            .limit(retrievalLimit).lean();
          const deduped = remaining.filter(p => !titleMatchIds.has(p._id.toString()));
          dbProducts = [...titleMatches, ...deduped].slice(0, retrievalLimit);
        }
      } else {
        dbProducts = await Product.find(mongoQuery).limit(retrievalLimit).lean();
      }
    } catch {
      dbProducts = [];
    }

    // Post-retrieval filter: When we have a category, demote products whose
    // category field contains "accessories", "battery", "case", "cover" etc.
    // These are retrieved because the category regex matched "Laptop" but the
    // actual subcategory is "Laptop Accessories". Sorting these to the end ensures
    // the cross-encoder evaluates actual products first (limited to 100).
    if (hasStructuredIntent && dbProducts.length > 20) {
      const accessoryPatterns = /\b(accessor|battery|batteries|case|cover|cable|charger|adapter|mount|holder|stand|strap|protector|film|power.?supply|software|peripheral)\b/i;
      const primary = [];
      const secondary = [];
      for (const p of dbProducts) {
        const catAndTitle = `${p.category || ''} ${p.title || ''}`;
        if (accessoryPatterns.test(catAndTitle)) {
          secondary.push(p);
        } else {
          primary.push(p);
        }
      }
      dbProducts = [...primary, ...secondary];
    }

    // Fallback: nothing matched (e.g., abstract queries with no category match)
    // Try progressively broader searches:
    // 1. Title regex on cleaned query
    // 2. Title regex on individual significant words
    if (dbProducts.length === 0 && q.trim()) {
      try {
        const safe = cleanedQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        dbProducts = await Product.find({ title: { $regex: safe, $options: 'i' } })
          .limit(lim * 3).lean();
      } catch {}

      // If still empty, try individual keywords — skip ALL non-product words
      // so "i need laptop for house use" → only "laptop" hits the DB
      if (dbProducts.length === 0) {
        const skipWords = new Set([
          // filler / request phrases
          'for', 'the', 'and', 'with', 'from', 'that', 'this', 'then', 'than',
          'can', 'will', 'are', 'was', 'has', 'have', 'been', 'its',
          'need', 'want', 'good', 'best', 'nice', 'show', 'find', 'get',
          'something', 'anything', 'please', 'help', 'also', 'very', 'just',
          'my', 'me', 'him', 'her', 'his', 'our', 'your', 'their',
          // location / purpose words that match product descriptions broadly
          'house', 'home', 'office', 'room', 'place', 'area', 'use', 'using',
          'used', 'daily', 'work', 'usage', 'purpose', 'reason',
        ]);
        const keywords = cleanedQ.toLowerCase().split(/\s+/).filter(w => w.length > 2 && !skipWords.has(w));
        if (keywords.length > 0) {
          const pattern = keywords.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
          try {
            dbProducts = await Product.find({
              $or: [
                { title: { $regex: pattern, $options: 'i' } },
                { category: { $regex: pattern, $options: 'i' } },
                { description: { $regex: pattern, $options: 'i' } },
              ]
            }).limit(lim * 3).lean();
          } catch {}
        }
      }
    }

    // 4. Semantic reranking — NLP Engine scores each candidate product for relevance.
    if (queryEmbedding && dbProducts.length > 0) {
      try {
        // Build the rerank query using cleaned query + category/brand context
        let rerankQuery = parsedQuery?.cleaned_query || q;
        if (category && !rerankQuery.toLowerCase().includes(category.toLowerCase())) {
          rerankQuery = `${category} ${rerankQuery}`;
        }
        if (brand && !rerankQuery.toLowerCase().includes(brand.toLowerCase())) {
          rerankQuery = `${brand} ${rerankQuery}`;
        }

        let reranked;
        if (intentData) {
          // Primary: NLP Engine reranker
          reranked = await rerankProducts(rerankQuery, intentData, dbProducts);
        } else {
          // Fallback: Python NLP service reranker
          const products_for_nlp = dbProducts.slice(0, 100).map(p => ({
            _id: p._id?.toString(),
            title: p.title,
            description: (p.description || '').substring(0, 300),
            category: p.category,
            brand: p.brand,
            site_name: p.site_name || '',
          }));
          const rerankRes = await callNLP('/rerank', {
            query: rerankQuery,
            products: products_for_nlp,
            top_k: Math.min(products_for_nlp.length, 100),
          }, 30000);
          const scoreMap = {};
          (rerankRes.reranked_products || []).forEach((p) => {
            scoreMap[p._id] = typeof p._crossEncoderScore === 'number' ? p._crossEncoderScore : 0;
          });
          reranked = dbProducts.map(p => ({
            ...p,
            _semanticScore: scoreMap[p._id?.toString()] ?? -1,
          }));
        }

        dbProducts = reranked;

        // Drop products with no semantic score only when we have enough scored ones
        const scored = dbProducts.filter(p => (p._semanticScore ?? -1) >= 0);
        const unscored = dbProducts.filter(p => (p._semanticScore ?? -1) < 0);
        unscored.forEach(p => { p._semanticScore = 0; });
        dbProducts = scored.length >= 10 ? scored : [...scored, ...unscored];
      } catch (e) {
        console.warn('Rerank failed:', e.message);
      }
    }

    // 5. Hybrid rank DB products — use cleaned query for BM25/TF-IDF so filler
    //    words ("i need", "for my", "in small place") don't boost irrelevant products
    const rankingQuery = parsedQuery?.cleaned_query || q;
    let ranked = await hybridRankProducts(dbProducts, rankingQuery, queryFilters);

    // 6. Price filter
    if (minP !== null || maxP !== null) {
      ranked = ranked.filter(p => {
        const price = parsePrice(p.price);
        if (price === null) return true;
        if (minP !== null && price < minP) return false;
        if (maxP !== null && price > maxP) return false;
        return true;
      });
    }

    // 7. Fetch live Shopify products (first priority — shown at top)
    //    Use the NLP-cleaned query to avoid noisy words matching wrong products.
    const shopifyQuery = (cleanedQ && cleanedQ.trim() && cleanedQ !== q)
      ? cleanedQ
      : q;
    let liveProducts = [];
    try {
      liveProducts = await fetchRealtimeShopifyProducts(shopifyQuery, { limit: 12, timeout: 8000, category });
      liveProducts = liveProducts.map(p => ({ ...p, _live: true }));
    } catch (e) {
      console.warn('Live scraping failed:', e.message);
    }

    // Score live Shopify items with the same reranker, then keep only NLP Match >= threshold
    if (liveProducts.length > 0) {
      try {
        let rerankLiveQuery = parsedQuery?.cleaned_query || q;
        if (category && !rerankLiveQuery.toLowerCase().includes(category.toLowerCase())) {
          rerankLiveQuery = `${category} ${rerankLiveQuery}`;
        }
        if (brand && !rerankLiveQuery.toLowerCase().includes(brand.toLowerCase())) {
          rerankLiveQuery = `${brand} ${rerankLiveQuery}`;
        }
        let rerankedLive;
        if (intentData) {
          rerankedLive = await rerankProducts(rerankLiveQuery, intentData, liveProducts);
        } else {
          const productsForNlp = liveProducts.slice(0, 20).map(p => ({
            _id: p._id?.toString(),
            title: p.title,
            description: (p.description || '').substring(0, 300),
            category: p.category,
            brand: p.brand,
            site_name: p.site_name || '',
          }));
          const rerankRes = await callNLP('/rerank', {
            query: rerankLiveQuery,
            products: productsForNlp,
            top_k: Math.min(productsForNlp.length, 100),
          }, 30000);
          const scoreMap = {};
          (rerankRes.reranked_products || []).forEach((p) => {
            scoreMap[p._id] = typeof p._crossEncoderScore === 'number' ? p._crossEncoderScore : 0;
          });
          rerankedLive = liveProducts.map(p => ({
            ...p,
            _semanticScore: scoreMap[p._id?.toString()] ?? 0,
          }));
        }
        liveProducts = rerankedLive.filter(p => (p._semanticScore ?? 0) >= NLP_SEMANTIC_MATCH_MIN);
      } catch (e) {
        console.warn('Live NLP rerank failed:', e.message);
        liveProducts = [];
      }
    }

    // 8. Merge: live first, then DB (deduplicate by title similarity)
    const liveTitles = new Set(liveProducts.map(p => p.title?.toLowerCase().substring(0, 30)));
    const dedupedDB = ranked.filter(p => {
      const t = p.title?.toLowerCase().substring(0, 30);
      return !liveTitles.has(t);
    });

    const allProducts = [...liveProducts, ...dedupedDB].slice(0, lim);
    const normalized = allProducts.map(normalizeProduct);

    // 9. Save search history
    if (req.user) {
      SearchHistory.create({
        userId: req.user.id,
        query: q,
        mode: 'nlp',
        resultCount: normalized.length,
      }).catch(() => {});
    }

    res.json({
      products: normalized,
      total: normalized.length,
      query: q,
      parsedQuery: parsedQuery || null,
      aiIntent: parsedQuery ? {
        intent: parsedQuery.intent,
        expandedQuery: parsedQuery.expanded_query,
        confidence: parsedQuery.confidence,
        poweredBy: intentData ? 'nlp-engine' : 'nlp',
      } : null,
      liveCount: liveProducts.length,
      dbCount: dedupedDB.length,
    });
  } catch (err) {
    console.error('NLP search error:', err);
    res.status(500).json({ error: 'Search failed', details: err.message });
  }
});

// ─── Search: Keyword ───────────────────────────────────────────────────────────
app.get('/api/search', optionalAuth, async (req, res) => {
  const { q, page = 1, pageSize = 30, minPrice, maxPrice, category, brand, sortBy } = req.query;
  if (!q?.trim()) return res.status(400).json({ error: 'Query required' });

  try {
    const kwPhysics = evaluatePhysicalQueryPlausibility(q, {});
    if (!kwPhysics.ok) {
      return res.json({
        products: [],
        total: 0,
        page: parseInt(page),
        pageSize: Math.min(parseInt(pageSize) || 30, 100),
        unrealisticQuery: true,
        unrealisticReason: kwPhysics.reason,
        noProductsMessage: 'No products found',
      });
    }

    const lim = Math.min(parseInt(pageSize) || 30, 100);
    const skip = (parseInt(page) - 1) * lim;

    const mongoQuery = { $text: { $search: q } };
    if (category) mongoQuery.category = { $regex: category, $options: 'i' };
    if (brand) mongoQuery.brand = { $regex: brand, $options: 'i' };

    let dbProducts = [];
    try {
      dbProducts = await Product.find(mongoQuery, { score: { $meta: 'textScore' } })
        .sort({ score: { $meta: 'textScore' } })
        .skip(skip)
        .limit(lim * 2)
        .lean();
    } catch {
      dbProducts = await Product.find({
        title: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' },
        ...(category ? { category: { $regex: category, $options: 'i' } } : {}),
        ...(brand ? { brand: { $regex: brand, $options: 'i' } } : {}),
      }).skip(skip).limit(lim * 2).lean();
    }

    // Price filter
    let filtered = dbProducts;
    if (minPrice || maxPrice) {
      filtered = dbProducts.filter(p => {
        const price = parsePrice(p.price);
        if (price === null) return true;
        if (minPrice && price < parseFloat(minPrice)) return false;
        if (maxPrice && price > parseFloat(maxPrice)) return false;
        return true;
      });
    }

    // Live products
    let liveProducts = [];
    try {
      liveProducts = await fetchRealtimeShopifyProducts(q, { limit: 8, timeout: 6000 });
      liveProducts = liveProducts.map(p => ({ ...p, _live: true }));
    } catch {}

    const liveTitles = new Set(liveProducts.map(p => p.title?.toLowerCase().substring(0, 30)));
    const dedupedDB = filtered.filter(p => !liveTitles.has(p.title?.toLowerCase().substring(0, 30)));

    const allProducts = [...liveProducts, ...dedupedDB].slice(0, lim);
    const normalized = allProducts.map(normalizeProduct);

    if (req.user) {
      SearchHistory.create({ userId: req.user.id, query: q, mode: 'keyword', resultCount: normalized.length }).catch(() => {});
    }

    res.json({ products: normalized, total: normalized.length, page: parseInt(page), pageSize: lim });
  } catch (err) {
    console.error('Keyword search error:', err);
    res.status(500).json({ error: 'Search failed', details: err.message });
  }
});

// ─── Search: Multimodal (Image + Text) ────────────────────────────────────────
app.post('/api/search/multimodal', optionalAuth, async (req, res) => {
  const { query, image_base64, limit = 20 } = req.body;
  if (!query?.trim() && !image_base64) {
    return res.status(400).json({ error: 'Query or image required' });
  }

  try {
    const q = query || '';
    if (q.trim()) {
      const mmPhysics = evaluatePhysicalQueryPlausibility(q, {});
      if (!mmPhysics.ok) {
        return res.json({
          products: [],
          total: 0,
          unrealisticQuery: true,
          unrealisticReason: mmPhysics.reason,
          noProductsMessage: 'No products found',
        });
      }
    }

    // Image search: (1) CLIP zero-shot infers product family when there is no text query,
    //    and we retrieve only that family from Mongo — then multimodal CLIP ranks within it.
    //    (2) If classification is ambiguous, fall back to broad home + random sampling.
    // With an explicit text query, the user's words drive retrieval (image still refines ranking).
    const hasUpload = Boolean(image_base64);
    let visualPrimary = null;
    if (hasUpload && !q.trim()) {
      try {
        const cls = await callNLP('/multimodal/classify', { image_base64 }, 30000);
        visualPrimary = cls.primary || null;
      } catch {
        // NLP down — fall back to sampling path
      }
    }

    const nlpCandidateCap = hasUpload ? 280 : 150;
    const randomSampleSize = hasUpload ? 200 : 150;
    let dbProducts = [];
    let usedVisualPrimary = false;

    // Products must have at least one usable image field (schema uses both image_url and image)
    const hasProductImage = {
      $or: [
        { image_url: { $exists: true, $nin: [null, ''] } },
        { image: { $exists: true, $nin: [null, ''] } },
      ],
    };

    const idStr = p => p._id?.toString();

    if (q.trim()) {
      // Text-matched candidates
      try {
        dbProducts = await Product.find({
          $and: [{ $text: { $search: q } }, hasProductImage],
        }).limit(150).lean();
      } catch {}
      if (dbProducts.length < 30) {
        const fallback = await Product.find({
          $and: [
            { title: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } },
            hasProductImage,
          ],
        }).limit(150).lean();
        const ids = new Set(dbProducts.map(p => p._id.toString()));
        dbProducts.push(...fallback.filter(p => !ids.has(p._id.toString())));
      }
    } else if (visualPrimary?.id && VISUAL_PRIMARY_MONGO_TEXT[visualPrimary.id]) {
      usedVisualPrimary = true;
      const searchStr = VISUAL_PRIMARY_MONGO_TEXT[visualPrimary.id];
      try {
        dbProducts = await Product.find({
          $and: [{ $text: { $search: searchStr } }, hasProductImage],
        })
          .select({ score: { $meta: 'textScore' } })
          .sort({ score: { $meta: 'textScore' } })
          .limit(260)
          .lean();
      } catch {
        dbProducts = [];
      }
      const titleRe = VISUAL_PRIMARY_TITLE_REGEX[visualPrimary.id];
      if (titleRe && dbProducts.length < 40) {
        const fb = await Product.find({
          $and: [{ title: titleRe }, hasProductImage],
        }).limit(140).lean();
        const have = new Set(dbProducts.map(idStr));
        for (const p of fb) {
          const id = idStr(p);
          if (id && !have.has(id)) {
            have.add(id);
            dbProducts.push(p);
          }
        }
      }
    }

    // Image-only ambiguous — or text path still sparse — fill with random catalog images
    if (!usedVisualPrimary && dbProducts.length < 50) {
      const sample = await Product.aggregate([
        { $match: hasProductImage },
        { $sample: { size: randomSampleSize } },
      ]);
      const ids = new Set(dbProducts.map(p => p._id.toString()));
      dbProducts.push(...sample.filter(p => !ids.has(p._id.toString())));
    }

    // Only keep products that actually have image URLs
    dbProducts = dbProducts.filter(p => p.image_url || p.image);

    const imageOnly = hasUpload && !q.trim();
    if (imageOnly && !usedVisualPrimary) {
      const homeTextSearch =
        'sofa sofas couch couches sectional loveseat settee furniture furnishing chair chairs armchair table dining bed beds mattress wardrobe shelf shelves cabinet ottoman recliner desk lamp rug curtain bedsheet kitchen living bedroom bathroom home decor cushion vase appliance cookware';
      try {
        const homeHits = await Product.find({
          $and: [{ $text: { $search: homeTextSearch } }, hasProductImage],
        })
          .select({ score: { $meta: 'textScore' } })
          .sort({ score: { $meta: 'textScore' } })
          .limit(120)
          .lean();
        const merged = new Map();
        for (const p of homeHits) {
          const id = idStr(p);
          if (id && (p.image_url || p.image)) merged.set(id, p);
        }
        for (const p of dbProducts) {
          const id = idStr(p);
          if (id && !merged.has(id)) merged.set(id, p);
        }
        dbProducts = [...merged.values()];
      } catch {
        // e.g. text index unavailable — keep existing pool
      }
      if (dbProducts.length < nlpCandidateCap) {
        const extra = Math.min(nlpCandidateCap - dbProducts.length, 140);
        const sample2 = await Product.aggregate([
          { $match: hasProductImage },
          { $sample: { size: extra } },
        ]);
        const have = new Set(dbProducts.map(idStr));
        for (const p of sample2) {
          const id = idStr(p);
          if (id && !have.has(id)) {
            have.add(id);
            dbProducts.push(p);
          }
        }
      }
    }

    const lim = Math.min(parseInt(limit) || 20, 50);

    const nlpRes = await callNLP('/multimodal/search', {
      query: q,
      image_base64,
      products: dbProducts.slice(0, nlpCandidateCap).map(p => ({
        _id: p._id?.toString(),
        title: p.title,
        category: p.category,
        brand: p.brand,
        description: (p.description || '').substring(0, 200),
        image: p.image_url || p.image,
        imageUrl: p.image_url || p.image,
      })),
      top_k: lim,
    }, 90000);

    const scored = nlpRes.results || nlpRes.products || [];
    const idToFull = {};
    dbProducts.forEach(p => { idToFull[p._id?.toString()] = p; });

    const results = scored.map(p => {
      const full = idToFull[p._id] || p;
      return normalizeProduct({ ...full, ...p });
    });

    // Also add live products when there's a text query
    let liveProducts = [];
    if (q.trim()) {
      try {
        liveProducts = await fetchRealtimeShopifyProducts(q, { limit: 5, timeout: 5000 });
        liveProducts = liveProducts.map(p => ({ ...p, _live: true }));
      } catch {}
    }

    const all = [...liveProducts, ...results].slice(0, lim + 5);

    res.json({
      products: all.map(normalizeProduct),
      total: all.length,
      isImageSearch: true,
      visualCategory: usedVisualPrimary ? (visualPrimary?.id || null) : null,
      visualCategoryScore: usedVisualPrimary ? (visualPrimary?.score ?? null) : null,
    });
  } catch (err) {
    console.error('Multimodal search error:', err);
    res.status(500).json({ error: 'Multimodal search failed', details: err.message });
  }
});

// ─── Search Suggestions ────────────────────────────────────────────────────────
app.get('/api/search/suggestions', async (req, res) => {
  const { q } = req.query;
  if (!q?.trim() || q.length < 2) return res.json({ suggestions: [] });

  try {
    const safe = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Try prefix match first (fastest, most relevant)
    let products = await Product.find(
      { title: { $regex: `^${safe}`, $options: 'i' } },
      { title: 1 }
    ).limit(8).lean();

    // If few prefix matches, also search for contains match
    if (products.length < 4) {
      const containsProducts = await Product.find(
        { title: { $regex: safe, $options: 'i' } },
        { title: 1 }
      ).limit(8).lean();
      const existingTitles = new Set(products.map(p => p.title));
      for (const p of containsProducts) {
        if (!existingTitles.has(p.title)) products.push(p);
      }
    }

    const suggestions = [...new Set(products.map(p => p.title))].slice(0, 8);
    res.json({ suggestions });
  } catch (err) {
    res.json({ suggestions: [] });
  }
});

// ─── Product Detail ────────────────────────────────────────────────────────────
app.get('/api/products/:id', async (req, res) => {
  try {
    const product = await Product.findById(req.params.id).lean();
    if (!product) return res.status(404).json({ error: 'Product not found' });
    res.json(normalizeProduct(product));
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch product' });
  }
});

// ─── Image Proxy ───────────────────────────────────────────────────────────────
app.get('/api/image', async (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).send('URL required');
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://google.com' },
      signal: AbortSignal.timeout(8000),
    });
    const contentType = response.headers.get('content-type') || 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    response.body.pipe(res);
  } catch (err) {
    res.status(502).send('Image fetch failed');
  }
});

// ─── Auth ──────────────────────────────────────────────────────────────────────
app.post('/api/auth/signup', async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) return res.status(400).json({ error: 'All fields required' });
  try {
    const exists = await User.findOne({ email });
    if (exists) return res.status(409).json({ error: 'Email already registered' });
    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({ name, email, password: hashed });
    const token = jwt.sign({ id: user._id, email: user.email, name: user.name }, JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user: { id: user._id, name: user.name, email: user.email } });
  } catch (err) {
    res.status(500).json({ error: 'Signup failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
  try {
    const user = await User.findOne({ email });
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });
    const token = jwt.sign({ id: user._id, email: user.email, name: user.name }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user._id, name: user.name, email: user.email } });
  } catch (err) {
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/profile', authMiddleware, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-password').lean();
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ user: { id: user._id, name: user.name, email: user.email } });
  } catch {
    res.status(500).json({ error: 'Failed to fetch profile' });
  }
});

// ─── Track View ────────────────────────────────────────────────────────────────
app.post('/api/track/view', authMiddleware, async (req, res) => {
  const { productId, productTitle, productUrl, productImage, productBrand, productPrice } = req.body;
  try {
    const existing = await ViewHistory.findOne({ userId: req.user.id, productId });
    if (existing) {
      existing.viewCount += 1;
      existing.timestamp = new Date();
      await existing.save();
    } else {
      await ViewHistory.create({ userId: req.user.id, productId, productTitle, productUrl, productImage, productBrand, productPrice });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to track view' });
  }
});

// ─── Search History ────────────────────────────────────────────────────────────
app.get('/api/history/search', authMiddleware, async (req, res) => {
  try {
    const history = await SearchHistory.find({ userId: req.user.id })
      .sort({ timestamp: -1 }).limit(50).lean();
    res.json({ history });
  } catch {
    res.status(500).json({ error: 'Failed to fetch search history' });
  }
});

app.delete('/api/history/search/:id', authMiddleware, async (req, res) => {
  try {
    await SearchHistory.findOneAndDelete({ _id: req.params.id, userId: req.user.id });
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete' });
  }
});

app.delete('/api/history/search', authMiddleware, async (req, res) => {
  try {
    await SearchHistory.deleteMany({ userId: req.user.id });
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Failed to clear history' });
  }
});

// ─── View History ──────────────────────────────────────────────────────────────
app.get('/api/history/views', authMiddleware, async (req, res) => {
  try {
    const history = await ViewHistory.find({ userId: req.user.id })
      .sort({ timestamp: -1 }).limit(50).lean();
    res.json({ history });
  } catch {
    res.status(500).json({ error: 'Failed to fetch view history' });
  }
});

app.delete('/api/history/views/:id', authMiddleware, async (req, res) => {
  try {
    await ViewHistory.findOneAndDelete({ _id: req.params.id, userId: req.user.id });
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete' });
  }
});

app.delete('/api/history/views', authMiddleware, async (req, res) => {
  try {
    await ViewHistory.deleteMany({ userId: req.user.id });
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Failed to clear view history' });
  }
});

// ─── Wishlist ──────────────────────────────────────────────────────────────────
app.get('/api/wishlist', authMiddleware, async (req, res) => {
  try {
    const wl = await Wishlist.findOne({ userId: req.user.id }).lean();
    res.json({ products: wl?.products || [] });
  } catch {
    res.status(500).json({ error: 'Failed to fetch wishlist' });
  }
});

app.post('/api/wishlist', authMiddleware, async (req, res) => {
  const { productId, title, url, image, brand, price, category } = req.body;
  try {
    let wl = await Wishlist.findOne({ userId: req.user.id });
    if (!wl) wl = new Wishlist({ userId: req.user.id, products: [] });
    const exists = wl.products.find(p => p.productId === productId);
    if (!exists) {
      wl.products.push({ productId, title, url, image, brand, price, category });
      await wl.save();
    }
    res.json({ success: true, count: wl.products.length });
  } catch {
    res.status(500).json({ error: 'Failed to add to wishlist' });
  }
});

app.delete('/api/wishlist/:productId', authMiddleware, async (req, res) => {
  try {
    const wl = await Wishlist.findOne({ userId: req.user.id });
    if (wl) {
      wl.products = wl.products.filter(p => p.productId !== req.params.productId);
      await wl.save();
    }
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Failed to remove from wishlist' });
  }
});

// ─── Recommendations ───────────────────────────────────────────────────────────
app.get('/api/recommendations', authMiddleware, async (req, res) => {
  const { limit = 20 } = req.query;
  try {
    const viewHistory = await ViewHistory.find({ userId: req.user.id })
      .sort({ timestamp: -1 }).limit(10).lean();

    if (viewHistory.length === 0) {
      // Cold start — return popular/random products
      const products = await Product.find({}).limit(parseInt(limit)).lean();
      return res.json({ products: products.map(normalizeProduct), type: 'popular' });
    }

    // Find categories from view history
    const viewedIds = new Set(viewHistory.map(v => v.productId));
    const recentProducts = await Product.find({
      _id: { $in: viewHistory.map(v => v.productId).filter(id => id?.length === 24) }
    }).lean();
    const categories = [...new Set(recentProducts.map(p => p.category).filter(Boolean))];

    // Find similar products in same categories
    const recs = await Product.find({
      category: { $in: categories },
      _id: { $nin: [...viewedIds] },
    }).limit(parseInt(limit)).lean();

    res.json({ products: recs.map(normalizeProduct), type: 'content-based' });
  } catch (err) {
    console.error('Recommendations error:', err);
    res.status(500).json({ error: 'Failed to fetch recommendations' });
  }
});

// ─── Manual email trigger (for demo / testing) ────────────────────────────────
app.post('/notify/send', authMiddleware, async (req, res) => {
  try {
    sendRecommendationsToAllUsers();          // fire and forget
    res.json({ success: true, message: 'Recommendation emails are being sent to all users.' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to send emails', details: err.message });
  }
});

// ─── Conversational Search ────────────────────────────────────────────────────
// Uses the SAME pipeline as the main NLP search: parseIntent → category-config
// broadened retrieval → accessory demotion → Claude reranking → hybridRankProducts
// (TF-IDF + BM25 + attribute + semantic + use-case) → semantic gate.
// Retains conversation context: previous filters carry over on follow-ups.
app.post('/chat', optionalAuth, async (req, res) => {
  const { messages = [], query, previousFilters = null } = req.body;
  if (!query?.trim()) return res.status(400).json({ error: 'Query required' });

  try {
    // 1. Chat-engine extracts conversational intent (handles follow-ups, context)
    const { reply, searchQuery, filters, isFollowUp, refinement } = await processConversation(messages, query);

    // 2. Run the SAME parseIntent as main search on the searchQuery for structured filters.
    let parsedQuery = null;
    let intentData = null;
    try {
      const nlpResult = await parseIntent(searchQuery);
      parsedQuery = nlpResult.parsed;
      intentData = parsedQuery;
    } catch {
      try {
        const parsed = await callNLP('/parse', { query: searchQuery }, 30000);
        parsedQuery = parsed.parsed;
      } catch {}
    }

    // 3. Merge filters with context retention:
    //    - For follow-ups: start with previous filters, override with new ones
    //    - For new searches: use only current filters
    //    Priority: chat-engine > parseIntent > previousFilters (on follow-ups)
    const nlpFilters = parsedQuery?.extracted_filters || {};
    const prev = (isFollowUp && previousFilters) ? previousFilters : {};

    const category = filters.category || nlpFilters.category || prev.category || null;
    const brand = filters.brand || nlpFilters.brand || prev.brand || null;
    const minP = filters.minPrice || nlpFilters.price?.min || prev.minPrice || null;
    const maxP = filters.maxPrice || nlpFilters.price?.max || prev.maxPrice || null;
    const gender = filters.gender || nlpFilters.gender || prev.gender || null;
    const activity = nlpFilters.activity || [];
    const cleanedQ = parsedQuery?.cleaned_query || searchQuery;

    const queryFilters = {
      category, brand, gender, activity,
      price: (minP || maxP) ? { min: minP, max: maxP } : null,
    };

    // Same restrictive gates as main NLP search: physical plausibility + LLM realism.
    // Always evaluate the raw user message — follow-ups like "cheaper ones" stay ok;
    // implausible spatial claims ("bed for 2 feet room") are blocked here too.
    const chatPhysics = evaluatePhysicalQueryPlausibility(query, { category: category || null });
    const llmUnrealistic = parsedQuery?.is_realistic === false;
    if (llmUnrealistic || !chatPhysics.ok) {
      const reason = llmUnrealistic
        ? (parsedQuery?.unrealism_reason || 'That does not look like a realistic shopping request.')
        : chatPhysics.reason;
      return res.json({
        reply:
          'I cannot suggest products for that request. ' +
          (reason ? `${reason} ` : '') +
          'Try describing a normal room size or a typical product need.',
        products: [],
        searchQuery,
        refinement,
        isFollowUp,
        filters: { category, brand, minPrice: minP, maxPrice: maxP, gender },
        unrealisticQuery: true,
        unrealisticReason: reason,
      });
    }

    // 3. Build MongoDB query — same retrieval-first strategy as main search.
    const mongoQuery = {};
    const hasStructuredIntent = !!(category || brand);

    if (category) {
      const catLower = category.toLowerCase();
      const catData = categoryConfig.CATEGORY_MAP[catLower];
      if (catData) {
        const terms = [...new Set([catLower, ...catData.keywords, ...catData.aliases])]
          .filter(t => t.length > 2)
          .map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        mongoQuery.category = { $regex: terms.join('|'), $options: 'i' };
      } else {
        mongoQuery.category = { $regex: category, $options: 'i' };
      }
    }
    if (brand) {
      mongoQuery.brand = { $regex: brand, $options: 'i' };
    }

    // Title-boost query for keyword relevance within the category
    const queryWords = cleanedQ.toLowerCase().split(/\s+/)
      .filter(w => w.length > 2 && !['the','for','and','with','from','that'].includes(w));
    let titleBoostQuery = null;
    if (queryWords.length > 0 && hasStructuredIntent) {
      const titlePattern = queryWords.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
      titleBoostQuery = { title: { $regex: titlePattern, $options: 'i' } };
    }
    if (searchQuery.trim() && !hasStructuredIntent) {
      mongoQuery.$text = { $search: cleanedQ };
    }

    // 4. Fetch candidates — same strategy as main search
    const retrievalLimit = hasStructuredIntent ? 200 : 100;
    let dbProducts = [];
    try {
      if (hasStructuredIntent && queryWords.length > 0) {
        let textAndCatProducts = [];
        try {
          textAndCatProducts = await Product.find(
            { ...mongoQuery, $text: { $search: cleanedQ } },
            { score: { $meta: 'textScore' } }
          ).sort({ score: { $meta: 'textScore' } }).limit(retrievalLimit).lean();
        } catch {}

        if (textAndCatProducts.length >= 20) {
          dbProducts = textAndCatProducts;
        } else {
          const titleMatchQuery = titleBoostQuery
            ? { ...mongoQuery, ...titleBoostQuery }
            : mongoQuery;
          const titleMatches = await Product.find(titleMatchQuery).limit(Math.min(retrievalLimit, 100)).lean();
          const titleMatchIds = new Set(titleMatches.map(p => p._id.toString()));
          const remaining = await Product.find(mongoQuery).limit(retrievalLimit).lean();
          const deduped = remaining.filter(p => !titleMatchIds.has(p._id.toString()));
          dbProducts = [...titleMatches, ...deduped].slice(0, retrievalLimit);
        }
      } else {
        dbProducts = await Product.find(mongoQuery).limit(retrievalLimit).lean();
      }
    } catch { dbProducts = []; }

    // Fallback: keyword regex for abstract queries with no structured match
    if (dbProducts.length === 0 && searchQuery.trim()) {
      try {
        const safe = cleanedQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        dbProducts = await Product.find({ title: { $regex: safe, $options: 'i' } }).limit(100).lean();
      } catch {}
      if (dbProducts.length === 0) {
        const skipWords = new Set(['for','the','and','with','from','that','this','can','will',
          'need','want','good','best','show','find','something','please','help','very','just',
          'my','me','our','your','house','home','room','use','daily','work','easy','without',
          'professional','energy','efficient','quiet','loud','install','budget','friendly',
          'long','hours','comfortable','comfortably']);
        const keywords = cleanedQ.toLowerCase().split(/\s+/)
          .filter(w => w.length > 2 && !skipWords.has(w));
        if (keywords.length > 0) {
          const pattern = keywords.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
          try {
            dbProducts = await Product.find({
              $or: [
                { title: { $regex: pattern, $options: 'i' } },
                { category: { $regex: pattern, $options: 'i' } },
              ]
            }).limit(100).lean();
          } catch {}
        }
      }
    }

    // 5. Accessory demotion — push accessories to the end before reranking
    if (hasStructuredIntent && dbProducts.length > 20) {
      const accessoryPatterns = /\b(accessor|battery|batteries|case|cover|cable|charger|adapter|mount|holder|stand|strap|protector|film|power.?supply|software|peripheral)\b/i;
      const primary = [];
      const secondary = [];
      for (const p of dbProducts) {
        const catAndTitle = `${p.category || ''} ${p.title || ''}`;
        if (accessoryPatterns.test(catAndTitle)) {
          secondary.push(p);
        } else {
          primary.push(p);
        }
      }
      dbProducts = [...primary, ...secondary];
    }

    // 6. Semantic reranking — same as main search
    if (dbProducts.length > 0) {
      try {
        let rerankQuery = cleanedQ;
        if (category && !rerankQuery.toLowerCase().includes(category.toLowerCase())) {
          rerankQuery = `${category} ${rerankQuery}`;
        }
        if (brand && !rerankQuery.toLowerCase().includes(brand.toLowerCase())) {
          rerankQuery = `${brand} ${rerankQuery}`;
        }

        if (intentData) {
          dbProducts = await rerankProducts(rerankQuery, intentData, dbProducts);
        } else {
          const productsForNlp = dbProducts.slice(0, 100).map(p => ({
            _id: p._id?.toString(),
            title: p.title,
            description: (p.description || '').substring(0, 300),
            category: p.category,
            brand: p.brand,
            site_name: p.site_name || '',
          }));
          const rerankRes = await callNLP('/rerank', {
            query: rerankQuery,
            products: productsForNlp,
            top_k: Math.min(productsForNlp.length, 100),
          }, 30000);
          const scoreMap = {};
          (rerankRes.reranked_products || []).forEach(p => {
            scoreMap[p._id] = typeof p._crossEncoderScore === 'number' ? p._crossEncoderScore : 0;
          });
          dbProducts = dbProducts.map(p => ({
            ...p,
            _semanticScore: scoreMap[p._id?.toString()] ?? 0,
          }));
        }
      } catch (e) {
        console.warn('Chat rerank failed:', e.message);
      }
    }

    // 7. Hybrid ranking — TF-IDF + BM25 + attribute + semantic + use-case
    let ranked = await hybridRankProducts(dbProducts, cleanedQ, queryFilters);

    // 8. Price filter
    if (minP !== null || maxP !== null) {
      ranked = ranked.filter(p => {
        const price = parsePrice(p.price);
        if (price === null) return true;
        if (minP !== null && price < minP) return false;
        if (maxP !== null && price > maxP) return false;
        return true;
      });
    }

    // Take top 8 for chat display
    const normalized = ranked.slice(0, 8).map(normalizeProduct);

    res.json({
      reply,
      products: normalized,
      searchQuery,
      refinement,
      isFollowUp,
      filters: { category, brand, minPrice: minP, maxPrice: maxP, gender },
    });
  } catch (err) {
    console.error('Chat error:', err.message);
    res.status(500).json({ error: 'Chat failed', details: err.message });
  }
});

// ─── Health ────────────────────────────────────────────────────────────────────
app.get('/api/health', async (req, res) => {
  // Check Python NLP service (optional — only needed for image/multimodal search)
  let nlpHealthy = false;
  try {
    const r = await fetch(`${NLP_URL}/health`, { signal: AbortSignal.timeout(3000) });
    nlpHealthy = r.ok;
  } catch {}

  const nlpEngineConfigured = !!process.env.NLP_ENGINE_KEY && process.env.NLP_ENGINE_KEY !== 'your_nlp_engine_key_here';

  res.json({
    status: 'healthy',
    db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    nlpEngine: nlpEngineConfigured ? 'configured' : 'missing_key',
    nlpModel: process.env.NLP_ENGINE_MODEL || 'haiku',
    nlpService: nlpHealthy ? 'healthy' : 'unavailable',
    timestamp: new Date().toISOString(),
  });
});

// ─── Serve frontend in production ──────────────────────────────────────────────
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, '..', 'dist')));
  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'dist', 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`\n🚀 ShopSense server running on http://localhost:${PORT}`);
  console.log(`📦 MongoDB: ${MONGODB_URI}`);
  console.log(`🧠 NLP Service: ${NLP_URL}\n`);
});
