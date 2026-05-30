/**
 * ShopSense - Hybrid Ranking Service
 * Combines TF-IDF, BM25, attribute matching, semantic score, and use-case bonus.
 * Improvements over previous version:
 *  - Semantic score uses direct clamped value (no min-max that loses absolute signal)
 *  - BM25 IDF clamped to 0 minimum (no negative penalization for common terms)
 *  - Attribute score never goes below -0.2 (prevents extreme penalization)
 */

import { categoryConfig } from './category-config.js';

/** Minimum NLP / cross-encoder relevance (0–1) to show a product — matches UI "NLP Match" % */
export const NLP_SEMANTIC_MATCH_MIN = 0.6;

// ─── Use-Case Bonus ────────────────────────────────────────────────────────────
const GAMING_GPU_PATTERNS = [
  /\brtx\s*\d{3,4}\b/,
  /\bgtx\s*\d{3,4}\b/,
  /\bgeforce\b/,
  /\bnvidia\b/,
  /\bradeon\b/,
  /\brx\s*\d{3,4}\b/,
  /\bdedicated\s+(gpu|graphics)\b/,
  /\bdiscrete\s+(gpu|graphics)\b/,
];

function docText(product) {
  return ['title', 'description', 'category', 'brand', 'gpu', 'graphics', 'cpu', 'processor', 'specs']
    .map(k => product?.[k] || '')
    .join(' ')
    .toLowerCase();
}

function calculateUsecaseBonus(product, queryAttributes) {
  const activities = queryAttributes?.activity || [];
  const activityNames = new Set(
    activities.filter(a => a?.activity).map(a => String(a.activity))
  );
  if (activityNames.size === 0) return 0;

  const text = docText(product);
  let score = 0;

  if (activityNames.has('gaming')) {
    if (GAMING_GPU_PATTERNS.some(re => re.test(text))) score += 0.7;
    if (/\bgaming\b/.test(text)) score += 0.2;
    if (/\b(144|165|240)\s*hz\b|\bhigh\s+refresh\b/.test(text)) score += 0.1;
  }
  if (activityNames.has('programming')) {
    if (/\b(lightweight|portable|ultrabook)\b/.test(text)) score += 0.15;
    if (/\b(long\s+battery|battery\s+life|all[-\s]?day)\b/.test(text)) score += 0.15;
  }
  if (activityNames.has('photography')) {
    if (/\b(camera|mp\b|megapixel|ois|night\s+mode|low\s+light)\b/.test(text)) score += 0.25;
  }
  if (activityNames.has('office-calls')) {
    if (/\b(noise\s+cancell|anc|enc|mic|microphone|call\s+quality)\b/.test(text)) score += 0.25;
  }
  if (activityNames.has('design') || activityNames.has('video-editing')) {
    if (GAMING_GPU_PATTERNS.some(re => re.test(text))) score += 0.25;
    if (/\b(i7|i9|ryzen\s+7|ryzen\s+9|m1|m2|m3)\b/.test(text)) score += 0.10;
  }

  return Math.min(1, score);
}

// ─── Attribute Score ───────────────────────────────────────────────────────────
function calculateAttributeScore(product, queryAttributes) {
  if (!queryAttributes || Object.keys(queryAttributes).length === 0) return 0;

  let score = 0;
  let total = 0;

  // Category
  if (queryAttributes.category) {
    total++;
    const queryCategory = queryAttributes.category.toLowerCase();
    if (categoryConfig.matchesCategory(product, queryCategory)) {
      score += 1.5;
      // Penalize accessory/peripheral products that match via category keyword
      // but are not the actual product type (e.g., "Laptop Battery" for "laptop" query)
      const accessoryPattern = /\b(accessor|battery|batteries|case|cover|cable|charger|adapter|mount|holder|strap|protector|power.?supply)\b/i;
      const titleAndCat = `${product.title || ''} ${product.category || ''}`;
      if (accessoryPattern.test(titleAndCat)) {
        score -= 1.2; // Strong penalty to push accessories below actual products
      }
    } else {
      score -= 0.8; // Strong penalty — wrong category products should sink to bottom
    }
  }

  // Brand
  if (queryAttributes.brand) {
    total++;
    const pb = (product.brand || '').toLowerCase();
    const qb = queryAttributes.brand.toLowerCase();
    if (pb.includes(qb) || qb.includes(pb)) score += 1.0;
  }

  // Price
  if (queryAttributes.price) {
    total++;
    const raw = String(product.price || '0').replace(/rs\.?|pkr|,|\s/gi, '').split('\n')[0];
    const price = parseFloat(raw);
    if (!isNaN(price)) {
      const { min, max } = queryAttributes.price;
      if (max && price <= max) score += 1.0;
      else if (min && price >= min) score += 1.0;
    }
  }

  // Gender — word-boundary match on product text.
  // The cross-encoder handles semantic gender inference (e.g. "Limelight" → women).
  // This adds an explicit boost/penalty when the text is unambiguous.
  if (queryAttributes.gender) {
    total++;
    const text = docText(product);
    const g = queryAttributes.gender.toLowerCase();

    const menRegex   = /\b(men|mens|male|gents|boys|gentleman|his)\b/;
    const womenRegex = /\b(women|womens|woman|ladies|female|girls|girl|her|hers)\b/;

    const hasMen   = menRegex.test(text);
    const hasWomen = womenRegex.test(text);

    if (g === 'men') {
      if (hasMen && !hasWomen)      score += 1.0;
      else if (hasWomen && !hasMen) score -= 1.0;
    } else if (g === 'women') {
      if (hasWomen && !hasMen)      score += 1.0;
      else if (hasMen && !hasWomen) score -= 1.0;
    }
  }

  return total > 0 ? Math.max(-0.3, score / total) : 0;
}

// ─── Hybrid Ranking ────────────────────────────────────────────────────────────
export async function hybridRankProducts(products, query, queryAttributes = {}, weights = null) {
  if (!products?.length) return products || [];

  // Weights tuned for semantic-first ranking.
  // Cross-encoder (semantic) is the strongest signal — it actually "understands" intent.
  // BM25/TF-IDF help surface keyword overlap for exact terms (brand names, model numbers).
  // Attribute score enforces structured constraints (category, gender, price).
  //
  // Increased semantic weight to 0.50 since the cross-encoder is the only component
  // that truly understands natural language queries like "something to sit on" or
  // "red dress for party". BM25/TF-IDF only help with exact keyword matches.
  const defaultWeights = {
    tfidf: 0.05,
    bm25: 0.10,
    attribute: 0.28,
    semantic: 0.50,   // ← strongest weight: cross-encoder understands query intent
    usecase: 0.07,
  };
  const w = weights || defaultWeights;

  // Build document corpus
  const documents = products.map(p =>
    [p.title || '', (p.description || '').substring(0, 200), p.category || '', p.brand || ''].join(' ')
  );

  const queryTerms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const docCount = documents.length;
  const docsLower = documents.map(d => d.toLowerCase());

  // Pre-compute doc frequencies and avg doc length
  const docFreq = {};
  let totalLen = 0;
  for (const t of queryTerms) docFreq[t] = 0;
  for (const d of docsLower) {
    const terms = d.split(/\s+/);
    totalLen += terms.length;
    for (const t of queryTerms) {
      if (d.includes(t)) docFreq[t]++;
    }
  }
  const avgDocLen = totalLen / docCount;

  function tfidf(docIdx) {
    const terms = docsLower[docIdx].split(/\s+/);
    const tf = {};
    for (const t of terms) tf[t] = (tf[t] || 0) + 1;
    let s = 0;
    for (const t of queryTerms) {
      if (tf[t]) s += (tf[t] / terms.length) * Math.log(docCount / (docFreq[t] || 1));
    }
    return s;
  }

  function bm25(docIdx, k1 = 1.5, b = 0.75) {
    const terms = docsLower[docIdx].split(/\s+/);
    const tf = {};
    for (const t of terms) tf[t] = (tf[t] || 0) + 1;
    let s = 0;
    for (const t of queryTerms) {
      if (tf[t]) {
        const rawIdf = Math.log((docCount - (docFreq[t] || 0) + 0.5) / ((docFreq[t] || 0) + 0.5));
        const idf = Math.max(0, rawIdf); // clamp: prevent negative IDF for very common terms
        s += idf * tf[t] * (k1 + 1) / (tf[t] + k1 * (1 - b + b * (terms.length / avgDocLen)));
      }
    }
    return s;
  }

  const tfidfScores = documents.map((_, i) => tfidf(i));
  const bm25Scores = documents.map((_, i) => bm25(i));
  const maxTFIDF = Math.max(...tfidfScores, 0.001);
  const maxBM25 = Math.max(...bm25Scores, 0.001);

  // Detect if cross-encoder produced meaningful differentiation.
  // If all scores are near-zero, the cross-encoder wasn't helpful for this query
  // (happens with abstract NL queries). In that case, upweight attribute + usecase
  // and downweight semantic, since it carries no signal.
  const semanticScores = products.map(p => p._semanticScore || 0);
  const maxSemantic = Math.max(...semanticScores, 0);
  const semanticUseful = maxSemantic > 0.05; // at least one product scored above 5%

  const effectiveWeights = semanticUseful ? w : {
    tfidf: 0.10,
    bm25: 0.15,
    attribute: 0.55,  // category/brand/gender matching dominates
    semantic: 0.05,   // near-zero anyway, minimal weight
    usecase: 0.15,
  };

  const scored = products.map((product, i) => {
    const normTFIDF = tfidfScores[i] / maxTFIDF;
    const normBM25 = bm25Scores[i] / maxBM25;
    const attrScore = calculateAttributeScore(product, queryAttributes);
    // Semantic: use raw clamped value — preserves absolute relevance signal
    const semanticScore = Math.max(0, Math.min(1, product._semanticScore || 0));
    const usecaseScore = calculateUsecaseBonus(product, queryAttributes);

    const finalScore =
      effectiveWeights.tfidf * normTFIDF +
      effectiveWeights.bm25 * normBM25 +
      effectiveWeights.attribute * attrScore +
      effectiveWeights.semantic * semanticScore +
      (effectiveWeights.usecase || 0) * usecaseScore;

    return {
      ...product,
      _tfidfScore: tfidfScores[i],
      _bm25Score: bm25Scores[i],
      _attributeScore: attrScore,
      _semanticScore: semanticScore,
      _usecaseScore: usecaseScore,
      _finalScore: finalScore,
    };
  });

  scored.sort((a, b) => (b._finalScore || 0) - (a._finalScore || 0));

  // Semantic relevance gate: only keep products at/above NLP Match % threshold.
  // Only when cross-encoder produced meaningful scores (otherwise keep full hybrid list).
  const hasSemanticScores = scored.some(p => (p._semanticScore || 0) > 0.01);
  if (hasSemanticScores) {
    return scored.filter(p => (p._semanticScore || 0) >= NLP_SEMANTIC_MATCH_MIN);
  }
  return scored;
}

export { calculateAttributeScore, calculateUsecaseBonus };
