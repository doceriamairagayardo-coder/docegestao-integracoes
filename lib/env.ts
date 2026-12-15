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
    // iFood e Keeta: as contas ficam no banco (Gestão > Integrações). Aqui só a senha do agendador.
    ifood_keeta_agendador: !!env('INTEGRACOES_SEGREDO'),
  };
}
