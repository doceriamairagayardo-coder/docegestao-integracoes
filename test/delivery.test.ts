import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarCardapio, conferirPedido, docPedido, textoWhats, ErroPedido, num, type EntradaPedido } from '../lib/delivery.js';

const empresa = { nome: 'Maira Gayardo Doceria', whatsapp: '(47) 99999-1234', bairros: [{ nome: 'Centro', taxa: 8 }, { nome: 'Fazenda', taxa: '10,50' }], pix: 'pix@exemplo.com' };
const catalogos = [
  { id: 'loja', dados: { nome: 'Loja', usos: { caixa: true } , itens: [{ produtoId: 'secreto', preco: 1 }] } },
  { id: 'deli', dados: { nome: 'Delivery', usos: { delivery: true }, itens: [
    { produtoId: 'brigadeiro', preco: '' }, { produtoId: 'bolo', preco: '89,90' }, { produtoId: 'inativo' }, { produtoId: 'acabou' }, { produtoId: 'sumiu' },
  ] } },
  { id: 'off', dados: { nome: 'Desligado', ativo: false, usos: { delivery: true }, itens: [{ produtoId: 'secreto' }] } },
];
const produtos = [
  { id: 'brigadeiro', dados: { nome: 'Brigadeiro', categoria: 'Docinhos', preco: 4.5, foto: 'data:image/jpeg;base64,AAAA' } },
  { id: 'bolo', dados: { nome: 'Bolo de pote', categoria: 'Bolos', preco: 20, descricao: 'Chocolate' } },
  { id: 'inativo', dados: { nome: 'Velho', preco: 3, ativo: false } },
  { id: 'acabou', dados: { nome: 'Alfajor', categoria: 'Docinhos', preco: 9, estoque: 0 } },
  { id: 'secreto', dados: { nome: 'Secreto', preco: 1 } },
];

const C = montarCardapio(empresa, catalogos, produtos);
const base: EntradaPedido = { itens: [{ id: 'brigadeiro', qtd: 10, obs: 'sem granulado' }, { id: 'bolo', qtd: 1 }], tipo: 'entrega', nome: 'Ana', telefone: '47 98888-7777', bairro: 'Fazenda', endereco: 'Rua A, 10', pagamento: 'pix' };

test('números no jeito brasileiro', () => {
  assert.equal(num('1.234,50'), 1234.5);
  assert.equal(num('12.5'), 12.5);
  assert.equal(num(''), 0);
});

test('cardápio só com catálogos ligados para o delivery', () => {
  assert.deepEqual(C.categorias.map((c) => c.nome), ['Docinhos', 'Bolos']);
  const ids = C.categorias.flatMap((c) => c.produtos.map((p) => p.id));
  assert.deepEqual(ids, ['brigadeiro', 'acabou', 'bolo']);
  const bolo = C.categorias[1].produtos[0];
  assert.equal(bolo.preco, 89.9);
  assert.equal(C.categorias[0].produtos[1].esgotado, true);
  assert.match(C.categorias[0].produtos[0].foto, /^\/api\/delivery\/foto\?id=brigadeiro&v=/);
  assert.equal(C.loja.whatsapp, '5547999991234');
  assert.deepEqual(C.loja.bairros, [{ nome: 'Centro', taxa: 8 }, { nome: 'Fazenda', taxa: 10.5 }]);
  assert.equal(JSON.stringify(C).includes('base64'), false);
});

test('preço e taxa vêm do servidor', () => {
  const c = conferirPedido(C, base, '2026-12-14');
  assert.equal(c.subtotal, 134.9);
  assert.equal(c.frete, 10.5);
  assert.equal(c.total, 145.4);
  const r = conferirPedido(C, { ...base, tipo: 'retirada', bairro: undefined, endereco: undefined }, '2026-12-14');
  assert.equal(r.frete, 0);
  assert.equal(r.total, 134.9);
});

test('pedidos recusados', () => {
  const recusa = (e: Partial<EntradaPedido>, msg: RegExp) => assert.throws(() => conferirPedido(C, { ...base, ...e }, '2026-12-14'), (x: unknown) => x instanceof ErroPedido && msg.test((x as Error).message));
  recusa({ itens: [{ id: 'secreto', qtd: 1 }] }, /saiu do cardápio/);
  recusa({ itens: [{ id: 'acabou', qtd: 1 }] }, /esgotou/);
  recusa({ bairro: 'Lua' }, /bairro/);
  recusa({ telefone: '123' }, /DDD/);
  recusa({ pagamento: 'boleto' }, /pagamento/);
  recusa({ quando: 'agendar', data: '2026-12-01', hora: '10:00' }, /data/);
  assert.throws(() => conferirPedido({ ...C, loja: { ...C.loja, minimo: 200 } }, base, '2026-12-14'), /mínimo/);
  assert.throws(() => conferirPedido({ ...C, loja: { ...C.loja, aberto: false } }, base, '2026-12-14'), /não está recebendo/);
});

test('pedido gravado no formato da Produção', () => {
  const c = conferirPedido(C, { ...base, pagamento: 'dinheiro', trocoPara: 200 }, '2026-12-14');
  const d = docPedido({ ...base, pagamento: 'dinheiro', trocoPara: 200 }, c, { numero: 42, clienteId: 'cli1', agora: new Date(0), hoje: '2026-12-14', horaAgora: '15:30' });
  assert.equal(d.origem, 'delivery');
  assert.equal(d.etapa, 'fila');
  assert.equal(d.valor, 145.4);
  assert.equal(d.entrega, '2026-12-14');
  assert.equal(d.hora, '15:30');
  assert.equal(d.tipoEntrega, 'entrega');
  assert.equal(d.trocoPara, 200);
  assert.match(d.obs, /Brigadeiro: sem granulado/);
  assert.match(d.enderecoEntrega, /Rua A, 10 · Fazenda/);
  const t = textoWhats(42, base, c);
  assert.match(t, /Pedido nº 42/);
  assert.match(t, /Total: R\$ 145,40/);
});
