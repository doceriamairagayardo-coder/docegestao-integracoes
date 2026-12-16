import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarCardapioMesa, contaPublica, conferirItensMesa, codigoValido, numeroValido, ErroMesa } from '../lib/mesa.ts';

const produtos = [
  { id: 'cafe', dados: { nome: 'Café', categoria: 'Bebidas', preco: 6 } },
  { id: 'bolo', dados: { nome: 'Bolo', categoria: 'Bolos', preco: '15,50', estoque: 0 } },
  { id: 'off', dados: { nome: 'Velho', preco: 3, ativo: false } },
  { id: 'zero', dados: { nome: 'Sem preço', preco: '' } },
];

test('sem catálogo de mesa: todos os produtos ativos com preço', () => {
  const c = montarCardapioMesa([{ id: 'x', dados: { usos: { caixa: true }, itens: [{ produtoId: 'cafe' }] } }], produtos);
  const ids = c.categorias.flatMap((k) => k.produtos.map((p) => p.id)).sort();
  assert.deepEqual(ids, ['bolo', 'cafe']);
  assert.equal(c.categorias.find((k) => k.nome === 'Bolos')!.produtos[0].esgotado, true);
});

test('com catálogo de mesa: só os itens dele, com preço do catálogo', () => {
  const c = montarCardapioMesa([{ id: 'm', dados: { usos: { mesa: true }, itens: [{ produtoId: 'cafe', preco: '7,00' }, { produtoId: 'off' }] } }], produtos);
  assert.deepEqual(c.categorias.flatMap((k) => k.produtos.map((p) => [p.id, p.preco])), [['cafe', 7]]);
});

test('conta da mesa: comandas abertas, itens e chamados', () => {
  const mesa = { id: 'm3', dados: { numero: 3, qr: 'abc123' } };
  const comandas = [
    { id: 'c1', dados: { mesaId: 'm3', aberta: true, abertaEm: 1, itens: [{ nome: 'Café', qtd: 2, preco: 6, enviado: true }] } },
    { id: 'c2', dados: { mesaId: 'm3', aberta: false, itens: [{ nome: 'X', qtd: 1, preco: 99 }] } },
    { id: 'c3', dados: { mesaId: 'outra', aberta: true, itens: [{ nome: 'Y', qtd: 1, preco: 50 }] } },
  ];
  const chamados = [
    { id: 'h1', dados: { mesaId: 'm3', tipo: 'pedido', itens: [{ nome: 'Bolo', qtd: 1 }], criadoEm: 5 } },
    { id: 'h2', dados: { mesaId: 'm3', tipo: 'atendente', criadoEm: 6 } },
    { id: 'h3', dados: { mesaId: 'm3', tipo: 'conta', criadoEm: 2, atendido: true } },
  ];
  const r = contaPublica({ nome: 'Doceria' }, mesa, comandas, chamados);
  assert.equal(r.total, 12);
  assert.equal(r.comandas.length, 1);
  assert.equal(r.comandas[0].itens[0].naCozinha, true);
  assert.equal(r.aguardando.length, 1);
  assert.deepEqual(r.chamado, { tipo: 'atendente', em: 6 });
  assert.equal(r.mesa.numero, '3');
});

test('conferir itens: preço do cardápio, item fora ou esgotado dá erro', () => {
  const c = montarCardapioMesa([], produtos);
  assert.deepEqual(conferirItensMesa([{ id: 'cafe', qtd: 2, obs: ' sem açúcar ' }], c), [{ produtoId: 'cafe', nome: 'Café', qtd: 2, preco: 6, obs: 'sem açúcar' }]);
  assert.throws(() => conferirItensMesa([{ id: 'bolo', qtd: 1 }], c), ErroMesa);
  assert.throws(() => conferirItensMesa([{ id: 'nada', qtd: 1 }], c), ErroMesa);
  assert.throws(() => conferirItensMesa([], c), ErroMesa);
});

test('número e código do endereço', () => {
  assert.ok(numeroValido('12') && !numeroValido('1 OR 1') && !numeroValido(''));
  assert.ok(codigoValido('k7p2x9') && !codigoValido('abc') && !codigoValido('abc-123'));
});
