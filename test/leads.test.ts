import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planejarLeads, type Conversa } from '../lib/meta-leads.js';

const agora = Date.parse('2026-12-16T15:00:00Z');
const dia = (n: number) => new Date(agora - n * 86400e3).toISOString();
const conv = (contato: string, dias: number, extra: Partial<Conversa> = {}): Conversa => ({ contato, usuario: 'u' + contato, ultimaCliente: dia(dias), texto: 'quanto custa?', ...extra });

test('lead novo vira só orçamento em Novo contato, sem cadastro de cliente', () => {
  const p = planejarLeads([conv('1', 2, { nome: 'Ana' })], [], [{ id: 'o', dados: { numero: 7 } }], [], agora);
  const o = p.novosOrcamentos[0];
  assert.equal(o.numero, 8); assert.equal(o.status, 'rascunho'); assert.equal(o.clienteId, ''); assert.equal(o.clienteNome, 'Ana');
  assert.deepEqual({ c: o.lead.contato, u: o.lead.usuario, a: o.lead.agendado, t: o.lead.texto }, { c: '1', u: 'u1', a: '2026-12-16', t: 'quanto custa?' });
  // segunda busca: acha o mesmo lead pelo id do Instagram e não duplica
  const p2 = planejarLeads([conv('1', 0)], [], [{ id: o.id, dados: o }], [], agora);
  assert.equal(p2.novosOrcamentos.length, 0); assert.equal(p2.atualizar.length, 1);
});

test('quem fechou pedido, recusou ou é antigo fica de fora', () => {
  const clientes = [{ id: 'a', dados: { instagramId: '1' } }, { id: 'b', dados: { instagram: '@U2' } }, { id: 'c', dados: { instagramId: '3' } }];
  const pedidos = [{ id: 'p', dados: { clienteId: 'a', criadoEm: agora - 86400e3 } }, { id: 'q', dados: { clienteId: 'c', criadoEm: agora - 86400e3, cancelado: true } }];
  const orcs = [{ id: 'r', dados: { clienteId: 'b', status: 'recusado', fechadoEm: agora - 3600e3 } }];
  const p = planejarLeads([conv('1', 2), conv('2', 2), conv('3', 2), conv('4', 45)], clientes, orcs, pedidos, agora, 30);
  assert.deepEqual(p.ignorados, { fechou: 1, recusou: 1, antigos: 1 });
  assert.equal(p.novosOrcamentos.length, 1); assert.equal(p.novosOrcamentos[0].clienteId, 'c');
});

test('orçamento aberto: anota o lead; se o cliente escreveu de novo, recomeça a sequência', () => {
  const clientes = [{ id: 'a', dados: { instagramId: '1' } }];
  const o1 = { id: 'o1', dados: { clienteId: 'a', status: 'rascunho', crm: { ultimo: agora - 5 * 86400e3, feitos: { lead1: 1, primeiro: 1 } }, lead: { ultimaCliente: dia(6), agendado: '2026-12-10' } } };
  const p = planejarLeads([conv('1', 1)], clientes, [o1], [], agora);
  assert.equal(p.novosOrcamentos.length, 0);
  const d = p.atualizar[0].dados;
  assert.equal(d.lead.agendado, '2026-12-16'); assert.deepEqual(d.crm.feitos, { primeiro: 1 });
  // mesma mensagem de antes: nada muda
  const o2 = { id: 'o2', dados: { clienteId: 'a', status: 'enviado', crm: { ultimo: agora }, lead: { ultimaCliente: dia(1), agendado: '2026-12-15' } } };
  assert.equal(planejarLeads([conv('1', 1)], clientes, [o2], [], agora).atualizar.length, 0);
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

test('limpar leads: só o que não foi trabalhado e clientes criados só pelo lead', async () => {
  const { planejarLimpeza } = await import('../lib/meta-leads.js');
  const L = { contato: '1' };
  const orcs = [
    { id: 'a', dados: { lead: L, status: 'rascunho', clienteId: 'c1' } },                       // apaga
    { id: 'b', dados: { lead: L, status: 'rascunho', crm: { feitos: { lead1: 1 } } } },          // já mandou mensagem: fica
    { id: 'c', dados: { lead: L, status: 'enviado' } },                                           // fica
    { id: 'd', dados: { status: 'rascunho' } },                                                   // não é lead: fica
    { id: 'e', dados: { lead: L, status: 'rascunho', clienteId: 'c3' } },                        // apaga
  ];
  const clientes = [
    { id: 'c1', dados: { tipo: 'pf', nome: '@ana', instagramId: '1', instagram: '@ana', criadoEm: 1 } }, // apaga
    { id: 'c2', dados: { nome: 'Bia', instagramId: '2', telefone: '47999' } },                            // tem telefone: fica
    { id: 'c3', dados: { tipo: 'pf', nome: '@cris', instagramId: '3' } },                                 // tem pedido: fica
  ];
  const r = planejarLimpeza(clientes, orcs, [{ id: 'p', dados: { clienteId: 'c3' } }], []);
  assert.deepEqual(r, { orcamentos: ['a', 'e'], clientes: ['c1'] });
});

test('lead apontando para cliente apagado volta a mostrar o @', () => {
  const o = { id: 'o', dados: { clienteId: 'sumiu', status: 'rascunho', lead: { contato: '1', ultimaCliente: dia(5) } } };
  const p = planejarLeads([conv('1', 1)], [], [o], [], agora);
  assert.equal(p.novosOrcamentos.length, 0);
  assert.deepEqual({ id: p.atualizar[0].dados.clienteId, n: p.atualizar[0].dados.clienteNome }, { id: '', n: '@u1' });
});
