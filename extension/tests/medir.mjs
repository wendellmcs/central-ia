// Mede a Central em Chrome e Edge de verdade, com 250 notícias inventadas. Uso:
//   node extension/tests/medir.mjs [chrome|edge] [--extensao <pasta>] [--vezes 5] [--json]
//   node extension/tests/medir.mjs [chrome|edge] --rede   (usa a internet: mede duas coletas seguidas)
// `--extensao` aponta para outra cópia da pasta `extension`, para comparar versões com a mesma régua.
import { cpSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { abrirNavegador, ate, esperar, servidorFalso } from "./apoio/navegador-cdp.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { extensao: { type: "string" }, vezes: { type: "string", default: "5" }, json: { type: "boolean" }, rede: { type: "boolean" } } });
const vezes = Number(values.vezes);
if (!Number.isInteger(vezes) || vezes < 1) throw new Error("--vezes precisa de um número inteiro a partir de 1.");
const origem = values.extensao ? resolve(values.extensao) : fileURLToPath(new URL("..", import.meta.url));
const nomes = positionals.length ? positionals : ["chrome", "edge"];

const copia = (perfil) => {
  const pasta = join(perfil, "copia-da-extensao");
  cpSync(origem, pasta, { recursive: true, filter: (item) => relative(origem, item).split(sep)[0] !== "tests" });
  return pasta;
};

const FONTES = [["openai", "OpenAI", "official"], ["deepmind", "Google DeepMind", "official"], ["techcrunch-ai", "TechCrunch", "press"], ["aws-ml", "AWS", "official"], ["hacker-news", "Hacker News", "community"], ["arxiv", "arXiv", "research"], ["github", "GitHub", "open-source"]];
const PALAVRAS = "agent battery canyon dolphin engine forest glacier harbor island jungle kernel lantern meadow nebula orchard prairie quartz river summit tundra".split(" ");

function noticias() {
  return Array.from({ length: 250 }, (_, n) => {
    const [sourceId, source, kind] = FONTES[n % FONTES.length];
    const quando = new Date(Date.now() - n * 600_000).toISOString();
    const nome = `${PALAVRAS[n % 20]} ${PALAVRAS[Math.floor(n / 20) % 20]}`;
    const url = `https://exemplo.dev/${n}`;
    return { id: `medir-${n}`, title: `A story about ${nome} number ${n} in the field`, url, summary: `The ${nome} team published a long description of the work, with enough detail to fill two lines of the list and a bit more.`, publishedAt: quando, arrivedAt: quando, source, sourceId, kind, tags: ["models"], score: n % 40, comments: n % 9, priority: 2, image: "", videoIds: [], videos: [], sources: [{ name: source, url }], sourceCount: 1 };
  });
}

const mediana = (lista) => [...lista].sort((a, b) => a - b)[Math.floor(lista.length / 2)];

async function medir(nome) {
  const servidor = await servidorFalso(() => ({ status: 404 }));
  const navegador = await abrirNavegador({ nome, extensao: copia, porta: servidor.porta });
  try {
    const preparo = await navegador.abrirPagina("dashboard.html");
    await ate(() => preparo.avaliar("return Boolean((await chrome.storage.local.get('aiNews.snapshot'))['aiNews.snapshot']?.generatedAt)"), "primeira coleta", 20_000);
    await preparo.avaliar(`await chrome.runtime.sendMessage({ type: "SAVE_SETTINGS", settings: { onboarded: true, maxItems: 250, autoRefresh: false, digestEnabled: false } });
      await chrome.storage.local.set({ "aiNews.snapshot": { items: ${JSON.stringify(noticias())}, videos: [], health: [], errors: [], emptySources: [], status: "ready", sourceCount: 7, successfulSources: 7, generatedAt: new Date().toISOString() } });`);
    await preparo.fechar();
    const rodadas = [];
    for (let vez = 0; vez < vezes; vez += 1) {
      const p = await navegador.abrirPagina("dashboard.html");
      await p.cdp("Performance.enable");
      const conta = async () => Object.fromEntries((await p.cdp("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value]));
      // O gasto é o tempo de processador da página, em ms: não depende de quanto o teste esperou.
      const gasto = async (trabalho) => { const antes = (await conta()).TaskDuration; await trabalho(); await esperar(400); return ((await conta()).TaskDuration - antes) * 1000; };
      // Primeira notícia na tela, contada do começo da abertura pelo relógio da própria página.
      await p.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `new MutationObserver((_, o) => { if (document.querySelector("[data-id]")) { o.disconnect(); requestAnimationFrame(() => setTimeout(() => { window.primeira = performance.now(); })); } }).observe(document, { childList: true, subtree: true });` });
      await p.avaliar("await chrome.storage.local.remove(['aiNews.translations', 'aiNews.readIds'])");
      await p.cdp("Page.reload");
      const abertura = await ate(() => p.avaliar("return window.primeira"), "primeira notícia");
      if (await p.avaliar("return Boolean(document.querySelector('#menu [data-view=lista]'))")) await p.clicar("#menu [data-view=lista]");
      await ate(async () => (await p.avaliar("return document.querySelectorAll('.linha').length")) >= 200, "lista inteira");
      await esperar(500);
      const teclas = await gasto(() => p.avaliar(`for (let n = 0; n < 30; n += 1) { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true })); await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); }`));
      const traducoes = await gasto(() => p.avaliar(`for (let lote = 0; lote < 20; lote += 1) { await chrome.runtime.sendMessage({ type: "SAVE_TRANSLATIONS", entries: Array.from({ length: 5 }, (_, n) => ({ id: "medir-" + (lote * 5 + n), title: "Título em português " + (lote * 5 + n), summary: "Resumo em português, com tamanho parecido com o do original, para a linha mudar de verdade." })) }); }`));
      await p.cdp("HeapProfiler.collectGarbage");
      rodadas.push({ "abertura (ms)": abertura, "30 teclas J (ms de processador)": teclas, "100 traduções (ms de processador)": traducoes, "memória (MB)": (await conta()).JSHeapUsedSize / 1_048_576 });
      await p.fechar();
    }
    return Object.fromEntries(Object.keys(rodadas[0]).map((chave) => [chave, Number(mediana(rodadas.map((rodada) => rodada[chave])).toFixed(1))]));
  } finally { await navegador.fechar(); servidor.fechar(); }
}

// O navegador só guarda no cache respostas com certificado válido: esta parte precisa da internet de verdade.
async function medirRede(nome) {
  const navegador = await abrirNavegador({ nome, extensao: copia });
  try {
    const pagina = await navegador.abrirPagina("dashboard.html");
    const coletado = () => pagina.avaliar("return (await chrome.storage.local.get('aiNews.snapshot'))['aiNews.snapshot']?.generatedAt");
    await ate(coletado, "primeira coleta", 60_000);
    const fundo = await navegador.segundoPlano();
    await fundo.cdp("Network.enable");
    const coleta = async () => {
      const antes = navegador.recebidos();
      await pagina.cdp("Runtime.evaluate", { expression: "chrome.runtime.sendMessage({ type: 'REFRESH_NOW' })", awaitPromise: true });
      await esperar(500);
      const { bytes, respostas, revalidadas } = navegador.recebidos();
      return { "KB baixados": Math.round((bytes - antes.bytes) / 1024), respostas: respostas - antes.respostas, "respostas 'nada mudou'": revalidadas - antes.revalidadas };
    };
    return { "2ª coleta": await coleta(), "3ª coleta": await coleta() };
  } finally { await navegador.fechar(); }
}

const placar = {};
for (const nome of nomes) placar[nome] = await (values.rede ? medirRede : medir)(nome);
if (values.json) console.log(JSON.stringify(placar)); else console.table(values.rede ? Object.fromEntries(Object.entries(placar).flatMap(([nome, coletas]) => Object.entries(coletas).map(([qual, dados]) => [`${nome}, ${qual}`, dados]))) : placar);
