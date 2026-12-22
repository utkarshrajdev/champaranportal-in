# Champaran Portal (champaranportal.in)

Hindi news portal for Champaran and Bihar, laid out like the big Hindi news sites: breaking
ticker, lead story, latest-news column, a box per city (Champaran towns first, then popular
Bihar cities), and national / world / topic sections.

Two kinds of content:
1. **Own articles** (Google Sheet → Articles tab): each becomes its own page with NewsArticle data,
   and goes into `sitemap.xml`, `news-sitemap.xml` (Google News) and `feed.xml`.
2. **Headlines from other sources** (Feeds tab): pulled from RSS (Google News per city/topic by
   default) every build. Only title + source + link to the original are shown (marked "↗",
   `nofollow`), never the article text — copying other outlets' text breaks copyright and
   gets the site removed from Google.

A GitHub Action rebuilds every 30 minutes, so new rows and fresh headlines go live automatically.

## Google Sheet tabs (copy headers from `data/*.csv`)
- **Articles** — Slug, Title, Summary, Body (blank line between paragraphs; `## ` subheading,
  `> ` quote, `**bold**`, `[text](https://link)`), Category (slug), Image, Image Alt, Image Caption,
  Author, Location, Published At (`2026-12-22 09:30` IST; future = scheduled), Updated At, Tags,
  Featured (lead story), Breaking (ticker), Status (published/draft), Source.
- **Categories** — Slug, Name, Name Hindi, Kind (`city` / `region` / `topic`), Order, Description.
  Cities with Order < 20 show under "चम्पारण", 20+ under "बिहार". Add/remove places freely.
- **Feeds** — Name, Section (category slug), URL, Show. Google News search feed format:
  `https://news.google.com/rss/search?q=<place>+when:2d&hl=hi&gl=IN&ceid=IN:hi`
- **Settings** — site name, tagline, about, email, phone, social links, WhatsApp channel, ga4Id.

## Build / deploy
`node build.mjs` (sample data) · `SHEET_ID=<id> node build.mjs` (live sheet) · `npm run preview`.
Own GitHub repo → Settings → Pages → Source: GitHub Actions, custom domain `champaranportal.in`;
Actions variable `SHEET_ID`. GoDaddy DNS: A records `@` → 185.199.108.153, .109.153, .110.153,
.111.153; CNAME `www` → `<github-user>.github.io`.

## Before launch
- Delete sample rows; publish original reporting.
- Fill Settings + About (who runs the site, contact) — required for Google News.
- Search Console: add the domain, submit both sitemaps; then apply in Google News Publisher Center.
