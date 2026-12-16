// Mensagem nova no WhatsApp ou no Instagram → orçamento em "Novo contato" nas Encomendas.
// WhatsApp cria o cliente (vem telefone e nome). Instagram NÃO cria cliente (regra do Filipe, 2026-12-16): só vem o @,
// então vira lead no orçamento (clienteId '' + lead.contato = IGSID, mesmo formato do "Atualizar leads" do Funil)
// e só vira cliente quando ele completar o cadastro.
import { db } from './db.js';
import { novoId } from './delivery-db.js';
import { diaSP } from './integracoes.js';
import type { Conta } from './integracoes.js';
import type { MensagemRecebida } from './meta.js';

/** DDD + últimos 8 dígitos: casa (47) 99999-1234, 5547999991234 e 554799991234. */
export const chaveFone = (t: string) => {
  const d = String(t || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : '';
};

const somarDias = (dia: string, n: number) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ABERTO = ['rascunho', 'enviado', 'negociacao'];

export interface Cli { id: string; telefone?: string; instagramId?: string; instagram?: string; nome?: string }
export interface Orc { id: string; clienteId?: string; status?: string; validade?: string; numero?: number; leadContato?: string }

export interface Plano {
  clienteId: string | null;             // cliente já cadastrado
  novoCliente: Record<string, any> | null;
  orcamentoAberto: string | null;        // já existe conversa em andamento: só anota
  criarOrcamento: boolean;
  clienteNome?: string;                  // lead do Instagram sem cliente: nome ou @usuario
  lead?: Record<string, any>;            // só Instagram
}

/** Decide o que fazer com a mensagem (sem banco). */
export function planejar(m: Pick<MensagemRecebida, 'canal' | 'contato' | 'nome'>, clientes: Cli[], orcamentos: Orc[], hoje: string, perfil?: { nome?: string; usuario?: string }): Plano {
  const achado = m.canal === 'whatsapp'
    ? clientes.find((c) => chaveFone(c.telefone || '') && chaveFone(c.telefone || '') === chaveFone(m.contato))
    : clientes.find((c) => c.instagramId === m.contato || (!!perfil?.usuario && String(c.instagram || '').replace(/^@/, '').toLowerCase() === perfil.usuario.toLowerCase()));
  const vale = (o: Orc) => ABERTO.includes(o.status || 'rascunho') && (!o.validade || o.validade >= hoje);
  const aberto = achado
    ? orcamentos.find((o) => o.clienteId === achado.id && vale(o))
    : m.canal === 'instagram' ? orcamentos.find((o) => !o.clienteId && o.leadContato === m.contato && vale(o)) : undefined;
  if (aberto) return { clienteId: achado?.id ?? null, novoCliente: null, orcamentoAberto: aberto.id, criarOrcamento: false };
  const nome = (m.nome || perfil?.nome || (perfil?.usuario ? '@' + perfil.usuario : '') || '').trim();
  if (m.canal === 'instagram') {
    return {
      clienteId: achado?.id ?? null, novoCliente: null, orcamentoAberto: null, criarOrcamento: true,
      clienteNome: achado ? undefined : (nome || 'Contato do Instagram'),
      lead: { origem: 'direct', contato: m.contato, nome: perfil?.nome || m.nome || '', usuario: perfil?.usuario || '' },
    };
  }
  return {
    clienteId: achado?.id ?? null,
    novoCliente: achado ? null : {
      tipo: 'pf',
      nome: nome || (m.canal === 'whatsapp' ? 'Contato do WhatsApp' : 'Contato do Instagram'),
      ...(m.canal === 'whatsapp' ? { telefone: m.contato } : { instagramId: m.contato, ...(perfil?.usuario ? { instagram: '@' + perfil.usuario } : {}) }),
      obs: `Cadastrado sozinho por uma mensagem no ${m.canal === 'whatsapp' ? 'WhatsApp' : 'Instagram'}.`,
    },
    orcamentoAberto: null,
    criarOrcamento: true,
  };
}

/** Orçamento novo em "Novo contato", com a primeira mensagem nas observações. */
export function novoOrcamento(clienteId: string, m: Pick<MensagemRecebida, 'canal' | 'texto'>, numero: number, hoje: string, agora: number, extra?: { clienteNome?: string; lead?: Record<string, any> }) {
  const texto = String(m.texto || '').slice(0, 300);
  return {
    ...(extra?.clienteNome ? { clienteNome: extra.clienteNome } : {}),
    ...(extra?.lead ? { lead: { ...extra.lead, texto, ultimaCliente: new Date(agora).toISOString(), ultimaLoja: '', atualizadoEm: agora, agendado: hoje } } : {}),
    numero, status: 'rascunho', clienteId, canal: m.canal === 'whatsapp' ? 'WhatsApp' : 'Instagram',
    validade: somarDias(hoje, 7), itens: [], proximoContato: hoje,
    obs: `Primeira mensagem (${m.canal === 'whatsapp' ? 'WhatsApp' : 'Instagram'}): ${String(m.texto || '').slice(0, 500)}`,
    automatico: true, criadoEm: agora, atualizadoEm: agora,
  };
}

async function perfilInstagram(conta: Conta, igsid: string): Promise<{ nome?: string; usuario?: string }> {
  // Tenta o token do login do Instagram e, se não servir, o do login unificado (graph.facebook.com).
  for (const host of ['graph.instagram.com', 'graph.facebook.com']) {
    try {
      const r = await fetch(`https://${host}/${igsid}?fields=name,username&access_token=${encodeURIComponent(conta.client_secret)}`, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) continue;
      const j: any = await r.json();
      return { nome: j?.name || undefined, usuario: j?.username || undefined };
    } catch { /* tenta o próximo */ }
  }
  return {};
}

/** Aplica o plano no banco. Devolve o que foi feito. */
export async function registrarContato(m: MensagemRecebida, conta: Conta): Promise<'cliente+orcamento' | 'orcamento' | 'ja-aberto'> {
  const b = db();
  const agora = Date.now();
  const hoje = diaSP(agora);
  const [cl, oc] = await Promise.all([
    b.from('docs').select('id,telefone:dados->>telefone,instagramId:dados->>instagramId,instagram:dados->>instagram').eq('colecao', 'clientes').range(0, 9999),
    b.from('docs').select('id,clienteId:dados->>clienteId,status:dados->>status,validade:dados->>validade,numero:dados->numero,leadContato:dados->lead->>contato').eq('colecao', 'orcamentos').range(0, 9999),
  ]);
  if (cl.error) throw new Error(cl.error.message);
  if (oc.error) throw new Error(oc.error.message);
  const perfil = m.canal === 'instagram' && conta.client_secret ? await perfilInstagram(conta, m.contato) : undefined;
  const p = planejar(m, (cl.data ?? []) as Cli[], (oc.data ?? []) as Orc[], hoje, perfil);
  if (p.orcamentoAberto) return 'ja-aberto';
  let clienteId = p.clienteId;
  if (!clienteId && p.novoCliente) {
    clienteId = novoId();
    const r = await b.from('docs').insert({ colecao: 'clientes', id: clienteId, dados: { ...p.novoCliente, criadoEm: agora, atualizadoEm: agora } });
    if (r.error) throw new Error(r.error.message);
  }
  const numero = Math.max(0, ...((oc.data ?? []) as Orc[]).map((o) => Number(o.numero) || 0)) + 1;
  // id fixo por mensagem: se a Meta reenviar o mesmo aviso, não duplica
  const id = ('wa' + m.ref).replace(/[^A-Za-z0-9]/g, '').slice(-40);
  const r = await b.from('docs').upsert({ colecao: 'orcamentos', id, dados: novoOrcamento(clienteId || '', m, numero, hoje, agora, { clienteNome: p.clienteNome, lead: p.lead }) }, { onConflict: 'colecao,id', ignoreDuplicates: true });
  if (r.error) throw new Error(r.error.message);
  return p.novoCliente ? 'cliente+orcamento' : 'orcamento';
}
