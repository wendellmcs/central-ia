# O que conferir à mão

Os testes automáticos cobrem a tela no Chrome e no Edge. Esta lista tem só o que eles não alcançam. Leva uns 10 minutos.

Nunca coloque sua chave de API em captura de tela, relatório ou mensagem.

| # | Faça | Esperado |
|---|---|---|
| 1 | No **Windows**, siga [Instalar](README.md#instalar) e clique no ícone | A janela abre com notícias em poucos segundos; o cartão da extensão não mostra **Erros** |
| 2 | Em qualquer página, aperte `Alt+Shift+L` (`Option+Shift+L` no Mac) | A Central abre no painel lateral, em uma coluna |
| 3 | Em **Ajustes > Aparência e abertura**, escolha **Painel lateral** e clique no ícone | A Central abre no painel lateral |
| 4 | Em **Ajustes > Inteligência artificial**, ative a IA grátis do navegador | O progresso aparece e, no fim, as notícias em inglês são traduzidas e o menu mostra “Preparando os pontos principais”, com **Pausar**; se o computador não for compatível, a tela diz isso |
| 5 | Configure o seu serviço de IA com uma chave de limite baixo e teste a conexão | O navegador pede permissão só para aquele endereço e a tela confirma a conexão |
| 6 | Em **Ajustes > Fontes**, adicione um site | O navegador pede permissão só para aquele site e a fonte entra na lista |
| 7 | Em **Ajustes > Avisos e resumo do dia**, marque o resumo do dia para daqui a 2 minutos | Chega um aviso; clicar nele abre o resumo |
| 8 | Na capa, use **Ouvir o dia**, pause com `P` e continue | A leitura sai em voz brasileira, se o sistema tiver uma, e continua da mesma frase |
| 9 | Em um site qualquer, clique com o botão direito e escolha **Guardar na Central IA**; repita em cima de um link | As duas páginas aparecem em **Salvos**, com título e endereço |
