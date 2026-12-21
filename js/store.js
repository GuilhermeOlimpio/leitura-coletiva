// Camada de dados: Supabase (compartilhado) ou modo demonstração (localStorage).

export function criarStore(config) {
  if (config.supabaseUrl && config.supabaseAnonKey && window.supabase) {
    return new StoreSupabase(config);
  }
  return new StoreLocal(config);
}

function nomeDoUsuario(user) {
  if (!user) return "";
  const m = user.user_metadata || {};
  return m.display_name || (user.email || "").split("@")[0];
}

// A leitura do config.js sempre aparece na lista, mesmo sem estar no banco.
function leituraDoConfig(config) {
  return {
    id: config.livroId || "exemplo",
    titulo: config.titulo || "Leitura",
    autor: config.autor || "",
    pdf: config.pdf || "livros/exemplo.pdf",
    criado_por: null,
    criado_em: "1970-01-01T00:00:00Z",
    doConfig: true,
  };
}

export function gerarCodigo() {
  const letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const n = crypto.getRandomValues(new Uint8Array(8));
  return [...n].map((x) => letras[x % 32]).join("");
}

export function slug(texto) {
  return (texto || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "leitura";
}

// ------------------------------------------------------------
//  Supabase
// ------------------------------------------------------------
class StoreSupabase {
  constructor(config) {
    this.demo = false;
    this.config = config;
    this.livroId = config.livroId;
    this.sb = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
    this.usuario = null;
  }

  definirLivro(id) { this.livroId = id; }

  async iniciar() {
    const { data } = await this.sb.auth.getSession();
    this.usuario = this.#mapear(data.session?.user);
    return this.usuario;
  }

  aoMudarLogin(cb) {
    this.sb.auth.onAuthStateChange((_ev, session) => {
      const u = this.#mapear(session?.user);
      if ((u && u.id) !== (this.usuario && this.usuario.id)) {
        this.usuario = u;
        cb(u);
      }
    });
  }

  #mapear(user) {
    return user ? { id: user.id, email: user.email, nome: nomeDoUsuario(user) } : null;
  }

  async entrar(email, senha) {
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password: senha });
    if (error) throw traduzirErro(error);
    this.usuario = this.#mapear(data.user);
    return this.usuario;
  }

  async cadastrar(nome, email, senha) {
    const { data, error } = await this.sb.auth.signUp({
      email, password: senha, options: { data: { display_name: nome } },
    });
    if (error) throw traduzirErro(error);
    if (!data.session) return { confirmar: true };
    this.usuario = this.#mapear(data.user);
    return this.usuario;
  }

  async sair() {
    await this.sb.auth.signOut();
    this.usuario = null;
  }

  // ---------------- leituras
  async listarLeituras() {
    const base = leituraDoConfig(this.config);
    const { data, error } = await this.sb.from("leituras").select("*").order("criado_em");
    if (error) {
      // banco ainda sem a tabela (script antigo): segue só com o livro do config.js
      console.warn("leituras:", error.message);
      return [base];
    }
    const doBanco = data.find((l) => l.id === base.id);
    const outras = data.filter((l) => l.id !== base.id);
    if (doBanco) return [{ ...doBanco, doConfig: true }, ...outras];
    // o livro do config.js foi posto num grupo do qual a pessoa não participa: não aparece
    const { data: emGrupo } = await this.sb.rpc("lc_livros_em_grupo");
    if ((emGrupo || []).some((x) => (x.lc_livros_em_grupo ?? x) === base.id)) return outras;
    return [base, ...outras];
  }

  async moverLeitura(id, grupoId) {
    const { data, error } = await this.sb.from("leituras").update({ grupo_id: grupoId || null }).eq("id", id).select();
    if (error) throw error;
    if (!data.length) throw new Error("Só quem adicionou a leitura ou administra o grupo pode mudá-la.");
  }

  // ---------------- grupos
  async listarGrupos() {
    const { data, error } = await this.sb.from("grupos")
      .select("id, nome, codigo, criado_por, criado_em, membros(usuario_id, nome, papel, entrou_em)").order("nome");
    if (error) { console.warn("grupos:", error.message); return null; }
    return data;
  }

  async criarGrupo(nome) {
    const { data, error } = await this.sb.rpc("lc_criar_grupo", { p_nome: nome });
    if (error) throw traduzirErro(error);
    return data;
  }

  async entrarNoGrupo(codigo) {
    const { data, error } = await this.sb.rpc("lc_entrar_no_grupo", { p_codigo: codigo });
    if (error) throw traduzirErro(error);
    return data;
  }

  async renomearGrupo(id, nome) {
    const { error } = await this.sb.from("grupos").update({ nome }).eq("id", id);
    if (error) throw error;
  }

  async novoCodigo(id) {
    const { data, error } = await this.sb.from("grupos").update({ codigo: gerarCodigo() }).eq("id", id).select("codigo").single();
    if (error) throw error;
    return data.codigo;
  }

  async removerMembro(grupoId, usuarioId) {
    const { error } = await this.sb.from("membros").delete().eq("grupo_id", grupoId).eq("usuario_id", usuarioId);
    if (error) throw error;
  }

  async criarLeitura({ titulo, autor, arquivo, grupoId }) {
    let id = slug(titulo);
    const existentes = new Set((await this.listarLeituras()).map((l) => l.id));
    for (let i = 2; existentes.has(id); i++) id = slug(titulo).slice(0, 46) + "-" + i;
    const caminho = `${id}.pdf`;
    const up = await this.sb.storage.from("livros").upload(caminho, arquivo, { contentType: "application/pdf", upsert: false });
    if (up.error) throw new Error("Falha ao enviar o PDF: " + up.error.message);
    const { data, error } = await this.sb.from("leituras")
      .insert({ id, titulo, autor, pdf: `storage:livros/${caminho}`, grupo_id: grupoId || null }).select().single();
    if (error) throw error;
    return data;
  }

  async apagarLeitura(id) {
    const { error } = await this.sb.from("leituras").delete().eq("id", id);
    if (error) throw error;
  }

  async abrirPdf(caminho) {
    // "storage:bucket/arquivo.pdf" baixa do Supabase Storage (privado, exige login)
    if (caminho.startsWith("storage:")) {
      const resto = caminho.slice(8);
      const i = resto.indexOf("/");
      const { data, error } = await this.sb.storage.from(resto.slice(0, i)).download(resto.slice(i + 1));
      if (error) throw new Error("Não foi possível baixar o PDF do Storage: " + (error.message || "arquivo não encontrado"));
      return new Uint8Array(await data.arrayBuffer());
    }
    return baixar(caminho);
  }

  // ---------------- anotações
  async listar() {
    let r = await this.sb
      .from("anotacoes")
      .select("*, respostas(*), anotacao_tags(tag_id, criado_por)")
      .eq("livro_id", this.livroId)
      .order("criado_em", { ascending: true });
    if (r.error && /anotacao_tags/.test(r.error.message)) {
      r = await this.sb.from("anotacoes").select("*, respostas(*)").eq("livro_id", this.livroId).order("criado_em");
    }
    if (r.error) throw r.error;
    for (const a of r.data) {
      a.respostas.sort((x, y) => x.criado_em.localeCompare(y.criado_em));
      a.tags = (a.anotacao_tags || []).map((t) => ({ tag_id: t.tag_id, criado_por: t.criado_por }));
      delete a.anotacao_tags;
    }
    return r.data;
  }

  async criar(dados) {
    const { data, error } = await this.sb
      .from("anotacoes")
      .insert({ ...dados, livro_id: this.livroId })
      .select("*, respostas(*)")
      .single();
    if (error) throw error;
    data.tags = [];
    return data;
  }

  async editar(id, campos) {
    const { error } = await this.sb.from("anotacoes").update(campos).eq("id", id);
    if (error) throw error;
  }

  async apagar(id) {
    const { error } = await this.sb.from("anotacoes").delete().eq("id", id);
    if (error) throw error;
  }

  async responder(anotacaoId, texto) {
    const { data, error } = await this.sb.from("respostas").insert({ anotacao_id: anotacaoId, texto }).select().single();
    if (error) throw error;
    return data;
  }

  async apagarResposta(id) {
    const { error } = await this.sb.from("respostas").delete().eq("id", id);
    if (error) throw error;
  }

  // ---------------- tags
  async listarTags() {
    const [t, r] = await Promise.all([
      this.sb.from("tags").select("*").eq("livro_id", this.livroId).order("nome"),
      this.sb.from("tag_relacoes").select("*").eq("livro_id", this.livroId).order("criado_em"),
    ]);
    if (t.error) { console.warn("tags:", t.error.message); return { tags: [], relacoes: [], indisponivel: true }; }
    return { tags: t.data, relacoes: r.data || [] };
  }

  async criarTag(nome) {
    const { data, error } = await this.sb.from("tags").insert({ livro_id: this.livroId, nome }).select().single();
    if (error) {
      if (error.code === "23505") {
        const { data: ex } = await this.sb.from("tags").select("*").eq("livro_id", this.livroId).ilike("nome", nome).maybeSingle();
        if (ex) return ex;
      }
      throw error;
    }
    return data;
  }

  async apagarTag(id) {
    const { error } = await this.sb.from("tags").delete().eq("id", id);
    if (error) throw error;
  }

  async marcarTag(anotacaoId, tagId) {
    const { error } = await this.sb.from("anotacao_tags").insert({ anotacao_id: anotacaoId, tag_id: tagId });
    if (error && error.code !== "23505") throw error;
  }

  async desmarcarTag(anotacaoId, tagId) {
    const { error } = await this.sb.from("anotacao_tags").delete().eq("anotacao_id", anotacaoId).eq("tag_id", tagId);
    if (error) throw error;
  }

  async criarRelacao(origem, destino, tipo) {
    const { data, error } = await this.sb.from("tag_relacoes")
      .insert({ livro_id: this.livroId, origem, destino, tipo }).select().single();
    if (error) {
      if (error.code === "23505") throw new Error("Essa relação já existe.");
      throw error;
    }
    return data;
  }

  async apagarRelacao(id) {
    const { error } = await this.sb.from("tag_relacoes").delete().eq("id", id);
    if (error) throw error;
  }

  // ---------------- fichário
  async listarFichas(grupoId) {
    let q = this.sb.from("fichas").select("*");
    q = grupoId ? q.eq("grupo_id", grupoId) : q.is("grupo_id", null);
    const { data, error } = await q;
    if (error) { console.warn("fichas:", error.message); return null; }
    return data;
  }

  async criarFicha(dados) {
    const { data, error } = await this.sb.from("fichas").insert(dados).select().single();
    if (error) {
      if (error.code === "23505") { const e = new Error("número ocupado"); e.ocupado = true; throw e; }
      throw error;
    }
    return data;
  }

  async editarFicha(id, campos) {
    const { data, error } = await this.sb.from("fichas").update(campos).eq("id", id).select().single();
    if (error) throw error;
    return data;
  }

  async apagarFicha(id) {
    const { error } = await this.sb.from("fichas").delete().eq("id", id);
    if (error) throw error;
  }

  // ---------------- progresso
  async salvarProgresso(paginaAtual, paginaMax, total) {
    const { error } = await this.sb.from("progresso").upsert(
      { livro_id: this.livroId, pagina_atual: paginaAtual, pagina_max: paginaMax, total, usuario_id: this.usuario.id },
      { onConflict: "usuario_id,livro_id" }
    );
    if (error) console.warn("progresso:", error.message);
  }

  async listarProgresso() {
    const { data, error } = await this.sb.from("progresso").select("*").eq("livro_id", this.livroId);
    if (error) { console.warn("progresso:", error.message); return []; }
    return data;
  }

  async meusProgressos() {
    const { data, error } = await this.sb.from("progresso").select("*").eq("usuario_id", this.usuario.id);
    if (error) return [];
    return data;
  }

  // Quem está com esta leitura aberta agora (Realtime Presence, sem gravar nada no banco).
  presenca(dados, cb) {
    const ch = this.sb.channel("presenca-" + this.livroId, { config: { presence: { key: this.usuario.id } } });
    ch.on("presence", { event: "sync" }, () => {
      const estado = ch.presenceState();
      cb(Object.values(estado).map((l) => l[l.length - 1]));
    });
    ch.subscribe((status) => { if (status === "SUBSCRIBED") ch.track(dados); });
    this.canalPresenca = ch;
  }

  atualizarPresenca(dados) { this.canalPresenca?.track(dados); }

  // Avisa quando alguém do grupo cria, edita ou apaga algo.
  assinar(cb) {
    if (this.canal) this.sb.removeChannel(this.canal);
    const filtro = `livro_id=eq.${this.livroId}`;
    let canal = this.sb.channel("livro-" + this.livroId);
    for (const t of ["anotacoes", "respostas", "anotacao_tags", "tags", "tag_relacoes", "progresso"]) {
      canal = canal.on("postgres_changes", { event: "*", schema: "public", table: t, filter: filtro }, () => cb(t));
    }
    // eventos de exclusão não aceitam filtro no Supabase Realtime
    for (const t of ["anotacoes", "respostas", "anotacao_tags", "tags", "tag_relacoes"]) {
      canal = canal.on("postgres_changes", { event: "DELETE", schema: "public", table: t }, () => cb(t));
    }
    canal = canal.on("postgres_changes", { event: "*", schema: "public", table: "fichas" }, () => cb("fichas"));
    this.canal = canal.subscribe();
  }
}

async function baixar(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Não foi possível baixar o PDF (${r.status}).`);
  return new Uint8Array(await r.arrayBuffer());
}

function traduzirErro(error) {
  const msg = (error && error.message) || String(error);
  const mapa = [
    [/invalid login credentials/i, "E-mail ou senha incorretos."],
    [/email not confirmed/i, "Confirme seu e-mail antes de entrar (veja sua caixa de entrada)."],
    [/user already registered/i, "Já existe uma conta com este e-mail."],
    [/password should be at least/i, "A senha precisa ter pelo menos 6 caracteres."],
    [/signups not allowed|signup is disabled/i, "O cadastro está fechado. Peça a quem organiza o grupo para criar sua conta."],
    [/failed to fetch|networkerror|load failed/i, "Não foi possível conectar ao servidor. Verifique a internet e o endereço do Supabase em config.js."],
    [/código de convite inválido/i, "Código de convite inválido. Confira com quem te convidou."],
    [/rate limit/i, "Muitas tentativas. Espere um pouco e tente de novo."],
  ];
  for (const [re, pt] of mapa) if (re.test(msg)) return new Error(pt);
  return new Error(msg);
}

// ------------------------------------------------------------
//  Modo demonstração (sem servidor)
// ------------------------------------------------------------
class StoreLocal {
  constructor(config) {
    this.demo = true;
    this.config = config;
    this.livroId = config.livroId;
    this.usuario = null;
    this.ouvintes = [];
  }

  definirLivro(id) { this.livroId = id; }
  #chave(nome) { return `leitura-coletiva:${nome}:${this.livroId}`; }

  async iniciar() {
    try { this.usuario = JSON.parse(localStorage.getItem("leitura-coletiva:usuario")); } catch { this.usuario = null; }
    window.addEventListener("storage", (e) => {
      if (e.key && e.key.endsWith(":" + this.livroId)) this.ouvintes.forEach((cb) => cb());
      if (e.key === "leitura-coletiva:fichas") this.ouvintes.forEach((cb) => cb("fichas"));
    });
    return this.usuario;
  }

  aoMudarLogin() {}

  async entrar(email, _senha, nome) {
    const n = (nome || email.split("@")[0]).trim();
    this.usuario = { id: "local:" + email.toLowerCase(), email, nome: n };
    localStorage.setItem("leitura-coletiva:usuario", JSON.stringify(this.usuario));
    return this.usuario;
  }

  async cadastrar(nome, email, senha) { return this.entrar(email, senha, nome); }

  async sair() {
    localStorage.removeItem("leitura-coletiva:usuario");
    this.usuario = null;
  }

  async listarLeituras() { return [leituraDoConfig(this.config)]; }
  async moverLeitura() { throw new Error("No modo demonstração a leitura de exemplo não muda de grupo."); }

  // grupos (guardados neste navegador)
  #grupos() { try { return JSON.parse(localStorage.getItem("leitura-coletiva:grupos")) || []; } catch { return []; } }
  #gravarGrupos(g) { localStorage.setItem("leitura-coletiva:grupos", JSON.stringify(g)); }
  async listarGrupos() {
    const eu = this.usuario?.id;
    return this.#grupos().filter((g) => g.membros.some((m) => m.usuario_id === eu)).sort((a, b) => a.nome.localeCompare(b.nome));
  }
  async criarGrupo(nome) {
    const g = { id: "g" + Date.now(), nome: nome.trim(), codigo: gerarCodigo(), criado_por: this.usuario.id, criado_em: new Date().toISOString(),
      membros: [{ usuario_id: this.usuario.id, nome: this.usuario.nome, papel: "admin", entrou_em: new Date().toISOString() }] };
    this.#gravarGrupos([...this.#grupos(), g]);
    return g;
  }
  async entrarNoGrupo(codigo) {
    const todos = this.#grupos();
    const g = todos.find((x) => x.codigo === codigo.trim().toUpperCase());
    if (!g) throw new Error("Código de convite inválido. Confira com quem te convidou.");
    if (!g.membros.some((m) => m.usuario_id === this.usuario.id)) {
      g.membros.push({ usuario_id: this.usuario.id, nome: this.usuario.nome, papel: "membro", entrou_em: new Date().toISOString() });
      this.#gravarGrupos(todos);
    }
    return { id: g.id, nome: g.nome };
  }
  #mudarGrupo(id, fn) { const t = this.#grupos(); const g = t.find((x) => x.id === id); if (g) fn(g); this.#gravarGrupos(t); return g; }
  async renomearGrupo(id, nome) { this.#mudarGrupo(id, (g) => (g.nome = nome)); }
  async novoCodigo(id) { return this.#mudarGrupo(id, (g) => (g.codigo = gerarCodigo())).codigo; }
  async removerMembro(grupoId, usuarioId) {
    this.#mudarGrupo(grupoId, (g) => (g.membros = g.membros.filter((m) => m.usuario_id !== usuarioId)));
  }
  async criarLeitura() { throw new Error("No modo demonstração não dá para adicionar leituras. Configure o Supabase."); }
  async apagarLeitura() {}

  async abrirPdf(caminho) {
    // sem servidor não há como ler o Storage: mostra o livro de exemplo
    if (caminho.startsWith("storage:")) caminho = "livros/exemplo.pdf";
    return baixar(caminho);
  }

  #ler(nome = "anotacoes") {
    try { return JSON.parse(localStorage.getItem(this.#chave(nome))) || []; } catch { return []; }
  }
  #gravar(lista, nome = "anotacoes") { localStorage.setItem(this.#chave(nome), JSON.stringify(lista)); }
  #id() { return (crypto.randomUUID && crypto.randomUUID()) || String(Date.now() + Math.random()); }

  async listar() {
    const lista = this.#ler();
    for (const a of lista) a.tags ||= [];
    return lista;
  }

  async criar(dados) {
    const lista = this.#ler();
    const a = {
      ...dados, id: this.#id(), livro_id: this.livroId, autor_id: this.usuario.id,
      autor_nome: this.usuario.nome, criado_em: new Date().toISOString(), editado_em: null, respostas: [], tags: [],
    };
    lista.push(a);
    this.#gravar(lista);
    return a;
  }

  async editar(id, campos) {
    const lista = this.#ler();
    const a = lista.find((x) => x.id === id);
    if (a) {
      if (a.nota && campos.nota !== undefined && campos.nota !== a.nota) a.editado_em = new Date().toISOString();
      Object.assign(a, campos);
    }
    this.#gravar(lista);
  }

  async apagar(id) { this.#gravar(this.#ler().filter((x) => x.id !== id)); }

  async responder(anotacaoId, texto) {
    const lista = this.#ler();
    const a = lista.find((x) => x.id === anotacaoId);
    const r = {
      id: this.#id(), anotacao_id: anotacaoId, texto, autor_id: this.usuario.id,
      autor_nome: this.usuario.nome, criado_em: new Date().toISOString(),
    };
    a.respostas.push(r);
    this.#gravar(lista);
    return r;
  }

  async apagarResposta(id) {
    const lista = this.#ler();
    for (const a of lista) a.respostas = a.respostas.filter((r) => r.id !== id);
    this.#gravar(lista);
  }

  async listarTags() { return { tags: this.#ler("tags"), relacoes: this.#ler("relacoes") }; }

  #fichas() { try { return JSON.parse(localStorage.getItem("leitura-coletiva:fichas")) || []; } catch { return []; } }
  #gravarFichas(f) { localStorage.setItem("leitura-coletiva:fichas", JSON.stringify(f)); this.ouvintes.forEach((cb) => cb("fichas")); }
  async listarFichas(grupoId) {
    const eu = this.usuario?.id;
    return this.#fichas().filter((f) => (f.grupo_id || null) === (grupoId || null) && (f.publica || f.autor_id === eu));
  }
  async criarFicha(dados) {
    const todas = this.#fichas();
    if (todas.some((f) => (f.grupo_id || null) === (dados.grupo_id || null) && f.numero === dados.numero)) {
      const e = new Error("número ocupado"); e.ocupado = true; throw e;
    }
    const f = { palavras: [], fontes: [], titulo: "", texto: "", publica: false, ...dados,
      id: crypto.randomUUID(), autor_id: this.usuario.id, autor_nome: this.usuario.nome, criado_em: new Date().toISOString(), editado_em: null };
    this.#gravarFichas([...todas, f]);
    return f;
  }
  async editarFicha(id, campos) {
    const todas = this.#fichas();
    const f = todas.find((x) => x.id === id && x.autor_id === this.usuario.id);
    if (!f) throw new Error("Só quem escreveu a ficha pode mudá-la.");
    const { numero, grupo_id, autor_id, ...resto } = campos;
    Object.assign(f, resto, { editado_em: new Date().toISOString() });
    this.#gravarFichas(todas);
    return f;
  }
  async apagarFicha(id) { this.#gravarFichas(this.#fichas().filter((f) => !(f.id === id && f.autor_id === this.usuario.id))); }

  async criarTag(nome) {
    const tags = this.#ler("tags");
    const ex = tags.find((t) => t.nome.toLowerCase() === nome.toLowerCase());
    if (ex) return ex;
    const t = { id: this.#id(), livro_id: this.livroId, nome, criado_por: this.usuario.id, criado_em: new Date().toISOString() };
    tags.push(t);
    this.#gravar(tags, "tags");
    return t;
  }

  async apagarTag(id) {
    this.#gravar(this.#ler("tags").filter((t) => t.id !== id), "tags");
    this.#gravar(this.#ler("relacoes").filter((r) => r.origem !== id && r.destino !== id), "relacoes");
    const lista = this.#ler();
    for (const a of lista) a.tags = (a.tags || []).filter((t) => t.tag_id !== id);
    this.#gravar(lista);
  }

  async marcarTag(anotacaoId, tagId) {
    const lista = this.#ler();
    const a = lista.find((x) => x.id === anotacaoId);
    a.tags ||= [];
    if (!a.tags.some((t) => t.tag_id === tagId)) a.tags.push({ tag_id: tagId, criado_por: this.usuario.id });
    this.#gravar(lista);
  }

  async desmarcarTag(anotacaoId, tagId) {
    const lista = this.#ler();
    const a = lista.find((x) => x.id === anotacaoId);
    if (a) a.tags = (a.tags || []).filter((t) => t.tag_id !== tagId);
    this.#gravar(lista);
  }

  async criarRelacao(origem, destino, tipo) {
    const rel = this.#ler("relacoes");
    if (rel.some((r) => r.origem === origem && r.destino === destino && r.tipo === tipo)) throw new Error("Essa relação já existe.");
    const r = { id: this.#id(), livro_id: this.livroId, origem, destino, tipo, criado_por: this.usuario.id, criado_em: new Date().toISOString() };
    rel.push(r);
    this.#gravar(rel, "relacoes");
    return r;
  }

  async apagarRelacao(id) { this.#gravar(this.#ler("relacoes").filter((r) => r.id !== id), "relacoes"); }

  async salvarProgresso(paginaAtual, paginaMax, total) {
    const todos = this.#ler("progresso");
    const antigo = todos.find((p) => p.usuario_id === this.usuario.id);
    const lista = todos.filter((p) => p.usuario_id !== this.usuario.id);
    lista.push({
      usuario_id: this.usuario.id, usuario_nome: this.usuario.nome, livro_id: this.livroId,
      pagina_atual: paginaAtual, pagina_max: Math.max(paginaMax, antigo?.pagina_max || 1), total,
      atualizado_em: new Date().toISOString(),
    });
    this.#gravar(lista, "progresso");
  }

  async listarProgresso() { return this.#ler("progresso"); }
  async meusProgressos() { return this.#ler("progresso").filter((p) => p.usuario_id === this.usuario.id); }

  assinar(cb) { this.ouvintes = [cb]; }

  // no modo demonstração, só as abas abertas neste navegador
  presenca(dados, cb) {
    this.bc = new BroadcastChannel("leitura-coletiva-presenca:" + this.livroId);
    this.presentes = new Map([[this.usuario.id, { ...dados, visto: Date.now() }]]);
    const emitir = () => {
      const agora = Date.now();
      for (const [k, v] of this.presentes) if (agora - v.visto > 15000) this.presentes.delete(k);
      cb([...this.presentes.values()]);
    };
    this.bc.onmessage = (e) => { this.presentes.set(e.data.id, { ...e.data, visto: Date.now() }); emitir(); };
    this.dadosPresenca = dados;
    setInterval(() => { this.bc.postMessage(this.dadosPresenca); emitir(); }, 5000);
    this.bc.postMessage(dados);
    emitir();
  }

  atualizarPresenca(dados) {
    this.dadosPresenca = dados;
    this.presentes?.set(this.usuario.id, { ...dados, visto: Date.now() });
    this.bc?.postMessage(dados);
  }
}
