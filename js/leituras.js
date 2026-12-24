// Aba lateral esquerda: escolher a leitura, adicionar novas e cuidar dos grupos.

import { h, aviso } from "./util.js";
import { icone } from "./icones.js";

export class GavetaLeituras {
  constructor({ store, el, botao, atual, leituras, grupos }) {
    Object.assign(this, { store, el, atual, leituras });
    this.grupos = grupos || [];
    this.lista = el.querySelector("#lista-leituras");
    this.form = el.querySelector("#form-leitura");
    this.listaGrupos = el.querySelector("#lista-grupos");
    this.statusGrupos = el.querySelector(".grupos-status");
    this.confirmando = null;
    this.abertoGrupo = null;
    botao.addEventListener("click", () => (el.hidden ? this.abrir() : this.fechar()));
    el.querySelector("#fechar-leituras").addEventListener("click", () => this.fechar());
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !el.hidden) this.fechar(); });

    if (store.demo) el.querySelector("#nova-leitura").hidden = true;
    // banco sem a parte 3 do schema.sql: esconde os grupos
    if (grupos === null) el.querySelector("#secao-grupos").hidden = true;
    this.form.addEventListener("submit", (e) => this.#adicionar(e));
    el.querySelector("#form-grupo").addEventListener("submit", (e) => this.#criarGrupo(e));
    el.querySelector("#form-convite").addEventListener("submit", (e) => this.#entrar(e));
  }

  async abrir() {
    this.el.hidden = false;
    document.body.classList.add("gaveta-aberta");
    await this.renderizar();
  }

  fechar() {
    this.el.hidden = true;
    document.body.classList.remove("gaveta-aberta");
  }

  #souAdmin(g) {
    const eu = this.store.usuario?.id;
    return !!g?.membros?.some((m) => m.usuario_id === eu && m.papel === "admin");
  }

  async recarregar() {
    this.leituras = await this.store.listarLeituras();
    const g = await this.store.listarGrupos();
    if (g) this.grupos = g;
    await this.renderizar();
  }

  async renderizar() {
    let progresso = [];
    try { progresso = await this.store.meusProgressos(); } catch {}
    const pct = new Map(progresso.map((p) => [p.livro_id, p.total ? Math.round((p.pagina_max / p.total) * 100) : 0]));

    // leituras separadas por grupo; as sem grupo ficam em "Abertas a todos"
    const secoes = this.grupos.map((g) => ({ g, itens: this.leituras.filter((l) => l.grupo_id === g.id) }));
    const abertas = this.leituras.filter((l) => !l.grupo_id || !this.grupos.some((g) => g.id === l.grupo_id));
    const blocos = [];
    for (const { g, itens } of secoes) {
      blocos.push(h("div", { class: "titulo-secao" }, icone("pessoas"), " " + g.nome));
      blocos.push(...(itens.length ? itens.map((l) => this.#item(l, pct)) : [h("p", { class: "vazio-secao" }, "Nenhuma leitura neste grupo ainda.")]));
    }
    if (abertas.length) {
      if (this.grupos.length) blocos.push(h("div", { class: "titulo-secao" }, icone("mundo"), " Abertas a todos"));
      blocos.push(...abertas.map((l) => this.#item(l, pct)));
    }
    if (!this.leituras.length) {
      blocos.push(h("p", { class: "vazio-secao" }, "Você ainda não tem leituras. Entre num grupo com o código de convite ou crie um grupo e adicione um PDF."));
    }
    this.lista.replaceChildren(...blocos);
    this.#renderizarGrupos();
    this.#opcoesGrupo(this.form.grupo, this.atual?.grupo_id || this.grupos[0]?.id || "");
  }

  #opcoesGrupo(select, valor) {
    select.replaceChildren(
      ...this.grupos.map((g) => h("option", { value: g.id }, "Grupo: " + g.nome)),
      h("option", { value: "" }, "Qualquer pessoa com conta no site"),
    );
    select.value = valor || "";
  }

  #item(l, pct) {
    const eu = this.store.usuario?.id;
    const atual = l.id === this.atual?.id;
    const p = pct.get(l.id) || 0;
    const confirmar = this.confirmando === l.id;
    const grupo = this.grupos.find((g) => g.id === l.grupo_id);
    const podeMudar = !this.store.demo && l.criado_em !== "1970-01-01T00:00:00Z" && (l.criado_por === eu || this.#souAdmin(grupo));
    let mover = null;
    if (podeMudar && this.grupos.length) {
      mover = h("select", { class: "mover-grupo", title: "Quem pode ler esta leitura" });
      this.#opcoesGrupo(mover, l.grupo_id || "");
      mover.addEventListener("change", async () => {
        try {
          await this.store.moverLeitura(l.id, mover.value || null);
          aviso("Leitura movida.");
          await this.recarregar();
        } catch (e) { aviso("Não foi possível mover: " + (e.message || e), "erro"); }
      });
    }
    return h("div", { class: "item-leitura" + (atual ? " atual" : "") },
      h("a", { href: "?leitura=" + encodeURIComponent(l.id), class: "link-leitura" },
        h("span", { class: "leitura-titulo" }, l.titulo),
        l.autor ? h("span", { class: "leitura-autor" }, l.autor) : null,
        h("span", { class: "leitura-progresso" },
          h("span", { class: "mini-trilho" }, h("span", { style: { width: p + "%" } })),
          `${p}% lido`),
      ),
      mover || podeMudar && !atual ? h("div", { class: "acoes-leitura" },
        mover,
        podeMudar && !atual ? h("button", {
          class: "btn-link apagar" + (confirmar ? " perigo" : ""),
          title: "Tirar da lista (as notas continuam guardadas)",
          onclick: async () => {
            if (!confirmar) { this.confirmando = l.id; return this.renderizar(); }
            try {
              await this.store.apagarLeitura(l.id);
              this.leituras = this.leituras.filter((x) => x.id !== l.id);
              this.confirmando = null;
              this.renderizar();
            } catch (e) { aviso("Não foi possível remover: " + (e.message || e), "erro"); }
          },
        }, confirmar ? "Tirar da lista?" : "Remover") : null,
      ) : null,
    );
  }

  // ------------------------------------------------------------ grupos
  #link(g) {
    return `${location.origin}${location.pathname}?convite=${g.codigo}`;
  }

  #renderizarGrupos() {
    const eu = this.store.usuario?.id;
    const secao = this.el.querySelector("#secao-grupos");
    if (!this.grupos.length) secao.open = true;
    this.listaGrupos.replaceChildren(...this.grupos.map((g) => {
      const admin = this.#souAdmin(g);
      const aberto = this.abertoGrupo === g.id;
      const membros = [...(g.membros || [])].sort((a, b) => (a.papel === b.papel ? a.nome.localeCompare(b.nome) : a.papel === "admin" ? -1 : 1));
      return h("div", { class: "cartao-grupo" + (aberto ? " aberto" : "") },
        h("button", { class: "cabeca-grupo", onclick: () => { this.abertoGrupo = aberto ? null : g.id; this.#renderizarGrupos(); } },
          h("span", { class: "nome-grupo" }, g.nome),
          h("span", { class: "info-grupo" }, `${membros.length} ${membros.length === 1 ? "pessoa" : "pessoas"}${admin ? " · você administra" : ""}`),
          h("span", { class: "seta" }, aberto ? "▾" : "▸"),
        ),
        aberto ? h("div", { class: "corpo-grupo" },
          admin ? h("div", { class: "convite" },
            h("span", { class: "rotulo" }, "Link de convite"),
            h("input", { class: "link-convite", readonly: true, value: this.#link(g), onclick: (e) => e.target.select() }),
            h("div", { class: "linha-botoes" },
              h("button", { class: "btn-pequeno", onclick: () => this.#copiar(this.#link(g)) }, "Copiar link"),
              h("span", { class: "codigo" }, "código ", h("b", {}, g.codigo)),
              h("button", { class: "btn-link", title: "O link antigo deixa de funcionar", onclick: () => this.#novoCodigo(g) }, "Gerar novo"),
            ),
          ) : null,
          h("ul", { class: "membros" }, ...membros.map((m) => h("li", {},
            h("span", {}, m.nome || "(sem nome)", m.papel === "admin" ? h("small", {}, " admin") : null, m.usuario_id === eu ? h("small", {}, " (você)") : null),
            admin && m.usuario_id !== eu ? h("button", { class: "btn-link apagar", onclick: () => this.#remover(g, m) }, "Remover") : null,
          ))),
          h("button", { class: "btn-link apagar", onclick: () => this.#remover(g, { usuario_id: eu, nome: "você" }) }, "Sair do grupo"),
        ) : null,
      );
    }));
  }

  async #copiar(texto) {
    try { await navigator.clipboard.writeText(texto); aviso("Link copiado. Mande para quem você quer convidar."); }
    catch { aviso("Selecione o link e copie."); }
  }

  async #novoCodigo(g) {
    try { g.codigo = await this.store.novoCodigo(g.id); this.#renderizarGrupos(); aviso("Novo link gerado. O anterior não funciona mais."); }
    catch (e) { aviso("Não foi possível: " + (e.message || e), "erro"); }
  }

  async #remover(g, m) {
    const eu = this.store.usuario?.id;
    const saindo = m.usuario_id === eu;
    const chave = g.id + ":" + m.usuario_id;
    if (this.confirmandoMembro !== chave) {
      this.confirmandoMembro = chave;
      this.statusGrupos.textContent = saindo
        ? `Clique de novo em "Sair do grupo" para sair de ${g.nome}. Você deixa de ver as leituras dele.`
        : `Clique de novo em "Remover" para tirar ${m.nome} de ${g.nome}.`;
      return;
    }
    this.confirmandoMembro = null;
    this.statusGrupos.textContent = "";
    try {
      await this.store.removerMembro(g.id, m.usuario_id);
      if (saindo) { location.reload(); return; }
      await this.recarregar();
    } catch (e) { aviso("Não foi possível: " + (e.message || e), "erro"); }
  }

  async #criarGrupo(e) {
    e.preventDefault();
    const f = e.target;
    try {
      const g = await this.store.criarGrupo(f.nome.value.trim());
      f.reset();
      this.abertoGrupo = g.id;
      await this.recarregar();
      this.statusGrupos.textContent = `Grupo "${g.nome}" criado. Copie o link de convite e mande para as pessoas.`;
    } catch (err) { this.statusGrupos.textContent = err.message || String(err); }
  }

  async #entrar(e) {
    e.preventDefault();
    const f = e.target;
    try {
      const g = await this.store.entrarNoGrupo(f.codigo.value);
      f.reset();
      await this.recarregar();
      this.statusGrupos.textContent = `Você entrou em "${g.nome}".`;
    } catch (err) { this.statusGrupos.textContent = err.message || String(err); }
  }

  // ------------------------------------------------------------ nova leitura
  async #adicionar(e) {
    e.preventDefault();
    const f = this.form;
    const status = f.querySelector(".form-status");
    const botao = f.querySelector("button[type=submit]");
    const arquivo = f.arquivo.files[0];
    if (!arquivo) return;
    if (arquivo.size > 50 * 1024 * 1024) {
      status.textContent = "O arquivo passa de 50 MB, o limite do plano gratuito do Supabase.";
      return;
    }
    botao.disabled = true;
    status.textContent = "Enviando o PDF…";
    try {
      const l = await this.store.criarLeitura({
        titulo: f.titulo.value.trim(), autor: f.autor.value.trim(), arquivo, grupoId: f.grupo.value || null,
      });
      status.textContent = "Pronto! Abrindo…";
      location.href = "?leitura=" + encodeURIComponent(l.id);
    } catch (err) {
      status.textContent = err.message || String(err);
      botao.disabled = false;
    }
  }
}
