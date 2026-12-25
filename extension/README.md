# Central IA: extensão para Chrome e Edge

Leitor de notícias de inteligência artificial em português, para Windows e Mac. Funciona ao instalar, sem conta e sem chave.

## Instalar

1. Abra `chrome://extensions` no Chrome ou `edge://extensions` no Edge.
2. Ligue o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e escolha esta pasta (`extension`).
4. Clique no ícone da Central IA.

Exige versão 123 ou mais nova do navegador. Para atualizar, troque os arquivos da pasta e clique em **Recarregar** no cartão da extensão.

## O que ela faz

- **Capa:** a manchete, os destaques e um bloco por assunto, com “Ouvir o dia”. Prefere a lista direto? Em Ajustes, escolha onde a Central começa.
- **Ler:** menu, lista e leitura lado a lado, texto completo quando o site permite, vídeos do YouTube, temas claro e escuro.
- **Ouvir:** “Ouvir o dia” lê a manchete, os destaques e o resumo, uma notícia depois da outra. O tocador fica no rodapé enquanto você navega, com pausa, avançar, voltar e velocidade. “Ouvir em seguida” põe outras notícias na fila. A voz é escolhida em Ajustes.
- **Pontos principais prontos:** com a IA grátis ligada, a Central prepara sozinha os pontos principais das notícias em inglês que vieram com texto, os destaques primeiro e uma por vez. Só funciona com a Central aberta, espera se a bateria estiver abaixo de 20% e tem “Pausar” no menu. Em Ajustes dá para limitar aos destaques ou desligar.
- **Achar:** busca, assuntos, ordem por relevância, data ou comentários, e filtro por origem. A mesma notícia em vários sites aparece uma vez, com todos os links.
- **Assuntos:** notícias diferentes sobre o mesmo caso ficam ligadas, com “N no mesmo assunto” na lista e a linha do tempo na leitura. A ligação é automática, pelos títulos, e pode errar; nada é escondido da lista.
- **Do seu jeito:** “Mais disto”, “Menos disto” e “Seguir assunto” ajustam a capa e a ordem “Para você”. Um quarto vem de fora do seu gosto, “Por que estou vendo isto?” explica cada notícia, e em Ajustes dá para ver e apagar o que foi aprendido. Tudo fica no seu navegador.
- **Notícias antigas:** a busca e a pergunta à IA também procuram no que já saiu da lista, por 30, 90 ou 180 dias (em Ajustes, “Seus dados”).
- **Guardar:** salvos com coleções, anotações e trechos marcados, que continuam lá depois que a notícia sai da lista e vão junto na exportação em Markdown. Para marcar, abra o texto completo e selecione o trecho.
- **Guardar de qualquer site:** clique com o botão direito em uma página ou em um link e escolha “Guardar na Central IA”. Vão só o título e o endereço; a página não é lida.
- **Resumo do dia:** pronto no horário escolhido. Com o navegador fechado, é montado na próxima abertura.
- **Escolher:** ligar e desligar fontes, adicionar sites próprios, importar e exportar OPML, silenciar palavras e acompanhar termos.
- **Abrir como preferir:** janela própria, aba ou painel lateral.

## Atalhos

| Tecla | Ação |
|---|---|
| `J` / `K` | Próxima / anterior |
| `S` | Salvar |
| `M` | Marcar como lida ou não lida |
| `O` | Abrir no site |
| `R` | Buscar notícias novas |
| `P` | Pausar ou continuar a voz |
| `T` | Marcar o trecho selecionado |
| `/` | Buscar na lista |
| `?` | Ver todos os atalhos |
| `Alt+Shift+N` | Abrir a Central IA de qualquer página |
| `Alt+Shift+L` | Abrir no painel lateral |

No Mac, `Alt` é a tecla `Option`. Os dois últimos podem ser trocados em `chrome://extensions/shortcuts` ou `edge://extensions/shortcuts`.

## Inteligência artificial (opcional)

| Modo | O que exige | Para onde vai o texto |
|---|---|---|
| Sem IA | Nada | Não sai do computador |
| Grátis, do navegador | Navegador e computador compatíveis; baixa um modelo na primeira vez | Não sai do computador |
| Com a sua chave | Conta na OpenAI, em outro serviço no mesmo formato, ou uma IA no seu computador | Título, resumo, perguntas e o texto das matérias que você mandar traduzir ou analisar vão para o serviço que você escolher |

A disponibilidade da IA do navegador varia por versão e por computador. **Ajustes > Inteligência artificial** mostra o que funciona no seu.

Com chave, o uso automático (tradução e resumo) respeita um limite diário de tokens. O custo mostrado é uma estimativa com os preços que você informar.

## Privacidade

- Não há conta, analytics, telemetria nem servidor do projeto.
- Notícias, salvos, ajustes e chave ficam no armazenamento local do navegador.
- A cópia de segurança **não** inclui a chave nem o endereço da IA. Ela inclui salvos, anotações, trechos marcados e o seu gosto: guarde o arquivo com cuidado. Ao restaurar, a Central pergunta antes de trocar o que gasta a chave (modelo, limite, análise, tradução e resumo automáticos, IA grátis), as fontes e as fotos das notícias salvas: aceite só se a cópia é sua.
- A chave é enviada só ao endereço configurado. Ela não é criptografada no navegador: use uma chave com limite de gasto.
- Os sites das fontes recebem os pedidos de notícias e de imagens, como em uma visita comum.
- A voz alta usa uma voz instalada no computador. Se não houver uma no idioma, ou se você escolher uma marcada “pela internet”, essa voz recebe o texto lido.
- O vídeo só carrega depois do clique, por `youtube-nocookie.com`.

### Permissões

| Permissão | Para quê |
|---|---|
| Sites das fontes | Buscar as notícias |
| Outros sites (opcional) | Pedida na hora, só para o site que você adicionar, a notícia que abrir ou o serviço de IA que configurar |
| `contextMenus`, `activeTab` | “Guardar na Central IA” no botão direito: o título e o endereço da página em que você clicou, e só nessa hora |
| `alarms` | Atualização automática e horário do resumo |
| `notifications` | Avisos |
| `sidePanel` | Painel lateral |
| `storage` | Guardar seus dados no navegador |
| `declarativeNetRequestWithHostAccess` | Identificar a extensão ao YouTube, que sem isso recusa o vídeo (erro 153) |

## Limites

- Alguns sites recusam a leitura do texto completo. A tela avisa e oferece o link.
- Feeds públicos mudam ou saem do ar. **Ajustes > Fontes** mostra a situação de cada um.
- Firefox não é compatível.

## Para quem desenvolve

JavaScript puro, sem etapa de build nem dependências.

| Arquivo | Papel |
|---|---|
| `background.mjs` | Coleta, alarmes, avisos e toda gravação de dados |
| `sources.mjs` | Fontes, leitura de feeds, agrupamento, ordenação e chamada à IA |
| `storage.mjs` | Formato, limites e migração dos dados |
| `gosto.mjs` | O que a Central aprende com pedidos, salvos e leituras |
| `arquivo.mjs` | Notícias antigas, no banco do navegador (IndexedDB) |
| `dashboard.*`, `theme.js`, `ui/` | Tela |
| `markdown.mjs` | Mostra o texto da IA sem `innerHTML` |
| `icons/generate-icons.mjs` | Gera os ícones |
| `tests/` | Testes |

Na raiz do projeto:

```sh
node --test extension/tests/*.test.mjs
node extension/tests/navegador.mjs
node extension/tests/navegador.mjs edge --capturas capturas
```

O primeiro precisa do Node 21 ou mais novo no Windows. O segundo abre Chrome e Edge com um perfil temporário e fontes simuladas; o terceiro usa só o Edge e guarda imagens das telas. O que ainda depende de uma pessoa está em [VALIDACAO-MANUAL.md](VALIDACAO-MANUAL.md).
