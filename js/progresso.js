// Barra inferior: quanto do livro você já leu e onde está cada pessoa do grupo.

import { h, iniciais, corDaPessoa } from "./util.js";

export class BarraProgresso {
  constructor({ livro, store, el }) {
    Object.assign(this, { livro, store, el });
    this.outros = [];
    const chave = `leitura-coletiva:max:${store.livroId}:${store.usuario?.id}`;
    this.chaveMax = chave;
    this.max = parseInt(localStorage.getItem(chave) || "1", 10) || 1;

    this.trilho = el.querySelector(".trilho");
    this.preenchido = el.querySelector(".preenchido");
    this.marcador = el.querySelector(".marcador");
    this.pessoas = el.querySelector(".pessoas");
    this.texto = el.querySelector(".texto-progresso");

    this.trilho.addEventListener("click", (e) => {
      if (e.target.closest(".pessoa")) return;
      const r = this.trilho.getBoundingClientRect();
      const frac = (e.clientX - r.left) / r.width;
      livro.irPara(Math.round(frac * (livro.total - 1)) + 1);
    });
    this.trilho.addEventListener("mousemove", (e) => {
      const r = this.trilho.getBoundingClientRect();
      const pag = Math.round(((e.clientX - r.left) / r.width) * (livro.total - 1)) + 1;
      this.trilho.title = `Ir para a página ${Math.min(livro.total, Math.max(1, pag))}`;
    });
    livro.on("mudanca", () => this.atualizar());
  }

  async carregar() {
    const lista = await this.store.listarProgresso();
    const meu = lista.find((p) => p.usuario_id === this.store.usuario?.id);
    if (meu && meu.pagina_max > this.max) this.max = meu.pagina_max;
    this.outros = lista.filter((p) => p.usuario_id !== this.store.usuario?.id);
    this.atualizar(false);
  }

  atualizar(salvar = true) {
    const total = this.livro.total || 1;
    const atual = this.livro.paginaMaisAdiantada();
    if (atual > this.max) {
      this.max = atual;
      localStorage.setItem(this.chaveMax, String(this.max));
    }
    const pct = (p) => (total <= 1 ? 100 : Math.round((p / total) * 100));
    this.preenchido.style.width = pct(this.max) + "%";
    this.marcador.style.left = ((atual - 1) / Math.max(1, total - 1)) * 100 + "%";
    this.texto.textContent = `Você leu ${pct(this.max)}% · está na p. ${atual} de ${total}`;
    this.texto.title = `Página mais adiantada que você já abriu: ${this.max}`;

    this.pessoas.replaceChildren(...this.outros.map((p) => h("span", {
      class: "pessoa",
      style: { left: ((p.pagina_atual - 1) / Math.max(1, total - 1)) * 100 + "%", background: corDaPessoa(p.usuario_id) },
      title: `${p.usuario_nome}: p. ${p.pagina_atual} (leu ${pct(p.pagina_max)}%)`,
      onclick: () => this.livro.irPara(p.pagina_atual),
    }, iniciais(p.usuario_nome))));

    if (salvar) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.store.salvarProgresso(atual, this.max, total), 2500);
    }
  }
}
