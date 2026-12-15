import { z } from 'zod';
import { acharCliente } from '../../lib/delivery-db.js';
import { clientePublico } from '../../lib/delivery.js';

// O site pergunta pelo WhatsApp da pessoa: se ela já é cliente, devolve só o primeiro nome
// e uma dica do endereço (sem número nem complemento), para ela escolher usar o mesmo endereço.
const Entrada = z.object({ telefone: z.string().max(30) });

const tentativas = new Map<string, number[]>();
function muitasTentativas(ip: string): boolean {
  const agora = Date.now();
  const l = (tentativas.get(ip) ?? []).filter((t) => agora - t < 10 * 60_000);
  l.push(agora);
  tentativas.set(ip, l);
  if (tentativas.size > 5000) tentativas.clear();
  return l.length > 15;
}

const sem = { 'Cache-Control': 'no-store' };

export async function POST(req: Request): Promise<Response> {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'sem-ip';
  if (muitasTentativas(ip)) return Response.json({ erro: 'Muitas consultas seguidas. Espere alguns minutos.' }, { status: 429, headers: sem });
  let corpo: unknown;
  try { corpo = await req.json(); } catch { return Response.json({ erro: 'Inválido.' }, { status: 400, headers: sem }); }
  const r = Entrada.safeParse(corpo);
  const d = r.success ? r.data.telefone.replace(/\D/g, '') : '';
  if (d.length < 10 || d.length > 13) return Response.json({ erro: 'Informe o WhatsApp com DDD.' }, { status: 400, headers: sem });
  try {
    const c = await acharCliente(d);
    return Response.json(clientePublico(c?.dados ?? null), { headers: sem });
  } catch (x) {
    console.error('cliente delivery', x);
    return Response.json({ erro: 'Não foi possível consultar agora.' }, { status: 500, headers: sem });
  }
}
