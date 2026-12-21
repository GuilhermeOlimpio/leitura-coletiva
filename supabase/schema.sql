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

-- ============================================================
--  Parte 2: várias leituras, progresso, tags e relações entre tags
--  (pode rodar o arquivo inteiro de novo: nada do que já existe é apagado)
-- ============================================================

-- Função genérica: quem cria é sempre quem está logado
create or replace function public.lc_preencher_criador() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.criado_por := auth.uid();
  if tg_table_name = 'anotacao_tags' then
    select a.livro_id into new.livro_id from public.anotacoes a where a.id = new.anotacao_id;
  end if;
  return new;
end $$;

-- Leituras (livros) disponíveis na aba lateral
create table if not exists public.leituras (
  id          text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  titulo      text not null check (length(titulo) between 1 and 200),
  autor       text not null default '',
  pdf         text not null,
  criado_por  uuid references auth.users (id) on delete set null,
  criado_em   timestamptz not null default now()
);
drop trigger if exists lc_criador on public.leituras;
create trigger lc_criador before insert on public.leituras for each row execute function public.lc_preencher_criador();

-- Até onde cada pessoa leu cada livro
create table if not exists public.progresso (
  usuario_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  livro_id      text not null,
  usuario_nome  text not null default '',
  pagina_atual  int not null default 1,
  pagina_max    int not null default 1,
  total         int not null default 0,
  atualizado_em timestamptz not null default now(),
  primary key (usuario_id, livro_id)
);
create or replace function public.lc_progresso() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.usuario_id := auth.uid();
  select coalesce(nullif(u.raw_user_meta_data ->> 'display_name', ''), split_part(u.email, '@', 1))
    into new.usuario_nome from auth.users u where u.id = auth.uid();
  new.atualizado_em := now();
  if tg_op = 'UPDATE' then new.pagina_max := greatest(old.pagina_max, new.pagina_max); end if;
  return new;
end $$;
drop trigger if exists lc_progresso on public.progresso;
create trigger lc_progresso before insert or update on public.progresso for each row execute function public.lc_progresso();

-- Tags compartilhadas (cada leitura tem as suas)
create table if not exists public.tags (
  id          uuid primary key default gen_random_uuid(),
  livro_id    text not null,
  nome        text not null check (length(nome) between 1 and 60),
  criado_por  uuid references auth.users (id) on delete set null,
  criado_em   timestamptz not null default now()
);
create unique index if not exists tags_nome_unico on public.tags (livro_id, lower(nome));
drop trigger if exists lc_criador on public.tags;
create trigger lc_criador before insert on public.tags for each row execute function public.lc_preencher_criador();

-- Quais tags estão em quais notas
create table if not exists public.anotacao_tags (
  anotacao_id uuid not null references public.anotacoes (id) on delete cascade,
  tag_id      uuid not null references public.tags (id) on delete cascade,
  livro_id    text not null default '',
  criado_por  uuid references auth.users (id) on delete set null,
  criado_em   timestamptz not null default now(),
  primary key (anotacao_id, tag_id)
);
drop trigger if exists lc_criador on public.anotacao_tags;
create trigger lc_criador before insert on public.anotacao_tags for each row execute function public.lc_preencher_criador();

-- Relações entre tags ("contrapõe-se a", "é exemplo de"...)
create table if not exists public.tag_relacoes (
  id          uuid primary key default gen_random_uuid(),
  livro_id    text not null,
  origem      uuid not null references public.tags (id) on delete cascade,
  destino     uuid not null references public.tags (id) on delete cascade,
  tipo        text not null default 'relaciona-se com' check (length(tipo) between 1 and 60),
  criado_por  uuid references auth.users (id) on delete set null,
  criado_em   timestamptz not null default now(),
  check (origem <> destino),
  unique (origem, destino, tipo)
);
drop trigger if exists lc_criador on public.tag_relacoes;
create trigger lc_criador before insert on public.tag_relacoes for each row execute function public.lc_preencher_criador();

-- Permissões
grant select, insert, update, delete on public.leituras, public.progresso, public.tags,
  public.anotacao_tags, public.tag_relacoes to authenticated;
alter table public.leituras enable row level security;
alter table public.progresso enable row level security;
alter table public.tags enable row level security;
alter table public.anotacao_tags enable row level security;
alter table public.tag_relacoes enable row level security;

drop policy if exists "ler" on public.leituras;
drop policy if exists "criar" on public.leituras;
drop policy if exists "editar proprias" on public.leituras;
drop policy if exists "apagar proprias" on public.leituras;
create policy "ler" on public.leituras for select to authenticated using (true);
create policy "criar" on public.leituras for insert to authenticated with check (criado_por = auth.uid());
create policy "editar proprias" on public.leituras for update to authenticated using (criado_por = auth.uid());
create policy "apagar proprias" on public.leituras for delete to authenticated using (criado_por = auth.uid());

drop policy if exists "ler" on public.progresso;
drop policy if exists "gravar o proprio" on public.progresso;
drop policy if exists "atualizar o proprio" on public.progresso;
create policy "ler" on public.progresso for select to authenticated using (true);
create policy "gravar o proprio" on public.progresso for insert to authenticated with check (usuario_id = auth.uid());
create policy "atualizar o proprio" on public.progresso for update to authenticated
  using (usuario_id = auth.uid()) with check (usuario_id = auth.uid());

drop policy if exists "ler" on public.tags;
drop policy if exists "criar" on public.tags;
drop policy if exists "renomear proprias" on public.tags;
drop policy if exists "apagar proprias" on public.tags;
create policy "ler" on public.tags for select to authenticated using (true);
create policy "criar" on public.tags for insert to authenticated with check (criado_por = auth.uid());
create policy "renomear proprias" on public.tags for update to authenticated using (criado_por = auth.uid());
create policy "apagar proprias" on public.tags for delete to authenticated using (criado_por = auth.uid());

drop policy if exists "ler" on public.anotacao_tags;
drop policy if exists "marcar" on public.anotacao_tags;
drop policy if exists "desmarcar" on public.anotacao_tags;
create policy "ler" on public.anotacao_tags for select to authenticated using (true);
create policy "marcar" on public.anotacao_tags for insert to authenticated with check (criado_por = auth.uid());
-- tira a tag quem a colocou ou o dono da nota
create policy "desmarcar" on public.anotacao_tags for delete to authenticated using (
  criado_por = auth.uid() or exists (select 1 from public.anotacoes a where a.id = anotacao_id and a.autor_id = auth.uid()));

drop policy if exists "ler" on public.tag_relacoes;
drop policy if exists "criar" on public.tag_relacoes;
drop policy if exists "apagar proprias" on public.tag_relacoes;
create policy "ler" on public.tag_relacoes for select to authenticated using (true);
create policy "criar" on public.tag_relacoes for insert to authenticated with check (criado_por = auth.uid());
create policy "apagar proprias" on public.tag_relacoes for delete to authenticated using (criado_por = auth.uid());

-- Tempo real
do $$ declare t text; begin
  foreach t in array array['progresso', 'tags', 'anotacao_tags', 'tag_relacoes', 'leituras'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; end;
  end loop;
end $$;

-- Quem fez login pode enviar PDFs de novas leituras para o bucket "livros"
drop policy if exists "enviar livros logado" on storage.objects;
create policy "enviar livros logado" on storage.objects for insert to authenticated with check (bucket_id = 'livros');
