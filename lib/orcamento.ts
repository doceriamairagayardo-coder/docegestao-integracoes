// Orçamento em PDF por link: o navegador grava o PDF (base64) em docs/orcPdf/<id>, e o link /o/<id> devolve o arquivo.
// O id é longo e aleatório (só quem recebeu o link abre).

export const idLinkValido = (id: string) => /^[A-Za-z0-9]{20,40}$/.test(id);

export function pdfDoDoc(dados: unknown): { bytes: Buffer; nome: string } | null {
  const d = dados as { pdf?: unknown; nome?: unknown } | null;
  if (!d || typeof d.pdf !== 'string' || !d.pdf) return null;
  const i = d.pdf.indexOf('base64,');
  const b64 = d.pdf.startsWith('data:') && i > 0 ? d.pdf.slice(i + 7) : d.pdf;
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.length < 5 || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') return null;
  const nome = (typeof d.nome === 'string' && /^[\w.-]{1,80}$/.test(d.nome) ? d.nome : 'orcamento.pdf');
  return { bytes, nome };
}
