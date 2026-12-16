// Botão "Atualizar leads" do Funil de vendas: lê as conversas do direct do Instagram
// (API oficial, com o token da conta cadastrada em Integrações) e põe na Agenda quem
// conversou e ainda não fechou pedido. O envio das mensagens continua manual.
import { db } from './db.js';
import { GRAPH_VERSION } from './env.js';
import { diaSP } from './integracoes.js';
import type { Conta } from './integracoes.js';

export interface Conversa {
  contato: string;          // id do cliente no Instagram (IGSID)
  usuario?: string;         // @ sem o @
  nome?: string;
  ultimaCliente: string;    // ISO da última mensagem do cliente
  ultimaLoja?: string;      // ISO da última mensagem da loja
  texto: string;            // última mensagem do cliente
}

interface Doc { id: string; dados: Record<string, any> }

export interface PlanoLeads {
  novosOrcamentos: Record<string, any>[];          // com id
  atualizar: { id: string; dados: Record<string, any> }[];
  ignorados: { fechou: number; recusou: number; antigos: number };
}

const ABERTO = ['rascunho', 'enviado', 'negociacao'];
const somarDias = (dia: string, n: number) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ts = (v: unknown) => (typeof v === 'number' ? v : Date.parse(String(v || '')) || 0);
const semArroba = (v: unknown) => String(v || '').trim().replace(/^@/, '').toLowerCase();

/** Decide o que fazer com as conversas (sem banco nem internet). */
export function planejarLeads(conversas: Conversa[], clientes: Doc[], orcamentos: Doc[], pedidos: Doc[], agora: number, dias = 30): PlanoLeads {
  const hoje = diaSP(agora);
  const limite = agora - dias * 86400e3;
  const plano: PlanoLeads = { novosOrcamentos: [], atualizar: [], ignorados: { fechou: 0, recusou: 0, antigos: 0 } };
  let numero = Math.max(0, ...orcamentos.map((o) => Number(o.dados.numero) || 0));
  const vistos = new Set<string>();
  const existe = new Set(clientes.map((x) => x.id));
  for (const c of conversas) {
    if (!c.contato || vistos.has(c.contato)) continue;
    vistos.add(c.contato);
    if (ts(c.ultimaCliente) < limite) { plano.ignorados.antigos++; continue; }
    const cid: string | null = clientes.find((x) => x.dados.instagramId === c.contato || (!!c.usuario && semArroba(x.dados.instagram) === c.usuario.toLowerCase()))?.id ?? null;
    if (cid) {
      const fechou = pedidos.some((p) => p.dados.clienteId === cid && !p.dados.cancelado && !p.dados.externo?.simulado && ts(p.dados.criadoEm) >= limite)
        || orcamentos.some((o) => o.dados.clienteId === cid && o.dados.status === 'aprovado' && ts(o.dados.fechadoEm || o.dados.atualizadoEm) >= limite);
      if (fechou) { plano.ignorados.fechou++; continue; }
      const recusou = orcamentos.some((o) => o.dados.clienteId === cid && o.dados.status === 'recusado' && ts(o.dados.fechadoEm || o.dados.atualizadoEm) >= ts(c.ultimaCliente));
      if (recusou) { plano.ignorados.recusou++; continue; }
    }
    const lead = { origem: 'direct', contato: c.contato, nome: c.nome || '', usuario: c.usuario || '', texto: String(c.texto || '').slice(0, 300), ultimaCliente: c.ultimaCliente, ultimaLoja: c.ultimaLoja || '', atualizadoEm: agora };
    // Sem cadastro de cliente: o lead fica só no orçamento (Filipe completa o cadastro antes de virar cliente).
    const aberto = orcamentos.find((o) => (cid ? o.dados.clienteId === cid : !existe.has(o.dados.clienteId) && o.dados.lead?.contato === c.contato) && ABERTO.includes(o.dados.status || 'rascunho') && (!o.dados.validade || o.dados.validade >= hoje));
    if (aberto) {
      const d = aberto.dados;
      const antes = d.lead;
      // Cliente escreveu de novo depois do último contato: volta para o começo da sequência.
      const voltou = !antes || ts(c.ultimaCliente) > Math.max(ts(d.crm?.ultimo), ts(antes.ultimaCliente));
      if (!voltou && antes.ultimaCliente === c.ultimaCliente) continue;
      const crm = voltou && d.crm ? { ...d.crm, feitos: Object.fromEntries(Object.entries(d.crm.feitos || {}).filter(([k]) => !k.startsWith('lead'))) } : d.crm;
      const semCli = !cid && d.clienteId ? { clienteId: '', clienteNome: (c.nome || (c.usuario ? '@' + c.usuario : '') || 'Contato do Instagram').trim() } : {};
      plano.atualizar.push({ id: aberto.id, dados: { ...d, ...semCli, ...(crm ? { crm } : {}), lead: { ...lead, agendado: voltou ? hoje : antes.agendado || hoje }, atualizadoEm: agora } });
      continue;
    }
    numero++;
    plano.novosOrcamentos.push({
      id: ('lead' + c.contato).replace(/[^A-Za-z0-9]/g, '').slice(-40) + hoje.replace(/-/g, ''),
      numero, status: 'rascunho', clienteId: cid || '', ...(cid ? {} : { clienteNome: (c.nome || (c.usuario ? '@' + c.usuario : '') || 'Contato do Instagram').trim() }), canal: 'Instagram', validade: somarDias(hoje, 7), itens: [],
      obs: `Lead do direct. Última mensagem: ${lead.texto}`,
      lead: { ...lead, agendado: hoje }, automatico: true, criadoEm: agora, atualizadoEm: agora,
    });
  }
  return plano;
}

// ---------- Instagram (API oficial) ----------
async function getJson(url: string): Promise<any> {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = j?.error?.error_user_msg || j?.error?.message || 'erro desconhecido';
    throw new Error(`O Instagram recusou (${r.status}): ${m}`);
  }
  return j;
}

/** Conversas do direct atualizadas nos últimos `dias` dias.
 * Token do login do Instagram → graph.instagram.com/me; token do login unificado (usuário do sistema)
 * → graph.facebook.com/{id da conta}. Tenta o primeiro e, se a Meta recusar o token, o segundo. */
export async function conversasInstagram(conta: Conta, dias: number, ate = Date.now() + 40_000): Promise<{ eu: string; conversas: Conversa[]; parcial: boolean }> {
  const tk = encodeURIComponent(conta.client_secret || '');
  if (!tk) throw new Error('A conta do Instagram em Integrações está sem o token de acesso.');
  const igId = String(conta.merchant_id || '').trim();
  try { return await conversasEm(`https://graph.instagram.com/${GRAPH_VERSION()}`, 'me', tk, igId, dias, ate); }
  catch (e: any) {
    if (!igId || !/\((400|401|403)\)/.test(String(e?.message))) throw e;
    try { return await conversasEm(`https://graph.facebook.com/${GRAPH_VERSION()}`, igId, tk, igId, dias, ate); }
    catch (e2: any) { throw new Error(String(e2?.message || e2) + ' (antes: ' + String(e?.message || e) + ')'); }
  }
}

async function conversasEm(base: string, no: string, tk: string, igId: string, dias: number, ate: number): Promise<{ eu: string; conversas: Conversa[]; parcial: boolean }> {
  const me = await getJson(`${base}/${no}?fields=${no === 'me' ? 'user_id,username' : 'id,username'}&access_token=${tk}`);
  const eu = new Set([String(me.user_id || ''), String(me.id || ''), igId].filter(Boolean));
  const limite = Date.now() - dias * 86400e3;
  const campos = 'participants,updated_time,messages.limit(6){from,message,created_time}';
  let url: string | null = `${base}/${no}/conversations?platform=instagram&limit=25&fields=${encodeURIComponent(campos)}&access_token=${tk}`;
  const lista: Conversa[] = [];
  let parcial = false;
  for (let pag = 0; url && pag < 40; pag++) {
    if (Date.now() > ate) { parcial = true; break; } // perto do limite de tempo do servidor: devolve o que já tem
    const j: any = await getJson(url);
    let parar = false;
    for (const cv of j.data ?? []) {
      if (Date.parse(cv.updated_time) < limite) { parar = true; break; }
      const outro = (cv.participants?.data ?? []).find((p: any) => !eu.has(String(p.id)) && semArroba(p.username) !== semArroba(me.username));
      if (!outro) continue;
      const msgs: any[] = cv.messages?.data ?? [];
      const doCliente = msgs.filter((m) => String(m.from?.id) === String(outro.id) || (!!outro.username && semArroba(m.from?.username) === semArroba(outro.username)));
      const daLoja = msgs.filter((m) => !doCliente.includes(m));
      if (!doCliente.length) continue; // só a loja escreveu: não é lead
      lista.push({
        contato: String(outro.id), usuario: outro.username || undefined, nome: outro.name || undefined,
        ultimaCliente: doCliente[0].created_time, ultimaLoja: daLoja[0]?.created_time,
        texto: doCliente[0].message || '[mídia]',
      });
    }
    url = parar ? null : j.paging?.next ?? null;
  }
  return { eu: me.username || '', conversas: lista, parcial };
}

async function todos(colecao: string): Promise<Doc[]> {
  const out: Doc[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await db().from('docs').select('id,dados').eq('colecao', colecao).range(de, de + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as Doc[]));
    if ((data ?? []).length < 1000) return out;
  }
}

export async function atualizarLeads(dias = 30) {
  dias = Math.min(30, Math.max(1, Math.round(dias) || 7));
  const ate = Date.now() + 40_000;
  const { data, error } = await db().from('integracoes_contas').select('*').eq('plataforma', 'instagram').eq('ativo', true);
  if (error) throw new Error(error.message);
  const contas = (data ?? []) as Conta[];
  if (!contas.length) throw new Error('Ligue a conta do Instagram da loja em Configurações › Integrações para buscar os leads.');
  const conversas: Conversa[] = [];
  let parcial = false;
  for (const c of contas) { const r = await conversasInstagram(c, dias, ate); conversas.push(...r.conversas); parcial ||= r.parcial; }
  const [clientes, orcamentos, pedidos] = await Promise.all([todos('clientes'), todos('orcamentos'), todos('pedidos')]);
  const p = planejarLeads(conversas, clientes, orcamentos, pedidos, Date.now(), dias);
  const b = db();
  if (p.novosOrcamentos.length) {
    const r = await b.from('docs').upsert(p.novosOrcamentos.map(({ id, ...d }) => ({ colecao: 'orcamentos', id, dados: d })), { onConflict: 'colecao,id', ignoreDuplicates: true });
    if (r.error) throw new Error(r.error.message);
  }
  if (p.atualizar.length) {
    const r = await b.from('docs').upsert(p.atualizar.map((u) => ({ colecao: 'orcamentos', id: u.id, dados: u.dados })), { onConflict: 'colecao,id' });
    if (r.error) throw new Error(r.error.message);
  }
  return { dias, parcial, conversas: conversas.length, novos: p.novosOrcamentos.length, atualizados: p.atualizar.length, ...p.ignorados };
}

// ---------- Limpar leads ----------
const CAMPOS_CLIENTE_LEAD = new Set(['tipo', 'nome', 'instagramId', 'instagram', 'criadoEm', 'atualizadoEm']);

/** Leads ainda não trabalhados (Novo contato, sem itens, sem nenhum "Feito") e os clientes que só existem por causa deles
 * (criados sozinhos com nome/@ do Instagram, sem telefone, sem pedidos nem vendas). */
export function planejarLimpeza(clientes: Doc[], orcamentos: Doc[], pedidos: Doc[], vendas: Doc[]) {
  const orcs = orcamentos.filter((o) => {
    const d = o.dados;
    return !!d.lead && (d.status || 'rascunho') === 'rascunho' && !(d.itens || []).length && !Object.keys(d.crm?.feitos || {}).length;
  });
  const apagaOrc = new Set(orcs.map((o) => o.id));
  const cli = clientes.filter((c) => {
    const d = c.dados;
    if (!d.instagramId || !Object.keys(d).every((k) => CAMPOS_CLIENTE_LEAD.has(k))) return false;
    if (pedidos.some((p) => p.dados.clienteId === c.id) || vendas.some((v) => v.dados.clienteId === c.id)) return false;
    return orcamentos.every((o) => o.dados.clienteId !== c.id || apagaOrc.has(o.id));
  });
  return { orcamentos: orcs.map((o) => o.id), clientes: cli.map((c) => c.id) };
}

export async function limparLeads() {
  const [clientes, orcamentos, pedidos, vendas] = await Promise.all([todos('clientes'), todos('orcamentos'), todos('pedidos'), todos('vendas')]);
  const p = planejarLimpeza(clientes, orcamentos, pedidos, vendas);
  const b = db();
  for (const [colecao, ids] of [['orcamentos', p.orcamentos], ['clientes', p.clientes]] as const) {
    for (let i = 0; i < ids.length; i += 200) {
      const r = await b.from('docs').delete().eq('colecao', colecao).in('id', ids.slice(i, i + 200));
      if (r.error) throw new Error(r.error.message);
    }
  }
  return { orcamentosApagados: p.orcamentos.length, clientesApagados: p.clientes.length };
}
