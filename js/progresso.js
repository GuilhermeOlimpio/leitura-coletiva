// Barra inferior: quanto do livro você já leu e onde está cada pessoa do grupo.

import { h, iniciais, corDaPessoa, aviso } from "./util.js";
import { icone } from "./icones.js";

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
    this.online = [];
    this.selo = document.getElementById("lendo-agora");
    this.selo?.addEventListener("click", () => {
      if (!this.online.length) return;
      aviso("Lendo agora: " + this.online.map((p) => `${p.nome} (p. ${p.pagina})`).join(", "));
    });
  }

  // Pessoas com a leitura aberta neste momento (vem do Realtime).
  definirOnline(lista) {
    const eu = this.store.usuario?.id;
    this.online = lista.filter((p) => p && p.id !== eu);
    if (this.selo) {
      this.selo.hidden = !this.online.length;
      this.selo.replaceChildren(icone("pessoas"), ` ${this.online.length + 1} lendo agora`);
      this.selo.title = "Com você: " + this.online.map((p) => `${p.nome} (p. ${p.pagina})`).join(", ");
    }
    this.atualizar(false);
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

    // junta o progresso salvo com quem está online agora
    const pessoas = new Map(this.outros.map((p) => [p.usuario_id, { ...p, online: false }]));
    for (const o of this.online || []) {
      const p = pessoas.get(o.id) || { usuario_id: o.id, usuario_nome: o.nome, pagina_max: o.pagina };
      pessoas.set(o.id, { ...p, pagina_atual: o.pagina, online: true });
    }
    this.pessoas.replaceChildren(...[...pessoas.values()].map((p) => h("span", {
      class: "pessoa" + (p.online ? " online" : ""),
      style: { left: ((p.pagina_atual - 1) / Math.max(1, total - 1)) * 100 + "%", background: corDaPessoa(p.usuario_id) },
      title: `${p.usuario_nome}: p. ${p.pagina_atual} (leu ${pct(p.pagina_max)}%)${p.online ? " · lendo agora" : ""}`,
      onclick: () => this.livro.irPara(p.pagina_atual),
    }, iniciais(p.usuario_nome))));

    if (salvar) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.store.salvarProgresso(atual, this.max, total), 2500);
    }
  }
}
