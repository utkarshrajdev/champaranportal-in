// Champaran Portal (champaranportal.in) — Hindi news portal for Champaran and Bihar.
// Own articles come from a Google Sheet (tabs: Articles, Categories, Feeds, Settings) and each
// becomes a static page. Headlines from other sources are pulled from RSS feeds (Feeds tab) and
// shown as title + source + link to the original — never copied text.
//
//   SHEET_ID=<id> node build.mjs     # build from the live Google Sheet
//   node build.mjs                   # build from data/*.csv (sample rows / templates)
import { mkdirSync, writeFileSync, readFileSync, rmSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const DIST = join(ROOT, 'dist');
const SHEET_ID = process.env.SHEET_ID || '';

// ---------- data ----------
function parseCsv(text) {
  const rows = []; let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') q = false; else field += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head = [], ...body] = rows.filter(r => r.some(v => v.trim()));
  const keys = head.map(h => (/[a-z]/.test(h) ? h : h.toLowerCase()).trim().replace(/[^a-zA-Z0-9]+(.)?/g, (_, ch) => (ch ? ch.toUpperCase() : '')).replace(/^./, s => s.toLowerCase()));
  return body.map(r => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}
// gviz silently returns the FIRST tab for an unknown tab name, so check a required column.
async function loadTab(name, need, optional = false) {
  try {
    let rows;
    if (SHEET_ID) {
      const res = await fetch(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(name)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      rows = parseCsv(await res.text());
    } else rows = parseCsv(readFileSync(join(ROOT, 'data', `${name}.csv`), 'utf8'));
    if (rows.length && !(need in rows[0])) throw new Error(`no "${need}" column (tab missing or misnamed?)`);
    return rows;
  } catch (e) {
    if (optional) { console.warn(`Tab "${name}" skipped: ${e.message}`); return []; }
    throw new Error(`Sheet tab "${name}": ${e.message}`);
  }
}

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const yes = v => /^(y|yes|true|1|हाँ)$/i.test(String(v).trim());
const slugify = s => String(s).toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
const list = v => String(v || '').split(/[|,;]/).map(s => s.trim()).filter(Boolean);
const parseDate = s => { const d = new Date(String(s).trim().replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? '' : '+05:30')); return isNaN(d) ? null : d; };
const fmtDate = d => d.toLocaleDateString('hi-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const fmtTime = d => d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const iso = d => d.toISOString();
const now = new Date();
const ago = d => { const m = Math.max(1, Math.round((now - d) / 60000)); return m < 60 ? `${m} मिनट पहले` : m < 1440 ? `${Math.round(m / 60)} घंटे पहले` : fmtDate(d); };
const ld = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;

// Body: blank line = paragraph, "## " subheading, "> " quote, **bold**, [text](https://link)
function renderBody(src) {
  const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" rel="noopener">$1</a>');
  return String(src || '').replace(/\r/g, '').split(/\n\s*\n|\s*\|\s*/).map(p => p.trim()).filter(Boolean).map(p => {
    if (p.startsWith('## ')) { const [h, ...rest] = p.split('\n'); return `<h2>${inline(h.slice(3))}</h2>` + (rest.length ? `<p>${inline(rest.join('\n')).replace(/\n/g, '<br>')}</p>` : ''); }
    if (p.startsWith('> ')) return `<blockquote>${inline(p.slice(2))}</blockquote>`;
    return `<p>${inline(p).replace(/\n/g, '<br>')}</p>`;
  }).join('\n');
}

// ---------- load ----------
const [rawArticles, rawCategories, rawFeeds, rawSettings] = await Promise.all([
  loadTab('Articles', 'title'), loadTab('Categories', 'slug'), loadTab('Feeds', 'url', true), loadTab('Settings', 'key')]);
const S = Object.fromEntries(rawSettings.map(r => [r.key, r.value]));
const SITE = (S.siteUrl || 'https://champaranportal.in').replace(/\/$/, '');
const NAME = S.siteName || 'Champaran Portal';
const NAME_HI = S.siteNameHindi || 'चम्पारण पोर्टल';

// Categories: Kind = city (Champaran towns first, then other Bihar cities by Order), region, topic.
const categories = rawCategories.map(c => ({ ...c, slug: c.slug || slugify(c.name), order: Number(c.order) || 99, kind: (c.kind || 'topic').toLowerCase() })).sort((a, b) => a.order - b.order);
const catBySlug = Object.fromEntries(categories.map(c => [c.slug, c]));
const label = c => c.nameHindi || c.name;
const cities = categories.filter(c => c.kind === 'city');
const champaranCities = cities.filter(c => c.order < 20), biharCities = cities.filter(c => c.order >= 20);
const sections = categories.filter(c => c.kind !== 'city');

const articles = rawArticles.filter(a => a.title && (!a.status || /^publish/i.test(a.status))).map(a => {
  const published = parseDate(a.publishedAt) || now, updated = parseDate(a.updatedAt) || published;
  const cat = catBySlug[slugify(a.category)] || categories.find(c => c.name === a.category) || { slug: slugify(a.category || 'news'), name: a.category || 'News', kind: 'topic' };
  const slug = a.slug || slugify(a.title);
  return { ...a, slug, published, updated, cat, tags: list(a.tags), url: `/news/${slug}/`, own: true };
}).filter(a => a.published <= now).sort((a, b) => b.published - a.published);
{ const seen = new Set(); for (const a of articles) { if (seen.has(a.slug)) throw new Error(`Duplicate article slug: ${a.slug}`); seen.add(a.slug); } }

// ---------- headlines from other sources (RSS): title + source + link only ----------
const unx = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
const tag = (x, t) => (x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1];
const feeds = rawFeeds.filter(f => f.url && !/^no$/i.test(f.show || ''));
const feedItems = (await Promise.all(feeds.map(async f => {
  try {
    const res = await fetch(f.url, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'Mozilla/5.0 (static site builder)' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return [...(await res.text()).matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, x]) => {
      let title = unx(tag(x, 'title')); const source = unx(tag(x, 'source')) || f.name;
      if (title.endsWith(' - ' + source)) title = title.slice(0, -(source.length + 3));
      const date = new Date(unx(tag(x, 'pubDate')));
      return { title, url: unx(tag(x, 'link')), source, published: isNaN(date) ? now : date, section: slugify(f.section || ''), own: false };
    }).filter(h => h.title && /^https?:/.test(h.url) && now - h.published < 7 * 864e5);
  } catch (e) { console.warn(`Feed "${f.name || f.url}" skipped: ${e.message}`); return []; }
}))).flat().sort((a, b) => b.published - a.published).filter((h, i, all) => all.findIndex(x => x.title === h.title) === i);
const headlinesFor = slug => feedItems.filter(h => h.section === slug);

// ---------- rendering pieces ----------
const img = a => a.image ? `<img src="${esc(a.image)}" alt="${esc(a.imageAlt || a.title)}" loading="lazy" decoding="async">` : `<div class="ph" aria-hidden="true"><span>${esc(label(a.cat))}</span></div>`;
const card = (a, cls = '') => `<article class="card ${cls}"><a href="${a.url}">${img(a)}<span class="kicker">${esc(label(a.cat))}</span><h3>${esc(a.title)}</h3></a>${cls.includes('lead') && a.summary ? `<p>${esc(a.summary)}</p>` : ''}<time datetime="${iso(a.published)}">${ago(a.published)}</time></article>`;
// One row in a mixed list: own article (internal link) or other-source headline (external, nofollow).
const row = x => x.own
  ? `<li><a href="${x.url}">${esc(x.title)}</a><span class="src own">${esc(NAME_HI)} · ${ago(x.published)}</span></li>`
  : `<li><a href="${esc(x.url)}" rel="noopener nofollow" target="_blank">${esc(x.title)}</a><span class="src">↗ ${esc(x.source)} · ${ago(x.published)}</span></li>`;
const mixed = (slug, n) => [...articles.filter(a => a.cat.slug === slug), ...headlinesFor(slug)].slice(0, n);
const cityBox = c => {
  const own = articles.filter(a => a.cat.slug === c.slug);
  const items = [...own.slice(1), ...headlinesFor(c.slug)].slice(0, 6);
  return `<section class="citybox"><h3><a href="/category/${c.slug}/">${esc(label(c))}</a></h3>${own[0] ? card(own[0], 'mini') : ''}<ul class="rows">${items.map(row).join('') || '<li class="muted">खबरें जल्द</li>'}</ul><a class="more" href="/category/${c.slug}/">${esc(label(c))} की और खबरें →</a></section>`;
};

function layout({ title, description, path, body, head = '', type = 'website', image, noindex = false }) {
  const url = SITE + path;
  const fullTitle = title ? `${title} | ${NAME_HI}` : `${NAME_HI} – ${S.tagline || ''} | Motihari, Bettiah, Bihar News in Hindi`;
  const own = articles.filter(a => yes(a.breaking)).slice(0, 8);
  const ticker = own.length ? own : feedItems.filter(h => champaranCities.some(c => c.slug === h.section)).slice(0, 8);
  const tick = x => `<li><a href="${esc(x.url)}"${x.own ? '' : ' rel="noopener nofollow" target="_blank"'}>${esc(x.title)}</a></li>`;
  const social = ['facebook', 'x', 'youtube', 'instagram'].filter(k => S[k]).map(k => `<a href="${esc(S[k])}" rel="noopener me">${{ facebook: 'Facebook', x: 'X', youtube: 'YouTube', instagram: 'Instagram' }[k]}</a>`).join('');
  const navLink = c => `<a href="/category/${c.slug}/"${path.startsWith(`/category/${c.slug}/`) ? ' aria-current="page"' : ''}>${esc(label(c))}</a>`;
  return `<!doctype html>
<html lang="${esc(S.language || 'hi')}">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
<meta name="robots" content="${noindex ? 'noindex' : 'index,follow,max-image-preview:large'}">
<meta property="og:site_name" content="${esc(NAME_HI)}"><meta property="og:type" content="${type}">
<meta property="og:title" content="${esc(title || fullTitle)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(image || `${SITE}/og-image.png`)}"><meta property="og:locale" content="hi_IN">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/rss+xml" title="${esc(NAME_HI)}" href="${SITE}/feed.xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;600;700;800&family=Noto+Serif+Devanagari:wght@700&display=swap">
<link rel="stylesheet" href="/styles.css">
${S.ga4Id ? `<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(S.ga4Id)}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${esc(S.ga4Id)}');</script>` : ''}
${head}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<div class="topbar"><div class="wrap"><span>${esc(now.toLocaleDateString('hi-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }))}</span><nav class="social" aria-label="Social">${social}${S.directoryUrl ? `<a href="${esc(S.directoryUrl)}">चम्पारण निर्देशिका</a>` : ''}${S.jobsUrl ? `<a href="${esc(S.jobsUrl)}">नौकरियाँ</a>` : ''}</nav></div></div>
<header class="masthead"><div class="wrap">
<a class="brand" href="/"><span class="brand-mark">${esc(NAME_HI)}</span><span class="brand-sub">${esc(S.tagline || '')}</span></a>
${S.whatsappChannel ? `<a class="wa-cta" href="${esc(S.whatsappChannel)}" rel="noopener">📲 WhatsApp पर खबरें पाएँ</a>` : ''}
</div></header>
<nav class="catnav" aria-label="Sections"><div class="wrap"><a href="/"${path === '/' ? ' aria-current="page"' : ''}>होम</a>${champaranCities.slice(0, 3).map(navLink).join('')}${sections.map(navLink).join('')}</div></nav>
<nav class="citynav" aria-label="शहर चुनें"><div class="wrap"><b>चम्पारण:</b>${champaranCities.map(navLink).join('')}${biharCities.length ? `<b>बिहार:</b>${biharCities.map(navLink).join('')}` : ''}</div></nav>
${ticker.length ? `<div class="breaking"><div class="wrap"><strong>${own.length ? 'ब्रेकिंग' : 'ताज़ा'}</strong><div class="ticker"><ul>${ticker.map(tick).join('')}${ticker.map(x => tick(x).replace('<li>', '<li aria-hidden="true">').replace('<a ', '<a tabindex="-1" ')).join('')}</ul></div></div></div>` : ''}
<main id="main" class="wrap">
${body}
</main>
<footer class="footer"><div class="wrap">
<div><a class="brand-mark small" href="/">${esc(NAME_HI)}</a><p>${esc(S.about || '')}</p>${S.email ? `<p>Email: <a href="mailto:${esc(S.email)}">${esc(S.email)}</a></p>` : ''}${S.phone ? `<p>Phone/WhatsApp: ${esc(S.phone)}</p>` : ''}</div>
<nav aria-label="Cities"><p class="fh">शहर</p>${cities.map(c => `<a href="/category/${c.slug}/">${esc(label(c))}</a>`).join('')}</nav>
<nav aria-label="Sections"><p class="fh">सेक्शन</p>${sections.map(c => `<a href="/category/${c.slug}/">${esc(label(c))}</a>`).join('')}<a href="/about/">हमारे बारे में</a><a href="/feed.xml">RSS</a></nav>
</div><p class="copy wrap">© ${now.getFullYear()} ${esc(NAME)} · "↗" वाली खबरें दूसरी वेबसाइटों की हैं और उन्हीं की साइट पर खुलती हैं।</p></footer>
</body></html>`;
}

const out = (path, html) => { const f = join(DIST, path, /\.(xml|txt|html|json)$/.test(path) ? '' : 'index.html'); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, html); };
rmSync(DIST, { recursive: true, force: true }); mkdirSync(DIST, { recursive: true });
cpSync(join(ROOT, 'static'), DIST, { recursive: true });
writeFileSync(join(DIST, 'CNAME'), new URL(SITE).host + '\n');
const urls = [];
const page = (path, o) => { out(path, layout({ ...o, path })); if (!o.noindex) urls.push([path, o.lastmod || now]); };
const orgLd = { '@context': 'https://schema.org', '@type': 'NewsMediaOrganization', name: NAME, alternateName: NAME_HI, url: SITE + '/', logo: { '@type': 'ImageObject', url: `${SITE}/logo.png` },
  sameAs: ['facebook', 'x', 'youtube', 'instagram'].map(k => S[k]).filter(Boolean), ...(S.email ? { email: S.email } : {}) };

// ---------- home ----------
{
  const lead = articles.find(a => yes(a.featured)) || articles[0];
  const top = articles.filter(a => a !== lead).slice(0, 4);
  const latest = [...articles.slice(0, 5), ...feedItems.filter(h => cities.some(c => c.slug === h.section) || h.section === 'bihar')].slice(0, 12);
  const sectionBlock = c => {
    const own = articles.filter(a => a.cat.slug === c.slug && a !== lead).slice(0, 4);
    const hl = headlinesFor(c.slug).slice(0, own.length ? 6 : 8);
    if (!own.length && !hl.length) return '';
    return `<section class="section"><h2 class="sec-title"><a href="/category/${c.slug}/">${esc(label(c))}</a></h2><div class="sec-body${own.length ? '' : ' only-rows'}">${own.length ? `<div class="grid${Math.min(own.length, 2)}">${own.slice(0, 2).map(a => card(a)).join('')}</div>` : ''}<ul class="rows">${[...own.slice(2), ...hl].map(row).join('')}</ul></div></section>`;
  };
  const body = `<h1 class="sr-only">${esc(NAME_HI)} – ${esc(S.tagline || '')}</h1>
<div class="home-top">
  ${lead ? card(lead, 'lead') : '<p class="empty">Articles टैब में खबरें जोड़ें।</p>'}
  <div class="top-list">${top.map(a => card(a, 'mini')).join('')}</div>
  <aside class="latest"><h2 class="sec-title">ताज़ा खबरें</h2><ol class="rows">${latest.map(row).join('')}</ol></aside>
</div>
<section class="section"><h2 class="sec-title">चम्पारण की खबरें</h2><div class="cityboxes">${champaranCities.map(cityBox).join('')}</div></section>
${biharCities.length ? `<section class="section"><h2 class="sec-title">बिहार के शहर</h2><div class="cityboxes">${biharCities.map(cityBox).join('')}</div></section>` : ''}
${sections.map(sectionBlock).join('')}`;
  page('/', { title: '', description: S.description || `${NAME}: Champaran news`, body,
    head: ld([orgLd, { '@context': 'https://schema.org', '@type': 'WebSite', name: NAME_HI, url: SITE + '/' }]) });
}

// ---------- section / city pages ----------
for (const c of categories) {
  const own = articles.filter(a => a.cat.slug === c.slug), hl = headlinesFor(c.slug).slice(0, 25);
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">होम</a> › ${esc(label(c))}</nav>
<h1 class="page-title">${esc(label(c))} ${c.kind === 'city' ? 'समाचार' : ''} <small>${esc(c.name)} News</small></h1>
${c.description ? `<p class="lede">${esc(c.description)}</p>` : ''}
<div class="article-wrap"><div>${own.length ? `<div class="grid3">${own.map(a => card(a)).join('')}</div>` : ''}
${hl.length ? `<h2 class="sec-title">अन्य स्रोतों से ${esc(label(c))} की खबरें</h2><ul class="rows big">${hl.map(row).join('')}</ul>` : ''}
${!own.length && !hl.length ? '<p class="empty">इस सेक्शन में अभी कोई खबर नहीं है।</p>' : ''}</div>
<aside class="latest"><h2 class="sec-title">ताज़ा खबरें</h2><ol class="rows">${articles.slice(0, 8).map(row).join('')}</ol></aside></div>`;
  page(`/category/${c.slug}/`, { title: `${label(c)} समाचार – ${c.name} News in Hindi`, description: c.description || `${c.name} news — ${NAME}`, body, lastmod: own[0]?.updated,
    head: ld({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: NAME_HI, item: SITE + '/' }, { '@type': 'ListItem', position: 2, name: label(c), item: `${SITE}/category/${c.slug}/` }] }) });
}

// ---------- article pages ----------
for (const a of articles) {
  const related = [...articles.filter(x => x !== a && x.cat.slug === a.cat.slug).slice(0, 4)];
  const more = headlinesFor(a.cat.slug).slice(0, 6);
  const body = `<div class="article-wrap"><article class="article">
<nav class="crumbs" aria-label="Breadcrumb"><a href="/">होम</a> › <a href="/category/${a.cat.slug}/">${esc(label(a.cat))}</a></nav>
<h1>${esc(a.title)}</h1>${a.summary ? `<p class="lede">${esc(a.summary)}</p>` : ''}
<p class="meta">${esc(a.author || NAME_HI)} · <time datetime="${iso(a.published)}">${fmtDate(a.published)}, ${fmtTime(a.published)}</time>${+a.updated > +a.published ? ` · अपडेट <time datetime="${iso(a.updated)}">${fmtDate(a.updated)}</time>` : ''}${a.location ? ` · ${esc(a.location)}` : ''}</p>
${a.image ? `<figure>${img(a)}${a.imageCaption ? `<figcaption>${esc(a.imageCaption)}</figcaption>` : ''}</figure>` : ''}
<div class="body">${renderBody(a.body)}</div>
${a.source ? `<p class="source">स्रोत: ${/^https?:/.test(a.source) ? `<a href="${esc(a.source)}" rel="noopener nofollow">${esc(a.source)}</a>` : esc(a.source)}</p>` : ''}
${a.tags.length ? `<p class="tags">${a.tags.map(t => `<span>#${esc(t)}</span>`).join('')}</p>` : ''}
<p class="share"><a href="https://wa.me/?text=${encodeURIComponent(`${a.title} ${SITE}${a.url}`)}" rel="noopener">WhatsApp पर शेयर करें</a> <a href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(SITE + a.url)}" rel="noopener">Facebook</a> <a href="https://x.com/intent/post?url=${encodeURIComponent(SITE + a.url)}&text=${encodeURIComponent(a.title)}" rel="noopener">X</a></p>
</article>
<aside class="latest"><h2 class="sec-title">ताज़ा खबरें</h2><ol class="rows">${articles.filter(x => x !== a).slice(0, 6).map(row).join('')}</ol>
${more.length ? `<h2 class="sec-title">${esc(label(a.cat))}: अन्य स्रोत</h2><ul class="rows">${more.map(row).join('')}</ul>` : ''}</aside></div>
${related.length ? `<section class="section"><h2 class="sec-title">संबंधित खबरें</h2><div class="grid4">${related.map(x => card(x)).join('')}</div></section>` : ''}`;
  page(a.url, { title: a.title, description: a.summary || a.title, type: 'article', image: a.image || undefined, body, lastmod: a.updated,
    head: `<meta property="article:published_time" content="${iso(a.published)}"><meta property="article:modified_time" content="${iso(a.updated)}"><meta property="article:section" content="${esc(a.cat.name)}">` + ld({
      '@context': 'https://schema.org', '@type': 'NewsArticle', headline: a.title.slice(0, 110), description: a.summary, image: [a.image || `${SITE}/og-image.png`],
      datePublished: iso(a.published), dateModified: iso(a.updated),
      author: a.author ? { '@type': 'Person', name: a.author } : { '@type': 'Organization', name: NAME, url: SITE + '/' },
      publisher: { '@type': 'NewsMediaOrganization', name: NAME, logo: { '@type': 'ImageObject', url: `${SITE}/logo.png` } },
      mainEntityOfPage: SITE + a.url, articleSection: a.cat.name, keywords: a.tags.join(', '), inLanguage: S.language || 'hi' }) });
}

// ---------- about, 404 ----------
page('/about/', { title: 'हमारे बारे में', description: `About ${NAME}`,
  body: `<article class="article"><h1>हमारे बारे में</h1><div class="body">${renderBody(S.aboutLong || S.about || '')}</div>${S.email ? `<p>संपर्क: <a href="mailto:${esc(S.email)}">${esc(S.email)}</a></p>` : ''}
<h2>अन्य स्रोतों की खबरें</h2><p>"↗" चिन्ह वाली खबरें दूसरी समाचार वेबसाइटों की हैं। हम केवल उनका शीर्षक और लिंक दिखाते हैं; पूरी खबर उन्हीं की वेबसाइट पर खुलती है।</p></article>` });
out('/404.html', layout({ title: 'पेज नहीं मिला', path: '/404.html', noindex: true, description: 'Page not found', body: `<div class="article"><h1>पेज नहीं मिला</h1><p><a href="/">होम पेज पर जाएँ</a></p></div>` }));

// ---------- sitemaps, Google News sitemap (last 48h), RSS, robots ----------
out('/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([u, d]) => `<url><loc>${SITE}${u}</loc><lastmod>${iso(d)}</lastmod></url>`).join('\n')}\n</urlset>\n`);
const recent = articles.filter(a => now - a.published < 48 * 3600e3);
out('/news-sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n${recent.map(a => `<url><loc>${SITE}${a.url}</loc><news:news><news:publication><news:name>${esc(NAME)}</news:name><news:language>${esc(S.language || 'hi')}</news:language></news:publication><news:publication_date>${iso(a.published)}</news:publication_date><news:title>${esc(a.title)}</news:title></news:news></url>`).join('\n')}\n</urlset>\n`);
out('/feed.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${esc(NAME_HI)}</title><link>${SITE}/</link><description>${esc(S.description || '')}</description><language>${esc(S.language || 'hi')}</language>\n${articles.slice(0, 30).map(a => `<item><title>${esc(a.title)}</title><link>${SITE}${a.url}</link><guid>${SITE}${a.url}</guid><pubDate>${a.published.toUTCString()}</pubDate><category>${esc(a.cat.name)}</category><description>${esc(a.summary || '')}</description></item>`).join('\n')}\n</channel></rss>\n`);
out('/robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\nSitemap: ${SITE}/news-sitemap.xml\n`);
console.log(`Built ${articles.length} own articles, ${feedItems.length} headlines from ${feeds.length} feeds, ${categories.length} sections (${cities.length} cities), ${urls.length} pages from ${SHEET_ID ? 'Google Sheet' : 'data/*.csv'} → dist/`);
