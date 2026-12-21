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

-- ============================================================
--  Parte 3: grupos (cada grupo vê só as suas leituras e notas)
--  Uma leitura sem grupo continua aberta a todos que fizerem login.
-- ============================================================

create or replace function public.lc_gerar_codigo() returns text
language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '')
  from generate_series(1, 8)
$$;

create table if not exists public.grupos (
  id          uuid primary key default gen_random_uuid(),
  nome        text not null check (length(nome) between 1 and 80),
  codigo      text not null unique default public.lc_gerar_codigo(),
  criado_por  uuid references auth.users (id) on delete set null,
  criado_em   timestamptz not null default now()
);

create table if not exists public.membros (
  grupo_id    uuid not null references public.grupos (id) on delete cascade,
  usuario_id  uuid not null references auth.users (id) on delete cascade,
  nome        text not null default '',
  papel       text not null default 'membro' check (papel in ('admin', 'membro')),
  entrou_em   timestamptz not null default now(),
  primary key (grupo_id, usuario_id)
);
create index if not exists membros_usuario_idx on public.membros (usuario_id);

alter table public.leituras add column if not exists grupo_id uuid references public.grupos (id) on delete restrict;

-- Funções de permissão (security definer para não cair em recursão nas políticas)
create or replace function public.lc_membro(g uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from membros m where m.grupo_id = g and m.usuario_id = auth.uid())
$$;
create or replace function public.lc_admin(g uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from membros m where m.grupo_id = g and m.usuario_id = auth.uid() and m.papel = 'admin')
$$;
-- Pode ver um livro quem é do grupo dele (ou qualquer pessoa logada, se o livro não tem grupo)
create or replace function public.lc_pode_ver(livro text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (
    select 1 from leituras l
    where l.id = livro and l.grupo_id is not null
      and not exists (select 1 from membros m where m.grupo_id = l.grupo_id and m.usuario_id = auth.uid())
  )
$$;
-- Mesma regra para o PDF no Storage
create or replace function public.lc_pode_ler_pdf(arquivo text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (
    select 1 from leituras l
    where l.pdf = 'storage:livros/' || arquivo and l.grupo_id is not null
      and not exists (select 1 from membros m where m.grupo_id = l.grupo_id and m.usuario_id = auth.uid())
  )
$$;
-- Quais leituras estão em algum grupo (para o site esconder o livro do config.js de quem não é do grupo)
create or replace function public.lc_livros_em_grupo() returns setof text
language sql stable security definer set search_path = public as $$
  select id from leituras where grupo_id is not null
$$;

-- Um livro que outras pessoas já anotaram não pode ser "tomado" por um grupo pelo site
-- (para pôr num grupo o livro do config.js, veja o comando no README)
create or replace function public.lc_livro_livre(livro text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from anotacoes a where a.livro_id = livro and a.autor_id <> auth.uid())
     and not exists (select 1 from progresso p where p.livro_id = livro and p.usuario_id <> auth.uid())
$$;

-- Quem cria o grupo vira administrador dele
create or replace function public.lc_novo_grupo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.criado_por := auth.uid();
    new.criado_em := now();
  end if;
  return new;
end $$;
create or replace function public.lc_grupo_criado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into membros (grupo_id, usuario_id, nome, papel)
  select new.id, u.id, coalesce(nullif(u.raw_user_meta_data ->> 'display_name', ''), split_part(u.email, '@', 1)), 'admin'
  from auth.users u where u.id = new.criado_por
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists lc_novo_grupo on public.grupos;
create trigger lc_novo_grupo before insert on public.grupos for each row execute function public.lc_novo_grupo();
drop trigger if exists lc_grupo_criado on public.grupos;
create trigger lc_grupo_criado after insert on public.grupos for each row execute function public.lc_grupo_criado();

-- Criar grupo (devolve o grupo já com o código do convite)
create or replace function public.lc_criar_grupo(p_nome text) returns json
language plpgsql security definer set search_path = public as $$
declare g grupos;
begin
  if auth.uid() is null then raise exception 'Faça login primeiro.'; end if;
  insert into grupos (nome) values (trim(p_nome)) returning * into g;
  return json_build_object('id', g.id, 'nome', g.nome, 'codigo', g.codigo);
end $$;

-- Entrar num grupo com o código do convite
create or replace function public.lc_entrar_no_grupo(p_codigo text) returns json
language plpgsql security definer set search_path = public as $$
declare g grupos;
begin
  if auth.uid() is null then raise exception 'Faça login primeiro.'; end if;
  select * into g from grupos where codigo = upper(trim(p_codigo));
  if g.id is null then raise exception 'Código de convite inválido.'; end if;
  insert into membros (grupo_id, usuario_id, nome)
  select g.id, u.id, coalesce(nullif(u.raw_user_meta_data ->> 'display_name', ''), split_part(u.email, '@', 1))
  from auth.users u where u.id = auth.uid()
  on conflict do nothing;
  return json_build_object('id', g.id, 'nome', g.nome);
end $$;

grant select, insert, update on public.grupos to authenticated;
grant select, update, delete on public.membros to authenticated;
grant execute on function public.lc_entrar_no_grupo(text), public.lc_criar_grupo(text), public.lc_livros_em_grupo() to authenticated;
alter table public.grupos enable row level security;
alter table public.membros enable row level security;

drop policy if exists "ler" on public.grupos;
drop policy if exists "criar" on public.grupos;
drop policy if exists "editar" on public.grupos;
create policy "ler" on public.grupos for select to authenticated using (public.lc_membro(id));
create policy "criar" on public.grupos for insert to authenticated with check (auth.uid() is not null);
create policy "editar" on public.grupos for update to authenticated using (public.lc_admin(id));

drop policy if exists "ler" on public.membros;
drop policy if exists "mudar papel" on public.membros;
drop policy if exists "sair ou remover" on public.membros;
create policy "ler" on public.membros for select to authenticated using (public.lc_membro(grupo_id));
create policy "mudar papel" on public.membros for update to authenticated using (public.lc_admin(grupo_id));
create policy "sair ou remover" on public.membros for delete to authenticated
  using (usuario_id = auth.uid() or public.lc_admin(grupo_id));

-- Leituras: cada grupo vê as suas; quem é admin do grupo também pode mudar ou tirar leituras dele
drop policy if exists "ler" on public.leituras;
drop policy if exists "criar" on public.leituras;
drop policy if exists "editar proprias" on public.leituras;
drop policy if exists "apagar proprias" on public.leituras;
create policy "ler" on public.leituras for select to authenticated
  using (grupo_id is null or public.lc_membro(grupo_id));
create policy "criar" on public.leituras for insert to authenticated
  with check (criado_por = auth.uid() and (grupo_id is null or public.lc_membro(grupo_id)) and public.lc_livro_livre(id));
create policy "editar proprias" on public.leituras for update to authenticated
  using (criado_por = auth.uid() or public.lc_admin(grupo_id))
  with check (grupo_id is null or public.lc_membro(grupo_id));
create policy "apagar proprias" on public.leituras for delete to authenticated
  using (criado_por = auth.uid() or public.lc_admin(grupo_id));

-- Notas, respostas, progresso e tags: só de livros que a pessoa pode ver
drop policy if exists "ler anotacoes" on public.anotacoes;
drop policy if exists "criar anotacoes" on public.anotacoes;
create policy "ler anotacoes" on public.anotacoes for select to authenticated using (public.lc_pode_ver(livro_id));
create policy "criar anotacoes" on public.anotacoes for insert to authenticated
  with check (autor_id = auth.uid() and public.lc_pode_ver(livro_id));
drop policy if exists "ler respostas" on public.respostas;
drop policy if exists "criar respostas" on public.respostas;
create policy "ler respostas" on public.respostas for select to authenticated using (public.lc_pode_ver(livro_id));
create policy "criar respostas" on public.respostas for insert to authenticated
  with check (autor_id = auth.uid() and public.lc_pode_ver(livro_id));

drop policy if exists "ler" on public.progresso;
drop policy if exists "gravar o proprio" on public.progresso;
create policy "ler" on public.progresso for select to authenticated using (public.lc_pode_ver(livro_id));
create policy "gravar o proprio" on public.progresso for insert to authenticated
  with check (usuario_id = auth.uid() and public.lc_pode_ver(livro_id));

drop policy if exists "ler" on public.tags;
drop policy if exists "criar" on public.tags;
create policy "ler" on public.tags for select to authenticated using (public.lc_pode_ver(livro_id));
create policy "criar" on public.tags for insert to authenticated
  with check (criado_por = auth.uid() and public.lc_pode_ver(livro_id));

drop policy if exists "ler" on public.anotacao_tags;
drop policy if exists "marcar" on public.anotacao_tags;
create policy "ler" on public.anotacao_tags for select to authenticated using (public.lc_pode_ver(livro_id));
create policy "marcar" on public.anotacao_tags for insert to authenticated
  with check (criado_por = auth.uid() and public.lc_pode_ver(livro_id));

drop policy if exists "ler" on public.tag_relacoes;
drop policy if exists "criar" on public.tag_relacoes;
create policy "ler" on public.tag_relacoes for select to authenticated using (public.lc_pode_ver(livro_id));
create policy "criar" on public.tag_relacoes for insert to authenticated
  with check (criado_por = auth.uid() and public.lc_pode_ver(livro_id));

-- PDFs: quem não é do grupo não baixa o arquivo
drop policy if exists "ler livros logado" on storage.objects;
create policy "ler livros logado" on storage.objects for select to authenticated
  using (bucket_id = 'livros' and public.lc_pode_ler_pdf(name));

do $$ declare t text; begin
  foreach t in array array['grupos', 'membros'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; end;
  end loop;
end $$;

-- ============================================================
--  Parte 4: fichário (Zettelkasten). Cada ficha nasce pessoal e
--  pode ser publicada no fichário do grupo.
-- ============================================================
create table if not exists public.fichas (
  id          uuid primary key default gen_random_uuid(),
  grupo_id    uuid references public.grupos (id) on delete cascade,   -- vazio = fichário das leituras abertas
  numero      text not null check (numero ~ '^[0-9]+([a-z]+[0-9]+)*[a-z]*$'),
  titulo      text not null default '' check (length(titulo) <= 200),
  texto       text not null default '' check (length(texto) <= 20000),
  palavras    text[] not null default '{}',
  fontes      jsonb not null default '[]',   -- grifos de onde a ficha saiu: {anotacao_id, livro_id, titulo, pagina, trecho}
  publica     boolean not null default false,
  autor_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  autor_nome  text not null default '',
  criado_em   timestamptz not null default now(),
  editado_em  timestamptz
);
create unique index if not exists fichas_numero_unico
  on public.fichas (coalesce(grupo_id, '00000000-0000-0000-0000-000000000000'::uuid), numero);

create or replace function public.lc_ficha() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.autor_id := auth.uid();
    select coalesce(nullif(u.raw_user_meta_data ->> 'display_name', ''), split_part(u.email, '@', 1))
      into new.autor_nome from auth.users u where u.id = auth.uid();
    new.criado_em := now();
  else
    new.autor_id := old.autor_id;
    new.autor_nome := old.autor_nome;
    new.grupo_id := old.grupo_id;
    new.numero := old.numero;
    new.criado_em := old.criado_em;
    new.editado_em := now();
  end if;
  return new;
end $$;
drop trigger if exists lc_ficha on public.fichas;
create trigger lc_ficha before insert or update on public.fichas for each row execute function public.lc_ficha();

grant select, insert, update, delete on public.fichas to authenticated;
alter table public.fichas enable row level security;
drop policy if exists "ler" on public.fichas;
drop policy if exists "criar" on public.fichas;
drop policy if exists "editar proprias" on public.fichas;
drop policy if exists "apagar proprias" on public.fichas;
create policy "ler" on public.fichas for select to authenticated
  using (autor_id = auth.uid() or (publica and (grupo_id is null or public.lc_membro(grupo_id))));
create policy "criar" on public.fichas for insert to authenticated
  with check (autor_id = auth.uid() and (grupo_id is null or public.lc_membro(grupo_id)));
create policy "editar proprias" on public.fichas for update to authenticated using (autor_id = auth.uid());
create policy "apagar proprias" on public.fichas for delete to authenticated using (autor_id = auth.uid());

do $$ begin
  begin alter publication supabase_realtime add table public.fichas; exception when duplicate_object then null; end;
end $$;
alter table public.fichas replica identity full;
