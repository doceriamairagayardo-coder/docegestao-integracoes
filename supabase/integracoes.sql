-- DoceGestão: contas do iFood e da Keeta (rode depois de gestao.sql). Pode rodar de novo sem problema.
-- As chaves (client secret) ficam aqui, longe da tabela docs: só a dona grava, ninguém lê pelo navegador.
-- Só o servidor da Vercel (chave secreta) lê as chaves para falar com as plataformas.

create table if not exists integracoes_contas (
  id              text primary key,
  plataforma      text not null check (plataforma in ('ifood', 'keeta')),
  nome            text not null default '',
  ativo           boolean not null default true,
  merchant_id     text not null default '',   -- iFood: ID da loja (merchantId). Keeta: ID da loja usado no cadastro (merchantId)
  loja_plataforma text not null default '',   -- Keeta: keetaMerchantId (opcional, só informativo)
  client_id       text not null default '',
  client_secret   text not null default '',
  confirmar_auto  boolean not null default true,  -- aceita o pedido sozinho assim que chega
  avisar_saida    boolean not null default true,  -- avisa a plataforma quando o entregador da loja pega o pedido
  url_base        text not null default '',
  rotas           jsonb not null default '{}'::jsonb, -- caminhos avançados (vazio = padrão da plataforma)
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now()
);

create table if not exists integracoes_estado (
  conta_id      text primary key references integracoes_contas (id) on delete cascade,
  token         text,
  token_expira  timestamptz,
  ultima_sync   timestamptz,
  ultimo_ok     timestamptz,
  ultimo_erro   text,
  pedidos       integer not null default 0,
  eventos       integer not null default 0,
  atualizado_em timestamptz not null default now()
);

-- WhatsApp e Instagram (2026-12-15): mesma tabela. merchant_id = ID do número (WhatsApp) ou da conta (Instagram),
-- client_secret = token de acesso, app_secret = chave secreta do app da Meta, verify_token = senha de verificação do webhook,
-- confirmar_auto = criar cliente e orçamento sozinho.
alter table integracoes_contas drop constraint if exists integracoes_contas_plataforma_check;
alter table integracoes_contas add constraint integracoes_contas_plataforma_check check (plataforma in ('ifood', 'keeta', 'whatsapp', 'instagram'));
alter table integracoes_contas add column if not exists app_secret text not null default '';
alter table integracoes_contas add column if not exists verify_token text not null default '';

alter table integracoes_contas enable row level security;
alter table integracoes_estado enable row level security;

drop policy if exists integ_contas_dona on integracoes_contas;
create policy integ_contas_dona on integracoes_contas for all to authenticated
  using ((select eh_dono())) with check ((select eh_dono()));
drop policy if exists integ_estado_dona on integracoes_estado;
create policy integ_estado_dona on integracoes_estado for select to authenticated using ((select eh_dono()));

-- Navegador (só a dona, pelas regras acima): lê tudo menos a chave; grava a chave mas não consegue lê-la de volta.
revoke all on table integracoes_contas, integracoes_estado from anon, authenticated;
grant select (id, plataforma, nome, ativo, merchant_id, loja_plataforma, client_id, confirmar_auto, avisar_saida, url_base, rotas, verify_token, criado_em, atualizado_em)
  on table integracoes_contas to authenticated;
grant insert, update, delete on table integracoes_contas to authenticated;
grant select (conta_id, token_expira, ultima_sync, ultimo_ok, ultimo_erro, pedidos, eventos, atualizado_em)
  on table integracoes_estado to authenticated;

-- Servidor da Vercel.
grant usage on schema public to service_role;
grant select, insert, update, delete on table integracoes_contas, integracoes_estado to service_role;
grant select, insert, update on table docs to service_role;
grant select on table usuarios to service_role;  -- o servidor confere se quem pediu é a dona

-- Faz o Supabase enxergar as tabelas novas na hora.
notify pgrst, 'reload schema';
