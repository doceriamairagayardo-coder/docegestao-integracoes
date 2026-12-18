// Mesa pelo QR Code (puro, sem banco): cardápio da mesa, conta aberta e pedidos/chamados do cliente.
import { montarLoja, num, type Dados, type Doc, type Loja } from './delivery.js';

const txt = (v: unknown, max = 400) => String(v ?? '').trim().slice(0, max);
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface ProdutoMesa { id: string; nome: string; descricao: string; categoria: string; preco: number; esgotado: boolean }
export interface CardapioMesa { categorias: { nome: string; produtos: ProdutoMesa[] }[] }

/** Endereço /mesa<número>?c=<código>: o código (6 a 40 letras/números) é gerado na Gestão e guardado em mesa.qr. */
export const numeroValido = (n: string) => /^[0-9A-Za-z-]{1,10}$/.test(n);
export const codigoValido = (c: string) => /^[A-Za-z0-9]{6,40}$/.test(c);

/** Produtos da mesa: catálogos ativos com usos.mesa; se nenhum estiver ligado, todos os produtos ativos (igual à Gestão). */
export function montarCardapioMesa(catalogos: Doc[], produtos: Doc[]): CardapioMesa {
  const porId = new Map(produtos.map((p) => [p.id, p.dados]));
  const ligados = catalogos.filter((c) => c.dados.ativo !== false && c.dados.usos?.mesa);
  const fonte: { id: string; preco: unknown }[] = ligados.length
    ? ligados.flatMap((c) => ((c.dados.itens ?? []) as Dados[]).map((i) => ({ id: String(i?.produtoId ?? ''), preco: i?.preco })))
    : produtos.map((p) => ({ id: p.id, preco: '' }));
  const vistos = new Set<string>();
  const cats = new Map<string, ProdutoMesa[]>();
  for (const f of fonte) {
    const p = porId.get(f.id);
    if (!p || p.ativo === false || vistos.has(f.id)) continue;
    const preco = f.preco !== '' && f.preco != null ? num(f.preco) : num(p.preco);
    if (preco <= 0) continue;
    vistos.add(f.id);
    const cat = txt(p.categoria, 60) || 'Outros';
    const estoque = p.estoque === '' || p.estoque == null ? null : num(p.estoque);
    if (!cats.has(cat)) cats.set(cat, []);
    cats.get(cat)!.push({ id: f.id, nome: txt(p.nome, 120), descricao: txt(p.descricao, 300), categoria: cat, preco: r2(preco), esgotado: estoque !== null && estoque <= 0 });
  }
  return { categorias: [...cats].map(([nome, ps]) => ({ nome, produtos: ps.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')) })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')) };
}

export interface ContaMesa {
  loja: Pick<Loja, 'nome'> & { razao: string };
  mesa: { numero: string };
  comandas: { id: string; nome: string; itens: { nome: string; qtd: number; preco: number; total: number; naCozinha: boolean }[]; total: number }[];
  total: number;
  aguardando: { itens: { nome: string; qtd: number }[]; em: number }[];
  chamado: { tipo: string; em: number } | null;
}

/** O que o cliente vê da mesa: itens das comandas abertas, pedidos que esperam o atendente e se há chamado aberto. */
export function contaPublica(empresa: Dados, mesa: Doc, comandas: Doc[], chamados: Doc[]): ContaMesa {
  const abertas = comandas.filter((c) => c.dados.aberta !== false && c.dados.mesaId === mesa.id).sort((a, b) => num(a.dados.abertaEm) - num(b.dados.abertaEm));
  const cs = abertas.map((c, ix) => {
    const itens = ((c.dados.itens ?? []) as Dados[]).filter((i) => i && num(i.qtd) > 0).map((i) => ({
      nome: txt(i.nome, 120), qtd: num(i.qtd), preco: r2(num(i.preco)), total: r2(num(i.qtd) * num(i.preco)), naCozinha: !!i.enviado,
    }));
    return { id: c.id, nome: abertas.length > 1 ? `Comanda ${ix + 1}` : 'Sua conta', itens, total: r2(itens.reduce((s, i) => s + i.total, 0)) };
  });
  const meus = chamados.filter((c) => c.dados.mesaId === mesa.id && !c.dados.atendido);
  const pedidos = meus.filter((c) => c.dados.tipo === 'pedido').sort((a, b) => num(a.dados.criadoEm) - num(b.dados.criadoEm));
  const outro = meus.filter((c) => c.dados.tipo !== 'pedido').sort((a, b) => num(b.dados.criadoEm) - num(a.dados.criadoEm))[0];
  return {
    loja: { nome: txt(empresa.nome, 80), razao: txt(empresa.razao, 120) },
    mesa: { numero: txt(mesa.dados.numero, 10) },
    comandas: cs,
    total: r2(cs.reduce((s, c) => s + c.total, 0)),
    aguardando: pedidos.map((c) => ({ itens: ((c.dados.itens ?? []) as Dados[]).map((i) => ({ nome: txt(i.nome, 120), qtd: num(i.qtd) })), em: num(c.dados.criadoEm) })),
    chamado: outro ? { tipo: String(outro.dados.tipo), em: num(outro.dados.criadoEm) } : null,
  };
}

export class ErroMesa extends Error {}

/** Confere os itens pedidos contra o cardápio da mesa e devolve com nome e preço de verdade. */
export function conferirItensMesa(itens: { id: string; qtd: number; obs?: string }[], c: CardapioMesa) {
  const porId = new Map(c.categorias.flatMap((k) => k.produtos).map((p) => [p.id, p]));
  if (!itens.length) throw new ErroMesa('Escolha pelo menos um item.');
  return itens.map((i) => {
    const p = porId.get(i.id);
    if (!p) throw new ErroMesa('Um dos itens saiu do cardápio. Atualize a página.');
    if (p.esgotado) throw new ErroMesa(`${p.nome} acabou por hoje.`);
    return { produtoId: p.id, nome: p.nome, qtd: i.qtd, preco: p.preco, ...(i.obs?.trim() ? { obs: i.obs.trim().slice(0, 200) } : {}) };
  });
}
