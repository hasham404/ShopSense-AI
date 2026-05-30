/**
 * ShopSense - NLP Engine
 *
 * Semantic intent understanding and product relevance ranking.
 * Powers natural language search across the ShopSense platform.
 *
 * Responsibilities:
 *   1. parseIntent(query)        — extract structured filters from natural language
 *   2. rerankProducts(...)       — score candidate products for relevance
 */

import Anthropic from '@anthropic-ai/sdk';

// ─── Internal client ───────────────────────────────────────────────────────────
// Initialised lazily so dotenv has time to load before first use.
let _engine = null;
function getEngine() {
  if (!_engine) {
    _engine = new Anthropic({ apiKey: process.env.NLP_ENGINE_KEY });
  }
  return _engine;
}

function getModel() {
  const m = process.env.NLP_ENGINE_MODEL || 'haiku';
  // Map short aliases to full model identifiers
  const models = {
    haiku:  'claude-haiku-4-5-20251001',
    sonnet: 'claude-sonnet-4-6',
    opus:   'claude-opus-4-6',
  };
  return models[m] || models.haiku;
}

// ─── Intent Parser ─────────────────────────────────────────────────────────────
// System prompt cached across requests (5-minute TTL) to minimise token cost.

const INTENT_SYSTEM = `You are a product search intent analyzer for ShopSense, a Pakistani e-commerce search engine.
Users write in English, Urdu-English mix, or informal language. Brands include Apple, Samsung, Xiaomi, Dell, HP, Lenovo, Haier, Dawlance, Orient, Sony, JBL, Khaadi, Outfitters, Limelight, Edenrobe, Beechtree, Gul Ahmed, Habitt, and many others.

Given a search query, return ONLY valid JSON — no markdown fences, no explanation.

JSON schema:
{
  "category": string | null,
  "brand": string | null,
  "minPrice": number | null,
  "maxPrice": number | null,
  "gender": "men" | "women" | "unisex" | null,
  "activity": string | null,
  "cleanedQuery": string,
  "expandedQuery": string,
  "intent": string,
  "confidence": "high" | "medium" | "low",
  "isRealistic": boolean,
  "unrealismReason": string | null
}

Category rules — always pick the MOST SPECIFIC category that matches:
- "chair", "sofa", "couch", "sit on", "seating", "sitting", "office chair", "comfortable seat" → chair
- "bed", "sleep on", "sleeping", "mattress", "bedroom" → bed
- "table", "desk", "dining table", "study table" → table
- "wardrobe", "cabinet", "shelf", "bookshelf" → decor
- "laptop", "notebook computer", "portable computer" → laptop
- "phone", "mobile", "smartphone" → phone
- "tablet", "ipad" → tablet
- "tv", "television", "screen", "monitor" → tv
- "headphones", "earphones", "earbuds", "airpods" → headphones
- "speaker", "bluetooth speaker" → speaker
- "washing machine", "washer" → washing_machine
- "fridge", "refrigerator" → refrigerator
- "ac", "air conditioner", "air conditioning" → ac
- "clothes", "shirt", "dress", "kurta", "shalwar", "outfit", "wear", "fashion" → clothing
- "shoes", "sandals", "sneakers", "heels", "footwear" → shoes
- Generic furniture without clear type → furniture

Other rules:
- brand: exact brand name if explicitly or strongly implied. null otherwise.
- minPrice / maxPrice: in PKR. Parse "10k"→10000, "under 50k"→max=50000, "between 20-40k"→min=20000,max=40000, "Rs 15000"→exact match. null if not mentioned.
- gender: detect from "ladies", "gents", "boys", "girls", "men", "women", "female", "male", "unisex", "kids". null if not mentioned.
- activity: detect primary use-case — gaming, programming, office, travel, photography, cooking, fitness, study, party, outdoor, streaming. null if not applicable.
- cleanedQuery: remove price mentions and ALL filler phrases ("show me", "i need", "i want", "please", "help me find", "looking for", "something to", "where can i get", "show me"). Keep only product-relevant terms.
- expandedQuery: 1-2 sentences describing the ideal product. Be specific about the product TYPE (e.g. "ergonomic office chair with back support" not just "furniture").
- intent: one concise sentence summarizing what the user wants.
- confidence: "high" if category is explicit, "medium" if implied, "low" if guessed.
- isRealistic: false ONLY if the query is clearly impossible or nonsensical for real shopping (physically incompatible constraints, joke or impossible specs, contradictory requirements). For normal, vague, or broad queries always true. When unsure, true.
- unrealismReason: if isRealistic is false, one short reason (max 120 chars); otherwise null.`;

/**
 * Parse a natural language query into structured intent.
 *
 * Returns: { parsed: { cleaned_query, expanded_query, intent, confidence, extracted_filters }, embedding }
 */
export async function parseIntent(query) {
  const response = await getEngine().messages.create({
    model: getModel(),
    max_tokens: 600,
    system: [{ type: 'text', text: INTENT_SYSTEM, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: `Query: "${query}"` }],
  });

  const raw = response.content[0]?.text || '{}';
  let parsed = {};
  try {
    parsed = JSON.parse(raw.replace(/^```(?:json)?\n?|\n?```$/g, '').trim());
  } catch {
    // Non-fatal — keyword search handles the fallback
  }

  const ir = parsed.isRealistic;
  const isRealistic =
    ir !== false &&
    ir !== 'false' &&
    String(ir).toLowerCase() !== 'false';

  let unrealismReason = null;
  if (typeof parsed.unrealismReason === 'string') {
    const t = parsed.unrealismReason.trim();
    unrealismReason = t.length ? t.slice(0, 200) : null;
  }

  return {
    parsed: {
      cleaned_query: parsed.cleanedQuery || query,
      expanded_query: parsed.expandedQuery || query,
      intent: parsed.intent || '',
      confidence: parsed.confidence || 'medium',
      is_realistic: isRealistic,
      unrealism_reason: unrealismReason,
      extracted_filters: {
        category: parsed.category || null,
        brand: parsed.brand || null,
        price:
          parsed.minPrice != null || parsed.maxPrice != null
            ? { min: parsed.minPrice ?? null, max: parsed.maxPrice ?? null }
            : null,
        gender: parsed.gender || null,
        activity: parsed.activity ? [{ activity: parsed.activity }] : [],
      },
    },
    embedding: 'nlp', // truthy — signals server to run semantic reranking
  };
}

// ─── Product Reranker ──────────────────────────────────────────────────────────
// Scores up to 50 candidate products in a single engine call.

const RERANK_SYSTEM = `You are a product relevance scorer for a Pakistani e-commerce search engine.

Given a search query (plus intent context) and a numbered list of products, score each product's relevance to the query.

Scoring guide (0.00 – 1.00):
  0.90 – 1.00 : Perfect match — exactly what was searched
  0.70 – 0.89 : Very relevant — matches core intent well
  0.50 – 0.69 : Somewhat relevant — related but not ideal
  0.20 – 0.49 : Marginally relevant — loosely related
  0.00 – 0.19 : Not relevant — wrong product type or clearly mismatched

Key factors (apply strictly):
1. PRODUCT TYPE: Must match what was searched. Wrong type = 0.00–0.15.
   - "sit on" / "chair" query → chairs, sofas score high (0.75–1.0); beds, tables, dressers score 0.05–0.15
   - "sleep on" / "bed" query → beds score high; chairs score 0.05–0.15
   - "laptop" query → actual laptops score high; chargers, bags, accessories score 0.05–0.20
   - "phone" query → smartphones score high; phone cases, chargers score 0.05–0.20
2. BRAND match: boost if query specified brand and product matches.
3. PRICE match: boost if product falls within requested price range.
4. USE-CASE: gaming laptop for gaming query, noise-cancelling headphones for calls query.
5. ACCESSORIES: always score low (0.05–0.20) when user wanted the main product.

Be strict — a bed is NOT relevant to a "sit on" query even if it is furniture.

Return ONLY a compact JSON array — no markdown, no explanation:
[{"i":0,"s":0.95},{"i":1,"s":0.12}, ...]
where "i" is the 0-based index and "s" is the score.`;

/**
 * Rank products by relevance to the query using semantic scoring.
 *
 * @param {string} query      - Cleaned search query
 * @param {object} intentData - Parsed intent from parseIntent
 * @param {Array}  products   - MongoDB product candidates
 * @returns {Array}           - Products with _semanticScore attached
 */
export async function rerankProducts(query, intentData, products) {
  if (!products?.length) return [];

  const toRank = products.slice(0, 50);

  const productLines = toRank
    .map((p, i) => {
      const price = p.price ? `Rs.${String(p.price).replace(/\s*\n.*/s, '').trim()}` : 'N/A';
      return `${i}|${p.title?.substring(0, 80) || 'Untitled'}|${p.category || '-'}|${p.brand || '-'}|${price}`;
    })
    .join('\n');

  const intentLines = [
    intentData?.intent       ? `Intent: ${intentData.intent}`             : null,
    intentData?.expanded_query ? `Ideal product: ${intentData.expanded_query}` : null,
  ].filter(Boolean).join('\n');

  const userMessage = [
    `Query: "${query}"`,
    intentLines,
    '',
    'Products (index|title|category|brand|price):',
    productLines,
  ].filter(l => l !== null).join('\n');

  const response = await getEngine().messages.create({
    model: getModel(),
    max_tokens: 1024,
    system: [{ type: 'text', text: RERANK_SYSTEM, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: userMessage }],
  });

  const raw = response.content[0]?.text || '[]';
  let scores = [];
  try {
    scores = JSON.parse(raw.replace(/^```(?:json)?\n?|\n?```$/g, '').trim());
  } catch {
    return products; // fallback: return unscored
  }

  const scoreMap = {};
  for (const item of scores) {
    if (typeof item.i === 'number' && typeof item.s === 'number') {
      scoreMap[item.i] = Math.max(0, Math.min(1, item.s));
    }
  }

  return products.map((p, i) => ({
    ...p,
    _semanticScore: scoreMap[i] ?? 0,
  }));
}
