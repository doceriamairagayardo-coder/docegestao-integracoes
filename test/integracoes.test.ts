import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aplicarEvento, assinaturaKeeta, converterIfood, converterKeeta, ehNovo, idPedido, lerEvento, precisaDespachar, rotasDe, situacao, type Conta } from '../lib/integracoes.js';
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

test('rotas avançadas e assinatura', () => {
  assert.equal(rotasDe(conta('ifood')).url, 'https://merchant-api.ifood.com.br');
  const r = rotasDe(conta('keeta', { url_base: 'https://x.test/', rotas: { polling: '/ev' } as any }));
  assert.equal(r.url, 'https://x.test');
  assert.equal(r.rotas.polling, '/ev');

  assert.equal(assinaturaKeeta('{}', 'k').length, 64);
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
    assert.equal(vistos[2].init.body, JSON.stringify([{ id: 'e', orderId: 'o', eventType: 'CREATED' }]));
    assert.equal(vistos[2].init.headers['X-App-Signature'], assinaturaKeeta(vistos[2].init.body, 'seg'));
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

test('WhatsApp/Instagram: cliente e orçamento automáticos', async () => {
  const { planejar, novoOrcamento, chaveFone } = await import('../lib/meta-contato.js');
  const { lerAvisoMeta } = await import('../lib/meta.js');
  const hoje = '2026-12-15';
  const clientes = [{ id: 'c1', telefone: '(47) 99999-1234' }, { id: 'c2', instagramId: '777' }];
  const orc = [{ id: 'o1', clienteId: 'c2', status: 'enviado', validade: '2026-12-20' }, { id: 'o2', clienteId: 'c1', status: 'aprovado' }];
  assert.equal(chaveFone('5547999991234'), chaveFone('(47) 9999-1234'));
  let p = planejar({ canal: 'whatsapp', contato: '554799991234', nome: 'Ana' }, clientes, orc, hoje);
  assert.deepEqual([p.clienteId, p.criarOrcamento, p.novoCliente], ['c1', true, null]);
  p = planejar({ canal: 'instagram', contato: '777' }, clientes, orc, hoje);
  assert.equal(p.orcamentoAberto, 'o1');
  p = planejar({ canal: 'instagram', contato: '888' }, clientes, orc, hoje, { usuario: 'joana' });
  assert.equal(p.novoCliente?.nome, '@joana');
  assert.equal(p.novoCliente?.instagramId, '888');
  p = planejar({ canal: 'whatsapp', contato: '5511912345678', nome: 'Bia' }, clientes, [{ id: 'o3', clienteId: 'c1', status: 'enviado', validade: '2026-12-01' }], hoje);
  assert.equal(p.novoCliente?.telefone, '5511912345678');
  const o = novoOrcamento('c9', { canal: 'whatsapp', texto: 'Oi, quero um bolo' }, 12, hoje, 1);
  assert.equal(o.status, 'rascunho'); assert.equal(o.canal, 'WhatsApp'); assert.equal(o.validade, '2026-12-22'); assert.match(o.obs, /quero um bolo/);
  const av = lerAvisoMeta({ entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'PN1' }, contacts: [{ wa_id: '5547', profile: { name: 'Ana' } }], messages: [{ id: 'm1', from: '5547', type: 'text', text: { body: 'oi' }, timestamp: '1' }] } }] }, { id: 'IG1', messaging: [{ sender: { id: '9' }, recipient: { id: 'IG1' }, timestamp: 1, message: { mid: 'x', text: 'olá' } }] }] });
  assert.equal(av.mensagens[0].destino, 'PN1'); assert.equal(av.mensagens[1].destino, 'IG1');
});
