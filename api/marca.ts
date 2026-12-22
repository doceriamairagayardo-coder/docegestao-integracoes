import { db } from '../lib/db.js';
import { versao } from '../lib/delivery.js';
import { respostaOrcamento } from '../lib/orcamento-pdf.js';

// Marca da empresa (Minha empresa) para telas que aparecem antes do login: nome, razão social,
// cor e logo. Só dados que já são públicos no cardápio do Delivery.
export async function GET(req: Request): Promise<Response> {
  const orc = new URL(req.url).searchParams.get('orc');
  if (orc !== null) return respostaOrcamento(orc);
  if (new URL(req.url).searchParams.get('foto') === 'login') return fotoLogin();
  try {
    const [{ data, error }, lg] = await Promise.all([
      db().from('docs').select('dados').eq('colecao', 'config').eq('id', 'empresa').maybeSingle(),
      db().from('docs').select('dados').eq('colecao', 'config').eq('id', 'login').maybeSingle(),
    ]);
    if (error) throw new Error(error.message);
    const l = (lg.data?.dados ?? {}) as Record<string, any>;
    const img = typeof l.img === 'string' && l.img.startsWith('data:image/') ? l.img : '';
    const e = (data?.dados ?? {}) as Record<string, any>;
    const txt = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
    const logo = typeof e.logo === 'string' && e.logo.startsWith('data:image/') ? e.logo : '';
    return Response.json({
      nome: txt(e.nome, 80),
      razao: txt(e.razao, 120),
      cor: /^#[0-9a-f]{6}$/i.test(String(e.cor || '')) ? e.cor : '',
      logo: logo ? '/api/delivery/foto?logo=1&v=' + versao(logo) : '',
      login: img ? '/api/marca?foto=login&v=' + versao(img) : '',
      loginFrase: txt(l.frase, 90),
    }, { headers: { 'Cache-Control': 'public, max-age=60, s-maxage=300' } });
  } catch (x) {
    console.error('marca', x);
    return Response.json({}, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  }
}

// Imagem da tela de login (Minha empresa > Marca), guardada em config/login como data:image/...
async function fotoLogin(): Promise<Response> {
  try {
    const { data } = await db().from('docs').select('dados').eq('colecao', 'config').eq('id', 'login').maybeSingle();
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(String((data?.dados as any)?.img ?? ''));
    if (!m) return new Response('Sem imagem.', { status: 404, headers: { 'Cache-Control': 'public, max-age=60' } });
    return new Response(Buffer.from(m[2], 'base64'), {
      headers: { 'Content-Type': m[1], 'Cache-Control': 'public, max-age=86400, s-maxage=604800, immutable', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (e) {
    console.error('marca login', e);
    return new Response('Erro.', { status: 500 });
  }
}

/* ---------- PDF próprio dos catálogos (Catálogos > Editar) ----------
   Os PDFs (Canva etc.) passam de 20 MB, grandes demais para o banco e para o limite de 4,5 MB da Vercel.
   Por isso ficam no Storage do Supabase, bucket público 'catalogos' (o catálogo é feito para o cliente ver):
   aqui só se cria o bucket (se faltar) e um endereço assinado de envio; o navegador manda o arquivo direto
   para o Supabase. POST /api/marca {acao:'catalogo-pdf', catalogo, nome} | {acao:'catalogo-pdf-apagar', path} */
const BUCKET = 'catalogos';

async function podeEditar(req: Request): Promise<boolean> {
  const tk = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!tk) return false;
  const { data } = await db().auth.getUser(tk);
  const id = data?.user?.id;
  if (!id) return false;
  const { data: u } = await db().from('usuarios').select('dono').eq('id', id).maybeSingle();
  if (u?.dono) return true;
  const { data: a } = await db().from('docs').select('dados').eq('colecao', 'acessos').eq('id', id).maybeSingle();
  const d = (a?.dados ?? {}) as Record<string, any>;
  if (d.ativo === false || !d.perfil || d.perfil === 'entregador') return false;
  if (d.perfil === 'admin') return true;
  const { data: e } = await db().from('docs').select('dados').eq('colecao', 'config').eq('id', 'empresa').maybeSingle();
  const telas = (e?.dados as any)?.perfis?.[d.perfil];
  return Array.isArray(telas) && telas.includes('catalogos');
}

async function garanteBucket(): Promise<void> {
  const { error } = await db().storage.getBucket(BUCKET);
  if (!error) return;
  const r = await db().storage.createBucket(BUCKET, { public: true, fileSizeLimit: '50MB', allowedMimeTypes: ['application/pdf'] });
  if (r.error && !/already exists/i.test(r.error.message)) throw new Error(r.error.message);
}

export const caminhoPdf = (catalogo: string, nome: string, agora = Date.now()): string => {
  const cat = String(catalogo).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60) || 'catalogo';
  const base = String(nome).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\.pdf$/i, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'catalogo';
  return `${cat}/${agora.toString(36)}-${base}.pdf`;
};

export async function POST(req: Request): Promise<Response> {
  try {
    if (!(await podeEditar(req))) return Response.json({ erro: 'Seu acesso não permite mudar catálogos. Entre de novo se for o caso.' }, { status: 401 });
    const b: any = await req.json().catch(() => ({}));
    if (b.acao === 'catalogo-pdf') {
      await garanteBucket();
      const path = caminhoPdf(b.catalogo, b.nome);
      const { data, error } = await db().storage.from(BUCKET).createSignedUploadUrl(path);
      if (error || !data) throw new Error(error?.message || 'Não foi possível preparar o envio.');
      const url = db().storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
      return Response.json({ ok: true, path, token: data.token, url });
    }
    if (b.acao === 'catalogo-pdf-apagar') {
      const path = String(b.path || '');
      if (!/^[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.pdf$/.test(path)) return Response.json({ erro: 'Arquivo inválido.' }, { status: 400 });
      const { error } = await db().storage.from(BUCKET).remove([path]);
      if (error) throw new Error(error.message);
      return Response.json({ ok: true });
    }
    return Response.json({ erro: 'Ação desconhecida.' }, { status: 400 });
  } catch (e: any) {
    console.error('marca catalogo-pdf', e);
    return Response.json({ erro: e?.message || 'Erro ao guardar o PDF.' }, { status: 500 });
  }
}
