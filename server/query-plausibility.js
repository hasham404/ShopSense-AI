/**
 * Physical / spatial plausibility for shopping queries.
 * Catches impossible combinations (e.g. large furniture vs. absurdly small "room"
 * dimensions) using parsed numbers + context — not hardcoded full queries.
 */

const ROOM_CONTEXT =
  /\b(room|bedroom|studio|apartment|flat|living\s+room|dining\s+room|whole\s+room|my\s+room|open\s+space)\b/i;

/** Bulky categories: need more than a sub-meter "room" scale to be plausible. */
const BULK_PRODUCT = new RegExp(
  '\\b(' +
    [
      'bed',
      'mattress',
      'sofa',
      'couch',
      'sectional',
      'loveseat',
      'recliner',
      'wardrobe',
      'armoire',
      'dresser',
      'chest\\s+of\\s+drawers',
      'dining\\s+table',
      'king\\s+size',
      'queen\\s+size',
      'double\\s+bed',
      'single\\s+bed',
      'bunk\\s+bed',
      'refrigerator',
      'fridge',
      'freezer',
      'washing\\s+machine',
      'washer',
      'dryer',
      'dishwasher',
    ].join('|') +
  ')\\b',
  'i',
);

/** Words between a number and "room" that mean the number is not the room size. */
const EXCLUSION_BETWEEN = /\b(screen|monitor|display|tv|television|shelf|shelves|rack|rod|pole|cable|wire|cord|pipe|duct|trim|molding|frame|photo|picture|print|desk\s+depth|counter|ledge|beam|tile|plank|board|panel|strip|led|usb|hdmi|charger|phone|tablet|laptop|watch|band|strap|chain|pendant|ring\s+size|waist|inseam|bust|height|tall|diameter|radius)\b/i;

/** Minimum linear size (meters) below which a stated room/space size is implausible for bulky furniture/appliances. */
const MIN_PLAUSIBLE_ROOM_LINEAR_M = 1.2;

function toMeters(value, unitRaw) {
  const u = String(unitRaw || '').toLowerCase().replace(/\./g, '');
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  if (u === 'm' || u === 'meter' || u === 'meters' || u === 'metre' || u === 'metres') return n;
  if (u === 'cm' || u === 'centimeter' || u === 'centimeters' || u === 'centimetre' || u === 'centimetres') return n / 100;
  if (u === 'mm' || u === 'millimeter' || u === 'millimeters') return n / 1000;
  if (u === 'ft' || u === 'feet' || u === 'foot' || u === "'" || u === '′') return n * 0.3048;
  if (u === 'in' || u === 'inch' || u === 'inches' || u === '"' || u === '″') return n * 0.0254;
  return null;
}

/**
 * If the query ties a tiny linear measure to a habitable-room word and asks for bulky furniture, reject.
 */
export function evaluatePhysicalQueryPlausibility(query, hints = {}) {
  const q = String(query || '').trim();
  if (!q) return { ok: true };

  const cat = (hints.category || '').toLowerCase().replace(/\s+/g, '_');
  const bulkByCategory =
    cat &&
    /^(bed|sofa|furniture|refrigerator|washing_machine|table)$/.test(cat);
  const bulkByText = BULK_PRODUCT.test(q) || bulkByCategory;
  if (!bulkByText) return { ok: true };

  if (!ROOM_CONTEXT.test(q)) return { ok: true };

  // Number + unit, optionally followed by junk then room-context (or the reverse).
  const patterns = [
    /(\d+(?:\.\d+)?)\s*(meters?|metres?|cm|centimeters?|centimetres?|mm|millimeters?|millimetres?|feet|foot|ft|ft\.|'|′|inches?|in\.?|"|″)\b/gi,
  ];

  let smallestRoomM = Infinity;

  for (const re of patterns) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(q)) !== null) {
      const num = m[1];
      const unit = m[2];
      const meters = toMeters(num, unit);
      if (meters == null) continue;

      const matchStart = m.index;
      const matchEnd = m.index + m[0].length;
      const windowBefore = q.slice(Math.max(0, matchStart - 55), matchStart);
      const windowAfter = q.slice(matchEnd, Math.min(q.length, matchEnd + 55));
      const roomAfter = ROOM_CONTEXT.test(windowAfter);
      const roomBefore = ROOM_CONTEXT.test(windowBefore);
      if (!roomAfter && !roomBefore) continue;

      const gap = roomAfter ? q.slice(matchEnd, matchEnd + 55) : q.slice(Math.max(0, matchStart - 55), matchStart);
      if (EXCLUSION_BETWEEN.test(gap)) continue;

      smallestRoomM = Math.min(smallestRoomM, meters);
    }
  }

  if (smallestRoomM < MIN_PLAUSIBLE_ROOM_LINEAR_M) {
    return {
      ok: false,
      reason: 'The described space is too small for that type of product.',
    };
  }

  return { ok: true };
}
