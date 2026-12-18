// Botão "Atualizar leads" do Funil de vendas: lê as conversas do direct do Instagram
// (API oficial, com o token da conta cadastrada em Integrações) e põe na Agenda quem
// conversou e ainda não fechou pedido. O envio das mensagens continua manual.
import { db } from './db.js';
import { GRAPH_VERSION } from './env.js';
import { diaSP } from './integracoes.js';
import type { Conta } from './integracoes.js';
import { perfilInstagram } from './meta-contato.js';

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
  gravar: { id: string; dados: Record<string, any> }[];
  novos: number;
  atualizados: number;
  ignorados: { fechou: number; recusou: number; antigos: number };
}

const ts = (v: unknown) => (typeof v === 'number' ? v : Date.parse(String(v || '')) || 0);
const semArroba = (v: unknown) => String(v || '').trim().replace(/^@/, '').toLowerCase();
export const idLeadInstagram = (igsid: string) => ('ig' + igsid).replace(/[^A-Za-z0-9]/g, '').slice(0, 60);

/** Leads ficam na coleção própria "leads" (não são orçamentos): id 'ig'+IGSID ou 'wa'+telefone.
 * Formato combinado com o webhook (thread Integrações): canal, contato, usuario, nome, telefone, texto,
 * ultimaCliente, ultimaLoja, agendado, status novo|convertido|descartado, clienteId, orcamentoId, crm, criadoEm, atualizadoEm. */
export function planejarLeads(conversas: Conversa[], clientes: Doc[], leads: Doc[], orcamentos: Doc[], pedidos: Doc[], agora: number, dias = 30): PlanoLeads {
  const hoje = diaSP(agora);
  const limite = agora - dias * 86400e3;
  const plano: PlanoLeads = { gravar: [], novos: 0, atualizados: 0, ignorados: { fechou: 0, recusou: 0, antigos: 0 } };
  const vistos = new Set<string>();
  for (const c of conversas) {
    if (!c.contato || vistos.has(c.contato)) continue;
    vistos.add(c.contato);
    if (ts(c.ultimaCliente) < limite) { plano.ignorados.antigos++; continue; }
    const cid: string | null = clientes.find((x) => x.dados.instagramId === c.contato || (!!c.usuario && semArroba(x.dados.instagram) === c.usuario.toLowerCase()))?.id ?? null;
    const id = idLeadInstagram(c.contato);
    const ant = leads.find((l) => l.id === id)?.dados;
    if (cid && !ant) {
      const fechou = pedidos.some((p) => p.dados.clienteId === cid && !p.dados.cancelado && !p.dados.externo?.simulado && ts(p.dados.criadoEm) >= limite)
        || orcamentos.some((o) => o.dados.clienteId === cid && o.dados.status === 'aprovado' && ts(o.dados.fechadoEm || o.dados.atualizadoEm) >= limite);
      if (fechou) { plano.ignorados.fechou++; continue; }
      const recusou = orcamentos.some((o) => o.dados.clienteId === cid && o.dados.status === 'recusado' && ts(o.dados.fechadoEm || o.dados.atualizadoEm) >= ts(c.ultimaCliente));
      if (recusou) { plano.ignorados.recusou++; continue; }
    }
    const base = {
      canal: 'instagram', contato: c.contato, usuario: c.usuario || ant?.usuario || '', nome: c.nome || ant?.nome || '',
      texto: String(c.texto || '').slice(0, 300), ultimaCliente: c.ultimaCliente, ultimaLoja: c.ultimaLoja || '', atualizadoEm: agora,
    };
    if (!ant) {
      plano.gravar.push({ id, dados: { ...base, status: 'novo', agendado: hoje, clienteId: cid || '', criadoEm: agora } });
      plano.novos++;
      continue;
    }
    if (ant.ultimaCliente === c.ultimaCliente && (ant.clienteId || !cid)) continue; // nada mudou
    const fechado = ant.status === 'descartado' || ant.status === 'convertido';
    const voltou = !fechado && ts(c.ultimaCliente) > Math.max(ts(ant.crm?.ultimo), ts(ant.ultimaCliente));
    const crm = voltou && ant.crm ? { ...ant.crm, feitos: {} } : ant.crm;
    plano.gravar.push({ id, dados: { ...ant, ...base, clienteId: ant.clienteId || cid || '', ...(crm ? { crm } : {}), ...(voltou ? { agendado: hoje } : {}) } });
    plano.atualizados++;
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

export async function atualizarLeads(dias = 7) {
  dias = Math.min(30, Math.max(1, Math.round(dias) || 7));
  const ate = Date.now() + 40_000;
  const { data, error } = await db().from('integracoes_contas').select('*').eq('plataforma', 'instagram').eq('ativo', true);
  if (error) throw new Error(error.message);
  const contas = (data ?? []) as Conta[];
  if (!contas.length) throw new Error('Ligue a conta do Instagram da loja em Configurações › Integrações para buscar os leads.');
  const conversas: Conversa[] = [];
  let parcial = false;
  for (const c of contas) { const r = await conversasInstagram(c, dias, ate); conversas.push(...r.conversas); parcial ||= r.parcial; }
  const [clientes, leads, orcamentos, pedidos] = await Promise.all([todos('clientes'), todos('leads'), todos('orcamentos'), todos('pedidos')]);
  const p = planejarLeads(conversas, clientes, leads, orcamentos, pedidos, Date.now(), dias);
  const seg = await marcarSeguidores(contas[0], p.gravar, leads, conversas, ate + 10_000);
  if (p.gravar.length) {
    const r = await db().from('docs').upsert(p.gravar.map((g) => ({ colecao: 'leads', id: g.id, dados: g.dados })), { onConflict: 'colecao,id' });
    if (r.error) throw new Error(r.error.message);
  }
  return { dias, parcial, conversas: conversas.length, pedidosContato: seg, novos: p.novos, atualizados: p.atualizados, ...p.ignorados };
}


/** Pedido de contato = quem não segue a loja e ainda não teve resposta (no app fica em "Pedidos de mensagem").
 * A API não diz a pasta; pergunta is_user_follow_business de quem ainda não tem `segue` no lead. */
export const pedidoDeContato = (l: Record<string, any>) => l.canal !== 'whatsapp' && l.segue === false && !l.ultimaLoja && (l.status || 'novo') === 'novo';

async function marcarSeguidores(conta: Conta, gravar: { id: string; dados: Record<string, any> }[], leads: Doc[], conversas: Conversa[], ate: number): Promise<number> {
  const porId = new Map(gravar.map((g) => [g.id, g]));
  const ants = new Map(leads.map((l) => [l.id, l.dados]));
  const fila: string[] = [];
  for (const c of conversas) {
    const id = idLeadInstagram(c.contato);
    const d = porId.get(id)?.dados ?? ants.get(id);
    if (d && (d.status || 'novo') === 'novo' && typeof d.segue !== 'boolean' && !fila.includes(c.contato)) fila.push(c.contato);
  }
  let i = 0;
  const trabalhador = async () => {
    while (i < fila.length && Date.now() < ate) {
      const igsid = fila[i++];
      const { segue } = await perfilInstagram(conta, igsid);
      if (typeof segue !== 'boolean') continue;
      const id = idLeadInstagram(igsid);
      const g = porId.get(id);
      if (g) g.dados.segue = segue;
      else { const n = { id, dados: { ...ants.get(id), segue } }; gravar.push(n); porId.set(id, n); }
    }
  };
  await Promise.all(Array.from({ length: 8 }, trabalhador));
  return gravar.filter((g) => pedidoDeContato(g.dados)).length;
}
