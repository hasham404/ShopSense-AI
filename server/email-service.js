/**
 * ShopSense - Email Recommendation Service
 *
 * Sends personalised product recommendations to every registered user
 * based on their individual search history + viewed products.
 *
 * Runs on a daily schedule automatically — no manual trigger needed.
 * Works with any SMTP provider (Gmail, Outlook, Yahoo, custom server).
 */

import nodemailer   from 'nodemailer';
import cron         from 'node-cron';
import mongoose     from 'mongoose';

// ─── Lazy transporter ─────────────────────────────────────────────────────────
// Reads credentials from .env at call time (not module load time).
function getTransporter() {
  // Support custom SMTP host OR named provider (gmail, outlook, yahoo…)
  const opts = process.env.EMAIL_HOST
    ? {
        host: process.env.EMAIL_HOST,
        port: parseInt(process.env.EMAIL_PORT || '587'),
        secure: process.env.EMAIL_SECURE === 'true',
        auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
      }
    : {
        service: process.env.EMAIL_SERVICE || 'gmail',
        auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
      };

  return nodemailer.createTransport(opts);
}

function isEmailConfigured() {
  return !!(process.env.EMAIL_USER && process.env.EMAIL_PASS &&
    process.env.EMAIL_USER !== 'your_email@gmail.com');
}

// ─── Recommendation logic ─────────────────────────────────────────────────────
/**
 * Build personalised product list for one user using:
 *   - Their recent search queries  (SearchHistory)
 *   - The products they have viewed (ViewHistory)
 *
 * Strategy:
 *   1. Extract categories from view history (strongest signal — they clicked)
 *   2. Fall back to search history categories
 *   3. Find products in those categories that the user has NOT viewed yet
 */
async function getRecommendationsForUser(userId) {
  const User          = mongoose.model('User');
  const SearchHistory = mongoose.model('SearchHistory');
  const ViewHistory   = mongoose.model('ViewHistory');
  const Product       = mongoose.model('Product');

  // Recent views — strongest interest signal
  const views = await ViewHistory.find({ userId })
    .sort({ timestamp: -1 }).limit(20).lean();

  // Recent searches
  const searches = await SearchHistory.find({ userId })
    .sort({ timestamp: -1 }).limit(15).lean();

  const searchQueries = searches.map(s => s.query);

  // Collect categories from viewed products
  const viewedIds = new Set(views.map(v => String(v.productId)));
  const viewedProducts = await Product.find({
    _id: { $in: [...viewedIds].filter(id => id?.length === 24) },
  }).lean();
  const viewedCategories = [...new Set(viewedProducts.map(p => p.category).filter(Boolean))];

  // Collect categories from search text (simple keyword match)
  const categoryKeywords = [
    'laptop','phone','tablet','tv','headphones','speaker','chair','sofa',
    'bed','clothing','shoes','bag','watch','camera','appliance','beauty',
    'skincare','furniture','decor','health','grocery','toy','sports',
  ];
  const searchCategories = [];
  for (const q of searchQueries) {
    const lower = q.toLowerCase();
    for (const kw of categoryKeywords) {
      if (lower.includes(kw) && !searchCategories.includes(kw)) {
        searchCategories.push(kw);
      }
    }
  }

  // Merge: viewed categories first (higher confidence), then search categories
  const allCategories = [...new Set([...viewedCategories, ...searchCategories])];

  if (allCategories.length === 0 && views.length === 0) return { products: [], queries: searchQueries };

  // Find products in those categories that the user hasn't viewed
  const query = allCategories.length > 0
    ? { category: { $regex: allCategories.slice(0, 4).join('|'), $options: 'i' },
        _id: { $nin: [...viewedIds] } }
    : { _id: { $nin: [...viewedIds] } };

  const products = await Product.find(query).limit(12).lean();

  // If not enough, also add some general popular products
  let finalProducts = products;
  if (finalProducts.length < 4) {
    const extra = await Product.find({ _id: { $nin: [...viewedIds] } }).limit(8).lean();
    finalProducts = [...finalProducts, ...extra].slice(0, 8);
  }

  return { products: finalProducts.slice(0, 6), queries: searchQueries.slice(0, 5) };
}

// ─── HTML template ────────────────────────────────────────────────────────────
function buildEmailHTML(userName, products, searchQueries) {
  const productCards = products.map(p => {
    const price = p.price ? `Rs. ${String(p.price).replace(/\n.*/s, '').trim()}` : '';
    const image = p.image_url || p.image || '';
    const url   = p.url || '#';
    const title = (p.title || 'Product').substring(0, 55);
    const brand = p.brand || '';
    return `
      <div style="width:155px;display:inline-block;vertical-align:top;margin:6px;
                  background:#1e293b;border-radius:12px;overflow:hidden;border:1px solid #334155;">
        ${image
          ? `<img src="${image}" alt="${title}" width="155" height="120"
               style="object-fit:cover;display:block;" onerror="this.style.display='none'"/>`
          : `<div style="height:120px;background:#0f172a;"></div>`}
        <div style="padding:10px;">
          ${brand ? `<p style="margin:0 0 3px;font-size:10px;color:#818cf8;font-weight:700;text-transform:uppercase;">${brand}</p>` : ''}
          <p style="margin:0 0 6px;font-size:11px;color:#e2e8f0;line-height:1.4;">${title}</p>
          ${price ? `<p style="margin:0 0 8px;font-size:13px;color:#4ade80;font-weight:700;">${price}</p>` : ''}
          <a href="${url}" style="display:block;text-align:center;padding:6px 4px;
             background:#7c3aed;color:#fff;border-radius:6px;font-size:11px;
             text-decoration:none;font-weight:600;">View Product →</a>
        </div>
      </div>`;
  }).join('');

  const searchPills = searchQueries.map(q =>
    `<span style="display:inline-block;padding:3px 10px;background:#1e3a5f;color:#93c5fd;
                  border-radius:20px;font-size:11px;margin:3px;border:1px solid #1d4ed8;">${q}</span>`
  ).join('');

  return `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0f172a;font-family:'Segoe UI',Arial,sans-serif;">
<div style="max-width:580px;margin:0 auto;padding:16px;">

  <!-- Header -->
  <div style="text-align:center;padding:28px 20px 16px;">
    <h1 style="margin:0;font-size:28px;font-weight:800;color:#fff;letter-spacing:-0.5px;">
      Shop<span style="color:#7c3aed;">Sense</span>
    </h1>
    <p style="margin:6px 0 0;color:#64748b;font-size:12px;text-transform:uppercase;letter-spacing:1px;">
      Your personal shopping assistant
    </p>
  </div>

  <!-- Greeting card -->
  <div style="background:#1e293b;border-radius:16px;padding:22px 24px;margin-bottom:14px;border:1px solid #334155;">
    <h2 style="margin:0 0 8px;font-size:19px;color:#f1f5f9;">Hi ${userName} 👋</h2>
    <p style="margin:0;color:#94a3b8;font-size:13px;line-height:1.65;">
      We noticed some products you might love based on what you have been
      browsing and searching for on ShopSense. Here are our top picks for you today.
    </p>
  </div>

  <!-- Based on searches -->
  ${searchQueries.length > 0 ? `
  <div style="margin-bottom:14px;">
    <p style="margin:0 0 7px;color:#475569;font-size:10px;text-transform:uppercase;
              letter-spacing:1px;font-weight:700;">Based on your recent searches</p>
    <div>${searchPills}</div>
  </div>` : ''}

  <!-- Products -->
  <div style="margin-bottom:6px;">
    <h3 style="margin:0 0 3px;font-size:15px;color:#e2e8f0;font-weight:700;">Recommended for you</h3>
    <p style="margin:0 0 12px;color:#475569;font-size:11px;">
      Handpicked from thousands of products across top Pakistani stores
    </p>
    <div style="text-align:left;">${productCards}</div>
  </div>

  <!-- CTA -->
  <div style="text-align:center;margin:20px 0 14px;">
    <a href="http://localhost:5173/search"
       style="display:inline-block;padding:12px 32px;background:#7c3aed;color:#fff;
              border-radius:10px;font-size:14px;font-weight:700;text-decoration:none;">
      Explore More Products →
    </a>
  </div>

  <!-- Footer -->
  <div style="text-align:center;padding:18px 0 4px;border-top:1px solid #1e293b;">
    <p style="margin:0 0 3px;color:#334155;font-size:10px;">
      You received this because you have an account on ShopSense.
    </p>
    <p style="margin:0;color:#1e293b;font-size:10px;">© 2026 ShopSense</p>
  </div>

</div>
</body>
</html>`;
}

// ─── Send to one user ─────────────────────────────────────────────────────────
async function sendToUser(user) {
  const { products, queries } = await getRecommendationsForUser(user._id);
  if (!products.length) return;

  const html = buildEmailHTML(user.name || 'there', products, queries);
  const transporter = getTransporter();

  await transporter.sendMail({
    from: `"ShopSense" <${process.env.EMAIL_USER}>`,
    to: user.email,
    subject: `${user.name ? user.name + ', here' : 'Here'} are your personalised picks 🛍️`,
    html,
  });

  console.log(`📧 Recommendations sent → ${user.email}`);
}

// ─── Send to ALL users ────────────────────────────────────────────────────────
export async function sendRecommendationsToAllUsers() {
  if (!isEmailConfigured()) {
    console.warn('⚠️  Email not configured — skipping recommendation emails');
    return;
  }

  const User = mongoose.model('User');
  const users = await User.find({}).select('name email').lean();
  console.log(`📬 Sending recommendation emails to ${users.length} users...`);

  for (const user of users) {
    try {
      await sendToUser(user);
      // Small delay between emails to avoid rate limits
      await new Promise(r => setTimeout(r, 800));
    } catch (err) {
      console.warn(`   ⚠️  Failed for ${user.email}: ${err.message}`);
    }
  }

  console.log('✅ All recommendation emails sent');
}

// ─── Daily scheduler ──────────────────────────────────────────────────────────
// Runs every day at 9:00 AM automatically.
// Change the cron expression to adjust timing:
//   '0 9 * * *'  → 9:00 AM daily
//   '0 18 * * *' → 6:00 PM daily
//   '0 9 * * 1'  → every Monday 9 AM
export function startEmailScheduler() {
  if (!isEmailConfigured()) {
    console.log('ℹ️  Email not configured — recommendation emails disabled');
    console.log('   Add EMAIL_USER and EMAIL_PASS to .env to enable\n');
    return;
  }

  cron.schedule('0 9 * * *', async () => {
    console.log('\n⏰ Daily recommendation emails starting...');
    await sendRecommendationsToAllUsers();
  });

  console.log('✅ Email scheduler running — recommendations sent daily at 9 AM\n');
}
