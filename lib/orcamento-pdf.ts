import { db } from './db.js';
import { idLinkValido, pdfDoDoc } from './orcamento.js';

// Abre o orçamento em PDF enviado ao cliente pelo WhatsApp (link /o/<id>).
// Atendido por api/marca.ts (?orc=<id>): o plano Hobby da Vercel aceita no máximo 12 funções.
export async function respostaOrcamento(idBruto: string): Promise<Response> {
  const id = idBruto.trim();
  const nao = () => new Response('Orçamento não encontrado. Peça um novo link para a loja.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  if (!idLinkValido(id)) return nao();
  try {
    const { data, error } = await db().from('docs').select('dados').eq('colecao', 'orcPdf').eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    const pdf = pdfDoDoc(data?.dados);
    if (!pdf) return nao();
    return new Response(new Uint8Array(pdf.bytes), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${pdf.nome}"`,
        'Cache-Control': 'private, max-age=300',
        'X-Robots-Tag': 'noindex',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (x) {
    console.error('orcamento pdf', x);
    return new Response('Não foi possível abrir agora. Tente de novo em instantes.', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}
