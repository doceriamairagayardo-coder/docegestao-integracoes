/*
 * Cardápio digital de delivery (delivery.mairagayardodoceria.com.br).
 * Monta o cardápio público a partir dos dados do DoceGestão e confere os pedidos antes de gravar.
 * Tudo aqui é puro (sem banco) para poder ser testado.
 */

export type Dados = Record<string, any>;
export type Doc = { id: string; dados: Dados };

export interface ProdutoPublico {
  id: string;
  nome: string;
  descricao: string;
  categoria: string;
  unidade: string;
  preco: number;
  foto: string;          // endereço da foto ('' = sem foto)
  esgotado: boolean;
}

export interface Bairro { nome: string; taxa: number }

export interface Loja {
  nome: string;
  razao: string;       // razão social (título da aba)
  whatsapp: string;      // só dígitos, com 55
  horario: string;
  endereco: string;
  instagram: string;
  logo: string;          // endereço da imagem ('' = sem logo)
  cor: string;
  pix: string;
  aberto: boolean;
  aviso: string;
  minimo: number;
  tempo: string;
  entrega: boolean;
  retirada: boolean;
  bairros: Bairro[];
}

export interface Cardapio {
  loja: Loja;
  categorias: { nome: string; produtos: ProdutoPublico[] }[];
}

export const PAGAMENTOS: Record<string, string> = {
  pix: 'Pix',
  credito: 'Cartão de crédito',
  debito: 'Cartão de débito',
  dinheiro: 'Dinheiro',
};

/** Mesmo jeito do DoceGestão de ler números: aceita "12,50", "1.234,50" e 12.5. */
export function num(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v ?? '').trim();
  if (!s) return 0;
  return Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s) || 0;
}

const txt = (v: unknown, max = 400) => String(v ?? '').trim().slice(0, max);
const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');

export function foneWhats(v: unknown): string {
  let d = digitos(v).replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  return d.length >= 12 ? d : '';
}

/** Versão curta de um texto para o endereço da foto mudar quando a foto mudar. */
export function versao(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i += Math.max(1, Math.floor(s.length / 4000))) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + s.length.toString(36);
}

/** Catálogos ligados para o Delivery: ativos e com usos.delivery. */
export function catalogosDelivery(catalogos: Doc[]): Doc[] {
  return catalogos.filter((c) => c.dados.ativo !== false && c.dados.usos?.delivery);
}

export function montarLoja(empresa: Dados): Loja {
  const d = (empresa.delivery ?? {}) as Dados;
  const bairros: Bairro[] = (Array.isArray(empresa.bairros) ? empresa.bairros : [])
    .map((b: Dados) => ({ nome: txt(b?.nome, 80), taxa: Math.max(0, num(b?.taxa)) }))
    .filter((b: Bairro) => b.nome)
    .sort((a: Bairro, b: Bairro) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const logo = typeof empresa.logo === 'string' && empresa.logo.startsWith('data:image/') ? empresa.logo : '';
  return {
    nome: txt(empresa.nome, 80) || 'Maira Gayardo Doceria',
    razao: txt(empresa.razao, 120),
    whatsapp: foneWhats(d.whatsapp || empresa.whatsapp || empresa.telefone),
    horario: txt(d.horario || empresa.horario, 200),
    endereco: txt(empresa.endereco, 200),
    instagram: txt(empresa.instagram, 80).replace(/^@/, ''),
    logo: logo ? '/api/delivery/foto?logo=1&v=' + versao(logo) : '',
    cor: /^#[0-9a-f]{6}$/i.test(String(d.cor || '')) ? d.cor : '#545447',
    pix: txt(empresa.pix, 120),
    aberto: d.aberto !== false,
    aviso: txt(d.aviso, 300),
    minimo: Math.max(0, num(d.minimo)),
    tempo: txt(d.tempo, 40) || '40 a 60 min',
    entrega: d.entrega !== false,
    retirada: d.retirada !== false,
    bairros,
  };
}

export function montarCardapio(empresa: Dados, catalogos: Doc[], produtos: Doc[]): Cardapio {
  const porId = new Map(produtos.map((p) => [p.id, p.dados]));
  const vistos = new Set<string>();
  const cats = new Map<string, ProdutoPublico[]>();
  for (const c of catalogosDelivery(catalogos)) {
    for (const i of (c.dados.itens ?? []) as Dados[]) {
      const id = String(i?.produtoId ?? '');
      const p = porId.get(id);
      if (!p || p.ativo === false || vistos.has(id)) continue;
      vistos.add(id);
      const preco = i.preco !== '' && i.preco != null ? num(i.preco) : num(p.preco);
      if (preco <= 0) continue;
      const foto = typeof p.foto === 'string' && p.foto.startsWith('data:image/') ? p.foto : '';
      const estoque = p.estoque === '' || p.estoque == null ? null : num(p.estoque);
      const cat = txt(p.categoria, 60) || 'Outros';
      if (!cats.has(cat)) cats.set(cat, []);
      cats.get(cat)!.push({
        id,
        nome: txt(p.nome, 120),
        descricao: txt(p.descricao, 500),
        categoria: cat,
        unidade: txt(p.unidade, 20) || 'un',
        preco: Math.round(preco * 100) / 100,
        foto: foto ? `/api/delivery/foto?id=${encodeURIComponent(id)}&v=${versao(foto)}` : '',
        esgotado: estoque !== null && estoque <= 0,
      });
    }
  }
  return {
    loja: montarLoja(empresa),
    categorias: [...cats].map(([nome, ps]) => ({ nome, produtos: ps })),
  };
}

/* ------------------------------ pedido ------------------------------ */

export interface EntradaPedido {
  itens: { id: string; qtd: number; obs?: string }[];
  tipo: 'entrega' | 'retirada';
  nome: string;
  telefone: string;
  bairro?: string;
  endereco?: string;
  complemento?: string;
  referencia?: string;
  pagamento: string;
  trocoPara?: number;
  quando?: 'agora' | 'agendar';
  data?: string;     // AAAA-MM-DD
  hora?: string;     // HH:MM
  obs?: string;
}

export class ErroPedido extends Error {}

export interface PedidoConferido {
  itens: { produtoId: string; nome: string; qtd: number; preco: number; obs: string }[];
  subtotal: number;
  frete: number;
  total: number;
  bairro: string;
}

const dinheiro = (n: number) => Math.round(n * 100) / 100;

/** Confere itens, preços e taxa de entrega pelo cardápio do servidor (nunca pelo que o navegador mandou). */
export function conferirPedido(cardapio: Cardapio, e: EntradaPedido, hoje: string): PedidoConferido {
  const { loja } = cardapio;
  if (!loja.aberto) throw new ErroPedido('A loja não está recebendo pedidos agora.');
  if (!e.itens?.length) throw new ErroPedido('A sacola está vazia.');
  if (e.itens.length > 60) throw new ErroPedido('Pedido grande demais para o site. Chame no WhatsApp.');
  if (txt(e.nome).length < 2) throw new ErroPedido('Informe o seu nome.');
  const fone = digitos(e.telefone);
  if (fone.length < 10 || fone.length > 13) throw new ErroPedido('Informe um telefone com DDD.');
  if (!PAGAMENTOS[e.pagamento]) throw new ErroPedido('Escolha a forma de pagamento.');
  if (e.tipo === 'entrega' && !loja.entrega) throw new ErroPedido('No momento só fazemos retirada.');
  if (e.tipo === 'retirada' && !loja.retirada) throw new ErroPedido('No momento só fazemos entrega.');

  const produtos = new Map(cardapio.categorias.flatMap((c) => c.produtos).map((p) => [p.id, p]));
  const itens = e.itens.map((i) => {
    const p = produtos.get(String(i.id));
    if (!p) throw new ErroPedido('Um dos produtos saiu do cardápio. Atualize a página.');
    if (p.esgotado) throw new ErroPedido(`${p.nome} esgotou. Tire da sacola para continuar.`);
    const qtd = Math.floor(num(i.qtd));
    if (qtd < 1 || qtd > 99) throw new ErroPedido(`Quantidade inválida em ${p.nome}.`);
    return { produtoId: p.id, nome: p.nome, qtd, preco: p.preco, obs: txt(i.obs, 200) };
  });
  const subtotal = dinheiro(itens.reduce((s, i) => s + i.qtd * i.preco, 0));
  if (loja.minimo && subtotal < loja.minimo) {
    throw new ErroPedido(`O pedido mínimo é de R$ ${loja.minimo.toFixed(2).replace('.', ',')}.`);
  }

  let frete = 0;
  let bairro = '';
  if (e.tipo === 'entrega') {
    if (txt(e.endereco).length < 5) throw new ErroPedido('Informe o endereço de entrega.');
    if (loja.bairros.length) {
      const b = loja.bairros.find((x) => x.nome === e.bairro);
      if (!b) throw new ErroPedido('Escolha o seu bairro. Se ele não aparece, chame no WhatsApp.');
      frete = b.taxa;
      bairro = b.nome;
    } else {
      bairro = txt(e.bairro, 80);
    }
  }

  if (e.quando === 'agendar') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.data || '') || (e.data as string) < hoje) throw new ErroPedido('Escolha uma data a partir de hoje.');
    if (!/^\d{2}:\d{2}$/.test(e.hora || '')) throw new ErroPedido('Escolha o horário.');
  }
  return { itens, subtotal, frete: dinheiro(frete), total: dinheiro(subtotal + frete), bairro };
}

/** Documento do pedido no formato que a tela de Produção do DoceGestão já entende. */
export function docPedido(e: EntradaPedido, c: PedidoConferido, extra: { numero: number; clienteId: string; agora: Date; hoje: string; horaAgora: string }) {
  const agendado = e.quando === 'agendar';
  const endereco = e.tipo === 'entrega'
    ? [txt(e.endereco, 200), txt(e.complemento, 100), c.bairro, txt(e.referencia, 150) && 'Ref.: ' + txt(e.referencia, 150)].filter(Boolean).join(' · ')
    : '';
  const troco = e.pagamento === 'dinheiro' && num(e.trocoPara) > c.total ? dinheiro(num(e.trocoPara)) : 0;
  const obs = [
    ...c.itens.filter((i) => i.obs).map((i) => `${i.nome}: ${i.obs}`),
    txt(e.obs, 500),
    `Pagamento na entrega: ${PAGAMENTOS[e.pagamento]}${troco ? ` (troco para R$ ${troco.toFixed(2).replace('.', ',')})` : ''}`,
  ].filter(Boolean).join('\n');
  const ts = extra.agora.getTime();
  return {
    origem: 'delivery',
    titulo: txt(e.nome, 80),
    clienteId: extra.clienteId,
    clienteNome: txt(e.nome, 80),
    telefone: digitos(e.telefone),
    numero: extra.numero,
    entrega: agendado ? e.data : extra.hoje,
    hora: agendado ? e.hora : extra.horaAgora,
    etapa: 'fila',
    valor: c.total,
    pago: 0,
    itens: c.itens.map(({ produtoId, nome, qtd, preco }) => ({ produtoId, nome, qtd, preco })),
    obs,
    tipoEntrega: e.tipo,
    enderecoEntrega: endereco,
    bairro: c.bairro,
    frete: c.frete,
    pagamentoPrevisto: e.pagamento,
    trocoPara: troco || '',
    delivery: { canal: 'site', agendado, subtotal: c.subtotal },
    criadoEm: ts,
    atualizadoEm: ts,
  };
}

/** Texto do pedido para a pessoa mandar no WhatsApp da loja. */
export function textoWhats(numero: number, e: EntradaPedido, c: PedidoConferido): string {
  const r = (n: number) => 'R$ ' + n.toFixed(2).replace('.', ',');
  const linhas = [
    `*Pedido nº ${numero}* (cardápio do site)`,
    '',
    ...c.itens.map((i) => `${i.qtd}x ${i.nome} · ${r(i.qtd * i.preco)}${i.obs ? `\n   _${i.obs}_` : ''}`),
    '',
    `Subtotal: ${r(c.subtotal)}`,
    ...(e.tipo === 'entrega' ? [`Entrega (${c.bairro || 'a combinar'}): ${r(c.frete)}`] : []),
    `*Total: ${r(c.total)}*`,
    '',
    `Nome: ${txt(e.nome, 80)}`,
    e.tipo === 'entrega' ? `Entregar em: ${[txt(e.endereco, 200), txt(e.complemento, 100), c.bairro].filter(Boolean).join(', ')}` : 'Vou retirar na loja',
    e.quando === 'agendar' ? `Para: ${(e.data || '').split('-').reverse().join('/')} às ${e.hora}` : 'Para: o quanto antes',
    `Pagamento: ${PAGAMENTOS[e.pagamento]}${e.pagamento === 'dinheiro' && num(e.trocoPara) > c.total ? ` (troco para ${r(num(e.trocoPara))})` : ''}`,
    ...(txt(e.obs) ? [`Obs.: ${txt(e.obs, 500)}`] : []),
  ];
  return linhas.join('\n');
}
