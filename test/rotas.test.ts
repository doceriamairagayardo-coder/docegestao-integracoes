import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// o planejador de saídas vive na tela da Gestão; o teste pega o trecho puro do HTML
const html = readFileSync(new URL('../public/gestao/index.html', import.meta.url), 'utf8');
const ini = html.indexOf('/* ---------- ROTAS');
const fim = html.indexOf('const rotaCfg=');
assert.ok(ini > 0 && fim > ini, 'trecho das rotas não encontrado');
const planejarSaidas = new Function(html.slice(ini, fim) + ';return planejarSaidas;')();

const loja = { lat: -23.55, lon: -46.63 };
const H = 3600000, T0 = Date.UTC(2026, 11, 19, 15);
const km = (dx: number, dy: number) => ({ lat: loja.lat + dy / 111, lon: loja.lon + dx / (111 * Math.cos(loja.lat * Math.PI / 180)) });
const it = (id: string, dx: number, dy: number, h: number, grupo = '') => ({ id, ...km(dx, dy), prazo: T0 + h * H, grupo });
type Saida = { ids: string[]; saida: number; chegadas: number[]; ok: boolean };
const com = (r: Saida[], id: string) => r.find(s => s.ids.includes(id))!;

test('perto e com horário parecido vai junto; longe ou horas depois vai separado', () => {
  const r: Saida[] = planejarSaidas([it('a', 5, 0, 0), it('b', 5.5, 0.3, 0.25), it('c', -4, 0, 0), it('d', 5.2, 0, 3)], loja);
  assert.deepEqual(com(r, 'a').ids.sort(), ['a', 'b']);
  assert.deepEqual(com(r, 'c').ids, ['c']);
  assert.deepEqual(com(r, 'd').ids, ['d']);
});

test('sai da loja a tempo de chegar no horário combinado', () => {
  const [s]: Saida[] = planejarSaidas([it('a', 5, 0, 0)], loja);
  assert.ok(Math.abs(s.chegadas[0] - T0) < 1000);
  assert.ok(s.saida < T0);
});

test('ordem das paradas: o mais perto da loja primeiro', () => {
  const r: Saida[] = planejarSaidas([it('longe', 6, 0, 0.5), it('perto', 4.5, 0, 0.5)], loja);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].ids, ['perto', 'longe']);
});

test('saída que o entregador já pegou não recebe pedido novo', () => {
  const r: Saida[] = planejarSaidas([it('a', 5, 0, 0, 'g1'), it('b', 5.2, 0, 0.1)], loja);
  assert.equal(r.length, 2);
});

test('respeita o máximo de pedidos por saída', () => {
  const r: Saida[] = planejarSaidas([0, 1, 2, 3, 4, 5].map(i => it('x' + i, 5 + i * 0.1, 0, i * 0.05)), loja, { max: 3 });
  assert.ok(r.every(s => s.ids.length <= 3));
  assert.equal(r.reduce((n, s) => n + s.ids.length, 0), 6);
});
