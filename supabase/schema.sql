-- ============================================================
--  Leitura Coletiva: banco de dados no Supabase
--  Cole tudo isto em: Supabase → SQL Editor → New query → Run
--  Pode rodar de novo sem problema (o script é idempotente).
-- ============================================================

-- Grifos / sublinhados (cada um com o comentário de quem marcou)
create table if not exists public.anotacoes (
  id          uuid primary key default gen_random_uuid(),
  livro_id    text not null,
  pagina      int  not null check (pagina > 0),
  retangulos  jsonb not null,              -- posições na página (0 a 1)
  trecho      text not null default '',    -- texto marcado
  cor         text not null default 'amarelo',
  estilo      text not null default 'grifo' check (estilo in ('grifo', 'sublinhado')),
  nota        text not null default '' check (length(nota) <= 10000),
  autor_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  autor_nome  text not null default '',
  criado_em   timestamptz not null default now(),
  editado_em  timestamptz
);
create index if not exists anotacoes_livro_idx on public.anotacoes (livro_id, pagina);

-- Respostas aos comentários
create table if not exists public.respostas (
  id           uuid primary key default gen_random_uuid(),
  anotacao_id  uuid not null references public.anotacoes (id) on delete cascade,
  livro_id     text not null default '',
  texto        text not null check (length(texto) between 1 and 10000),
  autor_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  autor_nome   text not null default '',
  criado_em    timestamptz not null default now()
);
create index if not exists respostas_anotacao_idx on public.respostas (anotacao_id);

-- O autor é sempre quem está logado, e o nome vem do cadastro (ninguém assina por outra pessoa).
create or replace function public.lc_preencher_autor() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.autor_id := auth.uid();
  select coalesce(nullif(u.raw_user_meta_data ->> 'display_name', ''), split_part(u.email, '@', 1))
    into new.autor_nome from auth.users u where u.id = auth.uid();
  new.criado_em := now();
  if tg_table_name = 'respostas' then
    select a.livro_id into new.livro_id from public.anotacoes a where a.id = new.anotacao_id;
  end if;
  return new;
end $$;

-- Na edição, autor, livro, página e posição não mudam.
create or replace function public.lc_proteger_edicao() returns trigger
language plpgsql as $$
begin
  new.autor_id := old.autor_id;
  new.autor_nome := old.autor_nome;
  new.livro_id := old.livro_id;
  new.pagina := old.pagina;
  new.retangulos := old.retangulos;
  new.trecho := old.trecho;
  new.criado_em := old.criado_em;
  if new.nota is distinct from old.nota and old.nota <> '' then new.editado_em := now(); end if;
  return new;
end $$;

drop trigger if exists lc_autor on public.anotacoes;
create trigger lc_autor before insert on public.anotacoes for each row execute function public.lc_preencher_autor();
drop trigger if exists lc_autor on public.respostas;
create trigger lc_autor before insert on public.respostas for each row execute function public.lc_preencher_autor();
drop trigger if exists lc_edicao on public.anotacoes;
create trigger lc_edicao before update on public.anotacoes for each row execute function public.lc_proteger_edicao();

-- Permissões de acesso pela API (projetos novos do Supabase não concedem isso sozinhos).
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.anotacoes to authenticated;
grant select, insert, delete on public.respostas to authenticated;

-- Segurança: só quem fez login lê; cada pessoa só altera ou apaga o que é seu.
alter table public.anotacoes enable row level security;
alter table public.respostas enable row level security;

drop policy if exists "ler anotacoes" on public.anotacoes;
drop policy if exists "criar anotacoes" on public.anotacoes;
drop policy if exists "editar proprias anotacoes" on public.anotacoes;
drop policy if exists "apagar proprias anotacoes" on public.anotacoes;
create policy "ler anotacoes" on public.anotacoes for select to authenticated using (true);
create policy "criar anotacoes" on public.anotacoes for insert to authenticated with check (autor_id = auth.uid());
create policy "editar proprias anotacoes" on public.anotacoes for update to authenticated
  using (autor_id = auth.uid()) with check (autor_id = auth.uid());
create policy "apagar proprias anotacoes" on public.anotacoes for delete to authenticated using (autor_id = auth.uid());

drop policy if exists "ler respostas" on public.respostas;
drop policy if exists "criar respostas" on public.respostas;
drop policy if exists "apagar proprias respostas" on public.respostas;
create policy "ler respostas" on public.respostas for select to authenticated using (true);
create policy "criar respostas" on public.respostas for insert to authenticated with check (autor_id = auth.uid());
create policy "apagar proprias respostas" on public.respostas for delete to authenticated using (autor_id = auth.uid());

-- Atualização em tempo real (as notas dos outros aparecem sem recarregar a página)
do $$ begin
  begin alter publication supabase_realtime add table public.anotacoes; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.respostas; exception when duplicate_object then null; end;
end $$;
alter table public.anotacoes replica identity full;
alter table public.respostas replica identity full;

-- (Opcional) PDF privado: bucket "livros" que só usuários logados conseguem ler.
insert into storage.buckets (id, name, public) values ('livros', 'livros', false) on conflict (id) do nothing;
drop policy if exists "ler livros logado" on storage.objects;
create policy "ler livros logado" on storage.objects for select to authenticated using (bucket_id = 'livros');
