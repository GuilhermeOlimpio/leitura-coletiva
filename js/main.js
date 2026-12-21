import { criarStore } from "./store.js";
import { Livro } from "./book.js";
import { Anotacoes } from "./annotations.js";
import { aviso } from "./util.js";

const config = window.LEITURA_CONFIG || {};
const store = criarStore(config);
const $ = (s) => document.querySelector(s);

document.title = config.titulo || "Leitura Coletiva";
document.querySelectorAll(".titulo-site").forEach((t) => (t.textContent = config.titulo || "Leitura Coletiva"));

let livro = null;
let anotacoes = null;

// ------------------------------------------------------------ login
function mostrarLogin() {
  $("#leitor").hidden = true;
  $("#login").hidden = false;
  const form = $("#login-form");
  form.querySelector(".aviso-demo").hidden = !store.demo;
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
    let u;
    if (modoCadastro) {
      u = await store.cadastrar(form.nome.value.trim(), email, senha);
      if (u && u.confirmar) {
        erro.textContent = "Conta criada. Enviamos um link para o seu e-mail: confirme e depois entre aqui.";
        alternarCadastro(false);
        return;
      }
    } else {
      u = await store.entrar(email, senha);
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
async function abrirLeitor() {
  $("#login").hidden = true;
  $("#leitor").hidden = false;
  $("#faixa-demo").hidden = !store.demo;
  $("#usuario-nome").textContent = store.usuario?.nome || "";
  if (livro) return;

  livro = new Livro({
    palco: $("#palco"),
    livro: $("#livro"),
    margemEsq: $(".margem-esq"),
    margemDir: $(".margem-dir"),
  });
  anotacoes = new Anotacoes({
    livro, store,
    palco: $("#palco"),
    margemEsq: $(".margem-esq"),
    margemDir: $(".margem-dir"),
    barra: $("#barra-selecao"),
    painel: $("#painel"),
    painelLista: $("#painel-lista"),
    contador: $("#contador-notas"),
    filtroAutor: $("#filtro-autor"),
    filtroCores: $("#filtro-cores"),
  });

  const atualizarNav = () => {
    $("#indicador-pagina").textContent = livro.textoIndicador();
    $("#btn-anterior").disabled = !livro.podeVoltar();
    $("#btn-proxima").disabled = !livro.podeAvancar();
  };
  livro.on("mudanca", atualizarNav);

  try {
    const fonte = await store.abrirPdf(config.pdf || "livros/exemplo.pdf");
    await livro.abrir(fonte);
    $("#carregando").hidden = true;
  } catch (e) {
    console.error(e);
    $("#carregando").textContent = "Não foi possível abrir o PDF. " + (e.message || "");
    return;
  }

  await anotacoes.carregar();
  store.assinar(() => anotacoes.agendarRecarga());

  $("#btn-anterior").addEventListener("click", () => livro.voltar());
  $("#btn-proxima").addEventListener("click", () => livro.avancar());
  $("#btn-notas").addEventListener("click", () => (($("#painel").hidden) ? anotacoes.abrirPainel() : anotacoes.fecharPainel()));
  $("#fechar-painel").addEventListener("click", () => anotacoes.fecharPainel());
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("textarea, input, select")) return;
    if (e.key === "ArrowRight" || e.key === "PageDown") livro.avancar();
    if (e.key === "ArrowLeft" || e.key === "PageUp") livro.voltar();
  });

  // abrir no link de uma nota: ...#nota=<id>
  const m = location.hash.match(/nota=([\w-]+)/);
  if (m) anotacoes.ativar(m[1], { rolarPagina: true });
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
