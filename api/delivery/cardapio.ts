import { carregarCardapio } from '../../lib/delivery-db.js';
import { mesaGET, mesaPOST } from '../../lib/mesa-http.js';

// Cardápio público do delivery: loja, bairros com taxa e produtos dos catálogos ligados em "Delivery".
// Com ?mesa=<número>&c=<código>: página da mesa pelo QR Code (conta, pedir itens, chamar atendente).
export async function GET(req: Request): Promise<Response> {
  const u = new URL(req.url);
  const mesa = u.searchParams.get('mesa');
  if (mesa !== null) return mesaGET(mesa, u.searchParams.get('c') ?? '', u.searchParams.get('cardapio') === '1');
  try {
    const c = await carregarCardapio();
    return Response.json(c, { headers: { 'Cache-Control': 'public, max-age=30, s-maxage=30, stale-while-revalidate=300' } });
  } catch (e) {
    console.error('cardapio', e);
    // Motivo técnico (sem chaves) para achar o problema de configuração.
    const motivo = String((e as Error)?.message ?? e).slice(0, 200);
    return Response.json({ erro: 'Não foi possível carregar o cardápio.', motivo }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}

export async function POST(req: Request): Promise<Response> {
  const u = new URL(req.url);
  const mesa = u.searchParams.get('mesa');
  if (mesa === null) return Response.json({ erro: 'Use /api/delivery/pedido.' }, { status: 405 });
  return mesaPOST(mesa, u.searchParams.get('c') ?? '', req);
}
