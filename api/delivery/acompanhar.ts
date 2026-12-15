import { pedidoParaAcompanhar } from '../../lib/delivery-db.js';
import { andamento } from '../../lib/delivery.js';

// Andamento de um pedido feito pelo site. Precisa do id e do código que o site guardou no aparelho.
export async function GET(req: Request): Promise<Response> {
  const u = new URL(req.url);
  const id = (u.searchParams.get('id') ?? '').slice(0, 60);
  const t = (u.searchParams.get('t') ?? '').slice(0, 60);
  const sem = { 'Cache-Control': 'no-store' };
  if (!id || !t) return Response.json({ erro: 'Pedido não encontrado.' }, { status: 404, headers: sem });
  try {
    const p = await pedidoParaAcompanhar(id, t);
    if (!p) return Response.json({ erro: 'Pedido não encontrado.' }, { status: 404, headers: sem });
    return Response.json(andamento(p.dados), { headers: sem });
  } catch (x) {
    console.error('acompanhar delivery', x);
    return Response.json({ erro: 'Não foi possível consultar agora.' }, { status: 500, headers: sem });
  }
}
