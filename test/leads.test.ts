import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planejarLeads, type Conversa } from '../lib/meta-leads.js';

const agora = Date.parse('2026-12-16T15:00:00Z');
const dia = (n: number) => new Date(agora - n * 86400e3).toISOString();
const conv = (contato: string, dias: number, extra: Partial<Conversa> = {}): Conversa => ({ contato, usuario: 'u' + contato, ultimaCliente: dia(dias), texto: 'quanto custa?', ...extra });

test('lead novo vai para a coleção leads, sem cliente nem orçamento', () => {
  const p = planejarLeads([conv('1', 2, { nome: 'Ana' })], [], [], [], [], agora);
  assert.equal(p.novos, 1);
  const g = p.gravar[0];
  assert.equal(g.id, 'ig1');
  assert.deepEqual({ s: g.dados.status, c: g.dados.clienteId, n: g.dados.nome, u: g.dados.usuario, a: g.dados.agendado, k: g.dados.canal }, { s: 'novo', c: '', n: 'Ana', u: 'u1', a: '2026-12-16', k: 'instagram' });
  // segunda busca com a mesma mensagem: nada muda
  assert.equal(planejarLeads([conv('1', 2)], [], [{ id: 'ig1', dados: g.dados }], [], [], agora).gravar.length, 0);
});

test('quem já é cliente e fechou pedido, recusou ou é antigo fica de fora', () => {
  const clientes = [{ id: 'a', dados: { instagramId: '1' } }, { id: 'b', dados: { instagram: '@U2' } }, { id: 'c', dados: { instagramId: '3' } }];
  const pedidos = [{ id: 'p', dados: { clienteId: 'a', criadoEm: agora - 86400e3 } }, { id: 'q', dados: { clienteId: 'c', criadoEm: agora - 86400e3, cancelado: true } }];
  const orcs = [{ id: 'r', dados: { clienteId: 'b', status: 'recusado', fechadoEm: agora - 3600e3 } }];
  const p = planejarLeads([conv('1', 2), conv('2', 2), conv('3', 2), conv('4', 45)], clientes, [], orcs, pedidos, agora, 30);
  assert.deepEqual(p.ignorados, { fechou: 1, recusou: 1, antigos: 1 });
  assert.equal(p.gravar.length, 1); assert.equal(p.gravar[0].dados.clienteId, 'c');
});

test('cliente escreveu de novo: volta para hoje e recomeça; descartado continua descartado', () => {
  const ant = { id: 'ig1', dados: { canal: 'instagram', contato: '1', status: 'novo', agendado: '2026-12-10', ultimaCliente: dia(6), crm: { ultimo: agora - 5 * 86400e3, feitos: { lead1: 1 } } } };
  const d = planejarLeads([conv('1', 1)], [], [ant], [], [], agora).gravar[0].dados;
  assert.equal(d.agendado, '2026-12-16'); assert.deepEqual(d.crm.feitos, {}); assert.equal(d.status, 'novo');
  const desc = { id: 'ig1', dados: { ...ant.dados, status: 'descartado' } };
  const d2 = planejarLeads([conv('1', 1)], [], [desc], [], [], agora).gravar[0].dados;
  assert.equal(d2.status, 'descartado'); assert.equal(d2.agendado, '2026-12-10'); assert.equal(d2.texto, 'quanto custa?');
});

test('token do login unificado: cai para graph.facebook.com com o id da conta', async () => {
  const { conversasInstagram } = await import('../lib/meta-leads.js');
  const vistos: string[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (u: string) => {
    vistos.push(String(u).split('?')[0]);
    const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200 });
    if (String(u).includes('graph.instagram.com')) return new Response(JSON.stringify({ error: { message: 'Invalid OAuth access token' } }), { status: 400 });
    if (String(u).includes('/conversations')) return ok({ data: [{ updated_time: new Date().toISOString(), participants: { data: [{ id: '178', username: 'loja' }, { id: '99', username: 'ana' }] },
      messages: { data: [{ from: { id: '178', username: 'loja' }, message: 'oi!', created_time: new Date().toISOString() }, { from: { id: '99', username: 'ana' }, message: 'quanto custa?', created_time: new Date(Date.now() - 6e4).toISOString() }] } }] });
    return ok({ id: '178', username: 'loja' });
  }) as typeof fetch;
  try {
    const r = await conversasInstagram({ client_secret: 'tk', merchant_id: '178' } as any, 30);
    assert.equal(r.conversas.length, 1);
    assert.deepEqual({ c: r.conversas[0].contato, u: r.conversas[0].usuario, t: r.conversas[0].texto }, { c: '99', u: 'ana', t: 'quanto custa?' });
    assert.ok(vistos.some((u) => u.endsWith('graph.facebook.com/v23.0/178/conversations')));
  } finally { globalThis.fetch = orig; }
});


test('pedido de contato: não segue a loja e ainda sem resposta', async () => {
  const { planejarLead } = await import('../lib/meta-contato.js');
  const { pedidoDeContato } = await import('../lib/meta-leads.js');
  const l = planejarLead({ canal: 'instagram', contato: '77', texto: 'oi', quando: dia(0) }, null, [], [], agora, { usuario: 'bia', segue: false })!;
  assert.equal(l.segue, false);
  assert.equal(pedidoDeContato(l), true);
  assert.equal(pedidoDeContato({ ...l, ultimaLoja: dia(0) }), false); // loja já respondeu
  assert.equal(pedidoDeContato({ ...l, segue: true }), false);
  assert.equal(pedidoDeContato({ ...l, segue: undefined }), false); // sem saber, fica nos Leads
  assert.equal(pedidoDeContato({ ...l, status: 'descartado' }), false);
  // mensagem nova sem perfil não apaga o que já se sabia
  const l2 = planejarLead({ canal: 'instagram', contato: '77', texto: 'oi de novo', quando: dia(0) }, l, [], [], agora)!;
  assert.equal(l2.segue, false);
  const l3 = planejarLead({ canal: 'instagram', contato: '77', texto: 'segui', quando: dia(0) }, l, [], [], agora, { segue: true })!;
  assert.equal(l3.segue, true);
});
