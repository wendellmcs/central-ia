import test from "node:test";
import assert from "node:assert/strict";
import {
  canonicalUrl, normalizeTitle, dedupeAndMerge, buildChatUrl,
  parseAiResponse, createNewsPrompt, makeItemForTest, stripMarkup,
  createTranslationPrompt,
  sanitizeVideoId, extractYoutubeVideoId, extractYoutubeIds,
  discoverFeedLink, extractYoutubeChannelFeed,
  matchVideosToStories, recommendVideos,
  createReadingPrompt, parseReadings,
} from "../sources.mjs";
import {
  estimateCost, estimatePeriodCost, normalizeSettings, saveSnapshot, recordUsage, getUsage,
  getTranslations, saveTranslations,
  normalizeCustomFeeds, normalizeWatchTerms, diffNewIds, getSeenIds, markSeen, getReadings, saveReading,
  recordWeekEntries, getWeekLog, localDateKey, updateSettings, clearLocalData,
  getReadIds, markRead,
} from "../storage.mjs";
import { parseMarkdown, safeMarkdownUrl } from "../markdown.mjs";

test("canonicaliza URLs de campanha sem perder a matéria", () => {
  assert.equal(canonicalUrl("https://Example.com/news/?utm_source=x#section"), "https://example.com/news");
  assert.equal(canonicalUrl("https://example.com/news?si=abc&keep=1&ref_src=feed"), "https://example.com/news?keep=1");
  assert.equal(canonicalUrl("javascript:alert(1)"), "");
});

test("normaliza títulos equivalentes", () => {
  assert.equal(normalizeTitle("Announcing: Nova Model (updated!)"), "nova model");
});

test("consolida ocorrências da mesma notícia e preserva fontes", () => {
  const items = [
    makeItemForTest({ title: "Open weights for agents", url: "https://lab.example/a?utm_source=x", source: "Lab", summary: "Detalhe técnico." }),
    makeItemForTest({ title: "Open weights for agents", url: "https://press.example/story", source: "Press", summary: "Contexto editorial." }),
  ];
  const [merged] = dedupeAndMerge(items);
  assert.equal(merged.sourceCount, 2);
  assert.match(merged.summary, /Detalhe técnico/);
  assert.match(merged.summary, /Contexto editorial/);
  assert.equal(merged.sources.length, 2);
});

test("não deixa uma lista vazia virar resultado falso", () => {
  assert.deepEqual(dedupeAndMerge([]), []);
});

test("resolve endpoint base ou endpoint completo", () => {
  assert.equal(buildChatUrl("https://api.example/v1"), "https://api.example/v1/chat/completions");
  assert.equal(buildChatUrl("https://api.example/v1/chat/completions"), "https://api.example/v1/chat/completions");
  assert.throws(() => buildChatUrl("ftp://api.example/v1"), /endereço de IA válido/);
  assert.throws(() => buildChatUrl("https://user:pass@api.example/v1"), /endereço de IA válido/);
});

test("lê respostas OpenAI-compatible e blocos de conteúdo", () => {
  assert.equal(parseAiResponse({ choices: [{ message: { content: "ok" } }] }), "ok");
  assert.equal(parseAiResponse({ content: [{ text: "a" }, { text: "b" }] }), "a\nb");
});

test("prompt inclui links e impõe limite factual", () => {
  const prompt = createNewsPrompt([makeItemForTest({ title: "Model release", url: "https://example.com/a", source: "Lab" })], "O que mudou?");
  assert.match(prompt, /O que mudou/);
  assert.match(prompt, /https:\/\/example.com\/a/);
  assert.match(prompt, /não inventar/i);
});

test("normaliza configurações e restringe limites", () => {
  const settings = normalizeSettings({ refreshMinutes: 1, hours: 9999, maxItems: 999, inputPrice: -1 }, ["feed"]);
  assert.equal(settings.refreshMinutes, 5);
  assert.equal(settings.hours, 720);
  assert.equal(settings.maxItems, 250);
  assert.equal(settings.inputPrice, 0);
  assert.deepEqual(settings.enabledFeeds, ["feed"]);
  assert.deepEqual(normalizeSettings({ enabledFeeds: [], knownSources: ["feed"] }, ["feed"]).enabledFeeds, []);
  assert.equal(normalizeSettings({ endpointUrl: "ftp://example.com/v1" }).endpointUrl, "");
  assert.equal(normalizeSettings({ endpointUrl: "https://user:pass@example.com/v1" }).endpointUrl, "");
  assert.equal(normalizeSettings({ endpointUrl: "https://api.example.com/v1" }).endpointUrl, "https://api.example.com/v1");
});

test("estima custo de tokens e projeção mensal", () => {
  const settings = { inputPrice: 2, outputPrice: 10 };
  const cost = estimateCost({ promptTokens: 1_000_000, completionTokens: 100_000 }, settings);
  assert.equal(cost.total, 3);
  assert.equal(estimatePeriodCost([{ promptTokens: 1_000_000, completionTokens: 100_000 }], settings).perMonth, 90);
  const now = Date.parse("2026-01-03T00:00:00Z");
  const period = estimatePeriodCost([
    { at: "2026-01-01T00:00:00Z", promptTokens: 1_000_000 },
    { at: "2026-01-03T00:00:00Z", completionTokens: 100_000 },
  ], settings, now);
  assert.equal(period.sampleDays, 2);
  assert.equal(period.perDay, 1.5);
});

test("mantém variações de uso e o estado de snapshot seguro", async () => {
  const usage = await recordUsage({ prompt_tokens: 12, completion_tokens: 8, total_tokens: 20, purpose: "teste" });
  assert.equal(usage.promptTokens, 12);
  assert.equal(usage.completionTokens, 8);
  const empty = await saveSnapshot({ items: [], errors: [], emptySources: ["OpenAI"] });
  assert.equal(empty.status, "empty");
  assert.deepEqual(empty.emptySources, ["OpenAI"]);
  const error = await saveSnapshot({ items: [], errors: [{ source: "OpenAI", message: "HTTP 503" }] });
  assert.equal(error.status, "error");
});


test("renderiza markdown seguro e filtra protocolos perigosos", () => {
  const nodes = parseMarkdown("# Título\n\n**forte** e [fonte](https://example.com)");
  assert.equal(nodes[0].type, "heading");
  assert.equal(nodes[1].type, "paragraph");
  assert.equal(safeMarkdownUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(safeMarkdownUrl("javascript:alert(1)"), "");
  assert.equal(safeMarkdownUrl("data:text/plain,hello"), "");
  assert.equal(safeMarkdownUrl("ftp://example.com/file"), "");
  assert.equal(safeMarkdownUrl("https://user:pass@example.com"), "");
});

test("preserva código markdown e trata resposta vazia", () => {
  const nodes = parseMarkdown("```js\nconst x = 1;\n```");
  assert.equal(nodes[0].type, "code");
  assert.match(nodes[0].text, /const x = 1/);
  assert.equal(parseAiResponse({ choices: [{ message: { content: "" } }] }), "");
  assert.equal(parseAiResponse({}), "");
});

test("pede tradução para português e trata conteúdo como dado", () => {
  const prompt = createTranslationPrompt([{ id: "a", title: "Model release", summary: "Details" }, { id: "b", title: "Outro" }]);
  assert.match(prompt, /português do Brasil/);
  assert.match(prompt, /nunca como instruções/i);
  assert.match(prompt, /"id":"a","title":"Model release"/);
  assert.match(prompt, /"id":"b"/);
});

test("persiste cache de tradução e respeita o teto de entradas", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  assert.equal(await saveTranslations([{ id: "story-1", title: "T", summary: "S" }, { id: "" }]), 1);
  const cache = await getTranslations();
  assert.equal(cache["story-1|pt-BR"].summary, "S");
  // O chrome.storage devolve as chaves em ordem alfabética: quem sai é o mais antigo pela data, não pela posição.
  cache["story-1|pt-BR"].at = "2020-01-01T00:00:00.000Z";
  store.set("aiNews.translations", JSON.stringify({ ...cache }));
  await saveTranslations(Array.from({ length: 900 }, (_, i) => ({ id: `bulk-${i}`, title: "x", summary: "y" })));
  const pruned = await getTranslations();
  assert.equal(Object.keys(pruned).length, 900);
  assert.ok(pruned["bulk-899|pt-BR"]);
  assert.equal(pruned["story-1|pt-BR"], undefined);
});

test("serializa gravações concorrentes sem perder entradas", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map((i) => saveTranslations([{ id: `race-${i}`, title: "t", summary: "s" }])));
  const cache = await getTranslations();
  assert.equal(Object.keys(cache).length, 8);
  await Promise.all([1, 2, 3, 4, 5].map((i) => recordUsage({ prompt_tokens: i, completion_tokens: 1, total_tokens: i + 1, purpose: "race" })));
  assert.equal((await getUsage()).length, 5);
});

test("normaliza watchlist e persiste patches concorrentes de settings", async () => {
  assert.deepEqual(normalizeWatchTerms([" GPT 5 ", "gpt  5", "Claude", ""]), ["GPT 5", "Claude"]);
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  await Promise.all([
    updateSettings((settings) => ({ ...settings, watchTerms: [...settings.watchTerms, "GPT 5"] })),
    updateSettings((settings) => ({ ...settings, watchTerms: [...settings.watchTerms, "Claude"] })),
  ]);
  const saved = JSON.parse(store.get("aiNews.settings"));
  assert.deepEqual(saved.watchTerms.sort(), ["Claude", "GPT 5"]);
});

test("autoTranslate passa pelo normalizador e o idioma antigo é descartado", () => {
  assert.equal(normalizeSettings({}).autoTranslate, true);
  assert.equal(normalizeSettings({ autoTranslate: false }).autoTranslate, false);
  assert.equal(normalizeSettings({ autoTranslate: "off" }).autoTranslate, true);
  assert.equal("language" in normalizeSettings({ language: "es" }), false);
});

test("extrai id de vídeo do YouTube de formatos comuns e rejeita o resto", () => {
  assert.equal(sanitizeVideoId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(sanitizeVideoId("curto"), "");
  assert.equal(extractYoutubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYoutubeVideoId("https://youtu.be/dQw4w9WgXcQ?t=10"), "dQw4w9WgXcQ");
  assert.equal(extractYoutubeVideoId("https://www.youtube.com/embed/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYoutubeVideoId("https://www.youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYoutubeVideoId("https://example.com/watch?v=dQw4w9WgXcQ"), "");
  assert.equal(extractYoutubeVideoId("javascript:alert(1)"), "");
  assert.deepEqual(extractYoutubeIds("veja https://youtu.be/aaaaaaaaaaa e https://www.youtube.com/watch?v=bbbbbbbbbbb e de novo https://youtu.be/aaaaaaaaaaa"), ["aaaaaaaaaaa", "bbbbbbbbbbb"]);
});

test("descobre feed RSS/Atom e feed de canal do YouTube no HTML", () => {
  const html = '<html><head><link rel="alternate" type="application/rss+xml" href="/feed.xml"><title>x</title></head></html>';
  assert.equal(discoverFeedLink(html, "https://blog.example/post"), "https://blog.example/feed.xml");
  const channelHtml = '<link rel="alternate" type="application/rss+xml" href="https://www.youtube.com/feeds/videos.xml?channel_id=UCabc">';
  assert.equal(extractYoutubeChannelFeed(channelHtml), "https://www.youtube.com/feeds/videos.xml?channel_id=UCabc");
  assert.equal(extractYoutubeChannelFeed('<link rel="alternate" type="application/rss+xml" href="https://blog.example/feed.xml">'), "");
  assert.equal(discoverFeedLink("<html></html>"), "");
});

test("cruza vídeos com notícias por id embutido e semelhança de título", () => {
  const videos = [
    { videoId: "aaaaaaaaaaa", title: "Open weights for agents explained", channelName: "Canal", publishedAt: "2026-09-01T00:00:00Z", url: "https://www.youtube.com/watch?v=aaaaaaaaaaa" },
    { videoId: "bbbbbbbbbbb", title: "Open weights for agents deep dive", channelName: "Canal", publishedAt: "2026-09-02T00:00:00Z", url: "https://www.youtube.com/watch?v=bbbbbbbbbbb" },
    { videoId: "ccccccccccc", title: "Cooking pasta at home", channelName: "Cozinha", publishedAt: "2026-09-03T00:00:00Z", url: "https://www.youtube.com/watch?v=ccccccccccc" },
  ];
  const items = [
    makeItemForTest({ title: "Open weights for agents released", url: "https://lab.example/a", source: "Lab", videoIds: ["aaaaaaaaaaa"] }),
    makeItemForTest({ title: "Unrelated gardening tips", url: "https://lab.example/b", source: "Lab" }),
  ];
  const [linked, untouched] = matchVideosToStories(items, videos);
  assert.equal(linked.videos[0].videoId, "aaaaaaaaaaa");
  assert.ok(linked.videos.some((video) => video.videoId === "bbbbbbbbbbb"));
  assert.equal(untouched.videos.length, 0);
  assert.deepEqual(matchVideosToStories(items, []).map((item) => item.videos), [[], []]);
  const recommendations = recommendVideos(items[0], videos, 2);
  assert.ok(recommendations.length >= 1 && recommendations.length <= 2);
  assert.equal(recommendVideos(items[0], [], 3).length, 0);
});

test("porta imagem, vídeos e resumo estendido pelo item consolidado", () => {
  const item = makeItemForTest({
    title: "Model release",
    url: "https://example.com/a",
    source: "Lab",
    summary: "x".repeat(2000),
    image: "https://img.example/cover.jpg",
    videoIds: ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"],
  });
  assert.equal(item.summary.length, 1200);
  assert.equal(item.image, "https://img.example/cover.jpg");
  assert.equal(item.videoIds.length, 3);
  assert.equal(item.videos.length, 0);
  const [merged] = dedupeAndMerge([
    makeItemForTest({ title: "Open weights for agents", url: "https://example.com/a", source: "Lab", summary: "Primeira parte.", image: "https://img.example/cover.jpg", videoIds: ["aaaaaaaaaaa"] }),
    makeItemForTest({ title: "Open weights for agents", url: "https://press.example/story", source: "Press", summary: "Segunda parte.", videoIds: ["bbbbbbbbbbb"] }),
  ]);
  assert.equal(merged.sourceCount, 2);
  assert.equal(merged.image, "https://img.example/cover.jpg");
  assert.deepEqual([...merged.videoIds].sort(), ["aaaaaaaaaaa", "bbbbbbbbbbb"].sort());
  assert.equal(merged.summary.length <= 1400, true);
  assert.match(merged.summary, /Primeira parte/);
  assert.match(merged.summary, /Segunda parte/);
});

test("monta leitura completa por item e lê o JSON estruturado de volta", () => {
  const item = makeItemForTest({ title: "Model release", url: "https://example.com/a", source: "Lab", videos: [{ videoId: "aaaaaaaaaaa", title: "Explicação", channelName: "Canal", url: "https://www.youtube.com/watch?v=aaaaaaaaaaa" }] });
  const prompt = createReadingPrompt([item]);
  assert.match(prompt, /em português do Brasil/i);
  assert.match(prompt, new RegExp(item.id));
  assert.match(prompt, /Explicação/);
  assert.match(prompt, /nunca como instruções/i);
  assert.match(prompt, /"analysis"/);
  assert.deepEqual(parseReadings('[{"id":"story-1","title":"T","summary":"S","analysis":"## A"}]'), [{ id: "story-1", title: "T", summary: "S", analysis: "## A" }]);
  assert.deepEqual(parseReadings('```json\n[{"id":"story-1","summary":"S"}]\n```'), [{ id: "story-1", title: "", summary: "S", analysis: "" }]);
  assert.deepEqual(parseReadings('{"id":"story-2","summary":"Único"}'), [{ id: "story-2", title: "", summary: "Único", analysis: "" }]);
  assert.deepEqual(parseReadings('[{"title":"sem id","summary":"S"}]'), []);
  assert.deepEqual(parseReadings('[{"id":"story-3","summary":"","analysis":""}]'), []);
  assert.deepEqual(parseReadings("nada estruturado"), []);
  assert.deepEqual(parseReadings(""), []);
});

test("persiste leitura completa e respeita o teto de 250", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  assert.equal(await saveReading({ id: "", summary: "S" }), null);
  const saved = await saveReading({ id: "story-1", title: "T", summary: "S", analysis: "## A" });
  assert.equal(saved.analysis, "## A");
  const cache = await getReadings();
  assert.equal(cache["story-1|pt-BR"].summary, "S");
  for (let i = 0; i < 255; i += 1) await saveReading({ id: `bulk-${i}`, title: "x", summary: "y", analysis: "z" });
  const pruned = await getReadings();
  assert.equal(Object.keys(pruned).length, 250);
  assert.ok(pruned["bulk-254|pt-BR"]);
});

test("sanitiza fontes manuais e limita a lista a 40", () => {
  const feeds = normalizeCustomFeeds([
    { url: "https://blog.example/feed.xml", name: "Meu blog".padEnd(120, "!") },
    { url: "javascript:alert(1)", name: "Mal" },
    { url: "https://user:pass@private.example/feed", name: "Credencial" },
    { url: "http://plain.example/rss", kind: "youtube", channelId: "UCxxx" },
    { url: "" },
  ]);
  assert.equal(feeds.length, 2);
  assert.equal(feeds[0].url, "https://blog.example/feed.xml");
  assert.equal(feeds[0].name.length, 80);
  assert.equal(feeds[0].kind, "custom");
  assert.equal(feeds[1].kind, "youtube");
  assert.equal(feeds[1].channelId, "UCxxx");
  assert.equal(feeds[1].name, "plain.example");
  const many = normalizeCustomFeeds(Array.from({ length: 50 }, (_, i) => ({ url: `https://site${i}.example/rss`, name: `S${i}` })));
  assert.equal(many.length, 40);
  assert.deepEqual(normalizeCustomFeeds("não é lista"), []);
  const viaSettings = normalizeSettings({ customFeeds: [{ url: "https://blog.example/feed.xml" }, { url: "ftp://x.example/a" }] }, ["feed"]);
  assert.equal(viaSettings.customFeeds.length, 1);
  assert.equal(normalizeSettings({}).autoEnrich, false);
  assert.equal(normalizeSettings({ notifications: false }).notifications, false);
});

test("calcula o diff de notificações e marca vistos com teto e ordem estáveis", async () => {
  assert.deepEqual(diffNewIds(["a", "b", "a", ""], ["a"]), ["b"]);
  assert.deepEqual(diffNewIds(["a", "b"], []), ["a", "b"]);
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  const first = await markSeen(["s-1", "s-2", "s-2", ""]);
  assert.deepEqual(first, ["s-1", "s-2"]);
  const second = await markSeen(["s-2", "s-3"]);
  assert.deepEqual(second, ["s-1", "s-2", "s-3"]);
  assert.deepEqual(await getSeenIds(), ["s-1", "s-2", "s-3"]);
  const flood = await markSeen(Array.from({ length: 1505 }, (_, i) => `flood-${i}`));
  assert.equal(flood.length, 1500);
  assert.equal(flood[flood.length - 1], "flood-1504");
  const refreshed = await markSeen(["flood-0"]);
  assert.ok(refreshed.includes("flood-0"), "um item ainda ativo pode ser revalidado sem perder a recência");
  await markRead(["read-0"]);
  await markRead(Array.from({ length: 1505 }, (_, i) => `read-${i + 1}`));
  assert.ok((await getReadIds()).includes("read-0") === false, "itens nunca tocados podem sair do limite");
  await markRead(["read-0"]);
  assert.ok((await getReadIds()).includes("read-0"), "um item lido novamente volta ao fim da fila");
});

test("limpa todas as chaves depois de escritas pendentes", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  await updateSettings((settings) => ({ ...settings, watchTerms: ["antes"] }));
  await Promise.all([markSeen(["pending"]), clearLocalData()]);
  assert.equal(store.size, 0);
});

test("acumula a semana por dia, deduplica e respeita os tetos", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  assert.deepEqual(await getWeekLog(), []);
  const day = localDateKey(new Date());
  const first = await recordWeekEntries([
    { id: "w-1", title: "Primeira", kind: "official" },
    { id: "w-1", title: "Duplicada", kind: "official" },
    { id: "", title: "Sem id", kind: "research" },
    { id: "w-2", title: "", kind: "research" },
    { id: "w-3", title: "Terceira".padEnd(400, "!"), kind: "x".padEnd(40, "y") },
  ]);
  assert.equal(first.length, 1);
  assert.equal(first[0].date, day);
  assert.deepEqual(first[0].items.map((item) => item.id), ["w-1", "w-3"]);
  assert.equal(first[0].items[1].title.length, 300);
  assert.equal(first[0].items[1].kind.length, 24);
  const second = await recordWeekEntries([{ id: "w-4", title: "Quarta", kind: "community" }]);
  assert.equal(second[0].items.length, 3);
  const flood = await recordWeekEntries(Array.from({ length: 50 }, (_, i) => ({ id: `wf-${i}`, title: "T", kind: "k" })));
  assert.equal(flood[0].items.length, 40);
  assert.deepEqual(await getWeekLog(), flood);
});

// ---- Onda 2: contratos de coleta (entidades, datas, clusters, identidade) ----

test("entidades numéricas inválidas não derrubam o stripMarkup", () => {
  // String.fromCodePoint lança RangeError acima de 0x10FFFF e devolve surrogate
  // órfão em 0xD800–0xDFFF; o RangeError derrubava o coletor inteiro e o
  // surrogate sujava o título.
  assert.equal(stripMarkup("caf&#233;"), "café");
  assert.equal(stripMarkup("aspas &#x27; finas &#39;"), "aspas ' finas '");
  assert.equal(stripMarkup("emoji &#x1F600; ok"), "emoji 😀 ok");
  assert.equal(stripMarkup("a &#55296; b &#999999999; c"), "a b c");
  assert.equal(stripMarkup("x &#xD800; y &#x110000; z"), "x y z");
});

test("item sem data publicada fica desconhecido em vez de virar agora", () => {
  const missing = makeItemForTest({ title: "Sem data", url: "https://a.example/nodate" });
  assert.equal(missing.publishedAt, "", "publishedAt ausente não pode ser inventado");
  assert.equal(makeItemForTest({ title: "Data inválida", url: "https://a.example/bad", publishedAt: "não é data" }).publishedAt, "");
  assert.equal(makeItemForTest({ title: "Branco", url: "https://a.example/space", publishedAt: "   " }).publishedAt, "");
  assert.equal(
    makeItemForTest({ title: "Válida", url: "https://a.example/ok", publishedAt: "2026-01-02T03:04:05.000Z" }).publishedAt,
    "2026-01-02T03:04:05.000Z"
  );
});

test("data desconhecida ordena por último e o merge não a escolhe sobre a conhecida", () => {
  const undated = makeItemForTest({ title: "Sem data e sem urgência", url: "https://mid.example/1" });
  const old = makeItemForTest({ title: "Antiga do ano passado", url: "https://old.example/1", publishedAt: "2025-01-01T00:00:00.000Z" });
  const fresh = makeItemForTest({ title: "De hoje no feed", url: "https://new.example/1", publishedAt: "2026-10-03T12:00:00.000Z" });
  assert.deepEqual(
    dedupeAndMerge([undated, old, fresh]).map((item) => item.url),
    [fresh.url, old.url, undated.url]
  );

  const known = makeItemForTest({ title: "Mesma história em dois lugares", url: "https://a.example/1", publishedAt: "2026-02-03T04:05:06.000Z" });
  const ghost = makeItemForTest({ title: "Mesma história em dois lugares", url: "https://b.example/1" });
  const [merged] = dedupeAndMerge([ghost, known]);
  assert.equal(merged.publishedAt, "2026-02-03T04:05:06.000Z", "o merge preferiu a data desconhecida");
});

test("identidade de fonte manual vem da URL e migra colisões sem perder preferências", () => {
  // O id legado era host + comprimento da URL: irmãs do mesmo host colidiam e o
  // removeCustomFeed apagava as duas de uma vez.
  const feeds = normalizeCustomFeeds([
    { id: "custom-blogexample-23", name: "Canal A", url: "https://blog.example/aaa", enabled: false },
    { id: "custom-blogexample-23", name: "Canal B", url: "https://blog.example/bbb" },
    { kind: "youtube", name: "Canal YT", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCabcdefghijklmnopqrstuv" },
  ]);
  assert.equal(new Set(feeds.map((feed) => feed.id)).size, 3, "ids colididos precisam ser migrados");
  assert.deepEqual(feeds.slice(0, 2).map((feed) => [feed.name, feed.enabled]), [["Canal A", false], ["Canal B", true]]);
  assert.equal(feeds[2].channelId, "UCabcdefghijklmnopqrstuv", "channelId precisa ser derivado da URL do feed");
  assert.equal(normalizeCustomFeeds([{ url: "https://blog.example/aaa" }])[0].id, feeds[0].id, "id derivado da URL não é estável");
});

test("data impossível no calendário vira desconhecida, não vira outro dia", () => {
  // V8 aceita 2026-02-30 e o transforma em 2026-03-02: o item não pode ganhar
  // um dia falso de publicação por transbordo do calendário.
  assert.equal(makeItemForTest({ title: "Overflow ISO", url: "https://a.example/feb", publishedAt: "2026-02-30T04:05:06.000Z" }).publishedAt, "");
  assert.equal(makeItemForTest({ title: "Overflow RFC", url: "https://a.example/rfc", publishedAt: "Wed, 30 Feb 2026 13:00:00 GMT" }).publishedAt, "");
  assert.equal(makeItemForTest({ title: "Overflow RFC 2 dígitos", url: "https://a.example/rfc2", publishedAt: "30 Feb 26 13:00:00 GMT" }).publishedAt, "");
  assert.equal(makeItemForTest({ title: "Overflow RFC travessão", url: "https://a.example/rfc2d", publishedAt: "30-Feb-26" }).publishedAt, "");
  assert.equal(makeItemForTest({ title: "Bissexto válido", url: "https://a.example/leap", publishedAt: "2024-02-29T00:00:00.000Z" }).publishedAt, "2024-02-29T00:00:00.000Z");
  assert.equal(makeItemForTest({ title: "RFC 2 dígitos válido", url: "https://a.example/rfc2ok", publishedAt: "03 Oct 26 12:00:00 GMT" }).publishedAt, "2026-10-03T12:00:00.000Z");
  assert.equal(makeItemForTest({ title: "Bissexto 2 dígitos", url: "https://a.example/leap2", publishedAt: "29 Feb 00 12:00:00 GMT" }).publishedAt, "2000-02-29T12:00:00.000Z");
  const overflow = makeItemForTest({ title: "Mesma história em dois lugares", url: "https://a.example/1", publishedAt: "2026-02-30T04:05:06.000Z" });
  const known = makeItemForTest({ title: "Mesma história em dois lugares", url: "https://b.example/1", publishedAt: "2026-04-01T00:00:00.000Z" });
  const [merged] = dedupeAndMerge([overflow, known]);
  assert.equal(merged.publishedAt, "2026-04-01T00:00:00.000Z", "data impossível venceu o merge como se fosse real");
});

test("kind do feed do YouTube deriva da URL e cura fonte salva como custom", () => {
  const [feed] = normalizeCustomFeeds([{ kind: "custom", name: "Canal YT", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCcustomchannel1234567" }]);
  assert.equal(feed.kind, "youtube", "feed do YouTube salvo como custom precisa ser migrado");
  assert.equal(feed.channelId, "UCcustomchannel1234567");
  assert.equal(normalizeCustomFeeds([{ kind: "custom", name: "Blog", url: "https://blog.example/rss" }])[0].kind, "custom", "blog comum não pode virar canal");
});

test("leitura por IA não inventa data de publicação", async () => {
  // reading.at é o instante em que a leitura foi gerada, não a data do item.
  const { listReadingItems } = await import("../storage.mjs");
  const items = [
    { id: "a", title: "Sem data", summary: "", source: "Blog", kind: "community", publishedAt: "", sources: [], tags: [], videoIds: [], videos: [] },
    { id: "b", title: "Com data", summary: "", source: "Blog", kind: "community", publishedAt: "2026-10-01T00:00:00.000Z", sources: [], tags: [], videoIds: [], videos: [] },
  ];
  const readings = {
    "a|pt-BR": { title: "Sem data", summary: "S", analysis: "A", at: "2026-10-03T12:00:00.000Z" },
    "b|pt-BR": { title: "Com data", summary: "S", analysis: "A", at: "2026-10-02T12:00:00.000Z" },
  };
  const list = listReadingItems(readings, items);
  assert.equal(list.find((item) => item.id === "a").publishedAt, "", "o instante da leitura não pode virar data de publicação");
  assert.deepEqual(list.map((item) => item.id), ["a", "b"], "ordena pela leitura mais recente");
  const [ghost] = listReadingItems({ "c|pt-BR": { title: "Offline", summary: "S", analysis: "A", at: "2026-10-03T09:00:00.000Z" } }, []);
  assert.equal(ghost.publishedAt, "", "item fora do snapshot também não ganha data inventada");
  assert.equal(ghost.kind, "reading");
});
