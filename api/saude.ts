import { db } from '../lib/db.js';
import { integracoes } from '../lib/env.js';

export async function GET(): Promise<Response> {
  const ativas = integracoes();
  let banco = 'sem configuração';
  let docs = 'sem configuração';
  if (ativas.banco) {
    const r = await db().from('eventos').select('id', { head: true, count: 'exact' }).limit(1);
    banco = r.error ? `erro: rode supabase/tabelas.sql (${r.error.code ?? ''} ${r.error.message ?? ''})`.trim() : 'ok';
    const d = await db().from('docs').select('id', { head: true, count: 'exact' }).limit(1);
    docs = d.error ? `erro: rode supabase/gestao.sql (${d.error.code ?? ''} ${d.error.message ?? ''})`.trim() : 'ok';
  }
  const variaveis = Object.fromEntries(
    ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SUPABASE_PUBLISHABLE_KEY', 'MCP_API_KEY'].map((n) => [n, process.env[n]?.trim() ? 'cadastrada' : 'FALTA']),
  );
  const ok = banco === 'ok' && ativas.login;
  return Response.json({ status: ok ? 'ok' : 'falta configurar', banco, docs, variaveis, integracoes: ativas }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}
