import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { db } from './db.js';
import { integracoes } from './env.js';
import { enviarWhatsApp, enviarInstagram, normalizaTelefone } from './meta.js';

const VERSAO = '0.1.0';

const resposta = (dados: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(dados) }],
});

const falha = (e: unknown) => ({
  isError: true,
  content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }],
});

export function criarServidor(): McpServer {
  const s = new McpServer({ name: 'docegestao-integracoes', version: VERSAO });

  s.registerTool('situacao', {
    title: 'Situação das integrações',
    description: 'Mostra quais integrações estão configuradas e quantas novidades esperam o DoceGestão.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const ativas = integracoes();
      const r = await db().from('eventos').select('id', { count: 'exact', head: true }).is('registrado_em', null);
      if (r.error) throw new Error(r.error.message);
      const u = await db().from('eventos').select('recebido_em').order('id', { ascending: false }).limit(1);
      return resposta({ versao: VERSAO, integracoes: ativas, pendentes: r.count ?? 0, ultimoAviso: u.data?.[0]?.recebido_em ?? null });
    } catch (e) { return falha(e); }
  });

  s.registerTool('novidades', {
    title: 'Novidades',
    description: 'Lista pedidos e mensagens que chegaram e ainda não foram registrados no DoceGestão, do mais antigo para o mais novo. Depois de gravar, chame marcar_lido com os ids.',
    inputSchema: { limite: z.number().int().min(1).max(200).optional().describe('Quantos itens trazer (padrão 50).') },
    annotations: { readOnlyHint: true },
  }, async ({ limite }) => {
    try {
      const n = limite ?? 50;
      const r = await db().from('eventos')
        .select('id, origem, tipo, ref_externa, conteudo, recebido_em')
        .is('registrado_em', null).order('id', { ascending: true }).limit(n + 1);
      if (r.error) throw new Error(r.error.message);
      const itens = r.data ?? [];
      return resposta({ itens: itens.slice(0, n), temMais: itens.length > n });
    } catch (e) { return falha(e); }
  });

  s.registerTool('marcar_lido', {
    title: 'Marcar como registrado',
    description: 'Avisa que o DoceGestão já gravou esses itens, para que não voltem em novidades.',
    inputSchema: { ids: z.array(z.number().int()).min(1).max(500) },
    annotations: { idempotentHint: true },
  }, async ({ ids }) => {
    try {
      const r = await db().from('eventos').update({ registrado_em: new Date().toISOString() }).in('id', ids).is('registrado_em', null).select('id');
      if (r.error) throw new Error(r.error.message);
      return resposta({ marcados: r.data?.length ?? 0 });
    } catch (e) { return falha(e); }
  });

  s.registerTool('conversa', {
    title: 'Conversa com um cliente',
    description: 'Mostra as últimas mensagens trocadas com um contato no WhatsApp (telefone) ou no Instagram (id do remetente).',
    inputSchema: {
      canal: z.enum(['whatsapp', 'instagram']),
      contato: z.string().min(3),
      limite: z.number().int().min(1).max(100).optional(),
    },
    annotations: { readOnlyHint: true },
  }, async ({ canal, contato, limite }) => {
    try {
      const c = canal === 'whatsapp' ? normalizaTelefone(contato) : contato;
      const r = await db().from('mensagens').select('direcao, texto, status, criado_em')
        .eq('canal', canal).eq('contato', c).order('criado_em', { ascending: false }).limit(limite ?? 30);
      if (r.error) throw new Error(r.error.message);
      return resposta({ contato: c, mensagens: (r.data ?? []).reverse() });
    } catch (e) { return falha(e); }
  });

  s.registerTool('enviar_whatsapp', {
    title: 'Enviar WhatsApp',
    description: 'Envia uma mensagem pelo WhatsApp da doceria. Texto livre só vale se o cliente escreveu nas últimas 24 horas; fora disso, use um modelo aprovado pela Meta.',
    inputSchema: {
      telefone: z.string().min(8).describe('Telefone com DDD.'),
      texto: z.string().min(1).max(4096).optional(),
      modelo: z.string().optional().describe('Nome do modelo aprovado na Meta.'),
      idioma: z.string().optional().describe('Idioma do modelo (padrão pt_BR).'),
      variaveis: z.array(z.string()).optional().describe('Valores de {{1}}, {{2}}... do modelo, em ordem.'),
    },
    annotations: { openWorldHint: true },
  }, async (a) => {
    try { return resposta(await enviarWhatsApp(a)); } catch (e) { return falha(e); }
  });

  s.registerTool('enviar_instagram', {
    title: 'Responder no Instagram',
    description: 'Responde uma conversa do Direct. Só funciona até 24 horas depois da última mensagem do cliente.',
    inputSchema: { contato: z.string().min(3).describe('Id do remetente, como veio em novidades.'), texto: z.string().min(1).max(1000) },
    annotations: { openWorldHint: true },
  }, async ({ contato, texto }) => {
    try { return resposta(await enviarInstagram(contato, texto)); } catch (e) { return falha(e); }
  });

  return s;
}
