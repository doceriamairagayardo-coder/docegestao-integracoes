import { carregarCardapio } from '../../lib/delivery-db.js';

// Cardápio público do delivery: loja, bairros com taxa e produtos dos catálogos ligados em "Delivery".
export async function GET(): Promise<Response> {
  try {
    const c = await carregarCardapio();
    return Response.json(c, { headers: { 'Cache-Control': 'public, max-age=30, s-maxage=30, stale-while-revalidate=300' } });
  } catch (e) {
    console.error('cardapio', e);
    return Response.json({ erro: 'Não foi possível carregar o cardápio.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
