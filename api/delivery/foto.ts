import { fotoDataUrl } from '../../lib/delivery-db.js';

// Serve as fotos dos produtos (guardadas no banco como data:image/...) como imagem normal, com cache.
export async function GET(req: Request): Promise<Response> {
  const u = new URL(req.url);
  try {
    const url = await fotoDataUrl(u.searchParams.get('id'), u.searchParams.get('logo') === '1', u.searchParams.get('capa') === '1');
    const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(url);
    if (!m) return new Response('Sem foto.', { status: 404, headers: { 'Cache-Control': 'public, max-age=60' } });
    return new Response(Buffer.from(m[2], 'base64'), {
      headers: { 'Content-Type': m[1], 'Cache-Control': 'public, max-age=86400, s-maxage=604800, immutable', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (e) {
    console.error('foto', e);
    return new Response('Erro.', { status: 500 });
  }
}
