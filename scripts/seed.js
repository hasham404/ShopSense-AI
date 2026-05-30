/**
 * ShopSense - Database Seeder
 * Loads all JSON datasets into MongoDB.
 * Run: node scripts/seed.js
 *
 * Datasets supported:
 *   - products.json           (71,689 products)
 *   - shophive_products_full.json
 *   - beechtree_products.json
 *   - limelight_products.json
 *   - habitt_products.json    (uses 'image' field instead of 'image_url')
 *   - ishopping_products.json
 *   - herbiotics.com.pk_products_full.json
 *   - www.medishop.pk_products_full.json
 */

import mongoose from 'mongoose';
import { readFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/shopsense';

// ─── Product schema (mirrors server/server.js) ────────────────────────────────
const productSchema = new mongoose.Schema({
  title:        String,
  category:     String,
  brand:        String,
  price:        String,
  rating:       String,
  description:  String,
  url:          String,
  site_name:    String,
  image_url:    String,
  image:        String,
  date_scraped: String,
}, { timestamps: true });
productSchema.index({ title: 'text', description: 'text', category: 'text' });
productSchema.index({ category: 1 });
productSchema.index({ brand: 1 });
const Product = mongoose.model('Product', productSchema);

// ─── Dataset paths (relative to project root) ─────────────────────────────────
// Adjust these paths to where your datasets actually are:
const DATASETS_DIR = '/Users/hasham/Desktop/FYP Implementation/datasets/dataset-final';

const DATASET_SOURCES = [
  {
    path: path.join(DATASETS_DIR, 'products.json'),
    label: 'products.json (main)',
  },
  {
    path: path.join(DATASETS_DIR, 'shophive_products_full.json'),
    label: 'shophive',
  },
  {
    path: path.join(DATASETS_DIR, 'beechtree_products.json'),
    label: 'beechtree',
  },
  {
    path: path.join(DATASETS_DIR, 'limelight_products.json'),
    label: 'limelight',
  },
  {
    path: path.join(DATASETS_DIR, 'habitt_products.json'),
    label: 'habitt',
    imageField: 'image',  // habitt uses 'image' instead of 'image_url'
  },
  {
    path: path.join(DATASETS_DIR, 'ishopping_products.json'),
    label: 'ishopping',
  },
  {
    path: path.join(DATASETS_DIR, 'herbiotics.com.pk_products_full.json'),
    label: 'herbiotics',
  },
  {
    path: path.join(DATASETS_DIR, 'www.medishop.pk_products_full.json'),
    label: 'medishop',
  },
];

// ─── Normalize a raw product record ───────────────────────────────────────────
function normalize(raw, source) {
  const imageField = source.imageField || 'image_url';
  return {
    title:        String(raw.title || '').trim().substring(0, 500),
    category:     String(raw.category || '').trim().substring(0, 200),
    brand:        String(raw.brand || '').trim().substring(0, 100),
    price:        String(raw.price || '').trim().substring(0, 100),
    rating:       String(raw.rating || '').trim().substring(0, 20),
    description:  String(raw.description || '').replace(/<[^>]+>/g, ' ').trim().substring(0, 2000),
    url:          String(raw.url || raw.product_url || '').trim(),
    site_name:    String(raw.site_name || raw.brand || '').trim(),
    image_url:    String(raw[imageField] || raw.image_url || raw.image || '').trim(),
    image:        String(raw.image || raw.image_url || '').trim(),
    date_scraped: String(raw.date_scraped || '').trim(),
  };
}

// ─── Load one dataset file ─────────────────────────────────────────────────────
function loadDataset(source) {
  if (!existsSync(source.path)) {
    console.warn(`  ⚠️  File not found: ${source.path}`);
    return [];
  }
  const raw = JSON.parse(readFileSync(source.path, 'utf-8'));
  const items = Array.isArray(raw) ? raw : (raw.products || raw.items || Object.values(raw));
  return items.filter(p => p?.title?.trim()).map(p => normalize(p, source));
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function seed() {
  console.log('\n🌱 ShopSense Database Seeder');
  console.log(`📦 Connecting to: ${MONGODB_URI}\n`);

  await mongoose.connect(MONGODB_URI);
  console.log('✅ MongoDB connected\n');

  // Ask before wiping
  const existingCount = await Product.countDocuments();
  if (existingCount > 0) {
    console.log(`ℹ️  Database already has ${existingCount.toLocaleString()} products.`);
    console.log('   Dropping existing products and re-seeding...\n');
    await Product.deleteMany({});
    console.log('   ✅ Cleared existing products\n');
  }

  let totalInserted = 0;

  for (const source of DATASET_SOURCES) {
    process.stdout.write(`📂 Loading ${source.label}... `);
    const products = loadDataset(source);
    if (products.length === 0) {
      console.log('skipped (empty or missing)');
      continue;
    }
    console.log(`${products.length.toLocaleString()} products`);

    // Insert in batches of 1000
    const BATCH = 1000;
    for (let i = 0; i < products.length; i += BATCH) {
      const batch = products.slice(i, i + BATCH);
      await Product.insertMany(batch, { ordered: false }).catch(err => {
        if (err.code !== 11000) console.warn(`  Batch insert warning: ${err.message}`);
      });
      process.stdout.write(`\r  Inserted ${Math.min(i + BATCH, products.length).toLocaleString()} / ${products.length.toLocaleString()}  `);
    }
    totalInserted += products.length;
    console.log(`\n  ✅ Done\n`);
  }

  // Build text index
  console.log('🔍 Ensuring text index on title + description + category...');
  try {
    await Product.collection.createIndex(
      { title: 'text', description: 'text', category: 'text' },
      { weights: { title: 10, category: 5, description: 1 }, background: true }
    );
    console.log('✅ Text index ready\n');
  } catch (err) {
    console.warn(`⚠️  Text index: ${err.message}\n`);
  }

  const final = await Product.countDocuments();
  console.log(`\n🎉 Seeding complete!`);
  console.log(`   Total products in database: ${final.toLocaleString()}\n`);

  await mongoose.disconnect();
}

seed().catch(err => {
  console.error('\n❌ Seeder failed:', err.message);
  process.exit(1);
});
