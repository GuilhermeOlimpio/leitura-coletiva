// Aba "Tags": tags compartilhadas da leitura, relações entre elas e um mapa.

import { h, aviso } from "./util.js";

export const TIPOS_RELACAO = [
  "relaciona-se com", "contrapõe-se a", "é exemplo de", "é parte de", "depende de", "leva a", "é semelhante a", "critica",
];

export class PainelTags {
  constructor({ anotacoes, store, container }) {
    Object.assign(this, { anotacoes, store, container });
    this.confirmando = null;
    anotacoes.aoMudarDados(() => { if (this.container.offsetParent) this.renderizar(); });
  }

  #contagens() {
    const n = new Map();
    for (const a of this.anotacoes.dados) for (const t of a.tags || []) n.set(t.tag_id, (n.get(t.tag_id) || 0) + 1);
    return n;
  }

  renderizar() {
    const an = this.anotacoes;
    const c = this.container;
    c.replaceChildren();
    if (an.tagsIndisponiveis) {
      c.append(h("p", { class: "painel-vazio" },
        "As tags precisam da versão nova do banco. Rode de novo o arquivo supabase/schema.sql no SQL Editor do Supabase."));
      return;
    }
    const cont = this.#contagens();
    const eu = this.store.usuario?.id;
    const tags = [...an.tags].sort((a, b) => (cont.get(b.id) || 0) - (cont.get(a.id) || 0) || a.nome.localeCompare(b.nome));

    // criar tag
    const novaTag = h("input", { placeholder: "Nova tag…", maxlength: 60, class: "campo-texto" });
    const criar = async () => {
      const nome = novaTag.value.trim().replace(/^#+/, "");
      if (!nome) return;
      try {
        const t = await this.store.criarTag(nome);
        if (!an.tagPorId(t.id)) an.tags.push(t);
        novaTag.value = "";
        an.atualizarTudo();
      } catch (e) { aviso("Não foi possível criar a tag: " + (e.message || e), "erro"); }
    };
    novaTag.addEventListener("keydown", (e) => { if (e.key === "Enter") criar(); });
    c.append(h("section", { class: "bloco-tags" },
      h("h3", {}, "Tags desta leitura"),
      h("p", { class: "dica" }, "As tags são do grupo todo. Para marcar uma nota, abra a nota e escreva no campo “+ tag”."),
      h("div", { class: "linha-form" }, novaTag, h("button", { class: "btn-pequeno", onclick: criar }, "Criar")),
      tags.length ? h("ul", { class: "lista-tags" }, tags.map((t) => {
        const confirmar = this.confirmando === t.id;
        return h("li", {},
          h("button", { class: "chip-tag grande", onclick: () => an.filtrarPorTag(t.id) }, "#" + t.nome),
          h("span", { class: "contagem" }, `${cont.get(t.id) || 0} nota${(cont.get(t.id) || 0) === 1 ? "" : "s"}`),
          t.criado_por === eu ? h("button", {
            class: "btn-link apagar" + (confirmar ? " perigo" : ""),
            onclick: async () => {
              if (!confirmar) { this.confirmando = t.id; return this.renderizar(); }
              try {
                await this.store.apagarTag(t.id);
                an.tags = an.tags.filter((x) => x.id !== t.id);
                an.relacoes = an.relacoes.filter((r) => r.origem !== t.id && r.destino !== t.id);
                for (const a of an.dados) a.tags = (a.tags || []).filter((x) => x.tag_id !== t.id);
                this.confirmando = null;
                an.atualizarTudo();
              } catch (e) { aviso("Não foi possível apagar: " + (e.message || e), "erro"); }
            },
          }, confirmar ? "Apagar de todas as notas?" : "Apagar") : null,
        );
      })) : h("p", { class: "painel-vazio" }, "Ainda não há tags."),
    ));

    // relações
    const opcoes = () => tags.map((t) => h("option", { value: t.id }, "#" + t.nome));
    const selOrigem = h("select", {}, opcoes());
    const selDestino = h("select", {}, opcoes());
    if (tags.length > 1) selDestino.selectedIndex = 1;
    const tipo = h("input", { list: "tipos-relacao", value: TIPOS_RELACAO[0], maxlength: 60, class: "campo-texto" });
    const relacionar = async () => {
      if (selOrigem.value === selDestino.value) return aviso("Escolha duas tags diferentes.");
      const t = tipo.value.trim();
      if (!t) return;
      try {
        const r = await this.store.criarRelacao(selOrigem.value, selDestino.value, t);
        an.relacoes.push(r);
        an.atualizarTudo();
      } catch (e) { aviso(e.message || String(e), "erro"); }
    };
    const nome = (id) => "#" + (an.tagPorId(id)?.nome || "?");
    c.append(h("section", { class: "bloco-tags" },
      h("h3", {}, "Relações entre tags"),
      tags.length > 1 ? h("div", { class: "form-relacao" },
        selOrigem, tipo, selDestino,
        h("datalist", { id: "tipos-relacao" }, TIPOS_RELACAO.map((t) => h("option", { value: t }))),
        h("button", { class: "btn-pequeno", onclick: relacionar }, "Relacionar"),
      ) : h("p", { class: "dica" }, "Crie pelo menos duas tags para relacioná-las."),
      an.relacoes.length ? h("ul", { class: "lista-relacoes" }, an.relacoes.map((r) => h("li", {},
        h("button", { class: "btn-link", onclick: () => an.filtrarPorTag(r.origem) }, nome(r.origem)),
        h("span", { class: "tipo-relacao" }, r.tipo),
        h("button", { class: "btn-link", onclick: () => an.filtrarPorTag(r.destino) }, nome(r.destino)),
        r.criado_por === eu ? h("button", {
          class: "btn-link apagar", title: "Apagar relação",
          onclick: async () => {
            try {
              await this.store.apagarRelacao(r.id);
              an.relacoes = an.relacoes.filter((x) => x.id !== r.id);
              an.atualizarTudo();
            } catch (e) { aviso("Não foi possível apagar: " + (e.message || e), "erro"); }
          },
        }, "×") : null,
      ))) : null,
    ));

    if (tags.length) c.append(h("section", { class: "bloco-tags" }, h("h3", {}, "Mapa"), this.#mapa(tags, cont)));
  }

  // Desenho simples: tags num círculo, relações como setas.
  #mapa(tags, cont) {
    const an = this.anotacoes;
    const W = 340, H = 300, cx = W / 2, cy = H / 2;
    const R = tags.length === 1 ? 0 : Math.min(W, H) / 2 - 58;
    const pos = new Map();
    tags.forEach((t, i) => {
      const ang = (i / tags.length) * Math.PI * 2 - Math.PI / 2;
      pos.set(t.id, { x: cx + R * Math.cos(ang), y: cy + R * Math.sin(ang) });
    });
    const NS = "http://www.w3.org/2000/svg";
    const s = (tag, attrs, ...filhos) => {
      const el = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      filhos.forEach((f) => el.append(f));
      return el;
    };
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "mapa-tags", role: "img", "aria-label": "Mapa de tags e relações" });
    svg.append(s("defs", {}, s("marker", { id: "seta", viewBox: "0 0 10 10", refX: 10, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" },
      s("path", { d: "M0,0 L10,5 L0,10 z", fill: "#8a7f72" }))));
    const raio = (t) => 7 + Math.min(14, Math.sqrt(cont.get(t.id) || 0) * 4);
    for (const r of an.relacoes) {
      const a = pos.get(r.origem), b = pos.get(r.destino);
      if (!a || !b) continue;
      const ta = an.tagPorId(r.origem), tb = an.tagPorId(r.destino);
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
      const ra = raio(ta) + 2, rb = raio(tb) + 4;
      const x1 = a.x + (dx / d) * ra, y1 = a.y + (dy / d) * ra, x2 = b.x - (dx / d) * rb, y2 = b.y - (dy / d) * rb;
      const linha = s("line", { x1, y1, x2, y2, stroke: "#8a7f72", "stroke-width": 1.5, "marker-end": "url(#seta)" });
      linha.append(s("title", {}, `#${ta.nome} ${r.tipo} #${tb.nome}`));
      svg.append(linha);
      svg.append(s("text", { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 4, class: "rotulo-relacao", "text-anchor": "middle" }, r.tipo));
    }
    for (const t of tags) {
      const p = pos.get(t.id);
      const g = s("g", { class: "no-tag", tabindex: 0 });
      g.append(s("circle", { cx: p.x, cy: p.y, r: raio(t) }));
      // rótulo para fora do círculo, longe das setas
      const ux = R ? (p.x - cx) / R : 0, uy = R ? (p.y - cy) / R : 1;
      const dist = raio(t) + 6;
      const ancora = ux > 0.3 ? "start" : ux < -0.3 ? "end" : "middle";
      g.append(s("text", { x: p.x + ux * dist, y: p.y + uy * dist + (uy > 0.3 ? 9 : uy < -0.3 ? -2 : 4), "text-anchor": ancora }, "#" + t.nome));
      g.append(s("title", {}, `#${t.nome}: ${cont.get(t.id) || 0} nota(s). Clique para ver.`));
      g.addEventListener("click", () => an.filtrarPorTag(t.id));
      svg.append(g);
    }
    return svg;
  }
}
