-- DoceGestão Integrações: tabelas do Supabase
-- Cole tudo no SQL Editor > New query e clique em Run. Pode rodar de novo sem problema.

create table if not exists eventos (
  id            bigint generated always as identity primary key,
  origem        text not null check (origem in ('whatsapp','instagram','ifood','keeta','sistema')),
  tipo          text not null,
  ref_externa   text,
  conteudo      jsonb not null default '{}'::jsonb,
  recebido_em   timestamptz not null default now(),
  registrado_em timestamptz
);
-- ref_externa vazia pode repetir; preenchida não (evita aviso duplicado).
do $$ begin
  alter table eventos add constraint eventos_origem_ref unique (origem, ref_externa);
exception when duplicate_object or duplicate_table then null; end $$;
create index if not exists eventos_pendentes on eventos (id) where registrado_em is null;

create table if not exists conversas (
  id                  bigint generated always as identity primary key,
  canal               text not null check (canal in ('whatsapp','instagram')),
  contato             text not null,
  nome                text,
  ultima_msg_cliente  timestamptz,
  atualizado_em       timestamptz not null default now(),
  unique (canal, contato)
);

create table if not exists mensagens (
  id           bigint generated always as identity primary key,
  canal        text not null check (canal in ('whatsapp','instagram')),
  contato      text not null,
  direcao      text not null check (direcao in ('recebida','enviada')),
  texto        text,
  ref_externa  text,
  status       text not null default 'ok',
  conteudo     jsonb not null default '{}'::jsonb,
  criado_em    timestamptz not null default now()
);
do $$ begin
  alter table mensagens add constraint mensagens_canal_ref unique (canal, ref_externa);
exception when duplicate_object or duplicate_table then null; end $$;
create index if not exists mensagens_contato on mensagens (canal, contato, criado_em desc);

create table if not exists pedidos_externos (
  id            bigint generated always as identity primary key,
  origem        text not null check (origem in ('ifood','keeta')),
  id_externo    text not null,
  status        text,
  conteudo      jsonb not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now(),
  unique (origem, id_externo)
);

create table if not exists envios (
  id          bigint generated always as identity primary key,
  tipo        text not null,
  dados       jsonb not null default '{}'::jsonb,
  status      text not null default 'pendente' check (status in ('pendente','enviado','erro')),
  tentativas  int not null default 0,
  erro        text,
  criado_em   timestamptz not null default now(),
  enviado_em  timestamptz
);

-- Ninguém de fora acessa as tabelas: só o servidor, com a Secret key.
alter table eventos          enable row level security;
alter table conversas        enable row level security;
alter table mensagens        enable row level security;
alter table pedidos_externos enable row level security;
alter table envios           enable row level security;

-- O servidor usa a Secret key (papel service_role). Projetos novos do Supabase não liberam tabelas novas sozinhos.
grant usage on schema public to service_role;
grant select, insert, update, delete on table eventos, conversas, mensagens, pedidos_externos, envios to service_role;
grant usage, select on all sequences in schema public to service_role;
