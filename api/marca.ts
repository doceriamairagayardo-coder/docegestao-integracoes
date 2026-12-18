import { db } from '../lib/db.js';
import { versao } from '../lib/delivery.js';
import { respostaOrcamento } from '../lib/orcamento-pdf.js';

// Marca da empresa (Minha empresa) para telas que aparecem antes do login: nome, razão social,
// cor e logo. Só dados que já são públicos no cardápio do Delivery.
export async function GET(req: Request): Promise<Response> {
  const orc = new URL(req.url).searchParams.get('orc');
  if (orc !== null) return respostaOrcamento(orc);
  if (new URL(req.url).searchParams.get('foto') === 'login') return fotoLogin();
  try {
    const [{ data, error }, lg] = await Promise.all([
      db().from('docs').select('dados').eq('colecao', 'config').eq('id', 'empresa').maybeSingle(),
      db().from('docs').select('dados').eq('colecao', 'config').eq('id', 'login').maybeSingle(),
    ]);
    if (error) throw new Error(error.message);
    const l = (lg.data?.dados ?? {}) as Record<string, any>;
    const img = typeof l.img === 'string' && l.img.startsWith('data:image/') ? l.img : '';
    const e = (data?.dados ?? {}) as Record<string, any>;
    const txt = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
    const logo = typeof e.logo === 'string' && e.logo.startsWith('data:image/') ? e.logo : '';
    return Response.json({
      nome: txt(e.nome, 80),
      razao: txt(e.razao, 120),
      cor: /^#[0-9a-f]{6}$/i.test(String(e.cor || '')) ? e.cor : '',
      logo: logo ? '/api/delivery/foto?logo=1&v=' + versao(logo) : '',
      login: img ? '/api/marca?foto=login&v=' + versao(img) : '',
      loginFrase: txt(l.frase, 90),
    }, { headers: { 'Cache-Control': 'public, max-age=60, s-maxage=300' } });
  } catch (x) {
    console.error('marca', x);
    return Response.json({}, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  }
}

// Imagem da tela de login (Minha empresa > Marca), guardada em config/login como data:image/...
async function fotoLogin(): Promise<Response> {
  try {
    const { data } = await db().from('docs').select('dados').eq('colecao', 'config').eq('id', 'login').maybeSingle();
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(String((data?.dados as any)?.img ?? ''));
    if (!m) return new Response('Sem imagem.', { status: 404, headers: { 'Cache-Control': 'public, max-age=60' } });
    return new Response(Buffer.from(m[2], 'base64'), {
      headers: { 'Content-Type': m[1], 'Cache-Control': 'public, max-age=86400, s-maxage=604800, immutable', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (e) {
    console.error('marca login', e);
    return new Response('Erro.', { status: 500 });
  }
}
