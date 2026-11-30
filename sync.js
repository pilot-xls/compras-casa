'use strict';
// Sincronização com um ficheiro JSON num repositório GitHub privado (API Contents).
// Mesmo método da app Tarefas. Isolado aqui para poder ser trocado (ex.: Firebase) sem mexer no resto.
(function (root) {
  const L = root.CCLib || (typeof require !== 'undefined' ? require('./lib.js') : null);
  const API = 'https://api.github.com';

  class SyncError extends Error {
    constructor(message, code) { super(message); this.code = code; }
  }

  function b64enc(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64dec(b64) {
    const bin = atob(String(b64).replace(/\s/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  const headers = cfg => ({
    Authorization: 'Bearer ' + cfg.token,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  });

  function repoUrl(cfg, extra) {
    const [o, r] = String(cfg.repo).split('/');
    if (!o || !r) throw new SyncError('Repositório deve ser no formato dono/nome.', 'badrepo');
    return `${API}/repos/${encodeURIComponent(o)}/${encodeURIComponent(r)}${extra || ''}`;
  }
  const fileUrl = cfg => repoUrl(cfg, '/contents/' + (cfg.path || 'compras.json').split('/').map(encodeURIComponent).join('/'));

  async function request(f, url, opts) {
    try { return await f(url, opts); } catch { throw new SyncError('Sem ligação à internet.', 'offline'); }
  }

  async function failure(res) {
    let msg = '';
    try { msg = (await res.json()).message || ''; } catch { /* sem corpo */ }
    if (res.status === 401) return new SyncError('Token inválido ou expirado.', 'auth');
    if (res.status === 403 || res.status === 429) {
      const rem = res.headers && res.headers.get && res.headers.get('x-ratelimit-remaining');
      if (rem === '0' || res.status === 429) return new SyncError('Limite de pedidos do GitHub atingido. Tenta mais tarde.', 'rate');
      return new SyncError('O token não tem permissão. Precisa de "Contents: Read and write" neste repositório.', 'perm');
    }
    return new SyncError(`O GitHub respondeu ${res.status}${msg ? ': ' + msg : ''}.`, 'http');
  }

  async function getFile(cfg, f) {
    const res = await request(f, fileUrl(cfg) + '?t=' + Date.now(), { headers: headers(cfg), cache: 'no-store' });
    if (res.status === 404) {
      const repo = await request(f, repoUrl(cfg), { headers: headers(cfg) });
      if (repo.ok) return null;
      if (repo.status === 404) throw new SyncError('Repositório não encontrado, ou o token não tem acesso a ele.', 'norepo');
      throw await failure(repo);
    }
    if (!res.ok) throw await failure(res);
    const data = await res.json();
    if (Array.isArray(data) || data.type !== 'file') throw new SyncError('O caminho indicado é uma pasta, não um ficheiro.', 'badpath');
    let content = data.content;
    if (data.encoding === 'none' || (!content && data.size > 0)) {
      const blob = await request(f, repoUrl(cfg, '/git/blobs/' + data.sha), { headers: headers(cfg) });
      if (!blob.ok) throw await failure(blob);
      content = (await blob.json()).content;
    }
    return { sha: data.sha, text: b64dec(content || '') };
  }

  async function putFile(cfg, text, sha, message, f) {
    const body = { message, content: b64enc(text) };
    if (sha) body.sha = sha;
    const res = await request(f, fileUrl(cfg), {
      method: 'PUT',
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers(cfg)),
      body: JSON.stringify(body)
    });
    if (res.ok) return;
    let msg = '';
    try { msg = (await res.clone().json()).message || ''; } catch { /* sem corpo */ }
    if (/empty/i.test(msg)) throw new SyncError('O repositório está vazio. Cria lá primeiro um ficheiro (por exemplo um README).', 'empty');
    if (res.status === 409 || (res.status === 422 && /sha/i.test(msg))) throw new SyncError('Conflito de versões.', 'conflict');
    throw await failure(res);
  }

  async function check(cfg, opts) {
    await getFile(cfg, (opts && opts.fetch) || globalThis.fetch.bind(globalThis));
    return true;
  }

  // Um ciclo: ler, juntar, escrever se mudou. Repete em caso de conflito (outro telemóvel gravou entretanto).
  async function syncOnce(cfg, state, opts) {
    opts = opts || {};
    const f = opts.fetch || globalThis.fetch.bind(globalThis);
    let changed = false;
    for (let attempt = 0; attempt < 4; attempt++) {
      const remote = await getFile(cfg, f);
      if (remote) {
        let parsed;
        try { parsed = JSON.parse(remote.text); } catch { parsed = null; }
        if (!parsed || !Array.isArray(parsed.items)) throw new SyncError('O ficheiro remoto não tem o formato esperado.', 'badfile');
        if (L.mergeInto(state, parsed)) changed = true;
      }
      L.prune(state, (opts.now || Date.now)());
      const text = L.exportShared(state);
      if (remote && remote.text === text) return { changed, pushed: false };
      try {
        await putFile(cfg, text, remote && remote.sha, 'Lista atualizada' + (opts.by ? ' por ' + opts.by : ''), f);
        return { changed, pushed: true };
      } catch (e) {
        if (e.code === 'conflict' && attempt < 3) continue;
        throw e;
      }
    }
    throw new SyncError('Não foi possível resolver o conflito. Tenta de novo.', 'conflict');
  }

  const api = { syncOnce, check, SyncError, b64enc, b64dec };
  root.CCSync = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
