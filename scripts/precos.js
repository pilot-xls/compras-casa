'use strict';
// Lê os preços atuais das lojas online (Continente, Pingo Doce, Auchan) e grava precos.json.
// Corre 1x por dia numa GitHub Action. Respeita o robots.txt, faz um pedido de cada vez com pausa,
// e só lê páginas de produto (a pesquisa das lojas está proibida a robôs).
//
//   node scripts/precos.js            -> descobre produtos em falta e atualiza preços
//   node scripts/precos.js --so-precos -> só atualiza preços dos produtos já conhecidos
//
// Ficheiros:
//   precos/regras.json  como encontrar cada produto (editável à mão)
//   precos/urls.json    endereço escolhido por produto e loja (cache; "fixo": true impede trocar)
//   precos.json         resultado lido pela app

const fs = require('fs');
const path = require('path');
const P = require('./parsers.js');

const ROOT = path.join(__dirname, '..');
const UA = 'compras-casa/1.0 (lista de compras familiar; 1 leitura por dia; +https://github.com/pilot-xls/compras-casa)';
const DELAY = Number(process.env.PRECOS_DELAY_MS || 1500);
const MAX_CAND = 5;
const REDISCOVER_DAYS = 30;

const STORES = {
  continente: { base: 'https://www.continente.pt', index: '/sitemap_index.xml', isProduct: u => /\/produto\/.+-\d+\.html$/.test(u), own: ['continente'] },
  pingodoce: { base: 'https://www.pingodoce.pt', index: '/home/sitemap_index.xml', isProduct: u => /\/produtos\/.+-\d+\.html$/.test(u), own: ['pingo', 'doce'] },
  auchan: { base: 'https://www.auchan.pt', index: '/sitemap_index.xml', isProduct: u => /\/pt\/.+\/\d+\.html$/.test(u), own: ['auchan', 'polegar'] }
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')); } catch { return d; } };
const writeJson = (f, v) => fs.writeFileSync(path.join(ROOT, f), JSON.stringify(v, null, 1) + '\n');

let last = 0;
async function get(url) {
  const wait = last + DELAY - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-PT,pt;q=0.9' }, redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.text();
}

const robotsCache = {};
async function allowed(store, url) {
  if (!robotsCache[store]) {
    let txt = '';
    try { txt = await get(STORES[store].base + '/robots.txt'); } catch { /* sem robots = permitido */ }
    robotsCache[store] = P.parseRobots(txt);
  }
  return P.robotsAllows(robotsCache[store], url);
}

async function sitemapUrls(store) {
  const s = STORES[store];
  const idx = await get(s.base + s.index);
  const maps = P.xmlLocs(idx).filter(u => /product/i.test(u) || !/(image|category|content|folder|pipeline|Refinements)/i.test(u));
  const out = new Set();
  for (const m of maps) {
    try {
      for (const u of P.xmlLocs(await get(m))) if (s.isProduct(u)) out.add(u);
    } catch (e) { console.warn('sitemap falhou', m, e.message); }
  }
  return Array.from(out);
}

async function discover(store, pid, rule, urls) {
  const cands = P.candidates(urls, rule, STORES[store].own).slice(0, MAX_CAND);
  const ok = [];
  for (const url of cands) {
    if (!(await allowed(store, url))) continue;
    try {
      const r = P.parse(store, await get(url), url);
      if (!r) continue;
      if (P.sizeMatches(rule, r.size)) ok.push(Object.assign({ url }, r));
    } catch (e) { console.warn('  falhou', url, e.message); }
  }
  ok.sort((a, b) => a.price - b.price);
  return ok[0] || null;
}

// Histórico: { produto: { loja: [[data, preço, promo(0/1)], ...] } }, só dias lidos hoje, até 90 dias.
// Junta a cada preço de hoje o mínimo e a média dos últimos 90 dias.
const HIST_DAYS = 90;
function updateHistory(hist, out, hoje) {
  const lim = new Date(Date.parse(hoje) - HIST_DAYS * 864e5).toISOString().slice(0, 10);
  for (const [pid, lojas] of Object.entries(out.produtos)) {
    for (const [store, e] of Object.entries(lojas)) {
      if (e.em !== hoje) continue; // preço antigo mantido: não entra no histórico de hoje
      const h = ((hist[pid] = hist[pid] || {})[store] = (hist[pid][store] || []).filter(x => x[0] !== hoje));
      h.push([hoje, e.preco, e.promo ? 1 : 0]);
    }
  }
  for (const pid of Object.keys(hist)) {
    for (const store of Object.keys(hist[pid])) {
      hist[pid][store] = hist[pid][store].filter(x => x[0] >= lim).sort((a, b) => (a[0] < b[0] ? -1 : 1));
      if (!hist[pid][store].length) delete hist[pid][store];
    }
    if (!Object.keys(hist[pid]).length) delete hist[pid];
  }
  for (const [pid, lojas] of Object.entries(out.produtos)) {
    for (const [store, e] of Object.entries(lojas)) {
      const h = (hist[pid] && hist[pid][store]) || [];
      if (!h.length) continue;
      const v = h.map(x => x[1]);
      e.min90 = Math.min(...v);
      e.media90 = Math.round(v.reduce((a, b) => a + b, 0) / v.length * 100) / 100;
      e.dias = h.length;
    }
  }
  return hist;
}

async function main() {
  const soPrecos = process.argv.includes('--so-precos');
  const regras = readJson('precos/regras.json', {});
  const cache = readJson('precos/urls.json', {});
  const out = { atualizado: new Date().toISOString(), fonte: 'Páginas de produto das lojas online, lidas 1x por dia', lojas: Object.keys(STORES), produtos: {} };
  const now = Date.now();
  const antes = readJson('precos.json', { produtos: {} }).produtos || {};
  const hoje = new Date().toISOString().slice(0, 10);
  const comuns = regras._x_comum || [];

  for (const store of Object.keys(STORES)) {
    console.log(`\n== ${store}`);
    let urls = null;
    for (const [pid, rule0] of Object.entries(regras)) {
      if (pid.startsWith('_') || !rule0) continue;
      const rule = Object.assign({}, rule0, { x: (rule0.x || []).concat(comuns) });
      cache[pid] = cache[pid] || {};
      let entry = cache[pid][store];
      const stale = !entry || (!entry.fixo && now - Date.parse(entry.visto || 0) > REDISCOVER_DAYS * 864e5);
      let data = null;

      if (entry && entry.url) {
        try {
          if (await allowed(store, entry.url)) data = P.parse(store, await get(entry.url), entry.url);
        } catch (e) { console.warn('  falhou', pid, e.message); }
        if (!data && !entry.fixo) entry = null; // página desapareceu: procurar outra
      }

      if (!soPrecos && (!entry || (stale && !entry.fixo))) {
        try { urls = urls || await sitemapUrls(store); } catch (e) { console.warn('sem sitemap', store, e.message); urls = []; }
        const best = await discover(store, pid, rule, urls);
        entry = best ? { url: best.url, nome: best.name, tamanho: best.sizeText, visto: new Date().toISOString() } : { url: null, visto: new Date().toISOString() };
        if (best) data = best;
        cache[pid][store] = entry;
      }

      if (data && entry && entry.url) {
        out.produtos[pid] = out.produtos[pid] || {};
        out.produtos[pid][store] = { preco: data.price, antes: data.listPrice || null, promo: !!data.promo, nome: data.name, tamanho: data.sizeText || '', url: entry.url, img: data.img || null, em: hoje };
        console.log(`  ${pid}: ${data.price} €${data.promo ? ' (promo)' : ''} ${data.name}`);
      } else if (antes[pid] && antes[pid][store] && now - Date.parse(antes[pid][store].em || 0) < 7 * 864e5) {
        out.produtos[pid] = out.produtos[pid] || {};
        out.produtos[pid][store] = antes[pid][store]; // falhou hoje: mantém o último preço (até 7 dias)
        console.log(`  ${pid}: falhou hoje, mantém ${antes[pid][store].preco} € de ${antes[pid][store].em}`);
      } else {
        console.log(`  ${pid}: —`);
      }
    }
    writeJson('precos/urls.json', cache);
  }
  const n = Object.values(out.produtos).reduce((s, x) => s + Object.keys(x).length, 0);
  if (n === 0) { console.error('\nNenhum preço lido (bloqueado ou os sites mudaram). precos.json não foi alterado.'); process.exit(1); }
  const hist = updateHistory(readJson('precos/historico.json', {}), out, hoje);
  writeJson('precos/historico.json', hist);
  writeJson('precos.json', out);
  console.log(`\n${n} preços gravados em precos.json`);
}

module.exports = { updateHistory };
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
