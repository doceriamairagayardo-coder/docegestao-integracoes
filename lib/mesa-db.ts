import { db } from './db.js';
import { novoId } from './delivery-db.js';
import type { Doc } from './delivery.js';
import { montarCardapioMesa, type CardapioMesa } from './mesa.js';

async function colecao(nome: string, filtro?: (q: any) => any): Promise<Doc[]> {
  const out: Doc[] = [];
  for (let de = 0; ; de += 1000) {
    let q = db().from('docs').select('id,dados').eq('colecao', nome);
    if (filtro) q = filtro(q);
    const { data, error } = await q.order('id').range(de, de + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as Doc[]));
    if (!data || data.length < 1000) return out;
  }
}

export async function empresa(): Promise<Record<string, any>> {
  const { data, error } = await db().from('docs').select('dados').eq('colecao', 'config').eq('id', 'empresa').maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.dados ?? {}) as Record<string, any>;
}

/** Mesa pelo número e pelo código do QR Code. */
export async function acharMesa(numero: string, codigo: string): Promise<Doc | null> {
  const ms = await colecao('mesas', (q) => q.eq('dados->>qr', codigo));
  return ms.find((m) => String(m.dados.numero ?? '').trim().toLowerCase() === numero.toLowerCase()) ?? null;
}

export const comandasDaMesa = (mesaId: string) => colecao('comandas', (q) => q.eq('dados->>mesaId', mesaId));
export const chamadosDaMesa = (mesaId: string) => colecao('chamados', (q) => q.eq('dados->>mesaId', mesaId).eq('dados->>atendido', 'false'));

let cache: { em: number; c: CardapioMesa } | null = null;
export async function cardapioMesa(): Promise<CardapioMesa> {
  if (cache && Date.now() - cache.em < 20_000) return cache.c;
  const [catalogos, produtos] = await Promise.all([colecao('catalogos'), colecao('produtos')]);
  cache = { em: Date.now(), c: montarCardapioMesa(catalogos, produtos) };
  return cache.c;
}

export async function gravarChamado(dados: Record<string, unknown>): Promise<string> {
  const id = novoId();
  const agora = Date.now();
  const { error } = await db().from('docs').insert({ colecao: 'chamados', id, dados: { ...dados, atendido: false, criadoEm: agora, atualizadoEm: agora } });
  if (error) throw new Error(error.message);
  return id;
}
