# O que conferir à mão

Os testes automáticos cobrem a tela no Chrome e no Edge para Mac. Esta lista tem só o que eles não alcançam. Leva uns 10 minutos.

Nunca coloque sua chave de API em captura de tela, relatório ou mensagem.

| # | Faça | Esperado |
|---|---|---|
| 1 | No **Windows**, siga [Instalar](README.md#instalar) e clique no ícone | A janela abre com notícias em poucos segundos; o cartão da extensão não mostra **Erros** |
| 2 | Em qualquer página, aperte `Alt+Shift+L` (`Option+Shift+L` no Mac) | A Central abre no painel lateral, em uma coluna |
| 3 | Em **Ajustes > Aparência e abertura**, escolha **Painel lateral** e clique no ícone | A Central abre no painel lateral |
| 4 | Em **Ajustes > Inteligência artificial**, ative a IA grátis do navegador | O progresso aparece e, no fim, uma notícia em inglês é traduzida; se o computador não for compatível, a tela diz isso |
| 5 | Configure o seu serviço de IA com uma chave de limite baixo e teste a conexão | O navegador pede permissão só para aquele endereço e a tela confirma a conexão |
| 6 | Em **Ajustes > Fontes**, adicione um site | O navegador pede permissão só para aquele site e a fonte entra na lista |
| 7 | Em **Ajustes > Avisos e resumo do dia**, marque o resumo do dia para daqui a 2 minutos | Chega um aviso; clicar nele abre o resumo |
| 8 | Abra uma notícia e use **Ouvir** | A leitura sai em voz brasileira, se o sistema tiver uma |
