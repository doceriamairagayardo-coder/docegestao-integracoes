import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { acharCliente, carregarCardapio, clienteDoTelefone, gravarPedido, novoId, proximoNumero } from '../../lib/delivery-db.js';
import { conferirPedido, docPedido, enderecoDaEntrada, ErroPedido, textoWhats, type EnderecoCliente, type EntradaPedido } from '../../lib/delivery.js';

const Entrada = z.object({
  itens: z.array(z.object({ id: z.string().max(100), qtd: z.number().int().min(1).max(99), obs: z.string().max(200).optional() })).min(1).max(60),
  tipo: z.enum(['entrega', 'retirada']),
  nome: z.string().max(80),
  telefone: z.string().max(30),
  bairro: z.string().max(80).optional(),
  endereco: z.string().max(200).optional(),
  complemento: z.string().max(100).optional(),
  referencia: z.string().max(150).optional(),
  cep: z.string().max(10).optional(),
  cidade: z.string().max(80).optional(),
  usarCadastro: z.boolean().optional(), // entrega no endereço que já está no cadastro do cliente
  pagamento: z.string().max(20),
  trocoPara: z.number().min(0).max(10000).optional(),
  quando: z.enum(['agora', 'agendar']).optional(),
  data: z.string().max(10).optional(),
  hora: z.string().max(5).optional(),
  obs: z.string().max(500).optional(),
  site: z.string().max(200).optional(), // campo escondido: robôs preenchem, pessoas não
});

// Limite simples por endereço de internet, para segurar robôs (vale por instância do servidor).
const tentativas = new Map<string, number[]>();
function muitasTentativas(ip: string): boolean {
  const agora = Date.now();
  const l = (tentativas.get(ip) ?? []).filter((t) => agora - t < 10 * 60_000);
  l.push(agora);
  tentativas.set(ip, l);
  if (tentativas.size > 5000) tentativas.clear();
  return l.length > 8;
}

/** Data e hora de agora no horário de Brasília. */
function agoraSP(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { hoje: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}

const erro = (msg: string, status = 400) => Response.json({ erro: msg }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(req: Request): Promise<Response> {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'sem-ip';
  if (muitasTentativas(ip)) return erro('Muitos pedidos seguidos. Espere alguns minutos ou chame no WhatsApp.', 429);
  let corpo: unknown;
  try { corpo = await req.json(); } catch { return erro('Pedido inválido.'); }
  const r = Entrada.safeParse(corpo);
  if (!r.success) return erro('Confira os dados do pedido.');
  const e = r.data as EntradaPedido & { site?: string; usarCadastro?: boolean };
  if (e.site) return erro('Pedido inválido.');
  try {
    const cardapio = await carregarCardapio(true);
    const agora = new Date();
    const { hoje, hora } = agoraSP(agora);
    if (e.tipo === 'entrega' && e.usarCadastro) {
      const a = (await acharCliente(e.telefone))?.dados.enderecoDelivery as EnderecoCliente | undefined;
      if (!a?.rua) throw new ErroPedido('Não achamos o endereço do cadastro. Informe o endereço.');
      Object.assign(e, { endereco: [a.rua, a.numero].filter(Boolean).join(', '), complemento: a.complemento, referencia: a.referencia, cep: a.cep, cidade: a.cidade, bairro: e.bairro || a.bairro });
    }
    const c = conferirPedido(cardapio, e, hoje);
    const end = e.tipo === 'entrega' ? enderecoDaEntrada(e, c.bairro) : null;
    const cli = await clienteDoTelefone(e.nome.trim(), e.telefone.replace(/\D/g, ''), end, agora.getTime());
    const numero = await proximoNumero();
    const id = novoId();
    const token = randomBytes(12).toString('base64url');
    await gravarPedido(id, docPedido(e, c, { numero, clienteId: cli.id, clienteNome: cli.nome, token, agora, hoje, horaAgora: hora }));
    return Response.json({ ok: true, id, token, numero, total: c.total, whatsapp: cardapio.loja.whatsapp, texto: textoWhats(numero, e, c) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (x) {
    if (x instanceof ErroPedido) return erro(x.message);
    console.error('pedido delivery', x);
    return erro('Não foi possível enviar o pedido agora. Tente de novo ou chame no WhatsApp.', 500);
  }
}
