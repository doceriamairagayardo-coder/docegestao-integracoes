// Chamadas HTTP ao iFood e à Keeta. Os endereços vêm da conta (Integrações > Avançado) ou do padrão.
import { assinaturaKeeta, caminho, jsonCanonico, rotasDe, type Conta } from './integracoes.js';

export class ErroPlataforma extends Error {
  constructor(msg: string, public status = 0) { super(msg); }
}

const TEMPO = 12_000;

async function chamar(conta: Conta, metodo: 'GET' | 'POST' | 'PUT', rota: string, op: { token?: string; corpo?: unknown; form?: Record<string, string>; cabecalhos?: Record<string, string>; query?: Record<string, string> } = {}) {
  const { url } = rotasDe(conta);
  const h: Record<string, string> = { Accept: 'application/json', ...(op.cabecalhos ?? {}) };
  let corpo: string | undefined;
  if (op.form) { corpo = new URLSearchParams(op.form).toString(); h['Content-Type'] = 'application/x-www-form-urlencoded'; }
  else if (op.corpo !== undefined) { corpo = conta.plataforma === 'keeta' ? jsonCanonico(op.corpo) : JSON.stringify(op.corpo); h['Content-Type'] = 'application/json'; }
  if (op.token) h.Authorization = `Bearer ${op.token}`;
  const query = op.query ?? {};
  const qs = Object.keys(query).length ? '?' + new URLSearchParams(query).toString() : '';
  if (conta.plataforma === 'keeta') h['X-App-Signature'] = assinaturaKeeta(url + rota, query, corpo ?? '', conta.client_secret);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TEMPO);
  try {
    const r = await fetch(url + rota + qs, { method: metodo, headers: h, body: corpo, signal: ctrl.signal });
    const texto = await r.text();
    let json: any = null;
    try { json = texto ? JSON.parse(texto) : null; } catch { /* resposta sem JSON */ }
    if (!r.ok) {
      const motivo = json?.title || json?.message || json?.error?.message || json?.error_description || json?.error || texto.slice(0, 200);
      throw new ErroPlataforma(`${conta.plataforma === 'ifood' ? 'iFood' : 'Keeta'} respondeu ${r.status}${motivo ? ': ' + String(motivo) : ''} (${metodo} ${rota})`, r.status);
    }
    return { status: r.status, json };
  } catch (e: any) {
    if (e instanceof ErroPlataforma) throw e;
    throw new ErroPlataforma(e?.name === 'AbortError' ? 'A plataforma demorou demais para responder.' : `Não foi possível falar com a plataforma: ${e?.message || e}`);
  } finally { clearTimeout(t); }
}

/** Pede um token novo. Devolve o token e quando ele vence (ms). */
export async function pedirToken(conta: Conta): Promise<{ token: string; expira: number }> {
  if (!conta.client_id || !conta.client_secret) throw new ErroPlataforma('Preencha o Client ID e o Client Secret da conta.');
  const { rotas } = rotasDe(conta);
  const r = conta.plataforma === 'ifood'
    ? await chamar(conta, 'POST', rotas.token, { form: { grantType: rotas.grantType, clientId: conta.client_id.trim(), clientSecret: conta.client_secret.trim() } })
    : await chamar(conta, 'POST', rotas.token, { corpo: { grant_type: rotas.grantType, client_id: conta.client_id.trim(), client_secret: conta.client_secret.trim() } });
  const j = r.json ?? {};
  const token = j.accessToken ?? j.access_token;
  const dura = Number(j.expiresIn ?? j.expires_in) || 3600;
  if (!token) throw new ErroPlataforma('A plataforma não devolveu o token. Confira o Client ID e o Client Secret.');
  return { token: String(token), expira: Date.now() + dura * 1000 };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** IDs das lojas da conta, separados por vírgula. No iFood cada um precisa ser um UUID. */
export function lojas(conta: Pick<Conta, 'plataforma' | 'merchant_id'>): string {
  const l = String(conta.merchant_id || '').split(/[\s,;]+/).filter(Boolean);
  const ruins = conta.plataforma === 'ifood' ? l.filter((x) => !UUID.test(x)) : [];
  if (ruins.length) throw new ErroPlataforma(`"${ruins[0]}" não é um ID de loja do iFood (o certo tem o formato 1a2b3c4d-1234-...). Toque em Testar conexão para ver os IDs das suas lojas.`);
  return l.join(',');
}

/** Lojas que a conta enxerga (só iFood): id e nome, para preencher o campo ID da loja. */
export async function listarLojas(conta: Conta, token: string): Promise<{ id: string; nome: string }[]> {
  if (conta.plataforma !== 'ifood') return [];
  const r = await chamar(conta, 'GET', '/merchant/v1.0/merchants', { token });
  const l = Array.isArray(r.json) ? r.json : Array.isArray(r.json?.merchants) ? r.json.merchants : [];
  return l.map((m: any) => ({ id: String(m?.id ?? ''), nome: String(m?.name ?? m?.corporateName ?? '') })).filter((m: any) => m.id);
}

/** Eventos novos (lista vazia quando não há nada). */
export async function buscarEventos(conta: Conta, token: string): Promise<any[]> {
  const { rotas } = rotasDe(conta);
  const cab: Record<string, string> = {};
  if (lojas(conta)) cab['x-polling-merchants'] = lojas(conta);
  const r = await chamar(conta, 'GET', rotas.polling, { token, cabecalhos: cab });
  if (r.status === 204 || !r.json) return [];
  return Array.isArray(r.json) ? r.json : Array.isArray(r.json.events) ? r.json.events : [];
}

export async function confirmarEventos(conta: Conta, token: string, eventos: { id: string; orderId: string; codigo: string }[]): Promise<void> {
  if (!eventos.length) return;
  const { rotas } = rotasDe(conta);
  const corpo = conta.plataforma === 'ifood'
    ? eventos.map((e) => ({ id: e.id }))
    : eventos.map((e) => ({ id: e.id, orderId: e.orderId, eventType: e.codigo }));
  await chamar(conta, 'POST', rotas.ack, { token, corpo });
}

export async function detalhesPedido(conta: Conta, token: string, orderId: string): Promise<any> {
  const { rotas } = rotasDe(conta);
  return (await chamar(conta, 'GET', caminho(rotas.pedido, orderId), { token })).json;
}

export async function confirmarPedido(conta: Conta, token: string, orderId: string, ped?: { codigo?: string; numero?: unknown; criadoEm?: number }): Promise<void> {
  const { rotas } = rotasDe(conta);
  const corpo = conta.plataforma === 'keeta'
    ? { createdAt: new Date(ped?.criadoEm || Date.now()).toISOString().replace(/\.\d{3}Z$/, 'Z'), orderExternalCode: String(ped?.numero ?? ped?.codigo ?? orderId), reason: 'Aceito pelo DoceGestão' }
    : undefined;
  await chamar(conta, 'POST', caminho(rotas.confirmar, orderId), { token, ...(corpo ? { corpo } : {}) });
}

export async function despacharPedido(conta: Conta, token: string, orderId: string): Promise<void> {
  const { rotas } = rotasDe(conta);
  await chamar(conta, 'POST', caminho(rotas.despachar, orderId), { token });
}


/** Pedido de retirada pronto no balcão. */
export async function avisarPronto(conta: Conta, token: string, orderId: string): Promise<void> {
  const { rotas } = rotasDe(conta);
  await chamar(conta, 'POST', caminho(rotas.pronto, orderId), { token });
}

/** Motivos de cancelamento que a plataforma aceita para este pedido. */
export async function motivosCancelamento(conta: Conta, token: string, orderId: string): Promise<{ codigo: string; texto: string }[]> {
  const { rotas } = rotasDe(conta);
  if (!rotas.motivos) return MOTIVOS_PADRAO;
  const r = await chamar(conta, 'GET', caminho(rotas.motivos, orderId), { token });
  const l = Array.isArray(r.json) ? r.json : Array.isArray(r.json?.reasons) ? r.json.reasons : [];
  return l.map((m: any) => ({ codigo: String(m?.cancelCodeId ?? m?.code ?? m?.id ?? ''), texto: String(m?.description ?? m?.reason ?? '') })).filter((m: any) => m.codigo);
}

/** Open Delivery (Keeta): códigos padrão de cancelamento pela loja. */
export const MOTIVOS_PADRAO = [
  { codigo: 'UNAVAILABLE_ITEM', texto: 'Item indisponível' },
  { codigo: 'OUTDATED_MENU', texto: 'Cardápio desatualizado' },
  { codigo: 'SYSTEMIC_ISSUES', texto: 'Problemas de sistema na loja' },
  { codigo: 'DUPLICATE_APPLICATION', texto: 'O pedido está duplicado' },
  { codigo: 'RESTAURANT_WITHOUT_DELIVERY_PERSON', texto: 'A loja está sem entregadores' },
  { codigo: 'ORDER_OUTSIDE_THE_DELIVERY_AREA', texto: 'Fora da área de entrega' },
  { codigo: 'BLOCKED_CUSTOMER', texto: 'Cliente bloqueado (golpe ou trote)' },
  { codigo: 'OUTSIDE_DELIVERY_HOURS', texto: 'Fora do horário de funcionamento' },
  { codigo: 'INTERNAL_DIFFICULTIES_OF_THE_RESTAURANT', texto: 'Dificuldades internas da loja' },
  { codigo: 'RISK_AREA', texto: 'Entrega em área de risco' },
  { codigo: 'DELIVERY_PROBLEM', texto: 'Problema na entrega' },
];

/** A loja pede o cancelamento. A confirmação chega depois pelo polling (CAN, ou CARF se for recusado). */
export async function pedirCancelamento(conta: Conta, token: string, orderId: string, codigo: string, motivo: string): Promise<void> {
  const { rotas } = rotasDe(conta);
  const corpo = conta.plataforma === 'ifood' ? { reason: motivo, cancellationCode: codigo } : { reason: motivo, code: codigo, mode: 'MANUAL' };
  await chamar(conta, 'POST', caminho(rotas.cancelar, orderId), { token, corpo });
}

/** Resposta ao pedido de cancelamento do cliente. id = id da disputa (iFood) ou do pedido (Keeta). */
export async function responderDisputa(conta: Conta, token: string, id: string, aceitar: boolean, motivo = ''): Promise<void> {
  const { rotas } = rotasDe(conta);
  const rota = caminho(aceitar ? rotas.disputaAceitar : rotas.disputaRecusar, id);
  const corpo = conta.plataforma === 'keeta'
    ? (aceitar ? undefined : { reason: motivo, code: 'OTHER' })
    : aceitar ? (motivo ? { reason: motivo } : {}) : { reason: motivo };
  await chamar(conta, 'POST', rota, { token, ...(corpo ? { corpo } : {}) });
}

/** iFood: a loja está aberta para os clientes? (GET /merchant/v1.0/merchants/{id}/status) */
export async function statusLoja(conta: Conta, token: string, merchantId: string): Promise<{ aberta: boolean; texto: string }> {
  const r = await chamar(conta, 'GET', `/merchant/v1.0/merchants/${encodeURIComponent(merchantId)}/status`, { token });
  const l: any[] = Array.isArray(r.json) ? r.json : r.json ? [r.json] : [];
  const aberta = l.some((o) => o?.available === true || String(o?.state || '').toUpperCase() === 'OK');
  const msg = l.map((o) => [o?.message?.title, o?.message?.subtitle].filter(Boolean).join(' - ')).filter(Boolean)[0] || '';
  return { aberta, texto: (aberta ? 'Aberta no iFood' : 'Fechada no iFood') + (msg ? `: ${msg}` : '') };
}

/** Keeta: vincula o ID da loja no nosso sistema (merchant_id) ao ID numérico da Keeta. Sem isso não chegam pedidos. */
export async function registrarLojaKeeta(conta: Conta, token: string): Promise<string[]> {
  const nossos = String(conta.merchant_id || '').split(/[\s,;]+/).filter(Boolean);
  const keeta = String(conta.loja_plataforma || '').split(/[\s,;]+/).filter(Boolean);
  if (!nossos.length) throw new ErroPlataforma('Preencha o ID da loja na Keeta.');
  const feitos: string[] = [];
  for (let i = 0; i < nossos.length; i++) {
    const k = Number(keeta[i] ?? nossos[i]);
    if (!Number.isFinite(k) || k <= 0) throw new ErroPlataforma(`"${keeta[i] ?? nossos[i]}" não é um ID de loja da Keeta (é um número, ex.: 159416882).`);
    await chamar(conta, 'PUT', '/v1/merchantOnboarding', { token, query: { merchantId: nossos[i] }, corpo: { keetaMerchantId: k } });
    feitos.push(nossos[i]);
  }
  return feitos;
}

/** Keeta: a loja está aberta? (GET /v1/merchant/{id}/status, id = ID no nosso sistema) */
export async function statusLojaKeeta(conta: Conta, token: string, merchantId: string): Promise<{ aberta: boolean; texto: string }> {
  const r = await chamar(conta, 'GET', `/v1/merchant/${encodeURIComponent(merchantId)}/status`, { token });
  const aberta = String(r.json?.status || '').toUpperCase() === 'AVAILABLE';
  return { aberta, texto: aberta ? 'Aberta na Keeta' : 'Fechada na Keeta' };
}
