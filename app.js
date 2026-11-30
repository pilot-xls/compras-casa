'use strict';
(function () {
  const L = window.CCLib, S = window.CCSync, { STORES, CATEGORIES } = window.CCCatalog;

  const KEY = 'compras.shared.v1', LKEY = 'compras.local.v1', SKEY = 'compras.sync.v1', OKEY = 'compras.online.v1';
  const ONLINE_URLS = ['https://raw.githubusercontent.com/pilot-xls/compras-casa/main/precos.json', 'precos.json'];

  // ---------- estado ----------
  let shared = L.emptyShared();
  let local = { v: 2, user: '', house: null, stores: STORES.map(s => s.id), simulated: false, filter: 'todos', mode: 'casa', col: 'comprar', scol: null };
  let syncCfg = null;
  let syncInfo = { status: 'off', lastOk: null, error: null };
  let syncing = false, again = false, pushTimer = null;

  function load() {
    try { shared = L.sanitize(JSON.parse(localStorage.getItem(KEY))); } catch { shared = L.emptyShared(); }
    try { local = Object.assign(local, JSON.parse(localStorage.getItem(LKEY)) || {}); } catch { /* usa omissão */ }
    try { syncCfg = JSON.parse(localStorage.getItem(SKEY)); } catch { syncCfg = null; }
    if (!syncCfg || !syncCfg.token || !syncCfg.repo) syncCfg = null;
    syncInfo.status = syncCfg ? 'idle' : 'off';
    if (!local.v || local.v < 2) { local.v = 2; local.simulated = false; } // preços reais chegaram: simulados desligados
    L.useSimulated = !!local.simulated;
    try { L.online = JSON.parse(localStorage.getItem(OKEY)); } catch { L.online = null; }
  }

  // ---------- preços online (precos.json) ----------
  async function loadOnline(force) {
    const age = L.online && L.online._lido ? Date.now() - L.online._lido : Infinity;
    const semImagens = L.online && L.online.produtos && !Object.values(L.online.produtos).some(v => Object.values(v).some(x => x && x.img));
    if (!force && !semImagens && age < 10 * 60e3) return; // ficheiro pequeno: volta a ler ao abrir (no máximo 1x a cada 10 min)
    for (const u of ONLINE_URLS) {
      try {
        const r = await fetch(u + '?t=' + Math.floor(Date.now() / 600e3), { cache: 'no-store' });
        if (!r.ok) continue;
        const d = await r.json();
        if (!d || !d.produtos) continue;
        d._lido = Date.now();
        L.online = d;
        localStorage.setItem(OKEY, JSON.stringify(d));
        render();
        return;
      } catch { /* tenta o seguinte */ }
    }
  }
  function saveLocal() { localStorage.setItem(LKEY, JSON.stringify(local)); }
  function saveShared() {
    localStorage.setItem(KEY, JSON.stringify(shared));
    schedulePush(1500);
  }

  const houses = () => L.alive(shared.houses).sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  function currentHouse() {
    const hs = houses();
    return hs.find(h => h.id === local.house) || hs[0] || null;
  }
  const stores = () => STORES.filter(s => local.stores.includes(s.id));
  const storeIds = () => stores().map(s => s.id);
  const storeName = id => (STORES.find(s => s.id === id) || { name: id }).name;
  const me = () => local.user || 'Alguém';

  // ---------- sincronização ----------
  function schedulePush(ms) {
    if (!syncCfg) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(runSync, ms);
  }

  async function runSync() {
    if (!syncCfg) return;
    if (syncing) { again = true; return; }
    syncing = true;
    syncInfo.status = 'syncing';
    paintSync();
    try {
      const r = await S.syncOnce(syncCfg, shared, { by: local.user });
      localStorage.setItem(KEY, JSON.stringify(shared));
      syncInfo = { status: 'ok', lastOk: Date.now(), error: null };
      if (r.changed) render();
    } catch (e) {
      syncInfo = { status: 'error', lastOk: syncInfo.lastOk, error: e.message };
    } finally {
      syncing = false;
      paintSync();
      if (again) { again = false; schedulePush(500); }
    }
  }

  // Vai buscar alterações dos outros a cada 20 s enquanto a app está aberta.
  setInterval(() => { if (syncCfg && document.visibilityState === 'visible') runSync(); }, 20000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') runSync(); });
  window.addEventListener('online', () => runSync());

  // ---------- utilidades de interface ----------
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ago = t => {
    if (!t) return '';
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'agora';
    if (m < 60) return `há ${m} min`;
    const h = Math.round(m / 60);
    if (h < 24) return `há ${h} h`;
    return `há ${Math.round(h / 24)} d`;
  };
  function toast(msg, undo) {
    const t = $('#toast');
    t.textContent = msg;
    if (undo) {
      const b = document.createElement('button');
      b.textContent = 'Desfazer';
      b.onclick = () => { t.classList.add('hidden'); undo(); };
      t.appendChild(b);
    }
    t.classList.toggle('undo', !!undo);
    t.classList.remove('hidden');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.add('hidden'), undo ? 4000 : 2200);
  }
  function modal(html, onMount) {
    const m = $('#modal');
    m.innerHTML = '<div class="box">' + html + '</div>';
    m.classList.remove('hidden');
    m.onclick = e => { if (e.target === m || e.target.closest('[data-close]')) closeModal(); };
    if (onMount) onMount(m);
  }
  function closeModal() { $('#modal').classList.add('hidden'); $('#modal').innerHTML = ''; }
  const storeChip = id => {
    const s = STORES.find(x => x.id === id);
    return `<span class="store" style="--sc:${s ? s.color : '#888'}">${esc(storeName(id))}</span>`;
  };
  const SRC = {
    simulado: '<span class="sim" title="Preço simulado, não é real. Não conta para escolher a loja.">sim.</span>',
    estimado: '<span class="est" title="Estimativa a partir dos preços que a família registou nesta loja">estim.</span>',
    familia: '<span class="real" title="Registado pela família">✓</span>',
    online: '<span class="onl" title="Preço da loja online">online</span>'
  };
  const priceTag = p => `${p.before ? `<s class="muted">${L.eur(p.before)}</s> ` : ''}${L.eur(p.price)}${p.promo ? ' <span class="promo">promo</span>' : ''} ${SRC[p.source] || ''}`;
  // Linha extra com o histórico (online) ou a base da estimativa.
  const priceNote = p => {
    if (p.source === 'online' && p.days >= 2) {
      const good = p.avg && p.price <= p.avg * 0.95;
      return `<span class="hist${good ? ' good' : ''}">${good ? '👍 abaixo da média · ' : ''}mín. ${L.eur(p.min)} · média ${L.eur(p.avg)} (${p.days} dias)</span>`;
    }
    if (p.source === 'estimado') return `<span class="hist">estimado com ${p.n} preços registados aqui (${Math.round((p.ratio - 1) * 100)}% vs. online)</span>`;
    if (p.ref) return '<span class="hist">simulado · só referência</span>';
    return '';
  };
  const priceLine = (p, extra) => `<div class="row line${extra || ''}${p.ref ? ' ref' : ''}"><span class="grow">${storeChip(p.store)}${p.source === 'online' && p.name && /^https:\/\//.test(p.url || '') ? `<br><a class="pname" href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.name)}${p.size ? ' · ' + esc(p.size) : ''}</a>` : ''}${priceNote(p) ? '<br>' + priceNote(p) : ''}</span><span class="pr">${priceTag(p)}</span></div>`;

  const thumb = (key, cat, name) => {
    const img = L.imageFor(key);
    return img ? `<img class="thumb" src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-ic="${L.iconFor(cat, name)}">`
      : `<span class="thumb ic">${L.iconFor(cat, name)}</span>`;
  };

  // Imagem que não carrega: troca pelo ícone da categoria.
  document.addEventListener('error', e => {
    const t = e.target;
    if (t && t.tagName === 'IMG' && (t.classList.contains('thumb') || t.classList.contains('pic'))) {
      const sp = document.createElement('span');
      sp.className = (t.classList.contains('pic') ? 'pic' : 'thumb') + ' ic'; sp.textContent = t.dataset.ic || '🛒';
      t.replaceWith(sp);
    }
  }, true);

  // ---------- topo e navegação ----------
  function paintTop() {
    const h = currentHouse();
    const hs = houses();
    $('#top').innerHTML =
      `<span class="logo">🛒</span>` +
      (hs.length
        ? `<select id="house" aria-label="Casa">${hs.map(x => `<option value="${esc(x.id)}"${h && x.id === h.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`
        : '<span class="grow">Compras</span>') +
      `<span class="grow"></span><button id="syncdot" class="sync" title="Sincronização"></button>`;
    const sel = $('#house');
    if (sel) sel.onchange = () => { local.house = sel.value; saveLocal(); render(); };
    $('#syncdot').onclick = () => { if (syncCfg) runSync(); else go('#/definicoes'); };
    paintSync();
  }
  function paintSync() {
    const d = $('#syncdot');
    if (!d) return;
    const map = { off: ['○', 'Sem partilha (só neste telemóvel)'], idle: ['●', 'Ligado'], syncing: ['↻', 'A sincronizar…'], ok: ['●', 'Sincronizado ' + ago(syncInfo.lastOk)], error: ['!', syncInfo.error || 'Erro'] };
    const [ic, tip] = map[syncInfo.status] || map.off;
    d.textContent = ic;
    d.title = tip;
    d.className = 'sync s-' + syncInfo.status;
  }
  function paintNav(route) {
    const items = [['#/', '🏠', 'Painel'], ['#/lista', '▦', 'Quadro'], ['#/pesquisa', '🔍', 'Pesquisar'], ['#/definicoes', '⚙️', 'Definições']];
    $('#nav').innerHTML = items.map(([h, i, t]) => `<a href="${h}" class="${route === h || (h !== '#/' && route.startsWith(h)) ? 'on' : ''}"><span>${i}</span>${t}</a>`).join('');
  }
  const go = h => { location.hash = h; };

  // ---------- vistas ----------
  function viewNoHouse() {
    return `<div class="card hero"><h2>Bem-vindo 👋</h2>
      <p><b>Recebeste um convite da família?</b> Abre o link do convite, ou cola-o aqui.</p>
      <div class="row"><input type="text" id="wi" placeholder="Link ou código do convite" autocomplete="off"><button class="primary" id="wib">Entrar</button></div>
      <button class="big" id="wip">📋 Colar convite copiado</button>
      <h3>Ou começa uma lista nova</h3>
      <label class="f">Nome da casa</label><input type="text" id="wh" placeholder="Ex.: Casa Lisboa" maxlength="40">
      <button class="primary big" id="whb">Criar casa</button></div>`;
  }
  function bindNoHouse() {
    const b = $('#whb');
    if (!b) return;
    $('#wib').onclick = () => joinInvite($('#wi').value);
    $('#wip').onclick = async () => {
      try { joinInvite(await navigator.clipboard.readText()); }
      catch { toast('Não consegui ler. Cola o convite na caixa acima.'); }
    };
    b.onclick = () => {
      const n = $('#wh').value.trim();
      if (!n) return toast('Escreve um nome.');
      const h = L.addHouse(shared, n, me());
      local.house = h.id; saveLocal(); saveShared(); render();
    };
  }

  // ---------- quadro (Painel e Quadro) ----------
  const COLS = ['comprar', 'nao', 'ha'];
  const SHORT = { continente: 'Continente', pingodoce: 'P. Doce', auchan: 'Auchan', lidl: 'Lidl', aldi: 'Aldi', mercadona: 'Mercadona', intermarche: 'Intermarché' };
  const houseItems = h => L.alive(shared.items).filter(i => i.houseId === h.id);
  const bestPrice = i => L.pricesFor(shared, L.keyOf(i), storeIds(), undefined, { decide: true })[0] || null;
  const SRCTXT = { online: 'online', familia: '✓', estimado: 'estim.' };

  const pic = i => {
    const img = L.imageFor(L.keyOf(i));
    return img ? `<img class="pic" src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-ic="${L.iconFor(i.cat, i.name)}">`
      : `<span class="pic ic">${L.iconFor(i.cat, i.name)}</span>`;
  };

  // Mosaico de prateleira: foto, nome, etiqueta (estado + preço) e um botão com o passo seguinte.
  // Na loja o botão é sempre "No carrinho" (passa a Há).
  function tile(i, inStore, price) {
    const p = price === undefined ? bestPrice(i) : price;
    const step = inStore ? { to: 'ha', label: '✓ No carrinho' } : L.NEXT_STEP[i.status];
    return `<div class="tile ${L.STATUS[i.status].cls}${i.id === tile.flash ? ' flash' : ''}" data-id="${esc(i.id)}">
      <button class="tpic" data-edit aria-label="Detalhes de ${esc(i.name)}">${pic(i)}</button>
      <button class="tname" data-edit>${esc(i.name)}<span>${esc(i.qty || '')}${i.note ? (i.qty ? ' · ' : '') + esc(i.note) : ''}</span></button>
      <div class="shelf"><span class="tag">${L.STATUS[i.status].label}</span><span class="tp">${p ? `${L.eur(p.price)}${p.promo ? ' <span class="promo">promo</span>' : ''}<small>${esc(SHORT[p.store] || storeName(p.store))}${SRCTXT[p.source] ? ' · ' + SRCTXT[p.source] : ''}</small>` : '<small>sem preço</small>'}</span></div>
      <button class="act to-${step.to}" data-act="${step.to}">${step.label}</button></div>`;
  }
  const grid = list => `<div class="grid">${list.join('')}</div>`;
  const emptyCol = (t, s) => `<div class="empty board-empty"><div class="ill"><i></i><i></i><i></i></div><b>${t}</b>${s}</div>`;

  function modeToggle() {
    const m = local.mode === 'loja' ? 'loja' : 'casa';
    return `<div class="mtog" role="group" aria-label="Modo"><button data-mode="casa" class="${m === 'casa' ? 'on' : ''}">Em casa</button><button data-mode="loja" class="${m === 'loja' ? 'on' : ''}">Na loja</button></div>`;
  }

  function viewDashboard() {
    const h = currentHouse();
    if (!h) return viewNoHouse();
    const items = houseItems(h);
    const c = { ha: 0, nao: 0, comprar: 0 };
    items.forEach(i => { c[i.status] = (c[i.status] || 0) + 1; });
    const need = items.filter(i => L.NEEDS(i.status)).sort((a, b) => a.name.localeCompare(b.name, 'pt'));
    const baskets = L.basketByStore(shared, h.id, storeIds()).filter(b => b.known).sort((a, b) => b.known - a.known || a.total - b.total);
    const max = Math.max(1, ...baskets.map(b => b.total));
    const recent = items.slice().sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5);
    const color = id => (STORES.find(s => s.id === id) || { color: '#888' }).color;
    // Só compara cestos completos; os parciais não representam o custo total.
    const complete = baskets.filter(b => b.known === b.count).sort((a,b) => a.total - b.total);
    const best = complete[0];
    const saving = complete.length > 1 ? complete[complete.length - 1].total - best.total : null;
    return `
      <section class="management"><h2>Painel de gestão</h2><p class="muted small">Resumo das compras da tua casa</p>
      ${local.user ? '' : '<div class="card warn">Define o teu nome em <a href="#/definicoes">Definições</a> para a família saber quem alterou o quê.</div>'}
      <div class="counts">${COLS.map(k => `<a class="cnt k-${k}" href="#/lista?f=${k}" data-mode="casa"><b>${c[k]}</b><span>${L.STATUS[k].label}</span></a>`).join('')}</div>
      <div class="manage-kpis"><div class="card"><small>Melhor cesto completo</small><strong>${best ? L.eur(best.total) : "—"}</strong><span>${best ? esc(storeName(best.store)) : "Sem cobertura completa"}</span></div><div class="card"><small>Diferença entre lojas</small><strong>${saving === null ? "—" : L.eur(saving)}</strong><span>${saving === null ? "Dados insuficientes" : "Entre cestos completos"}</span></div></div>
      ${need.length ? `<button class="go" data-mode="loja" data-to="#/lista"><span>Vou às compras<small>${need.length} produto(s)${best ? ` · cesto completo ${L.eur(best.total)} no ${esc(storeName(best.store))}` : ''}</small></span><span aria-hidden="true">›</span></button>` : ''}
      ${baskets.length ? `<h3>Tudo numa só loja (estimativa)</h3><div class="card bars">${baskets.map(b => `<div class="br"><span>${esc(storeName(b.store))}</span><span class="trk"><i style="width:${Math.max(0, b.total / max * 100)}%;background:${color(b.store)}"></i></span><b>${L.eur(b.total)}</b><small>${b.known} de ${b.count} com preço · ${b.known === b.count ? "Completo" : "Parcial"}</small></div>`).join('')}<small class="muted">Conta preços online, registados pela família (✓) e estimados. Os simulados nunca contam.</small></div>` : ''}
      </section>
      ${need.length ? `<h3>Para comprar</h3><div class="rail">${need.slice(0, 12).map(i => tile(i)).join('')}</div>` : `<div class="card">${emptyCol('Nada em falta', 'Quando alguém marcar "Acabou", aparece aqui.')}</div>`}
      <h3>Atividade da família</h3>
      ${recent.length ? `<div class="card">${recent.map(i => `<div class="ev"><i class="dot ${L.STATUS[i.status].cls}"></i><span><b>${esc(i.by || 'Alguém')}</b> · ${esc(i.name)} → ${esc(L.STATUS[i.status].label)} <span class="muted">${ago(i.updatedAt)}</span></span></div>`).join('')}</div>` : '<div class="empty small">Ainda não há produtos. <a href="#/pesquisa">Adicionar</a></div>'}`;
  }

  function viewList(params) {
    const h = currentHouse();
    if (!h) return viewNoHouse();
    if (params.f) { // links antigos (?f=falta, ?f=nao…) abrem o quadro em casa na coluna certa
      local.mode = 'casa'; local.col = params.f === 'falta' || params.f === 'todos' ? 'comprar' : (COLS.includes(params.f) ? params.f : 'comprar'); saveLocal();
      try { history.replaceState(null, '', '#/lista'); } catch { /* sem history: fica o parâmetro */ }
    }
    if (!COLS.includes(local.col)) local.col = 'comprar';
    const q = L.norm(viewList.q || '');
    const all = houseItems(h);
    const items = all.filter(i => !q || L.norm(i.name).includes(q));
    const head = `<div class="row qhead"><input type="text" id="lq" placeholder="Filtrar…" value="${esc(viewList.q || '')}" autocomplete="off">${modeToggle()}</div>`;
    let body, dock;
    if (local.mode === 'loja') {
      const board = L.boardByStore(shared, h.id, storeIds());
      const keys = board.columns.map(c => c.store).concat(board.unknown.length ? ['sem'] : []);
      if (!keys.includes(local.scol)) local.scol = keys[0] || 'sem';
      const col = board.columns.find(c => c.store === local.scol);
      const st = STORES.find(s => s.id === local.scol);
      const list = (col ? col.items : board.unknown).filter(x => !q || L.norm(x.item.name).includes(q));
      body = !keys.length ? emptyCol('Tudo comprado', 'Não falta nada em nenhuma loja.')
        : `<div class="shead" style="--sc:${st ? st.color : '#5d6b64'}"><span><b>${st ? 'Comprar no ' + esc(st.name) : 'Sem preço conhecido'}</b><small>${st ? `${list.length} mais barato(s) aqui · <a href="#/loja/${st.id}">ver plano completo</a>` : 'compra onde houver'}</small></span>${col ? `<span class="tot">${L.eur(col.total)}</span>` : ''}</div>
          ${list.length ? grid(list.map(x => tile(x.item, true, x.price || null))) : emptyCol('Nada aqui', 'Desliza para outra loja.')}`;
      dock = keys.length ? `<div class="seg" data-swipe="scol" data-keys="${keys.join(',')}">${keys.map(k => {
        const s = STORES.find(x => x.id === k);
        const n = k === 'sem' ? board.unknown.length : board.columns.find(c => c.store === k).items.length;
        return `<button data-scol="${k}" class="${local.scol === k ? 'on' : ''}" style="--sc:${s ? s.color : 'var(--muted)'}"><b>${n}</b>${esc(k === 'sem' ? 'S/ preço' : SHORT[k] || s.name)}</button>`;
      }).join('')}</div>` : '';
    } else {
      const k = local.col;
      const list = items.filter(i => i.status === k);
      const groups = {};
      list.forEach(i => { (groups[i.cat || 'Outros'] = groups[i.cat || 'Outros'] || []).push(i); });
      const cats = CATEGORIES.filter(c => groups[c]).concat(Object.keys(groups).filter(c => !CATEGORIES.includes(c)));
      const hint = { comprar: 'Toca em "Comprei ✓" quando meteres no carrinho.', nao: 'O que acabou. "Comprar" põe na lista de compras.', ha: 'O que há em casa. "Acabou" quando terminar.' }[k];
      body = `<div class="coltitle k-${k}"><b>${L.STATUS[k].label}</b><span>${list.length} produto(s)</span></div><p class="muted small hint">${hint}</p>
        ${cats.length ? '<div class="sp"></div>' + grid(cats.flatMap(c => groups[c].sort((a, b) => a.name.localeCompare(b.name, 'pt'))).map(i => tile(i)))
          : emptyCol({ comprar: 'Lista de compras vazia', nao: 'Nada acabou', ha: 'Nada marcado como "Há"' }[k], q ? 'Nenhum produto com esse nome nesta coluna.' : 'Desliza para outra coluna ou <a href="#/pesquisa">adiciona produtos</a>.')}`;
      const c = { ha: 0, nao: 0, comprar: 0 };
      items.forEach(i => { c[i.status] = (c[i.status] || 0) + 1; });
      dock = `<div class="seg" data-swipe="col" data-keys="${COLS.join(',')}">${COLS.map(x => `<button data-col="${x}" class="k-${x}${k === x ? ' on' : ''}"><b>${c[x]}</b>${L.STATUS[x].label}</button>`).join('')}</div>`;
    }
    viewList.dock = dock ? `${dock}<a class="addbtn" href="#/pesquisa" aria-label="Adicionar produto">＋</a>` : '';
    return `${head}<div class="board">${body}</div>`;
  }

  function bindList() {
    const lq = $('#lq');
    if (lq) lq.oninput = () => { viewList.q = lq.value; const pos = lq.selectionStart; render(); const n = $('#lq'); n.focus(); n.setSelectionRange(pos, pos); };
  }

  // Mudar estado com "Desfazer".
  function setStatus(it, to) {
    if (!it || it.status === to) return;
    const prev = { status: it.status, by: it.by, updatedAt: it.updatedAt };
    it.status = to; L.touch(it, me()); saveShared();
    tile.flash = it.id; render(); tile.flash = null;
    toast(`${it.name} → ${L.STATUS[to].label}`, () => {
      it.status = prev.status; L.touch(it, me()); saveShared(); tile.flash = it.id; render(); tile.flash = null;
    });
  }

  // Um só ouvinte para os botões dos mosaicos, modos e colunas (Painel e Quadro).
  document.addEventListener('click', e => {
    const v = e.target.closest('#view, #top, #dock');
    if (!v) return;
    const md = e.target.closest('[data-mode]');
    if (md) {
      local.mode = md.dataset.mode; saveLocal();
      if (md.dataset.to) { e.preventDefault(); go(md.dataset.to); }
      if (md.tagName !== 'A') render();
      return;
    }
    const cb = e.target.closest('[data-col]');
    if (cb) { local.col = cb.dataset.col; saveLocal(); render(); $('#view').scrollTop = 0; return; }
    const sb = e.target.closest('[data-scol]');
    if (sb) { local.scol = sb.dataset.scol; saveLocal(); render(); $('#view').scrollTop = 0; return; }
    const t = e.target.closest('.tile');
    if (!t) return;
    const it = shared.items.find(i => i.id === t.dataset.id);
    if (!it) return;
    const a = e.target.closest('[data-act]');
    if (a) return setStatus(it, a.dataset.act);
    if (e.target.closest('[data-edit]')) editItem(it);
  });

  // Deslizar para o lado muda de coluna (estado em casa, loja na loja).
  let sx = null, sy = 0;
  document.addEventListener('touchstart', e => {
    sx = e.target.closest('.board') && !e.target.closest('.rail') ? e.touches[0].clientX : null; sy = e.touches[0].clientY;
  }, { passive: true });
  document.addEventListener('touchend', e => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    sx = null;
    if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
    const seg = document.querySelector('#dock .seg');
    if (!seg) return;
    const keys = seg.dataset.keys.split(','), prop = seg.dataset.swipe;
    const i = keys.indexOf(local[prop]) + (dx < 0 ? 1 : -1);
    if (i < 0 || i >= keys.length) return;
    local[prop] = keys[i]; saveLocal(); render(); $('#view').scrollTop = 0;
  }, { passive: true });

  function editItem(it) {
    const prices = L.pricesFor(shared, L.keyOf(it), storeIds());
    modal(`<h2>${esc(it.name)}</h2>
      <label class="f">Quantidade</label><input type="text" id="eq" value="${esc(it.qty)}" placeholder="Ex.: 2 pacotes" maxlength="30">
      <label class="f">Nota</label><input type="text" id="en" value="${esc(it.note)}" placeholder="Ex.: marca X" maxlength="80">
      <label class="f">Categoria</label><select id="ec">${Array.from(new Set(CATEGORIES.concat(L.alive(shared.items).filter(x => x.houseId === it.houseId).map(x => x.cat).filter(Boolean)))).map(c => `<option${c === it.cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <h3>Preços</h3>${prices.length ? prices.map(p => priceLine(p)).join('') : '<p class="muted">Sem preços conhecidos.</p>'}
      <button class="big" id="ep">Registar preço que vi</button>
      <div class="row gap"><button class="danger" id="ed">Apagar</button><span class="grow"></span><button data-close>Cancelar</button><button class="primary" id="es">Guardar</button></div>`, () => {
      $('#es').onclick = () => { it.qty = $('#eq').value.trim(); it.note = $('#en').value.trim(); it.cat = $('#ec').value; L.touch(it, me()); saveShared(); closeModal(); render(); };
      $('#ed').onclick = () => { it.deleted = true; L.touch(it, me()); saveShared(); closeModal(); render(); toast('Apagado.'); };
      $('#ep').onclick = () => priceDialog(L.keyOf(it), it.name);
    });
  }

  function priceDialog(key, name, after) {
    modal(`<h2>Registar preço</h2><p class="muted">${esc(name)}</p>
      <label class="f">Supermercado</label><select id="ps">${stores().map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>
      <label class="f">Preço (€)</label><input type="text" id="pp" inputmode="decimal" placeholder="1,69">
      <label class="switch">Está em promoção <input type="checkbox" id="pr"></label>
      <div class="err" id="pe"></div>
      <div class="row gap"><span class="grow"></span><button data-close>Cancelar</button><button class="primary" id="pk">Guardar</button></div>`, () => {
      $('#pp').focus();
      $('#pk').onclick = () => {
        try {
          L.addPrice(shared, key, $('#ps').value, $('#pp').value, $('#pr').checked, me());
          saveShared(); closeModal(); toast('Preço guardado. Obrigado!'); render();
          if (after) after();
        } catch (e) { $('#pe').textContent = e.message; }
      };
    });
  }

  function viewSearch() {
    const h = currentHouse();
    if (!h) return viewNoHouse();
    const q = viewSearch.q || '';
    const res = L.search(q, 25);
    const inList = new Map(L.alive(shared.items).filter(i => i.houseId === h.id).map(i => [L.keyOf(i), i]));
    const card = (key, name, unit, cat, pid) => {
      const prices = L.pricesFor(shared, key, storeIds());
      const it = inList.get(key);
      return `<div class="card prod" data-key="${esc(key)}" data-name="${esc(name)}" data-cat="${esc(cat)}" data-pid="${esc(pid || '')}">
        <div class="row">${thumb(key, cat, name)}<div class="grow"><b>${esc(name)}</b>${unit ? ` <span class="muted">${esc(unit)}</span>` : ''}</div>
        ${it ? `<span class="chip ${L.STATUS[it.status].cls}">${L.STATUS[it.status].label}</span>` : ''}</div>
        ${prices.length ? `<div class="prices">${prices.map(p => priceLine(p, !p.ref && p === prices.find(x => !x.ref) && prices.filter(x => !x.ref).length > 1 ? ' cheapest' : '')).join('')}</div>` : '<p class="muted small">Sem preços conhecidos. Regista um quando o vires na loja.</p>'}
        <div class="row gap"><button class="primary" data-add="comprar">${it ? 'Marcar Comprar' : '＋ Comprar'}</button>${it ? '' : '<button data-add="ha">＋ Já há</button>'}<span class="grow"></span><button data-price>€ Registar preço</button></div></div>`;
    };
    const exact = res.some(p => L.norm(p.name) === L.norm(q));
    return `<input type="text" id="sq" placeholder="Pesquisar produto (ex.: sumol)" value="${esc(q)}" autocomplete="off">
      ${!q ? '<p class="muted small">Escreve o nome de um produto para ver os preços de referência por supermercado e adicioná-lo à lista.</p>' : ''}
      ${res.map(p => card(p.id, p.name, p.unit, p.cat, p.id)).join('')}
      ${q.trim() && !exact ? card('x:' + L.norm(q), q.trim(), '', 'Outros', '').replace('<b>', '<b>＋ ').replace('</b>', '</b> <span class="muted">(produto novo)</span>') : ''}
      ${q ? '<p class="muted small">online = preço da loja online (lido 1x por dia). ✓ = registado pela família. Lidl e Aldi não vendem online: só têm preço se alguém o registar.</p>' : ''}`;
  }
  function bindSearch() {
    const sq = $('#sq');
    if (!sq) return;
    sq.oninput = () => { viewSearch.q = sq.value; const pos = sq.selectionStart; render(); const n = $('#sq'); n.focus(); n.setSelectionRange(pos, pos); };
    if (!viewSearch.q) sq.focus();
    document.querySelectorAll('.prod').forEach(el => {
      const d = el.dataset;
      el.querySelectorAll('[data-add]').forEach(b => {
        b.onclick = () => {
          const h = currentHouse();
          L.addItem(shared, h.id, { productId: d.pid || null, name: d.name, cat: d.cat, status: b.dataset.add }, me());
          saveShared(); toast(`${d.name}: ${L.STATUS[b.dataset.add].label}`); render();
        };
      });
      el.querySelector('[data-price]').onclick = () => priceDialog(d.key, d.name);
    });
  }

  function viewStore(id) {
    const h = currentHouse();
    if (!h) return viewNoHouse();
    const st = STORES.find(s => s.id === id);
    if (!st) return '<div class="empty">Loja desconhecida.</div>';
    const plan = L.planFor(shared, h.id, id, storeIds());
    const row = (x, extra) => `<div class="buy" data-id="${esc(x.item.id)}"><button class="check" aria-label="Comprado">✓</button>${thumb(L.keyOf(x.item), x.item.cat, x.item.name)}
      <div class="grow"><div class="name">${esc(x.item.name)}${x.item.qty ? ` <span class="muted">· ${esc(x.item.qty)}</span>` : ''}</div>${extra || ''}</div></div>`;
    const laterBy = {};
    plan.later.forEach(x => { (laterBy[x.price.store] = laterBy[x.price.store] || []).push(x); });
    return `<div class="storehead" style="--sc:${st.color}"><h2>Comprar no ${esc(st.name)}</h2>
        <span>${plan.buyHere.length} produto(s) · ${L.eur(plan.total)}</span></div>
      <p class="muted small">Toca em ✓ quando meteres no carrinho: passa a "Há" para todos.</p>
      ${plan.buyHere.length ? plan.buyHere.map(x => row(x, `<div class="meta">${priceTag(x.price)}${x.saving > 0.005 ? ` · poupas até ${L.eur(x.saving)}` : ''}</div>`)).join('') : '<div class="empty small">Nada é mais barato aqui. 👇</div>'}
      ${plan.unknown.length ? `<h3>Sem preço conhecido (compra onde houver)</h3>${plan.unknown.map(x => row(x)).join('')}` : ''}
      ${plan.later.length ? `<h3>Fica para outra loja</h3>${Object.keys(laterBy).map(s => `<div class="card"><div class="row"><span class="grow">${storeChip(s)}</span><a href="#/loja/${s}">abrir</a></div>${laterBy[s].map(x => `<div class="row line small"><span class="grow">${esc(x.item.name)}</span>${L.eur(x.price.price)}${x.here ? ` <span class="muted">(aqui ${L.eur(x.here.price)})</span>` : ''}</div>`).join('')}</div>`).join('')}` : ''}`;
  }
  function bindStore() {
    document.querySelectorAll('.buy').forEach(el => {
      const it = shared.items.find(i => i.id === el.dataset.id);
      el.querySelector('.check').onclick = () => {
        el.classList.add('done');
        it.status = 'ha'; L.touch(it, me()); saveShared();
        setTimeout(render, 350);
      };
    });
  }

  function viewSettings() {
    const hs = houses();
    return `
      <h3>Eu</h3>
      <div class="card"><label class="f">O meu nome (aparece nas alterações)</label>
        <div class="row"><input type="text" id="un" value="${esc(local.user)}" placeholder="Ex.: Ricardo" maxlength="24"><button id="unb">Guardar</button></div></div>
      <h3>Casas</h3>
      <div class="card">${hs.map(h => `<div class="row line"><span class="grow">${esc(h.name)}${currentHouse() && currentHouse().id === h.id ? ' <span class="best">atual</span>' : ''}</span>
          <button data-hr="${esc(h.id)}">Renomear</button><button class="danger" data-hd="${esc(h.id)}">Apagar</button></div>`).join('') || '<p class="muted">Ainda sem casas.</p>'}
        <div class="row gap"><input type="text" id="nh" placeholder="Nova casa (ex.: Casa da praia)" maxlength="40"><button class="primary" id="nhb">Adicionar</button></div></div>
      <h3>Supermercados</h3>
      <div class="card">${STORES.map(s => `<label class="switch">${storeChip(s.id)}<input type="checkbox" data-store="${s.id}"${local.stores.includes(s.id) ? ' checked' : ''}></label>`).join('')}</div>
      <h3>Preços</h3>
      <div class="card">
        <p class="small"><b>Online</b>: ${L.online && L.online.atualizado ? 'lidos ' + esc(new Date(L.online.atualizado).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' })) : 'ainda sem leitura'} <button id="onr">Atualizar</button></p>
        <p class="muted small"><b>online</b> = loja online (Continente, Pingo Doce, Auchan), lido 1x por dia, com mínimo e média dos últimos 90 dias. <b>✓</b> = registado pela família. Entre os dois vale o mais recente.<br>
        <b>estim.</b> = estimativa para lojas sem preço online (Lidl, Aldi…): a média online × a diferença habitual dessa loja, calculada com os preços que vocês lá registaram. Só aparece com 3 ou mais registos nessa loja. Conta para escolher a loja.<br>
        <b>sim.</b> = simulado, inventado. Só referência: nunca conta para escolher a loja nem para os totais.</p>
        ${estSummary()}
        <label class="switch">Mostrar preços simulados (só referência)<input type="checkbox" id="sim"${local.simulated ? ' checked' : ''}></label></div>
      <h3>Partilha com a família</h3>
      <div class="card">
        <p class="muted small">A lista fica num ficheiro de um repositório GitHub <b>privado</b>. Cada telemóvel precisa do repositório e de um token com acesso "Contents: Read and write" só a esse repositório.</p>
        <label class="f">Repositório (dono/nome)</label><input type="text" id="sr" value="${esc(syncCfg ? syncCfg.repo : '')}" placeholder="pilot-xls/compras-casa-dados" autocapitalize="off" spellcheck="false">
        <label class="f">Ficheiro</label><input type="text" id="sp" value="${esc(syncCfg ? syncCfg.path || 'compras.json' : 'compras.json')}" autocapitalize="off" spellcheck="false">
        <label class="f">Token</label><input type="password" id="st" value="${esc(syncCfg ? syncCfg.token : '')}" placeholder="github_pat_…" autocomplete="off">
        <div class="err" id="se">${syncInfo.status === 'error' ? esc(syncInfo.error) : ''}</div>
        <div class="row gap">${syncCfg ? '<button class="danger" id="soff">Desligar</button>' : ''}<span class="grow"></span><button class="primary" id="son">${syncCfg ? 'Guardar e sincronizar' : 'Ligar'}</button></div>
        ${syncCfg ? `<p class="muted small">Estado: ${esc($('#syncdot') ? $('#syncdot').title : '')}</p>` : ''}
        <details><summary>Como criar o token</summary><ol class="small">
          <li>No GitHub: Settings → Developer settings → Fine-grained tokens → <b>Generate new token</b>.</li>
          <li>Repository access: <b>Only select repositories</b> → escolhe o repositório dos dados.</li>
          <li>Permissions → Repository → <b>Contents: Read and write</b>.</li>
          <li>Copia o token e cola aqui. Cada familiar pode ter o seu, ou usar o mesmo.</li></ol></details>
        <button class="primary big" id="share"${syncCfg ? '' : ' disabled'}>📨 Convidar familiar (link)</button>
        <p class="muted small">O link liga o telemóvel do familiar à lista sem configurar nada. Leva o token: envia só à família. Para cortar o acesso, apaga o token no GitHub e cria outro.</p>
        <label class="f">Colar convite</label><div class="row"><input type="text" id="code" placeholder="Link ou código" autocomplete="off"><button id="codeb">Usar</button></div>
      </div>
      <h3>Importar lista</h3>
      <div class="card">
        <p class="muted small">Cola uma lista em formato checklist (ex.: das Notas): <b>- [x] Produto</b> = Há, <b>- [ ] Produto</b> = Comprar. As linhas sem "- [" são categorias. Produtos que já existem na casa não são duplicados.</p>
        <textarea id="ilt" rows="5" placeholder="🥦 Frutaria e Legumes&#10;- [ ] Alhos&#10;- [x] Alface"></textarea>
        <div class="row gap"><button id="ilf">📄 Escolher ficheiro</button><input type="file" id="ilff" accept=".md,.txt,text/plain,text/markdown" class="hidden"><span class="grow"></span><button class="primary" id="ilp">Pré-visualizar</button></div>
        <div id="ilr"></div>
      </div>
      <h3>Cópia de segurança</h3>
      <div class="card row gap"><button id="exp">Exportar</button><button id="imp">Importar</button><input type="file" id="impf" accept="application/json" class="hidden"></div>
      <p class="muted small center">Compras casa · v1</p>`;
  }
  function estSummary() {
    const rows = STORES.filter(s => !['continente', 'pingodoce', 'auchan'].includes(s.id)).map(s => {
      const r = L.storeRatio(shared, s.id);
      return `<div class="row line small"><span class="grow">${storeChip(s.id)}</span>${r.ratio ? `${r.ratio < 1 ? '' : '+'}${Math.round((r.ratio - 1) * 100)}% vs. online (${r.n} registos)` : `<span class="muted">${r.n}/3 registos para estimar</span>`}</div>`;
    });
    return `<div class="estbox">${rows.join('')}</div>`;
  }
  function bindImport() {
    const show = () => {
      const rows = L.parseChecklist($('#ilt').value);
      const box = $('#ilr');
      if (!rows.length) { box.innerHTML = '<p class="err">Não encontrei linhas "- [ ]" ou "- [x]".</p>'; return; }
      const hs = houses();
      const h0 = currentHouse();
      const preview = hid => {
        const tmp = JSON.parse(JSON.stringify(shared));
        return L.importRows(tmp, hid, rows, me());
      };
      const draw = hid => {
        const r = preview(hid);
        const cats = Array.from(new Set(rows.map(x => x.cat)));
        const nComprar = r.added.filter(i => i.status === 'comprar').length;
        box.innerHTML = `<div class="importsum">
            <p><b>${rows.length}</b> produtos em ${cats.length} categorias. Vão entrar <b>${r.added.length}</b>: ${nComprar} em <b>Comprar</b> e ${r.added.length - nComprar} em <b>Há</b>.
            ${r.skipped.length ? `<br>${r.skipped.length} já existem nesta casa e ficam como estão.` : ''}
            <br>${r.linked} ligados ao catálogo (preço e imagem): ${esc(r.added.filter(i => i.productId).map(i => i.name).join(', ') || '—')}.</p>
            <label class="f">Para que casa?</label>
            ${hs.length ? `<select id="ilh">${hs.map(x => `<option value="${esc(x.id)}"${h0 && x.id === h0.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : '<p class="muted small">Ainda não tens casas: vai ser criada a "Casa 1".</p>'}
            <button class="primary big" id="ilgo"${r.added.length ? '' : ' disabled'}>Importar ${r.added.length} produtos</button></div>`;
        const sel = $('#ilh');
        if (sel) sel.onchange = () => draw(sel.value);
        $('#ilgo').onclick = () => {
          let hid = sel ? sel.value : null;
          if (!hid) { const h = L.addHouse(shared, 'Casa 1', me()); hid = h.id; }
          const res = L.importRows(shared, hid, rows, me());
          local.house = hid; local.filter = 'falta'; saveLocal(); saveShared();
          toast(`${res.added.length} produtos importados.`);
          location.hash = '#/lista?f=falta';
        };
      };
      draw(h0 ? h0.id : null);
    };
    $('#ilp').onclick = show;
    $('#ilf').onclick = () => $('#ilff').click();
    $('#ilff').onchange = async () => { const f = $('#ilff').files[0]; if (f) { $('#ilt').value = await f.text(); show(); } };
  }

  function bindSettings() {
    bindImport();
    $('#unb').onclick = () => { local.user = $('#un').value.trim(); saveLocal(); toast('Nome guardado.'); render(); };
    $('#nhb').onclick = () => {
      const n = $('#nh').value.trim();
      if (!n) return toast('Escreve um nome.');
      const h = L.addHouse(shared, n, me()); local.house = local.house || h.id; saveLocal(); saveShared(); render();
    };
    document.querySelectorAll('[data-hr]').forEach(b => {
      b.onclick = () => {
        const h = shared.houses.find(x => x.id === b.dataset.hr);
        modal(`<h2>Renomear casa</h2><input type="text" id="rn" value="${esc(h.name)}" maxlength="40">
          <div class="row gap"><span class="grow"></span><button data-close>Cancelar</button><button class="primary" id="rnb">Guardar</button></div>`, () => {
          $('#rnb').onclick = () => { const n = $('#rn').value.trim(); if (!n) return; h.name = n; L.touch(h, me()); saveShared(); closeModal(); render(); };
        });
      };
    });
    document.querySelectorAll('[data-hd]').forEach(b => {
      b.onclick = () => {
        const h = shared.houses.find(x => x.id === b.dataset.hd);
        modal(`<h2>Apagar "${esc(h.name)}"?</h2><p>A casa e a lista de produtos dela desaparecem para toda a família.</p>
          <div class="row gap"><span class="grow"></span><button data-close>Cancelar</button><button class="primary danger-bg" id="hdb">Apagar</button></div>`, () => {
          $('#hdb').onclick = () => {
            h.deleted = true; L.touch(h, me());
            shared.items.filter(i => i.houseId === h.id && !i.deleted).forEach(i => { i.deleted = true; L.touch(i, me()); });
            if (local.house === h.id) { local.house = null; saveLocal(); }
            saveShared(); closeModal(); render();
          };
        });
      };
    });
    document.querySelectorAll('[data-store]').forEach(c => {
      c.onchange = () => {
        const set = new Set(local.stores);
        if (c.checked) set.add(c.dataset.store); else set.delete(c.dataset.store);
        if (!set.size) { c.checked = true; return toast('Deixa pelo menos um supermercado.'); }
        local.stores = STORES.map(s => s.id).filter(id => set.has(id)); saveLocal();
      };
    });
    $('#sim').onchange = () => { local.simulated = $('#sim').checked; L.useSimulated = local.simulated; saveLocal(); };
    $('#onr').onclick = () => { toast('A atualizar preços…'); loadOnline(true); };
    $('#son').onclick = async () => {
      const cfg = { repo: $('#sr').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, ''), path: $('#sp').value.trim() || 'compras.json', token: $('#st').value.trim() };
      if (!cfg.repo || !cfg.token) { $('#se').textContent = 'Preenche o repositório e o token.'; return; }
      $('#se').textContent = 'A verificar…';
      try {
        await S.check(cfg);
        syncCfg = cfg; localStorage.setItem(SKEY, JSON.stringify(cfg));
        syncInfo.status = 'idle'; await runSync();
        if (!local.house && houses()[0]) { local.house = houses()[0].id; saveLocal(); }
        render(); toast(syncInfo.status === 'ok' ? 'Ligado e sincronizado.' : 'Ligado, mas: ' + syncInfo.error);
      } catch (e) { $('#se').textContent = e.message; }
    };
    const off = $('#soff');
    if (off) off.onclick = () => { syncCfg = null; localStorage.removeItem(SKEY); syncInfo = { status: 'off', lastOk: null, error: null }; render(); toast('Partilha desligada neste telemóvel.'); };
    $('#share').onclick = async () => {
      if (!syncCfg) return;
      const link = inviteLink();
      const text = 'Lista de compras da casa: abre este link para entrares (é só para a família)';
      if (navigator.share) { try { await navigator.share({ title: 'Compras casa', text, url: link }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
      try { await navigator.clipboard.writeText(link); toast('Link copiado. Envia só à família.'); }
      catch { modal(`<h2>Link de convite</h2><p class="muted small">Envia só à família: dá acesso à lista.</p><textarea readonly rows="5">${esc(link)}</textarea><button class="big" data-close>Fechar</button>`); }
    };
    $('#codeb').onclick = () => joinInvite($('#code').value);
    $('#exp').onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([L.exportShared(shared)], { type: 'application/json' }));
      a.download = 'compras-' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
    };
    $('#imp').onclick = () => $('#impf').click();
    $('#impf').onchange = async () => {
      const f = $('#impf').files[0];
      if (!f) return;
      try { L.mergeInto(shared, JSON.parse(await f.text())); saveShared(); render(); toast('Importado.'); }
      catch { toast('Ficheiro inválido.'); }
    };
  }

  // ---------- convite ----------
  function inviteLink() {
    return location.origin + location.pathname + '#/entrar?c=' + encodeURIComponent(L.inviteCode(syncCfg, S.b64enc));
  }
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  async function joinInvite(raw, fromLink) {
    let cfg;
    try {
      const m = /[#&?]c=([^&\s]+)/.exec(String(raw || ''));
      cfg = L.readInvite(m ? decodeURIComponent(m[1]) : raw, S.b64dec);
    } catch { toast('Convite inválido.'); return; }
    toast('A entrar…');
    try { await S.check(cfg); } catch (e) { modal(`<h2>Não deu para entrar</h2><p>${esc(e.message)}</p><p class="muted small">Pede um convite novo a quem te enviou.</p><button class="big" data-close>OK</button>`); return; }
    syncCfg = cfg; localStorage.setItem(SKEY, JSON.stringify(cfg));
    syncInfo.status = 'idle';
    await runSync();
    if (!houses().find(h => h.id === local.house) && houses()[0]) local.house = houses()[0].id;
    local.mode = 'casa'; local.col = 'comprar'; saveLocal();
    location.replace('#/lista?f=falta'); // tira o convite do histórico
    render();
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    const installTip = fromLink && !standalone()
      ? (ios ? `<p class="small"><b>Instalar no iPhone:</b> 1) toca em <b>Copiar convite</b>; 2) Partilhar → <b>Adicionar ao ecrã principal</b>; 3) abre a app pelo ícone e toca em "📋 Colar convite copiado".</p><button class="big" id="jcp">Copiar convite</button>`
        : `<p class="small"><b>Instalar:</b> menu ⋮ do Chrome → <b>Instalar aplicação</b>. A app abre já ligada.</p>`)
      : '';
    modal(`<h2>Bem-vindo à lista 🛒</h2>
      <p>Estás ligado à lista da família. Já vês o que é preciso comprar.</p>
      ${local.user ? '' : '<label class="f">O teu nome (para a família saber quem mexeu)</label><input type="text" id="jn" maxlength="24" placeholder="Ex.: Ana">'}
      ${installTip}
      <button class="primary big" id="jok">Começar</button>`, () => {
      const cp = $('#jcp');
      if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(raw); toast('Convite copiado.'); } catch { toast('Não deu para copiar.'); } };
      $('#jok').onclick = () => { const n = $('#jn'); if (n && n.value.trim()) { local.user = n.value.trim(); saveLocal(); } closeModal(); render(); };
    });
  }

  // ---------- router ----------
  function parse() {
    const raw = location.hash || '#/';
    const [path, qs] = raw.split('?');
    const params = {};
    (qs || '').split('&').filter(Boolean).forEach(kv => { const [k, v] = kv.split('='); params[k] = decodeURIComponent(v || ''); });
    return { path, params };
  }
  function render() {
    const { path, params } = parse();
    paintTop();
    paintNav(path);
    const v = $('#view');
    if (path === '#/entrar') {
      v.innerHTML = '<div class="empty"><b>A entrar na lista…</b></div>';
      if (!render.joining) { render.joining = true; joinInvite(location.href, true).finally(() => { render.joining = false; }); }
      return;
    }
    if (path.startsWith('#/loja/')) { v.innerHTML = viewStore(path.slice(7)); bindStore(); }
    else if (path === '#/lista') { viewList.dock = ''; v.innerHTML = viewList(params); bindList(); }
    else if (path === '#/pesquisa') { v.innerHTML = viewSearch(); bindSearch(); }
    else if (path === '#/definicoes') { v.innerHTML = viewSettings(); bindSettings(); }
    else { v.innerHTML = viewDashboard(); }
    bindNoHouse();
    const dk = $('#dock');
    dk.innerHTML = path === '#/lista' ? viewList.dock || '' : '';
    dk.classList.toggle('hidden', !dk.innerHTML);
  }
  let lastPath = '';
  window.addEventListener('hashchange', () => {
    const p = parse().path;
    if (p !== lastPath) $('#view').scrollTop = 0;
    lastPath = p;
    render();
  });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  load();
  render();
  runSync();
  loadOnline();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadOnline(); });
})();
