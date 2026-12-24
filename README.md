# 📖 Leitura Coletiva

Um site para ler um livro em PDF junto com um grupo, mesmo à distância.

- O livro aparece aberto, com lombada e capa dura: **duas páginas** em telas largas e **uma página** em telas estreitas (celular, janela pequena).
- **Vire a página arrastando a borda com o mouse** (ou com o dedo). Um clique na borda, as setas do topo e as teclas ← → também funcionam.
- **Selecione um trecho** para grifar ou sublinhar, em 8 cores (como no Zotero).
- Cada grifo ganha uma **nota na margem**, ao lado da página (marginália). Qualquer pessoa do grupo pode **responder**.
- O botão **Notas** lista todas as marcações do livro, com filtro por pessoa, cor e tag.
- **Tags compartilhadas** nas notas, com **relações entre tags** ("contrapõe-se a", "é exemplo de"...) e um mapa.
- **Três modos de leitura**: livro aberto (📖), páginas do PDF uma embaixo da outra (📜) ou **texto corrido** (Aa), com o texto do PDF reorganizado numa coluna confortável, no estilo do Medium. Todos têm **zoom**, e os grifos e notas aparecem nos três.
- **Leitura simultânea**: o topo mostra quantas pessoas estão lendo agora, e a barra do rodapé mostra em que página cada uma está, ao vivo. Notas e respostas aparecem para todos sem recarregar.
- **Barra de progresso** no rodapé: quanto você já leu e em que página cada pessoa do grupo está.
- **Várias leituras**: a aba **Leituras**, à esquerda, troca de livro e permite adicionar novos PDFs.
- **Exportar** o PDF com as anotações (só as suas, as de todos ou as filtradas), como anotações de PDF que abrem no Acrobat, Preview e Zotero.
- **Login com e-mail e senha.** As notas aparecem para todos em tempo real.

O site é estático e fica hospedado de graça no **GitHub Pages**. O login e as notas ficam num banco de dados gratuito no **Supabase**. Sem o Supabase configurado, o site funciona em **modo demonstração**, com as notas guardadas só no navegador de quem está usando (bom para testar).

---

## Passo a passo

### 1. Colocar o site no ar (GitHub Pages)

1. Crie um repositório no GitHub e envie estes arquivos para ele (ou use o repositório que já foi criado para você).
2. No repositório, vá em **Settings → Pages**.
3. Em **Build and deployment**, escolha **Source: Deploy from a branch**, branch **main**, pasta **/ (root)**, e clique em **Save**.
4. Em um ou dois minutos o site estará em `https://SEU-USUARIO.github.io/NOME-DO-REPOSITORIO/`.

> No plano gratuito do GitHub, o Pages só funciona com repositório **público**. Isso significa que os arquivos do repositório, inclusive o PDF, podem ser baixados por qualquer pessoa que encontrar o endereço. Se o livro não puder ser público, use a opção de **PDF privado** (passo 4).

### 2. Criar o banco de dados (Supabase, gratuito)

1. Crie uma conta em <https://supabase.com> e clique em **New project**. Escolha um nome e uma senha para o banco (guarde essa senha, mas ela não vai no site). Região sugerida: *South America (São Paulo)*.
2. Quando o projeto estiver pronto, abra **SQL Editor → New query**, cole todo o conteúdo do arquivo [`supabase/schema.sql`](supabase/schema.sql) e clique em **Run**. Deve aparecer *Success*.
3. Vá em **Project Settings → API** (ou **API Keys**) e copie:
   - a **Project URL** (algo como `https://abcdefgh.supabase.co`);
   - a chave **anon public** (ou **publishable**, que começa com `sb_publishable_`). **Nunca** use a chave `service_role`/`secret` no site.
4. Abra o arquivo [`config.js`](config.js) no GitHub (ícone de lápis para editar) e preencha:
   ```js
   supabaseUrl: "https://abcdefgh.supabase.co",
   supabaseAnonKey: "a-chave-anon-ou-publishable",
   ```
   Salve com **Commit changes**. A chave anon é feita para ficar no navegador: a segurança vem das regras do banco (cada pessoa só edita e apaga o que é seu, e só quem fez login lê as notas).
5. Em **Authentication → URL Configuration**, coloque o endereço do seu site do GitHub Pages em **Site URL**. Assim, o link de confirmação de e-mail leva de volta ao site.

### 3. Decidir como as pessoas entram

Em **Authentication → Sign In / Providers → Email** do Supabase:

- **Cadastro aberto** (padrão): qualquer pessoa com o link cria a própria conta na tela de login. Se **Confirm email** estiver ligado, ela recebe um e-mail para confirmar antes de entrar. Para um grupo pequeno, você pode desligar a confirmação.
- **Só convidados**: desligue **Allow new users to sign up** e, no `config.js`, use `permitirCadastro: false`. Depois crie as contas você mesmo em **Authentication → Users → Add user → Create new user** (e-mail e senha, marque *Auto Confirm User*) e passe a senha para cada pessoa. Para o nome aparecer bonito nas notas, edite o usuário e coloque em *User Metadata*: `{"display_name": "Nome da Pessoa"}`. Sem isso, aparece a parte do e-mail antes do @.

> O envio de e-mails do Supabase gratuito é limitado a poucos e-mails por hora. Para um grupo grande, prefira criar as contas manualmente ou desligar a confirmação de e-mail.

> **Atualizando de uma versão anterior?** Rode de novo o `supabase/schema.sql` inteiro no SQL Editor. Ele só acrescenta o que falta (tabelas de leituras, progresso e tags) e não apaga nada.

### 4. Trocar o livro ou adicionar outros

O jeito mais fácil é pelo próprio site: abra a aba **☰ Leituras** e use **+ Adicionar leitura** (título, autor e o arquivo PDF). O PDF vai para o bucket privado `livros`, e a leitura aparece na lista para todo o grupo. Cada leitura tem suas próprias notas, tags e progresso.

A leitura definida no `config.js` aparece sempre como a primeira da lista. Para trocá-la:

**PDF público (mais simples):** coloque o seu PDF na pasta `livros/` do repositório e, no `config.js`, mude:

```js
livroId: "nome-curto-do-livro",
pdf: "livros/meu-livro.pdf",
```

**PDF privado (só quem fez login consegue abrir):**

1. No Supabase, vá em **Storage**. O passo 2 já criou um bucket privado chamado `livros`. Envie o PDF para ele.
2. No `config.js`, use: `pdf: "storage:livros/meu-livro.pdf"`.
3. Apague o PDF de exemplo do repositório se quiser.

O `livroId` separa as notas de cada livro. Ao trocar de livro, troque também o `livroId`, senão as notas antigas aparecem por cima das páginas novas. Para voltar a um livro antigo, basta voltar o `livroId` e o `pdf`.

O PDF precisa ter **texto selecionável** (não pode ser só uma imagem escaneada). Se for escaneado, passe antes por um OCR (por exemplo, o do Adobe Acrobat ou o `ocrmypdf`).

---

### 5. Grupos separados (grupo de estudos, clube, disciplina…)

Cada grupo vê só as suas leituras, notas, tags e o progresso de leitura. Quem não é do grupo não vê nem baixa o PDF.

1. Rode de novo o `supabase/schema.sql` (a parte 3 cria os grupos).
2. No site, abra **☰ Leituras → 👥 Grupos**, digite o nome e clique em **Criar**. Quem cria vira administrador.
3. Abra o grupo e clique em **Copiar link**. Mande o link para as pessoas: ao abrir, elas criam a conta (ou entram) e já ficam no grupo. Também dá para digitar o código em **Entrar**.
4. Ao adicionar uma leitura, escolha o grupo em **Quem pode ler**. Leituras que você adicionou (ou de grupos que você administra) têm um seletor para mudar de grupo.
5. O administrador pode remover pessoas e **Gerar novo** link (o anterior para de funcionar).

Leituras sem grupo continuam abertas a todos que têm conta. O livro definido no `config.js` não pode ser movido pelo site (para ninguém "tomar" um livro que outros já anotaram). Para pô-lo num grupo, rode no SQL Editor, trocando o código pelo do grupo:

```sql
insert into public.leituras (id, titulo, autor, pdf, grupo_id)
select 'theory-of-society-v1', 'Theory of Society, vol. 1', 'Niklas Luhmann',
       'storage:livros/theory-of-society-v1.pdf', id
from public.grupos where codigo = 'CODIGO-DO-GRUPO'
on conflict (id) do update set grupo_id = excluded.grupo_id;
```

### 6. Fichário (Zettelkasten)

Rode de novo o `supabase/schema.sql` (a parte 4 cria as fichas). No painel **Notas**, a aba **🗂 Fichas** é o fichário à maneira de Luhmann:

- Em qualquer nota, **🗂 Levar para o fichário** cria uma ficha com aquele grifo como fonte.
- Cada ficha tem um número de posição: **+ Ramificar** desenvolve a ideia numa ficha subordinada (1 → 1a → 1a1); **+ Seguir** continua no mesmo nível (1a → 1b).
- Escreva `[[1a]]` no texto para ligar fichas distantes; cada ficha mostra as que a citam.
- As palavras-chave formam o **Índice** (o registro de Luhmann).
- A vista **Rede** desenha as fichas como nós: linhas cinza para a sequência, tracejadas para as ligações `[[n]]`. Arraste para reorganizar, clique para abrir; **Ampliar** abre a rede em tela larga.
- A ficha nasce pessoal (🔒). **Publicar no grupo** a põe no fichário comum. Cada grupo tem o seu fichário, que reúne fichas de todas as leituras do grupo.

## Como usar (para o grupo)

| Quero… | Como |
|---|---|
| Virar a página | Arraste a borda externa da folha, ou clique nela, ou use ← → |
| Grifar | Selecione o texto e escolha uma cor na barrinha que aparece |
| Sublinhar | Na barrinha, clique no **A sublinhado** antes de escolher a cor |
| Comentar | Depois de grifar, escreva na nota que abre na margem e clique em **Salvar** (ou Ctrl+Enter) |
| Responder | Clique na nota (ou no grifo) e escreva em **Responder…** |
| Mudar a cor ou o texto | Abra a sua nota e clique em **Editar** |
| Ver tudo | Botão **Notas** no topo, com filtros por pessoa, cor e tag |
| Pôr tags | Abra a nota e escreva no campo **+ tag** (Enter). Tags existentes aparecem como sugestão |
| Relacionar tags | **Notas → aba Tags**: escolha duas tags e o tipo de relação |
| Ler rolando | Botão 📜 no topo (📖 volta ao livro aberto) |
| Ler como artigo | Botão **Aa** no topo: texto corrido, sem a diagramação do PDF |
| Zoom | Botões − e + no topo, ou Ctrl + roda do mouse; clique no % para voltar a 100% |
| Ir para um trecho do livro | Clique na barra de progresso do rodapé |
| Trocar de livro | **☰ Leituras**, no canto esquerdo |
| Baixar o PDF anotado | **⤓ Exportar** |

Cada pessoa só consegue editar e apagar as próprias notas e respostas. Apagar um grifo apaga também as respostas dele.

---

## Testar no seu computador

Qualquer servidor estático serve. Por exemplo, dentro da pasta do projeto:

```bash
python3 -m http.server 8000
```

e abra <http://localhost:8000>. (Abrir o `index.html` direto com dois cliques não funciona, porque o navegador bloqueia o PDF.)

## Arquivos

```
index.html            página única do site
config.js             configuração (título, livro, Supabase)
css/style.css         visual do livro e das notas
js/book.js            renderização do PDF e virada de páginas
js/annotations.js     grifos, sublinhados, notas na margem e respostas
js/store.js           login e gravação (Supabase ou modo demonstração)
js/tags.js            aba de tags, relações e mapa
js/progresso.js       barra de progresso de leitura
js/leituras.js        aba lateral com as leituras
js/export.js          exportação do PDF anotado
js/texto.js           modo texto corrido (extrai e reorganiza o texto do PDF)
supabase/schema.sql   tabelas e regras de segurança do banco
livros/exemplo.pdf    livro de exemplo
vendor/               bibliotecas: pdf.js (Mozilla, Apache 2.0), pdf-lib (MIT) e supabase-js (MIT)
```
