import { db } from '../../lib/db.js';
import { contas, gravarPedido, lerPedido, token } from '../../lib/integ-sinc.js';
import { atualizarLeads, limparLeads } from '../../lib/meta-leads.js';
import { conectarWhatsApp } from '../../lib/wa-coex.js';
import { avisarPronto, ErroPlataforma, motivosCancelamento, pedirCancelamento, responderDisputa } from '../../lib/integ-api.js';

// Ações da loja num pedido do iFood/Keeta, feitas na tela do pedido (pessoa logada com acesso):
//   motivos   → lista de motivos de cancelamento
//   cancelar  → { codigo, motivo }  a loja pede o cancelamento
//   pronto    → pedido de retirada pronto no balcão
//   aceitar / recusar → { motivo } resposta ao pedido de cancelamento do cliente
// POST /api/integracoes/acao  { pedido: 'ifood-<orderId>', acao, codigo?, motivo? }
//   whatsapp-conectar → { code, waba_id, phone_number_id } botão Conectar WhatsApp (coexistência), só a dona
//   leads-limpar → apaga leads ainda não trabalhados e os clientes criados só por eles
//   leads     → { dias? (1–30, padrão 7) } Funil de vendas: conversas do direct do Instagram viram leads na Agenda (sem pedido)

class SemPermissao extends Error {}

async function quem(req: Request): Promise<string> {
  const tk = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!tk) throw new SemPermissao('Entre de novo no sistema.');
  const { data } = await db().auth.getUser(tk);
  const id = data?.user?.id;
  if (!id) throw new SemPermissao('Entre de novo no sistema e tente outra vez.');
  const { data: u } = await db().from('usuarios').select('dono,nome,email').eq('id', id).maybeSingle();
  if (u?.dono) return u.nome || u.email || 'Dona';
  const { data: a } = await db().from('docs').select('dados').eq('colecao', 'acessos').eq('id', id).maybeSingle();
  const d = (a?.dados ?? {}) as Record<string, any>;
  if (d.ativo === false || !d.perfil || d.perfil === 'entregador') throw new SemPermissao('Seu acesso não permite esta ação.');
  return u?.nome || u?.email || 'Equipe';
}

const plat = (p: string) => (p === 'keeta' ? 'Keeta' : 'iFood');

export async function POST(req: Request): Promise<Response> {
  let pessoa: string;
  try { pessoa = await quem(req); }
  catch (e: any) { return Response.json({ erro: e.message }, { status: e instanceof SemPermissao ? 401 : 500 }); }
  try {
    const b: any = await req.json().catch(() => ({}));
    const acao = String(b.acao || '');
    if (acao === 'whatsapp-conectar') {
      const tk = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
      const { data } = await db().auth.getUser(tk);
      const { data: u } = await db().from('usuarios').select('dono').eq('id', data?.user?.id || '').maybeSingle();
      if (!u?.dono) return Response.json({ erro: 'Só a dona da conta pode conectar o WhatsApp.' }, { status: 403 });
      return Response.json({ ok: true, ...(await conectarWhatsApp(b)) });
    }
    if (acao === 'leads-limpar') return Response.json({ ok: true, ...(await limparLeads()) });
    if (acao === 'leads') return Response.json({ ok: true, ...(await atualizarLeads(Number(b.dias) || 7)) });
    const id = String(b.pedido || '');
    const p = await lerPedido(id);
    const ext = p?.externo;
    if (!p || !ext?.integrado) return Response.json({ erro: 'Pedido não encontrado ou não é do iFood/Keeta.' }, { status: 404 });
    const [c] = await contas(ext.contaId);
    if (!c) return Response.json({ erro: 'A conta deste pedido não existe mais em Integrações.' }, { status: 404 });
    const tk = await token(c);
    const agora = Date.now();
    const motivo = String(b.motivo || '').trim().slice(0, 250);
    const salva = async (mud: Record<string, any>) => {
      const f = (await lerPedido(id)) ?? p;
      await gravarPedido(id, { ...f, externo: { ...f.externo, ...mud }, atualizadoEm: agora }, false);
    };

    if (acao === 'motivos') {
      return Response.json({ ok: true, motivos: await motivosCancelamento(c, tk, ext.orderId) });
    }
    if (acao === 'cancelar') {
      const codigo = String(b.codigo || '').trim();
      if (!codigo || !motivo) return Response.json({ erro: 'Escolha o motivo do cancelamento.' }, { status: 400 });
      await pedirCancelamento(c, tk, ext.orderId, codigo, motivo);
      await salva({ cancelamentoPedido: { em: agora, por: pessoa, codigo, motivo }, statusTexto: 'Cancelamento pedido pela loja' });
      return Response.json({ ok: true, aviso: `Cancelamento enviado. O ${plat(c.plataforma)} confirma em alguns segundos.` });
    }
    if (acao === 'pronto') {
      await avisarPronto(c, tk, ext.orderId);
      await salva({ prontoAvisadoEm: agora, prontoPor: pessoa });
      return Response.json({ ok: true, aviso: `O ${plat(c.plataforma)} foi avisado que o pedido está pronto para retirar.` });
    }
    if (acao === 'aceitar' || acao === 'recusar') {
      const d = ext.disputa;
      if (!d?.id) return Response.json({ erro: 'Não há pedido de cancelamento do cliente aberto neste pedido.' }, { status: 400 });
      if (acao === 'recusar' && !motivo) return Response.json({ erro: 'Escreva o motivo da recusa (o cliente vê).' }, { status: 400 });
      await responderDisputa(c, tk, d.id, acao === 'aceitar', motivo);
      await salva({ disputa: { ...d, resposta: acao, respondidaEm: agora, respondidaPor: pessoa, motivoResposta: motivo } });
      return Response.json({ ok: true, aviso: acao === 'aceitar' ? 'Cancelamento aceito.' : 'Pedido de cancelamento recusado.' });
    }
    return Response.json({ erro: 'Ação desconhecida.' }, { status: 400 });
  } catch (e: any) {
    return Response.json({ erro: e?.message || String(e) }, { status: e instanceof ErroPlataforma && e.status ? 502 : 500 });
  }
}

export function GET(): Response {
  return Response.json({ erro: 'Use POST.' }, { status: 405 });
}
