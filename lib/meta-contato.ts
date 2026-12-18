// Mensagem nova no WhatsApp ou no Instagram → lead na coleção "leads" (Agenda do Funil).
// Regra do Filipe (2026-12-16): contato novo NÃO vira cliente nem orçamento sozinho; fica como lead até ele completar o cadastro.
// Formato combinado com a thread do Funil: id 'ig'+IGSID ou 'wa'+telefone (só dígitos, com 55).
import { db } from './db.js';
import { diaSP } from './integracoes.js';
import type { Conta } from './integracoes.js';
import type { MensagemRecebida } from './meta.js';

/** DDD + últimos 8 dígitos: casa (47) 99999-1234, 5547999991234 e 554799991234. */
export const chaveFone = (t: string) => {
  const d = String(t || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : '';
};
/** Telefone só com dígitos e com 55. */
export const foneCom55 = (t: string) => { const d = String(t || '').replace(/\D/g, ''); return d.length === 10 || d.length === 11 ? '55' + d : d; };

export interface Cli { id: string; telefone?: string; instagramId?: string; instagram?: string }
export interface Ped { clienteId?: string; criadoEm?: number; cancelado?: boolean }

export const idLead = (m: Pick<MensagemRecebida, 'canal' | 'contato'>) => (m.canal === 'whatsapp' ? 'wa' + foneCom55(m.contato) : 'ig' + String(m.contato).replace(/[^A-Za-z0-9]/g, '')).slice(0, 60);

/**
 * Decide o lead (sem banco). Devolve null quando não deve gravar nada
 * (cliente com pedido nos últimos 30 dias e sem lead aberto).
 */
export function planejarLead(m: Pick<MensagemRecebida, 'canal' | 'contato' | 'nome' | 'texto' | 'quando'>, antes: Record<string, any> | null, clientes: Cli[], pedidos: Ped[], agora: number, perfil?: PerfilIg): Record<string, any> | null {
  const hoje = diaSP(agora);
  const quando = m.quando || new Date(agora).toISOString();
  const texto = String(m.texto || '').slice(0, 300);
  const cli = m.canal === 'whatsapp'
    ? clientes.find((c) => chaveFone(c.telefone || '') && chaveFone(c.telefone || '') === chaveFone(m.contato))
    : clientes.find((c) => c.instagramId === m.contato || (!!perfil?.usuario && String(c.instagram || '').replace(/^@/, '').toLowerCase() === perfil.usuario.toLowerCase()));
  if (antes) {
    const base = { ...antes, texto, ultimaCliente: quando, atualizadoEm: agora, ...(typeof perfil?.segue === 'boolean' ? { segue: perfil.segue } : {}) };
    if (antes.status === 'descartado' || antes.status === 'convertido') return base;
    // Cliente escreveu de novo depois do último contato da loja: volta para a agenda de hoje.
    const ms = (v: any) => (typeof v === 'number' ? v : Date.parse(String(v || '')) || 0);
    const ultContato = Math.max(ms(antes.ultimaLoja), ms(antes.crm?.ultimo));
    const voltou = ultContato > 0 && ms(quando) > ultContato;
    return { ...base, ...(cli && !antes.clienteId ? { clienteId: cli.id } : {}), ...(perfil?.usuario && !antes.usuario ? { usuario: perfil.usuario } : {}),
      ...(voltou ? { agendado: hoje, crm: { ...(antes.crm || {}), feitos: {} } } : {}) };
  }
  const limite = agora - 30 * 86400e3;
  if (cli && pedidos.some((p) => p.clienteId === cli.id && !p.cancelado && (p.criadoEm || 0) >= limite)) return null;
  return {
    canal: m.canal, contato: m.contato,
    ...(m.canal === 'instagram' ? { usuario: perfil?.usuario || '', ...(typeof perfil?.segue === 'boolean' ? { segue: perfil.segue } : {}) } : { telefone: foneCom55(m.contato) }),
    nome: (m.nome || perfil?.nome || '').trim(),
    texto, ultimaCliente: quando, ultimaLoja: '', agendado: hoje, status: 'novo',
    ...(cli ? { clienteId: cli.id } : {}), criadoEm: agora, atualizadoEm: agora,
  };
}

export interface PerfilIg { nome?: string; usuario?: string; segue?: boolean }
/** Nome, @ e se a pessoa segue a loja (is_user_follow_business). Quem não segue cai em "Pedidos de mensagem" no app. */
export async function perfilInstagram(conta: Pick<Conta, 'client_secret'>, igsid: string): Promise<PerfilIg> {
  // Tenta o token do login do Instagram e, se não servir, o do login unificado (graph.facebook.com).
  for (const host of ['graph.instagram.com', 'graph.facebook.com']) {
    try {
      const r = await fetch(`https://${host}/${igsid}?fields=name,username,is_user_follow_business&access_token=${encodeURIComponent(conta.client_secret)}`, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) continue;
      const j: any = await r.json();
      return { nome: j?.name || undefined, usuario: j?.username || undefined, ...(typeof j?.is_user_follow_business === 'boolean' ? { segue: j.is_user_follow_business } : {}) };
    } catch { /* tenta o próximo */ }
  }
  return {};
}

/** Grava o lead (merge com o que a tela já salvou, como crm). */
export async function registrarContato(m: MensagemRecebida, conta: Conta): Promise<'novo' | 'atualizado' | 'ignorado'> {
  const b = db();
  const agora = Date.now();
  const id = idLead(m);
  const [ld, cl, pd] = await Promise.all([
    b.from('docs').select('dados').eq('colecao', 'leads').eq('id', id).maybeSingle(),
    b.from('docs').select('id,telefone:dados->>telefone,instagramId:dados->>instagramId,instagram:dados->>instagram').eq('colecao', 'clientes').range(0, 9999),
    b.from('docs').select('clienteId:dados->>clienteId,criadoEm:dados->criadoEm,cancelado:dados->cancelado').eq('colecao', 'pedidos').range(0, 19999),
  ]);
  for (const r of [ld, cl, pd]) if (r.error) throw new Error(r.error.message);
  const antes = (ld.data?.dados ?? null) as Record<string, any> | null;
  const perfil = m.canal === 'instagram' && conta.client_secret && (!antes || !antes.usuario || typeof antes.segue !== 'boolean') ? await perfilInstagram(conta, m.contato) : undefined;
  const dados = planejarLead(m, antes, (cl.data ?? []) as Cli[], (pd.data ?? []) as Ped[], agora, perfil);
  if (!dados) return 'ignorado';
  const w = await b.from('docs').upsert({ colecao: 'leads', id, dados }, { onConflict: 'colecao,id' });
  if (w.error) throw new Error(w.error.message);
  return antes ? 'atualizado' : 'novo';
}
