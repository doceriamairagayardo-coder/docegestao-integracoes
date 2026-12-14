export function env(nome: string): string | undefined {
  const v = process.env[nome];
  return v && v.trim() ? v.trim() : undefined;
}

export function precisa(nome: string): string {
  const v = env(nome);
  if (!v) throw new Error(`Falta a variável ${nome} na Vercel.`);
  return v;
}

export const GRAPH_VERSION = () => env('META_GRAPH_VERSION') ?? 'v23.0';

export function integracoes() {
  return {
    banco: !!(env('SUPABASE_URL') && env('SUPABASE_SECRET_KEY')),
    login: !!(env('SUPABASE_URL') && env('SUPABASE_PUBLISHABLE_KEY')),
    conector: !!env('MCP_API_KEY'),
    whatsapp: !!(env('WHATSAPP_TOKEN') && env('WHATSAPP_PHONE_ID') && env('META_APP_SECRET')),
    instagram: !!(env('INSTAGRAM_TOKEN') && env('INSTAGRAM_ACCOUNT_ID') && env('META_APP_SECRET')),
    keeta: !!(env('KEETA_CLIENT_ID') && env('KEETA_CLIENT_SECRET')),
    ifood: !!(env('IFOOD_CLIENT_ID') && env('IFOOD_CLIENT_SECRET')),
  };
}
