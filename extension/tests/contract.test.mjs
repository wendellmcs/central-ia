// Contratos da extensão: manifesto e mensagens do segundo plano.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

import { collectNews } from "../sources.mjs";
import { getReadIds, normalizeSettings } from "../storage.mjs";

const EXT = fileURLToPath(new URL("..", import.meta.url));
const read = (name) => readFileSync(join(EXT, name), "utf8");

test("manifesto é MV3 e só aponta para arquivos que existem", () => {
  const raw = read("manifest.json");
  const m = JSON.parse(raw);
  const errs = [];

  if (m.manifest_version !== 3) errs.push("manifest_version != 3");

  const sw = m.background && m.background.service_worker;
  if (!sw) errs.push("sem service_worker");
  else if (m.background.type !== "module") errs.push("service_worker nao e module");
  else if (!existsSync(join(EXT, sw))) errs.push("service_worker inexistente: " + sw);

  const refs = [m.action && m.action.default_popup, m.options_page, m.options_ui && m.options_ui.page].filter(Boolean);
  for (const v of refs) if (!existsSync(join(EXT, v.split("#")[0]))) errs.push("referencia inexistente: " + v);

  for (const i of Object.values(m.icons || {})) {
    if (!existsSync(join(EXT, i))) errs.push("icone inexistente: " + i);
  }

  assert.deepEqual(errs, []);
  assert.equal(m.web_accessible_resources, undefined);
});

test("tema só aceita claro, escuro ou do sistema", () => {
  for (const theme of ["dark", "light", "system"]) assert.equal(normalizeSettings({ theme }).theme, theme);
  assert.equal(normalizeSettings({ theme: "neon" }).theme, "system");
});

test("MARK_READ resolve para markRead e persiste de verdade", async () => {
  // Regressão de 2026-09-28: markRead existia em storage.mjs mas faltava no
  // import de background.mjs, então o handler respondia "is not defined" e a
  // marcação de leitura nunca persistia. Nenhum teste exercitava esse caminho.
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  let listener = null;
  globalThis.chrome = {
    runtime: {
      onMessage: { addListener: (fn) => { listener = fn; } },
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
    },
    action: { onClicked: { addListener: () => {} } },
    notifications: { onClicked: { addListener: () => {} } },
  };

  await import("../background.mjs");
  assert.ok(listener, "onMessage listener não registrado");

  const respond = (message) => new Promise((resolve) => {
    const keep = listener(message, {}, resolve);
    assert.equal(keep, true, "handler precisa devolver true para manter o canal aberto");
  });

  const marked = await respond({ type: "MARK_READ", ids: ["story-a", "story-b"] });
  assert.ok(!marked.error, marked.error);
  assert.deepEqual(marked.readIds, ["story-a", "story-b"]);

  const persisted = await getReadIds();
  assert.deepEqual(persisted, ["story-a", "story-b"], "MARK_READ não gravou em storage.local");

  const toggled = await respond({ type: "TOGGLE_READ", id: "story-c" });
  assert.ok(!toggled.error, toggled.error);
  assert.equal(toggled.active, true);

  const addedTerm = await respond({ type: "CHANGE_TERM", list: "watchTerms", term: "GPT 5" });
  assert.deepEqual(addedTerm.watchTerms, ["GPT 5"]);
  const removedTerm = await respond({ type: "CHANGE_TERM", list: "watchTerms", term: "gpt 5", remove: true });
  assert.deepEqual(removedTerm.watchTerms, []);
});

test("janela de notícias vale até para o GitHub, que amplia a consulta", async () => {
  // O GitHub busca em 7 dias de propósito (sort por stars numa janela curta
  // volta vazio), então ele é o único coletor que precisa cortar depois.
  const originalFetch = globalThis.fetch;
  const day = 86_400_000;
  const hours = 48;
  const repo = (full_name, ageDays, stars) => ({
    full_name,
    description: "desc",
    html_url: `https://github.com/${full_name}`,
    created_at: new Date(Date.now() - ageDays * day).toISOString(),
    stargazers_count: stars,
  });
  // Ordenados por estrelas como a API devolve: o mais antigo é o que o sort
  // prefere, então sem o corte ele entra primeiro e empurra o recente para fora.
  const payload = { items: [repo("older/hotter", 7, 999), repo("old/hot", 6, 900), repo("fresh/repo", 1, 10)] };
  globalThis.fetch = async (url) => {
    if (String(url).includes("api.github.com")) return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
    throw new Error("fora do escopo deste teste");
  };
  try {
    const result = await collectNews({ hours, enabledFeeds: ["github"], youtubeChannels: [] });
    const items = result.items || [];
    const titles = items.map((item) => item.title);
    assert.ok(titles.some((title) => title.includes("fresh/repo")), `repo recente desapareceu: ${titles.join(" | ")}`);
    assert.deepEqual(titles.filter((title) => /old\/hot|older\/hotter/.test(title)), [], "itens fora da janela vazaram para o feed");
    assert.ok(items.every((item) => Number.isFinite(new Date(item.publishedAt).getTime())), "repo sem data legível");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---- Onda 2: fontes manuais, permissão efetiva e datas desconhecidas ----

// Cada caso recarrega background.mjs com query no specifier: o módulo guarda o
// listener no chrome global vigente e a importação simples ficaria presa ao mock
// do teste anterior.
async function loadBackground(caseName) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  const harness = { listener: null, requested: [], deny: new Set(), store };
  globalThis.chrome = {
    runtime: {
      onMessage: { addListener: (fn) => { harness.listener = fn; } },
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
    },
    action: { onClicked: { addListener: () => {} } },
    notifications: { onClicked: { addListener: () => {} } },
    permissions: {
      contains: async ({ origins = [] } = {}) => {
        harness.requested.push(...origins);
        return origins.every((origin) => !harness.deny.has(origin));
      },
    },
  };
  await import(`../background.mjs?onda2=${caseName}`);
  assert.ok(harness.listener, "onMessage listener não registrado");
  harness.respond = (message) => new Promise((resolve) => {
    const keep = harness.listener(message, {}, resolve);
    assert.equal(keep, true, "handler precisa devolver true para manter o canal aberto");
  });
  return harness;
}

test("ADD_CUSTOM_FEED confere a permissão da origem efetiva do feed descoberto", async () => {
  // O feed pode morar em outro host (CDN, feedburner): autorizar só a página
  // não basta, e a negativa precisa ser recuperável — nada é gravado.
  const originalFetch = globalThis.fetch;
  const page = '<!doctype html><html><head><title>Blog de IA</title><link rel="alternate" type="application/rss+xml" href="https://feeds.cdn.example/ai-news.xml"></head><body>ok</body></html>';
  globalThis.fetch = async (url) => {
    if (String(url) === "https://blog.example/") return { ok: true, status: 200, text: async () => page };
    throw new Error("fora do escopo deste teste");
  };
  const harness = await loadBackground("add-feed-permission");
  try {
    harness.deny.add("https://feeds.cdn.example/*");
    const denied = await harness.respond({ type: "ADD_CUSTOM_FEED", url: "https://blog.example" });
    assert.equal(denied.needsOrigin, "https://feeds.cdn.example", "a tela precisa saber qual origem falta autorizar");
    assert.deepEqual(denied.customFeeds, undefined, "negativa não pode devolver fonte");
    assert.ok(![...harness.store.values()].some((valor) => valor.includes("cdn.example") || valor.includes("blog.example")), "negativa não pode deixar rastro gravado");
    assert.ok(harness.requested.includes("https://blog.example/*"), "permissão da página não conferida");
    assert.ok(harness.requested.includes("https://feeds.cdn.example/*"), "permissão da origem do feed não conferida");

    harness.deny.clear();
    const added = await harness.respond({ type: "ADD_CUSTOM_FEED", url: "https://blog.example" });
    assert.ok(!added.error, added.error);
    assert.equal(added.customFeeds.length, 1);
    assert.equal(added.customFeeds[0].url, "https://feeds.cdn.example/ai-news.xml");
    assert.ok([...harness.store.values()].some((valor) => valor.includes("cdn.example")), "fonte autorizada não foi gravada");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ADD_CUSTOM_FEED recusa página sem feed com erro próprio", async () => {
  // Guardar a landing page como feed produz fonte morta e vazio silencioso;
  // o formato não suportado precisa sair como erro claro.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url) === "https://site.example/") {
      return { ok: true, status: 200, text: async () => "<!doctype html><html><head><title>Sem feed</title></head><body><p>landing</p></body></html>" };
    }
    throw new Error("fora do escopo deste teste");
  };
  const harness = await loadBackground("add-feed-unsupported");
  try {
    const result = await harness.respond({ type: "ADD_CUSTOM_FEED", url: "https://site.example" });
    assert.match(result.error, /não oferece um feed RSS/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ids de fontes manuais não colidem e a desativação sobrevive ao salvar", async () => {
  // /aaa e /bbb têm o mesmo host e o mesmo comprimento: o id legado colidia e o
  // REMOVE apagava as duas. A seleção desabilitada não pode sumir no SAVE_SETTINGS.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const name = String(url).includes("/aaa") ? "Fonte A" : "Fonte B";
    return {
      ok: true,
      status: 200,
      text: async () => `<?xml version="1.0"?><rss version="2.0"><channel><title>${name}</title><item><title>Item</title><link>https://blog.example/item</link><description>d</description></item></channel></rss>`,
    };
  };
  const harness = await loadBackground("toggle-custom-feed");
  try {
    await harness.respond({ type: "ADD_CUSTOM_FEED", url: "https://blog.example/aaa" });
    const second = await harness.respond({ type: "ADD_CUSTOM_FEED", url: "https://blog.example/bbb" });
    const ids = second.customFeeds.map((feed) => feed.id);
    assert.equal(new Set(ids).size, 2, "ids colididos: " + ids.join(", "));

    const toggled = await harness.respond({ type: "TOGGLE_CUSTOM_FEED", id: ids[0], enabled: false });
    assert.ok(!toggled.error, toggled.error);
    assert.equal(toggled.customFeeds.find((feed) => feed.id === ids[0]).enabled, false);

    const saved = await harness.respond({ type: "SAVE_SETTINGS", settings: { endpointUrl: "https://api.example/v1", customFeeds: [] } });
    const kept = (saved.settings?.customFeeds || []).find((feed) => feed.id === ids[0]);
    assert.ok(kept, "SAVE_SETTINGS apagou a fonte manual");
    assert.equal(kept.enabled, false, "a seleção desabilitada não sobreviveu ao salvar");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("janela convive com data desconhecida: mantém, ordena por último e nunca inventa agora", async () => {
  const originalFetch = globalThis.fetch;
  const item = (title, url, date) => `<item><title>${title}</title><link>${url}</link>${date ? `<pubDate>${date}</pubDate>` : ""}<description>x</description></item>`;
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Blog</title>${item(
    "Recente do feed", "https://blog.example/recente", new Date(Date.now() - 2 * 3_600_000).toUTCString()
  )}${item("Sem data no RSS", "https://blog.example/sem-data", "")}${item(
    "Antiga demais", "https://blog.example/antiga", new Date(Date.now() - 5 * 86_400_000).toUTCString()
  )}</channel></rss>`;
  globalThis.fetch = async (url) => {
    if (String(url) === "https://blog.example/rss") return { ok: true, status: 200, text: async () => xml };
    throw new Error("fora do escopo deste teste");
  };
  try {
    const result = await collectNews({
      hours: 48,
      enabledFeeds: [],
      youtubeChannels: [],
      customFeeds: [{ id: "custom-blog", name: "Blog", url: "https://blog.example/rss", kind: "custom" }],
    });
    const titles = (result.items || []).map((entry) => entry.title);
    assert.ok(titles.includes("Recente do feed"), `recente sumiu: ${titles.join(" | ")}`);
    assert.ok(titles.includes("Sem data no RSS"), `item sem data foi descartado sem prova: ${titles.join(" | ")}`);
    assert.ok(!titles.includes("Antiga demais"), `item fora da janela vazou: ${titles.join(" | ")}`);
    assert.equal(titles[titles.length - 1], "Sem data no RSS", "data desconhecida precisa ordenar por último");
    assert.equal(result.items.find((entry) => entry.title === "Sem data no RSS").publishedAt, "", "data desconhecida não pode virar agora");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("YouTube sem channelId usa a URL e avisa formato não suportado; desligada não coleta", async () => {
  const originalFetch = globalThis.fetch;
  const entry = (videoId, title, date) => `<entry><id>yt:video:${videoId}</id><yt:videoId>${videoId}</yt:videoId><title>${title}</title><link rel="alternate" href="https://www.youtube.com/watch?v=${videoId}"/><published>${date}</published><author><name>Canal do usuário</name></author></entry>`;
  const feedXml = `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><title>Canal</title>${entry("abc123def45", "Vídeo novo do canal", new Date().toISOString())}</feed>`;
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.includes("youtube.com/feeds/videos.xml?channel_id=UCcustomchannel1234567")) return { ok: true, status: 200, text: async () => feedXml };
    if (href.includes("blog.example/disabled")) throw new Error("fonte desabilitada foi coletada");
    throw new Error("fora do escopo deste teste: " + href);
  };
  try {
    const result = await collectNews({
      hours: 48,
      enabledFeeds: [],
      youtubeChannels: [],
      customFeeds: [
        { id: "yt-1", name: "Canal do usuário", kind: "youtube", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCcustomchannel1234567" },
        { id: "yt-2", name: "Canal quebrado", kind: "youtube", url: "https://www.youtube.com/@influencer" },
        { id: "cf-1", name: "Fonte desligada", kind: "custom", url: "https://blog.example/disabled", enabled: false },
      ],
    });
    assert.ok(result.videos.some((video) => video.videoId === "abc123def45"), `YouTube sem channelId foi ignorado: ${JSON.stringify(result.videos.map((video) => video.videoId))}`);
    assert.ok(result.errors.some((error) => /Canal quebrado/.test(error.source)), "formato não suportado precisa virar erro claro, não queda silenciosa");
    assert.ok(!result.errors.some((error) => /Fonte desligada/.test(error.source)), "fonte desabilitada não deve coletar nem falhar");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---- Revisão independente da Onda 2: achados A–D ----

test("ADD_CUSTOM_FEED com URL de feed do YouTube salva canal, não RSS comum", async () => {
  // O usuário cola a URL do próprio Atom (videos.xml?channel_id=…): a resposta
  // é o feed, a descoberta não acha <link rel="alternate"> e o save não pode
  // cair em kind: "custom" — o vídeo vira notícia e some do painel de vídeos.
  const originalFetch = globalThis.fetch;
  const entry = (videoId, title, date) => `<entry><id>yt:video:${videoId}</id><yt:videoId>${videoId}</yt:videoId><title>${title}</title><link rel="alternate" href="https://www.youtube.com/watch?v=${videoId}"/><published>${date}</published><author><name>Canal</name></author></entry>`;
  const feedXml = `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><title>Canal</title>${entry("abc123def45", "Vídeo novo do canal", new Date().toISOString())}</feed>`;
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.includes("youtube.com/feeds/videos.xml?channel_id=UCcustomchannel1234567")) return { ok: true, status: 200, text: async () => feedXml };
    throw new Error("fora do escopo deste teste: " + href);
  };
  const harness = await loadBackground("add-feed-youtube-atom");
  try {
    const added = await harness.respond({ type: "ADD_CUSTOM_FEED", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCcustomchannel1234567" });
    assert.ok(!added.error, JSON.stringify(added));
    assert.equal(added.customFeeds[0]?.kind, "youtube", "feed do YouTube salvo como RSS comum");
    assert.equal(added.customFeeds[0]?.channelId, "UCcustomchannel1234567");
    const result = await collectNews({
      hours: 48,
      enabledFeeds: [],
      youtubeChannels: [],
      customFeeds: added.customFeeds,
    });
    assert.ok(result.videos.some((video) => video.videoId === "abc123def45"), `vídeo não coletado: ${JSON.stringify(result.videos.map((video) => video.videoId))}`);
    assert.ok(!result.items.some((item) => /Vídeo novo do canal/.test(item.title || "")), "vídeo do canal virou notícia no feed");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("successfulSources conta fontes, não erros por canal do YouTube", async () => {
  // O YouTube é UMA fonte no sourceCount (jobs + 1): cada canal quebrado não
  // pode subtrair uma fonte, e o saldo não pode ficar negativo.
  const originalFetch = globalThis.fetch;
  const entry = (videoId, title, date) => `<entry><id>yt:video:${videoId}</id><yt:videoId>${videoId}</yt:videoId><title>${title}</title><link rel="alternate" href="https://www.youtube.com/watch?v=${videoId}"/><published>${date}</published><author><name>Canal</name></author></entry>`;
  const feedXml = `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><title>Canal</title>${entry("abc123def45", "Vídeo novo do canal", new Date().toISOString())}</feed>`;
  const fixed = ["hacker-news", "lobsters", "hf-papers", "arxiv", "github"];
  const deadChannels = [
    { id: "yt-1", name: "Canal A", kind: "youtube", url: "https://www.youtube.com/@aaa" },
    { id: "yt-2", name: "Canal B", kind: "youtube", url: "https://www.youtube.com/@bbb" },
    { id: "yt-3", name: "Canal C", kind: "youtube", url: "https://www.youtube.com/@ccc" },
    { id: "yt-4", name: "Canal D", kind: "youtube", url: "https://www.youtube.com/@ddd" },
    { id: "yt-5", name: "Canal E", kind: "youtube", url: "https://www.youtube.com/@eee" },
  ];
  try {
    globalThis.fetch = async () => { throw new Error("rede fora"); };
    const total = await collectNews({ hours: 48, enabledFeeds: fixed, youtubeChannels: [], customFeeds: deadChannels });
    assert.equal(total.sourceCount, 6, "5 jobs fixos + 1 fonte YouTube");
    assert.equal(total.errors.length, 10, `5 jobs + 5 canais, veio ${total.errors.length}`);
    assert.equal(total.successfulSources, 0, `saldo virou ${total.successfulSources}: canal quebrado subtraiu fonte que não existe`);
    assert.ok(total.successfulSources >= 0, "successfulSources não pode ficar negativo");

    globalThis.fetch = async (url) => {
      const href = String(url);
      const ok = (body) => ({ ok: true, status: 200, text: async () => body });
      if (href.includes("hn.algolia.com")) return ok('{"hits":[]}');
      if (href.includes("lobste.rs")) return ok('[]');
      if (href.includes("arxiv.org")) return ok('<feed xmlns="http://www.w3.org/2005/Atom"></feed>');
      if (href.includes("daily_papers")) return ok('[]');
      if (href.includes("api.github.com")) return ok('{"items":[]}');
      if (href.includes("youtube.com/feeds/videos.xml?channel_id=UCcustomchannel1234567")) return ok(feedXml);
      throw new Error("fora do escopo deste teste: " + href);
    };
    const partial = await collectNews({
      hours: 48,
      enabledFeeds: fixed,
      youtubeChannels: [],
      customFeeds: [
        { id: "yt-ok", name: "Canal do usuário", kind: "youtube", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCcustomchannel1234567" },
        { id: "yt-bad", name: "Canal quebrado", kind: "youtube", url: "https://www.youtube.com/@influencer" },
      ],
    });
    assert.ok(partial.videos.some((video) => video.videoId === "abc123def45"), "canal bom deixou de entregar vídeo");
    assert.equal(partial.errors.length, 1, "o canal quebrado continua aparecendo em errors");
    assert.equal(partial.successfulSources, 6, "canal quebrado não derruba a fonte YouTube que entregou vídeo");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("data impossível em vídeo do YouTube vira desconhecida", async () => {
  const originalFetch = globalThis.fetch;
  const entry = (videoId, title, date) => `<entry><id>yt:video:${videoId}</id><yt:videoId>${videoId}</yt:videoId><title>${title}</title><link rel="alternate" href="https://www.youtube.com/watch?v=${videoId}"/><published>${date}</published><author><name>Canal</name></author></entry>`;
  const feedXml = `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><title>Canal</title>${entry("abc123def45", "Vídeo novo do canal", "2026-02-30T04:05:06.000Z")}</feed>`;
  globalThis.fetch = async (url) => {
    if (String(url).includes("youtube.com/feeds/videos.xml?channel_id=UCcustomchannel1234567")) return { ok: true, status: 200, text: async () => feedXml };
    throw new Error("fora do escopo deste teste: " + String(url));
  };
  try {
    const result = await collectNews({
      hours: 48 * 400,
      enabledFeeds: [],
      youtubeChannels: [],
      customFeeds: [{ id: "yt-1", name: "Canal", kind: "youtube", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCcustomchannel1234567" }],
    });
    const video = result.videos.find((item) => item.videoId === "abc123def45");
    assert.ok(video, `vídeo sumiu: ${JSON.stringify(result.videos.map((item) => item.videoId))}`);
    assert.equal(video.publishedAt, "", "V8 aceita 2026-02-30 e o transforma em 2026-03-02; o vídeo não pode ganhar data falsa");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

