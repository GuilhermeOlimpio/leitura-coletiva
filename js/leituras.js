// Aba lateral esquerda: escolher a leitura e adicionar novas.

import { h, aviso } from "./util.js";

export class GavetaLeituras {
  constructor({ store, el, botao, atual, leituras }) {
    Object.assign(this, { store, el, atual, leituras });
    this.lista = el.querySelector("#lista-leituras");
    this.form = el.querySelector("#form-leitura");
    this.confirmando = null;
    botao.addEventListener("click", () => (el.hidden ? this.abrir() : this.fechar()));
    el.querySelector("#fechar-leituras").addEventListener("click", () => this.fechar());
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !el.hidden) this.fechar(); });

    if (store.demo) {
      el.querySelector("#nova-leitura").hidden = true;
    }
    this.form.addEventListener("submit", (e) => this.#adicionar(e));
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

  async renderizar() {
    let progresso = [];
    try { progresso = await this.store.meusProgressos(); } catch {}
    const pct = new Map(progresso.map((p) => [p.livro_id, p.total ? Math.round((p.pagina_max / p.total) * 100) : 0]));
    const eu = this.store.usuario?.id;
    this.lista.replaceChildren(...this.leituras.map((l) => {
      const atual = l.id === this.atual.id;
      const p = pct.get(l.id) || 0;
      const confirmar = this.confirmando === l.id;
      return h("div", { class: "item-leitura" + (atual ? " atual" : "") },
        h("a", { href: "?leitura=" + encodeURIComponent(l.id), class: "link-leitura" },
          h("span", { class: "leitura-titulo" }, l.titulo),
          l.autor ? h("span", { class: "leitura-autor" }, l.autor) : null,
          h("span", { class: "leitura-progresso" },
            h("span", { class: "mini-trilho" }, h("span", { style: { width: p + "%" } })),
            `${p}% lido`),
        ),
        !l.doConfig && l.criado_por === eu && !atual ? h("button", {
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
      );
    }));
  }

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
      const l = await this.store.criarLeitura({ titulo: f.titulo.value.trim(), autor: f.autor.value.trim(), arquivo });
      status.textContent = "Pronto! Abrindo…";
      location.href = "?leitura=" + encodeURIComponent(l.id);
    } catch (err) {
      status.textContent = err.message || String(err);
      botao.disabled = false;
    }
  }
}
