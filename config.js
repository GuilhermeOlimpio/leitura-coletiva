// ============================================================
//  CONFIGURAÇÃO DO SITE  (edite este arquivo)
// ============================================================
window.LEITURA_CONFIG = {
  // Nome que aparece no topo do site
  titulo: "Leitura Coletiva",

  // Identificador do livro. As notas ficam ligadas a ele.
  // Se trocar de livro, troque também este nome.
  livroId: "exemplo",

  // Onde está o PDF:
  //  - um arquivo neste repositório, ex.: "livros/exemplo.pdf"
  //    (atenção: qualquer pessoa com o link consegue baixar o arquivo)
  //  - ou um arquivo privado no Supabase Storage, ex.: "storage:livros/meu-livro.pdf"
  //    (só quem fez login consegue abrir; veja o LEIA-ME)
  pdf: "livros/exemplo.pdf",

  // Dados do projeto Supabase (Settings → API). Deixe vazio para o
  // "modo demonstração", em que as notas ficam só no seu navegador.
  supabaseUrl: "",
  supabaseAnonKey: "",

  // Mostrar a opção "Criar conta" na tela de login.
  // Use false se preferir criar as contas você mesmo no painel do Supabase.
  permitirCadastro: true,
};
