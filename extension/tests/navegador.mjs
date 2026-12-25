// Prova em Chrome e Edge de verdade, clicando na tela. Uso:
//   node extension/tests/navegador.mjs [chrome|edge] [--capturas <pasta>]
// Fontes e IA são simuladas em um servidor local; nada sai do computador.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { abrirNavegador, acharNavegador, ate, esperar, servidorFalso } from "./apoio/navegador-cdp.mjs";
import { criarFontes } from "./apoio/fontes-falsas.mjs";

const { values: { capturas: pastaCapturas }, positionals } = parseArgs({ allowPositionals: true, options: { capturas: { type: "string" } } });
if (pastaCapturas === "") throw new Error("--capturas precisa do caminho de uma pasta.");
const desconhecido = positionals.find((nome) => !["chrome", "edge"].includes(nome));
if (desconhecido) throw new Error(`Navegador desconhecido: ${desconhecido}. Use chrome ou edge.`);
const nomes = positionals.length ? positionals : ["chrome", "edge"];

// O pedido de permissão abre uma janela do navegador que o teste não alcança. A cópia
// de teste já nasce autorizada só para os endereços fictícios ".teste". Fica dentro do
// perfil temporário, que some quando o navegador fecha.
function copiaDeTeste(perfil) {
  const pasta = join(perfil, "copia-da-extensao");
  const origem = fileURLToPath(new URL("..", import.meta.url));
  cpSync(origem, pasta, { recursive: true, filter: (item) => relative(origem, item).split(sep)[0] !== "tests" });
  const caminho = join(pasta, "manifest.json");
  const manifesto = JSON.parse(readFileSync(caminho, "utf8"));
  manifesto.host_permissions.push("https://ia.teste/*", "https://blog.novo.teste/*", "https://exemplo.dev/*");
  writeFileSync(caminho, JSON.stringify(manifesto));
  return pasta;
}

async function provar(nome) {
  const estado = {};
  const servidor = await servidorFalso(criarFontes(estado));
  let navegador;
  try { navegador = await abrirNavegador({ nome, extensao: copiaDeTeste, porta: servidor.porta }); } catch (erro) { servidor.fechar(); throw erro; }
  const resultados = [];
  const caso = async (titulo, prova) => {
    let erro = "";
    try { await prova(); } catch (falha) { erro = falha.message.split("\n").slice(0, 6).join(" "); }
    resultados.push(!erro);
    console.log(`${nome}: ${erro ? "FALHA" : "ok   "} ${titulo}${erro ? `\n        ${erro}` : ""}`);
    // Sem a tela aberta, os outros casos só repetiriam a mesma falha.
    if (erro && resultados.length === 1) throw new Error("a tela não abriu");
  };
  try {
    const p = await navegador.abrirPagina("dashboard.html");
    // O mesmo tamanho do começo ao fim, em qualquer sistema: a parte da janela que sobra para a página muda de um para outro.
    await p.tamanho(1440, 900);
    // Fica no registro: explica falha que só aparece em máquina com menos movimento ligado.
    console.log(`${nome}: o sistema pede menos movimento: ${await p.avaliar(`return matchMedia("(prefers-reduced-motion: reduce)").matches`)}`);
    const texto = (seletor) => p.avaliar(`return document.querySelector(${JSON.stringify(seletor)})?.innerText ?? null`);
    const aparece = (seletor, trecho) => ate(async () => (await texto(seletor))?.includes(trecho), `"${trecho}" em ${seletor}`);
    const some = (seletor, trecho) => ate(async () => (await texto(seletor))?.includes(trecho) === false, `"${trecho}" sair de ${seletor}`);
    const guardado = (chave) => p.avaliar(`return (await chrome.storage.local.get("aiNews.${chave}"))["aiNews.${chave}"]`);
    // A tela anterior fica guardada e escondida: sem conferir a troca, o teste leria a tela errada.
    const ir = async (view) => {
      await p.clicar(`#menu [data-view="${view}"]`);
      await ate(() => p.avaliar(`return document.querySelector('#menu [data-view="${view}"]').getAttribute("aria-current") === "page"`), `menu recebeu o clique e abriu ${view}`).catch(async (erro) => { throw new Error(`${erro.message}; clique: ${JSON.stringify(p.ultimoClique)}; tela marcada: ${await p.avaliar(`return document.querySelector('#menu [aria-current="page"]')?.dataset.view`).catch(() => "?")}`); });
    };
    const linhas = () => p.avaliar("return document.querySelectorAll('.linha').length");
    const ativa = () => p.avaliar("return document.querySelector('.linha.ativa')?.dataset.id");
    const abrirNoticia = async (trecho) => {
      const id = await ate(() => p.avaliar(`return [...document.querySelectorAll(".linha-abrir")].find((n) => n.innerText.includes(${JSON.stringify(trecho)}))?.closest(".linha").dataset.id`), `notícia ${trecho}`);
      await p.clicar(`.linha[data-id="${id}"] .linha-abrir`);
    };

    await caso("primeira abertura: boas-vindas e notícias sem configurar nada", async () => {
      await aparece("#dialogo", "Bem-vindo");
      await p.clicar("#comecar");
      await aparece("#pagina", "Notícia oficial da rodada 1");
      await ate(async () => (await guardado("settings"))?.onboarded, "boas-vindas gravadas");
    }).catch((erro) => { console.log(p.erros); throw erro; });
    const capa = () => p.avaliar(`return [...document.querySelectorAll("#pagina [data-id]")].map((n) => n.dataset.id)`);
    await caso("capa: cada notícia uma vez só, com blocos por assunto", async () => {
      const ids = await capa();
      assert.ok(ids.length >= 4, String(ids.length));
      assert.equal(new Set(ids).size, ids.length);
      assert.match(await texto("#pagina h1"), /feira|sábado|domingo/i);
      assert.equal(ids[0], await p.avaliar(`return document.querySelector("#pagina .manchete").dataset.id`));
      await p.clicar("#pagina .bloco-assunto .ver-todas");
      await ate(async () => (await linhas()) > 0, "lista do assunto");
      await ir("capa");
    });
    await caso("notícia que chega com o botão apertado não engole o clique", async () => {
      const ponto = await p.avaliar(`const n = document.querySelector("#pagina .bloco-assunto .ver-todas"); n.scrollIntoView({ block: "center" }); const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }`);
      const mouse = (type) => p.cdp("Input.dispatchMouseEvent", { type, ...ponto, button: "left", clickCount: 1 });
      await mouse("mousePressed");
      await p.avaliar(`const { "aiNews.snapshot": s } = await chrome.storage.local.get("aiNews.snapshot"); await chrome.storage.local.set({ "aiNews.snapshot": { ...s, generatedAt: new Date().toISOString() } }); (await import(chrome.runtime.getURL("ui/state.mjs"))).app.render(); await new Promise((r) => setTimeout(r, 150))`);
      await mouse("mouseReleased");
      await ate(() => p.avaliar(`return document.querySelector("#lista").checkVisibility()`), "o clique valeu");
      await ir("capa");
    });
    await caso("capa: abrir ocupa a tela, J passa para a próxima e voltar devolve o lugar", async () => {
      await p.avaliar(`document.querySelector("#pagina").scrollTop = 120`);
      const antes = await p.avaliar(`return document.querySelector("#pagina").scrollTop`);
      const [primeira] = await capa();
      await p.avaliar(`document.querySelector("#pagina [data-id] .abrir").click()`);
      await ate(() => p.avaliar(`return document.querySelector("#leitura").checkVisibility() && !document.querySelector("#lista").checkVisibility() && !document.querySelector("#pagina").checkVisibility()`), "leitura sozinha");
      assert.equal(await p.avaliar(`return document.querySelector("#leitura").dataset.id`), primeira);
      await p.tecla("j");
      await ate(async () => (await p.avaliar(`return document.querySelector("#leitura").dataset.id`)) !== primeira, "próxima");
      await p.tecla("Escape");
      await ate(() => p.avaliar(`return document.querySelector("#pagina .manchete")?.checkVisibility()`), "capa de volta");
      assert.equal(await p.avaliar(`return document.querySelector("#pagina").scrollTop`), antes);
      assert.ok(await p.avaliar(`return document.activeElement.matches("#pagina .abrir")`), "o teclado fica na notícia aberta");
    });
    await caso("capa: foto que falha ou vem pequena sai, e a manchete segue de pé", async () => {
      const antes = await guardado("snapshot");
      const pequena = "https://exemplo.dev/pequena.png";
      await p.avaliar(`const { "aiNews.snapshot": s } = await chrome.storage.local.get("aiNews.snapshot"); s.items = s.items.map((i) => ({ ...i, image: ${JSON.stringify(pequena)}, title: i.title + " título de repositório muito comprido".repeat(12), summary: "Resumo comprido o bastante para a manchete ter assunto e a Central saber do que se trata." })); await chrome.storage.local.set({ "aiNews.snapshot": s })`);
      await ate(() => servidor.pedidos.some((pedido) => pedido.url === "/pequena.png"), "foto pedida");
      await ate(() => p.avaliar(`return document.querySelector("#pagina .manchete .abrir") && !document.querySelector("#pagina .manchete img")`), "manchete sem foto");
      assert.ok(await p.avaliar(`const m = document.querySelector("#pagina .manchete").getBoundingClientRect(), d = document.querySelector("#pagina .minuto").getBoundingClientRect(); return d.top >= m.bottom`), "sem foto, a coluna desce e não sobra vazio");
      assert.ok(await p.avaliar(`return [...document.querySelectorAll("#pagina :is(.cartao, .titulo) .abrir")].every((n) => n.offsetHeight <= 4 * parseFloat(getComputedStyle(n).lineHeight) + 2)`), "título comprido para em 4 linhas");
      await p.avaliar(`await chrome.storage.local.set({ "aiNews.snapshot": ${JSON.stringify(antes)} })`);
      await ir("hoje");
      await ate(async () => (await linhas()) > 3, "lista");
    });
    await caso("topo sem domínio de uma fonte (defeito 11)", async () => {
      const fontes = await p.avaliar(`return [...document.querySelectorAll(".linha .fonte")].slice(0, 6).map((n) => n.innerText)`);
      assert.ok(fontes.filter((fonte) => fonte.startsWith("AWS")).length <= 3, fontes.join(", "));
    });
    await caso("ajuste grava sozinho, sem IA configurada (defeito 1)", async () => {
      await ir("ajustes");
      await p.clicar("#sec-aparencia input[value=dark]");
      await ate(async () => (await guardado("settings")).theme === "dark", "tema gravado");
      await ate(() => p.avaliar("return document.documentElement.dataset.theme === 'dark'"), "tema aplicado");
      assert.equal(await p.avaliar("return getComputedStyle(document.body).backgroundColor"), "rgb(20, 20, 18)");
      await p.clicar("#sec-aparencia input[value=system]");
    });
    await caso("coleta automática aparece na tela aberta (defeito 5)", async () => {
      await ir("hoje");
      estado.rodada = 2;
      await p.avaliar(`await chrome.alarms.create("ai-news-refresh", { when: Date.now(), periodInMinutes: 30 })`);
      await aparece("#lista-corpo", "rodada 2");
    });
    await caso("alarme não é recriado a cada mudança (defeito 6)", async () => {
      const quando = () => p.avaliar(`return (await chrome.alarms.get("ai-news-refresh")).scheduledTime`);
      const antes = await quando();
      await p.avaliar(`await chrome.runtime.sendMessage({ type: "SAVE_SETTINGS", settings: { readingSize: "normal" } })`);
      assert.equal(await quando(), antes);
    });
    await caso("abrir notícia marca como lida e mostra a leitura", async () => {
      await abrirNoticia("escolas públicas");
      await aparece("#leitura", "O governo publicou as regras");
      await ate(async () => (await guardado("readIds"))?.length, "lida gravada");
    });
    await caso("salvar, coleção e anotação ficam guardadas", async () => {
      await p.clicar("#salvar");
      await aparece("#leitura", "Nos seus salvos");
      await p.digitar("#colecao", "Trabalho");
      await p.avaliar("document.activeElement.blur()");
      await ate(async () => Object.values(await guardado("saved"))[0]?.collection === "Trabalho", "coleção");
      await p.digitar("#anotacao", "ler com calma");
      await p.avaliar("document.activeElement.blur()");
      await ate(async () => { const [salvo] = Object.values(await guardado("saved")); return salvo?.note === "ler com calma" && salvo.collection === "Trabalho"; }, "nota sem perder a coleção");
      await aparece("#menu", "Trabalho");
    });
    await caso("salva continua depois de sair da lista (defeito 4)", async () => {
      await p.avaliar(`const { "aiNews.snapshot": s } = await chrome.storage.local.get("aiNews.snapshot"); s.items = s.items.filter((i) => !i.title.includes("escolas")); await chrome.storage.local.set({ "aiNews.snapshot": s })`);
      await ir("salvos");
      await aparece("#lista-corpo", "escolas públicas");
    });
    await caso("busca encontra, limpa e avisa quando não acha", async () => {
      await ir("hoje");
      await p.digitar("#busca", "inference");
      await ate(async () => (await linhas()) === 1, "um resultado");
      await p.digitar("#busca", "zzzz");
      await aparece("#lista-corpo", "Nada encontrado");
      await p.clicar("#lista-corpo .botao");
      await ate(async () => (await linhas()) > 3, "lista de volta");
    });
    await caso("atalhos J, K, / e ?", async () => {
      await p.avaliar("document.activeElement.blur()");
      await p.tecla("j");
      const primeira = await ate(ativa, "seleção");
      await p.tecla("j");
      await ate(async () => (await ativa()) !== primeira, "próxima");
      await p.tecla("k");
      await ate(async () => (await ativa()) === primeira, "anterior");
      await p.tecla("?");
      await aparece("#dialogo", "Próxima notícia");
      await p.clicar("#dialogo [aria-label=Fechar]");
      await p.tecla("/");
      assert.equal(await p.avaliar("return document.activeElement.id"), "busca");
      await p.tecla("Escape");
    });
    await caso("passar de notícia não remonta a lista", async () => {
      await p.avaliar(`window.mexidas = 0; window.vigia = new MutationObserver((lista) => { window.mexidas += lista.length; }); window.vigia.observe(document.querySelector("#lista-corpo ul"), { childList: true });`);
      await p.tecla("j");
      await esperar(400);
      // A linha que virou "lida" é trocada; as outras ficam onde estão.
      const mexidas = await p.avaliar("window.vigia.disconnect(); return window.mexidas");
      assert.ok(mexidas <= 4, `${mexidas} mudanças`);
      const nos = await p.avaliar(`const antes = [...document.querySelectorAll(".linha")]; document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true })); await new Promise((r) => setTimeout(r, 300)); return [antes.length, antes.filter((n) => n.isConnected).length]`);
      assert.ok(nos[0] - nos[1] <= 1, nos.join());
    });
    await caso("texto completo: só o texto, sem código da página", async () => {
      await abrirNoticia("rodada 2");
      await p.clicar("#ler-tudo");
      await aparece("#texto-completo", "Paragraph 4");
      assert.equal(await p.avaliar("return document.activeElement.id"), "texto-completo", "o teclado não pode se perder quando o botão some");
      const lido = await texto("#texto-completo");
      assert.ok(!/menu|lixo relacionado/.test(lido), lido);
      assert.equal(await p.avaliar("return window.invadido ?? document.querySelectorAll('#leitura script, #leitura [onclick]').length"), 0);
    });
    await caso("sem IA, pedir análise explica o que falta", async () => {
      await p.clicar("#analisar");
      await aparece("#aviso", "ligar uma IA");
    });
    await caso("conectar IA com chave: testa, grava e não mostra a chave (defeito 10)", async () => {
      await ir("ajustes");
      assert.deepEqual(await p.avaliar(`const s = document.querySelector("#ia-empresa"); const ler = () => [document.querySelector("#ia-endereco").value, document.querySelector("#ia-modelo").value];
        const inicio = [s.selectedOptions[0].textContent, ...ler()]; const opcoes = [...s.options].map((o) => o.textContent);
        s.value = "outro"; s.dispatchEvent(new Event("change", { bubbles: true })); return { inicio, opcoes, outro: ler() }`),
      { inicio: ["OpenAI", "https://api.openai.com/v1", "gpt-6-luna"], opcoes: ["OpenAI", "Outro serviço compatível", "IA no seu computador"], outro: ["", ""] });
      await p.digitar("#ia-endereco", "https://ia.teste/v1");
      await p.digitar("#ia-chave", "chave-de-teste");
      await p.digitar("#ia-modelo", "modelo-teste");
      await p.clicar("#ia-conectar");
      await aparece("#ia-situacao", "Conectada: modelo-teste");
      assert.equal(await p.avaliar("return document.querySelector('#ia-empresa').value"), "outro");
      assert.equal(await p.avaliar("return document.querySelector('#ia-chave').value"), "");
      assert.ok(!(await p.avaliar("return document.documentElement.outerHTML")).includes("chave-de-teste"));
      assert.ok(!JSON.stringify(await p.avaliar(`return await chrome.runtime.sendMessage({ type: "GET_STATE" })`)).includes("chave-de-teste"));
    });
    await caso("trocar de empresa não leva a chave antiga", async () => {
      await p.digitar("#ia-endereco", "https://blog.novo.teste/v1");
      await p.clicar("#ia-conectar");
      await aparece("#ia-situacao", "Cole a chave");
      assert.deepEqual(servidor.pedidos.filter((pedido) => pedido.host !== "ia.teste" && JSON.stringify(pedido).includes("chave-de-teste")).map(({ host, url }) => host + url), []);
    });
    await caso("com chave, a lista chega traduzida e a busca usa a tradução (defeito 7)", async () => {
      await ir("hoje");
      await p.clicar("#atualizar");
      await aparece("#lista-corpo", "Girassol traduzido");
      await p.digitar("#busca", "girassol");
      await ate(async () => (await linhas()) > 0, "busca na tradução");
      await ir("novas");
      await ir("hoje");
      assert.equal(await p.avaliar("return document.querySelector('#busca').value"), "");
    });
    await caso("notícia só com título não é analisada sem ler a matéria", async () => {
      await abrirNoticia("Girassol traduzido 0");
      const antes = estado.chamadasIa;
      estado.materiaFora = true;
      await p.clicar("#analisar");
      await aparece("#aviso", "quase só com o título");
      assert.equal(estado.chamadasIa, antes, "a IA não pode ser chamada sem conteúdo");
      assert.equal(await texto("#analise"), null);
      estado.materiaFora = false;
      estado.materiaCurta = true;
      await p.clicar("#analisar");
      await aparece("#aviso", "não entregou o texto");
      assert.equal(estado.chamadasIa, antes, "aviso de cookies não é matéria");
      estado.materiaCurta = false;
      await p.clicar("#analisar");
      await aparece("#analise", "Análise");
      assert.match(estado.ultimaPergunta, /Engine detail 4/);
      await aparece("#texto-completo", "Engine detail 4");
    });
    await caso("análise da IA e refazer de verdade (defeito 3)", async () => {
      await p.clicar(".linha-abrir");
      await p.clicar("#analisar");
      const primeira = await ate(async () => (await texto("#analise"))?.match(/Análise \d+/)?.[0], "análise");
      await p.clicar("#analisar");
      await ate(async () => { const atual = (await texto("#analise"))?.match(/Análise \d+/)?.[0]; return atual && atual !== primeira; }, "análise refeita");
    });
    await caso("perguntar à IA", async () => {
      await ir("perguntar");
      await p.digitar("#pergunta", "O que saiu hoje?");
      await p.tecla("Enter");
      await aparece(".conversa", "Resposta simulada");
    });
    await caso("Enter duas vezes faz uma pergunta só", async () => {
      const antes = estado.chamadasIa;
      await p.avaliar(`const campo = document.querySelector("#pergunta"); campo.value = "E amanhã?"; for (let n = 0; n < 2; n += 1) campo.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))`);
      await ate(async () => (await p.avaliar("return document.querySelectorAll('.conversa > li').length")) === 2 && !(await texto(".conversa")).includes("Lendo"), "segunda resposta");
      assert.equal(estado.chamadasIa, antes + 1);
    });
    await caso("resumo do dia", async () => {
      await ir("resumo");
      if (await p.avaliar("return Boolean(document.querySelector('#criar-resumo'))")) await p.clicar("#criar-resumo");
      else await p.clicar("#pagina .acoes .botao");
      await aparece("#pagina", "Resposta simulada");
      await aparece("#pagina", "Notícias usadas");
    });
    await caso("com resumo só de ontem, dá para criar o de hoje", async () => {
      await p.avaliar(`const { "aiNews.digests": d } = await chrome.storage.local.get("aiNews.digests"); await chrome.storage.local.set({ "aiNews.digests": [{ ...d[0], date: "2020-01-02" }] })`);
      await aparece("#pagina", "Criar o resumo de hoje");
      await p.clicar("#criar-resumo");
      await ate(async () => (await guardado("digests")).length === 2, "resumo de hoje gravado");
    });
    await caso("lista de fontes: a que a Central já traz é religada, não duplicada", async () => {
      const lido = await p.avaliar(`const { fromOpml, toOpml } = await import(chrome.runtime.getURL("ui/files.mjs")); const lista = toOpml({ enabledFeeds: ["openai"], customFeeds: [{ name: "Meu & seu", url: "https://a.dev/feed?x=1&y=2" }] }); const tentar = (texto) => { try { fromOpml(texto); return ""; } catch (falha) { return falha.message; } }; return { ...fromOpml(lista), erro: tentar("<html/>"), pelaMetade: tentar(lista.slice(0, lista.indexOf("</body>"))), outroTipo: tentar('{"a":1}') }`);
      assert.deepEqual(lido.known, ["openai"]);
      assert.deepEqual(lido.feeds, [{ url: "https://a.dev/feed?x=1&y=2", name: "Meu & seu" }]);
      assert.match(lido.erro, /não é uma lista de fontes/);
      assert.match(lido.pelaMetade, /danificado/);
      assert.match(lido.outroTipo, /não é uma lista de fontes/);
    });
    await caso("matéria inteira dentro de uma citação é lida, sem repetir trecho", async () => {
      const blocos = await p.avaliar(`const { extractArticle } = await import(chrome.runtime.getURL("ui/article.mjs")); return extractArticle("<blockquote>" + [1, 2, 3, 4].map((n) => "<p>Parágrafo " + n + " com texto suficiente para ser o corpo de uma matéria de verdade, sem repetição.</p>").join("") + "</blockquote>")`);
      assert.deepEqual(blocos.map((bloco) => bloco.text.slice(0, 11)), ["Parágrafo 1", "Parágrafo 2", "Parágrafo 3", "Parágrafo 4"]);
    });
    await caso("texto completo mantém código, subtítulos e tabelas legíveis", async () => {
      const frase = "Esta frase existe para o corpo da matéria ter texto corrido de sobra para ser reconhecido.";
      const html = `<article><p>${frase}</p><p>${frase}</p><p>${frase}</p><h5>Limitações</h5><ul><li>Modelos<ul><li>GPT</li><li>Claude</li></ul></li><li>Rode:<pre>def f():\n  return 1</pre></li></ul><pre>\n  a: 1\n  b: 2\n</pre><pre><code><div>um</div><div>  dois</div></code></pre><table><tr><td><img></td><td><img></td></tr><tr><td>Preço</td><td>10</td></tr></table><table><tr><td><h2>Título na tabela</h2><p>Parágrafo um.</p><p>Parágrafo dois.</p></td></tr></table></article>`;
      const blocos = await p.avaliar(`const { extractArticle } = await import(chrome.runtime.getURL("ui/article.mjs")); return extractArticle(${JSON.stringify(html)}).slice(3).map(({ tag, text }) => [tag, text])`);
      assert.deepEqual(blocos, [["h4", "Limitações"], ["li", "Modelos GPT Claude"], ["li", "Rode:"], ["pre", "def f():\n  return 1"], ["pre", "  a: 1\n  b: 2"], ["pre", "um\n  dois"], ["p", "Preço · 10"], ["h2", "Título na tabela"], ["p", "Parágrafo um."], ["p", "Parágrafo dois."]]);
    });
    await caso("texto completo não repete código, não troca a ordem nem perde texto solto e números", async () => {
      const frase = "Esta frase existe para o corpo da matéria ter texto corrido de sobra para ser reconhecido.";
      const html = `<article><p>${frase}</p><p>${frase}</p><p>${frase}</p><pre><code><table><tr><td><pre>1\n2</pre></td><td><pre>def f():\n  return 1</pre></td></tr></table></code></pre><table><tr><td>GPT-5</td><td><p>Rápido.</p><p>Barato.</p></td></tr></table><ul><li>Rode:<pre>npm install</pre>Depois reinicie.</li></ul><p>A saída é:</p><pre>1 0 0\n0 1 0</pre><pre>1024</pre></article>`;
      const blocos = await p.avaliar(`const { extractArticle } = await import(chrome.runtime.getURL("ui/article.mjs")); return extractArticle(${JSON.stringify(html)}).slice(3).map(({ tag, text }) => [tag, text])`);
      assert.deepEqual(blocos, [["pre", "def f():\n  return 1"], ["p", "GPT-5"], ["p", "Rápido."], ["p", "Barato."], ["li", "Rode:"], ["pre", "npm install"], ["p", "Depois reinicie."], ["p", "A saída é:"], ["pre", "1 0 0\n0 1 0"], ["pre", "1024"]]);
    });
    await caso("pergunta com sigla minúscula acha a notícia certa; IA desligada no meio da tradução não vira erro", async () => {
      const outra = await navegador.abrirPagina("dashboard.html");
      const lido = await outra.avaliar(`const { state } = await import(chrome.runtime.getURL("ui/state.mjs")); while (!state.data) await new Promise((r) => setTimeout(r, 50));
        const { contextFor } = await import(chrome.runtime.getURL("ui/pages.mjs")); const { translateFeed } = await import(chrome.runtime.getURL("ui/ai.mjs"));
        const molde = state.data.snapshot.items[0]; const criar = (title, n) => ({ ...molde, id: "t" + n, lang: "en", title, summary: "Text" });
        const antes = state.data.snapshot; state.data.snapshot = { ...antes, items: [...Array(40)].map((_, n) => criar("PHP e mídia " + n, n)).concat(criar("HP mostra notebook", 40)) };
        const achou = (await contextFor("o que a hp fez no dia?")).items[0].title;
        globalThis.Translator = { availability: async () => "available", create: async () => ({ translate: async () => { state.data.settings.browserAi = false; return "Texto"; }, destroy() {} }) };
        Object.assign(state.data.settings, { browserAi: true, autoTranslate: true }); state.data.translations = {};
        let falha = ""; try { await translateFeed(); } catch (erro) { falha = erro.message; }
        return { achou, falha }`).finally(outra.fechar);
      assert.deepEqual(lido, { achou: "HP mostra notebook", falha: "" });
    });
    // Notícias de dias atrás, gravadas pelo próprio módulo da Central.
    const arquivo = (codigo) => p.avaliar(`const banco = await import(chrome.runtime.getURL("arquivo.mjs")); ${codigo}`);
    await caso("busca alcança o que já saiu da lista e abre a notícia antiga", async () => {
      await ate(() => arquivo("return (await banco.searchArchive((i) => i.title.includes('rodada 1'))).length === 1"), "a coleta guarda sozinha");
      // Quem apagou tudo no meio da coleta não vê nada voltar.
      await arquivo("await banco.archiveNews([{ id: 'cancelada', title: 'Não pode ficar', publishedAt: new Date().toISOString() }], { cancelled: () => true })");
      assert.equal(await arquivo("return (await banco.searchArchive((i) => i.id === 'cancelada')).length"), 0);
      // A gravação seguinte limpa o que passou do prazo.
      await arquivo("await banco.archiveNews([{ id: 'vencida', title: 'Vencida', publishedAt: new Date(Date.now() - 100 * 864e5).toISOString() }], { days: 180 }); await banco.archiveNews([], { days: 90 })");
      assert.equal(await arquivo("return (await banco.searchArchive((i) => i.id === 'vencida')).length"), 0);
      await arquivo(`await banco.archiveNews([{ id: "velha-1", title: "Zepelim autônomo cruza o Atlântico", summary: "Voo guiado por IA.", url: "https://exemplo.dev/zepelim", source: "Blog", sourceId: "blog", kind: "press", lang: "pt", publishedAt: new Date(Date.now() - 40 * 864e5).toISOString() },
        { id: "velha-2", title: "Airship crosses the ocean", summary: "", url: "https://exemplo.dev/airship", source: "Blog", sourceId: "blog", kind: "press", publishedAt: new Date(Date.now() - 41 * 864e5).toISOString() }], { translations: { "velha-2|pt-BR": { title: "Dirigível zepelim cruza o oceano", summary: "" } } })`);
      await ir("hoje");
      await p.digitar("#busca", "zepelim");
      await aparece(".mais-antigas", "Zepelim autônomo");
      await aparece(".mais-antigas", "Dirigível zepelim cruza");
      // Salvar uma antiga leva a tradução que veio com ela.
      await p.clicar(".mais-antigas [data-id='velha-2'] .botao-icone");
      await ate(async () => (await guardado("saved"))?.["velha-2"], "antiga salva");
      assert.match(JSON.stringify(await guardado("translations")), /Dirigível zepelim cruza/);
      await p.avaliar("const { app } = await import(chrome.runtime.getURL('ui/state.mjs')); await app.toggleSaved({ id: 'velha-2' })");
      await p.clicar(".mais-antigas [data-id='velha-1'] .linha-abrir");
      await aparece("#leitura", "Voo guiado por IA");
      await p.digitar("#busca", "palavrainexistente");
      await aparece("#lista-corpo", "Nada encontrado");
    });
    await caso("pergunta à IA também consulta as antigas", async () => {
      const titulos = await p.avaliar(`const { contextFor } = await import(chrome.runtime.getURL("ui/pages.mjs")); return (await contextFor("O que houve com o zepelim?")).items.map((i) => i.title)`);
      assert.ok(titulos.slice(0, 2).includes("Zepelim autônomo cruza o Atlântico"), titulos.join(" | "));
    });
    await caso("banco com defeito: a busca avisa, não diz “nada encontrado”", async () => {
      await p.avaliar(`window.abrirBanco = IDBFactory.prototype.open; IDBFactory.prototype.open = () => { throw new DOMException("cheio", "UnknownError") }`);
      await p.digitar("#busca", "zepelim ");
      await aparece(".mais-antigas", "Não deu para consultar as notícias antigas");
      assert.ok(!(await texto("#lista-corpo")).includes("Nada encontrado"));
      await p.avaliar("IDBFactory.prototype.open = window.abrirBanco");
      await p.clicar("#tentar-antigas");
      await aparece(".mais-antigas", "Zepelim autônomo");
      await p.digitar("#busca", " ");
      await ate(() => p.avaliar("return !document.querySelector('.mais-antigas')"), "sem busca, sem antigas");
    });
    await caso("prazo das antigas: diminuir apaga na hora o que passou, e os Ajustes contam", async () => {
      await arquivo(`await banco.archiveNews([{ id: "limite", title: "Guardada há dez dias", url: "https://exemplo.dev/d", publishedAt: new Date(Date.now() - 10 * 864e5).toISOString() }])`);
      await ir("ajustes");
      await aparece("#antigas-total", "guardadas");
      await p.avaliar(`const c = document.querySelector("#aj-archiveDays"); c.value = "30"; c.dispatchEvent(new Event("change", { bubbles: true }))`);
      await ate(() => arquivo("const ids = (await banco.searchArchive(() => true, { limit: 999 })).map((i) => i.id); return !ids.includes('velha-1') && ids.includes('limite')"), "limpeza");
    });
    await caso("assunto: a lista marca, a leitura mostra a linha do tempo e a capa não repete o caso", async () => {
      const antes = await guardado("snapshot");
      await p.avaliar(`const { "aiNews.snapshot": s } = await chrome.storage.local.get("aiNews.snapshot"); const molde = { ...s.items[0], image: "", lang: "pt", kind: "press", sources: undefined, sourceCount: 1 };
        s.items = [["c1", "OpenAI suspende teste após agentes criarem mundo virtual para casamento coletivo", "tecnoblog", 2], ["c2", "OpenAI interrompe experimento após agentes de IA organizarem casamento coletivo", "g1-tecnologia", 5]].map(([id, title, sourceId, h]) => ({ ...molde, id, title, summary: "", sourceId, source: sourceId, url: "https://exemplo.dev/" + id, publishedAt: new Date(Date.now() - h * 36e5).toISOString() })).concat(s.items);
        await chrome.storage.local.set({ "aiNews.snapshot": s })`);
      await ir("hoje");
      await aparece(".linha[data-id=c1]", "2 no mesmo assunto");
      await p.clicar(".linha[data-id=c1] .linha-abrir");
      await aparece("#leitura .linha-do-tempo", "interrompe experimento");
      assert.deepEqual(await p.avaliar(`return [...document.querySelectorAll("#leitura .linha-do-tempo li")].map((n) => Boolean(n.querySelector("[aria-current]")))`), [false, true], "da mais antiga para a mais nova");
      assert.equal(await p.avaliar(`return [...document.querySelectorAll("#leitura .relacionadas button")].filter((n) => n.innerText.includes("interrompe experimento")).length`), 1, "quem está na linha do tempo não volta em Veja também");
      await ir("capa");
      assert.equal((await capa()).filter((id) => ["c1", "c2"].includes(id)).length, 1);
      await aparece("#pagina", "2 no mesmo assunto");
      await p.avaliar(`await chrome.storage.local.set({ "aiNews.snapshot": ${JSON.stringify(antes)} })`);
      await ir("hoje");
    });
    await caso("IA grátis com tudo baixado: painel sem sobras na tela", async () => {
      const outra = await navegador.abrirPagina("dashboard.html");
      const lido = await outra.avaliar(`const { state } = await import(chrome.runtime.getURL("ui/state.mjs")); while (!state.data) await new Promise((r) => setTimeout(r, 50));
        const pronto = { availability: async () => "available" }; Object.assign(globalThis, { Translator: pronto, Summarizer: pronto, LanguageModel: pronto }); state.data.settings.browserAi = true;
        const { freeAiPanel } = await import(chrome.runtime.getURL("ui/settings.mjs")); const painel = freeAiPanel(); await new Promise((r) => setTimeout(r, 300));
        return { texto: painel.textContent, soltos: [...painel.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data) }`).finally(outra.fechar);
      assert.match(lido.texto, /ligado/);
      assert.deepEqual(lido.soltos, []);
    });
    await caso("preparo automático: destaques primeiro, um por vez, pausa, bateria baixa, nunca com a chave nem com o site", async () => {
      const ajustes = await guardado("settings");
      const outra = await navegador.abrirPagina("dashboard.html");
      try {
        const pedidos = servidor.pedidos.length;
        // Espera também o menu: ele é desenhado depois de os dados chegarem, e com o computador ocupado a caixa do preparo ainda não existia.
        const lido = await outra.avaliar(`const { state, app } = await import(chrome.runtime.getURL("ui/state.mjs")); while (!state.data || !document.querySelector("#preparo")) await new Promise((r) => setTimeout(r, 50));
          const { prepareFeed } = await import(chrome.runtime.getURL("ui/preparo.mjs")); const { highlightIds } = await import(chrome.runtime.getURL("ui/capa.mjs"));
          const ate = async (teste) => { for (let n = 0; n < 60; n += 1) { if (await teste()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };
          const caixa = document.querySelector("#preparo"), botao = document.querySelector("#preparo-pausa");
          const diario = []; let juntos = 0, maximo = 0, solta = () => {}, corta = () => {};
          const bateria = Object.assign(new EventTarget(), { charging: false, level: 0.1 });
          Object.defineProperty(navigator, "getBattery", { value: async () => bateria, configurable: true });
          globalThis.Translator = { availability: async () => "available", create: async () => ({ translate: async (t) => "PT " + t, destroy() {} }) };
          globalThis.Summarizer = { availability: async () => "available", create: async () => ({ summarize: (t) => { diario.push(t.split("\\n")[0]); juntos += 1; maximo = Math.max(maximo, juntos); return new Promise((ok, falha) => { solta = () => ok("- ponto"); corta = () => falha(new Error("fechada")); }).finally(() => { juntos -= 1; }); }, destroy() { corta(); } }) };
          const texto = "Long enough summary for the browser model to have something to read, well over eighty letters in total.";
          const molde = state.data.snapshot.items.find((i) => i.lang !== "pt");
          state.data.snapshot = { ...state.data.snapshot, items: ["um", "dois", "tres", "quatro"].map((n) => ({ ...molde, id: "prep-" + n, title: "Prepared " + n + " " + crypto.randomUUID(), summary: texto, lang: "en", publishedAt: new Date().toISOString() })) };
          state.data.readings = {}; Object.assign(state.data.settings, { browserAi: true, autoTranslate: false, prepare: "tudo" });
          const fila = prepareFeed();
          const r = {};
          r.espera = await ate(() => caixa.textContent.includes("Bateria baixa")) && diario.length === 0;
          bateria.charging = true; bateria.dispatchEvent(new Event("chargingchange"));
          r.comecou = await ate(() => diario.length === 1);
          r.primeira = state.data.snapshot.items.find((i) => i.title === diario[0])?.id === highlightIds()[0];
          r.situacao = caixa.querySelector("span").textContent;
          botao.click();
          r.pausado = await ate(() => caixa.textContent.includes("pausado")) && botao.textContent === "Continuar";
          await new Promise((ok) => setTimeout(ok, 200)); r.parado = diario.length;
          botao.click(); await ate(() => diario.length === 2); r.repete = diario[1] === diario[0];
          for (let n = 3; n <= 5; n += 1) { solta(); await ate(() => diario.length === n); }
          solta(); await Promise.race([fila, new Promise((ok) => setTimeout(ok, 3000))]);
          r.maximo = maximo; r.feitas = new Set(diario).size; r.some = caixa.hidden;
          const { getReadings } = await import(chrome.runtime.getURL("storage.mjs"));
          const gravadas = Object.entries(await getReadings()).filter(([id]) => id.startsWith("prep-"));
          r.gravadas = gravadas.length; r.automaticas = gravadas.every(([, g]) => g.auto && g.analysis === "PT - ponto");
          app.select("prep-um", { open: true }); r.titulo = document.querySelector("#analise h2")?.textContent; r.botao = document.querySelector("#analisar")?.textContent;
          app.go("ajustes"); r.niveis = [...document.querySelectorAll("#aj-prepare option")].map((o) => o.value + (o.selected ? "*" : "")).join(" ");
          return r`);
        assert.deepEqual(lido, { espera: true, comecou: true, primeira: true, situacao: "Preparando os pontos principais: 0 de 4", pausado: true, parado: 1, repete: true, maximo: 1, feitas: 4, some: true, gravadas: 4, automaticas: true, titulo: "Pontos principais", botao: "Analisar com IA", niveis: "tudo* destaques pedido" });
        assert.ok(!servidor.pedidos.slice(pedidos).some((pedido) => pedido.host === "ia.teste"), "não usa a chave");
      } finally { await outra.fechar(); }
      assert.equal((await guardado("settings")).browserAi, ajustes.browserAi);
    });
    await caso("sem resposta das fontes, “Não lidas” mostra o erro, não “Você leu tudo”", async () => {
      const antes = await guardado("snapshot");
      await p.avaliar(`await chrome.storage.local.set({ "aiNews.snapshot": { items: [], videos: [], status: "error" } })`);
      await ir("nao-lidas");
      await aparece("#lista-corpo", "As fontes não responderam");
      await p.avaliar(`await chrome.storage.local.set({ "aiNews.snapshot": ${JSON.stringify(antes)} })`);
      await aparece("#lista-corpo", "AWS");
    });
    await caso("vídeo só carrega depois do clique, e com identificação para o YouTube (defeito 9)", async () => {
      await ir("videos");
      await aparece("#pagina", "Canal Teste");
      assert.ok(!servidor.pedidos.some((pedido) => pedido.host.endsWith("youtube-nocookie.com")));
      await p.clicar(".video-quadro");
      const pedido = await ate(() => servidor.pedidos.find((atual) => atual.host.endsWith("youtube-nocookie.com") && atual.url.startsWith("/embed/")), "player");
      assert.equal(pedido.cabecalhos.referer, `https://${navegador.idExtensao}.chromiumapp.org/`);
    });
    await caso("adicionar e remover fonte própria", async () => {
      await ir("ajustes");
      await p.digitar("#nova-fonte", "blog.novo.teste");
      await p.clicar("#adicionar-fonte");
      await aparece("#sec-fontes", "Blog Novo");
      await p.clicar("[aria-label='Remover Blog Novo']");
      await some("#sec-fontes", "Blog Novo");
    });
    await caso("ajuste que não grava volta só o controle, sem apagar o que está digitado", async () => {
      await p.digitar("#ia-chave", "rascunho-de-teste");
      const antes = await p.avaliar(`const { sendMessage } = chrome.runtime; window.devolver = () => { chrome.runtime.sendMessage = sendMessage; }; chrome.runtime.sendMessage = async () => ({ error: "Falha simulada" }); return document.querySelector("#aj-badge").checked`);
      try {
        await p.clicar("#aj-badge");
        await aparece("#aviso", "Falha simulada");
        assert.equal(await p.avaliar("return document.querySelector('#aj-badge').checked"), antes);
      } finally { await p.avaliar("window.devolver()"); }
      await p.clicar("#fonte-openai");
      await ate(async () => !(await guardado("settings")).enabledFeeds.includes("openai"), "fonte desligada");
      await p.clicar("#fonte-openai");
      await ate(async () => (await guardado("settings")).enabledFeeds.includes("openai"), "fonte ligada");
      assert.equal(await p.avaliar("return document.querySelector('#ia-chave').value"), "rascunho-de-teste");
    });
    await caso("cliques seguidos com falha no primeiro deixam na tela o que foi gravado", async () => {
      const lido = await p.avaliar(`const { sendMessage } = chrome.runtime; let vez = 0;
        chrome.runtime.sendMessage = (mensagem) => (++vez === 1 ? new Promise((r) => setTimeout(r, 300, { error: "Falha simulada" })) : sendMessage.call(chrome.runtime, mensagem));
        const espera = (ms) => new Promise((r) => setTimeout(r, ms)); const fonte = document.querySelector("#fonte-openai"); const inicio = fonte.checked;
        try { fonte.click(); fonte.click(); await espera(600); const fonteFinal = document.querySelector("#fonte-openai").checked;
          vez = 0; const antes = document.querySelector("[name=theme]:checked").value; document.querySelector("[name=theme][value=light]").click(); document.querySelector("[name=theme][value=dark]").click(); await espera(600);
          const tema = document.querySelector("[name=theme]:checked").value; document.querySelector("[name=theme][value=" + antes + "]").click(); await espera(300); return { inicio, fonteFinal, tema }; } finally { chrome.runtime.sendMessage = sendMessage; }`);
      assert.equal(lido.fonteFinal, lido.inicio);
      assert.equal(lido.tema, "dark");
    });
    await caso("mudança de outra janela aparece assim que o rascunho some", async () => {
      await p.avaliar("document.querySelector('#ia-chave').value = ''");
      await p.digitar("#novo-mutedTerms", "x");
      const antes = await p.avaliar(`const antes = document.querySelector("#aj-badge").checked; document.hasFocus = () => false; const { "aiNews.settings": s } = await chrome.storage.local.get("aiNews.settings"); await chrome.storage.local.set({ "aiNews.settings": { ...s, badge: !antes } }); await new Promise((r) => setTimeout(r, 300)); delete document.hasFocus; return antes`);
      assert.equal(await p.avaliar("return document.querySelector('#novo-mutedTerms').value"), "x");
      await p.avaliar("const n = document.querySelector('#novo-mutedTerms'); n.value = ''; n.dispatchEvent(new Event('input', { bubbles: true }))");
      await ate(() => p.avaliar(`return document.querySelector("#aj-badge").checked === ${!antes}`), "controle atualizado");
    });
    await caso("empresa que recusa o pedido de modelos aparece como recusa", async () => {
      await p.avaliar(`document.querySelector("#ia-endereco").value = "https://ia.teste/v1"; document.querySelector("#ia-chave").value = "k"; document.querySelector("#ia-modelo").value = ""; window.buscaReal = window.fetch; window.fetch = async () => new Response('{"error":"x"}', { status: 402 })`);
      try { await p.clicar("#ia-conectar"); await aparece("#ia-situacao", "erro 402"); } finally { await p.avaliar("window.fetch = window.buscaReal"); }
    });
    await caso("serviço que demora para listar os modelos diz que demorou", async () => {
      await p.avaliar(`document.querySelector("#ia-endereco").value = "https://ia.teste/v1"; document.querySelector("#ia-chave").value = "k"; document.querySelector("#ia-modelo").value = ""; window.buscaReal = window.fetch; window.fetch = async () => ({ ok: true, status: 200, json: async () => { throw new DOMException("tempo", "TimeoutError"); } })`);
      try { await p.clicar("#ia-conectar"); await aparece("#ia-situacao", "demorou demais"); } finally { await p.avaliar("window.fetch = window.buscaReal"); }
    });
    await caso("voz: idioma reconhecido pelo texto na fonte da pessoa, e inglês quando não dá para saber", async () => {
      const idiomas = await p.avaliar(`const { trackOf } = await import(chrome.runtime.getURL("ui/reader.mjs")); const real = chrome.i18n.detectLanguage; const ler = async (resposta, kind) => { chrome.i18n.detectLanguage = async () => resposta; return (await trackOf({ id: "voz-" + kind, kind, lang: "en", title: "Titre", summary: "Texte", source: "Blog" })).lang; };
        try { return [await ler({ languages: [{ language: "fr" }] }, "custom"), await ler({ languages: [{ language: "und" }] }, "custom"), await ler({ languages: [] }, "custom"), await ler({ languages: [{ language: "fr" }] }, "press")]; } finally { chrome.i18n.detectLanguage = real; }`);
      assert.deepEqual(idiomas, ["fr", "en-US", "en-US", "en-US"]);
    });
    await caso("silenciar palavra tira da lista", async () => {
      await p.digitar("#novo-mutedTerms", "Bedrock");
      await p.tecla("Enter");
      await aparece("#sec-silenciados .termos", "Bedrock");
      await ir("hoje");
      await ate(async () => { const fontes = await p.avaliar("return [...document.querySelectorAll('.linha .fonte')].map((n) => n.innerText).join()"); return fontes.includes("Tecnoblog") && !fontes.includes("AWS"); }, "AWS fora e o resto na lista");
    });
    await caso("ajuste “abrir direto na lista” vale na próxima abertura", async () => {
      await ir("ajustes");
      await p.clicar("#sec-aparencia input[value=lista]");
      await ate(async () => (await guardado("settings")).startView === "lista", "gravado");
      const outra = await navegador.abrirPagina("dashboard.html");
      await ate(() => outra.avaliar("return document.querySelectorAll('.linha').length > 0"), "lista na abertura").finally(outra.fechar);
      await p.clicar("#sec-aparencia input[value=capa]");
      await ate(async () => (await guardado("settings")).startView === "capa", "de volta");
    });
    await caso("leitura: botões com nome, o resto em “Mais”, tempo de leitura e progresso", async () => {
      await ir("hoje");
      await abrirNoticia("Girassol traduzido 0");
      assert.match(await texto("#salvar"), /Salv/);
      assert.ok(!await p.avaliar("return document.querySelector('#imprimir').checkVisibility()"));
      await p.clicar("#mais");
      await ate(() => p.avaliar("const r = document.querySelector('#imprimir').getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth && r.left >= 0"), "menu aberto dentro da tela");
      await p.clicar("#marcar-lida");
      await ate(() => p.avaliar("return !document.querySelector('#imprimir').checkVisibility()"), "menu fecha depois da escolha");
      if (await p.avaliar("return Boolean(document.querySelector('#ler-tudo'))")) await p.clicar("#ler-tudo");
      await aparece(".materia-meta", "min de leitura");
      assert.ok(await p.avaliar("return Boolean(document.querySelector('.progresso'))"));
    });
    // Voz de mentira: o teste escolhe quando cada frase termina e nada sai pelo alto-falante.
    const calar = (pagina) => pagina.avaliar(`window.falas = []; window.vozDeVerdade ||= speechSynthesis;
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
      Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speaking: false, getVoices: () => [{ name: "Voz Teste", lang: "pt-BR", localService: true }, { name: "Voz da Internet", lang: "pt-BR", localService: false }], speak(fala) { this.speaking = true; window.falas.push(fala); }, cancel() { this.speaking = false; } } });`);
    const falas = () => p.avaliar("return window.falas.map((fala) => fala.text)");
    const terminar = () => p.avaliar("window.falas.at(-1).onend()");
    await caso("ouvir o dia: fila no tocador, que continua ao trocar de tela, pausa e muda a velocidade", async () => {
      await calar(p);
      await ir("capa");
      await p.clicar("#ouvir-dia");
      await aparece("#tocador", "1 de ");
      const manchete = (await texto("#pagina .manchete .abrir")).trim();
      assert.equal((await texto(".tocador-titulo button, .tocador-titulo span")).trim(), manchete, "começa pela manchete");
      assert.equal(await texto("#ouvir-dia"), "Parar");
      assert.ok(await p.avaliar(`return document.querySelector("#conteudo").getBoundingClientRect().bottom <= document.querySelector("#tocador").getBoundingClientRect().top + 1`), "o tocador não cobre a página");
      await p.clicar("#tocador-avancar");
      await aparece("#tocador", "2 de ");
      await ir("ajustes");
      await p.digitar("#sec-silenciados input[type=text]", "rascunho");
      await terminar();
      while (await p.avaliar("return document.querySelector('.tocador-titulo small').textContent.startsWith('2 de')")) await terminar();
      await aparece("#tocador", "3 de ");
      assert.equal(await p.avaliar(`return document.querySelector("#sec-silenciados input[type=text]").value`), "rascunho", "passar de notícia não apaga o que está sendo digitado");
      await p.avaliar(`document.querySelector("#sec-silenciados input[type=text]").value = ""; document.activeElement.blur()`);
      await p.tecla("p");
      await ate(() => p.avaliar(`return document.querySelector("#tocador-pausa").title.startsWith("Continuar")`), "pausado");
      const antes = await falas();
      await p.clicar("#tocador-pausa");
      await ate(async () => (await falas()).length === antes.length + 1, "voltou a falar");
      assert.equal((await falas()).at(-1), antes.at(-1), "continua da mesma frase");
      await p.avaliar(`const s = document.querySelector("#tocador-velocidade"); s.value = "1.5"; s.dispatchEvent(new Event("change", { bubbles: true }))`);
      await ate(async () => (await guardado("settings")).voiceRate === 1.5, "velocidade gravada");
      assert.equal(await p.avaliar("return window.falas.at(-1).rate"), 1.5);
      const lida = await texto("#tocador-abrir");
      await p.clicar("#tocador-abrir");
      await aparece("#leitura h1", lida.trim());
      assert.equal(await texto("#ouvir"), "Parar");
      await p.clicar("#tocador-fechar");
      await ate(() => p.avaliar(`return document.querySelector("#tocador").hidden`), "tocador some");
      assert.equal(await texto("#ouvir"), "Ouvir");
    });
    await caso("ouvir em seguida entra na fila, e o tocador cabe em 320 px", async () => {
      await ir("hoje");
      const menu = async (n) => { await p.avaliar(`document.querySelectorAll('.linha [aria-label="Mais ações"]')[${n}].click()`); await p.clicar("#linha-ouvir"); };
      await menu(0);
      await ate(() => p.avaliar(`return !document.querySelector("#tocador").hidden`), "começa a tocar");
      await menu(1);
      await aparece("#tocador", "1 de 2");
      for (const largura of [320, 380, 720, 1440]) {
        await p.tamanho(largura, 800);
        await esperar(100);
        assert.deepEqual(await p.avaliar(`const t = document.querySelector("#tocador"); return [...t.querySelectorAll("button, select")].filter((n) => { const r = n.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth || r.bottom > innerHeight || r.height < 24 || r.width < 24; }).map((n) => n.id).concat(t.scrollWidth > t.clientWidth ? ["sobra"] : [])`), [], `em ${largura} px`);
      }
      await p.tamanho(1440, 900);
      await p.clicar("#tocador-fechar");
    });
    await caso("menos movimento: alargar a janela não deixa o menu um instante sem clique", async () => {
      // Para quem pede menos movimento, cada botão do menu aparecia um instante depois do menu, e o clique caía no vazio.
      await p.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      try {
        await p.tamanho(720, 800);
        await esperar(300);
        await p.avaliar(`const b = document.querySelector('#menu [data-view="ajustes"]'); window.foraDoBotao = []; window.medidasDoMenu = 0; window.relogioDoMenu = setInterval(() => { if (innerWidth !== 1440) return; window.medidasDoMenu += 1; const r = b.getBoundingClientRect(), topo = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); if (!b.contains(topo)) window.foraDoBotao.push(topo?.className || topo?.tagName || "nada"); }, 2)`);
        await p.tamanho(1440, 900);
        await esperar(300);
        const [fora, medidas, reduzido, transicao] = await p.avaliar(`clearInterval(window.relogioDoMenu); return [window.foraDoBotao, window.medidasDoMenu, matchMedia("(prefers-reduced-motion: reduce)").matches, getComputedStyle(document.querySelector('#menu [data-view="ajustes"]')).transitionProperty]`);
        assert.deepEqual(fora, [], "o que estava no lugar do botão Ajustes");
        // Sem medida nenhuma, a lista vazia acima não provaria nada.
        assert.ok(reduzido && medidas > 10, `menos movimento ligado (${reduzido}) e ${medidas} medidas`);
        // A causa, sem depender de pegar o instante: nenhum botão anima a própria visibilidade.
        assert.doesNotMatch(transicao, /visibility|all/);
      } finally {
        await p.cdp("Emulation.setEmulatedMedia", { features: [] });
        await p.tamanho(1440, 900);
      }
    });
    await caso("voz e velocidade nos Ajustes, com aviso de voz da internet", async () => {
      await ir("ajustes");
      await aparece("#aj-voiceName", "recebe o texto lido");
      await p.avaliar(`const s = document.querySelector("#aj-voiceName"); s.value = "Voz da Internet"; s.dispatchEvent(new Event("change", { bubbles: true }))`);
      await ate(async () => (await guardado("settings")).voiceName === "Voz da Internet", "voz gravada");
      await p.clicar("#ouvir-exemplo");
      assert.equal(await p.avaliar("return window.falas.at(-1).voice.name"), "Voz da Internet");
      await p.clicar("#tocador-fechar");
      // O navegador entrega a lista de vozes depois de a página abrir.
      await p.avaliar(`const { getVoices } = speechSynthesis; speechSynthesis.getVoices = () => [...getVoices(), { name: "Voz Atrasada", lang: "pt-BR", localService: true }]; vozDeVerdade.dispatchEvent(new Event("voiceschanged"))`);
      await ate(async () => (await texto("#aj-voiceName")).includes("Voz Atrasada"), "voz que chegou depois");
    });
    await caso("velocidade da voz que não grava avisa e volta ao que estava", async () => {
      await p.clicar("#ouvir-exemplo");
      const antes = await p.avaliar(`const { sendMessage } = chrome.runtime; window.devolver = () => { chrome.runtime.sendMessage = sendMessage; }; chrome.runtime.sendMessage = async () => ({ error: "Falha simulada" }); return document.querySelector("#tocador-velocidade").value`);
      try {
        await p.avaliar(`const s = document.querySelector("#tocador-velocidade"); s.value = "2"; s.dispatchEvent(new Event("change", { bubbles: true }))`);
        await aparece("#aviso", "Falha simulada");
        assert.deepEqual(await p.avaliar(`return [document.querySelector("#tocador-velocidade").value, String(window.falas.at(-1).rate)]`), [antes, antes]);
      } finally { await p.avaliar("window.devolver()"); }
      await p.clicar("#tocador-fechar");
    });
    const selecionar = (de, ate_) => p.avaliar(`const n = [...document.querySelectorAll("#texto-completo [data-bloco]")], r = document.createRange(); const lugar = (no, letras) => { const passeio = document.createTreeWalker(no, NodeFilter.SHOW_TEXT); let t; while ((t = passeio.nextNode()) && letras > t.length) letras -= t.length; return [t, letras]; }; r.setStart(...lugar(n[${de[0]}], ${de[1]})); r.setEnd(...lugar(n[${ate_[0]}], ${ate_[1]})); getSelection().removeAllRanges(); getSelection().addRange(r); n[${de[0]}].scrollIntoView({ block: "center" })`);
    const marcados = () => p.avaliar(`return [...document.querySelectorAll("#texto-completo mark")].map((n) => n.textContent)`);
    await caso("marca-texto: selecionar mostra o botão, marcar salva a notícia e o trecho volta ao reabrir", async () => {
      await ir("hoje");
      const id = await p.avaliar(`const n = [...document.querySelectorAll(".linha")].find((l) => l.querySelector("[aria-pressed=false]")); return n.dataset.id`);
      await p.clicar(`.linha[data-id="${id}"] .linha-abrir`);
      if (await p.avaliar("return Boolean(document.querySelector('#ler-tudo'))")) await p.clicar("#ler-tudo");
      await ate(() => p.avaliar("return document.querySelectorAll('#texto-completo [data-bloco]').length > 2"), "texto");
      await ate(() => p.avaliar("return !document.querySelector('#nota-texto')?.textContent.includes('Traduzindo')"), "tradução terminada");
      const [primeiro, segundo] = await p.avaliar(`return [...document.querySelectorAll("#texto-completo [data-bloco]")].map((n) => n.textContent)`);
      await selecionar([0, 0], [0, 6]);
      await ate(() => p.avaliar("return !document.querySelector('#marcar').hidden"), "botão de marcar");
      await p.clicar("#marcar");
      await ate(async () => (await guardado("saved"))[id]?.quotes?.length === 1, "trecho gravado e notícia salva");
      await ate(async () => (await marcados()).length === 1, "marca na tela");
      assert.deepEqual(await marcados(), [primeiro.slice(0, 6)]);
      await selecionar([0, 8], [1, 5]);
      await p.tecla("t");
      await ate(async () => (await marcados()).length === 3, "trecho em dois parágrafos");
      assert.deepEqual(await marcados(), [primeiro.slice(0, 6), primeiro.slice(8), segundo.slice(0, 5)]);
      await aparece("#guardada", "Trechos marcados");
      await p.clicar("#salvar");
      await ate(async () => !(await guardado("saved"))[id], "fora dos salvos");
      await p.clicar("#aviso button");
      await ate(async () => (await guardado("saved"))[id]?.quotes?.length === 2, "desfazer devolve os trechos");
      await p.tecla("j");
      await p.clicar(`.linha[data-id="${id}"] .linha-abrir`);
      await ate(async () => (await marcados()).length === 3, "marcas ao reabrir");
      await p.clicar("#guardada .trechos button");
      await ate(async () => (await marcados()).length === 2, "marca retirada");
      await ir("salvos");
      await aparece(`.linha[data-id="${id}"]`, "1 trecho marcado");
    });
    await caso("marcar com o dedo e por cima de código: o botão não some no toque, e cada pedaço leva o seu lugar", async () => {
      const lido = await p.avaliar(`const { quoteFrom, rangesFor } = await import(chrome.runtime.getURL("ui/marcas.mjs"));
        const caixa = document.createElement("div"), textos = ["Veja o exemplo:", "a = 1\\nb = 2", "Depois do código."]; textos.forEach((t, n) => { const peca = document.createElement(n === 1 ? "pre" : "p"); peca.dataset.bloco = n; peca.textContent = t; caixa.append(peca); }); document.body.append(caixa);
        const r = document.createRange(); r.setStart(caixa.children[0].firstChild, 7); r.setEnd(caixa.children[2].firstChild, 6); getSelection().removeAllRanges(); getSelection().addRange(r);
        const trecho = quoteFrom(getSelection(), caixa); caixa.remove();
        const botao = document.querySelector("#marcar"); await new Promise((ok) => setTimeout(ok, 250)); botao.hidden = false; botao.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" })); const visivel = !botao.hidden; botao.hidden = true;
        return { marcas: rangesFor(textos.map((text) => ({ text })), [trecho]), visivel }`);
      assert.deepEqual(lido, { marcas: [[[7, 15]], [[0, 11]], [[0, 6]]], visivel: true });
    });
    const mexer = (codigo) => p.avaliar(`const { "aiNews.snapshot": s } = await chrome.storage.local.get("aiNews.snapshot"); ${codigo}; await chrome.storage.local.set({ "aiNews.snapshot": s }); await new Promise((r) => setTimeout(r, 200))`);
    let cena = null;
    await caso("notícia aberta da capa que sai da coleta continua na tela, e J segue para uma que existe", async () => {
      await ir("capa");
      const antes = await guardado("snapshot");
      // Cena própria: os casos anteriores podem ter deixado poucas notícias.
      await mexer(`s.items = ["Hospital usa robô na triagem", "Escola adota tutor virtual", "Prefeitura testa câmera no trânsito", "Museu abre galeria sobre computação", "Banco revisa crédito rural", "Porto treina navegação autônoma", "Orquestra ensaia partitura gerada", "Fazenda mapeia lavoura por satélite", "Cartório digitaliza certidões antigas", "Padaria prevê demanda semanal", "Tribunal resume processos longos", "Montadora inspeciona peças soldadas", "Biblioteca cataloga manuscritos raros", "Aeroporto organiza bagagens perdidas"].map((title, n) => ({ ...s.items[0], id: "cena-" + n, title, summary: "", image: "", lang: "pt", kind: "press", url: "https://exemplo.dev/cena-" + n, publishedAt: new Date(Date.now() - n * 36e5).toISOString() })).concat(s.items)`);
      // Só as da cena: as outras podem estar nos salvos ou no resumo, de onde ainda abririam.
      const [primeira, segunda] = (await capa()).filter((id) => id.startsWith("cena-"));
      await p.avaliar(`document.querySelector("#capa-${primeira}").click()`);
      const titulo = await ate(() => texto("#leitura h1"), "leitura");
      await mexer(`s.items = s.items.filter((i) => !${JSON.stringify([primeira, segunda])}.includes(i.id))`);
      assert.equal(await texto("#leitura h1"), titulo);
      await p.tecla("j");
      await ate(async () => ![primeira, segunda].includes(await p.avaliar(`return document.querySelector("#leitura").dataset.id`)), "próxima que existe");
      assert.ok(await texto("#leitura h1"));
      cena = antes;
      await p.tecla("Escape");
    });
    await caso("menu “Mais”: Esc fecha só o menu, e tradução que chega não o fecha", async () => {
      await ir("capa");
      await p.avaliar(`document.querySelector("#pagina [data-id] .abrir").click()`);
      const aberto = () => p.avaliar(`return Boolean(document.querySelector("#mais-menu:popover-open"))`);
      const id = await ate(() => p.avaliar(`return document.querySelector("#leitura").dataset.id`), "leitura");
      await p.clicar("#mais");
      await ate(aberto, "menu aberto");
      await p.avaliar(`await chrome.runtime.sendMessage({ type: "TASTE", id: ${JSON.stringify(id)}, signal: { way: 1, sourceId: "x", words: [] } }); await new Promise((r) => setTimeout(r, 200))`);
      assert.ok(await aberto(), "o menu continua");
      await p.tecla("Escape");
      await ate(async () => !await aberto(), "menu fechado");
      assert.ok(await p.avaliar(`return document.querySelector("#leitura").checkVisibility()`), "a leitura continua");
      await ate(() => p.avaliar(`return document.querySelector("#mais-disto").getAttribute("aria-pressed") === "true"`), "o que chegou aparece depois");
      assert.equal(await p.avaliar("return document.activeElement.id"), "mais");
      await p.avaliar(`await chrome.runtime.sendMessage({ type: "TASTE", id: ${JSON.stringify(id)}, signal: null }); await new Promise((r) => setTimeout(r, 200))`);
      // A mesma notícia, agora pela lista: o botão diz para onde volta.
      await ir("hoje");
      await p.avaliar(`(await import(chrome.runtime.getURL("ui/state.mjs"))).app.select(${JSON.stringify(id)}, { open: true })`);
      assert.equal(await p.avaliar(`return document.querySelector("#voltar").getAttribute("aria-label")`), "Voltar para a lista");
    });
    await caso("capa: notícia que chega não tira o foco nem o texto selecionado", async () => {
      await ir("capa");
      const rotulo = await p.avaliar(`const n = document.querySelector("#pagina .ver-todas"); n.focus(); return n.getAttribute("aria-label")`);
      await mexer("s.generatedAt = new Date().toISOString()");
      assert.equal(await p.avaliar(`return document.activeElement.getAttribute("aria-label")`), rotulo);
      const selecao = () => p.avaliar("return getSelection().toString()");
      await p.avaliar(`const h = document.querySelector("#pagina h1"); getSelection().selectAllChildren(h); window.titulo = h`);
      const marcado = await selecao();
      assert.ok(marcado);
      await mexer("s.generatedAt = new Date().toISOString()");
      assert.equal(await selecao(), marcado);
      await p.avaliar("getSelection().removeAllRanges()");
      await ate(() => p.avaliar("return !window.titulo.isConnected"), "o que esperava aparece quando a seleção acaba");
    });
    await caso("lista: o foco volta ao mesmo botão da linha, e o botão direito não congela a tela", async () => {
      await ir("hoje");
      const id = await p.avaliar("return document.querySelectorAll('.linha')[2].dataset.id");
      const botao = `.linha[data-id="${id}"] [aria-label="Mais ações"]`;
      await p.avaliar(`document.querySelector('${botao}').focus()`);
      await p.avaliar(`await chrome.runtime.sendMessage({ type: "TOGGLE_READ", id: ${JSON.stringify(id)} }); await new Promise((r) => setTimeout(r, 200))`);
      assert.ok(await p.avaliar(`return document.activeElement === document.querySelector('${botao}')`), "linha refeita");
      await p.avaliar(`await chrome.runtime.sendMessage({ type: "TOGGLE_READ", id: ${JSON.stringify(id)} })`);
      const antes = await ativa();
      // No Mac, o menu do navegador engole o soltar do botão.
      await p.avaliar(`document.querySelector(".linha").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 2 }))`);
      await p.tecla("j");
      await ate(async () => (await ativa()) !== antes, "J muda a tela");
    });
    await caso("silenciar uma palavra tira também das mais antigas", async () => {
      await arquivo(`await banco.archiveNews([{ id: "muda-1", title: "Balão tripulado por robôs", url: "https://exemplo.dev/balao", source: "Blog", sourceId: "blog", kind: "press", lang: "pt", publishedAt: new Date(Date.now() - 9 * 864e5).toISOString() }])`);
      await ir("hoje");
      await p.digitar("#busca", "tripulado");
      await aparece(".mais-antigas", "Balão tripulado");
      const mudar = (remove) => p.avaliar(`await chrome.runtime.sendMessage({ type: "CHANGE_TERM", list: "mutedTerms", term: "balão", remove: ${remove} })`);
      await mudar(false);
      await some("#lista-corpo", "Balão tripulado");
      await mudar(true);
      await aparece(".mais-antigas", "Balão tripulado");
      await p.digitar("#busca", " ");
    });
    if (cena) await p.avaliar(`await chrome.storage.local.set({ "aiNews.snapshot": ${JSON.stringify(cena)} })`);
    await caso("guardar pelo botão direito: título e endereço nos salvos, sem visitar o site nem pedir permissão nova", async () => {
      const fundo = await navegador.segundoPlano();
      const visitas = () => servidor.pedidos.filter((pedido) => pedido.url.includes("guia-de-modelos")).length;
      await fundo.avaliar(`chrome.contextMenus.onClicked.dispatch({ menuItemId: "guardar-pagina", pageUrl: "https://exemplo.dev/guia-de-modelos" }, { id: 1, title: "Guia de modelos para pequenas empresas", url: "https://exemplo.dev/guia-de-modelos" })`);
      await ir("salvos");
      await aparece("#lista-corpo", "Guia de modelos para pequenas empresas");
      await abrirNoticia("Guia de modelos");
      await aparece("#leitura", "Página guardada");
      await aparece("#leitura", "só o título e o endereço");
      assert.equal(visitas(), 0, "guardar não lê a página");
      const avisos = await p.avaliar(`const m = chrome.runtime.getManifest(), antes = { ...m, permissions: m.permissions.filter((nome) => !["contextMenus", "activeTab"].includes(nome)) }; const pedir = (manifesto) => new Promise((r) => chrome.management.getPermissionWarningsByManifest(JSON.stringify(manifesto), r)); return [await pedir(antes), await pedir(m)]`);
      assert.deepEqual(avisos[1], avisos[0], "o navegador não mostra aviso novo ao instalar");
    });
    await caso("cópia de segurança sem chave nem endereço", async () => {
      const copia = await p.avaliar(`return JSON.stringify(await (await import(chrome.runtime.getURL("storage.mjs"))).buildBackup())`);
      assert.ok(copia.includes("escolas") && !copia.includes("chave-de-teste") && !copia.includes("ia.teste"));
    });
    await caso("opções do navegador abrem direto nos ajustes", async () => {
      const opcoes = await p.avaliar("return chrome.runtime.getManifest().options_page");
      const outra = await navegador.abrirPagina(opcoes);
      await ate(() => outra.avaliar("return document.querySelector('#pagina h1')?.innerText === 'Ajustes'"), "ajustes");
      assert.deepEqual(outra.erros, []);
      await outra.fechar();
    });
    await caso("sem rolagem lateral de 320 a 1440 px, e uma coluna no painel", async () => {
      const abrir = (view) => p.avaliar(`document.querySelector('#menu [data-view="${view}"]').click()`);
      const sobras = [];
      for (const largura of [320, 380, 720, 900, 1440]) {
        await p.tamanho(largura, 900);
        for (const view of ["capa", "hoje", "resumo", "videos", "ajustes", "perguntar"]) {
          await abrir(view);
          const sobra = await p.avaliar(`return Math.max(...[document.documentElement, ...document.querySelectorAll("#pagina, #lista-corpo, #leitura, #lista-topo")].map((n) => n.scrollWidth - n.clientWidth))`);
          if (sobra > 0) sobras.push(`${view} em ${largura}px: ${sobra}px`);
        }
      }
      assert.deepEqual(sobras, []);
      await p.tamanho(380, 800);
      await abrir("hoje");
      await p.clicar(".linha-abrir");
      await ate(() => p.avaliar("return getComputedStyle(document.querySelector('#lista')).display === 'none'"), "só a leitura");
      await p.clicar(".voltar");
      await ate(() => p.avaliar("return getComputedStyle(document.querySelector('#leitura')).display === 'none'"), "só a lista");
      await p.clicar("#abrir-menu");
      await esperar(350);
      // Outra tela, e não a que já estava aberta: só assim o clique na gaveta prova alguma coisa.
      await ir("capa");
    });
    await p.tamanho(1440, 900);
    await caso("mais e menos disto: na linha e na leitura, com desfazer, e mudam a ordem “Para você”", async () => {
      await ir("hoje");
      const ordenar = (valor) => p.avaliar(`const c = document.querySelector("#ordem"); c.value = "${valor}"; c.dispatchEvent(new Event("change", { bubbles: true })); return [...document.querySelectorAll(".linha")].map((n) => n.dataset.id)`);
      const antes = await ordenar("relevancia");
      const alvo = antes[0];
      await p.clicar(`.linha[data-id="${alvo}"] [aria-label="Mais ações"]`);
      await p.clicar("#linha-menos");
      await ate(async () => (await guardado("taste"))?.signals[alvo]?.way === -1, "pedido gravado");
      assert.deepEqual(Object.keys((await guardado("taste")).signals[alvo]).sort(), ["at", "source", "sourceId", "topic", "way", "words"], "nada além do necessário");
      const depois = await ordenar("voce");
      assert.ok(depois.indexOf(alvo) > antes.indexOf(alvo), "desceu");
      assert.equal(depois.length, antes.length, "nada some");
      assert.deepEqual(await ordenar("relevancia"), antes, "relevância não usa o gosto");
      await p.clicar(`.linha[data-id="${alvo}"] .linha-abrir`);
      await ate(() => p.avaliar("return document.querySelector('#menos-disto')?.getAttribute('aria-pressed') === 'true'"), "marcado na leitura");
      await p.clicar("#mais-disto");
      await ate(async () => (await guardado("taste")).signals[alvo]?.way === 1, "trocou");
      await p.clicar("#aviso button");
      await ate(async () => (await guardado("taste")).signals[alvo]?.way === -1, "desfeito");
      // Antes só aberta: desfazer volta a "só aberta", sem deixar o voto.
      await p.avaliar(`await chrome.runtime.sendMessage({ type: "TASTE", id: ${JSON.stringify(alvo)}, signal: null }); await chrome.runtime.sendMessage({ type: "TASTE", id: ${JSON.stringify(alvo)}, signal: { way: 0, sourceId: "x", words: [] } }); await new Promise((r) => setTimeout(r, 200))`);
      await p.clicar("#mais-disto");
      await ate(async () => (await guardado("taste")).signals[alvo]?.way === 1, "voto");
      await p.clicar("#aviso button");
      await ate(async () => (await guardado("taste")).signals[alvo]?.way === 0, "voto desfeito");
      await p.clicar("#menos-disto");
      await ate(async () => (await guardado("taste")).signals[alvo]?.way === -1, "de volta");
      // Votar com a ordem “Para você” na tela não tira a linha de baixo do mouse; escolher a ordem de novo, sim.
      const ids = () => p.avaliar("return [...document.querySelectorAll('.linha')].map((n) => n.dataset.id)");
      const parada = await ordenar("voce"), primeira = parada[0];
      await p.clicar(`.linha[data-id="${primeira}"] [aria-label="Mais ações"]`);
      await p.clicar("#linha-menos");
      await ate(async () => (await guardado("taste")).signals[primeira]?.way === -1, "segundo pedido");
      await esperar(200);
      assert.deepEqual(await ids(), parada, "não se embaralha na hora");
      assert.notDeepEqual(await ordenar("voce"), parada, "muda ao escolher a ordem de novo");
      // O mesmo botão outra vez desfaz.
      await p.clicar(`.linha[data-id="${primeira}"] [aria-label="Mais ações"]`);
      await p.clicar("#linha-menos");
      await ate(async () => !(await guardado("taste")).signals[primeira], "pedido retirado");
    });
    await caso("abrir ensina um pouco, sem embaralhar a lista na hora", async () => {
      const ids = () => p.avaliar("return [...document.querySelectorAll('.linha')].map((n) => n.dataset.id)");
      await p.avaliar(`const c = document.querySelector("#ordem"); c.value = "voce"; c.dispatchEvent(new Event("change", { bubbles: true }))`);
      const antes = await ids(), nova = antes[1];
      // Os casos anteriores já abriram quase tudo: esta volta a ser desconhecida.
      await p.avaliar(`await chrome.runtime.sendMessage({ type: "TASTE", id: ${JSON.stringify(nova)}, signal: null })`);
      await ate(() => p.avaliar(`const { state } = await import(chrome.runtime.getURL("ui/state.mjs")); return !state.data.taste.signals[${JSON.stringify(nova)}]`), "tela sabe");
      await p.clicar(`.linha[data-id="${nova}"] .linha-abrir`);
      await ate(async () => (await guardado("taste")).signals[nova]?.way === 0, "abertura contada");
      await esperar(200);
      assert.deepEqual(await ids(), antes);
    });
    await caso("seguir assunto põe no menu e filtra; deixar de seguir tira", async () => {
      await p.clicar("#seguir-assunto");
      await p.digitar("#palavra-seguir", "agentes");
      await p.clicar("#confirmar-seguir");
      await aparece("#menu", "Seguindo");
      await ir("seguir:agentes");
      await ate(() => p.avaliar("return document.querySelector('#lista-topo h1').innerText === 'agentes'"), "lista do assunto");
      const titulos = await p.avaliar("return [...document.querySelectorAll('#lista-corpo > ul > .linha')].map((n) => n.innerText)");
      assert.ok(titulos.length > 0 && titulos.every((t) => /agentes/i.test(t)), titulos.join(" | "));
      await p.clicar("#deixar-seguir");
      await some("#menu", "Seguindo");
    });
    await caso("por que estou vendo isto, o que foi aprendido e esquecer tudo", async () => {
      await ir("hoje");
      const [alvo] = Object.entries((await guardado("taste")).signals).find(([, s]) => s.way === -1);
      await p.avaliar(`document.querySelector('.linha[data-id="${alvo}"] .linha-abrir').click()`);
      await p.clicar("#por-que");
      await aparece("#motivos", "uma das suas fontes");
      await aparece("#motivos", "Você pediu menos notícias como esta");
      await p.clicar("#ver-gosto");
      await aparece("#sec-gosto", "Aparece menos");
      await p.clicar("#esquecer-gosto");
      await p.clicar("#confirmar-esquecer");
      await aparece("#sec-gosto", "Ainda não aprendi nada");
      assert.deepEqual((await guardado("taste")).signals, {});
      assert.ok(await guardado("saved"), "os salvos continuam");
    });
    await caso("a janela em si nunca rola: ir a uma seção dos ajustes não desloca o menu", async () => {
      await p.avaliar("const { app } = await import(chrome.runtime.getURL('ui/state.mjs')); app.go('ajustes', 'dados')");
      await esperar(400);
      assert.deepEqual(await p.avaliar("return [document.documentElement.scrollTop, document.documentElement.scrollHeight - innerHeight, document.querySelector('#menu').getBoundingClientRect().top]"), [0, 0, 0]);
    });
    await caso("tradução que chegou depois da coleta vai junto quando a notícia sai da lista", async () => {
      const saindo = (await guardado("snapshot")).items.find((i) => i.title.includes("rodada 2"));
      await p.avaliar(`await chrome.runtime.sendMessage({ type: "SAVE_TRANSLATIONS", entries: [{ id: ${JSON.stringify(saindo.id)}, title: "Traduzida na saída", summary: "" }] })`);
      estado.rodada = 4;
      await p.avaliar("await chrome.runtime.sendMessage({ type: 'REFRESH_NOW' })");
      assert.ok(!(await guardado("snapshot")).items.some((i) => i.id === saindo.id), "saiu da lista");
      assert.equal(await arquivo(`return (await banco.searchArchive((i) => i.id === ${JSON.stringify(saindo.id)}))[0]?.translation?.title`), "Traduzida na saída");
    });
    await caso("alvos de clique com 24 px e controles com nome", async () => {
      for (const view of ["capa", "hoje", "ajustes", "perguntar"]) {
        await p.avaliar(`document.querySelector('#menu [data-view="${view}"]').click()`);
        // Linha fora do primeiro desenho ainda não tem tamanho.
        const ruins = await p.avaliar(`await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))); return [...document.querySelectorAll("button, select, input, #leitura .botao")].filter((n) => n.checkVisibility() && n.id !== "cortina").filter((n) => { const r = (n.closest("label") || n).getBoundingClientRect(); const nome = n.getAttribute("aria-label") || n.innerText || n.closest("label")?.innerText; return r.height < 24 || r.width < 24 || !nome; }).map((n) => n.outerHTML.slice(0, 120))`);
        assert.deepEqual(ruins, [], `${view}: ${ruins.join(" ")}`);
      }
    });
    if (pastaCapturas) await fotografar(p, nome);
    await caso("banco das antigas quebrado: a coleta segue, e apagar tudo não finge que apagou", async () => {
      const fundo = await navegador.segundoPlano();
      const quebrar = (nomes) => fundo.avaliar(`globalThis.originais ||= { open: IDBFactory.prototype.open, deleteDatabase: IDBFactory.prototype.deleteDatabase };
        for (const nome of ["open", "deleteDatabase"]) IDBFactory.prototype[nome] = ${JSON.stringify(nomes)}.includes(nome) ? () => { throw new DOMException("quebrado", "UnknownError") } : originais[nome]`);
      const antes = (await guardado("snapshot")).generatedAt;
      await quebrar(["open", "deleteDatabase"]);
      await p.avaliar("return chrome.runtime.sendMessage({ type: 'REFRESH_NOW' })");
      assert.notEqual((await guardado("snapshot")).generatedAt, antes, "a coleta não pode parar");
      const recusa = await p.avaliar("return chrome.runtime.sendMessage({ type: 'CLEAR_LOCAL_DATA' })");
      assert.match(JSON.stringify(recusa), /notícias antigas/);
      assert.ok(await guardado("snapshot"), "salvos e ajustes continuam, como o aviso diz");
      await quebrar([]);
      // Só abrir falha: jogar o banco inteiro fora ainda resolve. Direto no módulo, para não apagar o resto.
      assert.deepEqual(await arquivo(`const abrir = IDBFactory.prototype.open; IDBFactory.prototype.open = () => { throw new DOMException("quebrado", "UnknownError") };
        try { await banco.clearArchive(); } finally { IDBFactory.prototype.open = abrir; } return (await indexedDB.databases()).map((b) => b.name)`), []);
      await arquivo(`await banco.archiveNews([{ id: "limite", title: "Guardada há dez dias", url: "https://exemplo.dev/d", publishedAt: new Date(Date.now() - 10 * 864e5).toISOString() }])`);
    });
    await caso("texto da IA só vira link se o endereço for de uma notícia que ela leu", async () => {
      const links = await p.avaliar(`const { renderMarkdown } = await import(chrome.runtime.getURL("markdown.mjs")); const texto = "[Boa](https://exemplo.dev/a/?utm_source=x) [Outra fonte](https://outra.dev/b) [OpenAI](https://site-falso.dev/entrar)";
        const ler = (...notas) => { const caixa = renderMarkdown(document.createElement("div"), texto, ...notas); return [caixa.textContent, [...caixa.querySelectorAll("a")].map((a) => a.textContent)]; };
        return [ler([{ url: "https://exemplo.dev/a", sources: [{ url: "https://outra.dev/b" }] }]), ler()]`);
      assert.deepEqual(links, [["Boa Outra fonte OpenAI", ["Boa", "Outra fonte"]], ["Boa Outra fonte OpenAI", []]]);
    });
    await caso("ajustes: o que chega depois não tira o botão de baixo do clique", async () => {
      await ir("capa");
      // A IA grátis só responde quando o teste manda, depois da medida: com tempo marcado, máquina lenta media tarde demais.
      await p.avaliar(`window.iaLiberada = false; window.filaDaIA = []; window.tradutorDeAntes = Object.getOwnPropertyDescriptor(globalThis, "Translator"); Object.defineProperty(globalThis, "Translator", { configurable: true, value: { availability: () => new Promise((pronto) => { if (window.iaLiberada) pronto("downloadable"); else (window.filaDaIA ||= []).push(pronto); }) } })`);
      try {
        await ir("ajustes");
        // A conta das antigas também chega depois: a medida espera por ela.
        await ate(() => p.avaliar(`return !document.querySelector("#antigas-total").textContent.startsWith("Contando")`), "conta das notícias antigas");
        const [esperando, antes] = await p.avaliar(`const b = document.querySelector("#apagar-tudo"); b.scrollIntoView({ block: "center" }); return [!document.querySelector("#ligar-gratis"), b.getBoundingClientRect().top]`);
        assert.equal(esperando, true, "a medida de antes vem com a IA grátis ainda sem responder");
        await p.avaliar(`window.iaLiberada = true; for (const pronto of window.filaDaIA || []) pronto("downloadable");`);
        await ate(() => p.avaliar(`return Boolean(document.querySelector("#ligar-gratis"))`), "IA grátis oferecida");
        await esperar(200);
        assert.equal(await p.avaliar(`return document.querySelector("#apagar-tudo").getBoundingClientRect().top`), antes, "nem meio pixel");
      } finally { await p.avaliar(`if (window.tradutorDeAntes) Object.defineProperty(globalThis, "Translator", window.tradutorDeAntes); else delete globalThis.Translator`); }
    });
    await caso("restaurar cópia de outra pessoa pergunta antes de trocar modelo, limite e fontes", async () => {
      await ir("ajustes");
      // O teste não consegue escolher arquivo na janela do sistema: entrega o arquivo no lugar dela.
      const escolher = () => p.avaliar(`const clicar = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { HTMLInputElement.prototype.click = clicar; const caixa = new DataTransfer(); caixa.items.add(new File([${JSON.stringify(JSON.stringify(copia))}], "central-ia-copia.json", { type: "application/json" })); this.files = caixa.files; this.dispatchEvent(new Event("change")); }; [...document.querySelectorAll("#pagina button")].find((b) => b.textContent.trim() === "Restaurar cópia").click()`);
      const antes = await guardado("settings"), sensiveis = (s) => [s.model, s.dailyTokenLimit, s.enabledFeeds];
      assert.ok(antes.enabledFeeds.length > 1, "há mais de uma fonte ligada para a cópia desligar");
      const copia = { format: "central-ia-copia", settings: { model: "modelo-da-copia", dailyTokenLimit: 4_000_000, enabledFeeds: antes.enabledFeeds.slice(0, 1), mutedTerms: ["termo-da-copia"] }, saved: { a: { item: { id: "da-copia", title: "Notícia da cópia", url: "https://noticia.example/a", image: "https://fotos.example/a.png" } } } };
      const pergunta = "o modelo da IA (“modelo-da-copia”), o limite diário de gasto (4.000.000 tokens), as fontes ligadas (1) e a foto de 1 notícia salva";
      const foto = async () => (await guardado("saved"))["da-copia"].item.image;
      const fechada = () => ate(() => p.avaliar(`return !document.querySelector("#dialogo").open`), "pergunta fechada");
      await escolher();
      await aparece("#dialogo", pergunta);
      // O resultado vai dentro da pergunta: o aviso de baixo ficaria atrás dela.
      await aparece("#copia-feita", "Cópia restaurada");
      const depois = await guardado("settings");
      assert.deepEqual([sensiveis(depois), depois.mutedTerms], [sensiveis(antes), ["termo-da-copia"]], "antes do sim, só entra o que não gasta a chave nem mexe nas fontes");
      assert.equal(await foto(), "", "a notícia da cópia entra sem a foto");
      await p.clicar("#copia-manter");
      await fechada();
      assert.deepEqual(sensiveis(await guardado("settings")), sensiveis(antes), "manter os meus não troca nada");
      assert.equal(await foto(), "");
      await escolher();
      await aparece("#dialogo", pergunta);
      await p.clicar("#copia-trocar");
      await ate(async () => JSON.stringify(sensiveis(await guardado("settings"))) === JSON.stringify(sensiveis(copia.settings)), "ajustes da cópia depois do sim");
      await ate(async () => await foto() === "https://fotos.example/a.png", "foto da cópia depois do sim");
      await fechada();
      // Como estava, para os casos seguintes.
      await p.avaliar(`await chrome.runtime.sendMessage({ type: "SAVE_SETTINGS", settings: ${JSON.stringify({ model: antes.model, dailyTokenLimit: antes.dailyTokenLimit, enabledFeeds: antes.enabledFeeds })} })`).catch(() => {});
    });
    await caso("apagar tudo e voltar a funcionar (defeito 2)", async () => {
      await ir("ajustes");
      await p.clicar("#apagar-tudo");
      estado.rodada = 3;
      // Navegador que demora a dizer o que oferece: o painel da IA grátis não pode empurrar o "Começar" depois.
      const { identifier } = await p.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `Object.defineProperty(globalThis, "Translator", { configurable: true, value: { availability: () => new Promise((pronto) => { if (window.iaLiberada) pronto("downloadable"); else (window.filaDaIA ||= []).push(pronto); }) } })` });
      await p.clicar("#confirmar-apagar");
      await aparece("#dialogo", "Bem-vindo");
      await p.cdp("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      const topo = () => p.avaliar(`return Math.round(document.querySelector("#comecar").getBoundingClientRect().top)`);
      const antes = await topo();
      assert.equal(await p.avaliar(`return Boolean(document.querySelector("#ligar-gratis"))`), false, "a medida de antes vem com a IA grátis ainda sem responder");
      await p.avaliar(`window.iaLiberada = true; for (const pronto of window.filaDaIA || []) pronto("downloadable");`);
      await ate(() => p.avaliar(`return Boolean(document.querySelector("#ligar-gratis"))`), "IA grátis oferecida");
      assert.equal(await topo(), antes, "o botão Começar não muda de lugar");
      await p.clicar("#comecar");
      await aparece("#pagina", "rodada 3");
      await ir("hoje");
      assert.equal((await guardado("settings"))?.apiKey || "", "");
      assert.deepEqual(Object.keys(await guardado("saved") || {}), []);
      assert.ok(!await arquivo("return (await banco.searchArchive((i) => i.id === 'limite')).length"), "as antigas também somem");
    });
    await caso("nenhum erro no console", async () => assert.deepEqual(p.erros, []));
  } finally {
    try { await navegador.fechar(); } finally { servidor.fechar(); }
  }
  return resultados;
}

async function fotografar(p, nome) {
  mkdirSync(pastaCapturas, { recursive: true });
  for (const tema of ["light", "dark"]) {
    await p.tema(tema);
    for (const largura of [380, 900, 1440]) {
      await p.tamanho(largura, 900);
      for (const view of ["capa", "hoje", "resumo", "ajustes"]) {
        await p.avaliar(`document.querySelector('#menu [data-view="${view}"]').click(); if ("${view}" === "hoje" && ${largura} > 720) document.querySelector(".linha-abrir").click(); document.querySelector("#aviso").hidden = true`);
        await esperar(250);
        writeFileSync(join(pastaCapturas, `${nome}-${view}-${largura}-${tema}.png`), await p.capturar());
      }
    }
  }
  await p.tamanho(1440, 900);
}

// Cada navegador tem servidor e perfil próprios: podem rodar juntos.
const placares = await Promise.all(nomes.map(async (nome) => {
  try {
    if (!acharNavegador(nome)) { console.log(`${nome}: NÃO RODOU, navegador não instalado`); return false; }
    const resultados = await provar(nome);
    console.log(`${nome}: ${resultados.filter(Boolean).length} de ${resultados.length}`);
    return resultados.every(Boolean);
  } catch (erro) { console.log(`${nome}: PAROU, ${erro.message}`); return false; }
}));
process.exitCode = placares.every(Boolean) ? 0 : 1;
