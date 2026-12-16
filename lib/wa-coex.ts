// WhatsApp com coexistência (app WhatsApp Business no celular + API juntos), decidido pelo Filipe em 2026-12-16.
// 1) Conectar: o botão da Gestão abre o cadastro incorporado da Meta; aqui trocamos o code por token,
//    assinamos o app na conta do WhatsApp (WABA), gravamos a conta em integracoes_contas e pedimos a
//    sincronização de contatos e do histórico (só dá uma vez, até 24 h depois de conectar).
// 2) Webhooks extras: history (conversas antigas), smb_message_echoes (o que a loja mandou pelo app) e
//    smb_app_state_sync (contatos). Tudo vira/atualiza lead na coleção "leads" (formato da thread do Funil).
import { db } from './db.js';
import { env } from './env.js';
import { diaSP } from './integracoes.js';
import { chaveFone, foneCom55, idLead, planejarLead, type Cli, type Ped } from './meta-contato.js';

const V = () => env('META_GRAPH_VERSION') || 'v23.0';
const DIAS_HISTORICO = 30; // só vira lead quem escreveu nos últimos 30 dias

const isoDe = (ts: any) => { const n = Number(ts); return new Date((n > 1e12 ? n : n * 1000) || Date.now()).toISOString(); };
const textoDe = (m: any) => String(m?.text?.body ?? m?.caption ?? (m?.type ? `[${m.type === 'media_placeholder' ? 'mídia' : m.type}]` : '')).slice(0, 300);

export interface ResumoThread { fone: string; ultimaCliente: string; texto: string; ultimaLoja: string }

/** Junta as conversas do histórico (pode vir em vários pedaços): último recado do cliente e da loja por telefone. */
export function resumirHistorico(corpo: any, foneLoja = ''): ResumoThread[] {
  const por = new Map<string, ResumoThread>();
  for (const entry of corpo?.entry ?? []) for (const ch of entry?.changes ?? []) {
    if (ch?.field !== 'history') continue;
    const loja = String(ch?.value?.metadata?.display_phone_number || foneLoja).replace(/\D/g, '');
    for (const h of ch?.value?.history ?? []) for (const t of h?.threads ?? []) {
      const fone = String(t?.id || t?.context?.wa_id || '').replace(/\D/g, '');
      if (!fone) continue;
      const r = por.get(fone) ?? { fone, ultimaCliente: '', texto: '', ultimaLoja: '' };
      for (const m of t?.messages ?? []) {
        const quando = isoDe(m?.timestamp);
        const de = String(m?.from || '').replace(/\D/g, '');
        const daLoja = m?.from_user_id ? false : de ? de !== fone || de === loja : true;
        if (daLoja) { if (quando > r.ultimaLoja) r.ultimaLoja = quando; }
        else if (quando > r.ultimaCliente) { r.ultimaCliente = quando; r.texto = textoDe(m); }
      }
      por.set(fone, r);
    }
  }
  return [...por.values()];
}

/** Recados que a loja mandou pelo app: telefone do cliente → hora mais recente. */
export function lerEcos(corpo: any): Map<string, string> {
  const r = new Map<string, string>();
  for (const entry of corpo?.entry ?? []) for (const ch of entry?.changes ?? []) {
    if (ch?.field !== 'smb_message_echoes') continue;
    for (const m of ch?.value?.message_echoes ?? []) {
      const fone = String(m?.to || '').replace(/\D/g, '');
      if (!fone) continue;
      const q = isoDe(m?.timestamp);
      if (q > (r.get(fone) || '')) r.set(fone, q);
    }
  }
  return r;
}

/** Contatos do app (nome por telefone). */
export function lerContatos(corpo: any): Map<string, string> {
  const r = new Map<string, string>();
  for (const entry of corpo?.entry ?? []) for (const ch of entry?.changes ?? []) {
    if (ch?.field !== 'smb_app_state_sync') continue;
    for (const s of ch?.value?.state_sync ?? []) {
      if (s?.type !== 'contact' || s?.action === 'remove') continue;
      const fone = String(s?.contact?.phone_number || '').replace(/\D/g, '');
      const nome = String(s?.contact?.full_name || s?.contact?.first_name || '').trim();
      if (fone && nome) r.set(fone, nome);
    }
  }
  return r;
}

export const temCoexistencia = (corpo: any) => (corpo?.entry ?? []).some((e: any) => (e?.changes ?? []).some((c: any) => ['history', 'smb_message_echoes', 'smb_app_state_sync'].includes(c?.field)));

/** Aplica histórico, ecos e contatos nos leads (sem banco). */
export function planejarCoexistencia(threads: ResumoThread[], ecos: Map<string, string>, contatos: Map<string, string>, existentes: Map<string, Record<string, any>>, nomesSalvos: Map<string, string>, clientes: Cli[], pedidos: Ped[], agora: number) {
  const out: { id: string; dados: Record<string, any> }[] = [];
  const limite = new Date(agora - DIAS_HISTORICO * 86400e3).toISOString();
  const nomeDe = (f: string) => contatos.get(f) || nomesSalvos.get(f) || '';
  const feitos = new Set<string>();
  for (const t of threads) {
    if (!t.ultimaCliente || t.ultimaCliente < limite) continue;
    const id = idLead({ canal: 'whatsapp', contato: t.fone });
    const antes = existentes.get(id) ?? null;
    let d = planejarLead({ canal: 'whatsapp', contato: t.fone, nome: nomeDe(t.fone), texto: t.texto, quando: t.ultimaCliente }, antes, clientes, pedidos, agora);
    if (!d) continue;
    if (antes && antes.ultimaCliente > t.ultimaCliente) d = { ...antes }; // o lead já tem coisa mais nova
    if (t.ultimaLoja && t.ultimaLoja > String(d.ultimaLoja || '')) d.ultimaLoja = t.ultimaLoja;
    out.push({ id, dados: d }); feitos.add(id);
  }
  for (const [fone, q] of ecos) {
    const id = idLead({ canal: 'whatsapp', contato: fone });
    const antes = out.find((x) => x.id === id)?.dados ?? existentes.get(id);
    if (!antes || q <= String(antes.ultimaLoja || '')) continue;
    const d = { ...antes, ultimaLoja: q, atualizadoEm: agora };
    const i = out.findIndex((x) => x.id === id); i >= 0 ? (out[i].dados = d) : out.push({ id, dados: d });
  }
  for (const [fone, nome] of contatos) {
    const id = idLead({ canal: 'whatsapp', contato: fone });
    const antes = out.find((x) => x.id === id)?.dados ?? existentes.get(id);
    if (!antes || antes.nome) continue;
    const d = { ...antes, nome, atualizadoEm: agora };
    const i = out.findIndex((x) => x.id === id); i >= 0 ? (out[i].dados = d) : out.push({ id, dados: d });
  }
  return out;
}

/** Webhook: grava o que veio de coexistência. Devolve quantos leads mudaram. */
export async function gravarCoexistencia(corpo: any): Promise<number> {
  if (!temCoexistencia(corpo)) return 0;
  const b = db();
  const agora = Date.now();
  const threads = resumirHistorico(corpo);
  const ecos = lerEcos(corpo);
  const contatos = lerContatos(corpo);
  // nomes dos contatos ficam guardados: o histórico pode chegar antes ou depois da lista de contatos
  if (contatos.size) {
    const linhas = [...contatos].map(([f, nome]) => ({ colecao: 'waContatos', id: 'wc' + foneCom55(f), dados: { fone: foneCom55(f), nome, atualizadoEm: agora } }));
    for (let i = 0; i < linhas.length; i += 500) { const w = await b.from('docs').upsert(linhas.slice(i, i + 500), { onConflict: 'colecao,id' }); if (w.error) throw new Error(w.error.message); }
  }
  const fones = [...new Set([...threads.map((t) => t.fone), ...ecos.keys(), ...contatos.keys()])];
  if (!fones.length) return 0;
  const ids = fones.map((f) => idLead({ canal: 'whatsapp', contato: f }));
  const existentes = new Map<string, Record<string, any>>();
  for (let i = 0; i < ids.length; i += 300) {
    const r = await b.from('docs').select('id,dados').eq('colecao', 'leads').in('id', ids.slice(i, i + 300));
    if (r.error) throw new Error(r.error.message);
    for (const x of r.data ?? []) existentes.set(x.id, x.dados as Record<string, any>);
  }
  const nomesSalvos = new Map<string, string>();
  if (threads.length) {
    const wcIds = threads.map((t) => 'wc' + foneCom55(t.fone));
    for (let i = 0; i < wcIds.length; i += 300) {
      const r = await b.from('docs').select('dados').eq('colecao', 'waContatos').in('id', wcIds.slice(i, i + 300));
      if (r.error) throw new Error(r.error.message);
      for (const x of r.data ?? []) { const d = x.dados as any; if (d?.fone && d?.nome) nomesSalvos.set(String(d.fone), d.nome); }
    }
  }
  let clientes: Cli[] = []; let pedidos: Ped[] = [];
  if (threads.length) {
    const [cl, pd] = await Promise.all([
      b.from('docs').select('id,telefone:dados->>telefone').eq('colecao', 'clientes').range(0, 19999),
      b.from('docs').select('clienteId:dados->>clienteId,criadoEm:dados->criadoEm,cancelado:dados->cancelado').eq('colecao', 'pedidos').range(0, 19999),
    ]);
    if (cl.error) throw new Error(cl.error.message); if (pd.error) throw new Error(pd.error.message);
    clientes = (cl.data ?? []) as Cli[]; pedidos = (pd.data ?? []) as Ped[];
  }
  // histórico usa o telefone com 55 como chave nos nomes salvos
  const threads55 = threads.map((t) => ({ ...t, fone: foneCom55(t.fone) }));
  const nomes55 = new Map([...contatos].map(([f, n]) => [foneCom55(f), n] as [string, string]));
  const ecos55 = new Map([...ecos].map(([f, q]) => [foneCom55(f), q] as [string, string]));
  const plano = planejarCoexistencia(threads55, ecos55, nomes55, existentes, nomesSalvos, clientes, pedidos, agora);
  for (let i = 0; i < plano.length; i += 500) {
    const w = await b.from('docs').upsert(plano.slice(i, i + 500).map((x) => ({ colecao: 'leads', ...x })), { onConflict: 'colecao,id' });
    if (w.error) throw new Error(w.error.message);
  }
  return plano.length;
}

async function graph(metodo: 'GET' | 'POST', caminho: string, token: string, corpo?: unknown) {
  const r = await fetch(`https://graph.facebook.com/${V()}/${caminho}`, {
    method: metodo, headers: { Authorization: `Bearer ${token}`, ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
    ...(corpo ? { body: JSON.stringify(corpo) } : {}), signal: AbortSignal.timeout(15000),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`A Meta respondeu ${r.status} em ${caminho.split('?')[0]}: ${j?.error?.message || 'erro'}`);
  return j;
}

/** Botão "Conectar WhatsApp": troca o code, assina o app, grava a conta e pede a sincronização. */
export async function conectarWhatsApp(p: { code: string; waba_id: string; phone_number_id: string }) {
  const code = String(p.code || '').trim(), waba = String(p.waba_id || '').replace(/\D/g, ''), phone = String(p.phone_number_id || '').replace(/\D/g, '');
  if (!code || !waba || !phone) throw new Error('A Meta não devolveu os dados da conexão. Tente de novo.');
  const appId = env('META_APP_ID') || '';
  const { data: metas } = await db().from('integracoes_contas').select('app_secret,verify_token').in('plataforma', ['instagram', 'whatsapp']);
  const appSecret = env('META_APP_SECRET') || (metas ?? []).map((x: any) => x.app_secret).find(Boolean) || '';
  const verify = (metas ?? []).map((x: any) => x.verify_token).find(Boolean) || '';
  if (!appId || !appSecret) throw new Error('Falta o ID ou a chave secreta do app da Meta (META_APP_ID/META_APP_SECRET na Vercel, ou a chave na conta do Instagram).');
  const r = await fetch(`https://graph.facebook.com/${V()}/oauth/access_token?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}&code=${encodeURIComponent(code)}`, { signal: AbortSignal.timeout(15000) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j?.access_token) throw new Error(`A Meta não aceitou a conexão: ${j?.error?.message || r.status}`);
  const tk = String(j.access_token);
  await graph('POST', `${waba}/subscribed_apps`, tk);
  const info = await graph('GET', `${phone}?fields=display_phone_number,verified_name`, tk).catch(() => ({}));
  const id = 'wa' + phone;
  const w = await db().from('integracoes_contas').upsert({
    id, plataforma: 'whatsapp', nome: `WhatsApp ${info?.display_phone_number || ''}`.trim(), ativo: true,
    merchant_id: phone, loja_plataforma: waba, client_secret: tk, app_secret: appSecret, verify_token: verify,
    confirmar_auto: true, avisar_saida: false, atualizado_em: new Date().toISOString(),
  }, { onConflict: 'id' });
  if (w.error) throw new Error(w.error.message);
  const sinc: string[] = [];
  for (const tipo of ['smb_app_state_sync', 'history']) {
    try { await graph('POST', `${phone}/smb_app_data`, tk, { messaging_product: 'whatsapp', sync_type: tipo }); sinc.push(tipo); }
    catch (e: any) { sinc.push(`${tipo}: ${e.message}`); }
  }
  return { conta: id, numero: info?.display_phone_number || '', nome: info?.verified_name || '', sincronizacao: sinc, hoje: diaSP(Date.now()) };
}

export { chaveFone };
