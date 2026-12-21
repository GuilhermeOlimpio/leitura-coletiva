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

// ------------------------------------------------------------
//  Supabase
// ------------------------------------------------------------
class StoreSupabase {
  constructor(config) {
    this.demo = false;
    this.livroId = config.livroId;
    this.sb = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
    this.usuario = null;
  }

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
    if (!data.session) {
      return { confirmar: true };
    }
    this.usuario = this.#mapear(data.user);
    return this.usuario;
  }

  async sair() {
    await this.sb.auth.signOut();
    this.usuario = null;
  }

  async abrirPdf(caminho) {
    // "storage:bucket/arquivo.pdf" baixa do Supabase Storage (privado, exige login)
    if (caminho.startsWith("storage:")) {
      const resto = caminho.slice(8);
      const i = resto.indexOf("/");
      const { data, error } = await this.sb.storage.from(resto.slice(0, i)).download(resto.slice(i + 1));
      if (error) throw new Error("Não foi possível baixar o PDF do Storage: " + error.message);
      return { data: new Uint8Array(await data.arrayBuffer()) };
    }
    return { url: caminho };
  }

  async listar() {
    const { data, error } = await this.sb
      .from("anotacoes")
      .select("*, respostas(*)")
      .eq("livro_id", this.livroId)
      .order("criado_em", { ascending: true });
    if (error) throw error;
    for (const a of data) a.respostas.sort((x, y) => x.criado_em.localeCompare(y.criado_em));
    return data;
  }

  async criar(dados) {
    const { data, error } = await this.sb
      .from("anotacoes")
      .insert({ ...dados, livro_id: this.livroId })
      .select("*, respostas(*)")
      .single();
    if (error) throw error;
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
    const { data, error } = await this.sb
      .from("respostas")
      .insert({ anotacao_id: anotacaoId, texto })
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async apagarResposta(id) {
    const { error } = await this.sb.from("respostas").delete().eq("id", id);
    if (error) throw error;
  }

  // Avisa quando alguém do grupo cria, edita ou apaga algo.
  assinar(cb) {
    const filtro = `livro_id=eq.${this.livroId}`;
    this.canal = this.sb
      .channel("livro-" + this.livroId)
      .on("postgres_changes", { event: "*", schema: "public", table: "anotacoes", filter: filtro }, cb)
      .on("postgres_changes", { event: "*", schema: "public", table: "respostas", filter: filtro }, cb)
      // eventos de exclusão não aceitam filtro no Supabase Realtime
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "anotacoes" }, cb)
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "respostas" }, cb)
      .subscribe();
  }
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
    this.livroId = config.livroId;
    this.chave = "leitura-coletiva:" + config.livroId;
    this.usuario = null;
    this.ouvintes = [];
  }

  async iniciar() {
    try { this.usuario = JSON.parse(localStorage.getItem("leitura-coletiva:usuario")); } catch { this.usuario = null; }
    window.addEventListener("storage", (e) => { if (e.key === this.chave) this.ouvintes.forEach((cb) => cb()); });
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

  async abrirPdf(caminho) {
    // sem servidor não há como ler o Storage: mostra o livro de exemplo
    if (caminho.startsWith("storage:")) return { url: "livros/exemplo.pdf" };
    return { url: caminho };
  }

  #ler() {
    try { return JSON.parse(localStorage.getItem(this.chave)) || []; } catch { return []; }
  }
  #gravar(lista) { localStorage.setItem(this.chave, JSON.stringify(lista)); }
  #id() { return (crypto.randomUUID && crypto.randomUUID()) || String(Date.now() + Math.random()); }

  async listar() { return this.#ler(); }

  async criar(dados) {
    const lista = this.#ler();
    const a = {
      ...dados, id: this.#id(), livro_id: this.livroId, autor_id: this.usuario.id,
      autor_nome: this.usuario.nome, criado_em: new Date().toISOString(), editado_em: null, respostas: [],
    };
    lista.push(a);
    this.#gravar(lista);
    return a;
  }

  async editar(id, campos) {
    const lista = this.#ler();
    const a = lista.find((x) => x.id === id);
    if (a) Object.assign(a, campos, { editado_em: new Date().toISOString() });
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

  assinar(cb) { this.ouvintes.push(cb); }
}
