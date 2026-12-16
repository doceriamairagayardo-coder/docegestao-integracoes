import { db } from '../lib/db.js';
import { versao } from '../lib/delivery.js';
import { respostaOrcamento } from '../lib/orcamento-pdf.js';

// Marca da empresa (Minha empresa) para telas que aparecem antes do login: nome, razão social,
// cor e logo. Só dados que já são públicos no cardápio do Delivery.
export async function GET(req: Request): Promise<Response> {
  const orc = new URL(req.url).searchParams.get('orc');
  if (orc !== null) return respostaOrcamento(orc);
  try {
    const { data, error } = await db().from('docs').select('dados').eq('colecao', 'config').eq('id', 'empresa').maybeSingle();
    if (error) throw new Error(error.message);
    const e = (data?.dados ?? {}) as Record<string, any>;
    const txt = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
    const logo = typeof e.logo === 'string' && e.logo.startsWith('data:image/') ? e.logo : '';
    return Response.json({
      nome: txt(e.nome, 80),
      razao: txt(e.razao, 120),
      cor: /^#[0-9a-f]{6}$/i.test(String(e.cor || '')) ? e.cor : '',
      logo: logo ? '/api/delivery/foto?logo=1&v=' + versao(logo) : '',
    }, { headers: { 'Cache-Control': 'public, max-age=60, s-maxage=300' } });
  } catch (x) {
    console.error('marca', x);
    return Response.json({}, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  }
}
