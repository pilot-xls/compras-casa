'use strict';
// Testes da lógica: node test/test.js
const assert = require('assert');
const L = require('../lib.js');
const S = require('../sync.js');
const { STORES } = require('../catalog.js');
const ids = STORES.map(s => s.id);
let n = 0;
const t = (name, fn) => Promise.resolve().then(fn).then(() => { n++; console.log('ok  ', name); }, e => { console.error('FAIL', name, e); process.exitCode = 1; });

(async () => {
  await t('pesquisa sumol encontra produtos sumol', () => {
    const r = L.search('sumol');
    assert(r.length >= 2 && r.every(p => /sumol/i.test(p.name)));
    assert.strictEqual(L.search('acucar')[0].id, 'acucar');
  });

  await t('preço simulado é determinístico', () => {
    assert.deepStrictEqual(L.simulated('sumol-laranja', 'lidl'), L.simulated('sumol-laranja', 'lidl'));
  });

  await t('preço da família substitui o simulado', () => {
    const s = L.emptyShared();
    L.addPrice(s, 'sumol-laranja', 'lidl', '0,99', true, 'Ana');
    const p = L.pricesFor(s, 'sumol-laranja', ids).find(x => x.store === 'lidl');
    assert.strictEqual(p.price, 0.99); assert.strictEqual(p.source, 'familia'); assert.strictEqual(p.promo, true);
    assert.throws(() => L.addPrice(s, 'x', 'lidl', 'abc'));
  });

  await t('preço antigo (>90 dias) é ignorado', () => {
    const s = L.emptyShared();
    L.addPrice(s, 'x:pao caseiro', 'lidl', 2, false, 'Ana', Date.now() - 100 * 864e5);
    assert.strictEqual(L.pricesFor(s, 'x:pao caseiro', ids).length, 0);
  });

  await t('addItem não duplica e produto livre funciona', () => {
    const s = L.emptyShared();
    const h = L.addHouse(s, 'Casa 1', 'Ana');
    L.addItem(s, h.id, { productId: 'ovos' }, 'Ana');
    L.addItem(s, h.id, { productId: 'ovos', status: 'ha' }, 'Rui');
    L.addItem(s, h.id, { name: 'Pão caseiro' }, 'Rui');
    assert.strictEqual(s.items.length, 2);
    assert.strictEqual(s.items[0].status, 'ha');
    assert.strictEqual(L.keyOf(s.items[1]), 'x:pao caseiro');
  });

  await t('quadro na loja: cada produto vai para a loja mais barata, sem preço à parte', () => {
    const s = L.emptyShared();
    const h = L.addHouse(s, 'Casa', 'Ana');
    const a = L.addItem(s, h.id, { name: 'Produto A' }, 'Ana');
    const b = L.addItem(s, h.id, { name: 'Produto B', status: 'nao' }, 'Ana');
    L.addItem(s, h.id, { name: 'Produto C' }, 'Ana');
    const d = L.addItem(s, h.id, { name: 'Produto D', status: 'ha' }, 'Ana');
    L.addPrice(s, L.keyOf(a), 'continente', 1.00, false, 'Ana');
    L.addPrice(s, L.keyOf(a), 'lidl', 1.50, false, 'Ana');
    L.addPrice(s, L.keyOf(b), 'continente', 3.00, false, 'Ana');
    L.addPrice(s, L.keyOf(b), 'lidl', 2.00, false, 'Ana');
    L.addPrice(s, L.keyOf(d), 'lidl', 0.10, false, 'Ana');
    const q = L.boardByStore(s, h.id, ids);
    assert.deepStrictEqual(q.columns.map(c => [c.store, c.items.map(x => x.item.name), c.total]), [['continente', ['Produto A'], 1], ['lidl', ['Produto B'], 2]]);
    assert.deepStrictEqual(q.unknown.map(x => x.item.name), ['Produto C']);
    assert.strictEqual(L.NEXT_STEP.comprar.to, 'ha');
    assert.strictEqual(L.NEXT_STEP.nao.to, 'comprar');
    assert.strictEqual(L.NEXT_STEP.ha.to, 'nao');
  });

  await t('plano por loja: mais barato aqui fica, resto vai para outra loja', () => {
    const s = L.emptyShared();
    const h = L.addHouse(s, 'Casa', 'Ana');
    const a = L.addItem(s, h.id, { name: 'Produto A' }, 'Ana');
    const b = L.addItem(s, h.id, { name: 'Produto B', status: 'nao' }, 'Ana');
    L.addItem(s, h.id, { name: 'Produto C' }, 'Ana');            // sem preço
    L.addItem(s, h.id, { name: 'Produto D', status: 'ha' }, 'Ana'); // não é para comprar
    L.addPrice(s, L.keyOf(a), 'continente', 1.00, false, 'Ana');
    L.addPrice(s, L.keyOf(a), 'lidl', 1.50, false, 'Ana');
    L.addPrice(s, L.keyOf(b), 'continente', 3.00, false, 'Ana');
    L.addPrice(s, L.keyOf(b), 'lidl', 2.00, false, 'Ana');
    const pc = L.planFor(s, h.id, 'continente', ids);
    assert.deepStrictEqual(pc.buyHere.map(x => x.item.name), ['Produto A']);
    assert.deepStrictEqual(pc.later.map(x => [x.item.name, x.price.store]), [['Produto B', 'lidl']]);
    assert.deepStrictEqual(pc.unknown.map(x => x.item.name), ['Produto C']);
    assert.strictEqual(pc.total, 1);
    // promoção aqui ganha mesmo não sendo a mais barata
    L.addPrice(s, L.keyOf(b), 'continente', 2.50, true, 'Ana');
    assert(L.planFor(s, h.id, 'continente', ids).buyHere.some(x => x.item.name === 'Produto B'));
  });

  await t('merge: última alteração ganha, por registo', () => {
    const a = L.emptyShared(), b = L.emptyShared();
    const h = L.addHouse(a, 'Casa', 'Ana', 1000);
    const it = L.addItem(a, h.id, { name: 'Leite' }, 'Ana', 1000);
    L.mergeInto(b, JSON.parse(L.exportShared(a)));
    const bi = b.items[0];
    bi.status = 'ha'; L.touch(bi, 'Rui', 2000);
    L.addItem(a, h.id, { name: 'Pão' }, 'Ana', 1500);
    assert(L.mergeInto(a, JSON.parse(L.exportShared(b))));
    assert.strictEqual(a.items.find(i => i.id === it.id).status, 'ha');
    assert.strictEqual(a.items.length, 2);
    assert.strictEqual(L.mergeInto(a, JSON.parse(L.exportShared(b))), false);
  });

  await t('sync com GitHub simulado: dois telemóveis convergem, conflito resolve-se', async () => {
    let file = null, sha = 0, conflictOnce = true;
    const fake = async (url, opts) => {
      const ok = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, clone() { return this; }, headers: { get: () => null } });
      if (!opts || !opts.method) {
        if (/\/contents\//.test(url)) return file ? ok({ type: 'file', sha: String(sha), content: S.b64enc(file) }) : ok({}, 404);
        return ok({});
      }
      if (conflictOnce && file) { conflictOnce = false; file = file.replace('"v": 1', '"v": 1 '); sha++; return ok({ message: 'sha mismatch' }, 409); }
      const body = JSON.parse(opts.body);
      if (file && body.sha !== String(sha)) return ok({ message: 'sha' }, 409);
      file = S.b64dec(body.content); sha++;
      return ok({});
    };
    const cfg = { repo: 'a/b', token: 't' };
    const p1 = L.emptyShared(), p2 = L.emptyShared();
    const h = L.addHouse(p1, 'Casa 1', 'Ana');
    L.addItem(p1, h.id, { productId: 'sumol-laranja' }, 'Ana');
    await S.syncOnce(cfg, p1, { fetch: fake });
    const r = await S.syncOnce(cfg, p2, { fetch: fake });
    assert(r.changed); assert.strictEqual(p2.items.length, 1);
    L.addItem(p2, h.id, { productId: 'ovos' }, 'Rui');
    await S.syncOnce(cfg, p2, { fetch: fake }); // apanha um conflito e repete
    await S.syncOnce(cfg, p1, { fetch: fake });
    assert.strictEqual(L.alive(p1.items).length, 2);
  });

  // ---------- preços online ----------
  const P = require('../scripts/parsers.js');
  const fs = require('fs');
  const fx = f => fs.readFileSync(require('path').join(__dirname, 'fixtures', f), 'utf8');

  await t('lê preço do Continente (com promoção)', () => {
    const r = P.parse('continente', fx('continente.html'));
    assert.strictEqual(r.price, 1.29); assert.strictEqual(r.listPrice, 1.75); assert.strictEqual(r.promo, true);
    assert.deepStrictEqual(r.size, { q: 1500, u: 'ml' });
  });

  await t('lê preço do Pingo Doce (produto certo entre vários)', () => {
    const r = P.parse('pingodoce', fx('pingodoce.html'), 'https://www.pingodoce.pt/home/produtos/a/refrigerante-sumol-de-laranja-sumol-1007100.html');
    assert.strictEqual(r.price, 1.29); assert.strictEqual(r.promo, false); assert.deepStrictEqual(r.size, { q: 1500, u: 'ml' });
    assert.strictEqual(P.parse('pingodoce', fx('pingodoce.html'), 'https://x/outro-999999.html'), null);
  });

  await t('lê preço do Auchan (JSON-LD)', () => {
    const r = P.parse('auchan', fx('auchan.html'));
    assert.strictEqual(r.price, 1.29); assert.strictEqual(r.promo, false); assert.deepStrictEqual(r.size, { q: 1500, u: 'ml' });
  });

  await t('tamanhos e candidatos', () => {
    assert.deepStrictEqual(P.parseSize('emb. 6 x 1,5 lt'), { q: 9000, u: 'ml' });
    assert.deepStrictEqual(P.parseSize('emb. 12 rolos'), { q: 12, u: 'un' });
    assert.deepStrictEqual(P.parseSize('Arroz 1 Kg'), { q: 1000, u: 'g' });
    assert(P.sizeMatches({ q: 1000, u: 'ml' }, { q: 1000, u: 'ml' }));
    assert(!P.sizeMatches({ q: 1500, u: 'ml' }, { q: 2000, u: 'ml' }));
    const urls = [
      'https://www.continente.pt/produto/refrigerante-com-gas-laranja-sumol-8771755.html',
      'https://www.continente.pt/produto/refrigerante-com-gas-laranja-zero-sumol-1.html',
      'https://www.continente.pt/produto/leite-uht-meio-gordo-continente-2.html',
      'https://www.continente.pt/produto/leite-uht-meio-gordo-mimosa-3.html'
    ];
    assert.deepStrictEqual(P.candidates(urls, { t: ['sumol', 'laranja'], x: ['zero'] }, ['continente']), [urls[0]]);
    assert.strictEqual(P.candidates(urls, { t: ['leite', 'meio', 'gordo'], x: [] }, ['continente'])[0], urls[2]);
  });

  await t('robots.txt: pesquisa proibida, produto permitido', () => {
    const rules = P.parseRobots('User-agent: *\nDisallow: /pesquisa\nDisallow: /*?q\nUser-agent: GPTBot\nDisallow:\n');
    assert(!P.robotsAllows(rules, 'https://www.continente.pt/pesquisa/?q=sumol'));
    assert(P.robotsAllows(rules, 'https://www.continente.pt/produto/refrigerante-com-gas-laranja-sumol-8771755.html'));
  });

  await t('app: online vs família, vale o mais recente; simulados desligados', () => {
    const s = L.emptyShared();
    L.useSimulated = false;
    const ontem = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    L.online = { atualizado: ontem, produtos: { 'sumol-laranja': { continente: { preco: 1.29, antes: 1.75, promo: true, nome: 'Sumol', em: ontem, url: 'https://x' } } } };
    let p = L.pricesFor(s, 'sumol-laranja', ids);
    assert.strictEqual(p.length, 1); assert.strictEqual(p[0].source, 'online'); assert.strictEqual(p[0].before, 1.75);
    L.addPrice(s, 'sumol-laranja', 'continente', 1.10, false, 'Ana');
    L.addPrice(s, 'sumol-laranja', 'lidl', 0.99, false, 'Ana');
    p = L.pricesFor(s, 'sumol-laranja', ids);
    assert.deepStrictEqual(p.map(x => [x.store, x.source]), [['lidl', 'familia'], ['continente', 'familia']]);
    L.online.produtos['sumol-laranja'].continente.em = '2000-01-01';
    assert(!L.pricesFor(L.emptyShared(), 'sumol-laranja', ids).length, 'preço online antigo é ignorado');
    L.online = null; L.useSimulated = true;
  });

  await t('imagens: lidas das páginas e usadas na app', () => {
    for (const st of ['continente', 'pingodoce', 'auchan']) {
      const r = P.parse(st, fx(st + '.html'), 'https://x/a-1007100.html');
      assert(/^https:\/\//.test(r.img), st);
    }
    L.online = { produtos: { ovos: { pingodoce: { preco: 1, img: 'https://static.pingodoce.pt/a.png' }, auchan: { preco: 1, img: 'javascript:alert(1)' } } } };
    assert.strictEqual(L.imageFor('ovos'), 'https://static.pingodoce.pt/a.png');
    assert.strictEqual(L.imageFor('x:pao caseiro'), null);
    assert.strictEqual(L.imageFor('x:ovos'), 'https://static.pingodoce.pt/a.png', 'escrito à mão usa o produto do catálogo');
    L.online.produtos.ovos.continente = { preco: 1, img: 'https://www.continente.pt/dw/image/v2/X/a.jpg?sw=2000&sh=2000' };
    assert.strictEqual(L.imageFor('ovos'), 'https://www.continente.pt/dw/image/v2/X/a.jpg?sw=160&sh=160&sm=fit');
    assert.strictEqual(L.iconFor('Bebidas'), '🥤');
    L.online = null;
  });

  await t('convite: ida e volta, e rejeita lixo', () => {
    const cfg = { repo: 'pilot-xls/compras-casa-dados', path: 'compras.json', token: 'github_pat_x' };
    const code = L.inviteCode(cfg, S.b64enc);
    assert.deepStrictEqual(L.readInvite(code, S.b64dec), cfg);
    assert.throws(() => L.readInvite('CC1:' + S.b64enc('{"a":1}'), S.b64dec));
    assert.throws(() => L.readInvite('lixo', S.b64dec));
  });

  await t('simulados: só referência, nunca contam no plano nem nos totais', () => {
    const s = L.emptyShared();
    const h = L.addHouse(s, 'Casa', 'Ana');
    L.addItem(s, h.id, { productId: 'arroz-agulha' }, 'Ana');
    L.online = null; L.useSimulated = true;
    const all = L.pricesFor(s, 'arroz-agulha', ids);
    assert(all.length === ids.length && all.every(p => p.ref && p.source === 'simulado'));
    assert.strictEqual(L.pricesFor(s, 'arroz-agulha', ids, undefined, { decide: true }).length, 0);
    const plan = L.planFor(s, h.id, 'lidl', ids);
    assert.strictEqual(plan.unknown.length, 1); assert.strictEqual(plan.buyHere.length, 0);
    assert(L.basketByStore(s, h.id, ids).every(b => b.known === 0));
  });

  await t('estimativa Lidl: precisa de 3 registos, usa a relação mediana', () => {
    const hoje = new Date().toISOString().slice(0, 10);
    const on = (c, p) => ({ continente: { preco: c, em: hoje }, pingodoce: { preco: p, em: hoje } });
    L.online = { produtos: { 'arroz-agulha': on(1.0, 1.2), 'acucar': on(1.0, 1.0), 'sal': on(0.5, 0.5), 'farinha': on(2.0, 2.0), 'oleo': on(2.0, 2.0) } };
    L.useSimulated = false;
    const s = L.emptyShared();
    L.addPrice(s, 'acucar', 'lidl', 0.9, false, 'Ana');   // 0,90
    L.addPrice(s, 'sal', 'lidl', 0.4, false, 'Ana');      // 0,80
    assert.strictEqual(L.estimated(s, 'oleo', 'lidl'), null, 'só 2 registos');
    L.addPrice(s, 'farinha', 'lidl', 1.7, false, 'Ana');  // 0,85
    const e = L.estimated(s, 'oleo', 'lidl');
    assert.strictEqual(e.source, 'estimado'); assert.strictEqual(e.n, 3); assert.strictEqual(e.price, 1.7);
    const p = L.pricesFor(s, 'arroz-agulha', ['lidl'], undefined, { decide: true })[0];
    assert.strictEqual(p.source, 'estimado'); assert.strictEqual(p.price, 0.94); // média 1,10 × 0,85
    assert.strictEqual(L.pricesFor(s, 'acucar', ['lidl'])[0].source, 'familia', 'registo real ganha à estimativa');
    L.online = null;
  });

  await t('histórico: acumula por dia, guarda 90 dias, calcula mínimo e média', () => {
    const { updateHistory } = require('../scripts/precos.js');
    let hist = { 'sal': { lidl: [['2000-01-01', 9, 0]] } };
    const mk = (d, p) => ({ produtos: { sal: { continente: { preco: p, promo: false, em: d } } } });
    hist = updateHistory(hist, mk('2026-11-28', 0.60), '2026-11-28');
    hist = updateHistory(hist, mk('2026-11-29', 0.40), '2026-11-29');
    const out = mk('2026-11-30', 0.50);
    hist = updateHistory(hist, out, '2026-11-30');
    hist = updateHistory(hist, out, '2026-11-30'); // repetir no mesmo dia não duplica
    assert.strictEqual(hist.sal.continente.length, 3);
    assert(!hist.sal.lidl, 'mais de 90 dias sai');
    const e = out.produtos.sal.continente;
    assert.strictEqual(e.min90, 0.4); assert.strictEqual(e.media90, 0.5); assert.strictEqual(e.dias, 3);
  });

  await t('importar checklist: categorias, estados, catálogo e sem duplicados', () => {
    const txt = '# Lista\n```\n🥦 Frutaria e Legumes\n```\n    - [ ] Alhos  \n    - [x] Tomates cherry\n```\n🥚 Frescos, Ovos e Laticínios\n```\n- [x] Ovos\n- [ ] Queijo fatiado (Limiano)\n- [ ] Leite magro\nFarmácia:\n- [x] Xarope\n';
    const rows = L.parseChecklist(txt);
    assert.deepStrictEqual(rows.map(r => [r.cat, r.name, r.status]), [
      ['Frutaria e Legumes', 'Alhos', 'comprar'], ['Frutaria e Legumes', 'Tomates cherry', 'ha'],
      ['Frescos, Ovos e Laticínios', 'Ovos', 'ha'], ['Frescos, Ovos e Laticínios', 'Queijo fatiado (Limiano)', 'comprar'],
      ['Frescos, Ovos e Laticínios', 'Leite magro', 'comprar'], ['Farmácia', 'Xarope', 'ha']]);
    assert.strictEqual(L.matchCatalog('Alhos'), 'alho');
    assert.strictEqual(L.matchCatalog('Tomates cherry'), null, 'sem aproximações');
    assert.strictEqual(L.matchCatalog('Queijo fatiado (Limiano)'), null);
    const s = L.emptyShared();
    const h = L.addHouse(s, 'Casa', 'Ana');
    L.addItem(s, h.id, { productId: 'ovos', status: 'comprar' }, 'Ana');
    L.addItem(s, h.id, { name: 'xarope' }, 'Ana');
    const r = L.importRows(s, h.id, rows, 'Ana');
    assert.strictEqual(r.added.length, 4); assert.deepStrictEqual(r.skipped.map(x => x.name), ['Ovos', 'Xarope']);
    assert.strictEqual(s.items.find(i => i.productId === 'ovos').status, 'comprar', 'existente não é alterado');
    const leite = s.items.find(i => i.name === 'Leite magro');
    assert.strictEqual(leite.productId, 'leite-magro'); assert.strictEqual(leite.cat, 'Frescos, Ovos e Laticínios');
    assert.strictEqual(L.importRows(s, h.id, rows, 'Ana').added.length, 0, 'importar 2x não duplica');
    assert.strictEqual(L.iconFor('Farmácia'), '💊');
    assert.strictEqual(L.iconFor('Frutaria e Legumes', 'Alhos'), '🧄', 'ícone pelo nome');
    assert.strictEqual(L.iconFor('Frutaria e Legumes', 'Batata sopa'), '🥔');
    assert.strictEqual(L.iconFor('Snacks', 'Tablete de chocolate'), '🍫', 'chocolate não é cola');
    for (const [cat, name, ic] of [['Frutaria e Legumes', 'Cebolas / Alho francês', '🧅'], ['Frutaria e Legumes', 'Tomilho', '🌿'], ['Frutaria e Legumes', 'Chia', '🛒'],
      ['Padaria', 'Pãezinhos de leite', '🍞'], ['Conservas', 'Manteiga de amendoim', '🥜'], ['Conservas', 'Feijão manteiga', '🫘'], ['Conservas', 'Massa de pimentão', '🥫'],
      ['Higiene', 'Água oxigenada', '🩹'], ['Bebé', 'Dodots aqua pure', '👶'], ['Limpeza', 'Sal para máquina', '🧽'], ['Cafés e Bebidas', 'Óleo para fritar', '🛒'],
      ['Animais', 'Biscoitos Felix (salmão)', '🐾'], ['Talho', 'Almôndegas', '🥩']]) assert.strictEqual(L.iconFor(cat, name), ic, name);
    assert.strictEqual(L.matchCatalog('Leite inteiro (Leite gordo X)'), 'leite-gordo', 'nota entre parênteses ignorada');
    assert.strictEqual(L.keyOf({ name: 'Arroz basmati' }), 'arroz-basmati', 'itens antigos ligam ao catálogo pelo nome');
    assert.strictEqual(L.keyOf({ name: 'Pão avô' }), 'x:pao avo');
  });

  console.log(`\n${n} testes passaram`);
})();
