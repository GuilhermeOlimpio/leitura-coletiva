import { criarStore } from "./store.js";
import { Livro } from "./book.js";
import { Anotacoes } from "./annotations.js";
import { PainelTags } from "./tags.js";
import { BarraProgresso } from "./progresso.js";
import { GavetaLeituras } from "./leituras.js";
import { Fichario } from "./fichario.js";
import { aviso } from "./util.js";
import { aplicarIcones } from "./icones.js";

aplicarIcones();

const config = window.LEITURA_CONFIG || {};
const store = criarStore(config);
const $ = (s) => document.querySelector(s);

let livro = null;
let anotacoes = null;

// ------------------------------------------------------------ login
function mostrarLogin() {
  $("#leitor").hidden = true;
  $("#login").hidden = false;
  document.querySelectorAll("#login .titulo-site").forEach((t) => (t.textContent = config.nomeSite || "Leitura Coletiva"));
  const form = $("#login-form");
  form.querySelector(".aviso-demo").hidden = !store.demo;
  form.querySelector(".aviso-convite").hidden = !localStorage.getItem("leitura-coletiva:convite");
  if (localStorage.getItem("leitura-coletiva:convite") && (config.permitirCadastro || store.demo)) alternarCadastro(true);
  form.querySelector(".alternar-cadastro").hidden = !(config.permitirCadastro || store.demo);
  form.email.focus();
}

let modoCadastro = false;
function alternarCadastro(ligar) {
  modoCadastro = ligar;
  const form = $("#login-form");
  form.querySelector(".campo-nome").hidden = !ligar;
  form.nome.required = ligar;
  form.senha.autocomplete = ligar ? "new-password" : "current-password";
  form.querySelector(".btn-principal").textContent = ligar ? "Criar conta" : "Entrar";
  form.querySelector(".alternar-cadastro").textContent = ligar ? "Já tenho conta. Entrar" : "Não tem conta? Criar conta";
  form.querySelector(".login-erro").textContent = "";
}

$("#login-form .alternar-cadastro").addEventListener("click", () => alternarCadastro(!modoCadastro));

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const erro = form.querySelector(".login-erro");
  const botao = form.querySelector(".btn-principal");
  erro.textContent = "";
  botao.disabled = true;
  try {
    const email = form.email.value.trim();
    const senha = form.senha.value;
    if (modoCadastro) {
      const u = await store.cadastrar(form.nome.value.trim(), email, senha);
      if (u && u.confirmar) {
        erro.textContent = "Conta criada. Enviamos um link para o seu e-mail: confirme e depois entre aqui.";
        alternarCadastro(false);
        return;
      }
    } else {
      await store.entrar(email, senha);
    }
    form.senha.value = "";
    await abrirLeitor();
  } catch (err) {
    erro.textContent = err.message || String(err);
  } finally {
    botao.disabled = false;
  }
});

$("#btn-sair").addEventListener("click", async () => {
  await store.sair();
  location.reload();
});

// ------------------------------------------------------------ leitor
// Link de convite (?convite=CODIGO): guarda até a pessoa entrar
const conviteNaUrl = new URLSearchParams(location.search).get("convite");
if (conviteNaUrl) {
  localStorage.setItem("leitura-coletiva:convite", conviteNaUrl);
  history.replaceState(null, "", location.pathname);
}
async function aceitarConvite() {
  const codigo = localStorage.getItem("leitura-coletiva:convite");
  if (!codigo) return null;
  localStorage.removeItem("leitura-coletiva:convite");
  try {
    const g = await store.entrarNoGrupo(codigo);
    aviso(`Bem-vindo(a) ao grupo "${g.nome}"!`);
    return g;
  } catch (e) {
    aviso(e.message || String(e), "erro");
    return null;
  }
}

async function escolherLeitura(grupoNovo) {
  const leituras = await store.listarLeituras();
  let pedida = new URLSearchParams(location.search).get("leitura") || localStorage.getItem("leitura-coletiva:ultima");
  // quem acabou de entrar num grupo abre a primeira leitura dele
  if (grupoNovo) pedida = leituras.find((l) => l.grupo_id === grupoNovo.id)?.id || pedida;
  const atual = leituras.find((l) => l.id === pedida) || leituras[0] || null;
  if (atual) localStorage.setItem("leitura-coletiva:ultima", atual.id);
  return { leituras, atual };
}

async function abrirLeitor() {
  $("#login").hidden = true;
  $("#leitor").hidden = false;
  $("#faixa-demo").hidden = !store.demo;
  $("#usuario-nome").textContent = store.usuario?.nome || "";
  if (livro) return;

  const grupoNovo = await aceitarConvite();
  const { leituras, atual } = await escolherLeitura(grupoNovo);
  const grupos = await store.listarGrupos();
  const gaveta = new GavetaLeituras({ store, el: $("#gaveta-leituras"), botao: $("#btn-leituras"), atual, leituras, grupos });
  if (!atual) {
    // nenhuma leitura visível: a pessoa ainda não está em nenhum grupo
    $("#carregando").textContent = "Você ainda não participa de nenhuma leitura. Use o link de convite que recebeu ou o código do grupo (menu Leituras, seção Grupos).";
    $("#titulo-leitura").textContent = config.nomeSite || "Leitura Coletiva";
    gaveta.abrir();
    return;
  }
  store.definirLivro(atual.id);
  document.title = atual.titulo;
  $("#titulo-leitura").textContent = atual.titulo;
  $("#titulo-leitura").title = atual.autor ? `${atual.titulo} — ${atual.autor}` : atual.titulo;

  livro = new Livro({
    palco: $("#palco"),
    livro: $("#livro"),
    rolagem: $("#rolagem"),
    texto: $("#texto"),
    margemEsq: $(".margem-esq"),
    margemDir: $(".margem-dir"),
    chave: atual.id,
  });
  anotacoes = new Anotacoes({
    livro, store,
    palco: $("#palco"),
    barra: $("#barra-selecao"),
    painel: $("#painel"),
    painelLista: $("#painel-lista"),
    contador: $("#contador-notas"),
    filtroAutor: $("#filtro-autor"),
    filtroCores: $("#filtro-cores"),
    filtroTag: $("#filtro-tag"),
  });
  const painelTags = new PainelTags({ anotacoes, store, container: $("#painel-tags") });
  const fichario = new Fichario({
    store, anotacoes, leitura: atual,
    container: $("#painel-fichas"),
    grupo: (grupos || []).find((g) => g.id === atual.grupo_id) || null,
    irParaFonte: (fo) => {
      if (fo.livro_id !== atual.id) {
        location.href = "?leitura=" + encodeURIComponent(fo.livro_id) + "#nota=" + fo.anotacao_id;
        return;
      }
      if (anotacoes.dados.some((a) => a.id === fo.anotacao_id)) anotacoes.ativar(fo.anotacao_id, { rolarPagina: true });
      else livro.irPara(fo.pagina);
    },
  });
  anotacoes.aoCriarFicha = async (a) => {
    anotacoes.abrirPainel("fichas");
    await fichario.levarGrifo(a);
  };

  // abas do painel
  const trocarAba = (aba) => {
    document.querySelectorAll("#painel .aba").forEach((b) => b.classList.toggle("ativa", b.dataset.aba === aba));
    document.querySelectorAll("#painel .aba-conteudo").forEach((c) => (c.hidden = c.dataset.aba !== aba));
    if (aba !== "fichas") document.body.classList.remove("rede-ampla");
    if (aba === "tags") painelTags.renderizar();
    if (aba === "fichas" && fichario.vista !== "editor") fichario.carregar().then(() => { if (fichario.vista !== "editor") fichario.renderizar(); });
  };
  anotacoes.aoTrocarAba = trocarAba;
  document.querySelectorAll("#painel .aba").forEach((b) => b.addEventListener("click", () => trocarAba(b.dataset.aba)));
  trocarAba("notas");

  const atualizarNav = () => {
    $("#indicador-pagina").textContent = livro.textoIndicador();
    $("#btn-anterior").disabled = !livro.podeVoltar();
    $("#btn-proxima").disabled = !livro.podeAvancar();
  };
  const atualizarModo = () => {
    $("#modo-livro").classList.toggle("ligado", livro.modo === "livro");
    $("#modo-rolagem").classList.toggle("ligado", livro.modo === "rolagem");
    $("#modo-texto").classList.toggle("ligado", livro.modo === "texto");
    $("#zoom-valor").textContent = Math.round(livro.zoom * 100) + "%";
    atualizarNav();
  };
  livro.on("mudanca", atualizarNav);
  livro.on("layout", atualizarModo);

  try {
    const bytes = await store.abrirPdf(atual.pdf);
    await livro.abrir(bytes);
    $("#carregando").hidden = true;
  } catch (e) {
    console.error(e);
    $("#carregando").textContent = "Não foi possível abrir o PDF. " + (e.message || "");
    return;
  }

  const barra = new BarraProgresso({ livro, store, el: $("#barra-progresso") });
  barra.carregar();
  await anotacoes.carregar();
  // link vindo de uma ficha de outra leitura: abre a nota
  const notaNaUrl = location.hash.match(/^#nota=([\w-]+)/)?.[1];
  if (notaNaUrl) { anotacoes.ativar(notaNaUrl, { rolarPagina: true }); history.replaceState(null, "", location.pathname + location.search); }
  store.assinar((tabela) => {
    if (tabela === "progresso") barra.carregar();
    else if (tabela === "fichas") fichario.recarregar();
    else anotacoes.agendarRecarga();
  });

  // quem está lendo agora
  const dadosPresenca = () => ({ id: store.usuario.id, nome: store.usuario.nome, pagina: livro.atual, modo: livro.modo });
  try { store.presenca(dadosPresenca(), (lista) => barra.definirOnline(lista)); } catch (e) { console.warn(e); }
  let timerPresenca;
  livro.on("mudanca", () => {
    clearTimeout(timerPresenca);
    timerPresenca = setTimeout(() => store.atualizarPresenca(dadosPresenca()), 1500);
  });

  $("#btn-anterior").addEventListener("click", () => livro.voltar());
  $("#btn-proxima").addEventListener("click", () => livro.avancar());
  $("#modo-livro").addEventListener("click", () => livro.definirModo("livro"));
  $("#modo-rolagem").addEventListener("click", () => livro.definirModo("rolagem"));
  $("#modo-texto").addEventListener("click", () => livro.definirModo("texto"));
  $("#zoom-mais").addEventListener("click", () => livro.aumentarZoom());
  $("#zoom-menos").addEventListener("click", () => livro.diminuirZoom());
  $("#zoom-valor").addEventListener("click", () => livro.definirZoom(1));
  $("#btn-notas").addEventListener("click", () => ($("#painel").hidden ? anotacoes.abrirPainel() : anotacoes.fecharPainel()));
  $("#fechar-painel").addEventListener("click", () => anotacoes.fecharPainel());
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("textarea, input, select")) return;
    if (e.key === "ArrowRight" || (e.key === "PageDown" && livro.modo === "livro")) livro.avancar();
    if (e.key === "ArrowLeft" || (e.key === "PageUp" && livro.modo === "livro")) livro.voltar();
    if ((e.ctrlKey || e.metaKey) && (e.key === "=" || e.key === "+")) { e.preventDefault(); livro.aumentarZoom(); }
    if ((e.ctrlKey || e.metaKey) && e.key === "-") { e.preventDefault(); livro.diminuirZoom(); }
    if ((e.ctrlKey || e.metaKey) && e.key === "0") { e.preventDefault(); livro.definirZoom(1); }
  });

  instalarExportacao(atual);

  // abrir no link de uma nota: ...#nota=<id>
  const m = location.hash.match(/nota=([\w-]+)/);
  if (m) anotacoes.ativar(m[1], { rolarPagina: true });
}

function instalarExportacao(leitura) {
  const modal = $("#modal-exportar");
  const form = $("#form-exportar");
  const status = form.querySelector(".form-status");
  const fechar = () => (modal.hidden = true);
  $("#btn-exportar").addEventListener("click", () => { status.textContent = ""; modal.hidden = false; });
  $("#cancelar-exportar").addEventListener("click", fechar);
  modal.addEventListener("click", (e) => { if (e.target === modal) fechar(); });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const escopo = form.escopo.value;
    const eu = store.usuario?.id;
    const lista = anotacoes.dados.filter((a) =>
      escopo === "minhas" ? a.autor_id === eu : escopo === "filtro" ? anotacoes.passaFiltro(a) : true);
    if (!lista.length) { status.textContent = "Não há anotações para exportar com essa escolha."; return; }
    const botao = form.querySelector("button[type=submit]");
    botao.disabled = true;
    status.textContent = `Preparando o PDF com ${lista.length} anotaç${lista.length === 1 ? "ão" : "ões"}…`;
    try {
      const { exportarPdf } = await import("./export.js");
      await exportarPdf({
        bytes: livro.bytes, anotacoes: lista, titulo: leitura.titulo,
        nomeTag: (id) => anotacoes.tagPorId(id)?.nome,
      });
      status.textContent = "Pronto! O download deve começar.";
      setTimeout(fechar, 1500);
    } catch (err) {
      console.error(err);
      status.textContent = "Não foi possível exportar: " + (err.message || err);
    } finally {
      botao.disabled = false;
    }
  });
}

// ------------------------------------------------------------ início
(async () => {
  try {
    const u = await store.iniciar();
    store.aoMudarLogin((novo) => { if (!novo) location.reload(); });
    if (u) await abrirLeitor();
    else mostrarLogin();
  } catch (e) {
    console.error(e);
    aviso("Erro ao iniciar: " + (e.message || e), "erro");
    mostrarLogin();
  }
})();
