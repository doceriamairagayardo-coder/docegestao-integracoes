import { assinaturaMetaValida } from '../../lib/auth.js';
import { db } from '../../lib/db.js';
import { env } from '../../lib/env.js';
import type { Conta } from '../../lib/integracoes.js';
import { gravarAvisoMeta, type MensagemRecebida } from '../../lib/meta.js';
import { registrarContato } from '../../lib/meta-contato.js';
import { gravarCoexistencia } from '../../lib/wa-coex.js';

// Contas do WhatsApp e do Instagram cadastradas em Gestão > Integrações (mais as variáveis antigas, se houver).
async function contasMeta(): Promise<(Conta & { app_secret: string; verify_token: string })[]> {
  try {
    const { data, error } = await db().from('integracoes_contas').select('*').in('plataforma', ['whatsapp', 'instagram']);
    if (error) throw error;
    return (data ?? []) as any;
  } catch (e) { console.error('contas meta', e); return []; }
}

// A Meta confirma o endereço com um GET antes de começar a enviar avisos.
export async function GET(req: Request): Promise<Response> {
  const u = new URL(req.url);
  const modo = u.searchParams.get('hub.mode');
  const token = u.searchParams.get('hub.verify_token');
  const desafio = u.searchParams.get('hub.challenge');
  const validos = [env('META_VERIFY_TOKEN'), ...(await contasMeta()).map((c) => c.verify_token)].filter((x): x is string => !!x);
  if (modo === 'subscribe' && token && validos.includes(token) && desafio) {
    return new Response(desafio, { status: 200, headers: { 'Content-Type': 'text/plain' } });
  }
  return new Response('Token de verificação não confere.', { status: 403 });
}

function contaDa(m: MensagemRecebida, contas: Conta[]): Conta | undefined {
  const doCanal = contas.filter((c) => c.plataforma === m.canal && c.ativo);
  return doCanal.find((c) => m.destino && String(c.merchant_id).split(/[\s,;]+/).includes(m.destino)) ?? (doCanal.length === 1 ? doCanal[0] : undefined);
}

export async function POST(req: Request): Promise<Response> {
  const corpo = await req.text();
  const contas = await contasMeta();
  const segredos = [env('META_APP_SECRET'), ...contas.map((c) => c.app_secret)].filter((x): x is string => !!x);
  const assinatura = req.headers.get('x-hub-signature-256');
  if (!segredos.some((s) => assinaturaMetaValida(corpo, assinatura, s))) {
    return new Response('Assinatura inválida.', { status: 401 });
  }
  let json: unknown;
  try { json = JSON.parse(corpo); } catch { return new Response('JSON inválido.', { status: 400 }); }
  let r: Awaited<ReturnType<typeof gravarAvisoMeta>>;
  try { r = await gravarAvisoMeta(json); } catch (e) {
    console.error('webhook meta', e);
    // 500 faz a Meta tentar de novo mais tarde, então nada se perde.
    return new Response('Erro ao gravar.', { status: 500 });
  }
  // Lead na Agenda do Funil (erros aqui não fazem a Meta reenviar: a mensagem já está gravada).
  let contatos = 0;
  for (const m of r.lista) {
    const c = contaDa(m, contas);
    if (!c || !c.confirmar_auto) continue;
    try {
      const feito = await registrarContato(m, c);
      if (feito === 'novo') contatos++;
      const { data: e } = await db().from('integracoes_estado').select('pedidos,eventos').eq('conta_id', c.id).maybeSingle();
      await db().from('integracoes_estado').upsert({ conta_id: c.id, ultima_sync: new Date().toISOString(), ultimo_ok: new Date().toISOString(), ultimo_erro: null,
        eventos: (e?.eventos ?? 0) + 1, pedidos: (e?.pedidos ?? 0) + (feito === 'novo' ? 1 : 0), atualizado_em: new Date().toISOString() });
    } catch (e: any) {
      console.error('contato meta', e);
      await db().from('integracoes_estado').upsert({ conta_id: c.id, ultima_sync: new Date().toISOString(), ultimo_erro: `Não deu para gravar o lead: ${e?.message || e}`.slice(0, 900), atualizado_em: new Date().toISOString() });
    }
  }
  // WhatsApp com coexistência: histórico, recados enviados pelo app e contatos viram/atualizam leads.
  let coexistencia = 0;
  try { coexistencia = await gravarCoexistencia(json); } catch (e) { console.error('coexistencia', e); return new Response('Erro ao gravar.', { status: 500 }); }
  return Response.json({ ok: true, mensagens: r.mensagens, status: r.status, contatos, coexistencia });
}
