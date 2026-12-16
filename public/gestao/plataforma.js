/*
 * DoceGestão fora do Claude: faz o papel de window.claude.use(...) usando o Supabase.
 * - 'db'        → tabela docs (coleção + id + dados), com atualização ao vivo
 * - 'user'      → conta do Supabase (login por e-mail e senha) + tabela usuarios
 * - 'downloads' → download normal do navegador
 * - 'sample'    → indisponível (importar pedido por print fica escondido)
 * O resto do sistema não precisa saber que saiu do Claude.
 */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  let CFG = {};
  let sb = null;          // cliente do Supabase
  let sessao = null;      // sessão atual
  // cor da última abertura já na primeira pintura (a Gestão guarda em 'dg-marca')
  try { const m = JSON.parse(localStorage.getItem('dg-marca') || 'null'); if (m && /^#[0-9a-f]{6}$/i.test(m.cor || '')) document.documentElement.style.setProperty('--acc', m.cor); } catch {}
  let resolverLogin;
  const logado = new Promise((r) => { resolverLogin = r; });

  /* ---------------- tela de login ---------------- */
  const CSS = `
  #dg-login{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;
    background:var(--bg,#f7f5f2);font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--tx,#1f1a17)}
  #dg-login .cx{width:100%;max-width:380px;background:var(--card,#fff);border:1px solid var(--bd,#e7e2dc);border-radius:16px;padding:28px;box-shadow:0 10px 30px rgba(0,0,0,.06)}
  #dg-login h1{font-size:22px;margin:0 0 4px}
  #dg-login .mc{display:flex;flex-direction:column;align-items:center;gap:10px;margin:-4px 0 18px;text-align:center}
  #dg-login .mc img{width:72px;height:72px;object-fit:contain;border-radius:16px;background:#fff}
  #dg-login .mc b{font-size:16px;line-height:1.3}
  #dg-login .mc:empty{display:none}
  #dg-login p{margin:0 0 18px;color:var(--mut,#6b625b);font-size:14px;line-height:1.45}
  #dg-login label{display:block;font-size:13px;font-weight:600;margin:12px 0 6px}
  #dg-login input{width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid var(--bd,#d9d2ca);border-radius:10px;font-size:15px;background:transparent;color:inherit}
  #dg-login button{width:100%;margin-top:18px;padding:12px;border:0;border-radius:10px;font-size:15px;font-weight:600;cursor:pointer;background:var(--acc,#e11d48);color:#fff}
  #dg-login button:disabled{opacity:.6;cursor:default}
  #dg-login .lk{display:flex;justify-content:space-between;gap:10px;margin-top:14px;font-size:13px}
  #dg-login .lk a{color:var(--acc,#e11d48);cursor:pointer;text-decoration:none}
  #dg-login .msg{margin-top:14px;font-size:13px;line-height:1.4;min-height:1em}
  #dg-login .msg.erro{color:#b91c1c}
  #dg-sair{margin-left:8px;border:1px solid currentColor;background:transparent;color:inherit;border-radius:8px;padding:4px 10px;font-size:12px;cursor:pointer;opacity:.75}
  `;

  function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }

  // Logo, cor e razão social de Minha empresa (antes do login o banco não deixa ler: vem de /api/marca)
  let marcaP = null;
  const marca = () => (marcaP ??= fetch('/api/marca').then((r) => (r.ok ? r.json() : {})).catch(() => ({})));
  function poeMarca(w) {
    marca().then((m) => {
      const nome = m.razao || m.nome || '';
      if (m.cor) { w.style.setProperty('--acc', m.cor); document.documentElement.style.setProperty('--acc', m.cor); }
      try { const v = JSON.parse(localStorage.getItem('dg-marca') || '{}') || {}; localStorage.setItem('dg-marca', JSON.stringify({ ...v, cor: m.cor || v.cor || '', nome: m.nome || v.nome || '', razao: m.razao || v.razao || '' })); } catch {}
      const mc = $('.mc', w);
      if (mc && (m.logo || nome)) {
        mc.innerHTML = (m.logo ? '<img alt="">' : '') + (nome ? '<b></b>' : '');
        if (m.logo) $('img', mc).src = m.logo;
        if (nome) $('b', mc).textContent = nome;
      }
      if (nome) document.title = 'Entrar · ' + nome;
      if (m.logo) { let ic = document.querySelector('link[rel="icon"]'); if (!ic) { ic = document.createElement('link'); ic.rel = 'icon'; document.head.appendChild(ic); } ic.href = m.logo; }
    });
  }

  function telaLogin(modo = 'entrar', aviso = '') {
    let w = $('#dg-login');
    if (!w) {
      const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
      w = el('<div id="dg-login" role="dialog" aria-modal="true" aria-labelledby="dg-lt"></div>');
      document.body.appendChild(w);
    }
    const titulos = {
      entrar: ['Entrar', 'Use o e-mail e a senha da sua conta.'],
      criar: ['Criar conta', 'Depois de criar, peça ao administrador para liberar o seu acesso.'],
      esqueci: ['Esqueci a senha', 'Enviamos um link para você criar uma senha nova.'],
      nova: ['Nova senha', 'Escolha a senha nova da sua conta.'],
    };
    const [t, d] = titulos[modo];
    w.innerHTML = `<form class="cx" novalidate>
      <div class="mc"></div>
      <h1 id="dg-lt"></h1><p></p>
      ${modo === 'criar' ? '<label for="dg-nome">Seu nome</label><input id="dg-nome" autocomplete="name" required>' : ''}
      ${modo !== 'nova' ? '<label for="dg-email">E-mail</label><input id="dg-email" type="email" autocomplete="email" required>' : ''}
      ${modo !== 'esqueci' ? `<label for="dg-senha">Senha</label><input id="dg-senha" type="password" minlength="8" autocomplete="${modo === 'entrar' ? 'current-password' : 'new-password'}" required>` : ''}
      <button type="submit"></button>
      <div class="lk">${modo === 'entrar' ? '<a data-m="criar">Criar conta</a><a data-m="esqueci">Esqueci a senha</a>' : modo !== 'nova' ? '<a data-m="entrar">Voltar para entrar</a>' : ''}</div>
      <div class="msg" role="status"></div></form>`;
    $('#dg-lt', w).textContent = t;
    poeMarca(w);
    $('p', w).textContent = d;
    $('button', w).textContent = { entrar: 'Entrar', criar: 'Criar conta', esqueci: 'Enviar link', nova: 'Salvar senha' }[modo];
    const msg = $('.msg', w);
    const mostra = (texto, erro) => { msg.textContent = texto; msg.classList.toggle('erro', !!erro); };
    if (aviso) mostra(aviso, false);
    w.querySelectorAll('[data-m]').forEach((a) => { a.onclick = () => telaLogin(a.dataset.m); });
    const f = $('form', w);
    (f.querySelector('input') || {}).focus?.();
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const b = $('button', w); b.disabled = true; mostra('');
      const email = $('#dg-email', w)?.value.trim();
      const senha = $('#dg-senha', w)?.value;
      try {
        if (modo === 'entrar') {
          const { error } = await sb.auth.signInWithPassword({ email, password: senha });
          if (error) throw error;
        } else if (modo === 'criar') {
          const nome = $('#dg-nome', w).value.trim();
          if (!nome) throw new Error('Informe o seu nome.');
          if ((senha || '').length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
          const { data, error } = await sb.auth.signUp({ email, password: senha, options: { data: { nome }, emailRedirectTo: location.origin + '/gestao' } });
          if (error) throw error;
          if (!data.session) { telaLogin('entrar', 'Conta criada. Confirme pelo link que enviamos para o seu e-mail e depois entre.'); return; }
        } else if (modo === 'esqueci') {
          const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/gestao' });
          if (error) throw error;
          mostra('Se o e-mail estiver cadastrado, o link chega em alguns minutos.');
        } else if (modo === 'nova') {
          if ((senha || '').length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
          const { error } = await sb.auth.updateUser({ password: senha });
          if (error) throw error;
          fechaLogin();
        }
      } catch (e) {
        mostra(traduz(e), true);
      } finally { b.disabled = false; }
    };
  }

  function traduz(e) {
    const m = String(e?.message || e || '');
    if (/invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
    if (/email not confirmed/i.test(m)) return 'Confirme o seu e-mail pelo link que enviamos antes de entrar.';
    if (/already registered|already exists/i.test(m)) return 'Este e-mail já tem conta. Use "Entrar" ou "Esqueci a senha".';
    if (/rate limit|too many/i.test(m)) return 'Muitas tentativas. Espere alguns minutos e tente de novo.';
    if (/password/i.test(m) && /least|short|weak/i.test(m)) return 'Senha fraca. Use pelo menos 8 caracteres, com letras e números.';
    if (/fetch|network/i.test(m)) return 'Sem conexão com o servidor. Confira a internet.';
    return m || 'Não deu certo. Tente de novo.';
  }

  function fechaLogin() { $('#dg-login')?.remove(); }

  function botaoSair() {
    if ($('#dg-sair')) return;
    const alvo = $('#quem')?.parentElement || $('header') || document.body;
    const b = el('<button id="dg-sair" type="button" title="Sair da conta">Sair</button>');
    b.onclick = async () => { await sb.auth.signOut(); location.reload(); };
    alvo.appendChild(b);
  }

  /* ---------------- banco: docs ---------------- */
  const cache = new Map();        // colecao -> Map(id -> dados)
  const ouvintes = new Map();     // colecao -> Set(fn)
  const carregadas = new Map();   // colecao -> Promise
  let canal = null;
  const pendente = new Set();

  function avisa(col) {
    pendente.add(col);
    if (avisa.t) return;
    avisa.t = setTimeout(() => {
      avisa.t = null;
      const cols = [...pendente]; pendente.clear();
      cols.forEach((c) => ouvintes.get(c)?.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } }));
    }, 40);
  }

  function erroBanco(error) {
    const e = new Error(error?.message || 'erro');
    const m = String(error?.message || '');
    e.code = error?.code === '42501' || /row-level security|permission/i.test(m) ? 'permission_denied'
      : /too large|payload/i.test(m) ? 'invalid_argument' : (error?.code || 'erro');
    return e;
  }

  async function carrega(col) {
    if (!carregadas.has(col)) {
      carregadas.set(col, (async () => {
        const mapa = new Map();
        const PAG = 1000;
        for (let de = 0; ; de += PAG) {
          const { data, error } = await comSessao(() => sb.from('docs').select('id,dados').eq('colecao', col).order('id').range(de, de + PAG - 1));
          if (error) { carregadas.delete(col); throw erroBanco(error); }
          data.forEach((r) => mapa.set(r.id, r.dados || {}));
          if (data.length < PAG) break;
        }
        cache.set(col, mapa);
      })());
    }
    return carregadas.get(col);
  }

  function ligaAoVivo() {
    if (canal) return;
    canal = sb.channel('docs-ao-vivo')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'docs' }, (p) => {
        const r = p.eventType === 'DELETE' ? p.old : p.new;
        if (!r?.colecao || !cache.has(r.colecao)) return;
        const m = cache.get(r.colecao);
        if (p.eventType === 'DELETE') m.delete(r.id); else m.set(r.id, r.dados || {});
        avisa(r.colecao);
        // Acesso liberado ou mudado para esta pessoa: recarrega tudo, porque antes o banco não mostrava nada.
        if (r.colecao === 'acessos' && r.id === sessao?.user?.id) setTimeout(recarregaTudo, 300);
      })
      .subscribe((st) => {
        // Ao reconectar, recarrega tudo para não perder nada que mudou enquanto estava sem internet.
        if (st === 'SUBSCRIBED' && ligaAoVivo.jaConectou) recarregaTudo();
        if (st === 'SUBSCRIBED') ligaAoVivo.jaConectou = true;
      });
  }

  async function recarregaTudo() {
    const cols = [...cache.keys()];
    cols.forEach((c) => carregadas.delete(c));
    for (const c of cols) { try { await carrega(c); avisa(c); } catch (e) { console.error(e); } }
  }

  function novoId() {
    const a = new Uint8Array(15); crypto.getRandomValues(a);
    return Array.from(a, (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('').slice(0, 20);
  }

  // A sessão vence de hora em hora. Com a aba parada, o navegador pode atrasar a renovação automática,
  // e a primeira gravação depois disso era recusada. Aqui a sessão é conferida antes e, se mesmo assim
  // o banco disser que ela venceu, renova e tenta mais uma vez.
  const sessaoVencida = (e) => e && (e.code === 'PGRST301' || e.code === 'PGRST303' || /jwt|token|expired|unauthori/i.test(String(e.message || '')));
  async function comSessao(fazer) {
    try { await sb.auth.getSession(); } catch (_) { /* segue e tenta */ }
    let r = await fazer();
    if (r.error && sessaoVencida(r.error)) {
      console.warn('DoceGestão: sessão vencida, renovando', r.error);
      try { await sb.auth.refreshSession(); } catch (_) { /* tenta mesmo assim */ }
      r = await fazer();
    }
    if (r.error) console.error('DoceGestão: erro do banco', r.error);
    return r;
  }

  async function grava(col, id, dados) {
    const { error } = await comSessao(() => sb.from('docs').upsert({ colecao: col, id, dados }, { onConflict: 'colecao,id' }));
    if (error) throw erroBanco(error);
    if (cache.has(col)) { cache.get(col).set(id, dados); avisa(col); }
  }

  async function apaga(col, id) {
    const { error } = await comSessao(() => sb.from('docs').delete().eq('colecao', col).eq('id', id));
    if (error) throw erroBanco(error);
    if (cache.has(col)) { cache.get(col).delete(id); avisa(col); }
  }

  function ouve(col, fn) {
    if (!ouvintes.has(col)) ouvintes.set(col, new Set());
    ouvintes.get(col).add(fn);
    return () => ouvintes.get(col)?.delete(fn);
  }

  const snapColecao = (col) => {
    const m = cache.get(col) || new Map();
    return {
      docs: [...m].map(([id, d]) => ({ id, data: () => ({ ...d }) })),
      size: m.size, empty: m.size === 0, metadata: { fromCache: false },
    };
  };

  const dividir = (caminho) => {
    const i = String(caminho).indexOf('/');
    if (i < 1) throw new Error('Caminho inválido: ' + caminho);
    return [caminho.slice(0, i), caminho.slice(i + 1)];
  };

  const DB = Object.freeze({
    collection(col) {
      return {
        async add(dados) { const id = novoId(); await grava(col, id, dados); return { id }; },
        doc(id) { return DB.doc(col + '/' + id); },
        onSnapshot(fn, erro) {
          let vivo = true;
          const dispara = () => vivo && fn(snapColecao(col));
          const solta = ouve(col, dispara);
          carrega(col).then(() => { ligaAoVivo(); dispara(); }).catch((e) => erro?.(e));
          return () => { vivo = false; solta(); };
        },
        async get() { await carrega(col); return snapColecao(col); },
      };
    },
    doc(caminho) {
      const [col, id] = dividir(caminho);
      return {
        id,
        async set(dados) { await grava(col, id, { ...dados }); },
        async update(parcial) { await carrega(col); const at = cache.get(col)?.get(id) || {}; await grava(col, id, { ...at, ...parcial }); },
        async delete() { await apaga(col, id); },
        async get() { await carrega(col); const d = cache.get(col)?.get(id); return { id, exists: !!d, data: () => (d ? { ...d } : undefined) }; },
        onSnapshot(fn, erro) {
          let vivo = true;
          const dispara = () => { if (!vivo) return; const d = cache.get(col)?.get(id); fn({ id, exists: !!d, data: () => (d ? { ...d } : undefined) }); };
          const solta = ouve(col, dispara);
          carrega(col).then(() => { ligaAoVivo(); dispara(); }).catch((e) => erro?.(e));
          return () => { vivo = false; solta(); };
        },
      };
    },
  });

  /* ---------------- usuário ---------------- */
  const USER = Object.freeze({
    async me() {
      const u = sessao?.user;
      if (!u) return { id: null };
      const { data } = await sb.from('usuarios').select('nome,dono,email').eq('id', u.id).maybeSingle();
      return { id: u.id, isOwner: !!data?.dono, name: data?.nome || u.user_metadata?.nome || u.email, email: u.email };
    },
    async profiles(ids) {
      const lista = [...new Set(ids)].filter((x) => /^[0-9a-f-]{36}$/i.test(x));
      if (!lista.length) return {};
      const { data, error } = await sb.from('usuarios').select('id,nome,email').in('id', lista);
      if (error) return {};
      return Object.fromEntries(data.map((u) => [u.id, { name: u.nome || u.email, email: u.email }]));
    },
  });

  /* ---------------- downloads ---------------- */
  const DOWNLOADS = Object.freeze({
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = filename || 'arquivo';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      return { ok: true };
    },
  });

  /* ---------------- window.claude ---------------- */
  window.claude = Object.freeze({
    async use(nome) {
      if (nome === 'downloads') return DOWNLOADS;
      if (nome === 'db') { await logado; return DB; }
      if (nome === 'user') { await logado; return USER; }
      return null;
    },
  });
  async function importar(cols, config, progresso) {
    const linhas = [];
    for (const [c, lista] of cols) {
      for (const x of lista) {
        if (!x || x.id == null) continue;
        const { id, ...dados } = x;
        linhas.push({ colecao: c, id: String(id), dados });
      }
    }
    if (config?.empresa) { const { id, ...dados } = config.empresa; linhas.push({ colecao: 'config', id: 'empresa', dados }); }
    let feito = 0;
    let lote = []; let tam = 0;
    const envia = async () => {
      if (!lote.length) return;
      const { error } = await comSessao(() => sb.from('docs').upsert(lote, { onConflict: 'colecao,id' }));
      if (error) throw erroBanco(error);
      feito += lote.length; lote = []; tam = 0;
      progresso?.(feito);
    };
    for (const l of linhas) {
      const t = JSON.stringify(l.dados).length;
      if (lote.length && (lote.length >= 300 || tam + t > 1_500_000)) await envia();
      lote.push(l); tam += t;
    }
    await envia();
    await recarregaTudo();
    return feito;
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && sb && sessao) sb.auth.getSession().catch(() => {});
  });
  // iFood e Keeta: contas na tabela integracoes_contas (só a dona). A chave (client secret) é gravada
  // mas nunca volta para o navegador; deixar em branco ao editar mantém a que já está salva.
  const COLS_INTEG = 'id,plataforma,nome,ativo,merchant_id,loja_plataforma,client_id,confirmar_auto,avisar_saida,url_base,rotas,verify_token,criado_em,atualizado_em';
  const CAMPOS_INTEG = ['plataforma', 'nome', 'ativo', 'merchant_id', 'loja_plataforma', 'client_id', 'client_secret', 'confirmar_auto', 'avisar_saida', 'url_base', 'rotas', 'app_secret', 'verify_token'];
  const integErro = (e) => new Error(/permission|row-level|42501/i.test(String(e.message || e.code)) ? 'Só a dona da conta pode mexer nas integrações.' : (e.message || 'Erro no banco.'));
  const integracoes = Object.freeze({
    async listar() {
      const { data, error } = await comSessao(() => sb.from('integracoes_contas').select(COLS_INTEG).order('criado_em'));
      if (error) throw integErro(error);
      const { data: est } = await comSessao(() => sb.from('integracoes_estado').select('conta_id,token_expira,ultima_sync,ultimo_ok,ultimo_erro,pedidos,eventos'));
      const m = new Map((est || []).map((e) => [e.conta_id, e]));
      return (data || []).map((c) => ({ ...c, estado: m.get(c.id) || null }));
    },
    async salvar(c) {
      const linha = {};
      for (const k of CAMPOS_INTEG) if (c[k] !== undefined) linha[k] = c[k];
      if (!linha.client_secret) delete linha.client_secret;
      if (!linha.app_secret) delete linha.app_secret;
      linha.atualizado_em = new Date().toISOString();
      if (c.id) {
        const { error } = await comSessao(() => sb.from('integracoes_contas').update(linha).eq('id', c.id));
        if (error) throw integErro(error);
        return c.id;
      }
      const id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)).replace(/-/g, '').slice(0, 20);
      const { error } = await comSessao(() => sb.from('integracoes_contas').insert({ id, ...linha }));
      if (error) throw integErro(error);
      return id;
    },
    async apagar(id) {
      const { error } = await comSessao(() => sb.from('integracoes_contas').delete().eq('id', id));
      if (error) throw integErro(error);
    },
    // acao: 'testar' (só confere o login na plataforma) ou 'sincronizar' (busca pedidos agora).
    async executar(contaId, acao = 'sincronizar') {
      const { data } = await sb.auth.getSession();
      const tk = data?.session?.access_token;
      if (!tk) throw new Error('Entre de novo no sistema.');
      const q = new URLSearchParams({ acao });
      if (contaId) q.set('conta', contaId);
      const r = await fetch('/api/integracoes/sincronizar?' + q, { method: 'POST', headers: { Authorization: 'Bearer ' + tk } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro || ('Erro ' + r.status));
      return j;
    },
    // IDs públicos do app da Meta para o botão Conectar WhatsApp (coexistência).
    meta() { return { appId: CFG.metaAppId || '', waConfigId: CFG.waConfigId || '' }; },
    // Ações num pedido do iFood/Keeta: motivos, cancelar {codigo,motivo}, pronto, aceitar, recusar {motivo}.
    async acaoPedido(pedido, acao, extra = {}) {
      const { data } = await sb.auth.getSession();
      const tk = data?.session?.access_token;
      if (!tk) throw new Error('Entre de novo no sistema.');
      const r = await fetch('/api/integracoes/acao', { method: 'POST', headers: { Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json' }, body: JSON.stringify({ pedido, acao, ...extra }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro || ('Erro ' + r.status));
      return j;
    },
  });
  window.DG_PLATAFORMA = Object.freeze({ sair: () => sb?.auth.signOut().then(() => location.reload()), importar, integracoes });

  // Faixa fixa no topo quando não é o sistema real, para ninguém confundir.
  function faixaTeste(url) {
    const poe = () => {
      if ($('#dg-teste')) return;
      const f = el('<div id="dg-teste" role="note"></div>');
      f.textContent = 'AMBIENTE DE TESTE (homologação): o que for feito aqui não vale para o sistema real.';
      f.title = 'Banco: ' + String(url || '').replace(/^https:\/\//, '');
      Object.assign(f.style, { position: 'fixed', left: '0', right: '0', bottom: '0', zIndex: '10000', background: '#facc15', color: '#1f1a17',
        font: '600 12px/1.2 system-ui,sans-serif', textAlign: 'center', padding: '6px 10px', letterSpacing: '.02em', pointerEvents: 'none' });
      document.body.appendChild(f);
      document.title = '[TESTE] ' + document.title;
    };
    if (document.body) poe(); else document.addEventListener('DOMContentLoaded', poe);
  }

  /* ---------------- início ---------------- */
  async function inicia() {
    try {
      const r = await fetch('/api/config', { cache: 'no-store' });
      const cfg = await r.json();
      if (!r.ok) throw new Error(cfg.erro || 'Configuração indisponível.');
      if (!window.supabase?.createClient) throw new Error('Não foi possível carregar o Supabase. Confira a internet.');
      CFG = cfg;
      if (cfg.ambiente && cfg.ambiente !== 'producao') faixaTeste(cfg.supabaseUrl);
      sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      });
    } catch (e) {
      document.addEventListener('DOMContentLoaded', () => telaLogin('entrar'));
      setTimeout(() => { telaLogin('entrar'); const m = $('#dg-login .msg'); if (m) { m.textContent = traduz(e); m.classList.add('erro'); } $('#dg-login button').disabled = true; }, 0);
      return;
    }
    let recuperando = false;
    sb.auth.onAuthStateChange((evento, s) => {
      if (evento === 'PASSWORD_RECOVERY') { recuperando = true; sessao = s; telaLogin('nova'); return; }
      if (evento === 'SIGNED_OUT') { location.reload(); return; }
      if (s && !sessao) {
        sessao = s;
        if (!recuperando) fechaLogin();
        resolverLogin();
        setTimeout(botaoSair, 300);
      } else if (s) sessao = s;
    });
    const { data } = await sb.auth.getSession();
    if (!data.session) {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { if (!sessao) telaLogin('entrar'); });
      else if (!sessao) telaLogin('entrar');
    }
  }
  inicia();
})();
