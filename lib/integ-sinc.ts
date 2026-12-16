// Busca os eventos do iFood e da Keeta e grava os pedidos na tabela docs (coleção pedidos).
import { db } from './db.js';
import { proximoNumero } from './delivery-db.js';
import { acharClienteDaPlataforma, aplicarDisputa, aplicarEvento, converter, ehDisputa, ehNovo, foneReal, idPedido, lerEvento, precisaDespachar, type Conta, type Evento } from './integracoes.js';
import { buscarEventos, confirmarEventos, confirmarPedido, despacharPedido, detalhesPedido, ErroPlataforma, listarLojas, pedirToken, statusLoja } from './integ-api.js';

export interface Resumo { conta: string; nome: string; plataforma: string; ok: boolean; eventos: number; novos: number; atualizados: number; despachados: number; erro?: string; avisos: string[]; lojas?: { id: string; nome: string; status?: string; aberta?: boolean }[] }

export async function contas(id?: string): Promise<Conta[]> {
  let q = db().from('integracoes_contas').select('*');
  q = id ? q.eq('id', id) : q.eq('ativo', true).in('plataforma', ['ifood', 'keeta']);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []).map((c: any) => ({ ...c, rotas: c.rotas ?? {} })) as Conta[];
}

async function estado(id: string): Promise<Record<string, any>> {
  const { data, error } = await db().from('integracoes_estado').select('*').eq('conta_id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ?? {};
}
async function gravaEstado(id: string, campos: Record<string, any>) {
  const { error } = await db().from('integracoes_estado').upsert({ conta_id: id, ...campos, atualizado_em: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

export async function token(c: Conta, forcar = false): Promise<string> {
  const e = await estado(c.id);
  if (!forcar && e.token && Date.parse(e.token_expira) > Date.now() + 120_000) return e.token;
  const t = await pedirToken(c);
  await gravaEstado(c.id, { token: t.token, token_expira: new Date(t.expira).toISOString() });
  return t.token;
}

export async function lerPedido(id: string): Promise<Record<string, any> | null> {
  const { data, error } = await db().from('docs').select('dados').eq('colecao', 'pedidos').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.dados as Record<string, any>) ?? null;
}
export async function gravarPedido(id: string, dados: Record<string, any>, novo: boolean) {
  const r = novo
    ? await db().from('docs').upsert({ colecao: 'pedidos', id, dados }, { onConflict: 'colecao,id', ignoreDuplicates: true })
    : await db().from('docs').update({ dados }).eq('colecao', 'pedidos').eq('id', id);
  if (r.error) throw new Error(r.error.message);
}

/** Acha o cliente do pedido (id da plataforma, CPF ou telefone real) ou cadastra um novo. Devolve o id. */
async function clienteDoPedido(plataforma: Conta['plataforma'], cli: { nome: string; telefone: string; endereco: string; idPlataforma?: string; cpf?: string; bairro?: string }, agora: number): Promise<string> {
  if (!cli.nome && !cli.idPlataforma) return '';
  const { data, error } = await db().from('docs').select('id,dados').eq('colecao', 'clientes').range(0, 9999);
  if (error) throw new Error(error.message);
  const lista = (data ?? []) as { id: string; dados: Record<string, any> }[];
  const campo = plataforma === 'ifood' ? 'ifoodId' : 'keetaId';
  const nomePlat = plataforma === 'ifood' ? 'iFood' : 'Keeta';
  const achado = acharClienteDaPlataforma(lista, plataforma, cli);
  if (achado) {
    const d = lista.find((c) => c.id === achado)!.dados;
    const mud: Record<string, any> = {};
    if (cli.idPlataforma && !d[campo]) mud[campo] = cli.idPlataforma;
    if (cli.endereco && !d.endereco) mud.endereco = cli.endereco;
    if (cli.cpf && !d.cpf) mud.cpf = cli.cpf;
    if (Object.keys(mud).length) {
      const r = await db().from('docs').update({ dados: { ...d, ...mud, atualizadoEm: agora } }).eq('colecao', 'clientes').eq('id', achado);
      if (r.error) throw new Error(r.error.message);
    }
    return achado;
  }
  const id = `${plataforma}c${(cli.idPlataforma || String(agora)).replace(/[^A-Za-z0-9]/g, '').slice(0, 24)}`;
  const r = await db().from('docs').upsert({ colecao: 'clientes', id, dados: {
    tipo: 'pf', nome: cli.nome || `Cliente ${nomePlat}`, telefone: foneReal(plataforma, cli.telefone), email: '', endereco: cli.endereco || '',
    ...(cli.cpf ? { cpf: cli.cpf } : {}), ...(cli.idPlataforma ? { [campo]: cli.idPlataforma } : {}), origem: plataforma,
    obs: `Cadastrado sozinho pelo pedido do ${nomePlat}.${plataforma === 'ifood' ? ' O iFood não informa o telefone do cliente (o 0800 muda a cada pedido).' : ''}`,
    criadoEm: agora, atualizadoEm: agora,
  } }, { onConflict: 'colecao,id', ignoreDuplicates: true });
  if (r.error) throw new Error(r.error.message);
  return id;
}

/** Sincroniza uma conta. testar = só confere o login na plataforma. */
async function testarMeta(c: Conta, res: Resumo): Promise<Resumo> {
  const v = process.env.META_GRAPH_VERSION || 'v23.0';
  // Instagram: token do "login do Instagram" usa graph.instagram.com; token do login unificado (Facebook Login for Business) usa graph.facebook.com/{id da conta}.
  const urls = c.plataforma === 'whatsapp'
    ? [`https://graph.facebook.com/${v}/${encodeURIComponent(c.merchant_id)}?fields=display_phone_number,verified_name`]
    : [`https://graph.instagram.com/${v}/me?fields=username,name`, ...(c.merchant_id ? [`https://graph.facebook.com/${v}/${encodeURIComponent(c.merchant_id)}?fields=username,name`] : [])];
  try {
    if (!c.merchant_id && c.plataforma === 'whatsapp') throw new Error('Preencha o ID do número de telefone.');
    let r: Response | undefined; let j: any = {};
    for (const url of urls) {
      r = await fetch(url, { headers: { Authorization: `Bearer ${c.client_secret}` }, signal: AbortSignal.timeout(10000) });
      j = await r.json().catch(() => ({}));
      if (r.ok) break;
    }
    r = r!;
    if (!r.ok) throw new Error(`A Meta respondeu ${r.status}: ${j?.error?.message || 'erro'}`);
    res.ok = true;
    res.avisos.push(c.plataforma === 'whatsapp' ? `Número ${j.display_phone_number || ''} (${j.verified_name || ''})` : `Conta @${j.username || ''}`);
    await gravaEstado(c.id, { ultimo_ok: new Date().toISOString(), ultimo_erro: null });
  } catch (e: any) {
    res.erro = e?.message || String(e);
    await gravaEstado(c.id, { ultimo_erro: res.erro!.slice(0, 900) });
  }
  return res;
}

export async function sincronizarConta(c: Conta, testar = false): Promise<Resumo> {
  const res: Resumo = { conta: c.id, nome: c.nome, plataforma: c.plataforma, ok: false, eventos: 0, novos: 0, atualizados: 0, despachados: 0, avisos: [] };
  if (c.plataforma === 'whatsapp' || c.plataforma === 'instagram') return testar ? testarMeta(c, res) : { ...res, ok: true };
  const agora = Date.now();
  try {
    let tk = await token(c, testar);
    if (testar) {
      try { res.lojas = await listarLojas(c, tk); } catch (e: any) { res.avisos.push(`Não deu para listar as lojas: ${e.message}`); }
      if (!res.lojas?.length && c.plataforma === 'ifood' && c.merchant_id) {
        res.lojas = String(c.merchant_id).split(/[\s,;]+/).filter(Boolean).map((id) => ({ id, nome: c.nome || 'Loja' }));
      }
      for (const l of res.lojas ?? []) {
        try { const st = await statusLoja(c, tk, l.id); l.status = st.texto; l.aberta = st.aberta; } catch (e: any) { l.status = `Status indisponível: ${e.message}`; }
      }
      res.ok = true; await gravaEstado(c.id, { ultimo_ok: new Date().toISOString(), ultimo_erro: null }); return res;
    }
    let brutos: any[];
    try { brutos = await buscarEventos(c, tk); }
    catch (e) { if (e instanceof ErroPlataforma && e.status === 401) { tk = await token(c, true); brutos = await buscarEventos(c, tk); } else throw e; }

    const eventos = brutos.map((b) => lerEvento(c.plataforma, b)).filter(Boolean) as Evento[];
    res.eventos = eventos.length;
    const porPedido = new Map<string, Evento[]>();
    for (const e of eventos) porPedido.set(e.orderId, [...(porPedido.get(e.orderId) ?? []), e]);

    const processados: Evento[] = [];
    for (const [orderId, evs] of porPedido) {
      evs.sort((a, b) => a.quando - b.quando);
      try {
        const id = idPedido(c.plataforma, orderId);
        let dados = await lerPedido(id);
        const novo = !dados;
        if (!dados) {
          const det = await detalhesPedido(c, tk, orderId);
          const conv = converter(c.plataforma, det, c, agora);
          let clienteId = '';
          try { clienteId = await clienteDoPedido(c.plataforma, conv.cliente, agora); } catch (e: any) { res.avisos.push(`Cliente do pedido ${conv.dados.codigo}: ${e.message}`); }
          dados = { ...conv.dados, ...(clienteId ? { clienteId } : {}), numero: await proximoNumero() };
        }
        for (const e of evs) dados = ehDisputa(e.codigo) ? aplicarDisputa(dados!, c.plataforma, e) : aplicarEvento(dados!, c.plataforma, e.codigo, e.quando) ?? dados;
        await gravarPedido(id, dados!, novo);
        if (novo) res.novos++; else res.atualizados++;
        if (c.confirmar_auto && !dados!.cancelado && evs.some((e) => ehNovo(c.plataforma, e.codigo))) {
          try { await confirmarPedido(c, tk, orderId); } catch (e: any) { res.avisos.push(`Não deu para aceitar o pedido ${dados!.codigo}: ${e.message}`); }
        }
        processados.push(...evs);
      } catch (e: any) {
        res.avisos.push(`Pedido ${orderId}: ${e.message}`);
      }
    }
    // Eventos que não reconhecemos também são confirmados, senão a plataforma manda de novo para sempre.
    const conhecidos = new Set(eventos.map((e) => e.id));
    const extras = brutos.filter((b) => !conhecidos.has(String(b?.id ?? b?.eventId ?? ''))).map((b) => ({ id: String(b?.id ?? b?.eventId ?? ''), orderId: String(b?.orderId ?? ''), codigo: String(b?.code ?? b?.eventType ?? '') })).filter((x) => x.id);
    await confirmarEventos(c, tk, [...processados.map((e) => ({ id: e.id, orderId: e.orderId, codigo: e.codigo })), ...extras]);

    // Entregador da loja pegou o pedido: avisa a plataforma que saiu para entrega.
    if (c.avisar_saida) {
      const { data, error } = await db().from('docs').select('id,dados').eq('colecao', 'pedidos').like('id', `${c.plataforma}-%`).eq('dados->externo->>contaId', c.id).neq('dados->>etapa', 'entregue');
      if (error) throw new Error(error.message);
      for (const p of data ?? []) {
        const d = p.dados as Record<string, any>;
        if (!precisaDespachar(d)) continue;
        try {
          await despacharPedido(c, tk, d.externo.orderId);
          await gravarPedido(p.id, { ...d, externo: { ...d.externo, despachadoEm: Date.now() }, atualizadoEm: Date.now() }, false);
          res.despachados++;
        } catch (e: any) { res.avisos.push(`Não deu para avisar a saída do pedido ${d.codigo}: ${e.message}`); }
      }
    }
    res.ok = true;
    const e = await estado(c.id);
    await gravaEstado(c.id, {
      ultima_sync: new Date().toISOString(), ultimo_ok: new Date().toISOString(), ultimo_erro: res.avisos.length ? res.avisos.slice(0, 3).join(' | ').slice(0, 900) : null,
      pedidos: (e.pedidos ?? 0) + res.novos, eventos: (e.eventos ?? 0) + res.eventos,
    });
  } catch (e: any) {
    res.erro = e?.message || String(e);
    try { await gravaEstado(c.id, { ultima_sync: new Date().toISOString(), ultimo_erro: res.erro!.slice(0, 900) }); } catch { /* sem banco */ }
  }
  return res;
}

export async function sincronizarTudo(contaId?: string, testar = false): Promise<Resumo[]> {
  const l = await contas(contaId);
  return Promise.all(l.map((c) => sincronizarConta(c, testar)));
}
