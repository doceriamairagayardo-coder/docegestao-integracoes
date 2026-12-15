// Integração iFood e Keeta: regras puras (sem rede nem banco), testadas em test/integracoes.test.ts.
import { createHmac } from 'node:crypto';

export type Plataforma = 'ifood' | 'keeta' | 'whatsapp' | 'instagram';

export interface Conta {
  id: string;
  plataforma: Plataforma;
  nome: string;
  ativo: boolean;
  merchant_id: string;
  loja_plataforma: string;
  client_id: string;
  client_secret: string;
  confirmar_auto: boolean;
  avisar_saida: boolean;
  url_base: string;
  rotas: Partial<Rotas>;
}

export interface Rotas {
  token: string;
  polling: string;
  ack: string;
  pedido: string;     // {id} vira o id do pedido na plataforma
  confirmar: string;
  despachar: string;
  pronto: string;        // pronto para retirar (pedido de retirada no balcão)
  motivos: string;       // motivos de cancelamento aceitos pela plataforma
  cancelar: string;      // a loja pede o cancelamento
  disputaAceitar: string;  // {id} = id da disputa (cliente pediu cancelamento)
  disputaRecusar: string;
  grantType: string;
}

/** Endereços padrão de cada plataforma. Tudo pode ser trocado em Integrações > Avançado. */
export const PADRAO: Record<'ifood' | 'keeta', { url: string; rotas: Rotas }> = {
  ifood: {
    url: 'https://merchant-api.ifood.com.br',
    rotas: {
      token: '/authentication/v1.0/oauth/token',
      polling: '/order/v1.0/events:polling',
      ack: '/order/v1.0/events/acknowledgment',
      pedido: '/order/v1.0/orders/{id}',
      confirmar: '/order/v1.0/orders/{id}/confirm',
      despachar: '/order/v1.0/orders/{id}/dispatch',
      pronto: '/order/v1.0/orders/{id}/readyToPickup',
      motivos: '/order/v1.0/orders/{id}/cancellationReasons',
      cancelar: '/order/v1.0/orders/{id}/requestCancellation',
      disputaAceitar: '/order/v1.0/disputes/{id}/accept',
      disputaRecusar: '/order/v1.0/disputes/{id}/reject',
      grantType: 'client_credentials',
    },
  },
  keeta: {
    url: 'https://open.mykeeta.com/api/open/opendelivery',
    rotas: {
      token: '/oauth/token',
      polling: '/v1/events:polling',
      ack: '/v1/events/acknowledgment',
      pedido: '/v1/orders/{id}',
      confirmar: '/v1/orders/{id}/confirm',
      despachar: '/v1/orders/{id}/dispatch',
      pronto: '/v1/orders/{id}/readyForPickup',
      motivos: '',
      cancelar: '/v1/orders/{id}/requestCancellation',
      disputaAceitar: '/v1/orders/{id}/acceptRefund',
      disputaRecusar: '/v1/orders/{id}/rejectRefund',
      grantType: 'app_level_token',
    },
  },
};

export function rotasDe(c: Pick<Conta, 'plataforma' | 'url_base' | 'rotas'>): { url: string; rotas: Rotas } {
  const p = PADRAO[c.plataforma === 'keeta' ? 'keeta' : 'ifood'];
  const rotas = { ...p.rotas };
  for (const k of Object.keys(rotas) as (keyof Rotas)[]) {
    const v = String(c.rotas?.[k] ?? '').trim();
    if (v) rotas[k] = v;
  }
  return { url: (String(c.url_base || '').trim() || p.url).replace(/\/+$/, ''), rotas };
}

export const caminho = (rota: string, id = '') => rota.replace('{id}', encodeURIComponent(id));

/** Keeta (Open Delivery): X-App-Signature = HMAC-SHA256 do corpo com o client secret, em hexadecimal. */
/** JSON compacto com as chaves em ordem (RFC 8785, o que a Keeta usa para assinar). */
export function jsonCanonico(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return '[' + v.map((x) => jsonCanonico(x === undefined ? null : x)).join(',') + ']';
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + jsonCanonico(o[k])).join(',') + '}';
}

/**
 * Keeta (Open Delivery): X-App-Signature = Base64(HMAC-SHA256(URL & query ordenada & corpo, client_secret)).
 * URL sem query; corpo vazio ou {} fica de fora (e o & dele também).
 */
export function assinaturaKeeta(url: string, query: Record<string, string>, corpo: string, segredo: string): string {
  const q = Object.keys(query).sort().map((k) => `${k}=${query[k] ?? ''}`).join('&');
  const partes = [url];
  if (q) partes.push(q);
  if (corpo && corpo !== '{}') partes.push(corpo);
  return createHmac('sha256', segredo).update(partes.join('&'), 'utf8').digest('base64');
}

// ---------- Status ----------
export type Etapa = 'fila' | 'preparo' | 'pronto' | 'entregue';
const ORDEM: Etapa[] = ['fila', 'preparo', 'pronto', 'entregue'];

export interface Situacao { etapa?: Etapa; cancelado?: boolean; saiu?: boolean; rotulo: string }

const IFOOD: Record<string, Situacao> = {
  PLC: { etapa: 'fila', rotulo: 'Novo pedido' },
  CFM: { etapa: 'fila', rotulo: 'Confirmado' },
  PRS: { etapa: 'preparo', rotulo: 'Em preparo' },
  SPS: { etapa: 'preparo', rotulo: 'Em preparo' },
  SPE: { etapa: 'pronto', rotulo: 'Preparo concluído' },
  RTP: { etapa: 'pronto', rotulo: 'Pronto para retirar' },
  DSP: { etapa: 'pronto', saiu: true, rotulo: 'Saiu para entrega' },
  CON: { etapa: 'entregue', rotulo: 'Concluído' },
  CAN: { cancelado: true, rotulo: 'Cancelado' },
  CAR: { rotulo: 'Cancelamento pedido pela loja' },
  CARF: { rotulo: 'iFood recusou o cancelamento' },
};
const KEETA: Record<string, Situacao> = {
  CREATED: { etapa: 'fila', rotulo: 'Novo pedido' },
  PLACED: { etapa: 'fila', rotulo: 'Novo pedido' },
  CONFIRMED: { etapa: 'fila', rotulo: 'Confirmado' },
  RECOMMENDED_PREPARATION_START: { etapa: 'preparo', rotulo: 'Começar o preparo' },
  READY_FOR_PICKUP: { etapa: 'pronto', rotulo: 'Pronto para retirar' },
  RIDER_ARRIVED_AT_STORE: { etapa: 'pronto', rotulo: 'Entregador chegou' },
  PICKUP_ONGOING: { etapa: 'pronto', rotulo: 'Entregador retirando' },
  PICKED_UP: { etapa: 'pronto', saiu: true, rotulo: 'Saiu para entrega' },
  ORDER_COLLECTED: { etapa: 'pronto', saiu: true, rotulo: 'Saiu para entrega' },
  DISPATCHED: { etapa: 'pronto', saiu: true, rotulo: 'Saiu para entrega' },
  DELIVERED: { etapa: 'entregue', rotulo: 'Entregue' },
  CONCLUDED: { etapa: 'entregue', rotulo: 'Concluído' },
  CANCELLED: { cancelado: true, rotulo: 'Cancelado' },
  CANCELLATION_REQUESTED: { rotulo: 'Cancelamento pedido pela loja' },
};

export function situacao(plataforma: Plataforma, codigo: string): Situacao | null {
  const c = String(codigo || '').toUpperCase();
  return (plataforma === 'ifood' ? IFOOD : KEETA)[c] ?? null;
}

/** Aplica um evento ao pedido já gravado. A etapa só anda para a frente; cancelado vale sempre. */
export function aplicarEvento(dados: Record<string, any>, plataforma: Plataforma, codigo: string, quando: number): Record<string, any> | null {
  const s = situacao(plataforma, codigo);
  if (!s) return null;
  const ext = { ...(dados.externo ?? {}), status: String(codigo).toUpperCase(), statusTexto: s.rotulo, statusEm: quando };
  const novo: Record<string, any> = { ...dados, externo: ext, atualizadoEm: quando };
  if (s.saiu) ext.saiuEm = ext.saiuEm || quando;
  if (s.cancelado) { novo.cancelado = true; novo.canceladoEm = quando; return novo; }
  const atual = ORDEM.indexOf(dados.etapa as Etapa);
  if (s.etapa && ORDEM.indexOf(s.etapa) > atual) {
    novo.etapa = s.etapa; novo.etapaEm = quando;
    if (s.etapa === 'entregue') novo.entregueEm = diaSP(quando);
  }
  return novo;
}

// ---------- Cliente pede cancelamento (iFood: plataforma de negociação, eventos HSD/HSS) ----------
const DISPUTA_ABRE = new Set(['HSD', 'HANDSHAKE_DISPUTE', 'USER_REFUND_REQUEST']);
const DISPUTA_FECHA = new Set(['HSS', 'HANDSHAKE_SETTLEMENT', 'REFUNDED', 'REFUND_FAILED']);
export const ehDisputa = (codigo: string) => DISPUTA_ABRE.has(codigo) || DISPUTA_FECHA.has(codigo);

const TIPO_DISPUTA: Record<string, string> = {
  CANCELLATION: 'O cliente pediu para cancelar o pedido',
  TOTAL_CANCELLATION: 'O cliente pediu para cancelar o pedido',
  PARTIAL_CANCELLATION: 'O cliente pediu para cancelar parte do pedido',
  REEMBOLSO: 'O cliente pediu reembolso (cancelamento) do pedido',
  PROPOSED_AMOUNT_REFUND: 'O cliente pediu reembolso de parte do valor',
};

/** Abre ou fecha o pedido de cancelamento do cliente no pedido gravado. */
export function aplicarDisputa(dados: Record<string, any>, plataforma: Plataforma, ev: { codigo: string; quando: number; bruto: any }): Record<string, any> {
  let md: any = ev.bruto?.metadata ?? {};
  if (typeof md === 'string') { try { md = JSON.parse(md); } catch { md = {}; } }
  const ext = { ...(dados.externo ?? {}) };
  if (DISPUTA_ABRE.has(ev.codigo)) {
    const acao = String(md.action ?? md.type ?? '').toUpperCase();
    ext.disputa = {
      id: txt(md.disputeId ?? md.id ?? ev.bruto?.disputeId) || (plataforma === 'keeta' ? txt(ev.bruto?.orderId) : ''),
      tipo: acao, texto: TIPO_DISPUTA[ev.codigo === 'USER_REFUND_REQUEST' ? 'REEMBOLSO' : acao] || 'O cliente pediu para cancelar o pedido',
      mensagem: txt(md.message ?? md.reason ?? md.applyReason ?? md.customerMessage),
      expira: ms(md.expiresAt), seExpirar: String(md.timeoutAction ?? '').toUpperCase(),
      ...(md.money ? { valor: n(md.money) / 100 } : {}),
      itens: (Array.isArray(md.items) ? md.items : Array.isArray(md.refundProducts) ? md.refundProducts : []).map((i: any) => `${n(i?.quantity) || 1}x ${txt(i?.name ?? i?.description)}`).filter((x: string) => !/x $/.test(x)),
      em: ev.quando,
    };
    ext.statusTexto = 'Cliente pediu cancelamento';
  } else {
    if (ext.disputa) ext.disputaFim = { ...ext.disputa, fim: ev.quando, resultado: txt(md.status ?? md.result ?? md.action ?? ev.codigo) };
    delete ext.disputa;
    const s = situacao(plataforma, ext.status || '');
    if (s) ext.statusTexto = s.rotulo;
  }
  return { ...dados, externo: ext, atualizadoEm: ev.quando };
}

// ---------- Datas (horário de Brasília) ----------
const fmtSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
function partesSP(t: number) {
  const o: Record<string, string> = {};
  for (const p of fmtSP.formatToParts(new Date(t))) o[p.type] = p.value;
  return { dia: `${o.year}-${o.month}-${o.day}`, hora: `${o.hour === '24' ? '00' : o.hour}:${o.minute}` };
}
export const diaSP = (t: number) => partesSP(t).dia;
export const horaSP = (t: number) => partesSP(t).hora;
const ms = (v: unknown) => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) ? t : 0; };

// ---------- Pedido da plataforma → pedido do DoceGestão ----------
const n = (v: unknown): number => {
  if (v && typeof v === 'object' && 'value' in (v as any)) return n((v as any).value);
  const x = Number(v);
  return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0;
};
const txt = (v: unknown) => (v == null ? '' : String(v)).trim();

export interface ItemDG { produtoId: string; nome: string; qtd: number; preco: number; obs?: string }

function itensDe(lista: any[]): ItemDG[] {
  return (Array.isArray(lista) ? lista : []).map((i) => {
    const qtd = n(i?.quantity) || 1;
    const total = n(i?.totalPrice) || (n(i?.unitPrice) + n(i?.optionsPrice)) * qtd;
    const opcoes = (Array.isArray(i?.options) ? i.options : []).map((o: any) => `${n(o?.quantity) > 1 ? n(o.quantity) + 'x ' : ''}${txt(o?.name)}`).filter(Boolean);
    const obs = [opcoes.join(', '), txt(i?.observations ?? i?.specialInstructions)].filter(Boolean).join(' · ');
    return { produtoId: '', nome: txt(i?.name) || 'Item', qtd, preco: qtd ? Math.round((total / qtd) * 100) / 100 : 0, ...(obs ? { obs } : {}) };
  });
}

export interface PedidoConvertido { id: string; dados: Record<string, any>; cliente: { nome: string; telefone: string; endereco: string; idPlataforma?: string; cpf?: string; bairro?: string } }

export const idPedido = (plataforma: Plataforma, orderId: string) => `${plataforma}-${orderId}`.replace(/[^A-Za-z0-9_-]/g, '');

/** iFood: pedido (GET /order/v1.0/orders/{id}) no formato do DoceGestão. */
export function converterIfood(o: any, conta: Pick<Conta, 'id' | 'nome'>, agora: number): PedidoConvertido {
  const entrega = o?.delivery ?? {};
  const end = entrega.deliveryAddress ?? {};
  const porLoja = String(entrega.deliveredBy || '').toUpperCase() === 'MERCHANT';
  const tipo = String(o?.orderType || '').toUpperCase();
  const quando = ms(o?.schedule?.deliveryDateTimeStart) || ms(entrega.deliveryDateTime) || ms(o?.takeout?.takeoutDateTime) || ms(o?.createdAt) || agora;
  const endereco = txt(end.formattedAddress) || [txt(end.streetName), txt(end.streetNumber)].filter(Boolean).join(', ');
  const enderecoCompleto = [endereco, txt(end.complement), txt(end.reference) && 'Ref.: ' + txt(end.reference)].filter(Boolean).join(' - ');
  const total = o?.total ?? {};
  const pago = n(o?.payments?.prepaid);
  const valor = n(total.orderAmount) || n(total.subTotal) + n(total.deliveryFee) - n(total.benefits);
  const metodos = (o?.payments?.methods ?? []).map((m: any) => [txt(m?.method), txt(m?.type)].filter(Boolean).join(' ')).filter(Boolean).join(', ');
  const tel = txt(o?.customer?.phone?.number);
  const local = txt(o?.customer?.phone?.localizer);
  const troco = (o?.payments?.methods ?? []).map((m: any) => n(m?.cash?.changeFor)).find((v: number) => v > 0) || 0;
  const cupons = (Array.isArray(o?.benefits) ? o.benefits : []).map((b: any) => {
    const quem = (Array.isArray(b?.sponsorshipValues) ? b.sponsorshipValues : []).filter((x: any) => n(x?.value) > 0).map((x: any) => `${txt(x?.description || x?.name)} R$ ${n(x?.value).toFixed(2).replace('.', ',')}`).join(' + ');
    return `${txt(b?.target) === 'DELIVERY_FEE' ? 'na entrega' : 'no pedido'} R$ ${n(b?.value).toFixed(2).replace('.', ',')}${quem ? ' (' + quem + ')' : ''}`;
  }).join('; ');
  const cpf = txt(o?.customer?.documentNumber);
  const coleta = txt(entrega.pickupCode);
  const agendado = String(o?.orderTiming || '').toUpperCase() === 'SCHEDULED';
  const janela = agendado ? [ms(o?.schedule?.deliveryDateTimeStart), ms(o?.schedule?.deliveryDateTimeEnd)].filter(Boolean) : [];
  return {
    id: idPedido('ifood', txt(o?.id)),
    cliente: { nome: txt(o?.customer?.name), telefone: tel, endereco: tipo === 'DELIVERY' ? enderecoCompleto : '', idPlataforma: txt(o?.customer?.id), cpf, bairro: txt(end.neighborhood) },
    dados: {
      origem: 'ifood',
      codigo: txt(o?.displayId) || txt(o?.id).slice(0, 8),
      titulo: '',
      clienteNome: txt(o?.customer?.name),
      tipoEntrega: tipo === 'DELIVERY' ? (porLoja ? 'entrega' : 'plataforma') : 'retirada',
      enderecoEntrega: tipo === 'DELIVERY' ? enderecoCompleto : '',
      bairro: tipo === 'DELIVERY' ? txt(end.neighborhood) : '',
      frete: n(total.deliveryFee),
      entrega: diaSP(quando),
      hora: horaSP(quando),
      etapa: 'fila',
      valor,
      pago: Math.min(valor, pago),
      itens: itensDe(o?.items),
      obs: [
        janela.length && `AGENDADO para ${diaSP(janela[0]).split('-').reverse().join('/')} das ${horaSP(janela[0])}${janela[1] ? ' às ' + horaSP(janela[1]) : ''}`,
        txt(o?.extraInfo), local && `Localizador: ${local}`, coleta && `Código de coleta: ${coleta}`,
        metodos && `Pagamento: ${metodos}`, troco && `Levar troco para R$ ${troco.toFixed(2).replace('.', ',')}`,
        cupons && `Desconto: ${cupons}`, cpf && `CPF na nota: ${cpf}`,
        tel && `Tel. iFood: ${tel}${local ? ' (' + local + ')' : ''}`,
      ].filter(Boolean).join('\n'),
      externo: {
        plataforma: 'ifood', integrado: true, contaId: conta.id, contaNome: conta.nome, orderId: txt(o?.id),
        entregaPor: porLoja ? 'MERCHANT' : tipo === 'DELIVERY' ? 'IFOOD' : '', agendado, ...(coleta ? { codigoColeta: coleta } : {}),
        tipoPedido: tipo, status: 'PLC', statusTexto: 'Novo pedido', statusEm: agora,
      },
      criadoEm: ms(o?.createdAt) || agora,
      atualizadoEm: agora,
    },
  };
}

/** Keeta (padrão Open Delivery): pedido (GET /v1/orders/{id}) no formato do DoceGestão. */
export function converterKeeta(o: any, conta: Pick<Conta, 'id' | 'nome'>, agora: number): PedidoConvertido {
  const entrega = o?.delivery ?? {};
  const end = entrega.deliveryAddress ?? {};
  const porLoja = String(entrega.deliveredBy || '').toUpperCase() === 'MERCHANT';
  const tipo = String(o?.type || '').toUpperCase();
  const quando = ms(o?.schedule?.scheduledDateTimeStart) || ms(entrega.deliveryDateTime) || ms(entrega.estimatedDeliveryDateTime) || ms(o?.takeout?.takeoutDateTime) || ms(o?.createdAt) || agora;
  const endereco = txt(end.formattedAddress) || [txt(end.street), txt(end.number)].filter(Boolean).join(', ');
  const enderecoCompleto = [endereco, txt(end.complement), txt(end.reference) && 'Ref.: ' + txt(end.reference)].filter(Boolean).join(' - ');
  const total = o?.total ?? {};
  const frete = (Array.isArray(o?.otherFees) ? o.otherFees : []).filter((f: any) => String(f?.type || '').toUpperCase() === 'DELIVERY_FEE').reduce((s: number, f: any) => s + n(f?.price), 0);
  const valor = n(total.orderAmount) || n(total.itemsPrice) + n(total.otherFees) - n(total.discount);
  const pago = n(o?.payments?.prepaid);
  const tel = txt(o?.customer?.phone?.number);
  return {
    id: idPedido('keeta', txt(o?.id)),
    cliente: { nome: txt(o?.customer?.name), telefone: tel, endereco: tipo === 'DELIVERY' ? enderecoCompleto : '', idPlataforma: txt(o?.customer?.id), cpf: txt(o?.customer?.documentNumber), bairro: txt(end.district) },
    dados: {
      origem: 'keeta',
      codigo: txt(o?.displayId) || txt(o?.id).slice(0, 8),
      titulo: '',
      clienteNome: txt(o?.customer?.name),
      tipoEntrega: tipo === 'DELIVERY' ? (porLoja ? 'entrega' : 'plataforma') : 'retirada',
      enderecoEntrega: tipo === 'DELIVERY' ? enderecoCompleto : '',
      bairro: tipo === 'DELIVERY' ? txt(end.district) : '',
      frete,
      entrega: diaSP(quando),
      hora: horaSP(quando),
      etapa: 'fila',
      valor,
      pago: Math.min(valor, pago),
      itens: itensDe(o?.items),
      obs: [txt(o?.extraInfo), tel && `Tel. Keeta: ${tel}${txt(o?.customer?.phone?.extension) ? ' ramal ' + txt(o.customer.phone.extension) : ''}`].filter(Boolean).join('\n'),
      externo: {
        plataforma: 'keeta', integrado: true, contaId: conta.id, contaNome: conta.nome, orderId: txt(o?.id),
        entregaPor: porLoja ? 'MERCHANT' : tipo === 'DELIVERY' ? 'KEETA' : '', agendado: String(o?.orderTiming || '').toUpperCase() === 'SCHEDULED',
        status: 'CREATED', statusTexto: 'Novo pedido', statusEm: agora,
      },
      criadoEm: ms(o?.createdAt) || agora,
      atualizadoEm: agora,
    },
  };
}

export const converter = (p: Plataforma, o: any, conta: Pick<Conta, 'id' | 'nome'>, agora: number) =>
  p === 'ifood' ? converterIfood(o, conta, agora) : converterKeeta(o, conta, agora);

/** Evento recebido no polling, nos dois formatos. */
export interface Evento { id: string; codigo: string; orderId: string; quando: number; bruto: any }
export function lerEvento(p: Plataforma, e: any): Evento | null {
  const id = txt(e?.id ?? e?.eventId);
  const orderId = txt(e?.orderId ?? e?.correlationId);
  const codigo = txt(p === 'ifood' ? e?.code ?? e?.fullCode : e?.eventType ?? e?.code).toUpperCase();
  if (!id || !orderId || !codigo) return null;
  return { id, codigo, orderId, quando: ms(e?.createdAt) || Date.now(), bruto: e };
}

/** É o primeiro evento de um pedido novo? (pede para confirmar sozinho, se a conta quiser). */
export const ehNovo = (p: Plataforma, codigo: string) => (p === 'ifood' ? codigo === 'PLC' : codigo === 'CREATED' || codigo === 'PLACED');

/** Pedido da loja com entregador próprio que já foi pego e ainda não foi avisado como saído. */
export function precisaDespachar(d: Record<string, any>): boolean {
  const e = d?.externo ?? {};
  if (!e.integrado || e.entregaPor !== 'MERCHANT' || e.despachadoEm || d.cancelado) return false;
  if (['DSP', 'CON', 'CAN', 'DISPATCHED', 'DELIVERED', 'CONCLUDED', 'CANCELLED', 'PICKED_UP', 'ORDER_COLLECTED'].includes(String(e.status || ''))) return false;
  return !!(d.entregadorId && d.pegaEm);
}

/** O telefone do iFood é um 0800 com localizador que muda a cada pedido: não serve para achar o cliente. */
export const foneReal = (plataforma: Plataforma, tel: string) => {
  const d = String(tel || '').replace(/\D/g, '');
  return plataforma === 'ifood' || /^0800/.test(d) || d.length < 10 ? '' : tel;
};
const soDig = (v: unknown) => String(v ?? '').replace(/\D/g, '');

/** Escolhe o cliente já cadastrado: pelo id do cliente na plataforma, depois pelo CPF, depois pelo telefone real. */
export function acharClienteDaPlataforma(lista: { id: string; dados: Record<string, any> }[], plataforma: Plataforma, cli: PedidoConvertido['cliente']): string | null {
  const campo = plataforma === 'ifood' ? 'ifoodId' : 'keetaId';
  if (cli.idPlataforma) { const a = lista.find((c) => String(c.dados?.[campo] || '') === cli.idPlataforma); if (a) return a.id; }
  const cpf = soDig(cli.cpf);
  if (cpf.length === 11 || cpf.length === 14) { const a = lista.find((c) => soDig(c.dados?.cpf ?? c.dados?.cnpj) === cpf); if (a) return a.id; }
  const tel = soDig(foneReal(plataforma, cli.telefone));
  if (tel.length >= 10) { const a = lista.find((c) => { const t = soDig(c.dados?.telefone); return t.length >= 8 && t.slice(-8) === tel.slice(-8); }); if (a) return a.id; }
  return null;
}
