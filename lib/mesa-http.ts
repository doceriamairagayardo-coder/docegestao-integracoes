// Página da mesa (QR Code /mesa<n>?c=<código>): /api/delivery/cardapio?mesa=<n>&c=<código>. Fica dentro dessa função para não criar outra na Vercel.
import { z } from 'zod';
import { acharMesa, cardapioMesa, chamadosDaMesa, comandasDaMesa, empresa, gravarChamado } from './mesa-db.js';
import { codigoValido, conferirItensMesa, contaPublica, ErroMesa, numeroValido } from './mesa.js';

const semCache = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
const erro = (msg: string, status = 400) => Response.json({ erro: msg }, { status, headers: semCache });

const Entrada = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('pedir'), itens: z.array(z.object({ id: z.string().max(100), qtd: z.number().int().min(1).max(30), obs: z.string().max(200).optional() })).min(1).max(30), obs: z.string().max(300).optional() }),
  z.object({ acao: z.literal('chamar'), motivo: z.enum(['atendente', 'conta']) }),
]);

const tentativas = new Map<string, number[]>();
function muitas(chave: string, max: number): boolean {
  const agora = Date.now();
  const l = (tentativas.get(chave) ?? []).filter((t) => agora - t < 10 * 60_000);
  l.push(agora);
  tentativas.set(chave, l);
  if (tentativas.size > 5000) tentativas.clear();
  return l.length > max;
}

const valido = (n: string, c: string) => numeroValido(n) && codigoValido(c);

export async function mesaGET(numero: string, codigo: string, comCardapio: boolean): Promise<Response> {
  if (!valido(numero, codigo)) return erro('Leia o QR Code que está na mesa para abrir esta página.', 404);
  try {
    const mesa = await acharMesa(numero, codigo);
    if (!mesa) return erro('Esta mesa não foi encontrada. Chame o atendente.', 404);
    const [emp, comandas, chamados, cardapio] = await Promise.all([empresa(), comandasDaMesa(mesa.id), chamadosDaMesa(mesa.id), comCardapio ? cardapioMesa() : Promise.resolve(null)]);
    return Response.json({ ...contaPublica(emp, mesa, comandas, chamados), ...(cardapio ? { cardapio } : {}) }, { headers: semCache });
  } catch (e) {
    console.error('mesa', e);
    return erro('Não foi possível carregar agora. Tente de novo.', 503);
  }
}

export async function mesaPOST(numero: string, codigo: string, req: Request): Promise<Response> {
  if (!valido(numero, codigo)) return erro('Leia o QR Code que está na mesa.', 404);
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'sem-ip';
  if (muitas(ip, 20) || muitas('t' + codigo, 30)) return erro('Muitos pedidos seguidos. Chame o atendente.', 429);
  let corpo: unknown;
  try { corpo = await req.json(); } catch { return erro('Pedido inválido.'); }
  const r = Entrada.safeParse(corpo);
  if (!r.success) return erro('Confira o pedido.');
  try {
    const mesa = await acharMesa(numero, codigo);
    if (!mesa) return erro('Esta mesa não foi encontrada. Chame o atendente.', 404);
    const base = { mesaId: mesa.id, mesaNumero: String(mesa.dados.numero ?? '') };
    const d = r.data;
    if (d.acao === 'chamar') {
      const abertos = await chamadosDaMesa(mesa.id);
      if (!abertos.some((c) => c.dados.tipo === d.motivo)) await gravarChamado({ ...base, tipo: d.motivo });
      return Response.json({ ok: true }, { headers: semCache });
    }
    const itens = conferirItensMesa(d.itens, await cardapioMesa());
    await gravarChamado({ ...base, tipo: 'pedido', itens, ...(d.obs?.trim() ? { obs: d.obs.trim().slice(0, 300) } : {}) });
    return Response.json({ ok: true }, { headers: semCache });
  } catch (e) {
    if (e instanceof ErroMesa) return erro(e.message);
    console.error('mesa post', e);
    return erro('Não foi possível enviar agora. Tente de novo ou chame o atendente.', 503);
  }
}
