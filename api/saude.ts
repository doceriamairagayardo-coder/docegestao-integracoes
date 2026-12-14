import { db } from '../lib/db.js';
import { integracoes } from '../lib/env.js';

export async function GET(): Promise<Response> {
  const ativas = integracoes();
  let banco = 'sem configuração';
  if (ativas.banco) {
    const r = await db().from('eventos').select('id', { head: true, count: 'exact' }).limit(1);
    banco = r.error ? 'erro: rode supabase/tabelas.sql' : 'ok';
  }
  const ok = banco === 'ok' && ativas.conector;
  return Response.json({ status: ok ? 'ok' : 'falta configurar', banco, integracoes: ativas }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}
