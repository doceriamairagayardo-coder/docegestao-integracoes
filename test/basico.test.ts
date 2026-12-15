import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { variantesTelefone, normalizaTelefone } from '../lib/telefone.js';
import { lerAvisoMeta } from '../lib/meta.js';
import { assinaturaMetaValida, chaveValida } from '../lib/auth.js';

test('telefone', () => {
  assert.equal(normalizaTelefone('(47) 99999-1234'), '5547999991234');
  assert.deepEqual(variantesTelefone('47 99999-1234'), ['5547999991234', '554799991234']);
  assert.deepEqual(variantesTelefone('554788881234'), ['554788881234', '5547988881234']);
});

test('chave do conector', () => {
  const req = (h?: string) => new Request('https://x/api/mcp', { headers: h ? { authorization: h } : {} });
  assert.equal(chaveValida(req('Bearer abc'), 'abc'), true);
  assert.equal(chaveValida(req('Bearer abd'), 'abc'), false);
  assert.equal(chaveValida(req(), 'abc'), false);
  assert.equal(chaveValida(req('Bearer abc'), undefined), false);
});

test('assinatura da Meta', () => {
  const corpo = '{"a":1}';
  const sig = 'sha256=' + createHmac('sha256', 's3gr3do').update(corpo).digest('hex');
  assert.equal(assinaturaMetaValida(corpo, sig, 's3gr3do'), true);
  assert.equal(assinaturaMetaValida(corpo + ' ', sig, 's3gr3do'), false);
  assert.equal(assinaturaMetaValida(corpo, null, 's3gr3do'), false);
});

test('aviso do WhatsApp', () => {
  const r = lerAvisoMeta({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
    contacts: [{ wa_id: '554799991234', profile: { name: 'Ana' } }],
    messages: [
      { from: '554799991234', id: 'wamid.1', timestamp: '1765740000', type: 'text', text: { body: 'Oi, quero um bolo' } },
      { from: '554799991234', id: 'wamid.2', timestamp: '1765740001', type: 'image', image: { caption: 'assim' } },
    ],
    statuses: [{ id: 'wamid.9', status: 'read' }],
  } }] }] });
  assert.equal(r.mensagens.length, 2);
  assert.equal(r.mensagens[0].nome, 'Ana');
  assert.equal(r.mensagens[0].texto, 'Oi, quero um bolo');
  assert.equal(r.mensagens[1].texto, '[imagem] assim');
  assert.deepEqual(r.status, [{ ref: 'wamid.9', status: 'read', erro: undefined }]);
});

test('aviso do Instagram ignora eco', () => {
  const r = lerAvisoMeta({ object: 'instagram', entry: [{ messaging: [
    { sender: { id: '111' }, recipient: { id: '999' }, timestamp: 1765740000000, message: { mid: 'm1', text: 'Tem brigadeiro?' } },
    { sender: { id: '999' }, recipient: { id: '111' }, timestamp: 1765740001000, message: { mid: 'm2', text: 'Tem!', is_echo: true } },
  ] }] });
  assert.equal(r.mensagens.length, 1);
  assert.equal(r.mensagens[0].canal, 'instagram');
  assert.equal(r.mensagens[0].contato, '111');
});

test('conector responde initialize e lista ferramentas', async () => {
  process.env.MCP_API_KEY = 'chave-teste';
  const { POST } = await import('../api/mcp.js');
  const chamar = (corpo: unknown, chave = 'chave-teste') => POST(new Request('https://x/api/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${chave}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(corpo),
  }));
  assert.equal((await chamar({}, 'errada')).status, 401);
  const ini = await chamar({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  assert.equal(ini.status, 200);
  const j: any = await ini.json();
  assert.equal(j.result.serverInfo.name, 'docegestao-integracoes');
  const lista = await chamar({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  const l: any = await lista.json();
  const nomes = l.result.tools.map((t: any) => t.name).sort();
  assert.deepEqual(nomes, ['conversa', 'enviar_instagram', 'enviar_whatsapp', 'marcar_lido', 'novidades', 'situacao']);
});

test('webhook da Meta confere o token', async () => {
  process.env.META_VERIFY_TOKEN = 'palavra';
  const { GET } = await import('../api/webhooks/meta.js');
  const ok = await GET(new Request('https://x/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=palavra&hub.challenge=123'));
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '123');
  assert.equal((await GET(new Request('https://x/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1'))).status, 403);
});
