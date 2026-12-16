import { db } from './db.js';
import { env, precisa, GRAPH_VERSION } from './env.js';
import { normalizaTelefone, variantesTelefone } from './telefone.js';

type Canal = 'whatsapp' | 'instagram';

export interface MensagemRecebida {
  canal: Canal;
  contato: string;
  nome?: string;
  texto: string;
  tipo: string;
  ref: string;
  quando: string; // ISO
  destino?: string; // WhatsApp: phone_number_id que recebeu; Instagram: id da conta
  bruto: unknown;
}

export interface StatusMensagem {
  ref: string;
  status: string;
  erro?: string;
}

const TIPOS: Record<string, string> = {
  image: '[imagem]', audio: '[áudio]', video: '[vídeo]', document: '[documento]',
  sticker: '[figurinha]', location: '[localização]', contacts: '[contato]', reaction: '[reação]',
};

function textoWhatsApp(m: any): string {
  if (m?.type === 'text') return m.text?.body ?? '';
  if (m?.type === 'button') return m.button?.text ?? '[botão]';
  if (m?.type === 'interactive') {
    return m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? '[resposta]';
  }
  const legenda = m?.[m?.type]?.caption;
  return [TIPOS[m?.type] ?? `[${m?.type ?? 'mensagem'}]`, legenda].filter(Boolean).join(' ');
}

const iso = (seg: unknown) => {
  const n = Number(seg);
  if (!Number.isFinite(n) || n <= 0) return new Date().toISOString();
  return new Date(n > 1e12 ? n : n * 1000).toISOString();
};

/** Lê um aviso da Meta (WhatsApp ou Instagram) e separa mensagens e status. */
export function lerAvisoMeta(corpo: any): { mensagens: MensagemRecebida[]; status: StatusMensagem[] } {
  const mensagens: MensagemRecebida[] = [];
  const status: StatusMensagem[] = [];
  for (const entry of corpo?.entry ?? []) {
    // WhatsApp
    for (const ch of entry?.changes ?? []) {
      if (ch?.field !== 'messages') continue;
      const v = ch.value ?? {};
      const nomes = new Map<string, string>();
      for (const c of v.contacts ?? []) if (c?.wa_id) nomes.set(c.wa_id, c.profile?.name);
      for (const m of v.messages ?? []) {
        if (!m?.id || !m?.from) continue;
        mensagens.push({
          canal: 'whatsapp', contato: String(m.from), nome: nomes.get(m.from),
          texto: textoWhatsApp(m), tipo: m.type ?? 'text', ref: m.id, quando: iso(m.timestamp), destino: v.metadata?.phone_number_id ? String(v.metadata.phone_number_id) : undefined, bruto: m,
        });
      }
      for (const s of v.statuses ?? []) {
        if (!s?.id) continue;
        status.push({ ref: s.id, status: s.status, erro: s.errors?.[0]?.title ?? s.errors?.[0]?.message });
      }
    }
    // Instagram
    for (const ev of entry?.messaging ?? []) {
      const msg = ev?.message;
      if (!msg?.mid || msg.is_echo || msg.is_deleted) continue;
      const anexos = (msg.attachments ?? []).map((a: any) => TIPOS[a?.type] ?? `[${a?.type ?? 'anexo'}]`);
      mensagens.push({
        canal: 'instagram', contato: String(ev.sender?.id), texto: [msg.text, ...anexos].filter(Boolean).join(' '),
        tipo: msg.text ? 'text' : (msg.attachments?.[0]?.type ?? 'anexo'), ref: msg.mid, quando: iso(ev.timestamp), destino: entry?.id ? String(entry.id) : (ev.recipient?.id ? String(ev.recipient.id) : undefined), bruto: ev,
      });
    }
  }
  return { mensagens, status };
}

/** Grava as mensagens recebidas: conversa, mensagem e um evento para o DoceGestão buscar. */
export async function gravarAvisoMeta(corpo: any): Promise<{ mensagens: number; status: number; lista: MensagemRecebida[] }> {
  const { mensagens, status } = lerAvisoMeta(corpo);
  const b = db();
  for (const m of mensagens) {
    const conv: Record<string, unknown> = {
      canal: m.canal, contato: m.contato, ultima_msg_cliente: m.quando, atualizado_em: new Date().toISOString(),
    };
    if (m.nome) conv.nome = m.nome;
    let r = await b.from('conversas').upsert(conv, { onConflict: 'canal,contato' });
    if (r.error) throw new Error('conversas: ' + r.error.message);
    r = await b.from('mensagens').upsert({
      canal: m.canal, contato: m.contato, direcao: 'recebida', texto: m.texto, ref_externa: m.ref,
      conteudo: m.bruto as object, criado_em: m.quando,
    }, { onConflict: 'canal,ref_externa', ignoreDuplicates: true });
    if (r.error) throw new Error('mensagens: ' + r.error.message);
    r = await b.from('eventos').upsert({
      origem: m.canal, tipo: 'mensagem', ref_externa: m.ref,
      conteudo: { contato: m.contato, nome: m.nome ?? null, texto: m.texto, tipo: m.tipo, quando: m.quando },
    }, { onConflict: 'origem,ref_externa', ignoreDuplicates: true });
    if (r.error) throw new Error('eventos: ' + r.error.message);
  }
  for (const s of status) {
    const r = await b.from('mensagens').update({ status: s.erro ? `erro: ${s.erro}` : s.status }).eq('ref_externa', s.ref);
    if (r.error) throw new Error('status: ' + r.error.message);
  }
  return { mensagens: mensagens.length, status: status.length, lista: mensagens };
}

/** Diz se o cliente escreveu nas últimas 24 horas (janela para texto livre). */
export async function janelaAberta(canal: Canal, contatos: string[]): Promise<{ aberta: boolean; contato?: string }> {
  const r = await db().from('conversas').select('contato, ultima_msg_cliente').eq('canal', canal).in('contato', contatos);
  if (r.error) throw new Error(r.error.message);
  const limite = Date.now() - 24 * 3600 * 1000;
  const achou = (r.data ?? []).find((c) => c.ultima_msg_cliente && Date.parse(c.ultima_msg_cliente) > limite);
  return achou ? { aberta: true, contato: achou.contato } : { aberta: false, contato: r.data?.[0]?.contato };
}

async function postJson(url: string, token: string, corpo: unknown) {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });
  const json: any = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const e = json?.error;
    throw new Error(`A Meta recusou (${resp.status}): ${e?.error_user_msg ?? e?.message ?? 'erro desconhecido'}`);
  }
  return json;
}

async function gravarEnviada(canal: Canal, contato: string, texto: string, ref: string | undefined, conteudo: object) {
  const r = await db().from('mensagens').insert({ canal, contato, direcao: 'enviada', texto, ref_externa: ref ?? null, status: 'enviada', conteudo });
  if (r.error) throw new Error('mensagens: ' + r.error.message);
}

export interface EnvioWhatsApp {
  telefone: string;
  texto?: string;
  modelo?: string;
  idioma?: string;
  variaveis?: string[];
}

export async function enviarWhatsApp(e: EnvioWhatsApp) {
  const token = precisa('WHATSAPP_TOKEN');
  const phoneId = precisa('WHATSAPP_PHONE_ID');
  const variantes = variantesTelefone(e.telefone);
  if (!variantes[0] || variantes[0].length < 12) throw new Error('Telefone inválido. Use DDD + número.');
  let corpo: any;
  let resumo: string;
  let para = variantes[0];
  if (e.modelo) {
    corpo = {
      messaging_product: 'whatsapp', to: para, type: 'template',
      template: {
        name: e.modelo, language: { code: e.idioma ?? 'pt_BR' },
        ...(e.variaveis?.length ? { components: [{ type: 'body', parameters: e.variaveis.map((t) => ({ type: 'text', text: t })) }] } : {}),
      },
    };
    resumo = `[modelo ${e.modelo}] ${(e.variaveis ?? []).join(' | ')}`.trim();
  } else if (e.texto) {
    const j = await janelaAberta('whatsapp', variantes);
    if (!j.aberta) {
      throw new Error('O cliente não escreveu nas últimas 24 horas. Pela regra da Meta, só dá para enviar um modelo aprovado.');
    }
    if (j.contato) para = j.contato;
    corpo = { messaging_product: 'whatsapp', to: para, type: 'text', text: { body: e.texto, preview_url: false } };
    resumo = e.texto;
  } else {
    throw new Error('Informe o texto ou o nome do modelo.');
  }
  const r = await postJson(`https://graph.facebook.com/${GRAPH_VERSION()}/${phoneId}/messages`, token, corpo);
  const ref = r?.messages?.[0]?.id as string | undefined;
  await gravarEnviada('whatsapp', para, resumo, ref, corpo);
  return { enviado: true, para, id: ref };
}

export async function enviarInstagram(destinatario: string, texto: string) {
  const token = precisa('INSTAGRAM_TOKEN');
  const conta = precisa('INSTAGRAM_ACCOUNT_ID');
  const j = await janelaAberta('instagram', [destinatario]);
  if (!j.aberta) throw new Error('No Instagram só dá para responder até 24 horas depois da última mensagem do cliente.');
  const corpo = { recipient: { id: destinatario }, message: { text: texto } };
  let r: any;
  try { r = await postJson(`https://graph.instagram.com/${GRAPH_VERSION()}/${conta}/messages`, token, corpo); }
  catch { r = await postJson(`https://graph.facebook.com/${GRAPH_VERSION()}/${conta}/messages`, token, corpo); } // token do login unificado
  const ref = (r?.message_id ?? r?.id) as string | undefined;
  await gravarEnviada('instagram', destinatario, texto, ref, corpo);
  return { enviado: true, para: destinatario, id: ref };
}

export const metaConfigurada = () => !!env('META_APP_SECRET');
export { normalizaTelefone };
