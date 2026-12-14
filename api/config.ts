import { env } from '../lib/env.js';

// Endereço e chave pública do Supabase para o navegador. A chave pública pode ser vista por qualquer
// pessoa: quem protege os dados são as regras do banco (supabase/gestao.sql).
export function GET(): Response {
  const url = env('SUPABASE_URL');
  const chave = env('SUPABASE_PUBLISHABLE_KEY');
  if (!url || !chave) {
    return Response.json({ erro: 'Falta SUPABASE_URL ou SUPABASE_PUBLISHABLE_KEY na Vercel.' }, { status: 503 });
  }
  return Response.json({ supabaseUrl: url, supabaseKey: chave }, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
