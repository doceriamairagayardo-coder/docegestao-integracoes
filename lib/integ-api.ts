// Chamadas HTTP ao iFood e à Keeta. Os endereços vêm da conta (Integrações > Avançado) ou do padrão.
import { assinaturaKeeta, caminho, rotasDe, type Conta } from './integracoes.js';

export class ErroPlataforma extends Error {
  constructor(msg: string, public status = 0) { super(msg); }
}

const TEMPO = 12_000;

async function chamar(conta: Conta, metodo: 'GET' | 'POST', rota: string, op: { token?: string; corpo?: unknown; form?: Record<string, string>; cabecalhos?: Record<string, string> } = {}) {
  const { url } = rotasDe(conta);
  const h: Record<string, string> = { Accept: 'application/json', ...(op.cabecalhos ?? {}) };
  let corpo: string | undefined;
  if (op.form) { corpo = new URLSearchParams(op.form).toString(); h['Content-Type'] = 'application/x-www-form-urlencoded'; }
  else if (op.corpo !== undefined) { corpo = JSON.stringify(op.corpo); h['Content-Type'] = 'application/json'; }
  if (op.token) h.Authorization = `Bearer ${op.token}`;
  if (conta.plataforma === 'keeta') h['X-App-Signature'] = assinaturaKeeta(corpo ?? '', conta.client_secret);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TEMPO);
  try {
    const r = await fetch(url + rota, { method: metodo, headers: h, body: corpo, signal: ctrl.signal });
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
    ? await chamar(conta, 'POST', rotas.token, { form: { grantType: rotas.grantType, clientId: conta.client_id, clientSecret: conta.client_secret } })
    : await chamar(conta, 'POST', rotas.token, { corpo: { grant_type: rotas.grantType, client_id: conta.client_id, client_secret: conta.client_secret } });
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

export async function confirmarPedido(conta: Conta, token: string, orderId: string): Promise<void> {
  const { rotas } = rotasDe(conta);
  await chamar(conta, 'POST', caminho(rotas.confirmar, orderId), { token, ...(conta.plataforma === 'keeta' ? { corpo: {} } : {}) });
}

export async function despacharPedido(conta: Conta, token: string, orderId: string): Promise<void> {
  const { rotas } = rotasDe(conta);
  await chamar(conta, 'POST', caminho(rotas.despachar, orderId), { token, ...(conta.plataforma === 'keeta' ? { corpo: {} } : {}) });
}

const corpoKeeta = (conta: Conta) => (conta.plataforma === 'keeta' ? { corpo: {} } : {});

/** Pedido de retirada pronto no balcão. */
export async function avisarPronto(conta: Conta, token: string, orderId: string): Promise<void> {
  const { rotas } = rotasDe(conta);
  await chamar(conta, 'POST', caminho(rotas.pronto, orderId), { token, ...corpoKeeta(conta) });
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
  { codigo: 'PRODUCT_UNAVAILABLE', texto: 'Produto indisponível' },
  { codigo: 'OUT_OF_DELIVERY_AREA', texto: 'Endereço fora da área de entrega' },
  { codigo: 'STORE_CLOSED', texto: 'Loja fechada' },
  { codigo: 'HIGH_DEMAND', texto: 'Muitos pedidos no momento' },
  { codigo: 'CUSTOMER_REQUEST', texto: 'O cliente pediu' },
  { codigo: 'OTHER', texto: 'Outro motivo' },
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
  const corpo = aceitar ? (motivo ? { reason: motivo } : {}) : conta.plataforma === 'ifood' ? { reason: motivo } : { reason: motivo, code: 'OTHER' };
  await chamar(conta, 'POST', rota, { token, corpo });
}

/** iFood: a loja está aberta para os clientes? (GET /merchant/v1.0/merchants/{id}/status) */
export async function statusLoja(conta: Conta, token: string, merchantId: string): Promise<{ aberta: boolean; texto: string }> {
  const r = await chamar(conta, 'GET', `/merchant/v1.0/merchants/${encodeURIComponent(merchantId)}/status`, { token });
  const l: any[] = Array.isArray(r.json) ? r.json : r.json ? [r.json] : [];
  const aberta = l.some((o) => o?.available === true || String(o?.state || '').toUpperCase() === 'OK');
  const msg = l.map((o) => [o?.message?.title, o?.message?.subtitle].filter(Boolean).join(' - ')).filter(Boolean)[0] || '';
  return { aberta, texto: (aberta ? 'Aberta no iFood' : 'Fechada no iFood') + (msg ? `: ${msg}` : '') };
}
