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
  #dg-login{position:fixed;inset:0;z-index:9999;display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);overflow:auto;
    background:var(--card,#fff);font-family:"Plus Jakarta Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--tx,#1f1a17);font-size:16px;line-height:1.5}
  #dg-login .pic{position:relative;overflow:hidden;min-height:100%;background:var(--acc,#e11d48);background-image:linear-gradient(160deg,rgba(0,0,0,.05),rgba(0,0,0,.35))}
  #dg-login .pic img.fd{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
  #dg-login .pic::after{content:"";position:absolute;inset:auto 0 0 0;height:45%;background:linear-gradient(0deg,rgba(0,0,0,.45),transparent);pointer-events:none}
  #dg-login .sel{display:flex;flex-direction:column;align-items:flex-start;gap:14px;margin-bottom:10px}
  #dg-login .sel img{width:88px;height:88px;object-fit:contain;border-radius:22px}
  #dg-login .sel b{font-size:13px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--mut,#6b625b)}
  #dg-login .sel:empty{display:none}
  #dg-login .pic .fr{position:absolute;left:32px;right:32px;bottom:32px;z-index:1;color:#fff;font-size:26px;font-weight:700;line-height:1.2;letter-spacing:-.01em;text-shadow:0 2px 12px rgba(0,0,0,.25)}
  #dg-login .pic .fr:empty{display:none}
  #dg-login .fc{display:flex;align-items:center;justify-content:center;padding:48px 40px;box-sizing:border-box}
  #dg-login .cx{width:100%;max-width:400px;display:flex;flex-direction:column;gap:18px}
  #dg-login h1{margin:0;font-size:34px;line-height:1.1;font-weight:800;letter-spacing:-.02em}
  #dg-login p.sb{margin:8px 0 0;color:var(--mut,#6b625b);font-size:15px}
  #dg-login label{display:block;font-size:14px;font-weight:600;margin:0 0 6px}
  #dg-login .cp{position:relative}
  #dg-login input{width:100%;height:48px;box-sizing:border-box;padding:0 14px;border:1px solid var(--bd,#cfc6bc);border-radius:10px;font:inherit;font-size:16px;background:var(--card,#fff);color:inherit}
  #dg-login input:focus-visible,#dg-login button:focus-visible,#dg-login a:focus-visible{outline:3px solid color-mix(in srgb,var(--acc,#e11d48) 45%,transparent);outline-offset:2px}
  #dg-login .cp input{padding-right:92px}
  #dg-login .olho{position:absolute;right:2px;top:2px;height:44px;padding:0 14px;border:0;background:transparent;color:var(--acc,#e11d48);font:inherit;font-size:14px;font-weight:700;cursor:pointer}
  #dg-login button.pr{width:100%;height:50px;border:0;border-radius:10px;font:inherit;font-size:16px;font-weight:700;cursor:pointer;background:var(--acc,#e11d48);color:#fff;margin-top:4px}
  #dg-login button.pr:disabled{opacity:.6;cursor:default}
  #dg-login .lk{display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px 16px;font-size:15px}
  #dg-login .lk a{color:var(--acc,#e11d48);cursor:pointer;text-decoration:none;font-weight:600;min-height:32px;display:inline-flex;align-items:center}
  #dg-login .lk a:hover{text-decoration:underline}
  #dg-login .msg{font-size:14px;line-height:1.4;border-radius:10px;padding:12px 14px;background:color-mix(in srgb,var(--acc,#e11d48) 8%,transparent)}
  #dg-login .msg:empty{display:none}
  #dg-login .msg.erro{color:#8c1d13;background:#fdecea}
  #dg-login .cap{color:#7a4300;font-size:13px;margin-top:6px}
  #dg-login .rod{margin:6px 0 0;font-size:13px;color:var(--mut,#6b625b)}
  @media(max-width:760px){
    #dg-login{grid-template-columns:minmax(0,1fr);grid-template-rows:190px auto;align-content:start}
    #dg-login .pic{min-height:190px}
    #dg-login .sel img{width:68px;height:68px;border-radius:18px}
    #dg-login .pic .fr{display:none}
    #dg-login .fc{padding:28px 20px 40px;align-items:flex-start}
    #dg-login h1{font-size:28px}
  }
  #dg-sair{margin-left:8px;border:1px solid currentColor;background:transparent;color:inherit;border-radius:8px;padding:4px 10px;font-size:12px;cursor:pointer;opacity:.75}
  `;

  function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }

  // Logo, cor e razão social de Minha empresa (antes do login o banco não deixa ler: vem de /api/marca)
  let marcaP = null;
  const marca = () => (marcaP ??= fetch('/api/marca').then((r) => (r.ok ? r.json() : {})).catch(() => ({})));
  function poeMarca(w) {
    let v = {};
    try { v = JSON.parse(localStorage.getItem('dg-marca') || '{}') || {}; } catch {}
    const pinta = (m) => {
      const nome = m.razao || m.nome || '';
      if (m.cor) { w.style.setProperty('--acc', m.cor); document.documentElement.style.setProperty('--acc', m.cor); }
      const sel = $('.sel', w);
      if (sel) {
        sel.innerHTML = (m.logo ? '<img alt="">' : '') + (nome ? '<b></b>' : '');
        if (m.logo) $('img', sel).src = m.logo;
        if (nome) $('b', sel).textContent = nome;
      }
      const pic = $('.pic', w);
      if (pic) {
        let im = $('img.fd', pic);
        if (m.login) { if (!im) { im = el('<img class="fd" alt="">'); pic.prepend(im); } if (im.getAttribute('src') !== m.login) im.src = m.login; }
        else im?.remove();
      }
      const fr = $('.fr', w); if (fr) fr.textContent = m.loginFrase || '';
      if (nome) document.title = 'Entrar · ' + nome;
    };
    if (v.cor || v.nome || v.login) pinta(v);
    marca().then((m) => {
      try { localStorage.setItem('dg-marca', JSON.stringify({ ...v, cor: m.cor || v.cor || '', nome: m.nome || v.nome || '', razao: m.razao || v.razao || '', logo: m.logo || '', login: m.login || '', loginFrase: m.loginFrase || '' })); } catch {}
      if (!m.nome && !m.cor && !m.logo && !m.login) return;
      pinta(m);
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
    w.innerHTML = `<div class="pic"><div class="fr"></div></div>
      <div class="fc"><form class="cx" novalidate>
      <div class="sel"></div>
      <div><h1 id="dg-lt"></h1><p class="sb"></p></div>
      <div class="msg" role="status"></div>
      ${modo === 'criar' ? '<div><label for="dg-nome">Seu nome</label><input id="dg-nome" autocomplete="name" required></div>' : ''}
      ${modo !== 'nova' ? '<div><label for="dg-email">E-mail</label><input id="dg-email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" placeholder="seu@email.com" required></div>' : ''}
      ${modo !== 'esqueci' ? `<div><label for="dg-senha">Senha</label><div class="cp"><input id="dg-senha" type="password" minlength="8" autocomplete="${modo === 'entrar' ? 'current-password' : 'new-password'}" required><button type="button" class="olho" aria-label="Mostrar senha">Mostrar</button></div><div class="cap" role="status" hidden>Caps Lock está ativado.</div></div>` : ''}
      <button type="submit" class="pr"></button>
      <div class="lk">${modo === 'entrar' ? '<a data-m="esqueci" tabindex="0" role="button">Esqueci a senha</a><a data-m="criar" tabindex="0" role="button">Criar conta</a>' : modo !== 'nova' ? '<a data-m="entrar" tabindex="0" role="button">Voltar para entrar</a>' : ''}</div>
      <p class="rod">Acesso só para a equipe. Quem cria conta precisa ser liberado pelo administrador.</p>
      </form></div>`;
    $('#dg-lt', w).textContent = t;
    poeMarca(w);
    $('p.sb', w).textContent = d;
    $('button.pr', w).textContent = { entrar: 'Entrar', criar: 'Criar conta', esqueci: 'Enviar link', nova: 'Salvar senha' }[modo];
    const olho = $('.olho', w), sn = $('#dg-senha', w);
    if (olho && sn) {
      olho.onclick = () => { const ver = sn.type === 'password'; sn.type = ver ? 'text' : 'password'; olho.textContent = ver ? 'Ocultar' : 'Mostrar'; olho.setAttribute('aria-label', ver ? 'Ocultar senha' : 'Mostrar senha'); sn.focus(); };
      sn.addEventListener('keyup', (e) => { const c = $('.cap', w); if (c && e.getModifierState) c.hidden = !e.getModifierState('CapsLock'); });
    }
    const msg = $('.msg', w);
    const mostra = (texto, erro) => { msg.textContent = texto; msg.classList.toggle('erro', !!erro); };
    if (aviso) mostra(aviso, false);
    w.querySelectorAll('[data-m]').forEach((a) => { a.onclick = () => telaLogin(a.dataset.m); a.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); telaLogin(a.dataset.m); } }; });
    const f = $('form', w);
    (f.querySelector('input') || {}).focus?.();
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const b = $('button.pr', w); b.disabled = true; mostra('');
      const email = $('#dg-email', w)?.value.trim();
      const senha = $('#dg-senha', w)?.value;
      try {
        if (modo === 'entrar') {
          marcaEntrada();
          const { error } = await sb.auth.signInWithPassword({ email, password: senha });
          if (error) throw error;
        } else if (modo === 'criar') {
          const nome = $('#dg-nome', w).value.trim();
          if (!nome) throw new Error('Informe o seu nome.');
          if ((senha || '').length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
          const { data, error } = await sb.auth.signUp({ email, password: senha, options: { data: { nome }, emailRedirectTo: location.origin + '/gestao' } });
          if (error) throw error;
          if (data.session) marcaEntrada();
          if (!data.session) { telaLogin('entrar', 'Conta criada. Confirme pelo link que enviamos para o seu e-mail e depois entre.'); return; }
        } else if (modo === 'esqueci') {
          const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/gestao' });
          if (error) throw error;
          mostra('Se o e-mail estiver cadastrado, o link chega em alguns minutos.');
        } else if (modo === 'nova') {
          if ((senha || '').length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
          const { error } = await sb.auth.updateUser({ password: senha });
          if (error) throw error;
          marcaEntrada();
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

  /* ---------------- sessão: tempo sem uso e tempo máximo ----------------
     Sem isso o Supabase mantém a pessoa conectada para sempre (o token se renova sozinho).
     Os limites vêm de Minha empresa > Segurança (config/empresa.sessaoInativa em minutos e
     sessaoMax em horas; 0 = sem limite) e ficam guardados no aparelho para valer já na abertura. */
  const SESS_PAD = { inativoMin: 60, maxHoras: 12 };
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const lsSet = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (_) {} };
  function sessCfg() {
    let c = {}; try { c = JSON.parse(lsGet('dg-sessao-cfg') || '{}') || {}; } catch (_) {}
    const n = (v, d) => (v === 0 || v === '0' ? 0 : Number(v) > 0 ? Number(v) : d);
    return { inativoMin: n(c.inativoMin, SESS_PAD.inativoMin), maxHoras: n(c.maxHoras, SESS_PAD.maxHoras) };
  }
  function sessaoCfg(emp) {
    if (!emp) return;
    const c = { inativoMin: emp.sessaoInativa ?? SESS_PAD.inativoMin, maxHoras: emp.sessaoMax ?? SESS_PAD.maxHoras };
    lsSet('dg-sessao-cfg', JSON.stringify(c));
  }
  let ultUso = 0;
  const marcaUso = (forca) => { const t = Date.now(); if (!forca && t - ultUso < 10000) return; ultUso = t; lsSet('dg-uso', String(t)); };
  const marcaEntrada = () => { lsSet('dg-entrou', String(Date.now())); marcaUso(true); lsSet('dg-motivo', null); };
  const plural = (n, um, varios) => n + ' ' + (n === 1 ? um : varios);
  function motivoExpirou() {
    const c = sessCfg(), agora = Date.now();
    const uso = Number(lsGet('dg-uso')) || 0, ent = Number(lsGet('dg-entrou')) || 0;
    if (c.inativoMin && uso && agora - uso > c.inativoMin * 60000) return `Sua sessão foi encerrada depois de ${c.inativoMin >= 60 && c.inativoMin % 60 === 0 ? plural(c.inativoMin / 60, 'hora', 'horas') : c.inativoMin + ' minutos'} sem uso. Entre de novo.`;
    if (c.maxHoras && ent && agora - ent > c.maxHoras * 3600000) return `Por segurança, é preciso entrar de novo a cada ${plural(c.maxHoras, 'hora', 'horas')}.`;
    return '';
  }
  let encerrando = false;
  async function encerra(motivo) {
    if (encerrando) return; encerrando = true;
    lsSet('dg-motivo', motivo); lsSet('dg-entrou', null); lsSet('dg-uso', null);
    try { await sb.auth.signOut({ scope: 'local' }); } catch (_) {}
    location.reload();
  }
  function avisoSaida(seg) {
    let a = $('#dg-sess');
    if (!a) {
      a = el(`<div id="dg-sess" role="alertdialog" aria-live="assertive" style="position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;background:rgba(20,10,15,.45);font-family:inherit">
        <div style="background:#fff;color:#1f1416;border-radius:16px;padding:24px;max-width:360px;width:calc(100% - 32px);box-shadow:0 20px 60px rgba(0,0,0,.25);text-align:center">
        <b style="font-size:18px;display:block;margin-bottom:8px">Ainda está aí?</b><p style="margin:0 0 16px;color:#5b4a50;font-size:15px">Por segurança, a sessão vai fechar em <b class="s"></b> segundos.</p>
        <button type="button" style="background:var(--acc,#e11d48);color:#fff;border:0;border-radius:10px;padding:12px 18px;font:inherit;font-weight:700;cursor:pointer;width:100%">Continuar conectado</button></div></div>`);
      a.querySelector('button').onclick = () => { marcaUso(true); a.remove(); };
      document.body.appendChild(a);
      a.querySelector('button').focus();
    }
    a.querySelector('.s').textContent = Math.max(0, Math.ceil(seg));
  }
  function vigiaSessao() {
    if (!sessao || encerrando) return;
    const m = motivoExpirou();
    if (m) { encerra(m); return; }
    const c = sessCfg();
    const uso = Number(lsGet('dg-uso')) || Date.now();
    const falta = c.inativoMin ? c.inativoMin * 60000 - (Date.now() - uso) : Infinity;
    if (falta <= 60000) avisoSaida(falta / 1000); else $('#dg-sess')?.remove();
  }
  ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'].forEach((ev) => addEventListener(ev, () => { if (sessao && !$('#dg-sess')) marcaUso(); }, { passive: true, capture: true }));
  setInterval(vigiaSessao, 1000);

  function botaoSair() {
    if ($('#dg-sair')) return;
    const alvo = $('#quem')?.parentElement || $('header') || document.body;
    const b = el('<button id="dg-sair" type="button" title="Sair da conta">Sair</button>');
    b.onclick = async () => { lsSet('dg-entrou', null); lsSet('dg-uso', null); await sb.auth.signOut(); location.reload(); };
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

  // Ao abrir, pedidos e vendas vêm só dos últimos 90 dias (mais os pedidos em aberto e as encomendas).
  // O histórico inteiro vem quando a tela pede (Relatórios, Financeiro, Clientes...): historico().
  const JANELA_DIAS = 90;
  let historicoTodo = false;
  const diaLimite = () => { const d = new Date(); d.setDate(d.getDate() - JANELA_DIAS); return d.toISOString().slice(0, 10); };
  const FILTRO_RECENTE = {
    pedidos: (q, d) => q.or(`dados->>entrega.gte.${d},dados->>entrega.is.null,dados->>etapa.is.null,dados->>etapa.neq.entregue,dados->>origem.eq.encomenda`),
    vendas: (q, d) => q.or(`dados->>dia.gte.${d},dados->>dia.is.null`),
  };
  async function baixa(col, filtro, rotulo = col) {
    const mapa = new Map();
    const PAG = 1000; const t0 = performance.now(); let kb = 0;
    for (let de = 0; ; de += PAG) {
      const { data, error } = await comSessao(() => { let q = sb.from('docs').select('id,dados').eq('colecao', col); if (filtro) q = filtro(q); return q.order('id').range(de, de + PAG - 1); });
      if (error) throw erroBanco(error);
      data.forEach((r) => { mapa.set(r.id, r.dados || {}); kb += JSON.stringify(r.dados || {}).length / 1024; });
      if (data.length < PAG) break;
    }
    (window.DG_DIAG ||= {})[rotulo] = { ms: Math.round(performance.now() - t0), n: mapa.size, kb: Math.round(kb) };
    return mapa;
  }
  let historicoP = null;
  function historico() {
    if (historicoTodo) return Promise.resolve();
    historicoP ??= (async () => {
      for (const col of Object.keys(FILTRO_RECENTE)) {
        if (!carregadas.has(col)) continue;
        await carregadas.get(col);
        const tudo = await baixa(col, null, col + ' (histórico)');
        const m = cache.get(col);
        tudo.forEach((v, id) => { if (!m.has(id)) m.set(id, v); });
        avisa(col);
      }
      historicoTodo = true;
    })().catch((e) => { historicoP = null; throw e; });
    return historicoP;
  }

  async function carrega(col) {
    if (!carregadas.has(col)) {
      carregadas.set(col, (async () => {
        const f = !historicoTodo && FILTRO_RECENTE[col];
        const mapa = await baixa(col, f ? (q) => f(q, diaLimite()) : null).catch((e) => { carregadas.delete(col); throw e; });
        cache.set(col, mapa);
      })());
    }
    return carregadas.get(col);
  }
  // Um documento só (ex.: config/empresa), sem baixar a coleção inteira: config/login guarda uma foto grande.
  const docsSoltos = new Map();
  function carregaDoc(col, id) {
    if (carregadas.has(col)) return carregadas.get(col);
    const k = col + '/' + id;
    if (!docsSoltos.has(k)) {
      docsSoltos.set(k, (async () => {
        const { data, error } = await comSessao(() => sb.from('docs').select('id,dados').eq('colecao', col).eq('id', id).maybeSingle());
        if (error) { docsSoltos.delete(k); throw erroBanco(error); }
        if (!cache.has(col)) cache.set(col, new Map());
        if (data) cache.get(col).set(id, data.dados || {}); else cache.get(col).delete(id);
      })());
    }
    return docsSoltos.get(k);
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
        async update(parcial) { await carregaDoc(col, id); const at = cache.get(col)?.get(id) || {}; await grava(col, id, { ...at, ...parcial }); },
        async delete() { await apaga(col, id); },
        async get() { await carregaDoc(col, id); const d = cache.get(col)?.get(id); return { id, exists: !!d, data: () => (d ? { ...d } : undefined) }; },
        onSnapshot(fn, erro) {
          let vivo = true;
          const dispara = () => { if (!vivo) return; const d = cache.get(col)?.get(id); fn({ id, exists: !!d, data: () => (d ? { ...d } : undefined) }); };
          const solta = ouve(col, dispara);
          carregaDoc(col, id).then(() => { ligaAoVivo(); dispara(); }).catch((e) => erro?.(e));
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
    if (document.visibilityState === 'visible' && sb && sessao) { vigiaSessao(); if (!encerrando) sb.auth.getSession().catch(() => {}); }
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
  // PDF próprio do catálogo: o servidor dá um endereço assinado e o arquivo vai direto para o Storage do Supabase
  // (bucket público 'catalogos'), sem passar pela Vercel (limite de 4,5 MB).
  async function marcaPost(corpo) {
    const { data } = await sb.auth.getSession();
    const r = await fetch('/api/marca', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (data.session?.access_token || '') }, body: JSON.stringify(corpo) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erro || ('Erro ' + r.status));
    return j;
  }
  const catalogoPdf = Object.freeze({
    async enviar(catalogo, arquivo) {
      const j = await marcaPost({ acao: 'catalogo-pdf', catalogo, nome: arquivo.name });
      const { error } = await sb.storage.from('catalogos').uploadToSignedUrl(j.path, j.token, arquivo, { contentType: 'application/pdf', upsert: true });
      if (error) throw new Error(/size|large|maximum/i.test(error.message) ? 'O arquivo passou de 50 MB.' : error.message);
      return { path: j.path, url: j.url };
    },
    async apagar(path) { if (path) await marcaPost({ acao: 'catalogo-pdf-apagar', path }); },
  });
  window.DG_PLATAFORMA = Object.freeze({ catalogoPdf, sair: () => { lsSet('dg-entrou', null); lsSet('dg-uso', null); return sb?.auth.signOut().then(() => location.reload()); }, sessao: sessaoCfg, importar, integracoes, historico, temHistorico: () => historicoTodo });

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
      setTimeout(() => { telaLogin('entrar'); const m = $('#dg-login .msg'); if (m) { m.textContent = traduz(e); m.classList.add('erro'); } $('#dg-login button.pr').disabled = true; }, 0);
      return;
    }
    let recuperando = false;
    sb.auth.onAuthStateChange((evento, s) => {
      if (evento === 'PASSWORD_RECOVERY') { recuperando = true; sessao = s; marcaEntrada(); telaLogin('nova'); return; }
      if (evento === 'SIGNED_OUT') { location.reload(); return; }
      if (s && !sessao) {
        if (!recuperando) {
          // sessão de antes desta mudança: começa a contar agora
          if (!lsGet('dg-entrou')) lsSet('dg-entrou', String(Date.now()));
          if (!lsGet('dg-uso')) marcaUso(true);
          const m = motivoExpirou();
          if (m) { sessao = s; encerra(m); return; }
        }
        sessao = s;
        marcaUso(true);
        if (!recuperando) fechaLogin();
        resolverLogin();
        setTimeout(botaoSair, 300);
      } else if (s) sessao = s;
    });
    const { data } = await sb.auth.getSession();
    if (!data.session) {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { if (!sessao) telaLogin('entrar', lsGet('dg-motivo') || undefined); });
      else if (!sessao) telaLogin('entrar', lsGet('dg-motivo') || undefined);
    }
  }
  inicia();
})();
