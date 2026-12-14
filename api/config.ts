import { env } from '../lib/env.js';

// Endereço e chave pública do Supabase para o navegador. A chave pública pode ser vista por qualquer
// pessoa: quem protege os dados são as regras do banco (supabase/gestao.sql).
export function GET(): Response {
  const url = env('SUPABASE_URL');
  const chave = env('SUPABASE_PUBLISHABLE_KEY');
  if (!url || !chave) {
    const faltam = [!url && 'SUPABASE_URL', !chave && 'SUPABASE_PUBLISHABLE_KEY'].filter(Boolean).join(' e ');
    return Response.json({ erro: `Falta ${faltam} na Vercel. Cadastre em Settings > Environment Variables e faça o Redeploy.` }, { status: 503 });
  }
  const ambiente = process.env.VERCEL_ENV === 'production' ? 'producao' : process.env.VERCEL_ENV === 'preview' ? 'homologacao' : 'local';
  return Response.json({ supabaseUrl: url, supabaseKey: chave, ambiente }, { headers: { 'Cache-Control': 'no-store' } });
}
