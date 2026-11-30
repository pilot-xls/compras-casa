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

  console.log(`\n${n} testes passaram`);
})();
