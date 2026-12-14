import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { criarServidor } from '../lib/mcp.js';
import { chaveValida } from '../lib/auth.js';
import { env } from '../lib/env.js';

function semAcesso() {
  return Response.json(
    { jsonrpc: '2.0', error: { code: -32001, message: 'Chave de acesso inválida.' }, id: null },
    { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } },
  );
}

export async function POST(req: Request): Promise<Response> {
  if (!chaveValida(req, env('MCP_API_KEY'))) return semAcesso();
  // Sem sessão: cada chamada cria o servidor e responde em JSON. Funciona bem na Vercel.
  const servidor = criarServidor();
  const transporte = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await servidor.connect(transporte);
  try {
    return await transporte.handleRequest(req);
  } finally {
    void servidor.close();
  }
}

const naoPermitido = () =>
  Response.json({ jsonrpc: '2.0', error: { code: -32000, message: 'Método não permitido.' }, id: null }, { status: 405, headers: { Allow: 'POST' } });

export function GET(req: Request) {
  if (!chaveValida(req, env('MCP_API_KEY'))) return semAcesso();
  return naoPermitido();
}
export function DELETE(req: Request) {
  if (!chaveValida(req, env('MCP_API_KEY'))) return semAcesso();
  return naoPermitido();
}
