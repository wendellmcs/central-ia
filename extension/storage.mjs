import { pageAddress, youtubeChannelIdFromUrl } from './sources.mjs';

export const STORAGE_KEYS = Object.freeze({
  settings: "aiNews.settings",
  snapshot: "aiNews.snapshot",
  usage: "aiNews.usage",
  translations: "aiNews.translations",
  stories: "aiNews.stories",
  seen: "aiNews.seen",
  favorites: "aiNews.favorites",
  readIds: "aiNews.readIds",
  weekLog: "aiNews.weekLog",
  saved: "aiNews.saved",
  digests: "aiNews.digests",
  queue: "aiNews.queue",
  dailyTokens: "aiNews.dailyTokens",
  health: "aiNews.health",
  visit: "aiNews.visit",
  taste: "aiNews.taste",
});

// Chaves de versões anteriores: nada mais as usa, mas "apagar tudo" precisa levá-las junto.
const LEGACY_KEYS = ["aiNews.presentation", "aiNews.clusters", "aiNews.refreshPaused"];

export const DEFAULT_SETTINGS = Object.freeze({
  endpointUrl: "",
  apiKey: "",
  model: "",
  refreshMinutes: 30,
  hours: 48,
  maxItems: 150,
  autoRefresh: true,
  theme: "system",
  readingSize: "normal",
  openMode: "janela",
  startView: "capa",
  archiveDays: 90,
  inputPrice: 0,
  outputPrice: 0,
  dailyTokenLimit: 200_000,
  enabledFeeds: [],
  knownSources: [],
  autoTranslate: true,
  autoEnrich: false,
  browserAi: false,
  prepare: "tudo",
  notifications: true,
  badge: true,
  digestEnabled: true,
  digestTime: "08:00",
  onboarded: false,
  customFeeds: [],
  watchTerms: [],
  mutedTerms: [],
  followTerms: [],
  learn: true,
  voiceRate: 1,
  voiceName: "",
});

export const VOICE_RATES = [0.75, 1, 1.25, 1.5, 2];

// Fontes da versão 0.1: quem já tinha escolhas salvas mantém as dela e ganha as novas ligadas.
const FIRST_SOURCES = ["openai", "google-ai", "deepmind", "huggingface", "microsoft-research", "nvidia-ai", "aws-ml", "mistral", "techcrunch-ai"];

const MAX_TRANSLATION_ENTRIES = 900;

const MAX_STORY_READINGS = 250;

const MAX_SEEN_IDS = 1500;

const MAX_CUSTOM_FEEDS = 40;

const MAX_USAGE_ENTRIES = 120;

const MAX_SAVED = 500;

const MAX_QUOTES = 40;

const MAX_QUOTE_LENGTH = 1500;

const MAX_DIGESTS = 30;

const MAX_READ_IDS = 1500;

const MAX_WATCH_TERMS = 24;

const MAX_WEEK_DAYS = 14;

const MAX_WEEK_ITEMS = 40;

const onlyIds = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === "string" && id) : []);

function chromeStorage() {
  return globalThis.chrome?.storage?.local || globalThis.browser?.storage?.local || null;
}

async function readRaw(key) {
  const storage = chromeStorage();
  if (storage) {
    const result = await storage.get(key);
    return result?.[key];
  }
  try {
    return JSON.parse(globalThis.localStorage?.getItem(key) || "null");
  } catch {
    return null;
  }
}

async function writeRaw(key, value) {
  const storage = chromeStorage();
  if (storage) return storage.set({ [key]: value });
  try { globalThis.localStorage?.setItem(key, JSON.stringify(value)); } catch { /* preview sem storage */ }
}

let writeChain = Promise.resolve();
function serialized(work) {
  const run = writeChain.then(() => work());
  writeChain = run.then(() => undefined, () => undefined);
  return run;
}

function feedHash(value = "") {
  let hash = 2166136261;
  for (const char of String(value)) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(36);
}

export function customFeedId(kind, url) {
  return `${kind}-${feedHash(String(url || ""))}`;
}

export function normalizeCustomFeeds(input = []) {
  const list = Array.isArray(input) ? input : [];
  const safe = [];
  for (const feed of list) {
    const rawUrl = String(feed?.url || "").trim();
    if (!rawUrl) continue;
    let parsed;
    try { parsed = new URL(rawUrl); } catch { continue; }
    if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) continue;
    const url = parsed.href.replace(/\/$/, "");
    const youtubeId = youtubeChannelIdFromUrl(url);
    const isYoutubeFeed = /(^|\.)youtube\.com$/i.test(parsed.hostname.replace(/^www\./i, "")) && /\/feeds\/videos\.xml$/i.test(parsed.pathname);
    // O kind é re-derivado da URL: feed do YouTube salvo como "custom" virava
    // notícia no lugar de vídeo e não tinha como ser corrigido depois do save.
    const kind = (feed?.kind === "youtube" || Boolean(youtubeId) || isYoutubeFeed) ? "youtube" : "custom";
    // Identidade é a URL canônica (hash), nunca o comprimento: URLs irmãs do
    // mesmo host colidiam e o remove apagava as duas. O id gravado é migrado sem
    // perder nome, canal nem a seleção de ativação — que vivem no mesmo objeto.
    if (safe.some((entry) => entry.url === url)) continue;
    safe.push({
      id: customFeedId(kind, url),
      name: String(feed?.name || "").trim().slice(0, 80) || parsed.hostname,
      url,
      kind,
      channelId: feed?.channelId ? String(feed.channelId).trim().slice(0, 40) : (kind === "youtube" ? youtubeChannelIdFromUrl(url) : ""),
      enabled: feed?.enabled !== false,
    });
    if (safe.length >= MAX_CUSTOM_FEEDS) break;
  }
  return safe;
}

export function normalizeWatchTerms(input = []) {
  const list = Array.isArray(input) ? input : [];
  const safe = [];
  for (const entry of list) {
    const term = String(entry || "").trim().replace(/\s+/g, " ").slice(0, 60);
    if (!term) continue;
    const key = term.toLocaleLowerCase();
    if (safe.some((existing) => existing.toLocaleLowerCase() === key)) continue;
    safe.push(term);
    if (safe.length >= MAX_WATCH_TERMS) break;
  }
  return safe;
}

export function diffNewIds(ids = [], seenIds = []) {
  const seen = new Set(seenIds);
  return [...new Set(ids)].filter((id) => id && !seen.has(id));
}

export function normalizeSettings(input = {}, feedIds = []) {
  const endpointUrl = String(input.endpointUrl ?? DEFAULT_SETTINGS.endpointUrl).trim();
  let safeEndpoint = DEFAULT_SETTINGS.endpointUrl;
  try {
    const parsed = new URL(endpointUrl);
    if (["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password) safeEndpoint = parsed.href.replace(/\/$/, "");
  } catch { /* mantém endpoint seguro padrão */ }
  const numeric = (value, fallback, min, max) => {
    // Campo vazio não é zero: Number("") daria 0 e o menor valor da faixa entraria sem ninguém escolher.
    const number = value === "" || value === null ? NaN : Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
  };
  const chosen = Array.isArray(input.enabledFeeds) ? input.enabledFeeds : null;
  const known = Array.isArray(input.knownSources) && input.knownSources.length ? input.knownSources : FIRST_SOURCES;
  const enabled = chosen
    ? [...chosen.filter((id) => feedIds.length === 0 || feedIds.includes(id)), ...feedIds.filter((id) => !known.includes(id))]
    : feedIds;
  const oneOf = (value, options, fallback) => (options.includes(value) ? value : fallback);
  const { language: _language, ...rest } = input;
  return {
    ...DEFAULT_SETTINGS,
    ...rest,
    endpointUrl: safeEndpoint,
    apiKey: String(input.apiKey ?? "").trim(),
    model: String(input.model ?? DEFAULT_SETTINGS.model).trim(),
    refreshMinutes: numeric(input.refreshMinutes, DEFAULT_SETTINGS.refreshMinutes, 5, 360),
    hours: numeric(input.hours, DEFAULT_SETTINGS.hours, 1, 720),
    maxItems: Math.round(numeric(input.maxItems, DEFAULT_SETTINGS.maxItems, 20, 250)),
    inputPrice: numeric(input.inputPrice, DEFAULT_SETTINGS.inputPrice, 0, 10_000),
    outputPrice: numeric(input.outputPrice, DEFAULT_SETTINGS.outputPrice, 0, 10_000),
    dailyTokenLimit: Math.round(numeric(input.dailyTokenLimit, DEFAULT_SETTINGS.dailyTokenLimit, 0, 50_000_000)),
    autoRefresh: input.autoRefresh !== false,
    theme: oneOf(input.theme, ["dark", "light", "system"], DEFAULT_SETTINGS.theme),
    readingSize: oneOf(input.readingSize, ["normal", "grande"], DEFAULT_SETTINGS.readingSize),
    openMode: oneOf(input.openMode, ["janela", "aba", "painel"], DEFAULT_SETTINGS.openMode),
    archiveDays: oneOf(Number(input.archiveDays), [30, 90, 180], DEFAULT_SETTINGS.archiveDays),
    startView: oneOf(input.startView, ["capa", "lista"], DEFAULT_SETTINGS.startView),
    autoTranslate: input.autoTranslate !== false,
    autoEnrich: input.autoEnrich === true,
    browserAi: input.browserAi === true,
    prepare: oneOf(input.prepare, ["tudo", "destaques", "pedido"], DEFAULT_SETTINGS.prepare),
    notifications: input.notifications !== false,
    badge: input.badge !== false,
    digestEnabled: input.digestEnabled !== false,
    learn: input.learn !== false,
    voiceRate: oneOf(Number(input.voiceRate), VOICE_RATES, DEFAULT_SETTINGS.voiceRate),
    voiceName: String(input.voiceName ?? "").slice(0, 200),
    followTerms: normalizeWatchTerms(input.followTerms),
    digestTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(input.digestTime) ? input.digestTime : DEFAULT_SETTINGS.digestTime,
    onboarded: input.onboarded === true,
    customFeeds: normalizeCustomFeeds(input.customFeeds),
    watchTerms: normalizeWatchTerms(input.watchTerms),
    mutedTerms: normalizeWatchTerms(input.mutedTerms),
    enabledFeeds: [...new Set(enabled)],
    knownSources: [...new Set(feedIds.length ? feedIds : known)],
  };
}

export async function getSettings(feedIds = []) {
  return normalizeSettings(await readRaw(STORAGE_KEYS.settings) || {}, feedIds);
}

export async function saveSettings(input, feedIds = []) {
  return serialized(async () => {
    const settings = normalizeSettings(input, feedIds);
    await writeRaw(STORAGE_KEYS.settings, settings);
    return settings;
  });
}

export async function updateSettings(mutator, feedIds = []) {
  return serialized(async () => {
    const current = normalizeSettings(await readRaw(STORAGE_KEYS.settings) || {}, feedIds);
    const next = await mutator(current);
    const settings = normalizeSettings(next || current, feedIds);
    await writeRaw(STORAGE_KEYS.settings, settings);
    return settings;
  });
}

export async function getSnapshot() {
  return await readRaw(STORAGE_KEYS.snapshot) || {
    items: [], videos: [], health: [], errors: [], emptySources: [], generatedAt: null, sourceCount: 0, successfulSources: 0, status: "empty",
  };
}

export async function saveSnapshot(snapshot) {
  const items = Array.isArray(snapshot?.items) ? snapshot.items.slice(0, 250) : [];
  const errors = Array.isArray(snapshot?.errors) ? snapshot.errors.slice(0, 30) : [];
  const status = errors.length ? (items.length ? "partial" : "error") : (items.length ? "ready" : "empty");
  const safe = {
    ...snapshot,
    items,
    videos: Array.isArray(snapshot?.videos) ? snapshot.videos.slice(0, 80) : [],
    errors,
    emptySources: Array.isArray(snapshot?.emptySources) ? snapshot.emptySources.slice(0, 30) : [],
    status,
    savedAt: new Date().toISOString(),
  };
  return serialized(async () => {
    await writeRaw(STORAGE_KEYS.snapshot, safe);
    return safe;
  });
}

// O navegador devolve as chaves em ordem alfabética: quem é mais novo só se sabe pela data gravada.
function newestBy(map, field, max) {
  return Object.fromEntries(Object.entries(map).sort(([, a], [, b]) => String(b?.[field] || "").localeCompare(String(a?.[field] || ""))).slice(0, max));
}

export async function getTranslations() {
  const value = await readRaw(STORAGE_KEYS.translations);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

// Grava em lote: uma escrita por item reordenava o cache inteiro a cada título.
export async function saveTranslations(entries = []) {
  const at = new Date().toISOString();
  const safe = (Array.isArray(entries) ? entries : []).map((entry) => ({
    id: String(entry?.id || "").slice(0, 160),
    title: String(entry?.title || "").slice(0, 300),
    summary: String(entry?.summary || "").slice(0, 1200),
  })).filter((entry) => entry.id && (entry.title || entry.summary));
  if (!safe.length) return 0;
  return serialized(async () => {
    const cache = await getTranslations();
    for (const { id, title, summary } of safe) {
      cache[`${id}|pt-BR`] = { title, summary, at };
    }
    await writeRaw(STORAGE_KEYS.translations, newestBy(cache, "at", MAX_TRANSLATION_ENTRIES));
    return safe.length;
  });
}

export function translationOf(cache = {}, id = "") {
  return cache?.[`${id}|pt-BR`] || null;
}

export async function getReadings() {
  const value = await readRaw(STORAGE_KEYS.stories);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export async function saveReading(entry = {}) {
  const id = String(entry.id || "").slice(0, 160);
  if (!id) return null;
  const safe = {
    title: String(entry.title || "").slice(0, 300),
    summary: String(entry.summary || "").slice(0, 1400),
    analysis: String(entry.analysis || "").slice(0, 6000),
    at: new Date().toISOString(),
    ...(entry.auto === true && { auto: true }),
  };
  return serialized(async () => {
    const cache = await getReadings(), key = `${id}|pt-BR`;
    // A preparada sozinha não toma o lugar da que a pessoa pediu, e cada tipo tem o seu limite.
    if (safe.auto && cache[key]?.analysis && !cache[key].auto) return cache[key];
    cache[key] = safe;
    const kept = (auto) => newestBy(Object.fromEntries(Object.entries(cache).filter(([, reading]) => Boolean(reading?.auto) === auto)), "at", MAX_STORY_READINGS);
    await writeRaw(STORAGE_KEYS.stories, { ...kept(false), ...kept(true) });
    return safe;
  });
}

// Leituras que a pessoa pediu, inclusive de notícias que já saíram do feed. O instante da leitura
// só ordena: nunca vira data de publicação, que continua desconhecida.
export function listReadingItems(readings = {}, items = []) {
  const byId = new Map(items.map((item) => [item.id, item]));
  return Object.entries(readings).filter(([key, reading]) => reading?.analysis && !reading.auto && key.endsWith("|pt-BR"))
    .sort(([, a], [, b]) => String(b.at || "").localeCompare(String(a.at || "")))
    .map(([key, reading]) => {
      const id = key.slice(0, key.lastIndexOf("|"));
      return byId.get(id) || { id, title: reading.title, summary: reading.summary, source: "", kind: "reading", lang: "pt", publishedAt: "", sources: [], tags: [], videos: [] };
    });
}

export async function getSeenIds() {
  return onlyIds(await readRaw(STORAGE_KEYS.seen));
}

// Quem foi tocado agora vai para o fim: ao passar do limite, saem os mais antigos.
function addIds(key, ids, max) {
  return serialized(async () => {
    const touched = new Set(onlyIds(ids));
    const next = [...onlyIds(await readRaw(key)).filter((id) => !touched.has(id)), ...touched].slice(-max);
    await writeRaw(key, next);
    return next;
  });
}

export const markSeen = (ids = []) => addIds(STORAGE_KEYS.seen, ids, MAX_SEEN_IDS);

export async function getUsage() {
  const value = await readRaw(STORAGE_KEYS.usage);
  return Array.isArray(value) ? value : [];
}

export async function recordUsage(entry) {
  const safe = {
    at: new Date().toISOString(),
    model: String(entry?.model || "desconhecido").slice(0, 160),
    promptTokens: Number(entry?.promptTokens ?? entry?.prompt_tokens ?? 0),
    completionTokens: Number(entry?.completionTokens ?? entry?.completion_tokens ?? 0),
    totalTokens: Number(entry?.totalTokens ?? entry?.total_tokens ?? 0),
    purpose: String(entry?.purpose || "consulta").slice(0, 40),
  };
  return serialized(async () => {
    const existing = await getUsage();
    const next = [safe, ...existing].slice(0, MAX_USAGE_ENTRIES);
    await writeRaw(STORAGE_KEYS.usage, next);
    if (entry?.automatic) {
      const spent = await getDailyTokens();
      await writeRaw(STORAGE_KEYS.dailyTokens, { date: localDateKey(), tokens: spent + (safe.totalTokens || safe.promptTokens + safe.completionTokens) });
    }
    return safe;
  });
}

// Só o que a extensão pede sozinha entra no limite; pergunta feita pela pessoa nunca é barrada.
export async function getDailyTokens() {
  const value = await readRaw(STORAGE_KEYS.dailyTokens);
  return value?.date === localDateKey() ? Number(value.tokens) || 0 : 0;
}

export function estimateCost(usage, settings = DEFAULT_SETTINGS) {
  const promptTokens = Number(usage?.promptTokens ?? usage?.prompt_tokens ?? 0);
  const completionTokens = Number(usage?.completionTokens ?? usage?.completion_tokens ?? 0);
  const input = (promptTokens / 1_000_000) * Number(settings.inputPrice || 0);
  const output = (completionTokens / 1_000_000) * Number(settings.outputPrice || 0);
  return { input, output, total: input + output };
}

export function estimatePeriodCost(usageEntries = [], settings = DEFAULT_SETTINGS, now = Date.now()) {
  const entries = Array.isArray(usageEntries) ? usageEntries : [];
  const total = entries.reduce((sum, entry) => sum + estimateCost(entry, settings).total, 0);
  const timestamps = entries.map((entry) => Date.parse(entry?.at)).filter(Number.isFinite);
  const oldest = timestamps.length ? Math.min(...timestamps) : now;
  const latest = timestamps.length ? Math.max(...timestamps) : now;
  const sampleDays = timestamps.length > 1
    ? Math.max(1, (Math.max(now, latest) - oldest) / 86_400_000)
    : 1;
  const perDay = total / sampleDays;
  return { calls: entries.length, total, sampleDays, perDay, perMonth: perDay * 30 };
}

function readIdList(key, max) {
  return serialized(async () => onlyIds(await readRaw(key)).slice(-max));
}

function compactItem(value) {
  const item = value || {};
  const text = (value, max) => String(value || "").slice(0, max);
  return {
    id: text(item.id, 160), title: text(item.title, 300), summary: text(item.summary, 1400), url: text(item.url, 2000),
    publishedAt: text(item.publishedAt, 40), source: text(item.source, 120), sourceId: text(item.sourceId, 80), kind: text(item.kind, 24),
    lang: text(item.lang, 8), image: text(item.image, 2000), score: Number(item.score) || 0, comments: Number(item.comments) || 0,
    sourceCount: Number(item.sourceCount) || 1, tags: (Array.isArray(item.tags) ? item.tags : []).map((tag) => text(tag, 40)).slice(0, 8),
    sources: (Array.isArray(item.sources) ? item.sources : []).map((source) => ({ name: text(source?.name, 120), url: text(source?.url, 2000) })).slice(0, 8),
    videos: (Array.isArray(item.videos) ? item.videos : []).slice(0, 3),
  };
}

const place = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
// O mesmo texto em dois lugares são duas marcas.
const quoteKey = ({ text, block, start }) => JSON.stringify([text, place(block), place(start)]);
// De onde saiu cada pedaço de um trecho em vários parágrafos: só vale se os tamanhos baterem com o texto.
function normalizeParts(input, text) {
  if (!Array.isArray(input) || input.length < 2) return null;
  const parts = input.map((part) => ({ block: place(part?.block), start: place(part?.start), length: place(part?.length) }));
  return parts.every((part) => part.length) && parts.reduce((sum, part) => sum + part.length + 1, -1) === text.length ? parts : null;
}
function readQuotes(input) {
  const quotes = new Map();
  for (const quote of Array.isArray(input) ? input : []) {
    const text = String(quote?.text || "").trim().slice(0, MAX_QUOTE_LENGTH);
    if (!text || quotes.has(quoteKey({ ...quote, text }))) continue;
    const parts = normalizeParts(quote.parts, text);
    quotes.set(quoteKey({ ...quote, text }), { text, block: place(quote.block), start: place(quote.start), ...(parts && { parts }), at: Date.parse(quote.at) ? new Date(quote.at).toISOString() : new Date().toISOString() });
  }
  return [...quotes.values()];
}
const normalizeQuotes = (input) => readQuotes(input).slice(0, MAX_QUOTES);

function normalizeSavedEntry(value) {
  const entry = value || {};
  const item = compactItem(entry.item);
  if (!item.id || !item.title) return null;
  return {
    item,
    savedAt: String(entry.savedAt || new Date().toISOString()).slice(0, 40),
    collection: String(entry.collection || "").trim().replace(/\s+/g, " ").slice(0, 40),
    note: String(entry.note || "").slice(0, 2000),
    quotes: normalizeQuotes(entry.quotes),
  };
}

async function readSaved() {
  const value = await readRaw(STORAGE_KEYS.saved);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

// A versão 0.1 guardava só o id: o que ainda dá para achar no feed ou nas leituras vira
// notícia inteira; o resto continua na lista antiga, à espera, em vez de sumir calado.
export async function getSaved() {
  return serialized(async () => {
    const saved = await readSaved();
    const legacy = (await readRaw(STORAGE_KEYS.favorites)) || [];
    if (!Array.isArray(legacy) || !legacy.length) return saved;
    const { items } = await getSnapshot();
    const readings = await getReadings();
    const waiting = [];
    for (const id of legacy) {
      const reading = readings[`${id}|pt-BR`];
      const item = items.find((candidate) => candidate.id === id) || (reading ? { id, title: reading.title, summary: reading.summary } : null);
      const entry = item && normalizeSavedEntry({ item });
      if (entry) saved[id] ??= entry; else waiting.push(id);
    }
    if (waiting.length !== legacy.length) {
      await writeRaw(STORAGE_KEYS.saved, saved);
      await writeRaw(STORAGE_KEYS.favorites, waiting);
    }
    return saved;
  });
}

// Apagar o mais antigo para abrir lugar levaria junto a anotação da pessoa, sem aviso.
const noRoom = (saved) => (Object.keys(saved).length >= MAX_SAVED ? `Você já tem ${MAX_SAVED} notícias salvas. Remova alguma para salvar esta.` : "");

// Só acrescenta: repetir o pedido nunca tira dos salvos.
export async function saveItem(item = {}) {
  const entry = normalizeSavedEntry({ item });
  if (!entry) return { error: "Não deu para guardar esta notícia." };
  return serialized(async () => {
    const saved = await readSaved();
    const address = pageAddress(entry.item.url);
    const known = saved[entry.item.id] || (address && Object.values(saved).find((other) => pageAddress(other.item.url) === address));
    if (known) return { entry: known, saved: false };
    if (noRoom(saved)) return { error: noRoom(saved) };
    saved[entry.item.id] = entry;
    await writeRaw(STORAGE_KEYS.saved, saved);
    return { entry, saved: true };
  });
}

// Marcar um trecho salva a notícia: sem isso a marca não teria onde ficar.
export async function addQuote(item = {}, quote = {}) {
  const text = String(quote?.text || "").trim();
  if (!text) return { error: "Selecione um trecho do texto para marcar." };
  if (text.length > MAX_QUOTE_LENGTH) return { error: "Este trecho é comprido demais. Marque até 1.500 caracteres por vez." };
  const fresh = normalizeSavedEntry({ item });
  if (!fresh) return { error: "Não deu para guardar esta notícia." };
  return serialized(async () => {
    const saved = await readSaved();
    const known = saved[fresh.item.id];
    if (!known && noRoom(saved)) return { error: noRoom(saved) };
    const quotes = known?.quotes || [];
    if (quotes.some((other) => quoteKey(other) === quoteKey({ ...quote, text }))) return { entry: known, saved: false, repeated: true };
    if (quotes.length >= MAX_QUOTES) return { error: `Esta notícia já tem ${MAX_QUOTES} trechos marcados. Tire algum para marcar este.` };
    const entry = saved[fresh.item.id] = normalizeSavedEntry({ ...(known || fresh), quotes: [...quotes, { ...quote, text, at: "" }] });
    await writeRaw(STORAGE_KEYS.saved, saved);
    return { entry, saved: !known };
  });
}

export async function removeQuote(id, quote = {}) {
  return serialized(async () => {
    const saved = await readSaved();
    if (!saved[id]) return { error: "Esta notícia não está mais nos salvos." };
    saved[id] = normalizeSavedEntry({ ...saved[id], quotes: (saved[id].quotes || []).filter((other) => quoteKey(other) !== quoteKey(quote)) });
    await writeRaw(STORAGE_KEYS.saved, saved);
    return { entry: saved[id] };
  });
}

export async function toggleSaved(item = {}) {
  const entry = normalizeSavedEntry({ item });
  if (!entry) return { active: false };
  return serialized(async () => {
    const saved = await readSaved();
    const active = !saved[entry.item.id];
    if (active && noRoom(saved)) return { error: noRoom(saved) };
    if (active) saved[entry.item.id] = entry; else delete saved[entry.item.id];
    await writeRaw(STORAGE_KEYS.saved, saved);
    return { active };
  });
}

export async function updateSaved(id, { collection, note, quotes } = {}) {
  return serialized(async () => {
    const saved = await readSaved();
    if (!saved[id]) return { error: "Esta notícia não está mais nos salvos." };
    saved[id] = normalizeSavedEntry({ ...saved[id], ...(collection === undefined ? {} : { collection }), ...(note === undefined ? {} : { note }), ...(quotes === undefined ? {} : { quotes }) });
    await writeRaw(STORAGE_KEYS.saved, saved);
    return { entry: saved[id] };
  });
}

// ---- Gosto: o que a pessoa pediu mais (1), pediu menos (-1) ou só abriu (0) ----
const MAX_SIGNALS = 400;

function normalizeSignal(input) {
  const text = (value, max) => String(value || "").slice(0, max);
  if (!input || typeof input !== "object" || !input.sourceId) return null;
  return {
    way: [-1, 1].includes(input.way) ? input.way : 0, sourceId: text(input.sourceId, 160), source: text(input.source, 120),
    topic: /^[a-z]{1,20}$/.test(input.topic) ? input.topic : "other", words: (Array.isArray(input.words) ? input.words : []).slice(0, 12).map((word) => text(word, 40)).filter(Boolean),
    at: Date.parse(input.at) ? new Date(input.at).toISOString() : new Date().toISOString(),
  };
}

function normalizeTaste(input) {
  const signals = Object.entries(input?.signals && typeof input.signals === "object" ? input.signals : {}).map(([id, signal]) => [id.slice(0, 200), normalizeSignal(signal)]).filter(([, signal]) => signal);
  return { signals: Object.fromEntries(signals), since: Date.parse(input?.since) ? new Date(input.since).toISOString() : "" };
}

// Cheio, sai primeiro o que só foi aberto, do mais antigo para o mais novo.
function trimTaste(taste) {
  const entries = Object.entries(taste.signals);
  if (entries.length <= MAX_SIGNALS) return taste;
  return { ...taste, signals: Object.fromEntries(entries.sort(([, a], [, b]) => Math.abs(b.way) - Math.abs(a.way) || b.at.localeCompare(a.at)).slice(0, MAX_SIGNALS)) };
}

export const getTaste = async () => normalizeTaste(await readRaw(STORAGE_KEYS.taste));

// `undo` devolve o sinal que havia antes, mesmo que ele fosse só uma abertura.
export async function recordSignal(id, signal, { undo = false } = {}) {
  const next = signal && normalizeSignal(signal);
  return serialized(async () => {
    const taste = normalizeTaste(await readRaw(STORAGE_KEYS.taste));
    if (!signal) delete taste.signals[id];
    // Abrir de novo não desfaz o que a pessoa disse.
    else if (id && next && (undo || next.way || !taste.signals[id]?.way)) taste.signals[id] = next;
    const saved = trimTaste(taste);
    await writeRaw(STORAGE_KEYS.taste, saved);
    return saved;
  });
}

export async function forgetTaste() {
  return serialized(async () => {
    const taste = { signals: {}, since: new Date().toISOString() };
    await writeRaw(STORAGE_KEYS.taste, taste);
    return taste;
  });
}

export async function getReadIds() {
  return readIdList(STORAGE_KEYS.readIds, MAX_READ_IDS);
}

export const markRead = (ids = []) => addIds(STORAGE_KEYS.readIds, ids, MAX_READ_IDS);

export async function toggleRead(id = "") {
  const safe = String(id || "").slice(0, 160);
  if (!safe) return { readIds: [], active: false };
  return serialized(async () => {
    const list = onlyIds(await readRaw(STORAGE_KEYS.readIds));
    const active = !list.includes(safe);
    const next = active ? [...list.filter((entry) => entry !== safe), safe].slice(-MAX_READ_IDS) : list.filter((entry) => entry !== safe);
    await writeRaw(STORAGE_KEYS.readIds, next);
    return { readIds: next, active };
  });
}

export async function getWeekLog() {
  const value = await readRaw(STORAGE_KEYS.weekLog);
  return Array.isArray(value) ? value : [];
}

export function localDateKey(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export async function recordWeekEntries(items = []) {
  const day = localDateKey();
  const safeItems = (Array.isArray(items) ? items : []).slice(0, MAX_WEEK_ITEMS).map((item) => ({
    id: String(item?.id || "").slice(0, 160),
    title: String(item?.title || "").slice(0, 300),
    kind: String(item?.kind || "").slice(0, 24),
    url: String(item?.url || "").slice(0, 2000),
  })).filter((item) => item.id && item.title);
  return serialized(async () => {
    const log = await getWeekLog();
    const today = log.find((dayEntry) => dayEntry?.date === day)?.items;
    const recorded = Array.isArray(today) ? today : [];
    const known = new Set(recorded.map((item) => item.id));
    const fresh = safeItems.filter((item) => { if (known.has(item.id)) return false; known.add(item.id); return true; });
    const merged = [...recorded, ...fresh].slice(-MAX_WEEK_ITEMS);
    const next = [{ date: day, items: merged }, ...log.filter((dayEntry) => dayEntry?.date !== day)]
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
      .slice(0, MAX_WEEK_DAYS);
    await writeRaw(STORAGE_KEYS.weekLog, next);
    return next;
  });
}

export async function getDigests() {
  const value = await readRaw(STORAGE_KEYS.digests);
  return Array.isArray(value) ? value : [];
}

export async function saveDigest(digest = {}) {
  const safe = {
    date: String(digest.date || localDateKey()).slice(0, 10),
    at: new Date().toISOString(),
    text: String(digest.text || "").slice(0, 12_000),
    byAi: digest.byAi === true,
    items: (Array.isArray(digest.items) ? digest.items : []).slice(0, 12).map(compactItem).filter((item) => item.id && item.title),
  };
  return serialized(async () => {
    const rest = (await getDigests()).filter((entry) => entry?.date !== safe.date);
    await writeRaw(STORAGE_KEYS.digests, [safe, ...rest].sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_DIGESTS));
    return safe;
  });
}

// Fila do que a IA ainda vai preparar: fica gravada porque o navegador desliga o
// segundo plano quando quer, e o trabalho precisa continuar de onde parou.
export async function getQueue() {
  const value = await readRaw(STORAGE_KEYS.queue);
  return { translate: onlyIds(value?.translate), enrich: onlyIds(value?.enrich) };
}

export async function saveQueue(queue = {}) {
  return serialized(() => writeRaw(STORAGE_KEYS.queue, { translate: (queue.translate || []).slice(0, 250), enrich: (queue.enrich || []).slice(0, 40) }));
}

export async function getHealth() {
  const value = await readRaw(STORAGE_KEYS.health);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

const RETRY_BASE_MS = 30 * 60_000;
const RETRY_MAX_MS = 6 * 3_600_000;

// Fonte que falha seguido espera cada vez mais (30 min, 1 h, 2 h... até 6 h) para não insistir com quem pediu calma.
export async function recordHealth(results = [], now = Date.now()) {
  return serialized(async () => {
    const health = await getHealth();
    for (const { id, name, ok, count, message } of Array.isArray(results) ? results : []) {
      const failures = ok ? 0 : (health[id]?.failures || 0) + 1;
      health[id] = {
        name, ok, count, message, failures,
        at: new Date(now).toISOString(),
        lastOk: ok ? new Date(now).toISOString() : health[id]?.lastOk || "",
        retryAt: ok ? 0 : now + Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (failures - 1)),
      };
    }
    await writeRaw(STORAGE_KEYS.health, health);
    return health;
  });
}

export async function getVisit() {
  return String((await readRaw(STORAGE_KEYS.visit)) || "");
}

export async function saveVisit(at = new Date().toISOString()) {
  return serialized(async () => { await writeRaw(STORAGE_KEYS.visit, at); return at; });
}

export const BACKUP_FORMAT = "central-ia-copia";

// Cópia de segurança: a chave de API e o endereço da IA nunca saem daqui. O arquivo
// costuma ir para nuvem ou e-mail, e endereço de provedor às vezes carrega segredo.
export async function buildBackup(feedIds = []) {
  const { apiKey: _apiKey, endpointUrl: _endpointUrl, ...settings } = await getSettings(feedIds);
  return {
    format: BACKUP_FORMAT, version: 1, createdAt: new Date().toISOString(),
    settings, taste: await getTaste(), saved: await getSaved(), readIds: await getReadIds(), digests: await getDigests(),
    // Salvos da versão 0.1 que ainda esperam a notícia reaparecer.
    favorites: onlyIds(await readRaw(STORAGE_KEYS.favorites)),
  };
}

const onOff = (on, word = "ligada") => (on ? word : word.replace("lig", "deslig"));
const hostsOf = (feeds) => { const hosts = feeds.map((feed) => { try { return new URL(feed.url).hostname; } catch { return "endereço inválido"; } }); return hosts.length ? `${hosts.slice(0, 3).join(", ")}${hosts.length > 3 ? ` e mais ${hosts.length - 3}` : ""}` : "nenhuma"; };
// O que gasta a chave ou decide de onde vêm as notícias: a cópia pode ter sido feita por outra pessoa, e só troca isto depois do sim.
// Cada um diz, na pergunta, o valor que viria da cópia: a pessoa decide vendo o que troca.
const ASKED_SETTINGS = [
  ["model", (value) => `o modelo da IA (“${value.slice(0, 60)}”)`],
  ["dailyTokenLimit", (value) => `o limite diário de gasto (${value.toLocaleString("pt-BR")} tokens)`],
  ["autoEnrich", (value) => `a análise automática (${onOff(value)})`],
  ["autoTranslate", (value) => `a tradução automática (${onOff(value)})`],
  ["browserAi", (value) => `a IA grátis do navegador (${onOff(value)})`],
  ["digestEnabled", (value) => `o resumo do dia automático (${onOff(value, "ligado")})`],
  ["enabledFeeds", (value) => `as fontes ligadas (${value.length})`],
  ["customFeeds", (value) => `a lista de fontes adicionadas (${hostsOf(value)})`],
];

// A lista de fontes conhecidas anda junto com a de fontes ligadas: uma sem a outra religaria o que a pessoa desligou.
function settingsOf(backup, asked) {
  if (backup?.format !== BACKUP_FORMAT || !backup.settings || typeof backup.settings !== "object") throw new Error("Este arquivo não é uma cópia da Central IA. Escolha o arquivo “central-ia-copia” que você baixou em Ajustes.");
  const isAsked = (key) => key === "knownSources" || ASKED_SETTINGS.some(([name]) => name === key);
  return Object.fromEntries(Object.entries(backup.settings).filter(([key]) => Object.hasOwn(DEFAULT_SETTINGS, key) && key !== "apiKey" && key !== "endpointUrl" && isAsked(key) === asked));
}

// Foto e miniatura fazem o navegador falar com o site que a cópia indicar: também esperam o sim.
const hasPictures = (item) => Boolean(item.image || item.videos.some((video) => video?.thumbnail));
const pictureless = (item) => ({ ...item, image: "", videos: item.videos.map((video) => ({ ...video, thumbnail: "" })) });
const savedIn = (backup) => Object.values(backup.saved && typeof backup.saved === "object" ? backup.saved : {}).map(normalizeSavedEntry).filter(Boolean);

// A segunda parte da restauração: só roda depois de a pessoa aceitar a troca.
export async function restoreAskedSettings(backup, feedIds = []) {
  const asked = settingsOf(backup, true);
  await updateSettings((current) => ({ ...current, ...asked }), feedIds);
  await serialized(async () => {
    const saved = await readSaved();
    for (const { item } of savedIn(backup)) {
      const mine = saved[item.id]?.item;
      // Só completa a notícia que está sem foto: a foto que já existe aqui fica.
      if (!mine || hasPictures(mine) || !hasPictures(item)) continue;
      const thumbnails = new Map(item.videos.map((video) => [video?.videoId, video?.thumbnail]));
      saved[item.id].item = { ...mine, image: item.image, videos: mine.videos.map((video) => ({ ...video, thumbnail: thumbnails.get(video?.videoId) || "" })) };
    }
    await writeRaw(STORAGE_KEYS.saved, saved);
  });
}

// Tudo passa pelos mesmos filtros da gravação normal: arquivo alterado não injeta campo estranho.
export async function restoreBackup(backup, feedIds = []) {
  const known = settingsOf(backup, false);
  const current = await getSettings(feedIds), wanted = normalizeSettings({ ...current, ...settingsOf(backup, true) }, feedIds);
  const text = (value) => JSON.stringify(Array.isArray(value) && value.every((entry) => typeof entry === "string") ? [...value].sort() : value);
  const asks = ASKED_SETTINGS.filter(([key]) => text(wanted[key]) !== text(current[key])).map(([key, label]) => label(wanted[key]));
  await updateSettings((now) => ({ ...now, ...known, onboarded: true }), feedIds);
  const incoming = savedIn(backup);
  let quotesLeft = 0, pictures = 0;
  const restored = await serialized(async () => {
    const saved = await readSaved();
    let count = 0;
    const wanted = new Map(Object.values(backup.saved || {}).map((entry) => [entry?.item?.id, readQuotes(entry?.quotes)]));
    for (const entry of incoming.sort((a, b) => b.savedAt.localeCompare(a.savedAt))) {
      const { id } = entry.item;
      if (!saved[id] && Object.keys(saved).length >= MAX_SAVED) continue;
      // O que a pessoa escreveu neste navegador vale mais que a cópia; a cópia só completa o que falta.
      const quotes = readQuotes([...(saved[id]?.quotes || []), ...(wanted.get(id) || [])]);
      quotesLeft += Math.max(0, quotes.length - MAX_QUOTES);
      saved[id] = saved[id] ? { ...saved[id], collection: saved[id].collection || entry.collection, note: saved[id].note || entry.note, quotes: quotes.slice(0, MAX_QUOTES) } : { ...entry, item: pictureless(entry.item) };
      if (!hasPictures(saved[id].item) && hasPictures(entry.item)) pictures += 1;
      count += 1;
    }
    await writeRaw(STORAGE_KEYS.saved, saved);
    return count;
  });
  if (onlyIds(backup.favorites).length) await addIds(STORAGE_KEYS.favorites, backup.favorites.slice(0, MAX_SAVED), MAX_SAVED);
  await markRead(backup.readIds);
  await serialized(async () => {
    const current = normalizeTaste(await readRaw(STORAGE_KEYS.taste)), copy = normalizeTaste(backup.taste);
    // Um pedido vale mais que uma simples abertura; entre dois pedidos, vale o deste navegador.
    const own = Object.entries(current.signals).filter(([id, signal]) => signal.way || !copy.signals[id]?.way);
    // "Esquecer tudo" vai junto na cópia: sem isso, os salvos antigos ensinariam tudo de novo.
    const since = [current.since, Date.parse(copy.since) <= Date.now() ? copy.since : ""].sort().at(-1);
    await writeRaw(STORAGE_KEYS.taste, trimTaste({ since, signals: { ...copy.signals, ...Object.fromEntries(own) } }));
  });
  // O resumo de um dia que já existe aqui fica: a cópia só completa os dias que faltam.
  const days = new Set((await getDigests()).map((digest) => digest?.date));
  for (const digest of Array.isArray(backup.digests) ? backup.digests.slice(0, MAX_DIGESTS) : []) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(digest?.date) && !days.has(digest.date)) await saveDigest(digest);
  }
  if (pictures) asks.push(pictures === 1 ? "a foto de 1 notícia salva" : `as fotos de ${pictures.toLocaleString("pt-BR")} notícias salvas`);
  return { saved: restored, left: incoming.length - restored, ...(quotesLeft && { quotesLeft }), ...(asks.length && { asks }) };
}

export async function clearLocalData() {
  const keys = [...Object.values(STORAGE_KEYS), ...LEGACY_KEYS];
  return serialized(async () => {
    const storage = chromeStorage();
    if (storage) return storage.remove(keys);
    try { keys.forEach((key) => globalThis.localStorage?.removeItem(key)); } catch { /* noop */ }
  });
}
