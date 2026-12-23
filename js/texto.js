// Modo "texto corrido": o texto do PDF reorganizado em parágrafos, numa coluna
// confortável de ler (no estilo do Medium). Os grifos usam as mesmas posições
// guardadas para o PDF, então aparecem nos três modos.

import { CORES } from "./annotations.js";

const hexDaCor = (id) => (CORES.find((c) => c.id === id) || CORES[0]).hex;

export class VistaTexto {
  constructor({ livro, container, aoMudar }) {
    this.livro = livro;
    this.container = container;
    this.aoMudar = aoMudar;
    this.paginas = new Map(); // num -> { itens, el }
    this.fonteAnotacoes = () => [];
    this.ativa = null;
  }

  // ---------------------------------------------------------- montagem
  montar() {
    this.observador?.disconnect();
    this.container.replaceChildren();
    this.container.style.setProperty("--tam-fonte", (20 * this.livro.zoom).toFixed(1) + "px");
    const frag = document.createDocumentFragment();
    for (let n = 1; n <= this.livro.total; n++) {
      const linha = document.createElement("div");
      linha.className = "linha-texto";
      linha.dataset.pagina = n;
      const pg = this.paginas.get(n);
      linha.innerHTML = `<article class="coluna-texto" lang="und"><span class="marco-pagina" aria-label="Página ${n}">${n}</span></article><aside class="margem margem-pagina" aria-label="Notas da página ${n}"></aside>`;
      if (pg?.html) {
        linha.firstElementChild.insertAdjacentHTML("beforeend", pg.html);
        linha.classList.add("montada");
      }
      frag.append(linha);
    }
    this.container.append(frag);
    this.observador = new IntersectionObserver((entradas) => {
      for (const e of entradas) if (e.isIntersecting) this.#preencher(e.target);
    }, { root: this.livro.palco, rootMargin: "2500px 0px" });
    this.container.querySelectorAll(".linha-texto").forEach((l) => this.observador.observe(l));
    this.container.querySelectorAll(".linha-texto.montada").forEach((l) => this.#marcar(l));
    this.irPara(this.livro.atual, false);
  }

  desmontar() {
    this.observador?.disconnect();
    this.container.replaceChildren();
  }

  async #preencher(linha) {
    if (linha.classList.contains("montada") || linha.dataset.carregando) return;
    linha.dataset.carregando = "1";
    const num = Number(linha.dataset.pagina);
    let pg = this.paginas.get(num);
    if (!pg) {
      pg = await this.#extrair(num);
      this.paginas.set(num, pg);
    }
    delete linha.dataset.carregando;
    if (!linha.isConnected) return;
    // (o navegador mantém o ponto de leitura parado quando o texto de cima cresce)
    linha.firstElementChild.insertAdjacentHTML("beforeend", pg.html);
    linha.classList.add("montada");
    this.#marcar(linha);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.aoMudar(), 80);
  }

  // ---------------------------------------------------------- extração do texto
  async #extrair(num) {
    const page = await this.livro.pdf.getPage(num);
    const [x0, y0, x1, y1] = page.view;
    const W = x1 - x0, H = y1 - y0;
    const tc = await page.getTextContent();
    const itens = [];
    tc.items.forEach((it) => {
      if (!it.str || !it.str.trim()) return;
      const [a, b, , , e, f] = it.transform;
      const tam = Math.hypot(a, b) || it.height || 10;
      itens.push({ s: it.str, x: e, y: f, w: it.width, tam, nx: (e - x0) / W, nw: it.width / W, nyBase: (y1 - f) / H, nt: tam / H });
    });
    if (!itens.length) return { itens, html: '<p class="sem-texto">(página sem texto)</p>' };

    // tamanho de letra mais comum = corpo do texto
    const conta = new Map();
    for (const it of itens) { const k = Math.round(it.tam * 2) / 2; conta.set(k, (conta.get(k) || 0) + it.s.length); }
    const corpo = [...conta].sort((a, b) => b[1] - a[1])[0][0];

    // agrupa em linhas
    const linhas = [];
    for (let i = 0; i < itens.length; i++) {
      const it = itens[i];
      it.i = i;
      const ult = linhas[linhas.length - 1];
      const sobrescrito = ult && it.tam < corpo * 0.8 && it.y > ult.y && it.y - ult.y < ult.tam;
      it.sup = !!sobrescrito;
      if (ult && (sobrescrito || Math.abs(it.y - ult.y) < Math.min(it.tam, ult.tam) * 0.5)) {
        ult.itens.push(it);
        ult.esq = Math.min(ult.esq, it.x);
        ult.dir = Math.max(ult.dir, it.x + it.w);
      } else {
        linhas.push({ y: it.y, tam: it.tam, itens: [it], esq: it.x, dir: it.x + it.w });
      }
    }
    for (const l of linhas) {
      l.itens.sort((a, b) => a.x - b.x);
      l.texto = l.itens.map((i) => i.s).join("");
    }

    // tira cabeçalho e número de página
    const topoLimite = y0 + H * 0.88, rodapeLimite = y0 + H * 0.08;
    while (linhas.length && linhas[0].y > topoLimite && linhas[0].texto.trim().length < 90) linhas.shift();
    while (linhas.length && linhas[linhas.length - 1].y < rodapeLimite && linhas[linhas.length - 1].texto.trim().length < 12) linhas.pop();
    if (!linhas.length) return { itens, html: "" };

    // margens e espaçamento típicos
    const moda = (vals) => {
      const m = new Map();
      for (const v of vals) { const k = Math.round(v); m.set(k, (m.get(k) || 0) + 1); }
      return [...m].sort((a, b) => b[1] - a[1])[0]?.[0];
    };
    const deCorpo = linhas.filter((l) => Math.abs(l.tam - corpo) < 0.6);
    const base = deCorpo.length ? deCorpo : linhas;
    const esqCorpo = moda(base.map((l) => l.esq));
    const dirCorpo = moda(base.map((l) => l.dir));
    const espacos = [];
    for (let i = 1; i < linhas.length; i++) espacos.push(linhas[i - 1].y - linhas[i].y);
    const entrelinha = espacos.length ? moda(espacos.filter((e) => e > 0)) || corpo * 1.2 : corpo * 1.2;

    // monta blocos (parágrafos, títulos, notas de rodapé)
    const blocos = [];
    let atual = null;
    linhas.forEach((l, i) => {
      const tipo = l.tam > corpo * 1.2 ? "titulo" : l.tam < corpo * 0.9 ? "rodape" : "par";
      const ant = linhas[i - 1];
      let novo = !atual || atual.tipo !== tipo;
      if (!novo && ant) {
        const recuo = l.esq > esqCorpo + corpo * 0.8 && tipo !== "titulo";
        const salto = ant.y - l.y > entrelinha * 1.6;
        const curta = ant.dir < dirCorpo - corpo * 2.5;
        if (recuo || salto || (curta && tipo !== "titulo")) novo = true;
      }
      if (novo) {
        atual = { tipo, linhas: [], recuo: l.esq > esqCorpo + corpo * 0.8 };
        blocos.push(atual);
      }
      atual.linhas.push(l);
    });

    const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    let html = "";
    blocos.forEach((b, bi) => {
      let miolo = "";
      b.linhas.forEach((l, li) => {
        l.itens.forEach((it, ii) => {
          let s = it.s;
          // hífen no fim da linha seguido de minúscula: junta a palavra
          let hifen = false;
          const ultimoDaLinha = ii === l.itens.length - 1;
          const prox = b.linhas[li + 1];
          if (ultimoDaLinha && prox && /-$/.test(s) && /[A-Za-zÀ-ÿ]-$/.test(l.texto.trimEnd()) && /^[a-zà-ÿ]/.test(prox.texto.trimStart())) {
            s = s.slice(0, -1);
            hifen = true;
          }
          const tag = it.sup ? "sup" : "span";
          miolo += `<${tag} class="t" data-i="${it.i}">${esc(s)}</${tag}>`;
          if (hifen) miolo += '<span class="hifen">-</span>';
          else if (ii < l.itens.length - 1 && !/\s$/.test(it.s) && !/^\s/.test(l.itens[ii + 1].s) && l.itens[ii + 1].x - (it.x + it.w) > it.tam * 0.15) miolo += " ";
        });
        if (li < b.linhas.length - 1 && !miolo.endsWith('<span class="hifen">-</span>')) miolo += " ";
      });
      if (b.tipo === "titulo") html += `<h2>${miolo}</h2>`;
      else {
        const classes = [b.tipo === "rodape" ? "rodape" : "", bi === 0 && !b.recuo && b.tipo === "par" ? "continua" : "", b.recuo ? "recuo" : ""].filter(Boolean).join(" ");
        html += `<p${classes ? ` class="${classes}"` : ""}>${miolo}</p>`;
      }
    });
    return { itens, html };
  }

  // ---------------------------------------------------------- grifos
  // Quais letras de cada trecho caem dentro dos retângulos de um grifo.
  #trechosDoItem(it, anotacoes) {
    const n = it.s.length;
    const dono = new Array(n).fill(null);
    const cy = it.nyBase - it.nt * 0.35;
    for (const a of anotacoes) {
      for (const r of a.retangulos) {
        if (cy < r.y || cy > r.y + r.h) continue;
        for (let k = 0; k < n; k++) {
          const cx = it.nx + it.nw * ((k + 0.5) / n);
          if (cx >= r.x && cx <= r.x + r.w) dono[k] = a;
        }
      }
    }
    return dono;
  }

  #marcar(linha) {
    const num = Number(linha.dataset.pagina);
    const pg = this.paginas.get(num);
    if (!pg) return;
    const anotacoes = this.fonteAnotacoes(num);
    for (const span of linha.querySelectorAll(".t")) {
      const it = pg.itens[Number(span.dataset.i)];
      if (!it) continue;
      let texto = it.s;
      // o hífen removido não está no span
      if (span.nextElementSibling?.classList.contains("hifen")) texto = texto.slice(0, -1);
      const dono = anotacoes.length ? this.#trechosDoItem(it, anotacoes) : [];
      if (!dono.some(Boolean)) {
        if (span.childElementCount) span.textContent = texto;
        continue;
      }
      span.replaceChildren();
      let k = 0;
      while (k < texto.length) {
        const a = dono[k];
        let j = k + 1;
        while (j < texto.length && dono[j] === a) j++;
        const pedaco = texto.slice(k, j);
        if (a) {
          const m = document.createElement("mark");
          m.className = `marca-texto ${a.estilo === "sublinhado" ? "sublinhado" : "marca"}${a.id === this.ativa ? " ativo" : ""}`;
          m.dataset.id = a.id;
          m.style.setProperty("--cor", hexDaCor(a.cor));
          m.textContent = pedaco;
          span.append(m);
        } else {
          span.append(pedaco);
        }
        k = j;
      }
    }
  }

  redesenhar() {
    this.container.querySelectorAll(".linha-texto.montada").forEach((l) => this.#marcar(l));
  }

  // Converte uma seleção no texto corrido em retângulos da página do PDF.
  selecao(range) {
    const ini = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const linha = ini?.closest(".linha-texto");
    if (!linha) return null;
    const num = Number(linha.dataset.pagina);
    const pg = this.paginas.get(num);
    if (!pg) return null;
    const brutos = [];
    for (const span of linha.querySelectorAll(".t")) {
      if (!range.intersectsNode(span)) continue;
      const it = pg.itens[Number(span.dataset.i)];
      if (!it) continue;
      const comp = span.textContent.length;
      const pos = (no, off) => {
        const r = document.createRange();
        r.setStart(span, 0);
        r.setEnd(no, off);
        return r.toString().length;
      };
      const a = span.contains(range.startContainer) ? pos(range.startContainer, range.startOffset) : 0;
      const b = span.contains(range.endContainer) ? pos(range.endContainer, range.endOffset) : comp;
      if (b <= a) continue;
      const n = it.s.length;
      brutos.push({
        x: it.nx + it.nw * (a / n),
        w: it.nw * ((b - a) / n),
        y: it.nyBase - it.nt * 0.82,
        h: it.nt * 1.05,
      });
    }
    if (!brutos.length) return null;
    return { pagina: num, brutos };
  }

  // Posição (na tela) do primeiro pedaço grifado de uma nota.
  ancora(linha, a) {
    const m = linha.querySelector(`mark[data-id="${CSS.escape(a.id)}"]`);
    if (m) return m.getBoundingClientRect().top;
    // sem marca visível (ex.: posição antiga): usa a proporção da página
    const r = linha.firstElementChild.getBoundingClientRect();
    const topo = a.retangulos.reduce((mm, x) => Math.min(mm, x.y), 1);
    return r.top + topo * r.height;
  }

  // ---------------------------------------------------------- navegação
  paginasVisiveis() {
    const out = [];
    const P = this.livro.palco.getBoundingClientRect();
    for (const linha of this.container.querySelectorAll(".linha-texto.montada")) {
      const r = linha.getBoundingClientRect();
      if (r.bottom < P.top - 1500 || r.top > P.bottom + 1500) continue;
      const num = Number(linha.dataset.pagina);
      out.push({ num, lado: "unica", el: linha, margem: linha.querySelector(".margem"), ancora: (a) => this.ancora(linha, a) });
    }
    return out;
  }

  irPara(num, suave) {
    const linha = this.container.querySelector(`.linha-texto[data-pagina="${num}"]`);
    if (!linha) return;
    const rolar = (comportamento) =>
      this.livro.palco.scrollTo({ top: this.container.offsetTop + linha.offsetTop - 16, behavior: comportamento });
    this.ignorarAte = performance.now() + (suave ? 900 : 700);
    rolar(suave ? "smooth" : "auto");
    // as páginas vizinhas ganham texto e mudam de altura: acerta a posição de novo
    clearTimeout(this.timerAjuste);
    if (!suave) this.timerAjuste = setTimeout(() => rolar("auto"), 450);
    this.livro.atual = num;
    this.aoMudar();
  }

  paginaNaTela() {
    if (performance.now() < (this.ignorarAte || 0)) return null;
    const P = this.livro.palco.getBoundingClientRect();
    const ref = P.top + P.height * 0.3;
    // busca binária pelas posições das linhas
    const linhas = this.container.children;
    let lo = 0, hi = linhas.length - 1, achou = 0;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (linhas[m].getBoundingClientRect().top <= ref) { achou = m; lo = m + 1; } else hi = m - 1;
    }
    return achou + 1;
  }
}
