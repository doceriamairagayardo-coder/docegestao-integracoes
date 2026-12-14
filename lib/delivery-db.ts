import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { montarCardapio, type Cardapio, type Doc } from './delivery.js';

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

let cache: { em: number; c: Cardapio; produtos: Map<string, string>; logo: string } | null = null;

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
  cache = { em: Date.now(), c, produtos: fotos, logo: typeof emp.logo === 'string' ? emp.logo : '' };
  return c;
}

/** Foto (dataURL) de um produto que está no cardápio, ou o logo da loja. */
export async function fotoDataUrl(id: string | null, logo: boolean): Promise<string> {
  const c = await carregarCardapio();
  if (logo) return c.loja.logo ? cache!.logo : '';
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

/** Acha o cliente pelo telefone (últimos 8 dígitos + DDD) ou cria um novo. */
export async function clienteDoTelefone(nome: string, telefone: string, endereco: string, agora: number): Promise<string> {
  const chave = (t: string) => { const d = String(t || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : ''; };
  const alvo = chave(telefone);
  const { data, error } = await db().from('docs').select('id,tel:dados->>telefone').eq('colecao', 'clientes').range(0, 9999);
  if (error) throw new Error(error.message);
  const achado = (data ?? []).find((c: any) => alvo && chave(c.tel) === alvo);
  if (achado) return (achado as any).id;
  const id = novoId();
  const { error: e2 } = await db().from('docs').insert({ colecao: 'clientes', id, dados: {
    tipo: 'pf', nome, telefone, endereco, obs: 'Cadastrado pelo cardápio do site (delivery).', criadoEm: agora, atualizadoEm: agora,
  } });
  if (e2) throw new Error(e2.message);
  return id;
}

export async function gravarPedido(id: string, dados: Record<string, unknown>): Promise<void> {
  const { error } = await db().from('docs').insert({ colecao: 'pedidos', id, dados });
  if (error) throw new Error(error.message);
}
