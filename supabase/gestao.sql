-- DoceGestão: banco principal do sistema (rode depois de tabelas.sql).
-- Cole tudo no SQL Editor > New query e clique em Run. Pode rodar de novo sem problema.

-- Todos os registros do sistema (clientes, produtos, pedidos...), um por linha.
create table if not exists docs (
  colecao       text not null,
  id            text not null,
  dados         jsonb not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now(),
  primary key (colecao, id)
);

-- Pessoas que entram no sistema. A primeira conta criada vira a dona.
create table if not exists usuarios (
  id        uuid primary key references auth.users (id) on delete cascade,
  email     text,
  nome      text,
  dono      boolean not null default false,
  criado_em timestamptz not null default now()
);

create or replace function public.novo_usuario() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.usuarios (id, email, nome, dono)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'nome', split_part(new.email, '@', 1)),
          not exists (select 1 from public.usuarios))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists ao_criar_usuario on auth.users;
create trigger ao_criar_usuario after insert on auth.users
  for each row execute function public.novo_usuario();

create or replace function public.eh_dono() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select dono from usuarios where id = auth.uid()), false)
$$;

create or replace function public.tem_acesso() returns boolean
language sql stable security definer set search_path = public as $$
  select eh_dono() or exists (
    select 1 from docs
    where colecao = 'acessos' and id = auth.uid()::text
      and coalesce((dados->>'ativo')::boolean, true)
      and coalesce(dados->>'perfil', '') <> ''
  )
$$;

create or replace function public.tocar_docs() returns trigger language plpgsql as $$
begin new.atualizado_em := now(); return new; end $$;
drop trigger if exists docs_tocar on docs;
create trigger docs_tocar before insert or update on docs for each row execute function public.tocar_docs();

alter table docs enable row level security;
alter table usuarios enable row level security;

drop policy if exists docs_ler on docs;
create policy docs_ler on docs for select to authenticated using (
  (select tem_acesso())
  or colecao = 'config'
  or (colecao in ('acessos', 'solicitacoes') and id = (select auth.uid())::text)
);

drop policy if exists docs_criar on docs;
create policy docs_criar on docs for insert to authenticated with check (
  case colecao
    when 'acessos' then (select eh_dono())
    when 'solicitacoes' then (select eh_dono()) or id = (select auth.uid())::text
    else (select tem_acesso())
  end
);

drop policy if exists docs_mudar on docs;
create policy docs_mudar on docs for update to authenticated using (
  case colecao
    when 'acessos' then (select eh_dono())
    when 'solicitacoes' then (select eh_dono()) or id = (select auth.uid())::text
    else (select tem_acesso())
  end
) with check (
  case colecao
    when 'acessos' then (select eh_dono())
    when 'solicitacoes' then (select eh_dono()) or id = (select auth.uid())::text
    else (select tem_acesso())
  end
);

drop policy if exists docs_apagar on docs;
create policy docs_apagar on docs for delete to authenticated using (
  case colecao
    when 'acessos' then (select eh_dono())
    when 'solicitacoes' then (select eh_dono()) or id = (select auth.uid())::text
    else (select tem_acesso())
  end
);

drop policy if exists usuarios_ler on usuarios;
create policy usuarios_ler on usuarios for select to authenticated using (
  id = (select auth.uid()) or (select tem_acesso())
);
drop policy if exists usuarios_nome on usuarios;
create policy usuarios_nome on usuarios for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()) and dono = (select eh_dono()));

-- Permissões da API (projetos novos do Supabase não liberam tabelas novas sozinhos).
-- Quem pode ver o quê continua decidido pelas regras acima.
grant usage on schema public to authenticated;
grant select, insert, update, delete on table docs to authenticated;
grant select, update on table usuarios to authenticated;
grant execute on function public.eh_dono(), public.tem_acesso() to authenticated;
revoke all on table docs, usuarios from anon;
-- O servidor da Vercel (chave secreta) lê o cardápio e grava os pedidos do delivery.
-- O site do delivery nunca fala direto com o banco: anon continua sem acesso.
grant usage on schema public to service_role;
grant select, insert, update on table docs to service_role;

-- Atualização ao vivo entre os aparelhos.
do $$ begin
  alter publication supabase_realtime add table docs;
exception when duplicate_object then null; when undefined_object then null; end $$;
