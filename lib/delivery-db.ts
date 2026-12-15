import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { chaveFone, enderecoTexto, montarCardapio, type Cardapio, type Doc, type EnderecoCliente } from './delivery.js';

async function colecao(nome: string, ids?: string[]): Promise<Doc[]> {
  const out: Doc[] = [];
  const PAG = 1000;
  for (let de = 0; ; de += PAG) {
    let q = db().from('docs').select('id,dados').eq('colecao', nome);
    if (ids) q = q.in('id', ids);
    const { data, error } = await q.order('id').range(de, de + PAG - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as Doc[]));
    if (!data || data.length < PAG) return out;
  }
}

let cache: { em: number; c: Cardapio; produtos: Map<string, string>; logo: string; capa: string } | null = null;

/** Lê empresa, catálogos e produtos do banco. Guarda por alguns segundos para não pesar no banco. */
export async function carregarCardapio(fresco = false): Promise<Cardapio> {
  if (!fresco && cache && Date.now() - cache.em < 20_000) return cache.c;
  const [empresa, catalogos] = await Promise.all([
    db().from('docs').select('dados').eq('colecao', 'config').eq('id', 'empresa').maybeSingle(),
    colecao('catalogos'),
  ]);
  if (empresa.error) throw new Error(empresa.error.message);
  const ids = [...new Set(catalogos.filter((c) => c.dados.usos?.delivery).flatMap((c) => (c.dados.itens ?? []).map((i: any) => String(i?.produtoId ?? ''))))].filter(Boolean);
  const produtos: Doc[] = [];
  for (let i = 0; i < ids.length; i += 150) produtos.push(...(await colecao('produtos', ids.slice(i, i + 150))));
  const emp = (empresa.data?.dados ?? {}) as Record<string, any>;
  const c = montarCardapio(emp, catalogos, produtos);
  const fotos = new Map<string, string>();
  for (const p of produtos) if (typeof p.dados.foto === 'string') fotos.set(p.id, p.dados.foto);
  cache = { em: Date.now(), c, produtos: fotos, logo: typeof emp.logo === 'string' ? emp.logo : '', capa: typeof emp.capa === 'string' ? emp.capa : '' };
  return c;
}

/** Foto (dataURL) de um produto que está no cardápio, ou o logo da loja. */
export async function fotoDataUrl(id: string | null, logo: boolean, capa = false): Promise<string> {
  const c = await carregarCardapio();
  if (logo) return c.loja.logo ? cache!.logo : '';
  if (capa) return c.loja.capa ? cache!.capa : '';
  if (!id || !c.categorias.some((k) => k.produtos.some((p) => p.id === id && p.foto))) return '';
  return cache!.produtos.get(id) ?? '';
}

export const novoId = () => randomBytes(15).toString('base64url').replace(/[-_]/g, '').slice(0, 20);

export async function proximoNumero(): Promise<number> {
  const { data, error } = await db().from('docs').select('id,n:dados->numero').eq('colecao', 'pedidos').range(0, 9999);
  if (error) throw new Error(error.message);
  const l = (data ?? []) as { n: unknown }[];
  const semNumero = l.filter((x) => x.n == null || x.n === '').length;
  return Math.max(semNumero, ...l.map((x) => Number(x.n) || 0)) + 1;
}

/** Cliente cadastrado com esse telefone (DDD + últimos 8 dígitos), ou null. */
export async function acharCliente(telefone: string): Promise<Doc | null> {
  const alvo = chaveFone(telefone);
  if (!alvo) return null;
  const { data, error } = await db().from('docs').select('id,tel:dados->>telefone').eq('colecao', 'clientes').range(0, 9999);
  if (error) throw new Error(error.message);
  const achado = (data ?? []).find((c: any) => chaveFone(c.tel) === alvo) as { id: string } | undefined;
  if (!achado) return null;
  const r = await db().from('docs').select('id,dados').eq('colecao', 'clientes').eq('id', achado.id).maybeSingle();
  if (r.error) throw new Error(r.error.message);
  return (r.data as Doc | null) ?? null;
}

/**
 * Acha o cliente pelo telefone ou cria um novo. O endereço de entrega do pedido passa a ser
 * o endereço do cadastro (campo endereco, que a Gestão mostra, e enderecoDelivery, por partes).
 */
export async function clienteDoTelefone(nome: string, telefone: string, end: EnderecoCliente | null, agora: number): Promise<{ id: string; nome: string }> {
  const achado = await acharCliente(telefone);
  const extra = end ? { endereco: enderecoTexto(end), enderecoDelivery: end } : {};
  if (achado) {
    const d = achado.dados;
    if (end) {
      const { error } = await db().from('docs').update({ dados: { ...d, ...extra, nome: d.nome || nome, atualizadoEm: agora } }).eq('colecao', 'clientes').eq('id', achado.id);
      if (error) throw new Error(error.message);
    }
    return { id: achado.id, nome: String(d.nome || nome) };
  }
  const id = novoId();
  const { error: e2 } = await db().from('docs').insert({ colecao: 'clientes', id, dados: {
    tipo: 'pf', nome, telefone, endereco: '', ...extra, obs: 'Cadastrado pelo cardápio do site (delivery).', criadoEm: agora, atualizadoEm: agora,
  } });
  if (e2) throw new Error(e2.message);
  return { id, nome };
}

/** Pedido do delivery pelo id, só se o código de acompanhamento bater. */
export async function pedidoParaAcompanhar(id: string, token: string): Promise<Doc | null> {
  const { data, error } = await db().from('docs').select('id,dados').eq('colecao', 'pedidos').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  const p = data as Doc | null;
  if (!p || p.dados.origem !== 'delivery' || !token || p.dados.delivery?.token !== token) return null;
  return p;
}

export async function gravarPedido(id: string, dados: Record<string, unknown>): Promise<void> {
  const { error } = await db().from('docs').insert({ colecao: 'pedidos', id, dados });
  if (error) throw new Error(error.message);
}
