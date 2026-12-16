import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resumirHistorico, lerEcos, lerContatos, planejarCoexistencia, temCoexistencia } from '../lib/wa-coex.js';

const agora = Date.parse('2026-12-16T15:00:00Z');
const s = (iso: string) => String(Date.parse(iso) / 1000);
const hist = { entry: [{ id: 'WABA', changes: [{ field: 'history', value: { metadata: { display_phone_number: '554733334444', phone_number_id: 'PN' }, history: [{ metadata: { phase: 0 }, threads: [
  { id: '5547999991234', messages: [
    { from: '5547999991234', from_user_id: 'u1', timestamp: s('2026-12-14T10:00:00Z'), type: 'text', text: { body: 'Quero um bolo' } },
    { from: '554733334444', timestamp: s('2026-12-14T11:00:00Z'), type: 'text', text: { body: 'Claro!' } },
  ] },
  { id: '5547988887777', messages: [{ from: '5547988887777', from_user_id: 'u2', timestamp: s('2026-09-01T10:00:00Z'), type: 'text', text: { body: 'antigo' } }] },
] }] } }] }] };

test('coexistência: histórico vira lead com último recado do cliente e da loja', () => {
  assert.equal(temCoexistencia(hist), true);
  const t = resumirHistorico(hist);
  const a = t.find((x) => x.fone === '5547999991234')!;
  assert.equal(a.texto, 'Quero um bolo');
  assert.equal(a.ultimaLoja, '2026-12-14T11:00:00.000Z');
  const plano = planejarCoexistencia(t, new Map(), new Map([['5547999991234', 'Ana Souza']]), new Map(), new Map(), [], [], agora);
  assert.equal(plano.length, 1); // o de setembro fica de fora (mais de 30 dias)
  assert.deepEqual([plano[0].id, plano[0].dados.nome, plano[0].dados.status, plano[0].dados.ultimaLoja], ['wa5547999991234', 'Ana Souza', 'novo', '2026-12-14T11:00:00.000Z']);
});

test('coexistência: eco da loja e contato só atualizam lead que já existe', () => {
  const eco = { entry: [{ changes: [{ field: 'smb_message_echoes', value: { message_echoes: [{ from: '554733334444', to: '5547999991234', timestamp: s('2026-12-16T12:00:00Z'), type: 'text', text: { body: 'oi' } }] } }] }] };
  const ct = { entry: [{ changes: [{ field: 'smb_app_state_sync', value: { state_sync: [{ type: 'contact', action: 'add', contact: { full_name: 'Bia', phone_number: '5547911112222' } }] } }] }] };
  const ecos = lerEcos(eco); const contatos = lerContatos(ct);
  assert.equal(contatos.get('5547911112222'), 'Bia');
  const existentes = new Map([['wa5547999991234', { canal: 'whatsapp', status: 'novo', ultimaLoja: '', nome: 'Ana' }], ['wa5547911112222', { canal: 'whatsapp', status: 'novo', nome: '' }]]);
  const plano = planejarCoexistencia([], ecos, contatos, existentes, new Map(), [], [], agora);
  assert.equal(plano.find((x) => x.id === 'wa5547999991234')!.dados.ultimaLoja, '2026-12-16T12:00:00.000Z');
  assert.equal(plano.find((x) => x.id === 'wa5547911112222')!.dados.nome, 'Bia');
  // contato sem lead não cria nada
  assert.equal(planejarCoexistencia([], new Map(), contatos, new Map(), new Map(), [], [], agora).length, 0);
});
