'use strict';
// Lógica pura (sem DOM): estado partilhado, junção de versões, preços e plano por loja.
// Funciona no browser e em Node (testes).
(function (root) {
  const Cat = root.CCCatalog || (typeof require !== 'undefined' ? require('./catalog.js') : null);
  const { STORES, PRODUCTS } = Cat;

  const STATUS = {
    ha: { label: 'Há', cls: 'st-ha' },
    nao: { label: 'Não há', cls: 'st-nao' },
    comprar: { label: 'Comprar', cls: 'st-comprar' }
  };
  const NEEDS = s => s === 'nao' || s === 'comprar';
  const PRICE_MAX_AGE_DAYS = 90;

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const byId = id => PRODUCTS.find(p => p.id === id) || null;

  // ---------- estado partilhado ----------
  // Cada registo tem id + updatedAt; apagar = deleted:true (para a remoção chegar aos outros).
  function emptyShared() {
    return { v: 1, houses: [], items: [], prices: [] };
  }

  function sanitize(s) {
    const out = emptyShared();
    if (!s || typeof s !== 'object') return out;
    for (const k of ['houses', 'items', 'prices']) {
      if (Array.isArray(s[k])) out[k] = s[k].filter(r => r && typeof r.id === 'string' && typeof r.updatedAt === 'number');
    }
    return out;
  }

  // Junta "remote" em "local" (última alteração ganha, registo a registo). Devolve true se o local mudou.
  function mergeInto(local, remote) {
    let changed = false;
    remote = sanitize(remote);
    for (const k of ['houses', 'items', 'prices']) {
      const map = new Map(local[k].map(r => [r.id, r]));
      for (const r of remote[k]) {
        const cur = map.get(r.id);
        if (!cur || r.updatedAt > cur.updatedAt) {
          map.set(r.id, r);
          changed = true;
        }
      }
      local[k] = Array.from(map.values());
    }
    return changed;
  }

  // Remove lápides com mais de 60 dias (já chegaram a todos).
  function prune(state, now) {
    const lim = now - 60 * 864e5;
    for (const k of ['houses', 'items', 'prices']) state[k] = state[k].filter(r => !(r.deleted && r.updatedAt < lim));
    return state;
  }

  function exportShared(state) {
    const s = sanitize(state);
    for (const k of ['houses', 'items', 'prices']) s[k].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return JSON.stringify(s, null, 1);
  }

  const alive = list => list.filter(r => !r.deleted);

  function touch(rec, by, now) {
    rec.updatedAt = Math.max((now || Date.now()), (rec.updatedAt || 0) + 1);
    if (by) rec.by = by;
    return rec;
  }

  // ---------- casas ----------
  function addHouse(state, name, by, now) {
    const h = touch({ id: uid(), name: String(name).trim() || 'Casa' }, by, now);
    state.houses.push(h);
    return h;
  }

  // ---------- produtos da lista ----------
  // key: identificador de preço — id do catálogo, ou "x:" + nome normalizado para produtos livres.
  // Sem produto do catálogo, tenta ligar pelo nome (ex.: itens importados antes de o catálogo ter esse produto).
  const keyOf = item => item.productId || matchCatalog(item.name) || ('x:' + norm(item.name));

  function addItem(state, houseId, data, by, now) {
    const pid = data.productId && byId(data.productId) ? data.productId : null;
    const name = String(data.name || '').trim() || (pid ? byId(pid).name : '');
    if (!name) throw new Error('Falta o nome do produto.');
    const exists = alive(state.items).find(i => i.houseId === houseId && keyOf(i) === (pid || 'x:' + norm(name)));
    if (exists) {
      exists.status = data.status || exists.status;
      touch(exists, by, now);
      return exists;
    }
    const p = pid && byId(pid);
    const it = touch({
      id: uid(), houseId, productId: pid, name,
      cat: data.cat || (p ? p.cat : 'Outros'),
      status: data.status || 'comprar', qty: data.qty || '', note: ''
    }, by, now);
    state.items.push(it);
    return it;
  }

  // ---------- importar lista em texto ----------
  // Formato de checklist (Notas/Markdown): "- [x] Produto" = Há, "- [ ] Produto" = Comprar.
  // Linhas soltas (sem "- [") são categorias; emojis, ``` e ":" final são ignorados.
  const cleanCat = l => l.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}#*`]/gu, '').replace(/:\s*$/, '').replace(/\s+/g, ' ').trim();
  function parseChecklist(text) {
    const rows = [];
    let cat = 'Outros';
    for (const raw of String(text || '').split(/\r?\n/)) {
      const m = /^\s*[-*]\s*\[([ xX])\]\s*(.+?)\s*$/.exec(raw);
      if (m) {
        const name = m[2].replace(/\s+/g, ' ').trim();
        if (name) rows.push({ cat, name, status: m[1] === ' ' ? 'comprar' : 'ha' });
        continue;
      }
      const c = cleanCat(raw);
      if (c && !/^-/.test(raw.trim())) cat = c;
    }
    return rows;
  }

  // Só liga ao catálogo quando o nome é igual (sem acentos/maiúsculas) ao de um produto ou a um sinónimo claro.
  // Nada de aproximações: "Queijo fatiado (Limiano)" não vira "Queijo flamengo".
  const ALIASES = {
    'ovos': 'ovos', 'manteiga': 'manteiga', 'natas': 'natas', 'leite magro': 'leite-magro', 'leite meio gordo': 'leite-meio-gordo', 'leite meio-gordo': 'leite-meio-gordo',
    'polpa de tomate': 'polpa-tomate', 'esparguete': 'massa-esparguete', 'macarrao': 'massa-macarrao', 'arroz carolino': 'arroz-carolino', 'arroz agulha': 'arroz-agulha',
    'alface': 'alface', 'cenouras': 'cenoura', 'cenoura': 'cenoura', 'alhos': 'alho', 'alho': 'alho', 'cebolas': 'cebola', 'cebola': 'cebola', 'tomate': 'tomate', 'tomates': 'tomate',
    'bananas': 'banana', 'banana': 'banana', 'macas': 'maca', 'laranjas': 'laranja', 'limoes': 'limao',
    'lixivia': 'lixivia', 'rolo de cozinha': 'rolo-cozinha', 'champo': 'champo', 'gel de banho': 'gel-banho', 'pasta de dentes': 'pasta-dentes',
    'detergente roupa': 'detergente-roupa', 'detergente de roupa': 'detergente-roupa', 'amaciador': 'amaciador', 'amaciador de roupa': 'amaciador',
    'azeite': 'azeite', 'oleo': 'oleo', 'oleo alimentar': 'oleo', 'vinho tinto': 'vinho-tinto', 'cafe capsulas': 'cafe-capsulas', 'capsulas de cafe': 'cafe-capsulas',
    'cervejas': 'cerveja', 'cerveja': 'cerveja', 'pescada': 'pescada', 'bacalhau': 'bacalhau', 'carne picada': 'carne-picada', 'febras': 'febras',
    'sal': 'sal', 'acucar': 'acucar', 'farinha': 'farinha', 'feijao encarnado': 'feijao-lata', 'grao': 'grao-lata', 'grao de bico': 'grao-lata',
    'esponjas': 'esponjas', 'papel higienico': 'papel-higienico', 'sacos do lixo': 'sacos-lixo', 'fiambre': 'fiambre', 'ketchup': 'ketchup', 'maionese': 'maionese',
    'bolacha maria': 'bolachas-maria', 'cafe moido': 'cafe-moido', 'agua com gas': 'agua-gas', 'coca-cola': 'coca-cola', 'ice tea': 'ice-tea', 'iogurte grego': 'iogurte-grego',
    'arroz basmati': 'arroz-basmati', 'leite gordo': 'leite-gordo', 'leite inteiro': 'leite-gordo', 'cogumelos lata': 'cogumelos-lata', 'cogumelos laminados': 'cogumelos-lata',
    'cervejas sem alcool': 'cerveja-sem-alcool', 'cerveja sem alcool': 'cerveja-sem-alcool', 'batata doce': 'batata-doce', 'batatas doces': 'batata-doce',
    'sal para maquina': 'sal-maquina', 'sal maquina loica': 'sal-maquina', 'batatas': 'batata', 'batata': 'batata'
  };
  function matchCatalog(name) {
    const n = norm(name).replace(/\s+/g, ' ').trim();
    // "Queijo fatiado (Limiano)" → também tenta sem o que está entre parênteses.
    const b = n.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (ALIASES[n]) return ALIASES[n];
    if (ALIASES[b]) return ALIASES[b];
    const p = PRODUCTS.find(x => norm(x.name) === n);
    return p ? p.id : null;
  }

  // Junta à casa, sem duplicar: um produto que já existe (mesmo produto do catálogo ou mesmo nome) fica como está.
  function importRows(state, houseId, rows, by, now) {
    const res = { added: [], skipped: [], linked: 0 };
    const seen = new Set(alive(state.items).filter(i => i.houseId === houseId).flatMap(i => [keyOf(i), 'n:' + norm(i.name)]));
    for (const r of rows) {
      const pid = matchCatalog(r.name);
      const k1 = pid || 'x:' + norm(r.name), k2 = 'n:' + norm(r.name);
      if (seen.has(k1) || seen.has(k2)) { res.skipped.push(r); continue; }
      const it = addItem(state, houseId, { productId: pid, name: r.name, cat: r.cat, status: r.status }, by, now);
      seen.add(k1); seen.add(k2);
      res.added.push(it);
      if (pid) res.linked++;
    }
    return res;
  }

  // ---------- preços ----------
  // Preço SIMULADO, determinístico (mesmo valor em todos os telemóveis).
  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  function simulated(productId, storeId) {
    const p = byId(productId);
    const st = STORES.find(s => s.id === storeId);
    if (!p || !st) return null;
    const h = hash(productId + '|' + storeId);
    const jitter = 0.94 + (h % 1300) / 10000; // 0,94 a 1,07
    let price = p.base * st.factor * jitter;
    const promo = (h >>> 11) % 8 === 0; // ~1 em cada 8
    if (promo) price *= 0.75;
    return { store: storeId, price: Math.round(price * 100) / 100, promo, source: 'simulado' };
  }

  // Último preço registado pela família para (key, loja), se for recente.
  function familyPrice(state, key, storeId, now) {
    const lim = (now || Date.now()) - PRICE_MAX_AGE_DAYS * 864e5;
    let best = null;
    for (const r of state.prices) {
      if (r.deleted || r.key !== key || r.store !== storeId || r.updatedAt < lim) continue;
      if (!best || r.updatedAt >= best.updatedAt) best = r;
    }
    return best ? { store: storeId, price: best.price, promo: !!best.promo, source: 'familia', by: best.by, at: best.updatedAt } : null;
  }

  // Adaptador de preços: junta o que a família registou (real) com o simulado.
  // Para ligar uma fonte real no futuro, basta acrescentar aqui outra origem.
  // Preço lido das lojas online (precos.json, gerado 1x por dia por uma GitHub Action).
  function onlinePrice(pid, storeId, now) {
    const d = api.online && api.online.produtos && api.online.produtos[pid] && api.online.produtos[pid][storeId];
    if (!d || !(d.preco > 0)) return null;
    const at = Date.parse(d.em || (api.online && api.online.atualizado) || 0) || 0;
    if ((now || Date.now()) - at > 14 * 864e5) return null; // demasiado antigo
    return { store: storeId, price: d.preco, promo: !!d.promo, before: d.antes || null, source: 'online', name: d.nome, size: d.tamanho, url: d.url, at,
      min: d.min90 || null, avg: d.media90 || null, days: d.dias || 0 };
  }

  // Média dos preços online (Continente, Pingo Doce, Auchan) de um produto.
  function onlineAvg(pid, now) {
    const d = api.online && api.online.produtos && api.online.produtos[pid];
    if (!d) return null;
    const v = Object.keys(d).map(s => onlinePrice(pid, s, now)).filter(Boolean).map(x => x.price);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  }

  // Estimativa para lojas sem loja online (Lidl, Aldi, …): relação mediana entre os preços que a família
  // registou nessa loja e a média online do mesmo produto. Só existe com pelo menos 3 comparações reais.
  const EST_MIN = 3;
  function storeRatio(state, storeId, now) {
    const latest = new Map();
    const lim = (now || Date.now()) - PRICE_MAX_AGE_DAYS * 864e5;
    for (const r of state.prices) {
      if (r.deleted || r.store !== storeId || r.key.startsWith('x:') || r.updatedAt < lim) continue;
      const cur = latest.get(r.key);
      if (!cur || r.updatedAt >= cur.updatedAt) latest.set(r.key, r);
    }
    const ratios = [];
    for (const [key, r] of latest) {
      const avg = onlineAvg(key, now);
      if (avg) ratios.push(r.price / avg);
    }
    if (ratios.length < EST_MIN) return { ratio: null, n: ratios.length };
    ratios.sort((a, b) => a - b);
    const m = ratios.length >> 1;
    const ratio = ratios.length % 2 ? ratios[m] : (ratios[m - 1] + ratios[m]) / 2;
    return { ratio, n: ratios.length };
  }

  function estimated(state, pid, storeId, now) {
    const avg = onlineAvg(pid, now);
    if (!avg) return null;
    const { ratio, n } = storeRatio(state, storeId, now);
    if (!ratio) return null;
    return { store: storeId, price: Math.round(avg * ratio * 100) / 100, promo: false, source: 'estimado', n, ratio };
  }

  // Adaptador de preços, por loja:
  //   1. o mais recente entre "registado pela família" (real) e "loja online" (real)
  //   2. senão, estimativa (só lojas sem preço online e com >= 3 registos reais da família)
  //   3. senão, simulado (se ligado) — marcado ref:true, só para referência, nunca conta nas contas
  // opts.decide = true devolve só preços que podem decidir onde comprar (sem simulados).
  function pricesFor(state, key, stores, now, opts) {
    const pid = key.startsWith('x:') ? null : key;
    const decide = opts && opts.decide;
    const out = [];
    for (const s of stores) {
      const fam = familyPrice(state, key, s, now);
      const onl = pid ? onlinePrice(pid, s, now) : null;
      let pr = fam && onl ? (fam.at >= onl.at ? fam : onl) : (fam || onl);
      if (!pr && pid) pr = estimated(state, pid, s, now);
      if (!pr && pid && api.useSimulated && !decide) pr = Object.assign(simulated(pid, s) || {}, { ref: true });
      if (pr && pr.price) out.push(pr);
    }
    return out.sort((a, b) => a.price - b.price);
  }

  function addPrice(state, key, storeId, price, promo, by, now) {
    const v = Math.round(Number(String(price).replace(',', '.')) * 100) / 100;
    if (!(v > 0) || v > 10000) throw new Error('Preço inválido.');
    const r = touch({ id: uid(), key, store: storeId, price: v, promo: !!promo }, by, now);
    state.prices.push(r);
    return r;
  }

  // ---------- pesquisa ----------
  function search(q, limit) {
    const n = norm(q);
    if (!n) return [];
    const words = n.split(/\s+/);
    return PRODUCTS
      .map(p => {
        const t = norm(p.name + ' ' + p.cat + ' ' + p.id.replace(/-/g, ' '));
        if (!words.every(w => t.includes(w))) return null;
        return { p, score: norm(p.name).startsWith(n) ? 0 : 1 };
      })
      .filter(Boolean)
      .sort((a, b) => a.score - b.score || a.p.name.localeCompare(b.p.name, 'pt'))
      .slice(0, limit || 30)
      .map(x => x.p);
  }

  // ---------- plano por loja ----------
  // Para a loja "here": compra aqui o que é mais barato aqui (ou empatado até 2%) ou está em promoção aqui.
  // O resto fica para a loja onde é mais barato. Sem preço conhecido: "compra onde houver".
  function planFor(state, houseId, here, stores, now) {
    const need = alive(state.items).filter(i => i.houseId === houseId && NEEDS(i.status));
    const buyHere = [], later = [], unknown = [];
    for (const it of need) {
      const prices = pricesFor(state, keyOf(it), stores, now, { decide: true });
      const mine = prices.find(p => p.store === here);
      if (!prices.length) { unknown.push({ item: it }); continue; }
      const best = prices[0];
      if (mine && (mine.promo || mine.price <= best.price * 1.02)) {
        buyHere.push({ item: it, price: mine, best, saving: prices.length > 1 ? prices[prices.length - 1].price - mine.price : 0 });
      } else {
        later.push({ item: it, price: best, here: mine || null });
      }
    }
    const total = buyHere.reduce((s, x) => s + x.price.price, 0);
    return { buyHere, later, unknown, total: Math.round(total * 100) / 100 };
  }

  // Custo estimado de comprar tudo numa só loja (para o dashboard).
  function basketByStore(state, houseId, stores, now) {
    const need = alive(state.items).filter(i => i.houseId === houseId && NEEDS(i.status));
    return stores.map(s => {
      let total = 0, known = 0;
      for (const it of need) {
        const p = pricesFor(state, keyOf(it), [s], now, { decide: true })[0];
        if (p) { total += p.price; known++; }
      }
      return { store: s, total: Math.round(total * 100) / 100, known, count: need.length };
    });
  }

  // Quadro "na loja": cada produto em falta vai para a coluna da loja onde é mais barato.
  // Sem preço conhecido: coluna à parte ("compra onde houver"). Simulados nunca contam.
  function boardByStore(state, houseId, stores, now) {
    const need = alive(state.items).filter(i => i.houseId === houseId && NEEDS(i.status));
    const cols = new Map(stores.map(s => [s, []]));
    const unknown = [];
    for (const it of need) {
      const best = pricesFor(state, keyOf(it), stores, now, { decide: true })[0];
      if (!best) unknown.push({ item: it });
      else cols.get(best.store).push({ item: it, price: best });
    }
    const columns = stores.map(s => ({ store: s, items: cols.get(s), total: Math.round(cols.get(s).reduce((t, x) => t + x.price.price, 0) * 100) / 100 }))
      .filter(c => c.items.length);
    return { columns, unknown };
  }

  // Passo seguinte mais provável de cada estado (botão único nos cartões).
  const NEXT_STEP = {
    comprar: { to: 'ha', label: 'Comprei ✓' },
    nao: { to: 'comprar', label: 'Comprar' },
    ha: { to: 'nao', label: 'Acabou' }
  };

  // Imagem do produto: a primeira que as lojas online tenham (Continente, Pingo Doce, Auchan).
  // Produto escrito à mão (ex.: "sumol"): usa a imagem do produto do catálogo mais parecido.
  // As imagens das lojas vêm enormes (2000 px): pede uma versão pequena quando a loja o permite.
  const small = u => /\/dw\/image\/v2\//.test(u) ? u.replace(/[?#].*$/, '') + '?sw=160&sh=160&sm=fit' : u;
  function imageFor(key) {
    let pid = key;
    if (String(key).startsWith('x:')) { const m = search(key.slice(2), 1)[0]; pid = m ? m.id : null; }
    const d = pid && api.online && api.online.produtos && api.online.produtos[pid];
    if (!d) return null;
    for (const s of ['continente', 'pingodoce', 'auchan']) if (d[s] && /^https:\/\//.test(d[s].img || '')) return small(d[s].img);
    return null;
  }
  // Ícone de categoria: só quando a categoria não engana (nunca um alimento por outro: nada de cenoura para batata).
  // Categorias mistas de comida ficam com o carrinho neutro 🛒; o nome do produto decide o resto.
  const CAT_ICON = { 'Laticínios': '🥛', 'Padaria': '🍞', 'Mercearia': '🛒', 'Bebidas': '🥤', 'Talho e peixaria': '🛒', 'Congelados': '🧊', 'Frutas e legumes': '🛒', 'Casa e limpeza': '🧽', 'Higiene': '🧴', 'Animais': '🐾', 'Outros': '🛒' };
  // Categorias livres (vindas de listas importadas): ícone por palavra-chave.
  const ICON_WORDS = [[/higiene|beleza|wells/, '🧴'], [/limpeza|drogaria/, '🧽'], [/peix/, '🐟'], [/talho/, '🥩'], [/congelad/, '🧊'], [/especiar|tempero/, '🧂'],
    [/casa|utilidad/, '🏠'], [/bebe|crianc/, '👶'], [/tecnolog|pilhas/, '🔋'], [/animai/, '🐾'], [/farmac/, '💊'], [/conserva|enlatad/, '🥫'], [/padaria/, '🍞'], [/takeaway|refei|rosmaninho/, '🍱']];
  // Categorias em que o nome nunca manda (biscoitos de salmão para gato continuam 🐾).
  const CAT_FIRST = /animai|farmac|tecnolog|pilhas/;
  // Ícone pelo nome, por ordem: o primeiro que bate ganha. Só entra aqui o que o nome justifica claramente.
  const NAME_ICON = [
    // não-alimentares primeiro, para "água oxigenada", "Dodot aqua pure", "pasta de dentes" não caírem em comida
    [/oxigenad|compress|penso|soro fisiolog|ben-?u-?ron|paracetamol|brufen/, '🩹'], [/fralda|dodot|toalhit|resguard/, '👶'], [/escova de dentes|escova dentes|pasta de dentes|fio dental/, '🪥'],
    [/gilete|lamina/, '🪒'], [/sabao|sabonet/, '🧼'], [/champo|gel de banho|desodoriz|protetor solar|creme/, '🧴'], [/luvas/, '🧤'], [/sacos? (do )?lixo/, '🗑️'],
    [/papel (higien|de cozinha)|rolo de cozinha|lencos de papel|guardanap/, '🧻'], [/pilhas/, '🔋'], [/detergente|lixivia|limpa|lava tudo|esponja|amaciador|vanish|mistolin|abrilhant|maquina/, '🧽'],
    // comida
    [/manteiga de amendoim|amendoim|amendoa|avela|caju|nozes/, '🥜'], [/feijao|grao/, '🫘'], [/\bmilho\b/, '🌽'], [/flocos de aveia|cereais|papa\b/, '🥣'],
    [/batata doce/, '🍠'], [/\bbatat|\bpure\b/, '🥔'], [/cebol/, '🧅'], [/\balho/, '🧄'], [/cogumel/, '🍄'], [/tomate/, '🍅'], [/cenour/, '🥕'], [/alface|legumes|couve|espinafre/, '🥬'],
    [/tomilho|salsa|coentro|alecrim|oregao|manjeric/, '🌿'], [/\bfruta\b/, '🧺'],
    [/banana/, '🍌'], [/\bmac(a|as)\b/, '🍎'], [/laranja|tangerin/, '🍊'], [/limao|limoes/, '🍋'], [/\bperas?\b/, '🍐'], [/morango/, '🍓'], [/\buvas?\b/, '🍇'],
    [/hamburg/, '🍔'], [/frango|\bperu\b|pernas? de/, '🍗'], [/salmao|peixe|pescad|bacalhau|atum|douradinh|robalo|dourada|\braia\b|sardinh|petinga/, '🐟'], [/camar|gamba/, '🦐'],
    [/bife|entrecosto|febra|carne|costeleta|lombo/, '🥩'], [/\bovos?\b/, '🥚'],
    [/queij/, '🧀'], [/manteiga\b/, '🧈'], [/pudim/, '🍮'], [/petit gateau|bolo\b/, '🍰'], [/gelado/, '🍨'],
    [/\bpao\b|\bpaes\b|paezinho|tosta|madalen|croissant/, '🍞'], [/barra|chocolat/, '🍫'], [/bolach|biscoit/, '🍪'],
    [/leite|iogurt|natas/, '🥛'], [/pizza/, '🍕'], [/arroz/, '🍚'], [/esparguet|massa de lasanha|massinha|macarr|\bmassa\b(?! de pimentao)/, '🍝'],
    [/cervej/, '🍺'], [/vinho/, '🍷'], [/cafe|descafein|capsul/, '☕'], [/\bcha\b/, '🍵'], [/sumo|compal|sumol|ice tea|\bcola\b/, '🧃'], [/\bagua\b/, '💧'],
    [/azeite/, '🫒'], [/\bmel\b/, '🍯'], [/\bsal\b|\bpimenta\b|paprica|acafrao/, '🧂']];
  const iconFor = (cat, name) => {
    const n = norm(cat || '');
    if (CAT_ICON[cat] && CAT_FIRST.test(n)) return CAT_ICON[cat];
    const catHit = ICON_WORDS.find(([re]) => re.test(n));
    if (catHit && CAT_FIRST.test(n)) return catHit[1];
    const nn = name ? norm(name) : '';
    const byName = nn && NAME_ICON.find(([re]) => re.test(nn));
    if (byName) return byName[1];
    if (CAT_ICON[cat]) return CAT_ICON[cat];
    return catHit ? catHit[1] : '🛒';
  };

  // Código de convite: configuração da partilha em base64 (vai no # do link, não chega a nenhum servidor).
  function inviteCode(cfg, b64) { return 'CC1:' + b64(JSON.stringify({ repo: cfg.repo, path: cfg.path, token: cfg.token })); }
  function readInvite(code, b64d) {
    const c = JSON.parse(b64d(String(code).trim().replace(/^CC1:/, '')));
    if (!c || typeof c.repo !== 'string' || typeof c.token !== 'string' || !c.repo.includes('/')) throw new Error('Convite inválido.');
    return { repo: c.repo, path: c.path || 'compras.json', token: c.token };
  }

  const eur = v => (v == null ? '—' : v.toFixed(2).replace('.', ',') + ' €');

  const api = {
    useSimulated: false,
    online: null,
    STATUS, NEEDS, uid, norm, byId, emptyShared, sanitize, mergeInto, prune, exportShared, alive, touch,
    addHouse, addItem, keyOf, simulated, familyPrice, onlinePrice, onlineAvg, storeRatio, estimated, pricesFor, addPrice, search, planFor, basketByStore, boardByStore, NEXT_STEP, eur, parseChecklist, matchCatalog, importRows, imageFor, iconFor, inviteCode, readInvite
  };
  root.CCLib = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
