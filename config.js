// ============================================================
//  CONFIGURAÇÃO DO SITE  (edite este arquivo)
// ============================================================
window.LEITURA_CONFIG = {
  // Nome do site (tela de login)
  nomeSite: "Leitura Coletiva",

  // Leitura principal. Outras leituras podem ser adicionadas pelo próprio
  // site (aba "Leituras", à esquerda) depois que o Supabase estiver configurado.
  titulo: "Theory of Society, vol. 1",
  autor: "Niklas Luhmann",

  // Identificador do livro. As notas ficam ligadas a ele.
  // Se trocar de livro, troque também este nome.
  livroId: "theory-of-society-v1",

  // Onde está o PDF:
  //  - um arquivo neste repositório, ex.: "livros/exemplo.pdf"
  //    (atenção: qualquer pessoa com o link consegue baixar o arquivo)
  //  - ou um arquivo privado no Supabase Storage, ex.: "storage:livros/meu-livro.pdf"
  //    (só quem fez login consegue abrir; veja o LEIA-ME)
  //  No modo demonstração (sem Supabase), um PDF "storage:" é trocado
  //  pelo livro de exemplo.
  pdf: "storage:livros/theory-of-society-v1.pdf",

  // Dados do projeto Supabase (Settings → API). Deixe vazio para o
  // "modo demonstração", em que as notas ficam só no seu navegador.
  supabaseUrl: "https://qmknougyusobzpxahssi.supabase.co/",
  supabaseAnonKey: "sb_publishable_gl78gWeBeVCiFgxHX-e2gA_3iG2MI1g",

  // Mostrar a opção "Criar conta" na tela de login.
  // Use false se preferir criar as contas você mesmo no painel do Supabase.
  permitirCadastro: true,
};
