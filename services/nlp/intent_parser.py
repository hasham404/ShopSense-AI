"""
ShopSense - Intent Parser
Extracts category, brand, price, gender, activity, and technical attributes
from natural language queries. Fixes from previous project:
  - "gaming" alone does NOT → laptop (fixed: requires "gaming laptop"/"gaming sessions")
  - "camera" alone does NOT → camera category (conflicts with "phone camera" queries)
  - Furniture/seating signals detect chair, not cushion
"""

import re
from typing import Optional, Dict, Any, List


# ─── Price Extraction ──────────────────────────────────────────────────────────
def extract_price(query: str) -> Optional[Dict[str, float]]:
    q = query.lower()
    patterns = [
        (r'under\s+(?:rs\.?|pkr)?\s*([\d,]+)', 'max'),
        (r'below\s+(?:rs\.?|pkr)?\s*([\d,]+)', 'max'),
        (r'less\s+than\s+(?:rs\.?|pkr)?\s*([\d,]+)', 'max'),
        (r'within\s+(?:rs\.?|pkr)?\s*([\d,]+)', 'max'),
        (r'upto?\s+(?:rs\.?|pkr)?\s*([\d,]+)', 'max'),
        (r'up\s+to\s+(?:rs\.?|pkr)?\s*([\d,]+)', 'max'),
        (r'above\s+(?:rs\.?|pkr)?\s*([\d,]+)', 'min'),
        (r'over\s+(?:rs\.?|pkr)?\s*([\d,]+)', 'min'),
        (r'more\s+than\s+(?:rs\.?|pkr)?\s*([\d,]+)', 'min'),
        (r'between\s+(?:rs\.?|pkr)?\s*([\d,]+)\s+and\s+(?:rs\.?|pkr)?\s*([\d,]+)', 'range'),
        (r'from\s+(?:rs\.?|pkr)?\s*([\d,]+)\s+to\s+(?:rs\.?|pkr)?\s*([\d,]+)', 'range'),
        (r'(?:rs\.?|pkr)\s*([\d,]+)', 'max'),  # bare "Rs 50000"
    ]
    for pattern, kind in patterns:
        m = re.search(pattern, q)
        if m:
            if kind == 'max':
                return {'max': float(m.group(1).replace(',', ''))}
            elif kind == 'min':
                return {'min': float(m.group(1).replace(',', ''))}
            elif kind == 'range':
                return {'min': float(m.group(1).replace(',', '')), 'max': float(m.group(2).replace(',', ''))}
    return None


# ─── Category Extraction ───────────────────────────────────────────────────────
def extract_category(query: str) -> Optional[str]:
    q = query.lower()

    # ── Furniture / Seating (checked before generic signals) ──────────────────
    furniture_signals = [
        'sit on', 'sit comfortably', 'comfortable seat', 'comfortable chair',
        'office chair', 'ergonomic chair', 'desk chair', 'work chair', 'gaming chair',
        'work from home', 'working from home', 'back support', 'lumbar support',
        'sofa', 'couch', 'armchair', 'recliner', 'ottoman', 'dining chair', 'seating',
        'study chair', 'study table', 'study desk', 'computer desk', 'standing desk',
        'home office', 'long sitting', 'comfortable to sit',
    ]
    if any(sig in q for sig in furniture_signals):
        if any(s in q for s in ['sofa', 'couch', 'sectional', 'loveseat']):
            return 'sofa'
        if any(s in q for s in ['dining table', 'dining chair', 'dining set']):
            return 'furniture'
        if any(s in q for s in ['desk', 'study table', 'computer table', 'standing desk']):
            return 'furniture'
        return 'chair'

    # ── Clothing (checked early — "clothes", "wear", seasonal terms) ────────────
    clothing_signals = [
        'clothes', 'clothing', 'outfit', 'outfits', 'apparel', 'garments',
        'winter wear', 'summer wear', 'casual wear', 'formal wear',
        'something to wear', 'what to wear', 'to wear',
        'winter clothes', 'summer clothes', 'eid clothes', 'party wear',
        'lawn collection', 'eid collection', 'winter collection', 'summer collection',
        'shalwar kameez', 'salwar kameez', 'kurta pajama',
    ]
    if any(sig in q for sig in clothing_signals):
        return 'clothing'

    # ── Shoes ──────────────────────────────────────────────────────────────────
    shoe_signals = ['shoe', 'shoes', 'footwear', 'sneaker', 'sneakers', 'boots',
                    'heels', 'sandals', 'flat feet', 'daily walking', 'chappal', 'loafer']
    if any(sig in q for sig in shoe_signals):
        return 'shoes'

    # ── Bags ───────────────────────────────────────────────────────────────────
    bag_signals = ['bag', 'bags', 'backpack', 'handbag', 'purse', 'commute',
                   'water resistant bag', 'carrying laptop', 'daily commute bag']
    if any(sig in q for sig in bag_signals):
        return 'bags'

    # ── Camera (specific phrases only — not standalone "camera") ───────────────
    camera_signals = ['camera setup', 'food shots', 'food and indoor', 'blurry edges',
                      'restaurant lighting', 'night photos', 'dslr', 'mirrorless',
                      'photography camera', 'camera lens', 'camera for photography']
    if any(sig in q for sig in camera_signals):
        return 'camera'

    # ── Smartwatch ─────────────────────────────────────────────────────────────
    smartwatch_signals = ['smartwatch', 'smart watch', 'health reminders',
                          'sleep tracking', 'step count', 'fitness tracker']
    if any(sig in q for sig in smartwatch_signals):
        return 'smartwatch'

    # ── Skincare ───────────────────────────────────────────────────────────────
    skincare_signals = ['oily skin', 'breakouts', 'fragrance-free', 'fragrance free',
                        'skincare routine', 'face serum', 'sunscreen', 'toner', 'moisturizer']
    if any(sig in q for sig in skincare_signals):
        return 'skincare'

    # ── Headphones ─────────────────────────────────────────────────────────────
    headphone_signals = ['headphone', 'headphones', 'earphone', 'earphones',
                         'earbud', 'earbuds', 'headset', 'noise cancelling',
                         'balanced sound', 'voice calls', 'call quality', 'tws']
    if any(sig in q for sig in headphone_signals):
        return 'headphones'

    # ── Phone ─────────────────────────────────────────────────────────────────
    phone_signals = ['smartphone', 'mobile phone', 'cell phone', 'pocket phone',
                     'charge quickly', 'charges quickly', 'phone camera', 'phone battery',
                     'heavy in pocket', 'parents phone', 'campus phone']
    if any(sig in q for sig in phone_signals):
        # Give way to laptop if explicit laptop wording also present
        laptop_specific = ['gaming laptop', 'gaming sessions', 'coding', 'multitasking',
                           'laptop battery', 'notebook', 'laptop for']
        if not any(sig in q for sig in laptop_specific):
            return 'phone'

    # ── Laptop ─────────────────────────────────────────────────────────────────
    laptop_signals = ['gaming laptop', 'gaming sessions', 'coding', 'multitasking',
                      'laptop battery', 'battery backup', 'student budget laptop',
                      'lightweight machine', 'laptop for', 'notebook']
    if any(sig in q for sig in laptop_signals):
        return 'laptop'

    # ── Watch / Jewelry (before keyword scoring) ────────────────────────────────
    watch_signals = ['watch', 'watches', 'wrist watch', 'analog watch', 'digital watch',
                     'automatic watch', 'chronograph']
    # Avoid matching "smartwatch" here — already handled above
    if any(re.search(r'\b' + re.escape(sig) + r'\b', q) for sig in watch_signals):
        if 'smart' not in q:
            return 'watch'

    # ── Home / Decor (before furniture keyword fallback — catches "table lamp", "rug") ──
    home_signals = ['table lamp', 'floor lamp', 'lamp shade', 'wall lamp', 'chandelier',
                    'bedsheet', 'bed sheet', 'curtain', 'curtains', 'rug', 'rugs',
                    'candle', 'vase', 'cookware', 'kitchen', 'home decor', 'decor',
                    'wall art', 'wall clock', 'photo frame']
    if any(sig in q for sig in home_signals):
        return 'home'

    # ── Jewelry ────────────────────────────────────────────────────────────────
    jewelry_signals = ['necklace', 'bracelet', 'earring', 'earrings', 'ring', 'jewelry',
                       'jewellery', 'pendant', 'bangle', 'bangles', 'chain', 'choker',
                       'brooch']
    if any(re.search(r'\b' + re.escape(sig) + r'\b', q) for sig in jewelry_signals):
        return 'jewelry'

    # ── Toys / Kids ────────────────────────────────────────────────────────────
    toys_signals = ['toy', 'toys', 'action figure', 'doll', 'dolls', 'board game',
                    'puzzle', 'lego', 'stuffed animal', 'teddy bear']
    if any(re.search(r'\b' + re.escape(sig) + r'\b', q) for sig in toys_signals):
        return 'toys'

    # ── Fall through to keyword scoring ────────────────────────────────────────
    keyword_map = {
        'laptop':     ['laptop', 'laptops'],
        'phone':      ['phone', 'smartphone', 'iphone', 'mobile'],
        'headphones': ['headphone', 'earphone', 'earbud'],
        'tablet':     ['tablet', 'ipad'],
        'camera':     ['camera', 'dslr', 'mirrorless'],
        'smartwatch': ['smartwatch', 'smart watch'],
        'watch':      ['watch', 'watches', 'wrist watch', 'analog', 'chronograph'],
        'gpu':        ['rtx', 'gtx', 'geforce', 'radeon', 'graphic card'],
        'sofa':       ['sofa', 'couch', 'sectional'],
        'chair':      ['chair', 'recliner'],
        'furniture':  ['furniture', 'wardrobe', 'cabinet', 'shelf', 'bed', 'desk'],
        'shoes':      ['shoes', 'sneakers', 'boots', 'sandals', 'footwear'],
        'bags':       ['bag', 'backpack', 'handbag'],
        'clothing':   [
            'clothes', 'clothing', 'wear', 'outfit', 'outfits', 'apparel', 'garment', 'garments',
            'shirt', 'shirts', 'dress', 'dresses', 'kurta', 'kurtis', 'jeans', 'suit', 'suits',
            'jacket', 'jackets', 'pants', 'trouser', 'trousers', 'hoodie', 'hoodies',
            'lawn', 'fabric', 'coat', 'coats', 'sweater', 'sweaters', 'sweatshirt',
            'cardigan', 'kameez', 'shalwar', 'dupatta', 'saree', 'lehenga',
            'winter wear', 'summer wear', 'casual wear', 'formal wear', 'eid collection',
            'abaya', 'shawl', 'scarf', 'stole', 'pret', 'unstitched',
        ],
        'beauty':     ['lipstick', 'foundation', 'mascara', 'makeup', 'cosmetics', 'perfume', 'fragrance'],
        'skincare':   ['serum', 'moisturizer', 'sunscreen', 'face wash', 'cleanser', 'lotion'],
        'hair':       ['shampoo', 'conditioner', 'hair oil', 'hair dryer'],
        'medical':    ['supplement', 'vitamin', 'protein powder', 'capsule', 'medicine'],
        'home':       ['curtain', 'bedsheet', 'pillow', 'lamp', 'rug', 'cookware', 'decor'],
        'jewelry':    ['necklace', 'bracelet', 'earring', 'ring', 'bangle', 'pendant'],
        'toys':       ['toy', 'toys', 'doll', 'puzzle', 'lego'],
    }

    best_cat = None
    best_score = 0
    for cat, keywords in keyword_map.items():
        score = sum(1 for kw in keywords if re.search(r'\b' + re.escape(kw) + r'\b', q))
        if score > best_score:
            best_score = score
            best_cat = cat

    return best_cat if best_score > 0 else None


# ─── Brand Extraction ──────────────────────────────────────────────────────────
KNOWN_BRANDS = [
    'samsung', 'apple', 'xiaomi', 'oppo', 'vivo', 'realme', 'oneplus', 'huawei',
    'sony', 'lg', 'dell', 'hp', 'lenovo', 'asus', 'acer', 'msi', 'microsoft',
    'nike', 'adidas', 'puma', 'bata', 'servis',
    'outfitters', 'limelight', 'khaadi', 'edenrobe', 'beechtree',
    'haier', 'orient', 'dawlance', 'pel',
    'logitech', 'jbl', 'bose', 'sennheiser', 'anker',
]

def extract_brand(query: str) -> Optional[str]:
    q = query.lower()
    for brand in KNOWN_BRANDS:
        if re.search(r'\b' + re.escape(brand) + r'\b', q):
            return brand
    return None


# ─── Gender Extraction ─────────────────────────────────────────────────────────
def extract_gender(query: str) -> Optional[str]:
    q = query.lower()
    women = ['women', "women's", 'woman', 'female', 'ladies', 'girls', 'girl',
             'wife', 'mom', 'mother', 'sister', 'daughter', 'her', 'girlfriend']
    men = ['men', "men's", 'man', 'male', 'boys', 'gents',
           'husband', 'dad', 'father', 'brother', 'son', 'him', 'boyfriend']
    for w in women:
        if re.search(r'\b' + re.escape(w) + r'\b', q):
            return 'women'
    for m in men:
        if re.search(r'\b' + re.escape(m) + r'\b', q):
            return 'men'
    return None


# ─── Activity Extraction ───────────────────────────────────────────────────────
ACTIVITY_MAP = {
    'gaming':       ['gaming', 'gamer', 'esports', 'game', 'fps'],
    'programming':  ['programming', 'coding', 'developer', 'development', 'software'],
    'photography':  ['photography', 'photo', 'camera', 'shooting', 'portrait'],
    'office-calls': ['office calls', 'calls', 'meetings', 'conference', 'zoom', 'teams'],
    'design':       ['design', 'photoshop', 'illustrator', 'creative', 'video editing', 'editing'],
    'fitness':      ['gym', 'workout', 'fitness', 'running', 'exercise', 'sport'],
    'travel':       ['travel', 'commute', 'portable', 'on the go', 'campus', 'university'],
}

def extract_activities(query: str) -> List[Dict[str, Any]]:
    q = query.lower()
    activities = []
    for activity, keywords in ACTIVITY_MAP.items():
        for kw in keywords:
            if re.search(r'\b' + re.escape(kw) + r'\b', q):
                activities.append({'activity': activity, 'keyword': kw})
                break
    return activities


# ─── Clean Query ──────────────────────────────────────────────────────────────
def clean_query(query: str) -> str:
    """Remove price, filler words, and extracted attributes for embedding.
    The goal is to produce a cleaner string for the embedding model and cross-encoder
    while preserving all product-relevant words (colors, materials, descriptors)."""
    cleaned = query

    # Remove price patterns
    cleaned = re.sub(
        r'(?:under|below|less than|above|over|more than|between|from|to|upto|up\s+to)\s+'
        r'(?:rs\.?|pkr)?\s*[\d,]+(?:\s*(?:and|to|-)\s*(?:rs\.?|pkr)?\s*[\d,]+)?',
        '', cleaned, flags=re.IGNORECASE
    )
    cleaned = re.sub(r'(?:rs\.?|pkr)\s*[\d,]+', '', cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r'\b\d{4,}\b', '', cleaned)

    # Filler phrases (multi-word first, then single words)
    filler_phrases = [
        r'i need', r'i want', r'i am looking for', r'i\'m looking for',
        r'show me', r'find me', r'help me find', r'can you find',
        r'can you suggest', r'looking for', r'searching for', r'search for',
        r'must have', r'should have', r'preferably', r'preferred',
        r'give me', r'suggest me', r'recommend me', r'get me',
    ]
    for phrase in filler_phrases:
        cleaned = re.sub(r'\b' + phrase + r'\b', '', cleaned, flags=re.IGNORECASE)

    # Single filler words — be conservative: only remove words that never describe products
    filler_words = [
        r'please', r'also', r'something', r'anything', r'some',
        r'really', r'very', r'just', r'quite',
    ]
    for w in filler_words:
        cleaned = re.sub(r'\b' + w + r'\b', '', cleaned, flags=re.IGNORECASE)

    cleaned = re.sub(r'\s+', ' ', cleaned).strip()
    return cleaned or query.strip()


# ─── Full Parse ────────────────────────────────────────────────────────────────
def parse_query(query: str) -> Dict[str, Any]:
    """Full query parsing — returns all extracted filters and cleaned query."""
    price = extract_price(query)
    category = extract_category(query)
    brand = extract_brand(query)
    gender = extract_gender(query)
    activities = extract_activities(query)
    cleaned = clean_query(query)

    filters = {}
    if price:      filters['price'] = price
    if category:   filters['category'] = category
    if brand:      filters['brand'] = brand
    if gender:     filters['gender'] = gender
    if activities: filters['activity'] = activities

    return {
        'original_query': query,
        'cleaned_query': cleaned,
        'extracted_filters': filters,
        'intent': 'product_search',
    }
