'use strict';
// Leitura das páginas de produto e utilidades (sem dependências; testável com ficheiros guardados).

const ACC = { acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327' };
const NAMED = { ordf: 'ª', ordm: 'º', nbsp: ' ', euro: '€', deg: '°', reg: '®', trade: '™', copy: '©', frac12: '½' };
const unesc = s => String(s || '')
  .replace(/&([a-zA-Z])(acute|grave|circ|tilde|uml|cedil);/g, (_, l, a) => (l + ACC[a]).normalize('NFC'))
  .replace(/&(ordf|ordm|nbsp|euro|deg|reg|trade|copy|frac12);/g, (_, n) => NAMED[n])
  .replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
const clean = s => unesc(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const num = v => { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null; };
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function jsonLdProduct(html) {
  const re = /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    try {
      const j = JSON.parse(m[1].trim());
      const list = Array.isArray(j) ? j : (j['@graph'] || [j]);
      const p = list.find(x => x && x['@type'] === 'Product');
      if (p) return p;
    } catch { /* bloco inválido */ }
  }
  return null;
}

function attrJsons(html, name) {
  const re = new RegExp(name + '="([^"]*)"', 'g');
  const out = [];
  let m;
  while ((m = re.exec(html))) { try { out.push(JSON.parse(unesc(m[1]))); } catch { /* ignora */ } }
  return out;
}

const textOf = (html, cls) => {
  const m = new RegExp('class="[^"]*\\b' + cls + '\\b[^"]*"[^>]*>([\\s\\S]*?)</').exec(html);
  return m ? clean(m[1]) : '';
};

function imageOf(html, ld) {
  let img = ld && ld.image;
  if (Array.isArray(img)) img = img[0];
  if (img && typeof img === 'object') img = img.url;
  if (!img) img = (/<meta[^>]*property="og:image"[^>]*content="([^"]+)"/.exec(html) || /<meta[^>]*content="([^"]+)"[^>]*property="og:image"/.exec(html) || [])[1];
  img = unesc(img || '');
  return /^https:\/\//.test(img) ? img : null;
}

// ---------- tamanhos ----------
// "emb. 6 x 1,5 lt" -> { q: 9000, u: 'ml' };  "12 rolos" -> { q: 12, u: 'un' }
function parseSize(text) {
  const t = norm(text).replace(/(\d),(\d)/g, '$1.$2');
  const re = /(?:(\d+)\s*x\s*)?(\d+(?:\.\d+)?)\s*(kg|gr|g|lt|l|cl|ml|un|uni|unid|unidades|rolos|capsulas|doses|saquetas)\b/;
  const m = re.exec(t);
  if (!m) return null;
  const k = m[1] ? Number(m[1]) : 1;
  let q = Number(m[2]);
  let u = m[3];
  if (u === 'kg') { q *= 1000; u = 'g'; } else if (u === 'gr' || u === 'g') u = 'g';
  else if (u === 'lt' || u === 'l') { q *= 1000; u = 'ml'; } else if (u === 'cl') { q *= 10; u = 'ml'; } else if (u === 'ml') u = 'ml';
  else u = 'un';
  return { q: Math.round(q * k), u };
}

function sizeMatches(rule, size) {
  if (!rule.q) return true;
  if (!size || size.u !== rule.u) return false;
  return Math.abs(size.q - rule.q) <= rule.q * 0.12;
}

// ---------- lojas ----------
function parseContinente(html) {
  const d = attrJsons(html, 'data-product-detail-impression')[0];
  const it = d && d.items && d.items[0];
  if (!it || !num(it.price)) return null;
  const sizeText = textOf(html, 'ct-pdp--unit');
  const list = num(it.pre_discount_price);
  return { price: num(it.price), listPrice: list && list > num(it.price) ? list : null, promo: !!(list && list > num(it.price)), name: unesc(it.item_name), sizeText, size: parseSize(sizeText), img: imageOf(html, jsonLdProduct(html)) };
}

function parsePingoDoce(html, url) {
  const sku = (/-(\d+)\.html/.exec(url || '') || [])[1];
  const all = attrJsons(html, 'data-gtm-info').filter(d => d && d.items && d.items[0]);
  const d = all.find(x => String(x.items[0].item_id) === sku) || (sku ? null : all[0]);
  if (!d) return null;
  const it = d.items[0];
  const price = num(it.price);
  if (!price) return null;
  const disc = Number(it.discount) || 0;
  const sizeText = textOf(html, 'product-unit-measure').split('|')[0].trim();
  const ld = jsonLdProduct(html);
  return { price, listPrice: disc > 0 ? num(price + disc) : null, promo: disc > 0, name: unesc(it.item_name), sizeText, size: parseSize(sizeText) || parseSize(ld && ld.description), img: imageOf(html, ld) };
}

function parseAuchan(html) {
  const p = jsonLdProduct(html);
  const offer = p && (Array.isArray(p.offers) ? p.offers[0] : p.offers);
  const price = offer && num(offer.price);
  if (!price) return null;
  const box = (/auc-pdp__price[\s\S]{0,3000}/.exec(html) || [''])[0];
  const strike = /strike-through[^>]*>[\s\S]*?content="([\d.]+)"/.exec(box);
  const list = strike ? num(strike[1]) : null;
  const label = textOf(html, 'auc-pdp__promo-label');
  const name = clean(p.name).toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
  const sizeText = (/(\d+(?:[.,]\d+)?\s*(?:kg|gr|g|lt|l|cl|ml|un|rolos)\b)/i.exec(p.name) || [''])[0];
  return { price, listPrice: list && list > price ? list : null, promo: !!((list && list > price) || label), name, sizeText, size: parseSize(p.name), img: imageOf(html, p) };
}

function parse(store, html, url) {
  if (store === 'continente') return parseContinente(html);
  if (store === 'pingodoce') return parsePingoDoce(html, url);
  if (store === 'auchan') return parseAuchan(html);
  return null;
}

// ---------- sitemaps e candidatos ----------
const xmlLocs = xml => Array.from(String(xml).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g), m => unesc(m[1]));

function slugOf(url) {
  let parts = decodeURIComponent(String(url).split('?')[0]).split('/').filter(Boolean);
  let last = parts.pop().replace(/\.html$/, '');
  if (/^\d+$/.test(last)) last = parts.pop(); // Auchan: .../nome/4020795.html
  return '-' + norm(last).replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '').replace(/-\d{5,}$/, '') + '-';
}

function candidates(urls, rule, own) {
  const has = (slug, w) => slug.includes('-' + w + '-');
  return urls
    .map(u => ({ u, s: slugOf(u) }))
    .filter(c => rule.t.every(w => has(c.s, w)) && !(rule.x || []).some(w => has(c.s, w)))
    .sort((a, b) => {
      const oa = (own || []).some(w => has(a.s, w)) ? 0 : 1;
      const ob = (own || []).some(w => has(b.s, w)) ? 0 : 1;
      return oa - ob || a.s.length - b.s.length;
    })
    .map(c => c.u);
}

// ---------- robots.txt (só o grupo "User-agent: *") ----------
function parseRobots(txt) {
  const rules = [];
  let mine = false, inGroup = false;
  for (const raw of String(txt).split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') { if (!inGroup) mine = false; inGroup = true; if (v === '*') mine = true; continue; }
    inGroup = false;
    if (!mine || !v) continue;
    if (k === 'disallow' || k === 'allow') rules.push({ allow: k === 'allow', len: v.length, re: new RegExp('^' + v.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')) });
  }
  return rules;
}

function robotsAllows(rules, url) {
  const u = new URL(url);
  const p = u.pathname + u.search;
  let best = null;
  for (const r of rules) if (r.re.test(p) && (!best || r.len > best.len || (r.len === best.len && r.allow))) best = r;
  return !best || best.allow;
}

module.exports = { unesc, parse, parseContinente, parsePingoDoce, parseAuchan, parseSize, sizeMatches, xmlLocs, slugOf, candidates, parseRobots, robotsAllows };
