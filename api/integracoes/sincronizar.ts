import { timingSafeEqual } from 'node:crypto';
import { db } from '../../lib/db.js';
import { env } from '../../lib/env.js';
import { sincronizarTudo } from '../../lib/integ-sinc.js';

// Busca os pedidos do iFood e da Keeta. Chamado a cada 30 s pelo agendador do Supabase
// (Authorization: Bearer INTEGRACOES_SEGREDO) ou pela dona na tela Integrações (login dela).

const igual = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

class SemPermissao extends Error {}

async function autorizado(req: Request): Promise<'agendador' | 'dona'> {
  const tk = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!tk) throw new SemPermissao('Sem permissão.');
  const segredo = env('INTEGRACOES_SEGREDO');
  if (segredo && igual(tk, segredo)) return 'agendador';
  // Não é login (JWT tem 3 partes): é o agendador com um segredo diferente do da Vercel. Não pergunta ao Supabase
  // (isso só gerava "Token is malformed" a cada 30 s nos logs do Auth).
  if (tk.split('.').length !== 3) throw new SemPermissao(segredo ? 'O segredo do agendador não confere com INTEGRACOES_SEGREDO da Vercel. Rode de novo o supabase/integracoes_cron.sql com o mesmo valor.' : 'Falta a variável INTEGRACOES_SEGREDO na Vercel.');
  const { data, error } = await db().auth.getUser(tk);
  if (!data?.user) throw new SemPermissao('Entre de novo no sistema e tente outra vez.' + (error?.message ? ` (${error.message})` : ''));
  const { data: u, error: e2 } = await db().from('usuarios').select('dono').eq('id', data.user.id).maybeSingle();
  if (e2) throw new Error(`Não foi possível conferir o usuário: ${e2.message}. Rode de novo o supabase/integracoes.sql.`);
  if (!u?.dono) throw new SemPermissao('Só a dona da conta pode buscar pedidos por aqui.');
  return 'dona';
}

export async function POST(req: Request): Promise<Response> {
  try {
    let quem: 'agendador' | 'dona';
    try { quem = await autorizado(req); }
    catch (e: any) { return Response.json({ erro: e.message }, { status: e instanceof SemPermissao ? 401 : 500 }); }
    const u = new URL(req.url);
    const conta = quem === 'dona' ? u.searchParams.get('conta') || undefined : undefined;
    const testar = quem === 'dona' && u.searchParams.get('acao') === 'testar';
    const contas = await sincronizarTudo(conta, testar);
    return Response.json({ ok: contas.every((c) => c.ok), contas }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e: any) {
    return Response.json({ erro: e?.message || String(e) }, { status: 500 });
  }
}

export function GET(): Response {
  return Response.json({ erro: 'Use POST.' }, { status: 405 });
}
