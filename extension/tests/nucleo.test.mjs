// Os defeitos da versão 0.1 que moram no núcleo e as regras de coleta, fila e resumo.
// Os que só aparecem na tela estão em navegador.mjs, com o mesmo número.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { SOURCE_IDS, askAi, buildChatUrl, clusterStoriesLocally, collectNews, dedupeAndMerge, fetchText, groupStories, isAboutAi, looksPortuguese, makeItemForTest, matchVideosToStories, matchWatchTerms, isMuted, pickHighlights, rankItems } from "../sources.mjs";
import { STORAGE_KEYS, normalizeSettings, getSaved, toggleSaved, updateSaved, saveSnapshot, getQueue, getDailyTokens, getSettings, updateSettings, buildBackup, restoreBackup, restoreAskedSettings, recordHealth, getHealth, getReadings, addQuote, removeQuote } from "../storage.mjs";
import { nextDigestAt } from "../background.mjs";
import { coletar } from "../../fontes.mjs";
import { ate } from "./apoio/navegador-cdp.mjs";

const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
const story = (title, extra = {}) => makeItemForTest({ title, url: `https://exemplo.dev/${encodeURIComponent(title)}`, source: "Blog", sourceId: "blog", publishedAt: hoursAgo(1), ...extra });
const rss = (items) => `<?xml version="1.0"?><rss><channel>${items.map(({ title, url, hours = 1 }) => `<item><title>${title}</title><link>${url}</link><pubDate>${new Date(Date.now() - hours * 3_600_000).toUTCString()}</pubDate></item>`).join("")}</channel></rss>`;

let caseNumber = 0;
// Um "navegador" de mentira por caso: armazenamento, alarmes, avisos e permissões observáveis.
async function browser({ stored = {}, respond = () => null } = {}) {
  const store = new Map(Object.entries(structuredClone(stored)));
  const alarms = new Map(), notifications = [], created = [], asked = [], menus = [], events = {};
  const event = (name) => ({ addListener: (fn) => { events[name] = fn; } });
  globalThis.chrome = {
    storage: { local: {
      get: async (key) => ({ [key]: structuredClone(store.get(key)) }),
      set: async (values) => { for (const [key, value] of Object.entries(values)) store.set(key, structuredClone(value)); },
      remove: async (keys) => { for (const key of [].concat(keys)) store.delete(key); },
    } },
    alarms: {
      get: async (name) => alarms.get(name),
      create: async (name, info) => { created.push(name); alarms.set(name, { name, scheduledTime: info.when ?? Date.now() + info.periodInMinutes * 60_000, ...info }); },
      clear: async (name) => alarms.delete(name),
      onAlarm: event("alarm"),
    },
    notifications: { create: (id, options) => notifications.push({ id, ...options }), clear() {}, onClicked: event("notification") },
    contextMenus: { removeAll: async () => { menus.length = 0; }, create: (menu) => { menus.push(menu); }, onClicked: event("menu") },
    i18n: { detectLanguage: async (text) => ({ languages: [{ language: / (de|para|do) /.test(text) ? "pt" : "en", percentage: 90 }] }) },
    runtime: { id: "abc", getURL: (path) => `chrome-extension://abc/${path}`, onMessage: event("message"), onInstalled: event("installed"), onStartup: event("startup") },
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    asked.push({ url: String(url), body: options?.body ? JSON.parse(options.body) : null });
    const answer = await respond(String(url), asked.at(-1));
    if (answer == null) return new Response("não achei", { status: 404 });
    return answer instanceof Response ? answer : new Response(typeof answer === "string" ? answer : JSON.stringify(answer));
  };
  const background = await import(`../background.mjs?caso=${++caseNumber}`);
  const send = (message) => new Promise((resolve) => { if (!events.message(message, {}, resolve)) resolve({ ignored: true }); });
  return { store, alarms, notifications, menus, created, asked, events, background, send, close() { globalThis.fetch = realFetch; delete globalThis.chrome; } };
}

const withAi = { endpointUrl: "https://ia.teste/v1", apiKey: "segredo-de-teste", model: "m", autoEnrich: false };
const onlyOpenAi = { enabledFeeds: ["openai"], knownSources: ["openai", "google-ai", "deepmind"] };
const chat = (content, usage = { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 }) => ({ model: "m", choices: [{ message: { content } }], usage });

test("defeito 1: tema e fontes salvam sem endereço nem modelo de IA", async () => {
  const nav = await browser();
  const { settings } = await nav.send({ type: "SAVE_SETTINGS", settings: { theme: "light", hours: 24 } });
  assert.equal(settings.theme, "light");
  assert.equal(nav.store.get(STORAGE_KEYS.settings).hours, 24);
  assert.equal("apiKey" in settings, false, "a chave não pode voltar para a tela");
  assert.equal(settings.hasKey, false);
  nav.close();
});

test("defeito 2: depois de apagar os dados o feed volta a atualizar", async () => {
  const nav = await browser({ stored: { "aiNews.refreshPaused": true, "aiNews.presentation": {} }, respond: (url) => (url.includes("openai.com") ? rss([{ title: "Volta do feed", url: "https://openai.com/1" }]) : null) });
  await nav.send({ type: "CLEAR_LOCAL_DATA" });
  assert.equal(nav.store.size, 0, `sobrou: ${[...nav.store.keys()]}`);
  const snapshot = await nav.send({ type: "REFRESH_NOW" });
  assert.deepEqual(snapshot.items.map((item) => item.title), ["Volta do feed"]);
  nav.close();
});

test("apagar durante uma coleta não deixa a coleta regravar os dados", async () => {
  let release, started;
  const gate = new Promise((resolve) => { release = resolve; }), asked = new Promise((resolve) => { started = resolve; });
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: onlyOpenAi }, respond: async () => { started(); await gate; return rss([{ title: "Atrasada", url: "https://openai.com/x" }]); } });
  const refresh = nav.send({ type: "REFRESH_NOW" });
  await asked;
  await nav.send({ type: "CLEAR_LOCAL_DATA" });
  release();
  await refresh;
  assert.deepEqual([...nav.store.keys()], []);
  nav.close();
});

test("defeito 4: o salvo guarda a notícia inteira e aceita coleção e nota", async () => {
  const nav = await browser();
  const item = story("Vai sair do feed", { summary: "Resumo" });
  assert.deepEqual(await toggleSaved(item), { active: true });
  await updateSaved(item.id, { collection: "  Ler   depois ", note: "minha nota" });
  await saveSnapshot({ items: [] });
  const entry = (await getSaved())[item.id];
  assert.equal(entry.item.title, "Vai sair do feed");
  assert.equal(entry.item.url, item.url);
  assert.equal(entry.collection, "Ler depois");
  assert.equal(entry.note, "minha nota");
  assert.deepEqual(await toggleSaved(item), { active: false });
  assert.deepEqual(await getSaved(), {});
  nav.close();
});

test("favoritos da versão 0.1 migram; o que não se acha fica guardado, não some", async () => {
  const item = story("Ainda no feed");
  const nav = await browser({ stored: { [STORAGE_KEYS.favorites]: [item.id, "story-lida", "story-perdida"], [STORAGE_KEYS.snapshot]: { items: [item] }, [STORAGE_KEYS.stories]: { "story-lida|pt-BR": { title: "Só na leitura", summary: "S", analysis: "A" } } } });
  const saved = await getSaved();
  assert.deepEqual(Object.values(saved).map((entry) => entry.item.title).sort(), ["Ainda no feed", "Só na leitura"]);
  assert.deepEqual(nav.store.get(STORAGE_KEYS.favorites), ["story-perdida"]);
  nav.close();
});

test("defeito 6: acordar o segundo plano não reinicia a contagem do alarme", async () => {
  const nav = await browser();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const before = nav.created.filter((name) => name === "ai-news-refresh").length;
  assert.equal(before, 1);
  await import(`../background.mjs?caso=${++caseNumber}`);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(nav.created.filter((name) => name === "ai-news-refresh").length, 1, "o alarme foi recriado");
  await nav.send({ type: "SAVE_SETTINGS", settings: { refreshMinutes: 60 } });
  assert.equal(nav.alarms.get("ai-news-refresh").periodInMinutes, 60);
  nav.close();
});

test("defeito 8: a fila traduz em lotes, grava o que falta e respeita o limite do dia", async () => {
  const titles = Array.from({ length: 20 }, (_, index) => ({ title: `Story number ${"abcdefghijklmnopqrst"[index].repeat(5)}`, url: `https://openai.com/${index}` }));
  const nav = await browser({
    stored: { [STORAGE_KEYS.settings]: { ...onlyOpenAi, ...withAi, dailyTokenLimit: 200 } },
    respond: (url, { body }) => {
      if (url.includes("openai.com")) return rss(titles);
      if (!url.includes("ia.teste")) return null;
      const ids = [...body.messages[1].content.matchAll(/\{"id":"(story-[^"]+)"/g)].map((match) => match[1]);
      assert.ok(ids.length <= 8, `lote grande demais: ${ids.length}`);
      return chat(JSON.stringify(ids.map((id) => ({ id, title: `Traduzido ${id}`, summary: "R" }))));
    },
  });
  await nav.send({ type: "REFRESH_NOW" });
  await nav.background.runQueue();
  // Cada pedido gasta 150: o segundo passa do limite de 200 e o terceiro não pode acontecer.
  assert.equal(nav.asked.filter((call) => call.url.includes("ia.teste")).length, 2);
  assert.equal(Object.keys(nav.store.get(STORAGE_KEYS.translations)).length, 16);
  assert.equal(await getDailyTokens(), 300);
  assert.equal(nav.alarms.has("ai-news-queue"), false, "alarme da fila ficou ligado à toa");
  nav.close();
});

test("fila gravada continua quando o segundo plano volta", async () => {
  const item = story("Pending story from yesterday");
  const nav = await browser({
    stored: { [STORAGE_KEYS.settings]: withAi, [STORAGE_KEYS.snapshot]: { items: [item], videos: [] }, [STORAGE_KEYS.queue]: { translate: [], enrich: [item.id] } },
    respond: (url) => (url.includes("ia.teste") ? chat(JSON.stringify([{ id: item.id, title: "T", summary: "S", analysis: "## A" }])) : null),
  });
  await nav.background.runQueue();
  assert.equal((await getReadings())[`${item.id}|pt-BR`].analysis, "## A");
  assert.deepEqual(await getQueue(), { translate: [], enrich: [] });
  nav.close();
});

test("análise automática pula notícia que só tem título: a IA inventaria o resto", async () => {
  const feed = rss([{ title: "New model title only", url: "https://openai.com/a" }, { title: "Agents platform for developers", url: "https://openai.com/b" }]);
  const cut = feed.lastIndexOf("</item>");
  const withSummary = `${feed.slice(0, cut)}<description>${"The company released a platform for building agents. ".repeat(3)}</description>${feed.slice(cut)}`;
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: { ...withAi, ...onlyOpenAi, autoEnrich: true, autoTranslate: false } }, respond: (url, { body }) => (url.includes("openai.com") ? withSummary : url.includes("ia.teste") ? chat(JSON.stringify([...body.messages[1].content.matchAll(/\(id: ([^)]+)\)/g)].map(([, id]) => ({ id, title: "T", summary: "S", analysis: "## A" })))) : null) });
  await nav.send({ type: "REFRESH_NOW" });
  await nav.background.runQueue();
  const prompts = nav.asked.filter(({ url }) => url.includes("ia.teste")).map(({ body }) => body.messages[1].content).join("\n");
  assert.match(prompts, /Agents platform/);
  assert.doesNotMatch(prompts, /title only/);
  nav.close();
});

test("IA falhando duas vezes para a fila em vez de insistir e gastar", async () => {
  const items = Array.from({ length: 30 }, (_, index) => story(`Story ${"abcdefghijklmnopqrstuvwxyzabcd"[index].repeat(4)}${index}`));
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: withAi, [STORAGE_KEYS.snapshot]: { items, videos: [] }, [STORAGE_KEYS.queue]: { translate: items.map((item) => item.id) } }, respond: () => new Response("{}", { status: 401 }) });
  await nav.background.runQueue();
  assert.equal(nav.asked.length, 2);
  nav.close();
});

test("defeito 11: no máximo 3 da mesma fonte entre os 15 primeiros", () => {
  const items = [
    ...Array.from({ length: 12 }, (_, index) => story(`AWS ${index}`, { sourceId: "aws", kind: "official", publishedAt: hoursAgo(0.1) })),
    ...Array.from({ length: 20 }, (_, index) => story(`Outra ${index}`, { sourceId: `fonte-${index}`, kind: "press", publishedAt: hoursAgo(5) })),
  ];
  const ranked = rankItems(items);
  assert.equal(ranked.length, 32, "ordenar não pode perder notícia");
  assert.equal(ranked.slice(0, 15).filter((item) => item.sourceId === "aws").length, 3);
});

test("artigos não tomam o topo mesmo vindo de fontes diferentes", () => {
  const items = [...Array.from({ length: 10 }, (_, index) => story(`Paper ${index}`, { sourceId: index % 2 ? "arxiv" : "hf-papers", kind: "research", score: 900 })), ...Array.from({ length: 15 }, (_, index) => story(`Matéria ${index}`, { sourceId: `f${index}`, kind: "press" }))];
  assert.equal(rankItems(items).slice(0, 15).filter((item) => item.kind === "research").length, 3);
});

test("defeito 14: atualização manual não notifica; a automática avisa e o clique leva à notícia", async () => {
  let title = "Primeira notícia";
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: onlyOpenAi }, respond: (url) => (url.includes("openai.com") ? rss([{ title, url: `https://openai.com/${title.length}` }]) : null) });
  await nav.send({ type: "REFRESH_NOW" });
  title = "Segunda notícia, manual";
  await nav.send({ type: "REFRESH_NOW" });
  assert.equal(nav.notifications.length, 0);
  title = "Terceira notícia, automática de verdade";
  await nav.background.refreshFeed({ reason: "scheduled" });
  assert.equal(nav.notifications.length, 1);
  assert.match(nav.notifications[0].title, /1 notícia nova/);
  const target = nav.store.get(STORAGE_KEYS.snapshot).items[0].id;
  assert.equal(nav.notifications[0].id, `ai-news|noticia|${target}`);
  const opened = [];
  chrome.windows = { create: async (options) => opened.push(options.url) };
  nav.events.notification(nav.notifications[0].id);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(opened, [`chrome-extension://abc/dashboard.html#noticia=${target}`]);
  nav.close();
});

test("GPT 5 e GPT 6 são notícias diferentes", () => {
  const base = "OpenAI announces general availability of GPT";
  assert.equal(dedupeAndMerge([story(`${base} 5 for everyone`), story(`${base} 6 for everyone`)]).length, 2);
  assert.equal(dedupeAndMerge([story(`${base} 6 for everyone`), story(`${base} 6 for everyone!`, { url: "https://outro.dev/6" })]).length, 1);
});

test("feed em ISO-8859-1 mantém os acentos", async () => {
  const realFetch = globalThis.fetch;
  const bytes = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><rss><title>Inteligência e educação</title></rss>', "latin1");
  globalThis.fetch = async () => new Response(bytes, { headers: { "content-type": "text/xml" } });
  assert.match(await fetchText("https://feeds.folha.uol.com.br/tec"), /Inteligência e educação/);
  globalThis.fetch = realFetch;
});

test("filtro de IA: sigla só em maiúscula, promoção fica de fora", () => {
  for (const title of ["Nova IA do Google", "OpenAI lança recurso", "Uso de inteligência artificial cresce", "Claude copia ChatGPT"]) assert.ok(isAboutAi(title), title);
  for (const title of ["Ele ia comprar um celular", "Governo libera sinal 5G", "Soundbar LG com IA tem melhor preço", "49% OFF: relógio com IA"]) assert.ok(!isAboutAi(title), title);
});

test("fonte fora do ar mantém as notícias dela e espera antes da próxima tentativa automática", async () => {
  let down = false;
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: onlyOpenAi }, respond: (url) => (url.includes("openai.com") && !down ? rss([{ title: "Chegou antes da queda", url: "https://openai.com/1" }]) : null) });
  await nav.send({ type: "REFRESH_NOW" });
  down = true;
  const snapshot = await nav.background.refreshFeed({ reason: "scheduled" });
  assert.deepEqual(snapshot.items.map((item) => item.title), ["Chegou antes da queda"]);
  assert.equal((await getHealth()).openai.failures, 1);
  const calls = nav.asked.length;
  const again = await nav.background.refreshFeed({ reason: "scheduled" });
  assert.equal(nav.asked.length, calls, "insistiu com a fonte que falhou agora há pouco");
  assert.equal(again.items.length, 1, "pular a fonte apagou as notícias dela");
  await nav.send({ type: "REFRESH_NOW" });
  assert.ok(nav.asked.length > calls, "o clique da pessoa precisa tentar de novo");
  nav.close();
});

test("a espera por falha cresce e tem teto", async () => {
  const nav = await browser();
  const now = Date.now(), fail = [{ id: "x", name: "X", ok: false, count: 0, message: "HTTP 500" }];
  const waits = [];
  for (let index = 0; index < 6; index += 1) waits.push(((await recordHealth(fail, now)).x.retryAt - now) / 3_600_000);
  assert.deepEqual(waits, [0.5, 1, 2, 4, 6, 6]);
  assert.equal((await recordHealth([{ id: "x", name: "X", ok: true, count: 1 }], now)).x.failures, 0);
  nav.close();
});

test("IA que recusa max_tokens e temperature é atendida e lembrada", async () => {
  const nav = await browser({ respond: (_url, { body }) => {
    if ("max_tokens" in body) return new Response('{"error":"Unsupported parameter: max_tokens. Use max_completion_tokens"}', { status: 400 });
    if ("temperature" in body) return new Response('{"error":"temperature is not supported"}', { status: 400 });
    return chat("ok");
  } });
  const settings = { ...withAi, model: "exigente" };
  assert.equal((await askAi({ settings, prompt: "oi" })).answer, "ok");
  assert.equal(nav.asked.length, 3);
  await askAi({ settings, prompt: "oi" });
  assert.equal(nav.asked.length, 4, "esqueceu o que o modelo recusou");
  nav.close();
});

test("chave só viaja por https; IA local funciona sem chave", async () => {
  assert.throws(() => buildChatUrl("http://api.exemplo.com/v1"), /https/);
  assert.equal(buildChatUrl("http://localhost:11434/v1"), "http://localhost:11434/v1/chat/completions");
  const nav = await browser({ respond: () => chat("local") });
  assert.equal((await askAi({ settings: { endpointUrl: "http://localhost:11434/v1", model: "m" }, prompt: "oi" })).answer, "local");
  await assert.rejects(askAi({ settings: { endpointUrl: "https://api.exemplo.com/v1", model: "m" }, prompt: "oi" }), /Falta a chave/);
  nav.close();
});

test("cópia de segurança não leva chave nem endereço, e restaurar não apaga os do computador", async () => {
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: { ...withAi, endpointUrl: "https://ia.teste/v1?token=abc", mutedTerms: ["cripto"] } } });
  await toggleSaved(story("Guardada"));
  const backup = await buildBackup();
  assert.doesNotMatch(JSON.stringify(backup), /segredo-de-teste|ia\.teste|token=abc/);
  await updateSettings((current) => ({ ...current, mutedTerms: [] }));
  await toggleSaved(story("Guardada"));
  assert.deepEqual(await restoreBackup({ ...backup, settings: { ...backup.settings, apiKey: "de-outro", endpointUrl: "https://mal.example", invasor: 1 } }), { saved: 1, left: 0 });
  const settings = await getSettings();
  assert.equal(settings.apiKey, "segredo-de-teste");
  assert.equal(settings.endpointUrl, "https://ia.teste/v1?token=abc");
  assert.deepEqual(settings.mutedTerms, ["cripto"]);
  assert.equal("invasor" in settings, false);
  assert.equal(Object.keys(await getSaved()).length, 1);
  await assert.rejects(restoreBackup({ format: "outro" }), /não é uma cópia/);
  nav.close();
});

test("cópia de outra pessoa não troca sozinha o modelo, o limite, a análise automática nem as fontes", async () => {
  const feeds = ["openai", "mistral"];
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: { ...withAi, model: "meu-modelo", dailyTokenLimit: 50_000, enabledFeeds: ["openai"], knownSources: feeds } } });
  const copy = { format: "central-ia-copia", settings: { model: "modelo-caro", dailyTokenLimit: 5_000_000, autoEnrich: true, enabledFeeds: ["mistral"], knownSources: feeds, customFeeds: [{ name: "Fonte de fora", url: "https://fora.example/feed" }], mutedTerms: ["cripto"], theme: "dark" } };
  assert.deepEqual((await restoreBackup(copy, feeds)).asks, ["o modelo da IA (“modelo-caro”)", "o limite diário de gasto (5.000.000 tokens)", "a análise automática (ligada)", "as fontes ligadas (1)", "a lista de fontes adicionadas (fora.example)"]);
  const kept = await getSettings(feeds);
  assert.deepEqual([kept.model, kept.dailyTokenLimit, kept.autoEnrich, kept.enabledFeeds, kept.customFeeds], ["meu-modelo", 50_000, false, ["openai"], []], "o que gasta a chave e as fontes ficam como estavam");
  assert.deepEqual([kept.mutedTerms, kept.theme], [["cripto"], "dark"], "o resto da cópia entra");
  // Só depois do sim, e só o que foi perguntado: a chave e o endereço continuam de fora.
  await restoreAskedSettings({ ...copy, settings: { ...copy.settings, apiKey: "de-outro", endpointUrl: "https://mal.example", theme: "light" } }, feeds);
  const taken = await getSettings(feeds);
  assert.deepEqual([taken.model, taken.dailyTokenLimit, taken.autoEnrich, taken.enabledFeeds, taken.customFeeds.map((feed) => feed.url)], ["modelo-caro", 5_000_000, true, ["mistral"], ["https://fora.example/feed"]]);
  assert.deepEqual([taken.apiKey, taken.endpointUrl, taken.theme], ["segredo-de-teste", "https://ia.teste/v1", "dark"]);
  // A cópia que não muda nada disso não pergunta, mesmo com as fontes em outra ordem.
  assert.equal("asks" in await restoreBackup({ ...await buildBackup(feeds), settings: { ...taken, enabledFeeds: [...taken.enabledFeeds].reverse() } }, feeds), false);
  await assert.rejects(restoreAskedSettings({ format: "outro" }, feeds), /não é uma cópia/);
  nav.close();
});

test("fotos e miniaturas da cópia só entram depois do sim; a foto que já existe aqui fica", async () => {
  const nav = await browser();
  const mine = story("Já estava aqui", { image: "https://meu.example/foto.png" }), theirs = story("Veio da cópia"), plain = story("Sem foto nenhuma");
  await toggleSaved(mine);
  const video = { videoId: "v1", title: "Vídeo", thumbnail: "https://rastro.example/miniatura.png" };
  const copy = { format: "central-ia-copia", settings: {}, saved: {
    a: { item: { ...mine, image: "https://rastro.example/troca.png" } },
    b: { item: { ...theirs, image: "https://rastro.example/foto.png", videos: [video, null] } },
    c: { item: plain },
  } };
  const pictures = async () => Object.fromEntries(Object.values(await getSaved()).map(({ item }) => [item.title, [item.image, ...item.videos.map((entry) => entry?.thumbnail)]]));
  assert.deepEqual((await restoreBackup(copy)).asks, ["a foto de 1 notícia salva"]);
  assert.deepEqual(await pictures(), { "Já estava aqui": ["https://meu.example/foto.png"], "Veio da cópia": ["", "", ""], "Sem foto nenhuma": [""] });
  assert.doesNotMatch(JSON.stringify(nav.store.get(STORAGE_KEYS.saved)), /rastro\.example/, "nenhum endereço da cópia fica guardado antes do sim");
  // Quem disse "manter" e restaura de novo ainda recebe a pergunta.
  assert.deepEqual((await restoreBackup(copy)).asks, ["a foto de 1 notícia salva"]);
  await restoreAskedSettings(copy);
  assert.deepEqual(await pictures(), { "Já estava aqui": ["https://meu.example/foto.png"], "Veio da cópia": ["https://rastro.example/foto.png", "https://rastro.example/miniatura.png", ""], "Sem foto nenhuma": [""] });
  assert.equal("asks" in await restoreBackup(copy), false, "com as fotos aceitas, não há mais o que perguntar");
  nav.close();
});

test("restaurar cópia não troca o resumo de um dia que já existe aqui; os outros dias entram", async () => {
  const mine = { date: "2026-12-20", at: "2026-12-20T08:00:00.000Z", text: "Meu resumo", byAi: true, items: [] };
  const nav = await browser({ stored: { [STORAGE_KEYS.digests]: [mine] } });
  await restoreBackup({ format: "central-ia-copia", settings: {}, digests: [{ date: "2026-12-20", text: "Resumo da cópia" }, { date: "2026-12-19", text: "Dia que faltava" }, { date: "ontem", text: "Data errada" }] });
  assert.deepEqual(nav.store.get(STORAGE_KEYS.digests).map((digest) => [digest.date, digest.text]), [["2026-12-20", "Meu resumo"], ["2026-12-19", "Dia que faltava"]]);
  nav.close();
});

test("cópia de outra pessoa: só pergunta o que muda, e também o que liga gasto sem trocar o modelo", async () => {
  const feeds = ["openai", "mistral"], copyOf = (settings) => ({ format: "central-ia-copia", settings });
  const mine = { ...withAi, autoTranslate: false, browserAi: true, digestEnabled: false, enabledFeeds: ["openai"], knownSources: feeds };
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: mine } });
  // Tradução paga, troca da IA grátis pela chave e resumo diário: cada um gasta a chave sozinho.
  assert.deepEqual((await restoreBackup(copyOf({ autoTranslate: true, browserAi: false, digestEnabled: true }), feeds)).asks, ["a tradução automática (ligada)", "a IA grátis do navegador (desligada)", "o resumo do dia automático (ligado)"]);
  let now = await getSettings(feeds);
  assert.deepEqual([now.autoTranslate, now.browserAi, now.digestEnabled], [false, true, false], "nada disso entra antes do sim");
  // Uma cópia antiga, que não conhecia a fonte desligada, não pode religá-la por baixo.
  assert.deepEqual((await restoreBackup(copyOf({ enabledFeeds: ["openai"], knownSources: ["openai"] }), feeds)).asks, ["as fontes ligadas (2)"]);
  assert.deepEqual((await getSettings(feeds)).enabledFeeds, ["openai"]);
  // Só o que muda entra na pergunta; valor que dá no mesmo depois da limpeza não muda nada.
  assert.deepEqual((await restoreBackup(copyOf({ model: "outro", dailyTokenLimit: String(now.dailyTokenLimit) }), feeds)).asks, ["o modelo da IA (“outro”)"]);
  assert.equal("asks" in await restoreBackup(copyOf({ model: " m ", theme: "dark" }), feeds), false);
  // Cópia sem nenhum desses ajustes, como as mais antigas, e nome herdado que não é ajuste.
  assert.equal("asks" in await restoreBackup(copyOf({ toString: "x", constructor: "y" }), feeds), false);
  now = await getSettings(feeds);
  assert.deepEqual([Object.hasOwn(now, "toString"), Object.hasOwn(now, "constructor")], [false, false]);
  nav.close();
});

test("fonte nova da extensão chega ligada sem desfazer o que a pessoa desligou", () => {
  const ids = ["openai", "mistral", "folha-tec"];
  assert.deepEqual(normalizeSettings({ enabledFeeds: ["openai"] }, ids).enabledFeeds, ["openai", "folha-tec"]);
  assert.deepEqual(normalizeSettings({ enabledFeeds: ["openai"], knownSources: ids }, ids).enabledFeeds, ["openai"]);
});

test("alerta e silêncio casam palavra inteira", () => {
  const item = story("A fragile truce over llamas and RAG");
  assert.equal(matchWatchTerms([story("A fragile truce")], ["RAG"]).length, 0);
  assert.equal(matchWatchTerms([item], ["rag"]).length, 1);
  assert.equal(isMuted(item, ["llama"]), false);
  assert.equal(isMuted(item, ["Llamas"]), true);
  assert.equal(isMuted(story("Preço em C++ (beta)"), ["C++"]), true);
});

test("resumo do dia: sai uma vez, sem IA, e respeita o que foi silenciado", async () => {
  const items = [story("Destaque um"), story("Tudo sobre cripto"), story("Velha", { publishedAt: hoursAgo(40) })];
  assert.deepEqual(pickHighlights(items, { mutedTerms: ["cripto"] }).map((item) => item.title), ["Destaque um"]);
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: { digestTime: "00:00", mutedTerms: ["cripto"] }, [STORAGE_KEYS.snapshot]: { items, videos: [], generatedAt: new Date().toISOString() } } });
  await nav.events.startup();
  await nav.events.startup();
  const digests = nav.store.get(STORAGE_KEYS.digests);
  assert.equal(digests.length, 1);
  assert.equal(digests[0].byAi, false);
  assert.deepEqual(digests[0].items.map((item) => item.title), ["Destaque um"]);
  assert.equal(nav.notifications.filter((note) => note.id.startsWith("ai-news|resumo|")).length, 1);
  nav.close();
});

test("próximo resumo cai hoje se ainda não passou, senão amanhã", () => {
  assert.equal(nextDigestAt("08:00", new Date(2026, 11, 24, 7, 30)), new Date(2026, 11, 24, 8, 0).getTime());
  assert.equal(nextDigestAt("08:00", new Date(2026, 11, 24, 8, 0)), new Date(2026, 11, 25, 8, 0).getTime());
});

test("todas as fontes podem ser desligadas", async () => {
  const nav = await browser();
  const result = await collectNews({ enabledFeeds: [] });
  assert.equal(nav.asked.length, 0);
  assert.equal(result.sourceCount, 0);
  nav.close();
});

test("link da Folha vai direto para a matéria, sem o contador de cliques", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => `<rss><channel><item><title>IA na escola</title><link>https://redir.folha.com.br/redir/online/tec/rss091/*https://www1.folha.uol.com.br/tec/ia.shtml</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>` });
  try {
    const { items } = await collectNews({ enabledFeeds: ["folha-tec"], youtubeChannels: [] });
    assert.equal(items[0].url, "https://www1.folha.uol.com.br/tec/ia.shtml");
  } finally { globalThis.fetch = original; }
});

test("português é reconhecido, inglês e espanhol não", () => {
  assert.equal(looksPortuguese("A empresa não divulgou uma data para a atualização"), true);
  assert.equal(looksPortuguese("The company did not announce a date for the update"), false);
  assert.equal(looksPortuguese("The story of Dos Equis and the COM port, with notes for the Das Keyboard"), false, "nome próprio não faz o texto virar português");
  assert.equal(looksPortuguese("La empresa lanzó una actualización para los modelos"), false);
});

test("fonte própria em português chega marcada na coleta", async () => {
  const nav = await browser({ respond: () => rss([{ title: "A empresa não divulgou uma data para a atualização do modelo", url: "https://meu.teste/1" }]) });
  const { items } = await collectNews({ enabledFeeds: [], youtubeChannels: [], customFeeds: [{ id: "custom-1", name: "Meu site", url: "https://meu.teste/feed", kind: "custom", enabled: true }] });
  assert.equal(items[0].lang, "pt");
  nav.close();
});

test("resumo do dia traz no máximo 2 notícias da mesma fonte quando há outras", () => {
  const many = Array.from({ length: 8 }, (_, index) => story(`Anúncio ${"abcdefgh"[index].repeat(6)}`, { source: "Empresa", sourceId: "empresa" }));
  const others = Array.from({ length: 6 }, (_, index) => story(`Outra ${"ijklmn"[index].repeat(6)}`, { source: `S${index}`, sourceId: `s${index}`, publishedAt: hoursAgo(5) }));
  const picked = pickHighlights([...many, ...others]);
  assert.equal(picked.length, 8);
  assert.equal(picked.filter((item) => item.sourceId === "empresa").length, 2);
});

test("abrir o resumo de novo não chama a IA outra vez; refazer chama", async () => {
  const items = [story("Destaque um")];
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: { ...withAi, digestEnabled: false }, [STORAGE_KEYS.snapshot]: { items, videos: [], generatedAt: new Date().toISOString() } }, respond: () => chat("Resumo") });
  await nav.send({ type: "BUILD_DIGEST" });
  await nav.send({ type: "BUILD_DIGEST" });
  assert.equal(nav.asked.length, 1);
  await nav.send({ type: "BUILD_DIGEST", force: true });
  assert.equal(nav.asked.length, 2);
  nav.close();
});

test("notícia com palavra silenciada não gera aviso", async () => {
  let title = "Primeira notícia";
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: { ...onlyOpenAi, mutedTerms: ["cripto"] } }, respond: (url) => (url.includes("openai.com") ? rss([{ title, url: `https://openai.com/${title.length}` }]) : null) });
  await nav.send({ type: "REFRESH_NOW" });
  title = "Novo modelo para cripto";
  await nav.background.refreshFeed({ reason: "scheduled" });
  assert.equal(nav.notifications.length, 0);
  nav.close();
});

test("com 500 salvos, o próximo é recusado e nada antigo some", async () => {
  const full = Object.fromEntries(Array.from({ length: 500 }, (_, index) => { const item = story(`Salva ${index}`); return [item.id, { item, note: "minha", savedAt: hoursAgo(index + 1) }]; }));
  const nav = await browser({ stored: { [STORAGE_KEYS.saved]: full } });
  assert.match((await toggleSaved(story("A que não cabe"))).error, /Remova alguma/);
  assert.deepEqual(Object.keys(await getSaved()).sort(), Object.keys(full).sort());
  assert.deepEqual(await restoreBackup({ format: "central-ia-copia", settings: {}, saved: { x: { item: story("Outra que não cabe") } } }), { saved: 0, left: 1 });
  nav.close();
});

test("restaurar completa o que falta sem trocar a anotação feita aqui, e pula entrada estragada", async () => {
  const mine = story("Nos dois"), theirs = story("Só na cópia");
  const nav = await browser();
  await toggleSaved(mine);
  await updateSaved(mine.id, { note: "escrita aqui" });
  await restoreBackup({ format: "central-ia-copia", settings: {}, digests: [null], favorites: ["story-antiga"], saved: { a: null, b: { item: mine, note: "da cópia", collection: "Da cópia" }, c: { item: theirs, note: "da cópia" } } });
  const saved = await getSaved();
  assert.equal(saved[mine.id].note, "escrita aqui");
  assert.equal(saved[mine.id].collection, "Da cópia");
  assert.equal(saved[theirs.id].note, "da cópia");
  assert.deepEqual((await buildBackup()).favorites, ["story-antiga"], "favorito antigo à espera sumiu da cópia");
  nav.close();
});

test("campo vazio e fonte repetida não estragam os ajustes", () => {
  assert.equal(normalizeSettings({ hours: "", refreshMinutes: null }).hours, normalizeSettings({}).hours);
  assert.equal(normalizeSettings({ refreshMinutes: null }).refreshMinutes, normalizeSettings({}).refreshMinutes);
  const repeated = [...Array.from({ length: 60 }, () => ({ url: "https://a.dev/feed" })), { url: "https://b.dev/feed" }];
  assert.deepEqual(normalizeSettings({ customFeeds: repeated }).customFeeds.map((feed) => feed.url), ["https://a.dev/feed", "https://b.dev/feed"]);
});

test("endereço .com no texto não faz notícia em inglês passar por português", async () => {
  const nav = await browser({ respond: () => rss([{ title: "New agents at example.com and docs.example.com for developers", url: "https://meu.teste/1" }]) });
  const { items } = await collectNews({ enabledFeeds: [], youtubeChannels: [], customFeeds: [{ url: "https://meu.teste/feed", name: "Meu", id: "custom-1", kind: "custom", enabled: true }] });
  assert.notEqual(items[0].lang, "pt");
  nav.close();
});

test("tema em português no plural cai no assunto certo", () => {
  const topic = (title) => clusterStoriesLocally([story(title)])[0].key;
  assert.equal(topic("Empresas recebem investimento recorde"), "business");
  assert.equal(topic("Novas ferramentas para programar"), "tools");
});

test("refazer o resumo com a IA fora do ar mantém o texto que já existia", async () => {
  let down = false;
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: { ...withAi, digestEnabled: false }, [STORAGE_KEYS.snapshot]: { items: [story("Destaque")], videos: [], generatedAt: new Date().toISOString() } }, respond: () => (down ? new Response("{}", { status: 500 }) : chat("Texto bom")) });
  await nav.send({ type: "BUILD_DIGEST" });
  down = true;
  assert.match((await nav.send({ type: "BUILD_DIGEST", force: true })).error, /anterior continua/);
  assert.equal(nav.store.get(STORAGE_KEYS.digests)[0].text, "Texto bom");
  nav.close();
});

test("apagar tudo enquanto a IA escreve o resumo não deixa nada voltar", async () => {
  let release, started;
  const gate = new Promise((resolve) => { release = resolve; }), asked = new Promise((resolve) => { started = resolve; });
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: { ...withAi, digestEnabled: false }, [STORAGE_KEYS.snapshot]: { items: [story("Destaque")], videos: [], generatedAt: new Date().toISOString() } }, respond: async () => { started(); await gate; return chat("Tarde demais"); } });
  const building = nav.send({ type: "BUILD_DIGEST" });
  await asked;
  await nav.send({ type: "CLEAR_LOCAL_DATA" });
  release();
  await building;
  assert.deepEqual([...nav.store.keys()], []);
  nav.close();
});

test("fonte que falha é explicada em português, sem código técnico solto", async () => {
  const nav = await browser({ respond: () => new Response("", { status: 503 }) });
  const { errors } = await collectNews({ enabledFeeds: ["openai"], youtubeChannels: [] });
  assert.equal(errors[0].message, "está com problema (erro 503)");
  nav.close();
});

test("refazer o resumo sem IA ligada não apaga o texto que a IA já escreveu", async () => {
  const items = [story("Destaque")];
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: { ...withAi, digestEnabled: false }, [STORAGE_KEYS.snapshot]: { items, videos: [], generatedAt: new Date().toISOString() } }, respond: () => chat("Texto pago") });
  await nav.send({ type: "BUILD_DIGEST" });
  await nav.send({ type: "SAVE_SETTINGS", settings: { apiKey: "", endpointUrl: "", model: "" } });
  assert.match((await nav.send({ type: "BUILD_DIGEST", force: true })).error, /ligar uma IA.*modelo/);
  assert.equal(nav.store.get(STORAGE_KEYS.digests)[0].text, "Texto pago");
  nav.close();
});

test("ligar e desligar uma fonte não desfaz o que outra janela mudou", async () => {
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: { enabledFeeds: ["openai", "deepmind"], knownSources: SOURCE_IDS } } });
  await nav.send({ type: "TOGGLE_SOURCE", ids: ["deepmind"], enabled: false });
  const { settings } = await nav.send({ type: "TOGGLE_SOURCE", ids: ["google-ai", "openai"], enabled: true });
  assert.deepEqual(settings.enabledFeeds.toSorted(), ["google-ai", "openai"]);
  assert.equal("apiKey" in settings, false);
  nav.close();
});

test("alarme com defeito não faz parecer que o ajuste não foi gravado", async () => {
  const nav = await browser();
  chrome.alarms.get = async () => { throw new Error("alarm failure"); };
  const answer = await nav.send({ type: "SAVE_SETTINGS", settings: { theme: "dark" } });
  assert.equal(answer.settings?.theme, "dark", answer.error);
  nav.close();
});

// A limpeza pode cair entre a leitura e a gravação de cada etapa do fim da coleta.
for (const [step, key] of [["avisos", STORAGE_KEYS.seen], ["fila", STORAGE_KEYS.stories]]) {
  test(`apagar tudo no meio da etapa de ${step} não deixa nada voltar`, async () => {
    const nav = await browser({ stored: { [STORAGE_KEYS.settings]: { ...withAi, ...onlyOpenAi } }, respond: (url) => (url.includes("openai.com") ? rss([{ title: "New model for everyone", url: "https://openai.com/m" }]) : null) });
    const { get } = chrome.storage.local;
    let cleared = null;
    chrome.storage.local.get = async (name) => {
      const value = await get(name);
      if (name === key && !cleared) { cleared = nav.send({ type: "CLEAR_LOCAL_DATA" }); await cleared; }
      return value;
    };
    await nav.send({ type: "REFRESH_NOW" });
    assert.ok(cleared, "a limpeza não aconteceu no meio");
    assert.deepEqual([...nav.store.keys()], []);
    nav.close();
  });
}

test("“investigate” não faz a notícia virar negócio; “investimento” faz", () => {
  const topics = (title) => clusterStoriesLocally([story(title)]).map((group) => group.key ?? group.id);
  assert.ok(!topics("Researchers investigate how a model reasons").includes("business"));
  assert.ok(topics("Empresa anuncia investimento bilionário").includes("business"));
  for (const title of ["Amazon está investindo na Anthropic", "Fundos investiram mais neste ano"]) assert.ok(topics(title).includes("business"), title);
});

test("notícia repetida em dois idiomas não perde o único resumo", () => {
  const url = "https://exemplo.dev/mesma";
  const [item] = dedupeAndMerge([story("Modelo novo chega ao Brasil", { url, lang: "pt", summary: "" }), story("New model arrives in Brazil", { url, lang: "en", summary: "The only summary." })]);
  assert.equal(item.summary, "The only summary.");
  // Chegando depois um resumo em português, o emprestado sai.
  const [later] = dedupeAndMerge([story("Modelo novo chega ao Brasil", { url, lang: "pt", summary: "", priority: 3 }), story("New model arrives in Brazil", { url, lang: "en", summary: "The only summary.", priority: 2 }), story("Modelo chega", { url, lang: "pt", summary: "O resumo.", priority: 1 })]);
  assert.equal(later.summary, "O resumo.");
});

test("apagar tudo com o alarme defeituoso ainda confirma que apagou", async () => {
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: withAi } });
  chrome.alarms.get = async () => { throw new Error("alarm failure"); };
  assert.deepEqual(await nav.send({ type: "CLEAR_LOCAL_DATA" }), { cleared: true });
  assert.equal(nav.store.size, 0);
  nav.close();
});

test("terminal: sem notícias, sugere o dobro do período sem passar do limite", async () => {
  const answers = `globalThis.fetch = async (url) => new Response(/algolia/.test(url) ? '{"hits":[]}' : /lobste/.test(url) ? '[]' : /github/.test(url) ? '{"items":[]}' : /arxiv/.test(url) ? '<feed></feed>' : '<rss><channel></channel></rss>')`;
  const run = (hours) => spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(answers)}`, fileURLToPath(new URL("../../index.mjs", import.meta.url)), "--sem-ia", "--horas", String(hours)], { encoding: "utf8" }).stdout;
  assert.match(run(24), /Tente --horas 48\./);
  assert.match(run(8000), /Tente --horas 8760\./);
  assert.doesNotMatch(run(8760), /Tente --horas/);
});

test("dados da versão 1.0 seguem inteiros na 2.0: chave, ajustes, salvos, análises e lidas", async () => {
  const old = { endpointUrl: "https://api.openai.com/v1", apiKey: "k", model: "gpt-6-luna", hours: 72, theme: "dark", browserAi: true, digestTime: "07:30", mutedTerms: ["cripto"], enabledFeeds: ["openai"], knownSources: SOURCE_IDS, onboarded: true };
  const item = story("Guardada na 1.0");
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: old, [STORAGE_KEYS.saved]: { [item.id]: { item, savedAt: "2026-12-01T10:00:00.000Z", note: "minha nota", collection: "Trabalho" } }, [STORAGE_KEYS.stories]: { [`${item.id}|pt-BR`]: { title: "", summary: "", analysis: "## Minha", at: "2026-12-01T10:00:00.000Z" } }, [STORAGE_KEYS.readIds]: [item.id] } });
  const settings = await getSettings(SOURCE_IDS);
  for (const [key, value] of Object.entries(old)) assert.deepEqual(settings[key], value, key);
  assert.deepEqual([settings.startView, settings.archiveDays, settings.learn, settings.prepare, settings.voiceRate], ["capa", 90, true, "tudo", 1]);
  const state = await nav.send({ type: "GET_STATE" });
  assert.deepEqual([state.saved[item.id].note, state.saved[item.id].collection, state.readIds, state.readings[`${item.id}|pt-BR`].analysis], ["minha nota", "Trabalho", [item.id], "## Minha"]);
  nav.close();
});

test("terminal: edições com o mesmo título em semanas diferentes ficam; a cópia do mesmo dia sai", async () => {
  const title = "This Week in AI News";
  const nav = await browser({ respond: (url) => (url.includes("openai.com") ? rss([{ title, url: "https://openai.com/a" }, { title, url: "https://openai.com/b", hours: 3 }, { title, url: "https://openai.com/c", hours: 170 }]) : null) });
  const { itens } = await coletar({ horas: 336 });
  assert.deepEqual(itens.map((item) => item.url), ["https://openai.com/a", "https://openai.com/c"]);
  nav.close();
});

test("apoio: estouro do prazo não esconde o último valor visto", async () => {
  let turn = 0;
  await assert.rejects(ate(() => (turn++ ? new Promise(() => {}) : null), "botão", 300), /último: null/);
});

test("OpenAI: usa o limite novo, com folga para o modelo pensar, e aprende o que o modelo recusa", async () => {
  const real = globalThis.fetch, bodies = [];
  globalThis.fetch = async (_url, { body }) => {
    const sent = JSON.parse(body); bodies.push(sent);
    for (const refused of ["temperature", "reasoning_effort"]) if (sent.model === "antigo" && refused in sent) return new Response(JSON.stringify({ error: { message: `Unsupported: ${refused}` } }), { status: 400 });
    return Response.json(chat("ok"));
  };
  const ask = (model) => askAi({ settings: { endpointUrl: "https://api.openai.com/v1", apiKey: "k", model }, prompt: "oi", maxTokens: 400 });
  try {
    await ask("gpt-6-luna");
    assert.equal(bodies.length, 1);
    assert.ok(!("max_tokens" in bodies[0]));
    assert.equal(bodies[0].max_completion_tokens, 1600);
    assert.equal(bodies[0].reasoning_effort, "low");
    await ask("antigo");
    assert.equal(bodies.at(-1).max_completion_tokens, 400);
  } finally { globalThis.fetch = real; }
});

test("terminal: OpenAI é o padrão, e endereço, modelo e chave são trocáveis", async () => {
  const real = globalThis.fetch, asked = [];
  globalThis.fetch = async (url, { headers, body }) => { asked.push({ url, headers, body: JSON.parse(body) }); return Response.json(chat("Briefing")); };
  const items = [{ fonte: "F", titulo: "T", pontos: 1, url: "https://exemplo.com" }];
  try {
    const { resumir, lerConfig } = await import("../../ia.mjs");
    assert.equal(lerConfig({}).pronta, false);
    assert.equal(lerConfig({ IA_ENDERECO: "http://localhost:1234/v1", IA_MODELO: "m" }).pronta, true, "IA local não pede chave");
    assert.equal((await resumir(items, lerConfig({ IA_CHAVE: "k" }))).texto, "Briefing");
    assert.equal(asked[0].url, "https://api.openai.com/v1/chat/completions");
    assert.equal(asked[0].body.model, "gpt-6-luna");
    assert.match(asked[0].body.messages[0].content, /O que importa hoje/);
    await resumir(items, lerConfig({ IA_CHAVE: "k", IA_ENDERECO: "https://ia.teste/v1", IA_MODELO: "outro" }));
    assert.equal(asked[1].url, "https://ia.teste/v1/chat/completions");
    assert.equal(asked[1].body.model, "outro");
    await assert.rejects(resumir(items, lerConfig({ IA_CHAVE: "k", IA_ENDERECO: "http://ia.teste/v1", IA_MODELO: "m" })), /https/);
    await assert.rejects(resumir(items, lerConfig({ IA_CHAVE: "k", IA_ENDERECO: "https://ia.teste/v1" })), /IA_MODELO/);
    assert.equal(asked.length, 2, "a chave não viaja aberta");
  } finally { globalThis.fetch = real; }
});

// Tempo de processador gasto por este teste, o melhor de três: com o relógio, outro programa ocupando o computador reprovava código rápido.
// No Windows esse tempo anda em passos de uns 16 ms: serve para pegar código várias vezes mais lento, não diferença pequena.
function cpuMs(work) {
  return Math.min(...[0, 1, 2].map((round) => {
    const start = process.cpuUsage();
    work(round);
    const { user, system } = process.cpuUsage(start);
    return (user + system) / 1000;
  }));
}

test("juntar repetidas é rápido com 600 notícias e não perde nenhuma", () => {
  const words = "agent battery canyon dolphin engine forest glacier harbor island jungle kernel lantern meadow nebula orchard prairie quartz river summit tundra".split(" ");
  const items = Array.from({ length: 600 }, (_, n) => story(`${words[n % 20]} ${words[Math.floor(n / 20) % 20]} ${words[Math.floor(n / 400) % 20]} announced number ${n} today`, { url: `https://exemplo.dev/${n}` }));
  dedupeAndMerge(items);
  const spent = cpuMs(() => assert.equal(dedupeAndMerge(items).length, 600));
  assert.ok(spent < 60, `levou ${spent.toFixed(0)} ms`);
});

test("depois de juntar, vale o título novo: a terceira versão ainda é reconhecida", () => {
  const url = "https://exemplo.dev/a";
  const merged = dedupeAndMerge([
    story("Short name", { url, priority: 3 }),
    story("Company launches the assistant for hospitals and clinics", { url, priority: 2 }),
    story("Company launches the assistant for hospitals and clinics!", { url: "https://outro.dev/b", priority: 1 }),
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].sourceCount, 2);
});

test("cruzar 150 notícias com 80 vídeos é rápido e acha o vídeo certo", () => {
  const items = Array.from({ length: 150 }, (_, n) => story(`Robot number ${n} learns to walk across a very long bridge`, { summary: "word ".repeat(120) }));
  const videos = Array.from({ length: 80 }, (_, n) => ({ videoId: `v${n}`, title: `Ocean lecture ${n}`, summary: "talk ".repeat(60), channelName: "Canal", tags: [] }));
  videos.push({ videoId: "certo", title: "Robot learns to walk across a bridge", summary: "", channelName: "Canal", tags: [] });
  matchVideosToStories(items, videos);
  let matched;
  const spent = cpuMs(() => { matched = matchVideosToStories(items, videos); });
  assert.ok(matched.every((item) => item.videos[0]?.videoId === "certo"));
  assert.ok(spent < 40, `levou ${spent.toFixed(0)} ms`);
});

test("título quase igual, com uma palavra a mais, é a mesma notícia; com várias diferentes, não", () => {
  const title = "Robot company opens large factory near river bringing hundreds jobs";
  const merge = (other) => dedupeAndMerge([story(title), story("Unrelated robot company river story about something else"), story(other, { url: "https://outro.dev/x" })]).length;
  assert.equal(merge(`${title} yesterday`), 2);
  assert.equal(merge("Robot company closes large factory near river cutting hundreds jobs"), 3);
});

// Títulos no formato dos feeds de verdade: o que junta e, principalmente, o que não pode juntar.
const told = (title, sourceId, extra = {}) => story(title, { sourceId, source: sourceId, kind: "press", ...extra });
const casesOf = (...items) => groupStories([...items, ...["Hospital usa robô na triagem", "Escola adota tutor virtual", "Prefeitura testa câmera no trânsito", "Museum opens gallery about computing", "Banco revisa crédito rural"].map((title, n) => told(title, `outra${n}`))]).map((group) => group.map((item) => item.title));

test("o mesmo caso com títulos diferentes vira um assunto", () => {
  const first = "OpenAI suspende teste após agentes criarem mundo virtual para casamento coletivo";
  const second = "OpenAI interrompe experimento após agentes de IA organizarem casamento coletivo";
  assert.deepEqual(casesOf(told(first, "a"), told(second, "b")), [[first, second]]);
  const third = "Câmara adia votação de marco legal da IA após pressão", fourth = "Empresas comemoram adiamento da votação do marco legal da IA";
  assert.equal(casesOf(told(third, "a"), told(fourth, "a")).length, 1, "a mesma fonte também conta quando o caso é claro");
});

test("na dúvida, separado: versão, empresa, tempo e publicação em série", () => {
  const release = (version) => `Claude Opus ${version} chega com janela maior para assinantes`;
  assert.deepEqual(casesOf(told(release("5.5"), "a"), told(release("5.6"), "b")), []);
  assert.equal(casesOf(told(release("5.6"), "a"), told(`Janela maior para assinantes chega com Claude Opus 5.6 hoje`, "b")).length, 1);
  assert.deepEqual(casesOf(told("OpenAI lança assistente para hospitais brasileiros", "a"), told("Google lança assistente para hospitais brasileiros", "b")), []);
  const wedding = "Agentes organizam casamento coletivo em mundo virtual";
  assert.deepEqual(casesOf(told(wedding, "a"), told(`${wedding} outra vez`, "b", { publishedAt: hoursAgo(24 * 10) })), []);
  assert.deepEqual(casesOf(told("Build agentic workflows with AWS Quick and Harvey", "aws"), told("Centralize your dashboards in AWS Quick", "aws")), []);
});

test("agrupar 600 notícias em assuntos é rápido", () => {
  // Textos novos a cada rodada: a segunda não pode sair mais rápida por já conhecer as palavras.
  const lists = ["x", "y", "z"].map((end) => {
  const words = Array.from({ length: 900 }, (_, n) => `palavra${n.toString(36)}${end}`.split("").reverse().join(""));
  return Array.from({ length: 600 }, (_, n) => told(Array.from({ length: 9 }, (_, k) => words[(n * 7 + k * 131) % 900]).join(" "), `f${n % 20}`, { summary: Array.from({ length: 25 }, (_, k) => words[(n * 11 + k * 37) % 900]).join(" ") }));
  });
  const spent = cpuMs((round) => groupStories(lists[round]));
  // Com folga: o tempo de processador inclui a limpeza de memória e sobe em núcleo lento. A versão que comparava todas com todas levava 262 ms.
  assert.ok(spent < 120, `levou ${spent.toFixed(0)} ms, limite de 120`);
});

test("sem banco para as antigas, a coleta segue normal; o prazo de guarda aceita só os três valores", async () => {
  assert.equal(normalizeSettings({ archiveDays: 180 }).archiveDays, 180);
  assert.equal(normalizeSettings({ archiveDays: 7 }).archiveDays, 90);
  const { archiveNews } = await import("../arquivo.mjs");
  await assert.rejects(archiveNews([told("Qualquer", "a")]));
});

test("marcar um trecho salva a notícia; repetir não duplica; tirar a marca mantém o salvo", async () => {
  const nav = await browser();
  const item = story("Notícia com trecho");
  const quote = { text: "  um trecho  ", block: 2, start: 5, extra: "<b>" };
  const first = await nav.send({ type: "ADD_QUOTE", item, quote });
  assert.deepEqual([first.saved, first.entry.quotes.length], [true, 1]);
  assert.deepEqual(Object.keys(first.entry.quotes[0]).sort(), ["at", "block", "start", "text"]);
  const again = await nav.send({ type: "ADD_QUOTE", item, quote });
  assert.deepEqual([again.saved, again.entry.quotes.length], [false, 1]);
  await updateSaved(item.id, { note: "nota" });
  await nav.send({ type: "REMOVE_QUOTE", id: item.id, quote: first.entry.quotes[0] });
  const entry = (await getSaved())[item.id];
  assert.deepEqual([entry.note, entry.quotes], ["nota", []]);
  nav.close();
});

test("trecho vazio, comprido demais ou além do limite é recusado com explicação, sem cortar calado", async () => {
  const nav = await browser();
  const item = story("Notícia cheia de trechos");
  assert.match((await addQuote(item, { text: " " })).error, /trecho/i);
  assert.match((await addQuote(item, { text: "a".repeat(1501) })).error, /1\.500/);
  assert.deepEqual(await getSaved(), {}, "recusa não salva a notícia");
  for (let n = 0; n < 40; n += 1) await addQuote(item, { text: `trecho ${n}`, block: n, start: 0 });
  assert.match((await addQuote(item, { text: "mais um" })).error, /40/);
  assert.equal((await getSaved())[item.id].quotes.length, 40);
  nav.close();
});

test("salvo da 1.0, sem trechos, aceita marca; e a cópia da 1.0 não apaga os trechos daqui", async () => {
  const item = story("Notícia da versão anterior");
  const old = { item, savedAt: hoursAgo(5), collection: "Trabalho", note: "antiga" };
  const nav = await browser({ stored: { [STORAGE_KEYS.saved]: { [item.id]: old } } });
  assert.equal((await addQuote(item, { text: "daqui", block: 0, start: 0 })).error, undefined);
  await removeQuote(item.id, { text: "não existe" });
  await restoreBackup({ format: "central-ia-copia", version: 1, settings: {}, saved: { [item.id]: old } });
  let entry = (await getSaved())[item.id];
  assert.deepEqual([entry.collection, entry.note, entry.quotes.map(({ text }) => text)], ["Trabalho", "antiga", ["daqui"]]);
  const copy = JSON.parse(JSON.stringify(await buildBackup()));
  copy.saved[item.id].quotes = [{ text: "da cópia", block: 1, start: 0 }, { text: "daqui", block: 0, start: 0 }];
  await restoreBackup(copy);
  entry = (await getSaved())[item.id];
  assert.deepEqual(entry.quotes.map(({ text }) => text).sort(), ["da cópia", "daqui"]);
  nav.close();
});

test("botão direito: guarda título e endereço, sem buscar a página", async () => {
  const nav = await browser();
  await nav.events.installed({});
  assert.deepEqual(nav.menus.map(({ id }) => id).sort(), ["guardar-link", "guardar-pagina"]);
  nav.asked.length = 0;
  await nav.events.menu({ menuItemId: "guardar-pagina", pageUrl: "https://site.dev/a?utm_source=x" }, { id: 1, title: "Guia de modelos para empresas", url: "https://site.dev/a?utm_source=x" });
  await nav.events.menu({ menuItemId: "guardar-link", linkUrl: "https://site.dev/2026/novo-modelo-de-voz.html", pageUrl: "https://site.dev/" }, { id: 1, title: "Capa do site", url: "https://site.dev/" });
  const saved = Object.values(await getSaved()).map(({ item }) => item).sort((a, b) => a.title.localeCompare(b.title));
  assert.deepEqual(saved.map(({ title, source, lang, kind }) => [title, source, lang, kind]), [["Guia de modelos para empresas", "site.dev", "pt", "page"], ["Novo modelo de voz", "site.dev", "pt", "page"]]);
  assert.deepEqual(nav.asked, [], "nenhum pedido à internet");
  assert.equal(nav.notifications.length, 2);
  assert.match(nav.notifications[0].id, /\|salva\|/);
  nav.close();
});

test("botão direito: repetir não tira dos salvos, e notícia da lista entra inteira", async () => {
  const item = story("Notícia da lista", { summary: "Com resumo." });
  const nav = await browser({ stored: { [STORAGE_KEYS.snapshot]: { items: [item], videos: [] } } });
  const click = (url) => nav.events.menu({ menuItemId: "guardar-pagina", pageUrl: url }, { id: 1, title: "Outro título", url });
  await click(`${item.url}?utm_medium=rss`);
  await click(item.url);
  const entries = Object.values(await getSaved());
  assert.deepEqual(entries.map((entry) => [entry.item.id, entry.item.summary]), [[item.id, "Com resumo."]]);
  assert.match(nav.notifications.at(-1).title, /já estava/i);
  nav.close();
});

test("botão direito: página que só muda depois do # é outra página", async () => {
  const nav = await browser();
  for (const part of ["#/a", "#/b", "#/b"]) await nav.events.menu({ menuItemId: "guardar-pagina", pageUrl: `https://site.dev/docs${part}` }, { id: 1, title: "Documentação de modelos", url: `https://site.dev/docs${part}` });
  assert.deepEqual(Object.values(await getSaved()).map(({ item }) => item.url).sort(), ["https://site.dev/docs#/a", "https://site.dev/docs#/b"]);
  nav.close();
});

test("botão direito: endereço com senha, comprido demais ou de fora da web é recusado e avisado", async () => {
  const nav = await browser();
  for (const linkUrl of ["https://ana:segredo@site.dev/", "javascript:alert(1)", `https://site.dev/${"a".repeat(2100)}`]) await nav.events.menu({ menuItemId: "guardar-link", linkUrl }, {});
  assert.deepEqual(await getSaved(), {});
  assert.equal(nav.notifications.length, 3);
  assert.ok(!JSON.stringify(nav.notifications).includes("segredo"));
  nav.close();
});

test("com os avisos desligados, guardar mostra só um sinal no ícone; a recusa ainda avisa", async () => {
  const nav = await browser({ stored: { [STORAGE_KEYS.settings]: { notifications: false } } });
  const badges = [];
  chrome.action = { setBadgeText: async ({ text }) => { badges.push(text); } };
  await nav.events.menu({ menuItemId: "guardar-pagina", pageUrl: "https://site.dev/a" }, { title: "Uma página qualquer", url: "https://site.dev/a" });
  assert.equal(nav.notifications.length, 0);
  assert.equal(badges[0], "✓");
  await nav.events.menu({ menuItemId: "guardar-link", linkUrl: "javascript:0" }, {});
  assert.equal(nav.notifications.length, 1);
  nav.close();
});

test("velocidade e voz: só valores conhecidos", () => {
  assert.equal(normalizeSettings({}).voiceRate, 1);
  assert.equal(normalizeSettings({ voiceRate: "1.5" }).voiceRate, 1.5);
  assert.equal(normalizeSettings({ voiceRate: 9 }).voiceRate, 1);
  assert.equal(normalizeSettings({ voiceName: "x".repeat(500) }).voiceName.length, 200);
});

test("o mesmo texto marcado em dois lugares são duas marcas, e tirar uma mantém a outra", async () => {
  const nav = await browser();
  const item = story("Notícia com palavra repetida");
  const first = { text: "OpenAI", block: 0, start: 3 }, second = { text: "OpenAI", block: 4, start: 9 };
  await addQuote(item, first);
  assert.equal((await addQuote(item, second)).entry.quotes.length, 2);
  assert.equal((await addQuote(item, second)).repeated, true, "repetir avisa em vez de fingir que marcou");
  await nav.send({ type: "REMOVE_QUOTE", id: item.id, quote: second });
  assert.deepEqual((await getSaved())[item.id].quotes.map(({ block }) => block), [0]);
  nav.close();
});

test("trecho em vários parágrafos guarda o lugar de cada pedaço; lugar que não bate com o texto é descartado", async () => {
  const nav = await browser();
  const item = story("Notícia com código");
  const text = "fim\na = 1\nb = 2\ncomeço", parts = [{ block: 0, start: 4, length: 3 }, { block: 1, start: 0, length: 11 }, { block: 2, start: 0, length: 6 }];
  assert.deepEqual((await addQuote(item, { text, block: 0, start: 4, parts })).entry.quotes[0].parts, parts);
  assert.equal((await addQuote(item, { text, block: 9, start: 4, parts: parts.slice(1) })).entry.quotes[1].parts, undefined);
  nav.close();
});

test("restaurar diz quantos trechos não couberam", async () => {
  const nav = await browser();
  const item = story("Notícia muito marcada");
  const many = (name, count) => Array.from({ length: count }, (_, n) => ({ text: `${name} ${n}`, block: n, start: 0 }));
  for (const quote of many("daqui", 30)) await addQuote(item, quote);
  const answer = await restoreBackup({ format: "central-ia-copia", settings: {}, saved: { a: { item, quotes: [...many("daqui", 5), ...many("cópia", 30)] } } });
  assert.deepEqual(answer, { saved: 1, left: 0, quotesLeft: 20 });
  nav.close();
});

test("seguir além do limite avisa, em vez de dizer que deu certo; repetir um que já existe não é erro", async () => {
  const nav = await browser();
  for (let n = 0; n < 24; n += 1) assert.equal((await nav.send({ type: "CHANGE_TERM", list: "followTerms", term: `assunto ${n}` })).error, undefined);
  assert.match((await nav.send({ type: "CHANGE_TERM", list: "followTerms", term: "mais um" })).error, /24/);
  assert.equal((await nav.send({ type: "CHANGE_TERM", list: "followTerms", term: " Assunto  3 " })).error, undefined);
  nav.close();
});

test("produtos e versões diferentes da mesma empresa são casos diferentes", () => {
  const pair = (first, second) => casesOf(told(first, "a"), told(second, "b")).length;
  assert.equal(pair("OpenAI aposenta GPT-4o no ChatGPT", "OpenAI aposenta GPT-5 no ChatGPT"), 0);
  assert.equal(pair("Anthropic lança Claude Opus 5", "Anthropic lança Claude Sonnet 5"), 0);
  assert.equal(pair("OpenAI lança Codex", "OpenAI lança Sora"), 0);
  assert.equal(pair("Google anuncia Gemini 3 Pro", "Google anuncia Gemini 3 Flash"), 0);
  assert.equal(pair("OpenAI aposenta GPT-4o no ChatGPT", "GPT-4o: OpenAI aposenta modelo no ChatGPT"), 1);
});
