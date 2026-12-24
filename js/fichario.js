// Aba "Fichas": fichário à maneira do Zettelkasten de Luhmann.
// Cada ficha tem um número de posição (1, 1a, 1a1, 1b, 2…): ramificar cria 1a a partir de 1,
// seguir cria 1b a partir de 1a. Ligações entre fichas são escritas no texto como [[1a]].
// A ficha nasce pessoal e pode ser publicada no fichário do grupo.

import { h, aviso, tempoRelativo } from "./util.js";
import { icone } from "./icones.js";

// ------------------------------------------------------------ números
export function partes(n) {
  return (n.match(/\d+|[a-z]+/g) || []).map((p) => (/\d/.test(p) ? Number(p) : p));
}

export function compararNumeros(a, b) {
  const pa = partes(a), pb = partes(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    if (pa[i] === pb[i]) continue;
    if (typeof pa[i] === "number") return pa[i] - pb[i];
    return pa[i].length - pb[i].length || (pa[i] < pb[i] ? -1 : 1);
  }
  return 0;
}

// a, b, … y, za, zb, … (sempre em ordem alfabética)
function letra(i) { return "z".repeat(Math.floor(i / 25)) + "abcdefghijklmnopqrstuvwxy"[i % 25]; }

export function pai(n) {
  const p = n.match(/\d+|[a-z]+/g) || [];
  return p.length > 1 ? p.slice(0, -1).join("") : null;
}

// Candidatos em ordem, para cada jeito de criar uma ficha
function* candidatos(tipo, base, ocupados) {
  if (tipo === "topo" || !base) {
    let max = 0;
    for (const n of ocupados) max = Math.max(max, partes(n)[0] || 0);
    for (let i = max + 1; ; i++) yield String(i);
  }
  const ultimo = partes(base).at(-1);
  if (tipo === "seguir") {
    const raiz = base.slice(0, base.length - String(ultimo).length);
    if (typeof ultimo === "number") {
      for (let i = ultimo + 1; ; i++) yield raiz + i;
    }
    const idx = (s) => { let k = 0; while (letra(k) !== s && k < 2000) k++; return k; };
    for (let k = idx(ultimo) + 1; ; k++) yield raiz + letra(k);
  }
  // ramificar
  if (typeof ultimo === "number") for (let k = 0; ; k++) yield base + letra(k);
  for (let i = 1; ; i++) yield base + i;
}

export function proximoNumero(tipo, base, ocupados) {
  const usados = new Set(ocupados);
  for (const c of candidatos(tipo, base, usados)) if (!usados.has(c)) return c;
}

const RE_LIGACAO = /\[\[\s*([0-9]+(?:[a-z]+[0-9]+)*[a-z]*)\s*\]\]/g;
export function ligacoesDe(texto) {
  return [...new Set([...(texto || "").matchAll(RE_LIGACAO)].map((m) => m[1]))];
}

// ------------------------------------------------------------ painel
export class Fichario {
  constructor({ store, container, anotacoes, leitura, grupo, irParaFonte }) {
    Object.assign(this, { store, container, anotacoes, leitura, grupo, irParaFonte });
    this.fichas = [];
    this.vista = "sequencia"; // sequencia | indice | ficha | editor
    this.filtro = "todas";     // todas | minhas | grupo
    this.busca = "";
    this.aberta = null;
    this.rascunho = null;
    this.fontePendente = null;
    this.confirmando = null;
    this.indisponivel = false;
  }

  get eu() { return this.store.usuario?.id; }
  #porNumero(n) { return this.fichas.find((f) => f.numero === n); }
  #minha(f) { return f.autor_id === this.eu; }

  async carregar() {
    const lista = await this.store.listarFichas(this.leitura.grupo_id || null);
    this.indisponivel = lista === null;
    this.fichas = (lista || []).sort((a, b) => compararNumeros(a.numero, b.numero));
    if (this.aberta) this.aberta = this.fichas.find((f) => f.id === this.aberta.id) || null;
    if (this.vista === "ficha" && !this.aberta) this.vista = "sequencia";
  }

  async recarregar() {
    await this.carregar();
    if (this.container.offsetParent && this.vista !== "editor") this.renderizar();
  }

  // chamado pelo botão "Levar para o fichário" de uma nota
  async levarGrifo(a) {
    this.fontePendente = {
      anotacao_id: a.id, livro_id: this.leitura.id, titulo: this.leitura.titulo,
      pagina: a.pagina, trecho: (a.trecho || "").slice(0, 600), autor: a.autor_nome || "",
    };
    await this.carregar();
    this.novaFicha("topo", null, a.autor_id === this.eu ? a.nota || "" : "");
  }

  novaFicha(tipo, base, texto = "") {
    this.rascunho = {
      tipo, base, titulo: "", texto, palavras: [], publica: false,
      fontes: this.fontePendente ? [this.fontePendente] : [],
    };
    this.fontePendente = null;
    this.vista = "editor";
    this.renderizar();
    this.container.querySelector(".editor-ficha input[name=titulo]")?.focus();
  }

  abrir(f) {
    this.aberta = f;
    this.vista = "ficha";
    this.confirmando = null;
    this.renderizar();
    this.container.scrollTop = 0;
  }

  abrirNumero(n) {
    const f = this.#porNumero(n);
    if (f) this.abrir(f);
    else aviso(`A ficha ${n} não existe ou é pessoal de outra pessoa.`);
  }

  renderizar() {
    const c = this.container;
    c.replaceChildren();
    if (this.indisponivel) {
      c.append(h("p", { class: "painel-vazio" },
        "O fichário precisa da versão nova do banco. Rode de novo o arquivo supabase/schema.sql no SQL Editor do Supabase."));
      return;
    }
    if (this.vista === "editor") return c.append(this.#editor());
    if (this.vista === "ficha" && this.aberta) return c.append(this.#ficha(this.aberta));
    c.append(this.#topo());
    c.append(this.vista === "indice" ? this.#indice() : this.#sequencia());
  }

  // ------------------------------------------------------------ lista
  #visiveis() {
    const b = this.busca.trim().toLowerCase();
    return this.fichas.filter((f) => {
      if (this.filtro === "minhas" && !this.#minha(f)) return false;
      if (this.filtro === "grupo" && !f.publica) return false;
      if (!b) return true;
      return [f.numero, f.titulo, f.texto, f.autor_nome, ...(f.palavras || [])].join(" ").toLowerCase().includes(b);
    });
  }

  #topo() {
    const nomeFichario = this.grupo ? `Fichário · ${this.grupo.nome}` : "Fichário · leituras abertas";
    const busca = h("input", { class: "campo-texto", placeholder: "Buscar nas fichas…", value: this.busca });
    busca.addEventListener("input", () => {
      this.busca = busca.value;
      const lista = this.container.querySelector(".lista-fichas, .indice-fichas");
      lista?.replaceWith(this.vista === "indice" ? this.#indice() : this.#sequencia());
    });
    const filtro = h("select", { class: "filtro-fichas" },
      h("option", { value: "todas" }, "Todas que posso ver"),
      h("option", { value: "minhas" }, "Só as minhas (pessoais)"),
      h("option", { value: "grupo" }, "Publicadas no grupo"));
    filtro.value = this.filtro;
    filtro.addEventListener("change", () => { this.filtro = filtro.value; this.renderizar(); });
    const aba = (v, rotulo) => h("button", {
      class: "aba-mini" + (this.vista === v ? " ativa" : ""), onclick: () => { this.vista = v; this.renderizar(); },
    }, rotulo);
    return h("div", { class: "topo-fichas" },
      h("div", { class: "linha-fichario" },
        h("strong", { class: "nome-fichario" }, nomeFichario),
        h("button", { class: "btn-pequeno", onclick: () => this.novaFicha("topo", null) }, "+ Nova ficha")),
      this.fontePendente ? h("p", { class: "dica" }, "Grifo escolhido. Crie uma ficha ou abra uma sua e clique em “Anexar grifo”.") : null,
      busca,
      h("div", { class: "linha-fichario" }, h("div", { class: "abas-mini" }, aba("sequencia", "Sequência"), aba("indice", "Índice")), filtro),
    );
  }

  #sequencia() {
    const lista = this.#visiveis();
    if (!this.fichas.length) {
      return h("div", { class: "lista-fichas" },
        h("p", { class: "painel-vazio" },
          "Nenhuma ficha ainda. Abra uma nota e clique em “Levar para o fichário”, ou crie uma ficha nova."),
        h("p", { class: "dica" },
          "Como no Zettelkasten de Luhmann, cada ficha tem um número de posição: 1, 2, 3… Para desenvolver uma ideia, ",
          "ramifique (1 → 1a → 1a1) ou siga a sequência (1a → 1b). Ligue fichas distantes escrevendo [[número]] no texto."));
    }
    if (!lista.length) return h("div", { class: "lista-fichas" }, h("p", { class: "painel-vazio" }, "Nenhuma ficha com esse filtro."));
    return h("div", { class: "lista-fichas" }, ...lista.map((f) => {
      const nivel = partes(f.numero).length - 1;
      return h("button", { class: "item-ficha", style: { "--nivel": nivel }, onclick: () => this.abrir(f) },
        h("span", { class: "num-ficha" }, f.numero),
        h("span", { class: "titulo-ficha" }, f.titulo || (f.texto || "").split("\n")[0].slice(0, 80) || "(sem título)"),
        h("span", { class: "meta-ficha" },
          f.publica ? null : h("span", { title: "Pessoal" }, icone("cadeado")),
          !this.#minha(f) ? ` ${f.autor_nome}` : "",
          ligacoesDe(f.texto).length ? h("span", { title: "Ligações" }, " ", icone("ligacao"), ligacoesDe(f.texto).length) : null),
      );
    }));
  }

  #indice() {
    const mapa = new Map();
    for (const f of this.#visiveis()) {
      for (const p of f.palavras || []) {
        const k = p.toLowerCase();
        if (!mapa.has(k)) mapa.set(k, { nome: p, fichas: [] });
        mapa.get(k).fichas.push(f);
      }
    }
    const itens = [...mapa.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
    if (!itens.length) {
      return h("div", { class: "indice-fichas" }, h("p", { class: "painel-vazio" },
        "O índice reúne as palavras-chave das fichas, como o registro de Luhmann: cada palavra aponta para algumas fichas de entrada."));
    }
    return h("div", { class: "indice-fichas" }, ...itens.map((it) => h("div", { class: "entrada-indice" },
      h("span", { class: "palavra-indice" }, it.nome),
      h("span", { class: "nums-indice" }, ...it.fichas.map((f) =>
        h("button", { class: "num-ficha", title: f.titulo, onclick: () => this.abrir(f) }, f.numero))),
    )));
  }

  // ------------------------------------------------------------ uma ficha
  #textoComLigacoes(texto) {
    const blocos = (texto || "").split(/\n{2,}/);
    return blocos.map((b) => {
      const p = h("p", {});
      const texto = (t) => t.split("\n").forEach((linha, i) => { if (i) p.append(h("br")); p.append(linha); });
      let ult = 0;
      for (const m of b.matchAll(RE_LIGACAO)) {
        texto(b.slice(ult, m.index));
        const existe = !!this.#porNumero(m[1]);
        p.append(h("button", {
          class: "ligacao" + (existe ? "" : " quebrada"),
          title: existe ? this.#porNumero(m[1]).titulo || "" : "Ficha inexistente ou pessoal de outra pessoa",
          onclick: () => this.abrirNumero(m[1]),
        }, icone("seta-dir"), m[1]));
        ult = m.index + m[0].length;
      }
      texto(b.slice(ult));
      return p;
    });
  }

  #ficha(f) {
    const minha = this.#minha(f);
    const citadaEm = this.fichas.filter((x) => x.id !== f.id && ligacoesDe(x.texto).includes(f.numero));
    const ligaA = ligacoesDe(f.texto).map((n) => this.#porNumero(n)).filter(Boolean);
    const p = pai(f.numero) && this.#porNumero(pai(f.numero));
    const filhos = this.fichas.filter((x) => pai(x.numero) === f.numero);
    const idx = this.fichas.indexOf(f);
    const ant = this.fichas[idx - 1], prox = this.fichas[idx + 1];
    const linkFicha = (x) => h("button", { class: "link-ficha", onclick: () => this.abrir(x) },
      h("span", { class: "num-ficha" }, x.numero), " ", x.titulo || "(sem título)");
    const confirmar = this.confirmando === f.id;

    return h("article", { class: "ficha-aberta" + (f.publica ? "" : " pessoal") },
      h("div", { class: "nav-ficha" },
        h("button", { class: "btn-link", onclick: () => { this.vista = "sequencia"; this.renderizar(); } }, icone("seta-esq"), " Fichário"),
        h("span", {},
          ant ? h("button", { class: "btn-link", title: "Ficha anterior na sequência", onclick: () => this.abrir(ant) }, icone("chevron-left"), ant.numero) : null,
          prox ? h("button", { class: "btn-link", title: "Próxima ficha na sequência", onclick: () => this.abrir(prox) }, prox.numero, icone("chevron-right")) : null)),
      h("div", { class: "cabeca-ficha" },
        h("span", { class: "num-ficha grande" }, f.numero),
        h("div", {},
          h("h3", {}, f.titulo || "(sem título)"),
          h("div", { class: "meta-ficha" },
            f.publica ? [icone("pessoas"), " Publicada no grupo · "] : [icone("cadeado"), " Pessoal · "],
            minha ? "você" : f.autor_nome, " · ", tempoRelativo(f.editado_em || f.criado_em)))),
      h("div", { class: "texto-ficha" }, ...this.#textoComLigacoes(f.texto)),
      (f.palavras || []).length ? h("div", { class: "palavras-ficha" }, ...f.palavras.map((w) =>
        h("button", { class: "chip-palavra", onclick: () => { this.busca = w; this.vista = "indice"; this.renderizar(); } }, w))) : null,
      (f.fontes || []).length ? h("div", { class: "secao-ficha" }, h("h4", {}, "Fontes"),
        ...f.fontes.map((fo) => h("button", { class: "fonte-ficha", onclick: () => this.irParaFonte(fo) },
          h("q", {}, fo.trecho), h("span", {}, ` ${fo.titulo}, p. ${fo.pagina}`)))) : null,
      p || filhos.length ? h("div", { class: "secao-ficha" }, h("h4", {}, "Na sequência"),
        p ? h("div", {}, "Vem de ", linkFicha(p)) : null,
        ...filhos.map((x) => h("div", { class: "filho-ficha" }, icone("ramo"), " ", linkFicha(x)))) : null,
      ligaA.length ? h("div", { class: "secao-ficha" }, h("h4", {}, "Liga-se a"), ...ligaA.map(linkFicha)) : null,
      citadaEm.length ? h("div", { class: "secao-ficha" }, h("h4", {}, "Citada em"), ...citadaEm.map(linkFicha)) : null,
      h("div", { class: "acoes-ficha-aberta" },
        h("button", { class: "btn-pequeno", title: "Desenvolver esta ideia numa ficha subordinada", onclick: () => this.novaFicha("ramificar", f.numero) },
          `+ Ramificar (${proximoNumero("ramificar", f.numero, this.fichas.map((x) => x.numero))})`),
        h("button", { class: "btn-pequeno secundario", title: "Continuar a sequência no mesmo nível", onclick: () => this.novaFicha("seguir", f.numero) },
          `+ Seguir (${proximoNumero("seguir", f.numero, this.fichas.map((x) => x.numero))})`)),
      minha ? h("div", { class: "acoes-dono" },
        h("button", { class: "btn-link", onclick: () => this.#editar(f) }, "Editar"),
        h("button", { class: "btn-link", onclick: () => this.#alternarPublica(f) }, f.publica ? "Tornar pessoal" : "Publicar no grupo"),
        this.fontePendente ? h("button", { class: "btn-link", onclick: () => this.#anexar(f) }, "Anexar grifo") : null,
        h("button", {
          class: "btn-link apagar" + (confirmar ? " perigo" : ""),
          onclick: async () => {
            if (!confirmar) { this.confirmando = f.id; return this.renderizar(); }
            try { await this.store.apagarFicha(f.id); this.vista = "sequencia"; this.aberta = null; await this.recarregar(); this.renderizar(); }
            catch (e) { aviso("Não foi possível apagar: " + (e.message || e), "erro"); }
          },
        }, confirmar ? "Apagar mesmo?" : "Apagar"),
      ) : null,
    );
  }

  async #alternarPublica(f) {
    try {
      Object.assign(f, await this.store.editarFicha(f.id, { publica: !f.publica }));
      aviso(f.publica ? "Ficha publicada no fichário do grupo." : "A ficha agora é só sua.");
      this.renderizar();
    } catch (e) { aviso("Não foi possível: " + (e.message || e), "erro"); }
  }

  async #anexar(f) {
    try {
      const fontes = [...(f.fontes || []).filter((x) => x.anotacao_id !== this.fontePendente.anotacao_id), this.fontePendente];
      Object.assign(f, await this.store.editarFicha(f.id, { fontes }));
      this.fontePendente = null;
      aviso("Grifo anexado à ficha " + f.numero + ".");
      this.renderizar();
    } catch (e) { aviso("Não foi possível: " + (e.message || e), "erro"); }
  }

  #editar(f) {
    this.rascunho = { id: f.id, numero: f.numero, titulo: f.titulo, texto: f.texto, palavras: [...(f.palavras || [])], publica: f.publica, fontes: [...(f.fontes || [])] };
    this.vista = "editor";
    this.renderizar();
  }

  // ------------------------------------------------------------ editor
  #editor() {
    const r = this.rascunho;
    const ocupados = this.fichas.map((x) => x.numero);
    const numero = r.id ? r.numero : proximoNumero(r.tipo, r.base, ocupados);
    const form = h("form", { class: "editor-ficha" });
    const titulo = h("input", { name: "titulo", class: "campo-texto", maxlength: 200, placeholder: "Título (a ideia em uma linha)", value: r.titulo || "" });
    const texto = h("textarea", { name: "texto", class: "campo-texto", rows: 9, maxlength: 20000,
      placeholder: "Escreva a ideia com suas palavras. Para ligar a outra ficha, escreva [[1a]]." });
    texto.value = r.texto || "";
    const palavras = h("input", { name: "palavras", class: "campo-texto", placeholder: "Palavras-chave, separadas por vírgula", value: (r.palavras || []).join(", ") });
    const publica = h("input", { type: "checkbox", name: "publica" });
    publica.checked = !!r.publica;
    const fontes = h("div", { class: "fontes-editor" }, ...(r.fontes || []).map((fo, i) => h("div", { class: "fonte-ficha" },
      h("q", {}, fo.trecho), h("span", {}, ` ${fo.titulo}, p. ${fo.pagina} `),
      h("button", { type: "button", class: "btn-link apagar", onclick: () => { r.fontes.splice(i, 1); this.#guardar(form); this.renderizar(); } }, "tirar"))));
    const sugestoes = h("div", { class: "sugestoes-ligacao" });
    texto.addEventListener("input", () => {
      // ao digitar "[[", mostra as fichas para ligar
      const antes = texto.value.slice(0, texto.selectionStart);
      const m = antes.match(/\[\[([0-9a-z]*)$/);
      sugestoes.replaceChildren();
      if (!m) return;
      const alvo = this.fichas.filter((x) => x.numero.startsWith(m[1])).slice(0, 8);
      for (const x of alvo) {
        sugestoes.append(h("button", { type: "button", class: "link-ficha", onclick: () => {
          const pos = texto.selectionStart;
          texto.value = antes.slice(0, antes.length - m[1].length) + x.numero + "]]" + texto.value.slice(pos);
          sugestoes.replaceChildren();
          texto.focus();
        } }, h("span", { class: "num-ficha" }, x.numero), " ", x.titulo || ""));
      }
    });
    const status = h("p", { class: "form-status" });
    form.append(
      h("div", { class: "cabeca-ficha" }, h("span", { class: "num-ficha grande" }, numero),
        h("div", { class: "dica" }, r.id ? "Editando a ficha." : r.tipo === "ramificar" ? `Ramifica a ficha ${r.base}.` : r.tipo === "seguir" ? `Segue a ficha ${r.base}.` : "Nova linha de pensamento.")),
      titulo, texto, sugestoes, palavras,
      (r.fontes || []).length ? h("div", {}, h("h4", {}, "Fontes"), fontes) : null,
      h("label", { class: "linha-check" }, publica, this.grupo ? ` Publicar no fichário do grupo ${this.grupo.nome}` : " Publicar para todos que leem as leituras abertas"),
      h("p", { class: "dica" }, "Sem marcar, a ficha é só sua (pessoal). Você pode publicar depois."),
      h("div", { class: "botoes-editor" },
        h("button", { type: "button", class: "btn-link", onclick: () => { this.vista = r.id ? "ficha" : "sequencia"; this.rascunho = null; this.renderizar(); } }, "Cancelar"),
        h("button", { type: "submit", class: "btn-pequeno" }, "Salvar ficha")),
      status,
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      this.#guardar(form);
      if (!r.titulo && !r.texto) { status.textContent = "Escreva um título ou um texto."; return; }
      const campos = { titulo: r.titulo, texto: r.texto, palavras: r.palavras, publica: r.publica, fontes: r.fontes };
      try {
        let f;
        if (r.id) f = await this.store.editarFicha(r.id, campos);
        else {
          // o número pode estar ocupado por uma ficha pessoal de outra pessoa: tenta o seguinte
          const tentados = [...ocupados];
          for (let i = 0; i < 30 && !f; i++) {
            const n = proximoNumero(r.tipo, r.base, tentados);
            try { f = await this.store.criarFicha({ ...campos, numero: n, grupo_id: this.leitura.grupo_id || null }); }
            catch (err) { if (err.ocupado) tentados.push(n); else throw err; }
          }
        }
        this.rascunho = null;
        await this.carregar();
        this.abrir(this.fichas.find((x) => x.id === f.id) || f);
      } catch (err) { status.textContent = "Não foi possível salvar: " + (err.message || err); }
    });
    return form;
  }

  #guardar(form) {
    const r = this.rascunho;
    r.titulo = form.titulo.value.trim();
    r.texto = form.texto.value.trim();
    r.palavras = [...new Set(form.palavras.value.split(",").map((s) => s.trim()).filter(Boolean))].slice(0, 20);
    r.publica = form.publica.checked;
  }
}
