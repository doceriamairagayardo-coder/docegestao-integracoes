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

const lojas = (conta: Conta) => conta.merchant_id.split(/[\s,;]+/).filter(Boolean).join(',');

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
