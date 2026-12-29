/* What foodshield.nl answers for each page path, without ever carrying the page itself.

   The site is one file (index.html, about 4 MB) that vercel.json serves for every page path from the CDN cache.
   Until 29 Dec 2026 this middleware fetched that file and streamed it to every visitor with a rewritten head. That sent
   4 MB in and 4 MB out as Fast Origin Transfer per view and used up the monthly 10 GB. So: NEVER fetch or return
   index.html here (tests/test_middleware.cjs fails if it does). Four answers, all small:
   - a page path: step aside, plus a Link header with the page's canonical address. updatePageTitle() sets the title,
     description and canonical in the browser.
   - a link-preview scraper (PREVIEW_BOT; they do not run JS, and LinkedIn refuses pages over 3 MB): only a head, built
     from seo.json, the same table TAB_SEO is generated from (scripts/build_seo.py).
   - a reader of an AI search engine or assistant (AI_BOT; they do not run JS either, so index.html would look the same at
     every address): the page as text, with today's facts from data/page_facts.json (scripts/build_page_facts.py), the
     links and structured data. Google and Bing run the page and get the page itself.
   - an unknown address: a short page that says so, with status 404.

   The path rules mirror pathState()/buildPath()/countrySlug() in index.html. */
import seo from './seo.json';
import facts from './data/page_facts.json';

export const config = {
  // Page paths only: no data/, js/, img/, api/, Vercel internals, the privacy page or anything with a dot.
  matcher: ['/((?!privacy/?$|api/|data/|js/|img/|_vercel/|\\.well-known/)[^.]*)'],
};

const SITE = seo.site;
const TAB_SLUG = { country: 'countryflows', score: 'rankings', forecast: 'outlook' };
const ENSO_SLUG = { ensorain: 'rain', ensoharvest: 'harvests', ensowater: 'shipping', ensomoney: 'prices', ensolive: 'reported', ensomech: 'mechanism' };
const SLUG_TAB = Object.fromEntries(Object.entries(TAB_SLUG).map(([k, v]) => [v, k]));
const SLUG_ENSO = Object.fromEntries(Object.entries(ENSO_SLUG).map(([k, v]) => [v, k]));
const ENSO_TABS = new Set(['elnino', ...Object.keys(ENSO_SLUG)]);
const TAB_HOST_ALIAS = { trade: 'country' };
// The names index.html also accepts (its TAB_ALIAS); tests/test_middleware.cjs keeps the two equal.
export const TAB_ALIAS = { map: 'global', satellite: 'global', earlywarning: 'warning', 'early-warning': 'warning', ew: 'warning', alerts: 'warning', sources: 'livedata', rankings: 'score', ranking: 'score' };

function slugify(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
const SLUG_INDEX = {};
for (const [iso, name] of Object.entries(seo.countries)) {
  const k = slugify(name);
  if (k) SLUG_INDEX[k] = k in SLUG_INDEX ? null : iso;
}
const countrySlug = (iso) => {
  const k = slugify(seo.countries[iso]);
  return k && SLUG_INDEX[k] === iso ? k : iso.toLowerCase();
};
const countryFromSlug = (seg) => SLUG_INDEX[seg] || (/^(us-)?[a-z]{2,3}$/.test(seg) ? seg.toUpperCase() : null);

function readState(url) {
  const segs = url.pathname.split('/').filter(Boolean);
  let a = '', b = '';
  try { a = decodeURIComponent(segs[0] || '').toLowerCase(); b = decodeURIComponent(segs[1] || '').toLowerCase(); } catch (e) { /* bad escape: no path state */ }
  const ps = {};
  if (a && /^[a-z0-9-]+$/.test(a)) {
    ps.tab = SLUG_TAB[a] || a;
    if (b) {
      if (ps.tab === 'elnino') ps.tab = SLUG_ENSO[b] || 'elnino';
      else if (ps.tab === 'country') ps.country = countryFromSlug(b);
      else if (ps.tab === 'commodities' && /^[a-z0-9_-]+$/.test(b)) ps.commodity = b;
    }
  }
  const q = url.searchParams;
  const country = (q.get('country') || ps.country || '').toUpperCase();
  return {
    tab: (q.get('tab') || '').toLowerCase() || ps.tab || null,
    country: /^(US-)?[A-Z]{2,3}$/.test(country) ? country : null,
    commodity: (q.get('commodity') || ps.commodity || '').toLowerCase() || null,
  };
}

function buildPath(st) {
  const tab = TAB_HOST_ALIAS[st.tab] || st.tab;
  const q = new URLSearchParams();
  let path = '/';
  if (tab && tab !== 'global') {
    path = ENSO_TABS.has(tab) ? '/elnino' + (tab !== 'elnino' ? '/' + ENSO_SLUG[tab] : '') : '/' + (TAB_SLUG[tab] || tab);
  }
  if (st.country) { if (tab === 'country') path += '/' + countrySlug(st.country); else q.set('country', st.country); }
  if (st.commodity) { if (tab === 'commodities' && !st.country) path += '/' + st.commodity; else q.set('commodity', st.commodity); }
  const qs = q.toString();
  return path + (qs ? '?' + qs : '');
}

function tabEntry(tab) {
  const t = seo.tabs[tab];
  return t && t.same_as ? seo.tabs[t.same_as] : t;
}

export function headFor(url) {
  const s = readState(url);
  s.tab = TAB_ALIAS[s.tab] || s.tab;
  if (s.tab && !seo.tabs[s.tab]) s.tab = null;           // unknown path: the home page
  const t = tabEntry(s.tab || 'global');
  let title = t.title, description = t.description;
  const image = seo.images[t.image || 'default'];
  const name = s.country && seo.countries[s.country];
  if (s.country && !name) s.country = null;
  if (name) {
    title = seo.country.title.replace('{name}', name);
    description = seo.country.description.replace('{name}', name);
  }
  if (s.commodity) {
    const key = s.commodity.replace(/[\s_-]+/g, '');
    const hit = Object.entries(seo.commodities).find(([dk, nm]) => dk.replace(/[\s_-]+/g, '') === key || nm.toLowerCase().replace(/[\s_-]+/g, '') === key);
    if (!hit) s.commodity = null;
    else if (name) title = hit[1] + ' · ' + title;
    else {
      title = seo.commodity.title.replace('{name}', hit[1]);
      description = seo.commodity.description.replace('{name}', hit[1]);
    }
  }
  return { title, description, url: SITE + buildPath(s), image: { ...image, url: SITE + image.url }, state: s };
}

const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* The whole answer for a reader that does not run JS: the head, then `body`. */
export function headPage(h, body, ld) {
  const tag = (attr, key, val) => `<meta ${attr}="${key}" content="${esc(val)}">`;
  const og = { 'og:type': 'website', 'og:site_name': 'FoodShield', 'og:title': h.title, 'og:description': h.description, 'og:url': h.url,
    'og:image': h.image.url, 'og:image:width': h.image.width, 'og:image:height': h.image.height, 'og:image:alt': h.image.alt };
  const tw = { description: h.description, 'twitter:card': 'summary_large_image', 'twitter:title': h.title, 'twitter:description': h.description, 'twitter:image': h.image.url, 'twitter:image:alt': h.image.alt };
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8">\n<title>${esc(h.title)}</title>\n<link rel="canonical" href="${esc(h.url)}">\n`
    + [...Object.entries(og).map(([k, v]) => tag('property', k, v)), ...Object.entries(tw).map(([k, v]) => tag('name', k, v))].join('\n')
    + (ld ? `\n<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>` : '')
    + `\n</head><body><h1>${esc(h.title.replace(/ · FoodShield$/, ''))}</h1><p>${esc(h.description)}</p>${body || ''}</body></html>\n`;
}

/* A page as text. A fact that is missing in the file is left out; nothing is filled in. */
export function textPage(h) {
  const f = facts.data, s = h.state, list = (a) => '<ul>' + a.map((x) => `<li>${x}</li>`).join('') + '</ul>';
  const key = s.commodity && Object.keys(seo.commodities).find((k) => k.replace(/[\s_-]+/g, '') === s.commodity.replace(/[\s_-]+/g, '') || seo.commodities[k].toLowerCase().replace(/[\s_-]+/g, '') === s.commodity.replace(/[\s_-]+/g, ''));
  const now = (s.country ? f.country[s.country] : key ? f.commodity[key] : ENSO_TABS.has(s.tab) ? f.elnino : !s.tab || s.tab === 'global' || s.tab === 'warning' ? f.home : null) || [];
  const link = (path, name) => `<a href="${esc(SITE + path)}">${esc(name)}</a>`;
  const pages = Object.values(seo.tabs).filter((t) => t.title).map((t) => link(t.path, t.title.replace(/ · FoodShield$/, '')) + ': ' + esc(t.description));
  const more = !s.country && s.tab === 'country' ? Object.keys(f.country).map((i) => link('/countryflows/' + countrySlug(i), seo.countries[i] || i))
    : !key && s.tab === 'commodities' ? Object.keys(f.commodity).map((k) => link('/commodities/' + k, seo.commodities[k])) : [];
  const levels = 'Levels: Early sign, Raised risk, Warning, Alert. A poor harvest is one more than 10% below normal. The levels follow written rules, are modelled and are not a forecast of famine.';
  const body = (now.length ? `<h2>Now</h2>${list(now.map(esc))}<p>${esc(levels)}</p>` : '') + (more.length ? `<h2>Pages</h2>${list(more)}` : '')
    + `<h2>All of FoodShield</h2>${list(pages)}<h2>Data and method</h2>${list([link('/data/page_facts.json', 'Facts per page (JSON)'), link('/data/crop_signals.json', 'Crop levels per growing region (JSON)'), link('/methodology', 'How the score and the levels work'), link('/llms.txt', 'Guide for AI readers'), link('/privacy', 'Privacy')])}`
    + '<p>FoodShield, built by Fedde Vreeken. The page itself is an interactive map and needs JavaScript. FoodShield figures: CC BY 4.0; source data keeps its own licence.</p>';
  const org = { '@type': 'Organization', name: 'FoodShield', url: SITE + '/', logo: SITE + '/img/icon-512.png' };
  const ld = { '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage', '@id': h.url, url: h.url, name: h.title, description: h.description, inLanguage: 'en', ...(now.length ? { dateModified: f.as_of } : {}), publisher: org, isPartOf: { '@type': 'WebSite', name: 'FoodShield', url: SITE + '/' } },
    ...(h.url === SITE + '/' ? [] : [{ '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'FoodShield', item: SITE + '/' }, { '@type': 'ListItem', position: 2, name: h.title.replace(/ · FoodShield$/, ''), item: h.url }] }])] };
  return headPage(h, body, ld);
}

const LOST = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Page not found · FoodShield</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f0f12;color:#f2f0ea;font:16px/1.5 Geist,"Helvetica Neue",sans-serif}main{max-width:420px;padding:32px}p.b{display:flex;align-items:center;gap:12px;margin:0 0 24px;font-size:20px;font-weight:600}svg{width:24px;height:24px;color:#8fa9c9}h1{margin:0 0 8px;font-size:28px;line-height:1.2}p{margin:0 0 24px;color:#b4b4b8}p.b{color:inherit}a{display:inline-block;padding:12px 24px;border-radius:4px;background:#8fa9c9;color:#0b0b0d;font-weight:600;text-decoration:none}</style></head>
<body><main><p class="b"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.5 4 5v6c0 5 3.5 8.5 8 10.5 4.5-2 8-5.5 8-10.5V5l-8-2.5z"/><path d="M9 12.2l2 2 4-4.4"/></svg>FoodShield</p><h1>This page does not exist</h1><p>The address may have a typing error, or the page has moved.</p><a href="/">Open map</a></main></body></html>
`;

export const PREVIEW_BOT = /LinkedInBot|facebookexternalhit|Facebot|Twitterbot|Slackbot|WhatsApp|Discordbot|TelegramBot|SkypeUriPreview|redditbot|Pinterestbot|Embedly|Iframely/i;
export const AI_BOT = /GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-User|Claude-SearchBot|PerplexityBot|Perplexity-User|CCBot|Amazonbot|meta-externalagent|meta-externalfetcher|DuckAssistBot|MistralAI-User|cohere-ai|YouBot|Bytespider/i;

/* A path whose first segment is not a tab gets status 404, so crawlers do not index typos as copies of the home page. */
export function knownPath(url) {
  const seg = url.pathname.split('/').filter(Boolean)[0];
  if (!seg) return true;
  let a;
  try { a = decodeURIComponent(seg).toLowerCase(); } catch (e) { return false; }
  return !!seo.tabs[SLUG_TAB[a] || TAB_ALIAS[a] || a];
}

export default function middleware(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return;
  const url = new URL(request.url), html = { 'content-type': 'text/html; charset=utf-8', vary: 'User-Agent' };
  const send = (body, status) => new Response(request.method === 'HEAD' ? null : body, { status, headers: html });
  if (!knownPath(url)) return send(LOST, 404);
  const h = headFor(url);
  const ua = request.headers.get('user-agent') || '';
  if (PREVIEW_BOT.test(ua)) return send(headPage(h), 200);
  if (AI_BOT.test(ua)) return send(textPage(h), 200);
  /* What next() of @vercel/functions returns: go on to the static file, with this header added. */
  return new Response(null, { headers: { 'x-middleware-next': '1', link: `<${encodeURI(decodeURI(h.url))}>; rel="canonical"` } });
}
