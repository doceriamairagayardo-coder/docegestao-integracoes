import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

function iguais(a: string, b: string): boolean {
  // Compara pelo hash para não vazar o tamanho nem o conteúdo pelo tempo de resposta.
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Confere o cabeçalho Authorization: Bearer <MCP_API_KEY>. */
export function chaveValida(req: Request, chave: string | undefined): boolean {
  if (!chave) return false;
  const h = req.headers.get('authorization') ?? '';
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return !!m && iguais(m[1].trim(), chave);
}

/** Confere a assinatura X-Hub-Signature-256 que a Meta envia em cada aviso. */
export function assinaturaMetaValida(corpo: string, assinatura: string | null, segredo: string | undefined): boolean {
  if (!segredo || !assinatura) return false;
  const esperado = 'sha256=' + createHmac('sha256', segredo).update(corpo, 'utf8').digest('hex');
  return iguais(assinatura.trim(), esperado);
}
