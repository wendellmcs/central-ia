# Central IA

Notícias de inteligência artificial do Brasil e do mundo em um só lugar, em português.

![Capa da Central IA, com notícias inventadas: manchete com imagem, o dia em 1 minuto e o menu à esquerda](docs/capa.jpg)

São duas ferramentas independentes, sem conta, sem rastreamento e sem dependências para instalar:

- **Extensão para Chrome e Edge** (Windows e Mac): capa de jornal, leitor em três colunas, 28 fontes, busca em notícias antigas, leitura em voz alta, marca-texto, resumo do dia e IA opcional. Veja [extension/README.md](extension/README.md).
- **Comando de terminal**: um briefing rápido, descrito abaixo.

| Leitura | Tema escuro |
|---|---|
| ![Lista de notícias inventadas à esquerda e a leitura à direita, com os pontos principais](docs/leitura.jpg) | ![A mesma capa no tema escuro](docs/capa-escura.jpg) |

As notícias das imagens são inventadas.

## Instalar a extensão

1. Baixe este projeto e guarde a pasta em um lugar fixo.
2. Abra `chrome://extensions` no Chrome ou `edge://extensions` no Edge.
3. Ligue o **Modo do desenvolvedor**.
4. Clique em **Carregar sem compactação** e escolha a pasta `extension`.
5. Clique no ícone da Central IA. As notícias aparecem sem configurar nada.

## Comando de terminal

Precisa do Node 18 ou mais novo.

| Sistema | Como rodar |
|---|---|
| Mac e Linux | `./news` |
| Windows | `.\news.cmd` |
| Qualquer um | `node index.mjs` |

| Opção | O que faz |
|---|---|
| `--horas N`, `-h N` | Período de coleta (padrão 24) |
| `--limite N`, `-l N` | Quantos itens mostrar na lista (padrão 15) |
| `--sem-ia` | Só a lista, sem chamar IA |
| `--cru` | Mostra a lista junto com o briefing |
| `--modelo ID`, `-m ID` | Modelo de IA (padrão `gpt-6-luna`) |
| `--salvar`, `-s` | Grava em `briefings/AAAA-MM-DD.md`; sem IA, em `AAAA-MM-DD-lista.md` |
| `--ajuda` | Mostra a ajuda |

### Briefing com IA

O briefing usa a OpenAI, que cobra pelo uso. [Crie a chave](https://platform.openai.com/api-keys) e defina-a no terminal:

```sh
export IA_CHAVE="sua-chave"
```

```powershell
$env:IA_CHAVE = "sua-chave"
```

Assim ela vale até você fechar o terminal. Para não repetir, ponha a linha do `export` em `~/.zshrc` (Mac) ou `~/.bashrc` (Linux com bash); no Windows, use `setx IA_CHAVE "sua-chave"` e abra outro terminal. A chave fica em texto puro no seu computador: nunca a coloque em um arquivo deste projeto.

Sem a chave, o comando mostra a lista e avisa. `IA_MODELO` troca o modelo. Para usar outro serviço no formato da OpenAI, ou uma IA no seu computador, defina o endereço em `IA_ENDERECO` e o modelo em `IA_MODELO`.

### Fontes do terminal

| Fonte | O que traz |
|---|---|
| Blogs oficiais | OpenAI, Hugging Face, Google AI, DeepMind; aparecem primeiro |
| Hacker News e Lobsters | Discussões, por votos |
| arXiv | Artigos de cs.AI, cs.CL e cs.LG |
| GitHub | Repositórios novos de IA com 20 estrelas ou mais |

Se uma fonte falhar, as outras continuam e a falha aparece no topo.

## Para quem desenvolve

```sh
node --test extension/tests/*.test.mjs   # testes rápidos (no Windows, Node 21 ou mais novo)
node extension/tests/navegador.mjs       # abre Chrome e Edge de verdade, com fontes simuladas
git config core.hooksPath .githooks      # barra commit com chave ou dado pessoal
```

| Caminho | Papel |
|---|---|
| `index.mjs`, `fontes.mjs`, `ia.mjs` | Comando de terminal |
| `news`, `news.cmd` | Atalhos para Mac/Linux e Windows |
| `extension/` | Extensão |
| `.github/workflows/` | Os mesmos testes em Windows e Mac a cada envio |
| `docs/` | Imagens deste arquivo |
| `.githooks/` | Verificação de privacidade antes de cada commit |

## Licença

[MIT](LICENSE): pode usar, copiar e modificar, mantendo o aviso de autoria.
