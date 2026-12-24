// Grifos, sublinhados e comentários na margem (marginália).

import { icone } from "./icones.js";
import { h, tempoRelativo, dataCompleta, iniciais, corDaPessoa, aviso } from "./util.js";

export const CORES = [
  { id: "amarelo", nome: "Amarelo", hex: "#ffd400" },
  { id: "vermelho", nome: "Vermelho", hex: "#ff6666" },
  { id: "verde", nome: "Verde", hex: "#5fb236" },
  { id: "azul", nome: "Azul", hex: "#2ea8e5" },
  { id: "roxo", nome: "Roxo", hex: "#a28ae5" },
  { id: "magenta", nome: "Magenta", hex: "#e56eee" },
  { id: "laranja", nome: "Laranja", hex: "#f19837" },
  { id: "cinza", nome: "Cinza", hex: "#aaaaaa" },
];
const hexDaCor = (id) => (CORES.find((c) => c.id === id) || CORES[0]).hex;

export class Anotacoes {
  constructor({ livro, store, palco, barra, painel, painelLista, contador, filtroAutor, filtroCores, filtroTag }) {
    Object.assign(this, { livro, store, palco, barra, painel, painelLista, contador, filtroAutor, filtroCores, filtroTag });
    this.dados = [];
    this.ativa = null;
    this.editando = null;
    this.rascunhos = new Map();
    this.confirmando = null;
    this.filtro = { autor: "", cores: new Set(), tag: "" };
    this.tags = [];
    this.relacoes = [];
    this.ouvintesDados = [];
    this.estilo = localStorage.getItem("leitura-coletiva:estilo") || "grifo";
    this.selecaoAtual = null;

    livro.on("paginaCriada", (num, el) => this.#desenharGrifos(num, el));
    livro.texto.fonteAnotacoes = (num) => this.#daPagina(num).filter((a) => this.#passaFiltro(a));
    livro.on("mudanca", () => this.renderizarMargens());
    this.#montarBarra();
    this.#montarFiltros();
    this.#instalarEventos();
  }

  // ---------------------------------------------------------- dados
  aoMudarDados(cb) { this.ouvintesDados.push(cb); }

  async carregar() {
    try {
      const [dados, t] = await Promise.all([this.store.listar(), this.store.listarTags()]);
      this.dados = dados;
      this.tags = t.tags;
      this.relacoes = t.relacoes;
      this.tagsIndisponiveis = !!t.indisponivel;
    } catch (e) {
      console.error(e);
      aviso("Não foi possível carregar as notas: " + (e.message || e), "erro");
      return;
    }
    this.atualizarTudo();
  }

  // Recarrega quando outra pessoa muda algo (sem atrapalhar quem está digitando).
  agendarRecarga() {
    clearTimeout(this.timerRecarga);
    this.timerRecarga = setTimeout(() => this.carregar(), 400);
  }

  atualizarTudo() {
    for (const [num] of this.livro.cache) {
      const el = this.livro.elementoDaPagina(num);
      if (el) this.#desenharGrifos(num, el);
    }
    this.livro.texto.ativa = this.ativa;
    if (this.livro.modo === "texto") this.livro.texto.redesenhar();
    this.renderizarMargens();
    this.#atualizarFiltroAutores();
    if (!this.painel.hidden) this.renderizarPainel();
    this.contador.textContent = this.dados.length;
    this.ouvintesDados.forEach((cb) => cb());
  }

  tagPorId(id) { return this.tags.find((t) => t.id === id); }

  #daPagina(num) {
    return this.dados
      .filter((a) => a.pagina === num)
      .sort((a, b) => topo(a) - topo(b) || a.criado_em.localeCompare(b.criado_em));
  }

  #meu(obj) { return this.store.usuario && obj.autor_id === this.store.usuario.id; }

  // ---------------------------------------------------------- grifos no texto
  #desenharGrifos(num, el) {
    const camada = el.querySelector(".camada-grifos");
    if (!camada) return;
    camada.replaceChildren();
    for (const a of this.#daPagina(num)) {
      for (const r of a.retangulos) {
        camada.append(
          h("div", {
            class: `grifo ${a.estilo === "sublinhado" ? "sublinhado" : "marca"}${a.id === this.ativa ? " ativo" : ""}`,
            dataset: { id: a.id },
            style: {
              left: r.x * 100 + "%", top: r.y * 100 + "%", width: r.w * 100 + "%", height: r.h * 100 + "%",
              "--cor": hexDaCor(a.cor),
            },
          })
        );
      }
    }
  }

  #marcarGrifos(id, classe, ligar) {
    document.querySelectorAll(`.grifo[data-id="${CSS.escape(id)}"], .marca-texto[data-id="${CSS.escape(id)}"]`).forEach((g) => g.classList.toggle(classe, ligar));
  }

  #pulsar(id) {
    const gs = document.querySelectorAll(`.grifo[data-id="${CSS.escape(id)}"], .marca-texto[data-id="${CSS.escape(id)}"]`);
    gs.forEach((g) => { g.classList.remove("pulso"); void g.offsetWidth; g.classList.add("pulso"); });
  }

  // ---------------------------------------------------------- barra de seleção
  #montarBarra() {
    const cores = this.barra.querySelector(".cores");
    for (const c of CORES) {
      cores.append(
        h("button", {
          class: "cor", title: `${c.nome}`, style: { "--cor": c.hex },
          onpointerdown: (e) => e.preventDefault(),
          onmousedown: (e) => e.preventDefault(),
          onclick: () => this.#criarDaSelecao(c.id),
        })
      );
    }
    this.barra.querySelectorAll(".estilo").forEach((b) => {
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("pointerdown", (e) => e.preventDefault());
      b.addEventListener("click", () => {
        this.estilo = b.dataset.estilo;
        localStorage.setItem("leitura-coletiva:estilo", this.estilo);
        this.#atualizarBotoesEstilo();
      });
    });
    this.barra.querySelector(".fechar-barra")?.addEventListener("click", () => {
      this.#esconderBarra();
      window.getSelection()?.removeAllRanges();
    });
    this.#atualizarBotoesEstilo();
  }

  #atualizarBotoesEstilo() {
    this.barra.querySelectorAll(".estilo").forEach((b) => b.classList.toggle("ligado", b.dataset.estilo === this.estilo));
  }

  #avaliarSelecao() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) {
      // no celular, tocar num botão da barra pode desfazer a seleção antes do clique:
      // a barra só some quando a pessoa toca fora dela
      if (this.toque && !this.barra.hidden) return;
      return this.#esconderBarra();
    }
    const range = sel.getRangeAt(0);
    const noInicio = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    if (noInicio?.closest(".coluna-texto")) {
      const r = this.livro.texto.selecao(range);
      const trecho = sel.toString().replace(/\s+/g, " ").trim();
      if (!r || !trecho) return this.#esconderBarra();
      this.selecaoAtual = { pagina: r.pagina, retangulos: juntarLinhas(r.brutos), trecho: trecho.slice(0, 2000) };
      return this.#mostrarBarra(range);
    }
    const camadaTexto = noInicio?.closest(".textLayer");
    const pagEl = noInicio?.closest(".slot .pagina, .caixa-pagina .pagina");
    if (!camadaTexto || !pagEl) return this.#esconderBarra();
    const miolo = pagEl.querySelector(".pagina-miolo");
    const R = miolo.getBoundingClientRect();
    const brutos = [];
    for (const r of range.getClientRects()) {
      const x1 = Math.max(r.left, R.left), x2 = Math.min(r.right, R.right);
      const y1 = Math.max(r.top, R.top), y2 = Math.min(r.bottom, R.bottom);
      if (x2 - x1 < 1 || y2 - y1 < 2) continue;
      brutos.push({ x: (x1 - R.left) / R.width, y: (y1 - R.top) / R.height, w: (x2 - x1) / R.width, h: (y2 - y1) / R.height });
    }
    const retangulos = juntarLinhas(brutos);
    const trecho = sel.toString().replace(/\s+/g, " ").trim();
    if (!retangulos.length || !trecho) return this.#esconderBarra();
    this.selecaoAtual = { pagina: Number(pagEl.dataset.pagina), retangulos, trecho: trecho.slice(0, 2000) };
    this.#mostrarBarra(range);
  }

  #mostrarBarra(range) {
    const b = range.getBoundingClientRect();
    const barra = this.barra;
    barra.hidden = false;
    // no celular a barra fica presa embaixo, longe do menu nativo (copiar, compartilhar...)
    barra.classList.toggle("acoplada", !!this.toque);
    if (this.toque) {
      barra.style.left = "";
      barra.style.top = "";
      return;
    }
    const bw = barra.offsetWidth, bh = barra.offsetHeight;
    let x = b.left + b.width / 2 - bw / 2;
    x = Math.max(8, Math.min(window.innerWidth - bw - 8, x));
    let y = b.top - bh - 10;
    if (y < 56) y = b.bottom + 10;
    barra.style.left = x + "px";
    barra.style.top = y + "px";
  }

  #esconderBarra() {
    this.barra.hidden = true;
    this.selecaoAtual = null;
  }

  async #criarDaSelecao(cor) {
    const s = this.selecaoAtual;
    if (!s) return;
    this.#esconderBarra();
    window.getSelection()?.removeAllRanges();
    try {
      const a = await this.store.criar({ ...s, cor, estilo: this.estilo, nota: "" });
      this.dados.push(a);
      this.ativa = a.id;
      this.editando = a.id;
      this.atualizarTudo();
      this.#mostrarAtiva(true);
    } catch (e) {
      console.error(e);
      aviso("Não foi possível salvar o grifo: " + (e.message || e), "erro");
    }
  }

  // ---------------------------------------------------------- ativação
  ativar(id, { rolarPagina = false, focar = false } = {}) {
    const a = this.dados.find((x) => x.id === id);
    if (!a) return;
    if (rolarPagina) this.livro.irPara(a.pagina);
    const mudou = this.ativa !== id;
    this.ativa = id;
    if (mudou) this.confirmando = null;
    this.atualizarTudo();
    this.#pulsar(id);
    this.#mostrarAtiva(focar);
  }

  desativar() {
    if (!this.ativa) return;
    this.ativa = null;
    this.editando = null;
    this.confirmando = null;
    this.atualizarTudo();
  }

  // Garante que a nota ativa fique visível (na margem ou no painel).
  #mostrarAtiva(focar) {
    if (!this.ativa) return;
    const naMargem = !this.palco.classList.contains("sem-margem") &&
      this.palco.querySelector(`.margem .nota[data-id="${CSS.escape(this.ativa)}"]`);
    let card = naMargem;
    if (!card) {
      this.abrirPainel();
      card = this.painelLista.querySelector(`.nota[data-id="${CSS.escape(this.ativa)}"]`);
    }
    if (!card) return;
    card.scrollIntoView({ block: "nearest", behavior: "smooth" });
    if (focar) card.querySelector("textarea")?.focus();
  }

  // ---------------------------------------------------------- margens
  renderizarMargens() {
    const foco = this.#guardarFoco();
    this.palco.querySelectorAll(".margem").forEach((m) => m.replaceChildren());
    if (this.palco.classList.contains("sem-margem")) return;
    for (const { num, el, margem, ancora } of this.livro.paginasVisiveis()) {
      if (!margem) continue;
      const lista = this.#daPagina(num).filter((a) => this.#passaFiltro(a));
      if (!lista.length || !el) continue;
      const cards = lista.map((a) => {
        const c = this.#cartao(a, "margem");
        margem.append(c);
        return { a, c };
      });
      requestAnimationFrame(() => this.#posicionar(margem, el, cards, ancora));
    }
    this.#restaurarFoco(foco);
  }

  #posicionar(margem, pagEl, cards, ancora) {
    const R = (pagEl.querySelector(".pagina-miolo") || pagEl).getBoundingClientRect();
    const M = margem.getBoundingClientRect();
    const y = (a) => (ancora ? ancora(a) : R.top + topo(a) * R.height);
    const desejado = (a) => y(a) - M.top + margem.scrollTop - 6;
    let fundo = 0;
    // a nota ativa fica na altura exata do grifo; as outras se acomodam ao redor
    const iAtiva = cards.findIndex(({ a }) => a.id === this.ativa);
    const posicoes = new Array(cards.length);
    if (iAtiva >= 0) {
      posicoes[iAtiva] = Math.max(0, desejado(cards[iAtiva].a));
      let lim = posicoes[iAtiva];
      for (let i = iAtiva - 1; i >= 0; i--) {
        const hgt = cards[i].c.offsetHeight;
        posicoes[i] = Math.min(desejado(cards[i].a), lim - hgt - 8);
        lim = posicoes[i];
      }
      // se as de cima saíram do topo, empurra tudo para baixo
      const deslocar = Math.max(0, -(posicoes[0] ?? 0));
      for (let i = 0; i <= iAtiva; i++) posicoes[i] += deslocar;
      fundo = posicoes[iAtiva] + cards[iAtiva].c.offsetHeight + 8;
      for (let i = iAtiva + 1; i < cards.length; i++) {
        posicoes[i] = Math.max(desejado(cards[i].a), fundo);
        fundo = posicoes[i] + cards[i].c.offsetHeight + 8;
      }
    } else {
      for (let i = 0; i < cards.length; i++) {
        posicoes[i] = Math.max(desejado(cards[i].a), fundo);
        fundo = posicoes[i] + cards[i].c.offsetHeight + 8;
      }
    }
    cards.forEach(({ c }, i) => (c.style.top = posicoes[i] + "px"));
    let fim = margem.querySelector(".margem-fim");
    if (!fim) margem.append((fim = h("div", { class: "margem-fim" })));
    fim.style.top = fundo + 40 + "px";
  }

  #guardarFoco() {
    const el = document.activeElement;
    if (el && el.dataset && el.dataset.chave) return { chave: el.dataset.chave, ini: el.selectionStart, fim: el.selectionEnd };
    return null;
  }
  #restaurarFoco(f) {
    if (!f) return;
    const el = document.querySelector(`[data-chave="${CSS.escape(f.chave)}"]`);
    if (el) { el.focus({ preventScroll: true }); try { el.setSelectionRange(f.ini, f.fim); } catch {} }
  }

  // ---------------------------------------------------------- cartão de nota
  #cartao(a, modo) {
    const ativa = a.id === this.ativa;
    const meu = this.#meu(a);
    const editando = this.editando === a.id && meu;
    const c = h("article", {
      class: `nota${ativa ? " ativa" : ""}${modo === "painel" ? " no-painel" : ""}`,
      dataset: { id: a.id },
      style: { "--cor": hexDaCor(a.cor) },
      onmouseenter: () => this.#marcarGrifos(a.id, "realce", true),
      onmouseleave: () => this.#marcarGrifos(a.id, "realce", false),
      onclick: (e) => {
        if (e.target.closest("button, textarea, a, input, select")) return;
        if (modo === "painel") this.ativar(a.id, { rolarPagina: true });
        else if (!ativa) this.ativar(a.id);
        else this.#pulsar(a.id);
      },
    });

    const topoEl = h("header", { class: "nota-topo" },
      h("span", { class: "avatar", style: { background: corDaPessoa(a.autor_id) }, title: a.autor_nome }, iniciais(a.autor_nome)),
      h("span", { class: "nota-autor" }, a.autor_nome),
      h("time", { title: dataCompleta(a.criado_em), datetime: a.criado_em }, tempoRelativo(a.criado_em)),
      modo === "painel" ? h("span", { class: "nota-pagina" }, `p. ${a.pagina}`) : null,
    );
    c.append(topoEl);

    if (ativa || modo === "painel" || !a.nota) {
      c.append(h("blockquote", { class: "trecho" + (ativa ? "" : " curto") }, a.trecho));
    }

    if (editando) {
      c.append(this.#editorNota(a));
    } else if (a.nota) {
      c.append(h("div", { class: "nota-texto" + (ativa ? "" : " curto") }, a.nota));
      if (a.editado_em && ativa) c.append(h("div", { class: "nota-editada" }, "editada"));
    }

    const chips = this.#chipsTags(a, ativa);
    if (chips) c.append(chips);

    const n = a.respostas?.length || 0;
    if (ativa) {
      if (n) {
        c.append(h("div", { class: "respostas" }, a.respostas.map((r) => this.#resposta(r))));
      }
      c.append(this.#formResposta(a));
      if (meu && !editando) c.append(this.#acoesDono(a));
      if (this.aoCriarFicha && !editando) {
        c.append(h("div", { class: "acoes-ficha" },
          h("button", { class: "btn-link", title: "Criar uma ficha no fichário (Zettelkasten) a partir deste grifo", onclick: () => this.aoCriarFicha(a) },
            icone("fichario"), " Levar para o fichário")));
      }
    } else if (n) {
      c.append(h("div", { class: "nota-contagem" }, n === 1 ? "1 resposta" : `${n} respostas`));
    }
    return c;
  }

  // Tags da nota: chips; na nota aberta dá para colocar e tirar tags.
  #chipsTags(a, ativa) {
    const marcadas = (a.tags || []).map((t) => ({ ...t, tag: this.tagPorId(t.tag_id) })).filter((t) => t.tag);
    if (!marcadas.length && (!ativa || this.tagsIndisponiveis)) return null;
    const eu = this.store.usuario?.id;
    const caixa = h("div", { class: "nota-tags" },
      marcadas.map((t) => h("span", { class: "chip-tag", title: "Ver notas com esta tag" },
        h("button", { class: "chip-nome", onclick: () => this.filtrarPorTag(t.tag_id) }, "#" + t.tag.nome),
        ativa && (t.criado_por === eu || this.#meu(a)) ? h("button", {
          class: "chip-x", title: "Tirar esta tag",
          onclick: async () => {
            try {
              await this.store.desmarcarTag(a.id, t.tag_id);
              a.tags = a.tags.filter((x) => x.tag_id !== t.tag_id);
              this.atualizarTudo();
            } catch (e) { aviso("Não foi possível tirar a tag: " + (e.message || e), "erro"); }
          },
        }, "×") : null,
      )),
    );
    if (ativa) {
      const idLista = "tags-" + a.id;
      const entrada = h("input", {
        class: "entrada-tag", placeholder: "+ tag", list: idLista, maxlength: 60, dataset: { chave: "tag:" + a.id },
        onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); adicionar(); } },
        onchange: () => { if (this.tags.some((t) => t.nome === entrada.value.trim())) adicionar(); },
      });
      const adicionar = async () => {
        const nome = entrada.value.trim().replace(/^#+/, "").replace(/\s+/g, " ");
        if (!nome) return;
        entrada.value = "";
        try {
          let tag = this.tags.find((t) => t.nome.toLowerCase() === nome.toLowerCase());
          if (!tag) {
            tag = await this.store.criarTag(nome);
            if (!this.tagPorId(tag.id)) this.tags.push(tag);
          }
          if (!(a.tags || []).some((t) => t.tag_id === tag.id)) {
            await this.store.marcarTag(a.id, tag.id);
            (a.tags ||= []).push({ tag_id: tag.id, criado_por: eu });
          }
          this.atualizarTudo();
        } catch (e) { aviso("Não foi possível colocar a tag: " + (e.message || e), "erro"); }
      };
      caixa.append(entrada, h("datalist", { id: idLista },
        this.tags.filter((t) => !marcadas.some((m) => m.tag_id === t.id)).map((t) => h("option", { value: t.nome }))));
    }
    return caixa;
  }

  filtrarPorTag(tagId) {
    this.filtro.tag = tagId;
    if (this.filtroTag) this.filtroTag.value = tagId;
    this.abrirPainel("notas");
    this.atualizarTudo();
  }

  #editorNota(a) {
    const chave = "nota:" + a.id;
    const ta = h("textarea", {
      class: "campo-texto", rows: 3, placeholder: "Escreva seu comentário…", dataset: { chave },
      oninput: () => this.rascunhos.set(chave, ta.value),
      onkeydown: (e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) salvar();
        if (e.key === "Escape") { this.editando = null; this.rascunhos.delete(chave); this.atualizarTudo(); }
      },
    });
    ta.value = this.rascunhos.has(chave) ? this.rascunhos.get(chave) : a.nota || "";
    let corEscolhida = a.cor, estiloEscolhido = a.estilo;
    const salvar = async () => {
      const nota = ta.value.trim();
      try {
        await this.store.editar(a.id, { nota, cor: corEscolhida, estilo: estiloEscolhido });
        Object.assign(a, { nota, cor: corEscolhida, estilo: estiloEscolhido, editado_em: a.nota && a.nota !== nota ? new Date().toISOString() : a.editado_em });
        this.rascunhos.delete(chave);
        this.editando = null;
        this.atualizarTudo();
      } catch (e) { aviso("Não foi possível salvar: " + (e.message || e), "erro"); }
    };
    const cores = h("div", { class: "editor-cores" },
      CORES.map((cr) => h("button", {
        class: "cor mini" + (cr.id === a.cor ? " escolhida" : ""), title: cr.nome, style: { "--cor": cr.hex },
        onclick: (e) => {
          corEscolhida = cr.id;
          e.currentTarget.parentElement.querySelectorAll(".cor").forEach((b) => b.classList.toggle("escolhida", b === e.currentTarget));
        },
      })),
      h("select", {
        class: "editor-estilo", title: "Estilo",
        onchange: (e) => (estiloEscolhido = e.target.value),
      },
        h("option", { value: "grifo", selected: a.estilo !== "sublinhado" }, "Grifo"),
        h("option", { value: "sublinhado", selected: a.estilo === "sublinhado" }, "Sublinhado"),
      ),
    );
    return h("div", { class: "editor" },
      ta, cores,
      h("div", { class: "editor-botoes" },
        h("button", { class: "btn-link", onclick: () => { this.editando = null; this.rascunhos.delete(chave); this.atualizarTudo(); } }, "Cancelar"),
        h("button", { class: "btn-pequeno", onclick: salvar }, "Salvar"),
      ),
    );
  }

  #resposta(r) {
    const meu = this.#meu(r);
    const confirmar = this.confirmando === "r:" + r.id;
    return h("div", { class: "resposta" },
      h("div", { class: "resposta-topo" },
        h("span", { class: "avatar mini", style: { background: corDaPessoa(r.autor_id) } }, iniciais(r.autor_nome)),
        h("span", { class: "nota-autor" }, r.autor_nome),
        h("time", { title: dataCompleta(r.criado_em) }, tempoRelativo(r.criado_em)),
        meu ? h("button", {
          class: "btn-link apagar" + (confirmar ? " perigo" : ""),
          onclick: async () => {
            if (!confirmar) { this.confirmando = "r:" + r.id; return this.atualizarTudo(); }
            try {
              await this.store.apagarResposta(r.id);
              for (const a of this.dados) a.respostas = (a.respostas || []).filter((x) => x.id !== r.id);
              this.confirmando = null;
              this.atualizarTudo();
            } catch (e) { aviso("Não foi possível apagar: " + (e.message || e), "erro"); }
          },
        }, confirmar ? "Apagar mesmo?" : "Apagar") : null,
      ),
      h("div", { class: "resposta-texto" }, r.texto),
    );
  }

  #formResposta(a) {
    const chave = "resp:" + a.id;
    const ta = h("textarea", {
      class: "campo-texto", rows: 1, placeholder: "Responder…", dataset: { chave },
      oninput: () => { this.rascunhos.set(chave, ta.value); ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; },
      onkeydown: (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) enviar(); },
    });
    ta.value = this.rascunhos.get(chave) || "";
    const enviar = async () => {
      const texto = ta.value.trim();
      if (!texto) return;
      try {
        const r = await this.store.responder(a.id, texto);
        if (!(a.respostas || []).some((x) => x.id === r.id)) (a.respostas ||= []).push(r);
        this.rascunhos.delete(chave);
        this.atualizarTudo();
      } catch (e) { aviso("Não foi possível enviar: " + (e.message || e), "erro"); }
    };
    return h("div", { class: "form-resposta" }, ta, h("button", { class: "btn-pequeno", onclick: enviar, title: "Enviar (Ctrl+Enter)" }, "Enviar"));
  }

  #acoesDono(a) {
    const confirmar = this.confirmando === "a:" + a.id;
    return h("div", { class: "acoes-dono" },
      h("button", { class: "btn-link", onclick: () => { this.editando = a.id; this.atualizarTudo(); this.#mostrarAtiva(true); } },
        a.nota ? "Editar" : "Comentar / mudar cor"),
      h("button", {
        class: "btn-link apagar" + (confirmar ? " perigo" : ""),
        onclick: async () => {
          if (!confirmar) { this.confirmando = "a:" + a.id; return this.atualizarTudo(); }
          try {
            await this.store.apagar(a.id);
            this.dados = this.dados.filter((x) => x.id !== a.id);
            this.ativa = null; this.confirmando = null;
            this.atualizarTudo();
          } catch (e) { aviso("Não foi possível apagar: " + (e.message || e), "erro"); }
        },
      }, confirmar ? "Apagar grifo e conversa?" : "Apagar"),
    );
  }

  // ---------------------------------------------------------- painel de notas
  abrirPainel(aba) {
    this.painel.hidden = false;
    document.body.classList.add("painel-aberto");
    if (aba) this.aoTrocarAba?.(aba);
    this.renderizarPainel();
  }
  fecharPainel() {
    this.painel.hidden = true;
    document.body.classList.remove("painel-aberto", "rede-ampla");
  }

  #passaFiltro(a) {
    if (this.filtro.autor && a.autor_id !== this.filtro.autor) return false;
    if (this.filtro.cores.size && !this.filtro.cores.has(a.cor)) return false;
    if (this.filtro.tag && !(a.tags || []).some((t) => t.tag_id === this.filtro.tag)) return false;
    return true;
  }

  passaFiltro(a) { return this.#passaFiltro(a); }

  renderizarPainel() {
    const foco = this.#guardarFoco();
    const lista = this.dados.filter((a) => this.#passaFiltro(a))
      .sort((a, b) => a.pagina - b.pagina || topo(a) - topo(b));
    this.painelLista.replaceChildren();
    if (!lista.length) {
      this.painelLista.append(h("p", { class: "painel-vazio" },
        this.dados.length ? "Nenhuma nota com esses filtros." : "Ainda não há notas. Selecione um trecho do livro para grifar e comentar."));
      return;
    }
    let pag = null;
    for (const a of lista) {
      if (a.pagina !== pag) {
        pag = a.pagina;
        this.painelLista.append(h("h3", { class: "painel-pagina" },
          h("button", { class: "btn-link", onclick: () => this.livro.irPara(a.pagina) }, `Página ${a.pagina}`)));
      }
      this.painelLista.append(this.#cartao(a, "painel"));
    }
    this.#restaurarFoco(foco);
  }

  #montarFiltros() {
    for (const c of CORES) {
      this.filtroCores.append(h("button", {
        class: "cor mini", title: "Filtrar: " + c.nome, style: { "--cor": c.hex },
        onclick: (e) => {
          const b = e.currentTarget;
          if (this.filtro.cores.has(c.id)) this.filtro.cores.delete(c.id); else this.filtro.cores.add(c.id);
          b.classList.toggle("escolhida", this.filtro.cores.has(c.id));
          this.atualizarTudo();
        },
      }));
    }
    this.filtroAutor.addEventListener("change", () => { this.filtro.autor = this.filtroAutor.value; this.atualizarTudo(); });
    this.filtroTag?.addEventListener("change", () => { this.filtro.tag = this.filtroTag.value; this.atualizarTudo(); });
  }

  #atualizarFiltroAutores() {
    const pessoas = new Map();
    for (const a of this.dados) pessoas.set(a.autor_id, a.autor_nome);
    const atual = this.filtroAutor.value;
    const opcoes = [h("option", { value: "" }, "Todas as pessoas"),
      ...[...pessoas].sort((x, y) => x[1].localeCompare(y[1])).map(([id, nome]) => h("option", { value: id }, nome))];
    this.filtroAutor.replaceChildren(...opcoes);
    this.filtroAutor.value = pessoas.has(atual) ? atual : "";
    if (this.filtroTag) {
      const usadas = new Map();
      for (const a of this.dados) for (const t of a.tags || []) usadas.set(t.tag_id, (usadas.get(t.tag_id) || 0) + 1);
      this.filtroTag.replaceChildren(h("option", { value: "" }, "Todas as tags"),
        ...this.tags.map((t) => h("option", { value: t.id }, `#${t.nome} (${usadas.get(t.id) || 0})`)));
      this.filtroTag.value = this.tagPorId(this.filtro.tag) ? this.filtro.tag : "";
      if (!this.filtroTag.value) this.filtro.tag = "";
      this.filtroTag.hidden = !this.tags.length;
    }
  }

  // ---------------------------------------------------------- eventos
  #instalarEventos() {
    let apertado = false;
    this.toque = window.matchMedia("(pointer: coarse)").matches;
    document.addEventListener("pointerdown", (e) => {
      this.toque = e.pointerType === "touch" || e.pointerType === "pen";
      if (this.barra.contains(e.target)) return;
      // com o dedo, a seleção é feita pelo sistema (pressionar e arrastar as alças)
      apertado = !this.toque;
      this.#esconderBarra();
    });
    document.addEventListener("pointerup", () => {
      apertado = false;
      setTimeout(() => this.#avaliarSelecao(), 10);
    });
    document.addEventListener("pointercancel", () => { apertado = false; });
    document.addEventListener("contextmenu", (e) => {
      // pressionar e segurar sobre o texto do livro: deixa só a seleção, sem menu extra
      if (this.toque && e.target.closest(".textLayer, .coluna-texto")) e.preventDefault();
    });
    let timer;
    document.addEventListener("selectionchange", () => {
      clearTimeout(timer);
      if (apertado) return;
      timer = setTimeout(() => this.#avaliarSelecao(), 300);
    });

    // clique num grifo abre a nota
    this.palco.addEventListener("click", (e) => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      const marca = e.target.closest(".marca-texto");
      if (marca) return this.ativar(marca.dataset.id);
      if (e.target.closest(".coluna-texto")) return this.desativar();
      const pagEl = e.target.closest(".slot .pagina, .caixa-pagina .pagina");
      if (!pagEl || this.livro.el.classList.contains("cursor-virar")) return;
      const R = pagEl.querySelector(".pagina-miolo").getBoundingClientRect();
      const x = (e.clientX - R.left) / R.width, y = (e.clientY - R.top) / R.height;
      const num = Number(pagEl.dataset.pagina);
      const acertos = this.#daPagina(num).filter((a) => this.#passaFiltro(a) &&
        a.retangulos.some((r) => x >= r.x - 0.003 && x <= r.x + r.w + 0.003 && y >= r.y - 0.004 && y <= r.y + r.h + 0.006));
      if (acertos.length) {
        // vários grifos sobrepostos: alterna entre eles
        const i = acertos.findIndex((a) => a.id === this.ativa);
        this.ativar(acertos[(i + 1) % acertos.length].id);
      } else {
        this.desativar();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !e.target.closest("textarea, input")) {
        this.#esconderBarra();
        if (!this.painel.hidden) this.fecharPainel(); else this.desativar();
      }
    });

    // atualiza os "há 5 minutos"
    setInterval(() => {
      document.querySelectorAll(".nota time[datetime]").forEach((t) => (t.textContent = tempoRelativo(t.getAttribute("datetime"))));
    }, 60000);
  }
}

function topo(a) {
  return a.retangulos.reduce((m, r) => Math.min(m, r.y), 1);
}

// Junta os retângulos da seleção em uma faixa por linha.
function juntarLinhas(rs) {
  rs = rs.filter((r) => r.w > 0 && r.h > 0).sort((a, b) => a.y - b.y || a.x - b.x);
  const linhas = [];
  for (const r of rs) {
    const cy = r.y + r.h / 2;
    let l = linhas.find((L) => Math.abs(L.y + L.h / 2 - cy) < Math.min(L.h, r.h) * 0.5);
    if (!l) { linhas.push({ ...r, partes: [{ ...r }] }); continue; }
    l.partes.push({ ...r });
    const y1 = Math.min(l.y, r.y), y2 = Math.max(l.y + l.h, r.y + r.h);
    l.y = y1; l.h = y2 - y1;
  }
  const out = [];
  for (const l of linhas) {
    l.partes.sort((a, b) => a.x - b.x);
    let atual = null;
    for (const p of l.partes) {
      if (atual && p.x <= atual.x + atual.w + l.h * 0.9) {
        atual.w = Math.max(atual.x + atual.w, p.x + p.w) - atual.x;
      } else {
        if (atual) out.push(atual);
        atual = { x: p.x, w: p.w };
      }
    }
    out.push(atual);
    out.forEach((o) => { if (o.y === undefined) { o.y = l.y; o.h = l.h; } });
  }
  const arred = (v) => Math.round(v * 10000) / 10000;
  return out.map((o) => ({ x: arred(o.x), y: arred(o.y), w: arred(o.w), h: arred(o.h) }));
}
