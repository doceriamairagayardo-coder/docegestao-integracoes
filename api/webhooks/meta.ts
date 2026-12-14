import { assinaturaMetaValida } from '../../lib/auth.js';
import { env } from '../../lib/env.js';
import { gravarAvisoMeta } from '../../lib/meta.js';

// A Meta confirma o endereço com um GET antes de começar a enviar avisos.
export function GET(req: Request): Response {
  const u = new URL(req.url);
  const modo = u.searchParams.get('hub.mode');
  const token = u.searchParams.get('hub.verify_token');
  const desafio = u.searchParams.get('hub.challenge');
  const esperado = env('META_VERIFY_TOKEN');
  if (modo === 'subscribe' && esperado && token === esperado && desafio) {
    return new Response(desafio, { status: 200, headers: { 'Content-Type': 'text/plain' } });
  }
  return new Response('Token de verificação não confere.', { status: 403 });
}

export async function POST(req: Request): Promise<Response> {
  const corpo = await req.text();
  if (!assinaturaMetaValida(corpo, req.headers.get('x-hub-signature-256'), env('META_APP_SECRET'))) {
    return new Response('Assinatura inválida.', { status: 401 });
  }
  let json: unknown;
  try { json = JSON.parse(corpo); } catch { return new Response('JSON inválido.', { status: 400 }); }
  try {
    const r = await gravarAvisoMeta(json);
    return Response.json({ ok: true, ...r });
  } catch (e) {
    console.error('webhook meta', e);
    // 500 faz a Meta tentar de novo mais tarde, então nada se perde.
    return new Response('Erro ao gravar.', { status: 500 });
  }
}
