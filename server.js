const express = require('express');
const Parser = require('rss-parser');
const sanitizeHtml = require('sanitize-html');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const config = require(path.resolve(process.env.FEEDS_FILE || './feeds.json'));
const PORT = process.env.PORT || 3000;
const REFRESH_MS = (Number(process.env.REFRESH_MINUTES) || 10) * 60 * 1000;
const MAX_ARTICLES = 600;
const PER_FEED = 30;
const MAX_ARTICLES_FOOTBALL_BONUS = 400; // مساحة إضافية لأخبار الكرة
// كلمات بتميّز أخبار كرة القدم (للمصادر الرياضية العامة اللي فيها رياضات تانية)
const FOOTBALL_RE = /كرة القدم|الكرة|كروي|كورة|الدوري|مباراة|مباريات|هدف|أهداف|منتخب|الأهلي|الزمالك|بيراميدز|ريال مدريد|برشلونة|ليفربول|مانشستر|أرسنال|تشيلسي|بايرن|يوفنتوس|ميلان|إنتر|باريس سان جيرمان|صلاح|مارموش|كأس|فيفا|يويفا|الكاف|دوري أبطال|مدرب|لاعب|الفيفا|تصفيات/;
// كلمات بتحدد إن الخبر عن الكرة المصرية
const EGY_RE = /مصر|المصري|الأهلي|الزمالك|بيراميدز|سيراميكا|المصرى|الفراعنة|محمد صلاح|مرموش|حسام حسن|الإسماعيلي|المقاولون|بيراميدز|إنبي|بتروجت|الاتحاد المصري|اتحاد الكرة/;
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'articles.json');

const parser = new Parser({
  timeout: 15000,
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    Accept: 'application/rss+xml, application/xml, text/xml, */*',
  },
  maxRedirects: 5,
  customFields: {
    item: [
      ['media:content', 'media'],
      ['media:thumbnail', 'thumb'],
      ['content:encoded', 'encoded'],
    ],
  },
});

// ---------- التخزين ----------
let articles = new Map();
try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const saved = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  for (const a of saved) articles.set(a.id, a);
  console.log(`تم تحميل ${articles.size} خبر محفوظ`);
} catch {
  /* أول تشغيل */
}

function save() {
  const all = [...articles.values()].sort((a, b) => b.date - a.date);
  // الكرة ليها حصة مستقلة عشان أخبارها ما تطردش أخبار الأقسام التانية
  const list = [
    ...all.filter((a) => a.category !== 'football').slice(0, MAX_ARTICLES),
    ...all.filter((a) => a.category === 'football').slice(0, MAX_ARTICLES_FOOTBALL_BONUS),
  ].sort((a, b) => b.date - a.date);
  articles = new Map(list.map((a) => [a.id, a]));
  fs.writeFileSync(DATA_FILE, JSON.stringify(list));
}

// ---------- تنظيف المحتوى ----------
function cleanHtml(html) {
  return sanitizeHtml(html || '', {
    allowedTags: ['p', 'br', 'strong', 'b', 'em', 'i', 'ul', 'ol', 'li', 'h2', 'h3', 'blockquote', 'a', 'img', 'figure', 'figcaption'],
    allowedAttributes: { a: ['href'], img: ['src', 'alt'] },
    allowedSchemes: ['http', 'https'],
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer nofollow' }),
    },
  }).trim();
}

const toText = (html) =>
  sanitizeHtml(html || '', { allowedTags: [], allowedAttributes: {} })
    .replace(/\s+/g, ' ')
    .trim();

function pickImage(item, html) {
  const enc = item.enclosure;
  if (enc && enc.url && (!enc.type || enc.type.startsWith('image'))) return enc.url;
  if (item.media && item.media.$ && item.media.$.url) return item.media.$.url;
  if (item.thumb && item.thumb.$ && item.thumb.$.url) return item.thumb.$.url;
  const m = /<img[^>]+src=["']([^"']+)["']/i.exec(html || '');
  return m ? m[1] : null;
}

function normalize(item, feed) {
  const link = item.link;
  if (!link || !item.title) return null;
  const rawHtml = item.encoded || item['content:encoded'] || item.content || item.summary || '';
  // أخبار جوجل: الوصف مجرد تكرار للعنوان، واسم المصدر آخر العنوان بعد " - "
  const text = feed.googleNews ? '' : toText(rawHtml);
  let titleText = toText(item.title);
  let sourceName = feed.name;
  if (feed.googleNews) {
    const m = /^(.*\S)\s+-\s+([^-]+)$/.exec(titleText);
    if (m) { titleText = m[1]; sourceName = m[2].trim(); }
  }
  const hay = titleText + ' ' + text;
  if (feed.footballOnly && !FOOTBALL_RE.test(hay)) return null;
  const tag = feed.category === 'football' ? (EGY_RE.test(hay) ? 'egypt' : 'world') : undefined;
  const date = Date.parse(item.isoDate || item.pubDate || '') || Date.now();
  const content = cleanHtml(rawHtml);
  return {
    id: crypto.createHash('sha1').update(link).digest('hex').slice(0, 16),
    title: titleText,
    summary: text.length > 280 ? text.slice(0, 277) + '...' : text,
    // المحتوى الكامل يظهر فقط لو الـ feed نفسه بيوفره
    content: text.length > 300 ? content : '',
    image: (pickImage(item, rawHtml) || '').replace(/^http:\/\//i, 'https://').replace(/&amp;/g, '&') || null,
    source: sourceName,
    category: feed.category,
    tag,
    link,
    date,
  };
}

// ---------- جمع الأخبار ----------
let refreshing = false;
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  const results = await Promise.allSettled(
    config.feeds.map(async (feed) => {
      let data;
      try {
        data = await parser.parseURL(feed.url);
      } catch (e) {
        // محاولة تانية بعد ثانيتين (بيحل ECONNRESET المؤقت)
        await new Promise((r) => setTimeout(r, 2000));
        data = await parser.parseURL(feed.url);
      }
      let added = 0;
      for (const item of data.items.slice(0, PER_FEED)) {
        const a = normalize(item, feed);
        if (a && !articles.has(a.id)) {
          articles.set(a.id, a);
          added++;
        }
      }
      return { feed: feed.name, added };
    })
  );
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') console.log(`✔ ${r.value.feed}: +${r.value.added}`);
    else console.warn(`✘ ${config.feeds[i].name}: ${r.reason && r.reason.message}`);
  });
  save();
  refreshing = false;
  enrichImages().catch((e) => console.warn('enrichImages:', e.message));
}

// ---------- جلب الصور الناقصة من صفحة الخبر (og:image) ----------
const META_IMG_RES = [
  /<meta[^>]+(?:property|name)=["'](?:og:image|og:image:url|twitter:image)["'][^>]*content=["']([^"']+)["']/i,
  /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|og:image:url|twitter:image)["']/i,
];

async function fetchOgImage(link) {
  const res = await fetch(link, {
    redirect: 'follow',
    signal: AbortSignal.timeout(8000),
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
      Accept: 'text/html',
    },
  });
  if (!res.ok) return null;
  const html = (await res.text()).slice(0, 300000);
  for (const re of META_IMG_RES) {
    const m = re.exec(html);
    if (m) {
      try {
        const u = new URL(m[1].replace(/&amp;/g, '&'), link);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          u.protocol = 'https:';
          return u.href;
        }
      } catch {}
    }
  }
  return null;
}

let enriching = false;
async function enrichImages() {
  if (enriching) return;
  enriching = true;
  try {
    const todo = [...articles.values()]
      .filter((a) => !a.image && !a.imgTried && !a.link.includes('news.google.com'))
      .sort((a, b) => b.date - a.date)
      .slice(0, 60); // الأحدث أولا، وعلى دفعات عشان ما نضغطش على المصادر
    let found = 0;
    let i = 0;
    const worker = async () => {
      while (i < todo.length) {
        const a = todo[i++];
        a.imgTried = true;
        try {
          const img = await fetchOgImage(a.link);
          if (img) { a.image = img; found++; }
        } catch {}
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    if (todo.length) {
      save();
      console.log(`🖼 صور: ${found}/${todo.length}`);
    }
    // لو لسه فيه أخبار من غير صور، كمّل الدفعة الجاية بعد دقيقة
    if ([...articles.values()].some((a) => !a.image && !a.imgTried && !a.link.includes('news.google.com'))) setTimeout(() => enrichImages().catch(() => {}), 60 * 1000);
  } finally {
    enriching = false;
  }
}

// ---------- API ----------
const app = express();
app.disable('x-powered-by');

app.get('/api/articles', (req, res) => {
  const { category, q, sub } = req.query;
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const limit = Math.min(50, parseInt(req.query.limit) || 20);
  let list = [...articles.values()].sort((a, b) => b.date - a.date);
  if (category && config.categories[category]) list = list.filter((a) => a.category === category);
  if (sub === 'egypt' || sub === 'world') list = list.filter((a) => a.tag === sub);
  if (q) {
    const term = String(q).trim();
    list = list.filter((a) => a.title.includes(term) || a.summary.includes(term));
  }
  const total = list.length;
  const items = list.slice((page - 1) * limit, page * limit).map(({ content, ...rest }) => rest);
  res.json({ total, page, hasMore: page * limit < total, categories: config.categories, items });
});

app.get('/api/articles/:id', (req, res) => {
  const a = articles.get(req.params.id);
  if (!a) return res.status(404).json({ error: 'غير موجود' });
  res.json(a);
});

// فحص الصحة: بيستخدمه أي خدمة مراقبة (UptimeRobot مثلا) عشان الموقع ما ينامش
app.get('/health', (_req, res) => res.json({ ok: true, articles: articles.size, time: Date.now() }));

// ملفات الواجهة: بتشتغل سواء كانت جوه مجلد public أو جنب server.js مباشرة
// (بنقدّم قايمة ملفات محددة بس عشان server.js و feeds.json ما يتعرضوش للزوار)
const PUB_DIR = fs.existsSync(path.join(__dirname, 'public', 'index.html')) ? path.join(__dirname, 'public') : __dirname;
const PUBLIC_FILES = ['index.html', 'article.html', 'app.js', 'common.js', 'style.css'];
app.get('/', (_req, res) => res.sendFile(path.join(PUB_DIR, 'index.html')));
app.get('/article/:id', (_req, res) => res.sendFile(path.join(PUB_DIR, 'article.html')));
app.get('/:file', (req, res, next) =>
  PUBLIC_FILES.includes(req.params.file) ? res.sendFile(path.join(PUB_DIR, req.params.file)) : next()
);

app.listen(PORT, () => {
  console.log(`الموقع شغال على http://localhost:${PORT}`);
  refresh();
  setInterval(refresh, REFRESH_MS);

  // منع النوم: الموقع بيزور رابطه العام كل 10 دقايق (الاستضافات المجانية بتنيّم بعد حوالي 15 دقيقة من غير زيارات)
  const publicUrl = process.env.SITE_URL || process.env.RENDER_EXTERNAL_URL;
  if (publicUrl) {
    const target = publicUrl.replace(/\/$/, '') + '/health';
    setInterval(() => {
      fetch(target).then(() => console.log('keep-alive ✔'), (e) => console.warn('keep-alive ✘', e.message));
    }, 10 * 60 * 1000);
    console.log('تم تفعيل keep-alive على', target);
  }
});
