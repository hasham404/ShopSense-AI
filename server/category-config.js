/**
 * ShopSense - Category Configuration
 * Defines category keywords, aliases, and matching logic.
 */

const CATEGORY_MAP = {
  laptop:     { keywords: ['laptop', 'laptops', 'notebook', 'ultrabook', 'macbook', 'chromebook'], aliases: ['computer', 'pc laptop'] },
  phone:      { keywords: ['phone', 'phones', 'mobile', 'smartphone', 'iphone', 'android phone', 'cell phone'], aliases: ['handset', 'mobile phone'] },
  headphones: { keywords: ['headphone', 'headphones', 'earphone', 'earphones', 'earbud', 'earbuds', 'headset', 'tws'], aliases: ['audio', 'hearing'] },
  tablet:     { keywords: ['tablet', 'tablets', 'ipad', 'tab', 'e-reader'], aliases: [] },
  camera:     { keywords: ['camera', 'cameras', 'dslr', 'mirrorless', 'photography'], aliases: ['camcorder'] },
  smartwatch: { keywords: ['smartwatch', 'smart watch', 'smartwatches', 'fitness tracker', 'band'], aliases: ['wearable'] },
  gpu:        { keywords: ['gpu', 'graphic card', 'graphics card', 'rtx', 'gtx', 'geforce', 'radeon'], aliases: ['video card'] },
  furniture:  { keywords: ['furniture', 'furnishing', 'sofa', 'couch', 'chair', 'table', 'desk', 'bed', 'wardrobe', 'shelf', 'cabinet', 'recliner', 'ottoman', 'rack'], aliases: ['home furniture'] },
  sofa:       { keywords: ['sofa', 'sofas', 'couch', 'sectional', 'loveseat', 'settee'], aliases: ['couch'] },
  chair:      { keywords: ['chair', 'chairs', 'armchair', 'office chair', 'ergonomic chair', 'gaming chair', 'recliner', 'stool'], aliases: ['seat', 'seating'] },
  clothing:   { keywords: ['shirt', 'shirts', 'dress', 'dresses', 'kurta', 'kurtis', 'jeans', 'pants', 'trouser', 'suit', 'jacket', 'sweater', 'hoodie', 'top', 'skirt', 'clothing', 'fashion', 'garment', 'apparel', 'fabric', 'lawn', 'cotton'], aliases: ['wear', 'outfit'] },
  shoes:      { keywords: ['shoes', 'shoe', 'sneakers', 'boots', 'heels', 'sandals', 'loafers', 'footwear', 'chappal', 'slippers'], aliases: ['kicks', 'trainers'] },
  bags:       { keywords: ['bag', 'bags', 'backpack', 'handbag', 'purse', 'wallet', 'clutch', 'tote', 'satchel', 'luggage', 'suitcase'], aliases: ['carry', 'carry-on'] },
  beauty:     { keywords: ['lipstick', 'foundation', 'mascara', 'eyeshadow', 'blush', 'concealer', 'makeup', 'cosmetics', 'perfume', 'fragrance'], aliases: ['cosmetic', 'makeup'] },
  skincare:   { keywords: ['moisturizer', 'serum', 'sunscreen', 'toner', 'cleanser', 'face wash', 'skincare', 'cream', 'oily skin', 'acne'], aliases: ['skin care'] },
  hair:       { keywords: ['shampoo', 'conditioner', 'hair oil', 'hair mask', 'hair serum', 'hair care', 'hair growth'], aliases: ['haircare'] },
  medical:    { keywords: ['supplement', 'vitamin', 'protein powder', 'medicine', 'capsule', 'tablet medicine', 'health supplement'], aliases: ['pharmacy', 'pharma'] },
  home:       { keywords: ['curtain', 'pillow', 'bedsheet', 'lamp', 'rug', 'vase', 'candle', 'decor', 'kitchen', 'cookware', 'appliance', 'wall clock', 'photo frame', 'chandelier'], aliases: ['home decor'] },
  watch:      { keywords: ['watch', 'watches', 'wrist watch', 'analog watch', 'digital watch', 'chronograph', 'analog', 'quartz'], aliases: ['timepiece', 'wristwatch'] },
  jewelry:    { keywords: ['necklace', 'bracelet', 'earring', 'earrings', 'ring', 'bangle', 'bangles', 'pendant', 'choker', 'chain', 'brooch', 'jewelry', 'jewellery'], aliases: ['jewellery', 'ornament'] },
  toys:       { keywords: ['toy', 'toys', 'action figure', 'doll', 'dolls', 'board game', 'puzzle', 'lego', 'stuffed animal', 'teddy bear'], aliases: ['plaything'] },
};

// Check if product matches a given category label
// Single-word generic terms that are too ambiguous to match in product titles/categories
// e.g. "table" in "table runner" should NOT match furniture category
const TITLE_MATCH_BLOCKLIST = new Set([
  'table', 'top', 'cover', 'case', 'stand', 'set', 'kit', 'pack',
  'fabric', 'cotton', 'wear', 'fit',
]);

// If a product category contains these disqualifying words alongside a matched keyword,
// it's a false positive — e.g. "Table Runners" contains "table" but is NOT furniture
const CATEGORY_DISQUALIFIERS = {
  furniture: ['runner', 'runners', 'cloth', 'linen', 'mat', 'mats', 'placemat', 'accessories', 'accessory', 'decor', 'accent'],
  chair:     ['cover', 'cushion', 'pad'],
};

function matchesCategory(product, categoryLabel, strict = false) {
  if (!product || !categoryLabel) return false;

  const label = categoryLabel.toLowerCase().trim();
  const productCategory = (product.category || '').toLowerCase();
  const productTitle = (product.title || '').toLowerCase();

  // Direct category field match (always allowed)
  if (productCategory.includes(label)) return true;

  // Check alias map
  for (const [key, data] of Object.entries(CATEGORY_MAP)) {
    if (key === label || data.aliases.some(a => a === label)) {
      // Check if this product category is disqualified (e.g. "Table Runners" for furniture)
      const disqualifiers = CATEGORY_DISQUALIFIERS[key] || [];
      const isDisqualified = disqualifiers.some(d => productCategory.includes(d));
      if (isDisqualified) return false;

      for (const kw of data.keywords) {
        // Category field match — allowed unless disqualified above
        if (productCategory.includes(kw)) return true;
        // Title match — only for multi-word keywords or non-ambiguous single words
        if (!strict && !TITLE_MATCH_BLOCKLIST.has(kw)) {
          // Use word-boundary check for title matching to avoid "chair" in "chairman"
          const re = new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
          if (re.test(productTitle)) return true;
        }
      }
    }
  }

  // Fuzzy: label appears in product title (only if not a blocklisted generic word)
  if (!strict && !TITLE_MATCH_BLOCKLIST.has(label) && productTitle.includes(label)) return true;

  return false;
}

export const categoryConfig = {
  matchesCategory,
  CATEGORY_MAP,
};
