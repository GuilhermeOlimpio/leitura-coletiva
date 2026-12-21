// O livro: renderiza o PDF com pdf.js em dois modos.
//  - "livro": uma ou duas páginas com lombada, virando as folhas com o mouse.
//  - "rolagem": uma página embaixo da outra, rolando para continuar a leitura.
// Os dois modos aceitam zoom.

import * as pdfjsLib from "../vendor/pdfjs/pdf.min.mjs";
import { VistaTexto } from "./texto.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
const BASE_PDFJS = new URL("../vendor/pdfjs/", import.meta.url).href;

const DURACAO = 650; // ms de uma virada completa
export const NIVEIS_ZOOM = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export class Livro {
  constructor({ palco, livro, rolagem, texto, margemEsq, margemDir, chave }) {
    this.palco = palco;
    this.texto = new VistaTexto({ livro: this, container: texto, aoMudar: () => this.#emitirRolagem() });
    this.el = livro;
    this.rolagem = rolagem;
    this.margemEsq = margemEsq;
    this.margemDir = margemDir;
    this.chave = chave || location.pathname;
    this.slotEsq = livro.querySelector(".slot-esq");
    this.slotDir = livro.querySelector(".slot-dir");
    this.folha = livro.querySelector(".folha");
    this.frente = this.folha.querySelector(".frente");
    this.verso = this.folha.querySelector(".verso");
    this.dica = livro.querySelector(".dica-canto");
    this.cache = new Map();
    this.atual = 1;
    this.dupla = true;
    this.virada = null;
    this.ouvintes = { mudanca: [], paginaCriada: [], layout: [] };
    this.chaveTamanho = "";
    this.modo = localStorage.getItem("leitura-coletiva:modo") || (window.innerWidth < 700 ? "rolagem" : "livro");
    this.zoom = parseFloat(localStorage.getItem("leitura-coletiva:zoom:" + this.modo) || "1") || 1;
  }

  on(ev, cb) { this.ouvintes[ev].push(cb); }
  #emitir(ev, ...args) { this.ouvintes[ev].forEach((cb) => cb(...args)); }

  async abrir(bytes) {
    this.bytes = bytes;
    // o pdf.js toma posse do buffer; guardamos uma cópia para exportar depois
    this.pdf = await pdfjsLib.getDocument({
      data: bytes.slice(),
      cMapUrl: BASE_PDFJS + "cmaps/",
      cMapPacked: true,
      standardFontDataUrl: BASE_PDFJS + "standard_fonts/",
    }).promise;
    this.total = this.pdf.numPages;
    const p1 = await this.pdf.getPage(1);
    const vp = p1.getViewport({ scale: 1 });
    this.proporcao = vp.width / vp.height;

    const salvo = parseInt(localStorage.getItem(this.#chavePagina()) || "1", 10);
    this.atual = Math.min(Math.max(1, salvo || 1), this.total);

    this.layout();
    this.#instalarEventos();
  }

  #chavePagina() { return "leitura-coletiva:pagina:" + this.chave; }

  // ---------------------------------------------------------- modo e zoom
  definirModo(modo) {
    if (modo === this.modo) return;
    this.#cancelarVirada();
    this.modo = modo;
    localStorage.setItem("leitura-coletiva:modo", modo);
    this.zoom = parseFloat(localStorage.getItem("leitura-coletiva:zoom:" + modo) || "1") || 1;
    this.layout();
  }

  definirZoom(z) {
    z = Math.min(3, Math.max(0.5, Math.round(z * 100) / 100));
    if (z === this.zoom) return;
    this.zoom = z;
    localStorage.setItem("leitura-coletiva:zoom:" + this.modo, String(z));
    this.layout();
  }

  aumentarZoom() { this.definirZoom(NIVEIS_ZOOM.find((n) => n > this.zoom + 0.001) ?? 3); }
  diminuirZoom() { this.definirZoom([...NIVEIS_ZOOM].reverse().find((n) => n < this.zoom - 0.001) ?? 0.5); }

  // ---------------------------------------------------------- layout
  layout() {
    const rolando = this.modo === "rolagem";
    const texto = this.modo === "texto";
    this.palco.classList.toggle("modo-rolagem", rolando);
    this.palco.classList.toggle("modo-texto", texto);
    this.palco.classList.toggle("modo-livro", !rolando && !texto);
    const W = this.palco.clientWidth;
    const H = this.palco.clientHeight;
    const a = this.proporcao;
    const z = this.zoom;
    let mW, pw, dupla = false;

    if (texto) {
      mW = W >= 900 ? Math.min(320, Math.max(240, W * 0.24)) : 0;
      pw = Math.min(W - 40, 860);
    } else if (rolando) {
      mW = W >= 780 ? Math.min(320, Math.max(230, W * 0.26)) : 0;
      pw = Math.min(W - mW - 50, 860) * z;
    } else {
      const altDisp = Math.max(200, H - 48);
      mW = W >= 1250 ? 270 : W >= 1000 ? 210 : 0;
      pw = Math.min(altDisp * a, (W - 2 * mW - 70) / 2);
      dupla = W >= 900 && pw >= 250 && W > H * 0.9;
      if (!dupla) {
        mW = W >= 780 ? Math.min(300, W * 0.3) : 0;
        pw = Math.min(altDisp * a, W - mW - 50);
      }
      pw *= z;
    }
    pw = Math.max(120, Math.floor(pw));
    const ph = Math.floor(pw / a);

    this.dupla = dupla;
    this.pw = pw;
    this.ph = ph;
    this.larguraMargem = mW;
    this.el.classList.toggle("dupla", dupla);
    this.el.classList.toggle("simples", !dupla);
    for (const alvo of [this.el, this.rolagem]) {
      alvo.style.setProperty("--pw", pw + "px");
      alvo.style.setProperty("--ph", ph + "px");
    }
    this.palco.style.setProperty("--margem", mW + "px");
    this.palco.classList.toggle("sem-margem", mW === 0);
    this.palco.classList.toggle("modo-dupla", dupla);

    const chave = `${pw}x${ph}`;
    if (chave !== this.chaveTamanho) {
      this.chaveTamanho = chave;
      for (const item of this.cache.values()) item.velho = true;
    }
    this.#cancelarVirada();
    if (texto) {
      this.slotEsq.replaceChildren();
      this.slotDir.replaceChildren();
      this.observador?.disconnect();
      this.rolagem.replaceChildren();
      this.texto.montar();
    } else if (rolando) {
      this.texto.desmontar();
      this.slotEsq.replaceChildren();
      this.slotDir.replaceChildren();
      this.#montarRolagem();
    } else {
      this.texto.desmontar();
      this.observador?.disconnect();
      this.rolagem.replaceChildren();
      this.#montar();
      // com zoom, começa com o livro centralizado
      this.palco.scrollTo((this.palco.scrollWidth - this.palco.clientWidth) / 2, 0);
    }
    this.#emitir("layout");
  }

  // ---------------------------------------------------------- páginas
  #visiveis(num = this.atual) {
    if (this.modo !== "livro" || !this.dupla) return { esq: null, dir: num };
    const s = Math.floor(num / 2);
    const esq = 2 * s >= 1 ? 2 * s : null;
    const dir = 2 * s + 1 <= this.total ? 2 * s + 1 : null;
    return { esq, dir };
  }

  // Páginas na tela, com a margem onde ficam as notas de cada uma.
  paginasVisiveis() {
    if (this.modo === "texto") return this.texto.paginasVisiveis();
    if (this.modo === "rolagem") {
      const out = [];
      for (const linha of this.rolagem.querySelectorAll(".linha-pagina.montada")) {
        const num = Number(linha.dataset.pagina);
        const el = this.cache.get(num)?.el;
        if (el) out.push({ num, lado: "unica", el, margem: linha.querySelector(".margem") });
      }
      return out;
    }
    const v = this.#visiveis();
    const out = [];
    if (v.esq) out.push({ num: v.esq, lado: "esq", el: this.cache.get(v.esq)?.el, margem: this.margemEsq });
    if (v.dir) out.push({ num: v.dir, lado: this.dupla ? "dir" : "unica", el: this.cache.get(v.dir)?.el, margem: this.margemDir });
    return out;
  }

  // Página mais adiantada que está na tela (para o progresso de leitura).
  paginaMaisAdiantada() {
    if (this.modo !== "livro") return this.atual;
    const v = this.#visiveis();
    return v.dir || v.esq || this.atual;
  }

  elementoDaPagina(num) { return this.cache.get(num)?.el || null; }

  #pagina(num) {
    if (!num || num < 1 || num > this.total) {
      const vazia = document.createElement("div");
      vazia.className = "pagina vazia";
      return vazia;
    }
    let item = this.cache.get(num);
    if (item && !item.velho) return item.el;
    if (!item) {
      const el = document.createElement("div");
      el.className = "pagina";
      el.dataset.pagina = num;
      el.innerHTML =
        '<div class="pagina-miolo"><canvas></canvas><div class="camada-grifos"></div><div class="textLayer"></div></div>';
      item = { el };
      this.cache.set(num, item);
    }
    item.velho = false;
    const miolo = item.el.querySelector(".pagina-miolo");
    if (miolo.dataset.tamanho !== this.chaveTamanho) {
      miolo.style.width = this.pw + "px";
      miolo.style.height = this.ph + "px";
    }
    item.pronta = this.#renderizar(num, item);
    this.#limparCache();
    this.#emitir("paginaCriada", num, item.el);
    return item.el;
  }

  async #renderizar(num, item) {
    const token = (item.token = Symbol());
    const page = await this.pdf.getPage(num);
    if (item.token !== token) return;
    const vp1 = page.getViewport({ scale: 1 });
    const escala = Math.min(this.pw / vp1.width, this.ph / vp1.height);
    const vp = page.getViewport({ scale: escala });
    const miolo = item.el.querySelector(".pagina-miolo");
    miolo.style.width = vp.width + "px";
    miolo.style.height = vp.height + "px";
    miolo.dataset.tamanho = this.chaveTamanho;
    miolo.style.setProperty("--total-scale-factor", escala);
    miolo.style.setProperty("--scale-round-x", "1px");
    miolo.style.setProperty("--scale-round-y", "1px");

    // limita o tamanho do canvas em zoom alto (memória do navegador)
    let dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const maxPx = 16e6;
    if (vp.width * vp.height * dpr * dpr > maxPx) dpr = Math.sqrt(maxPx / (vp.width * vp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    const ctx = canvas.getContext("2d");
    item.tarefa?.cancel();
    item.tarefa = page.render({
      canvasContext: ctx, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
    });
    try { await item.tarefa.promise; } catch { return; }
    if (item.token !== token) return;
    miolo.querySelector("canvas").replaceWith(canvas);

    const camadaTexto = document.createElement("div");
    camadaTexto.className = "textLayer";
    const tl = new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent(), container: camadaTexto, viewport: vp });
    try { await tl.render(); } catch { return; }
    if (item.token !== token) return;
    miolo.querySelector(".textLayer").replaceWith(camadaTexto);
  }

  #limparCache() {
    const limite = this.modo === "rolagem" ? 24 : 14;
    if (this.cache.size <= limite) return;
    for (const [num, item] of this.cache) {
      if (this.cache.size <= limite) break;
      if (!item.el.isConnected && Math.abs(num - this.atual) > 3) {
        item.token = null;
        item.tarefa?.cancel();
        this.cache.delete(num);
      }
    }
  }

  #colocar(slot, el, lado) {
    el.classList.remove("lado-esq", "lado-dir", "lado-unica");
    el.classList.add("lado-" + lado);
    slot.replaceChildren(el);
  }

  #salvarPosicao() { localStorage.setItem(this.#chavePagina(), String(this.atual)); }

  #montar() {
    const v = this.#visiveis();
    this.folha.hidden = true;
    this.el.classList.remove("virando");
    if (this.dupla) {
      this.#colocar(this.slotEsq, v.esq ? this.#pagina(v.esq) : this.#capaInterna("esq"), "esq");
      this.#colocar(this.slotDir, v.dir ? this.#pagina(v.dir) : this.#capaInterna("dir"), "dir");
    } else {
      this.slotEsq.replaceChildren();
      this.#colocar(this.slotDir, this.#pagina(v.dir), "unica");
    }
    this.#atualizarEspessura();
    this.#preCarregar();
    this.#salvarPosicao();
    this.#emitir("mudanca");
  }

  // Antes da primeira página e depois da última, mostra a contracapa.
  #capaInterna(lado) {
    const el = document.createElement("div");
    el.className = "pagina vazia contracapa contracapa-" + lado;
    return el;
  }

  #preCarregar() {
    const v = this.#visiveis();
    const ultimo = v.dir || v.esq;
    const primeiro = v.esq || v.dir;
    const extra = this.dupla ? [ultimo + 1, ultimo + 2, primeiro - 1, primeiro - 2] : [ultimo + 1, primeiro - 1];
    setTimeout(() => {
      if (this.modo !== "livro") return;
      extra.forEach((n) => { if (n >= 1 && n <= this.total) this.#pagina(n); });
    }, 300);
  }

  #atualizarEspessura() {
    const frac = this.total > 1 ? (this.atual - 1) / (this.total - 1) : 0;
    const max = Math.min(10, 2 + this.total / 40);
    this.el.style.setProperty("--esp-esq", (frac * max).toFixed(1) + "px");
    this.el.style.setProperty("--esp-dir", ((1 - frac) * max).toFixed(1) + "px");
  }

  textoIndicador() {
    const v = this.#visiveis();
    const ps = [v.esq, v.dir].filter(Boolean);
    return (ps.length > 1 ? `p. ${ps[0]}–${ps[1]}` : `p. ${ps[0]}`) + ` de ${this.total}`;
  }

  // ---------------------------------------------------------- modo rolagem
  #montarRolagem() {
    this.observador?.disconnect();
    const frag = document.createDocumentFragment();
    for (let n = 1; n <= this.total; n++) {
      const linha = document.createElement("div");
      linha.className = "linha-pagina";
      linha.dataset.pagina = n;
      linha.innerHTML = `<div class="caixa-pagina"></div><aside class="margem margem-pagina" aria-label="Notas da página ${n}"></aside>`;
      frag.append(linha);
    }
    this.rolagem.replaceChildren(frag);
    this.observador = new IntersectionObserver((entradas) => {
      let mudou = false;
      for (const e of entradas) {
        const linha = e.target;
        const num = Number(linha.dataset.pagina);
        const caixa = linha.firstElementChild;
        if (e.isIntersecting) {
          if (!linha.classList.contains("montada")) {
            linha.classList.add("montada");
            this.#colocar(caixa, this.#pagina(num), "unica");
            mudou = true;
          }
        } else if (linha.classList.contains("montada")) {
          linha.classList.remove("montada");
          caixa.replaceChildren();
          linha.querySelector(".margem").replaceChildren();
        }
      }
      if (mudou) { this.#emitirRolagem(); this.#aoRolar(); }
    }, { root: this.palco, rootMargin: "1200px 0px" });
    this.rolagem.querySelectorAll(".linha-pagina").forEach((l) => this.observador.observe(l));
    this.#rolarAte(this.atual, false);
  }

  #emitirRolagem() {
    clearTimeout(this.timerRolagem);
    this.timerRolagem = setTimeout(() => this.#emitir("mudanca"), 60);
  }

  #rolarAte(num, suave) {
    const linha = this.rolagem.querySelector(`.linha-pagina[data-pagina="${num}"]`);
    if (!linha) return;
    const topo = this.rolagem.offsetTop + linha.offsetTop - 12;
    this.ignorarRolagemAte = performance.now() + (suave ? 700 : 100);
    this.palco.scrollTo({ top: topo, behavior: suave ? "smooth" : "auto" });
    this.atual = num;
    this.#salvarPosicao();
    this.#emitirRolagem();
  }

  #aoRolar() {
    if (this.modo === "texto") {
      if (this.rafTexto) return;
      this.rafTexto = requestAnimationFrame(() => {
        this.rafTexto = null;
        const n = this.texto.paginaNaTela();
        if (n && n !== this.atual) {
          this.atual = n;
          this.#salvarPosicao();
          this.#emitirRolagem();
        }
      });
      return;
    }
    if (this.modo !== "rolagem" || this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      if (performance.now() < (this.ignorarRolagemAte || 0)) return;
      // todas as linhas têm a mesma altura: a conta é direta
      const passo = this.ph + 22;
      const y = this.palco.scrollTop - this.rolagem.offsetTop - 24 + this.palco.clientHeight * 0.35;
      const atual = Math.min(this.total, Math.max(1, Math.floor(y / passo) + 1));
      if (atual !== this.atual) {
        this.atual = atual;
        this.#salvarPosicao();
        this.#emitirRolagem();
      }
    });
  }

  // ---------------------------------------------------------- navegação
  podeAvancar() {
    if (this.modo !== "livro" || !this.dupla) return this.atual < this.total;
    return 2 * Math.floor(this.atual / 2) + 2 <= this.total;
  }
  podeVoltar() {
    if (this.modo !== "livro" || !this.dupla) return this.atual > 1;
    return Math.floor(this.atual / 2) > 0;
  }

  irPara(num, { suave = false } = {}) {
    num = Math.min(Math.max(1, num), this.total);
    if (this.modo === "texto") return this.texto.irPara(num, suave);
    if (this.modo === "rolagem") return this.#rolarAte(num, suave);
    const a = this.#visiveis(num), b = this.#visiveis();
    if (a.esq === b.esq && a.dir === b.dir) return;
    this.#cancelarVirada();
    this.atual = num;
    this.#montar();
  }

  avancar() {
    if (this.modo === "texto") return this.podeAvancar() && this.texto.irPara(this.atual + 1, true);
    if (this.modo === "rolagem") return this.podeAvancar() && this.#rolarAte(this.atual + 1, true);
    if (!this.virada && this.podeAvancar()) this.#animarVirada("prox");
  }
  voltar() {
    if (this.modo === "texto") return this.podeVoltar() && this.texto.irPara(this.atual - 1, true);
    if (this.modo === "rolagem") return this.podeVoltar() && this.#rolarAte(this.atual - 1, true);
    if (!this.virada && this.podeVoltar()) this.#animarVirada("ant");
  }

  #animarVirada(dir) {
    this.#iniciarVirada(dir);
    this.#animarPara(1);
  }

  // ---------------------------------------------------------- virada de página
  #iniciarVirada(dir) {
    const f = this.folha;
    let destino;
    f.classList.remove("eixo-esq", "eixo-dir", "sobre-esq", "sobre-dir", "simples");
    if (this.dupla) {
      if (dir === "prox") {
        const s = Math.floor(this.atual / 2) + 1;
        destino = { esq: 2 * s, dir: 2 * s + 1 <= this.total ? 2 * s + 1 : null, ancora: 2 * s };
        f.classList.add("sobre-dir", "eixo-esq");
        this.#colocar(this.frente, this.slotDir.firstChild, "dir");
        this.#colocar(this.verso, this.#pagina(destino.esq), "esq");
        this.#colocar(this.slotDir, destino.dir ? this.#pagina(destino.dir) : this.#capaInterna("dir"), "dir");
      } else {
        const s = Math.floor(this.atual / 2) - 1;
        destino = { esq: s >= 1 ? 2 * s : null, dir: 2 * s + 1, ancora: Math.max(1, 2 * s) };
        f.classList.add("sobre-esq", "eixo-dir");
        this.#colocar(this.frente, this.slotEsq.firstChild, "esq");
        this.#colocar(this.verso, this.#pagina(destino.dir), "dir");
        this.#colocar(this.slotEsq, destino.esq ? this.#pagina(destino.esq) : this.#capaInterna("esq"), "esq");
      }
    } else {
      f.classList.add("simples", "sobre-dir", "eixo-esq");
      if (dir === "prox") {
        destino = { ancora: this.atual + 1 };
        this.#colocar(this.frente, this.slotDir.firstChild, "unica");
        this.#colocar(this.verso, this.#versoBranco(), "unica");
        this.#colocar(this.slotDir, this.#pagina(destino.ancora), "unica");
      } else {
        destino = { ancora: this.atual - 1 };
        this.#colocar(this.frente, this.#pagina(destino.ancora), "unica");
        this.#colocar(this.verso, this.#versoBranco(), "unica");
      }
    }
    this.virada = { dir, destino, p: 0 };
    this.el.classList.add("virando");
    f.hidden = false;
    this.dica.className = "dica-canto";
    this.#aplicar(0);
  }

  #versoBranco() {
    const el = document.createElement("div");
    el.className = "pagina vazia verso-papel";
    return el;
  }

  // p = 0 (folha parada) … 1 (folha virada)
  #aplicar(p) {
    const vr = this.virada;
    vr.p = p;
    let rot, opac = 1;
    if (this.dupla) {
      rot = vr.dir === "prox" ? -180 * p : 180 * p;
    } else if (vr.dir === "prox") {
      rot = -180 * p;
      opac = p < 0.55 ? 1 : Math.max(0, 1 - (p - 0.55) / 0.35);
    } else {
      rot = -180 * (1 - p);
      opac = p > 0.45 ? 1 : Math.max(0, (p - 0.1) / 0.35);
    }
    const ang = Math.abs(rot);
    const lift = Math.sin((ang * Math.PI) / 180) * 8;
    this.folha.style.transform = `translateZ(${lift}px) rotateY(${rot}deg)`;
    this.folha.style.opacity = opac;
    this.frente.style.setProperty("--sombra", Math.min(1, ang / 90) * 0.35);
    this.verso.style.setProperty("--sombra", Math.min(1, (180 - ang) / 90) * 0.35);
    this.el.style.setProperty("--sombra-chao", (Math.sin((ang * Math.PI) / 180) * 0.5).toFixed(3));
  }

  #animarPara(alvo, duracao) {
    const vr = this.virada;
    const de = vr.p;
    const dur = duracao ?? Math.max(180, DURACAO * Math.abs(alvo - de));
    const t0 = performance.now();
    vr.animando = true;
    const passo = (t) => {
      if (this.virada !== vr) return;
      const k = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      this.#aplicar(de + (alvo - de) * e);
      if (k < 1) requestAnimationFrame(passo);
      else this.#finalizar(alvo === 1);
    };
    requestAnimationFrame(passo);
  }

  #finalizar(completou) {
    const vr = this.virada;
    this.virada = null;
    if (completou) this.atual = vr.destino.ancora;
    this.frente.querySelector(".pagina")?.remove();
    this.verso.querySelector(".pagina")?.remove();
    this.folha.style.transform = "";
    this.#montar();
  }

  #cancelarVirada() {
    if (!this.virada) return;
    this.virada = null;
    this.folha.hidden = true;
    this.el.classList.remove("virando");
  }

  // ---------------------------------------------------------- mouse e toque
  #zona(x, tipo = "mouse") {
    const r = this.el.getBoundingClientRect();
    // no toque a borda é mais estreita, para sobrar texto selecionável
    const z = tipo === "mouse" ? Math.max(26, Math.min(90, this.pw * 0.11)) : Math.max(22, Math.min(40, this.pw * 0.08));
    if (x > r.right - z && x <= r.right + 14) return "prox";
    if (x < r.left + z && x >= r.left - 14) return "ant";
    return null;
  }

  #progressoDoPonteiro(x) {
    const r = this.el.getBoundingClientRect();
    const vr = this.virada;
    const pw = this.pw;
    if (this.dupla) {
      const lombada = r.left + pw;
      const c = vr.dir === "prox" ? (x - lombada) / pw : (lombada - x) / pw;
      return Math.acos(Math.max(-1, Math.min(1, c))) / Math.PI;
    }
    const th = Math.acos(Math.max(-1, Math.min(1, (x - r.left) / pw))) / Math.PI;
    return vr.dir === "prox" ? th : 1 - th;
  }

  #instalarEventos() {
    const el = this.el;
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || this.virada || this.modo !== "livro") return;
      const dir = this.#zona(e.clientX, e.pointerType);
      if (!dir) return;
      if (dir === "prox" ? !this.podeAvancar() : !this.podeVoltar()) return;
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      el.setPointerCapture(e.pointerId);
      this.arrasto = { dir, x0: e.clientX, moveu: false, ultX: e.clientX, ultT: performance.now(), vel: 0 };
    });

    el.addEventListener("pointermove", (e) => {
      const a = this.arrasto;
      if (!a) {
        if (this.virada || e.pointerType !== "mouse") return;
        const dir = this.#zona(e.clientX);
        const pode = dir && (dir === "prox" ? this.podeAvancar() : this.podeVoltar());
        const r = el.getBoundingClientRect();
        const embaixo = e.clientY > r.top + r.height / 2;
        this.dica.className = "dica-canto" + (pode ? ` ativa dica-${dir} ${embaixo ? "embaixo" : "em-cima"}` : "");
        el.classList.toggle("cursor-virar", !!pode);
        return;
      }
      if (!a.moveu && Math.abs(e.clientX - a.x0) > 6) {
        a.moveu = true;
        this.#iniciarVirada(a.dir);
      }
      if (a.moveu && this.virada && !this.virada.animando) {
        const t = performance.now();
        a.vel = (e.clientX - a.ultX) / Math.max(1, t - a.ultT);
        a.ultX = e.clientX; a.ultT = t;
        this.#aplicar(this.#progressoDoPonteiro(e.clientX));
      }
    });

    const soltar = (e) => {
      const a = this.arrasto;
      if (!a) return;
      this.arrasto = null;
      if (e.type === "pointercancel") {
        // o sistema tomou o gesto (ex.: pressionar e segurar para selecionar no celular)
        if (a.moveu && this.virada && !this.virada.animando) this.#animarPara(0);
        return;
      }
      if (!a.moveu) {
        // clique simples na borda: vira a página inteira
        if (!this.virada) this.#animarVirada(a.dir);
        return;
      }
      if (!this.virada || this.virada.animando) return;
      const sentido = a.dir === "prox" ? -1 : 1;
      const rapido = a.vel * sentido > 0.5;
      this.#animarPara(this.virada.p > 0.4 || rapido ? 1 : 0);
    };
    el.addEventListener("pointerup", soltar);
    el.addEventListener("pointercancel", soltar);
    el.addEventListener("pointerleave", () => {
      if (!this.arrasto) { this.dica.className = "dica-canto"; el.classList.remove("cursor-virar"); }
    });

    this.palco.addEventListener("scroll", () => this.#aoRolar(), { passive: true });

    // Ctrl + roda do mouse (ou pinça no trackpad) muda o zoom
    this.palco.addEventListener("wheel", (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      this.acumuladoZoom = (this.acumuladoZoom || 0) + e.deltaY;
      clearTimeout(this.timerZoom);
      this.timerZoom = setTimeout(() => {
        const d = this.acumuladoZoom;
        this.acumuladoZoom = 0;
        this.definirZoom(this.zoom * Math.exp(-d / 300));
      }, 120);
    }, { passive: false });

    let timer;
    let larguraAntes = window.innerWidth;
    window.addEventListener("resize", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // no celular a barra do navegador muda a altura ao rolar: ignora isso no modo rolagem
        if (this.modo !== "livro" && window.innerWidth === larguraAntes) return;
        larguraAntes = window.innerWidth;
        this.layout();
      }, 150);
    });
  }
}
