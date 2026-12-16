import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonCanonico, acharClienteDaPlataforma, foneReal, aplicarDisputa, aplicarEvento, assinaturaKeeta, ehDisputa, converterIfood, converterKeeta, ehNovo, idPedido, lerEvento, precisaDespachar, rotasDe, situacao, type Conta } from '../lib/integracoes.js';
import { buscarEventos, confirmarEventos, pedirToken } from '../lib/integ-api.js';

const conta = (p: 'ifood' | 'keeta', extra: Partial<Conta> = {}): Conta => ({
  id: 'c1', plataforma: p, nome: 'Loja Centro', ativo: true, merchant_id: '3fa85f64-5717-4562-b3fc-2c963f66afa6, 4fa85f64-5717-4562-b3fc-2c963f66afa6', loja_plataforma: '', client_id: 'cid', client_secret: 'seg',
  confirmar_auto: true, avisar_saida: true, url_base: '', rotas: {}, ...extra,
} as Conta);

const ifood = {
  id: 'abc-123', displayId: '4821', orderType: 'DELIVERY', orderTiming: 'IMMEDIATE', createdAt: '2026-12-15T15:00:00Z',
  customer: { name: 'Ana', phone: { number: '0800 123', localizer: '777' } },
  delivery: { deliveredBy: 'MERCHANT', deliveryDateTime: '2026-12-15T15:40:00Z', deliveryAddress: { formattedAddress: 'Rua A, 10', neighborhood: 'Centro', complement: 'ap 2' } },
  items: [{ name: 'Brigadeiro', quantity: 2, unitPrice: 4, totalPrice: 9, options: [{ name: 'Granulado', quantity: 1 }] }],
  total: { subTotal: 9, deliveryFee: 8, orderAmount: 17 }, payments: { prepaid: 17, methods: [{ method: 'CREDIT', type: 'ONLINE' }] },
};

test('iFood vira pedido do DoceGestão', () => {
  const r = converterIfood(ifood, { id: 'c1', nome: 'Loja Centro' }, 0);
  assert.equal(r.id, 'ifood-abc-123');
  assert.equal(r.dados.codigo, '4821');
  assert.equal(r.dados.tipoEntrega, 'entrega');
  assert.equal(r.dados.bairro, 'Centro');
  assert.equal(r.dados.entrega, '2026-12-15');
  assert.equal(r.dados.hora, '12:40');
  assert.equal(r.dados.valor, 17);
  assert.equal(r.dados.pago, 17);
  assert.equal(r.dados.itens[0].preco, 4.5);
  assert.match(r.dados.itens[0].obs, /Granulado/);
  assert.equal(r.dados.externo.integrado, true);
  assert.equal(r.dados.externo.entregaPor, 'MERCHANT');
});

test('Keeta com entrega da plataforma', () => {
  const r = converterKeeta({ id: 'k9', displayId: 'K9', type: 'DELIVERY', delivery: { deliveredBy: 'MARKETPLACE', deliveryAddress: { street: 'Rua B', number: '5', district: 'Fazenda' } },
    items: [{ name: 'Bolo', quantity: 1, totalPrice: { value: 30 } }], otherFees: [{ type: 'DELIVERY_FEE', price: { value: 6 } }], total: { orderAmount: { value: 36 } }, payments: { prepaid: 36 } }, { id: 'c2', nome: 'K' }, Date.parse('2026-12-15T12:00:00Z'));
  assert.equal(r.dados.tipoEntrega, 'plataforma');
  assert.equal(r.dados.frete, 6);
  assert.equal(r.dados.valor, 36);
  assert.equal(r.dados.enderecoEntrega, 'Rua B, 5');
  assert.equal(r.dados.externo.entregaPor, 'KEETA');
});

test('status só anda para frente e cancelado vale sempre', () => {
  let d: any = { etapa: 'fila', externo: {} };
  d = aplicarEvento(d, 'ifood', 'SPS', 1);
  assert.equal(d.etapa, 'preparo');
  d = aplicarEvento(d, 'ifood', 'CFM', 2);
  assert.equal(d.etapa, 'preparo');
  d = aplicarEvento(d, 'ifood', 'DSP', 3);
  assert.equal(d.etapa, 'pronto');
  assert.equal(d.externo.saiuEm, 3);
  d = aplicarEvento(d, 'ifood', 'CON', Date.parse('2026-12-15T13:00:00Z'));
  assert.equal(d.etapa, 'entregue');
  assert.equal(d.entregueEm, '2026-12-15');
  assert.equal(aplicarEvento(d, 'ifood', 'XYZ', 5), null);
  const c = aplicarEvento({ etapa: 'preparo' }, 'keeta', 'CANCELLED', 9)!;
  assert.equal(c.cancelado, true);
  assert.equal(situacao('keeta', 'delivered')?.etapa, 'entregue');
});

test('eventos, pedido novo e despacho', () => {
  assert.deepEqual(lerEvento('ifood', { id: 'e1', code: 'PLC', orderId: 'o1', createdAt: '2026-12-15T10:00:00Z' })?.codigo, 'PLC');
  assert.equal(lerEvento('keeta', { eventId: 'e2', eventType: 'CREATED', orderId: 'o2' })?.id, 'e2');
  assert.equal(lerEvento('ifood', { id: 'e3' }), null);
  assert.ok(ehNovo('ifood', 'PLC') && ehNovo('keeta', 'CREATED') && !ehNovo('ifood', 'CFM'));
  const base = { entregadorId: 'x', pegaEm: 1, externo: { integrado: true, entregaPor: 'MERCHANT', status: 'RTP' } };
  assert.equal(precisaDespachar(base), true);
  assert.equal(precisaDespachar({ ...base, pegaEm: 0 }), false);
  assert.equal(precisaDespachar({ ...base, externo: { ...base.externo, entregaPor: 'IFOOD' } }), false);
  assert.equal(precisaDespachar({ ...base, externo: { ...base.externo, despachadoEm: 5 } }), false);
  assert.equal(idPedido('keeta', 'a/b c'), 'keeta-abc');
});

test('rotas avançadas e assinatura', async () => {
  assert.equal(rotasDe(conta('ifood')).url, 'https://merchant-api.ifood.com.br');
  const r = rotasDe(conta('keeta', { url_base: 'https://x.test/', rotas: { polling: '/ev' } as any }));
  assert.equal(r.url, 'https://x.test');
  assert.equal(r.rotas.polling, '/ev');

  // Exemplos da documentação da Keeta (string de assinatura) + HMAC-SHA256 em Base64
  const { createHmac } = await import('node:crypto');
  const b64 = (t: string) => createHmac('sha256', 'k').update(t).digest('base64');
  assert.equal(assinaturaKeeta('https://api.exemplo.com.br/v1/pedidos', { pagina: '2', limite: '10', ordem: 'data' }, '', 'k'), b64('https://api.exemplo.com.br/v1/pedidos&limite=10&ordem=data&pagina=2'));
  assert.equal(assinaturaKeeta('https://api.exemplo.com.br/v1/pedidos', {}, jsonCanonico({ quantidade: 6, produto: 'Coxinha' }), 'k'), b64('https://api.exemplo.com.br/v1/pedidos&{"produto":"Coxinha","quantidade":6}'));
  assert.equal(assinaturaKeeta('https://x/v1/orders/1/readyForPickup', {}, '{}', 'k'), b64('https://x/v1/orders/1/readyForPickup'));
});

test('chamadas HTTP (fetch simulado)', async () => {
  const vistos: any[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: any) => {
    vistos.push({ url, init });
    if (url.endsWith('/oauth/token')) return new Response(JSON.stringify({ accessToken: 'T', expiresIn: 21600 }), { status: 200 });
    if (url.includes('polling')) return new Response(null, { status: 204 });
    return new Response('', { status: 202 });
  }) as any;
  try {
    const t = await pedirToken(conta('ifood'));
    assert.equal(t.token, 'T');
    assert.match(vistos[0].init.body, /grantType=client_credentials/);
    assert.deepEqual(await buscarEventos(conta('ifood'), 'T'), []);
    assert.equal(vistos[1].init.headers['x-polling-merchants'], '3fa85f64-5717-4562-b3fc-2c963f66afa6,4fa85f64-5717-4562-b3fc-2c963f66afa6');
    await confirmarEventos(conta('keeta'), 'T', [{ id: 'e', orderId: 'o', codigo: 'CREATED' }]);
    assert.equal(vistos[2].init.body, '[{"eventType":"CREATED","id":"e","orderId":"o"}]');
    assert.equal(vistos[2].init.headers['X-App-Signature'], assinaturaKeeta('https://open.mykeeta.com/api/open/opendelivery/v1/events/acknowledgment', {}, vistos[2].init.body, 'seg'));
    globalThis.fetch = (async () => new Response(JSON.stringify({ message: 'invalid client' }), { status: 401 })) as any;
    await assert.rejects(pedirToken(conta('keeta')), /Keeta respondeu 401: invalid client/);
  } finally { globalThis.fetch = orig; }
});

test('ID da loja do iFood precisa ser UUID', async () => {
  const { lojas } = await import('../lib/integ-api.js');
  assert.equal(lojas({ plataforma: 'ifood', merchant_id: '3fa85f64-5717-4562-b3fc-2c963f66afa6, 4fa85f64-5717-4562-b3fc-2c963f66afa6' }), '3fa85f64-5717-4562-b3fc-2c963f66afa6,4fa85f64-5717-4562-b3fc-2c963f66afa6');
  assert.throws(() => lojas({ plataforma: 'ifood', merchant_id: '123456' }), /não é um ID de loja do iFood/);
  assert.equal(lojas({ plataforma: 'keeta', merchant_id: 'maira-centro' }), 'maira-centro');
});

test('WhatsApp/Instagram: mensagem vira lead (sem cliente nem orçamento)', async () => {
  const { planejarLead, idLead, chaveFone } = await import('../lib/meta-contato.js');
  const { lerAvisoMeta } = await import('../lib/meta.js');
  const agora = Date.parse('2026-12-15T15:00:00Z');
  const clientes = [{ id: 'c1', telefone: '(47) 99999-1234' }, { id: 'c2', instagramId: '777' }];
  assert.equal(chaveFone('5547999991234'), chaveFone('(47) 9999-1234'));
  assert.equal(idLead({ canal: 'whatsapp', contato: '47 99999-1234' }), 'wa5547999991234');
  assert.equal(idLead({ canal: 'instagram', contato: '888' }), 'ig888');
  // novo do Instagram: sem cliente, status novo, agenda hoje
  let l = planejarLead({ canal: 'instagram', contato: '888', texto: 'oi', quando: '2026-12-15T14:00:00Z' }, null, clientes, [], agora, { usuario: 'joana' })!;
  assert.deepEqual([l.status, l.usuario, l.agendado, l.clienteId, l.texto], ['novo', 'joana', '2026-12-15', undefined, 'oi']);
  // WhatsApp de cliente com pedido recente: não vira lead
  assert.equal(planejarLead({ canal: 'whatsapp', contato: '554799991234', nome: 'Ana', texto: 'oi', quando: '' }, null, clientes, [{ clienteId: 'c1', criadoEm: agora - 86400e3 }], agora), null);
  // cliente sem pedido recente: lead ligado ao cliente
  l = planejarLead({ canal: 'whatsapp', contato: '554799991234', nome: 'Ana', texto: 'oi', quando: '' }, null, clientes, [{ clienteId: 'c1', criadoEm: agora - 40 * 86400e3 }], agora)!;
  assert.deepEqual([l.clienteId, l.telefone, l.nome], ['c1', '554799991234', 'Ana']);
  // escreveu de novo depois do contato da loja: volta para hoje e zera feitos, mantém o resto do crm
  const antes = { status: 'novo', agendado: '2026-12-10', ultimaLoja: '2026-12-12T10:00:00Z', crm: { feitos: { lead1: 1 }, adiar: { x: 1 } } };
  l = planejarLead({ canal: 'instagram', contato: '888', texto: 'e aí?', quando: '2026-12-15T14:00:00Z' }, antes, clientes, [], agora)!;
  assert.deepEqual([l.agendado, l.crm.feitos, l.crm.adiar, l.texto], ['2026-12-15', {}, { x: 1 }, 'e aí?']);
  // descartado: só atualiza o texto, não muda status nem agenda
  l = planejarLead({ canal: 'instagram', contato: '888', texto: 'oi de novo', quando: '2026-12-15T14:00:00Z' }, { ...antes, status: 'descartado' }, clientes, [], agora)!;
  assert.deepEqual([l.status, l.agendado, l.texto], ['descartado', '2026-12-10', 'oi de novo']);
  const av = lerAvisoMeta({ entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'PN1' }, contacts: [{ wa_id: '5547', profile: { name: 'Ana' } }], messages: [{ id: 'm1', from: '5547', type: 'text', text: { body: 'oi' }, timestamp: '1' }] } }] }, { id: 'IG1', messaging: [{ sender: { id: '9' }, recipient: { id: 'IG1' }, timestamp: 1, message: { mid: 'x', text: 'olá' } }] }] });
  assert.equal(av.mensagens[0].destino, 'PN1'); assert.equal(av.mensagens[1].destino, 'IG1');
});

test('iFood: troco, desconto, CPF, código de coleta e agendado vão para as observações', () => {
  const o = { ...ifood, orderTiming: 'SCHEDULED', schedule: { deliveryDateTimeStart: '2026-12-16T13:00:00Z', deliveryDateTimeEnd: '2026-12-16T13:30:00Z' },
    customer: { ...ifood.customer, documentNumber: '12345678900' }, delivery: { ...ifood.delivery, pickupCode: '4321' },
    payments: { prepaid: 0, methods: [{ method: 'CASH', type: 'OFFLINE', cash: { changeFor: 50 } }] },
    benefits: [{ value: 5, target: 'CART', sponsorshipValues: [{ name: 'IFOOD', description: 'iFood', value: 5 }] }] };
  const r = converterIfood(o, { id: 'c1', nome: 'Loja' }, 0);
  assert.match(r.dados.obs, /AGENDADO para 16\/12\/2026 das 10:00 às 10:30/);
  assert.match(r.dados.obs, /troco para R\$ 50,00/);
  assert.match(r.dados.obs, /Desconto: no pedido R\$ 5,00 \(iFood R\$ 5,00\)/);
  assert.match(r.dados.obs, /CPF na nota: 12345678900/);
  assert.equal(r.dados.externo.codigoColeta, '4321');
  assert.equal(r.dados.externo.agendado, true);
});

test('pedido de cancelamento do cliente abre e fecha', () => {
  const base = converterIfood(ifood, { id: 'c1', nome: 'Loja' }, 0).dados;
  const ev = lerEvento('ifood', { id: 'e9', code: 'HSD', orderId: 'abc-123', createdAt: '2026-12-15T15:05:00Z', metadata: { disputeId: 'd-1', action: 'CANCELLATION', message: 'Demorou', expiresAt: '2026-12-15T15:10:00Z', timeoutAction: 'ACCEPT_CANCELLATION' } })!;
  assert.ok(ehDisputa(ev.codigo));
  const a = aplicarDisputa(base, 'ifood', ev);
  assert.equal(a.externo.disputa.id, 'd-1');
  assert.equal(a.externo.disputa.mensagem, 'Demorou');
  assert.equal(a.externo.statusTexto, 'Cliente pediu cancelamento');
  assert.equal(a.etapa, base.etapa);
  const f = aplicarDisputa(a, 'ifood', lerEvento('ifood', { id: 'e10', code: 'HSS', orderId: 'abc-123', metadata: { status: 'REJECTED' } })!);
  assert.equal(f.externo.disputa, undefined);
  assert.equal(f.externo.disputaFim.resultado, 'REJECTED');
  assert.equal(f.externo.statusTexto, 'Novo pedido');
});

test('pedido de cancelamento pela loja não muda a etapa nem cancela', () => {
  const base = converterIfood(ifood, { id: 'c1', nome: 'Loja' }, 0).dados;
  const a = aplicarEvento(base, 'ifood', 'CAR', 5)!;
  assert.equal(a.cancelado, undefined);
  assert.equal(a.externo.statusTexto, 'Cancelamento pedido pela loja');
  assert.equal(aplicarEvento(a, 'ifood', 'CAN', 6)!.cancelado, true);
});

test('rotas novas do iFood', () => {
  const r = rotasDe(conta('ifood')).rotas;
  assert.equal(r.pronto, '/order/v1.0/orders/{id}/readyToPickup');
  assert.equal(r.cancelar, '/order/v1.0/orders/{id}/requestCancellation');
  assert.equal(r.disputaRecusar, '/order/v1.0/disputes/{id}/reject');
});

test('cancelar e responder disputa mandam o corpo certo', async () => {
  const { pedirCancelamento, responderDisputa, avisarPronto } = await import('../lib/integ-api.js');
  const chamadas: any[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => { chamadas.push({ url: String(url), init }); return new Response('', { status: 202 }); }) as any;
  try {
    await pedirCancelamento(conta('ifood'), 'tk', 'o1', '501', 'Produto indisponível');
    await responderDisputa(conta('ifood'), 'tk', 'd-1', false, 'Já saiu');
    await avisarPronto(conta('ifood'), 'tk', 'o1');
  } finally { globalThis.fetch = orig; }
  assert.equal(chamadas[0].url, 'https://merchant-api.ifood.com.br/order/v1.0/orders/o1/requestCancellation');
  assert.deepEqual(JSON.parse(chamadas[0].init.body), { reason: 'Produto indisponível', cancellationCode: '501' });
  assert.equal(chamadas[1].url, 'https://merchant-api.ifood.com.br/order/v1.0/disputes/d-1/reject');
  assert.deepEqual(JSON.parse(chamadas[1].init.body), { reason: 'Já saiu' });
  assert.equal(chamadas[2].url, 'https://merchant-api.ifood.com.br/order/v1.0/orders/o1/readyToPickup');
});

test('cliente do pedido: acha pelo id do iFood, CPF ou telefone real; 0800 do iFood não conta', () => {
  const lista = [
    { id: 'a', dados: { nome: 'Ana', ifoodId: 'cust-1' } },
    { id: 'b', dados: { nome: 'Bia', cpf: '123.456.789-00' } },
    { id: 'c', dados: { nome: 'Caio', telefone: '(11) 98888-7777' } },
  ];
  assert.equal(acharClienteDaPlataforma(lista, 'ifood', { nome: 'X', telefone: '', endereco: '', idPlataforma: 'cust-1' }), 'a');
  assert.equal(acharClienteDaPlataforma(lista, 'ifood', { nome: 'X', telefone: '', endereco: '', cpf: '12345678900' }), 'b');
  assert.equal(acharClienteDaPlataforma(lista, 'ifood', { nome: 'X', telefone: '11988887777', endereco: '' }), null);
  assert.equal(acharClienteDaPlataforma(lista, 'keeta', { nome: 'X', telefone: '+55 11 98888-7777', endereco: '' }), 'c');
  assert.equal(foneReal('keeta', '0800 123 4567'), '');
  const r = converterIfood({ ...ifood, customer: { id: 'cust-9', name: 'Ana', documentNumber: '1', phone: { number: '0800 123' } } }, { id: 'c1', nome: 'L' }, 0);
  assert.equal(r.cliente.idPlataforma, 'cust-9');
});

test('Keeta: confirmar manda createdAt e código; onboarding usa merchantId na query', async () => {
  const { confirmarPedido, registrarLojaKeeta, responderDisputa } = await import('../lib/integ-api.js');
  const vistos: any[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: any) => { vistos.push({ url, init }); return new Response('{}', { status: 201 }); }) as any;
  try {
    await confirmarPedido(conta('keeta'), 'T', 'o1', { numero: 57, criadoEm: Date.parse('2026-12-15T15:00:00Z') });
    await registrarLojaKeeta(conta('keeta', { merchant_id: 'mg-centro', loja_plataforma: '159416882' }), 'T');
    await responderDisputa(conta('keeta'), 'T', 'o1', false, 'Já saiu');
    await responderDisputa(conta('keeta'), 'T', 'o1', true);
  } finally { globalThis.fetch = orig; }
  assert.equal(vistos[0].init.body, '{"createdAt":"2026-12-15T15:00:00Z","orderExternalCode":"57","reason":"Aceito pelo DoceGestão"}');
  assert.equal(vistos[1].url, 'https://open.mykeeta.com/api/open/opendelivery/v1/merchantOnboarding?merchantId=mg-centro');
  assert.equal(vistos[1].init.method, 'PUT');
  assert.equal(vistos[1].init.body, '{"keetaMerchantId":159416882}');
  assert.match(vistos[2].url, /rejectRefund$/);
  assert.equal(vistos[2].init.body, '{"code":"OTHER","reason":"Já saiu"}');
  assert.match(vistos[3].url, /acceptRefund$/);
  assert.equal(vistos[3].init.body, undefined);
});

test('Keeta: pedido de reembolso do cliente (metadata em texto) vira aviso', () => {
  const base = converterKeeta({ id: 'k1', type: 'DELIVERY', total: { orderAmount: 30 } }, { id: 'c1', nome: 'L' }, 0).dados;
  const ev = lerEvento('keeta', { eventId: 'e1', eventType: 'USER_REFUND_REQUEST', orderId: 'k1', createdAt: '2026-12-15T15:00:00Z', metadata: '{"money":8500,"applyReason":"Ordem errada"}' })!;
  const a = aplicarDisputa(base, 'keeta', ev);
  assert.equal(a.externo.disputa.id, 'k1');
  assert.equal(a.externo.disputa.mensagem, 'Ordem errada');
  assert.equal(a.externo.disputa.valor, 85);
});
