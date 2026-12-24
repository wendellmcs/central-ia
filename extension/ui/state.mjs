// O que a tela sabe e como escolhe o que mostrar. Nada aqui mexe no DOM.
import { ALL_SOURCES, groupStories, isMuted, mentionsTerm } from "../sources.mjs";
import { TOPICS, blend, buildTaste, topicOf } from "../gosto.mjs";
import { STORAGE_KEYS, listReadingItems, translationOf } from "../storage.mjs";

export const state = {
  data: null,
  view: "capa",
  // Notícia aberta a partir da capa: a leitura toma a tela, sem a lista ao lado.
  reading: false,
  topic: "",
  sort: "relevancia",
  query: "",
  selectedId: null,
  // Marca da visita anterior, fixa enquanto a tela está aberta: "novas" não some só porque você olhou.
  since: "",
  refreshing: false,
  originals: new Set(),
  // Antigas que a busca trouxe e notícias abertas agora: continuam na tela mesmo depois de saírem da lista.
  archived: new Map(),
};

// Preenchido por dashboard.js: deixa os módulos de tela pedirem uma ação sem importar uns aos outros.
export const app = {};

export const VIEWS = {
  capa: { label: "Capa", icon: "hoje" },
  hoje: { label: "Lista", icon: "texto" },
  novas: { label: "Novas", icon: "novas" },
  "nao-lidas": { label: "Não lidas", icon: "naoLida" },
  salvos: { label: "Salvos", icon: "salvar" },
  leituras: { label: "Análises da IA", icon: "leitura" },
  resumo: { label: "Resumo do dia", icon: "resumo" },
  videos: { label: "Vídeos", icon: "video" },
};

export const GROUPS = {
  brasil: { label: "Brasil", test: (item) => item.lang === "pt" },
  imprensa: { label: "Imprensa", test: (item) => item.kind === "press" },
  oficial: { label: "Empresas de IA", test: (item) => item.kind === "official" },
  comunidade: { label: "Comunidade", test: (item) => item.kind === "community" },
  pesquisa: { label: "Pesquisa", test: (item) => item.kind === "research" },
  codigo: { label: "Código aberto", test: (item) => item.kind === "open-source" },
  minhas: { label: "Minhas fontes", test: (item) => item.kind === "custom" },
};

export { TOPICS, topicOf };

export const SORTS = { relevancia: "Relevância", voce: "Para você", recentes: "Mais recentes", comentadas: "Mais comentadas" };

const KINDS = { official: "Oficial", press: "Imprensa", community: "Comunidade", research: "Pesquisa", "open-source": "Código aberto", custom: "Minha fonte", page: "Página guardada", reading: "Análise guardada" };
export const kindLabel = (item) => KINDS[item.kind] || "Notícia";

const fold = (text) => String(text || "").toLocaleLowerCase("pt-BR").normalize("NFD").replace(/\p{M}/gu, "");

// Título e resumo como a pessoa vê: em português quando há tradução, no original se ela pediu.
export function shown(item) {
  const translated = item.lang === "pt" || state.originals.has(item.id) ? null : translationOf(state.data.translations, item.id) || item.translation;
  return { title: translated?.title || item.title, summary: translated?.summary || item.summary, translated: Boolean(translated?.title) };
}

export const isSaved = (id) => Boolean(state.data.saved[id]);
export const isRead = (id) => state.data.readIds.includes(id);
export const isNew = (item) => Boolean(state.since && item.arrivedAt > state.since);

export function matchesQuery(item, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const seen = shown(item);
  const saved = state.data.saved[item.id];
  const text = fold([item.title, item.summary, seen.title, seen.summary, item.source, saved?.note, saved?.collection, ...(saved?.quotes || []).map((quote) => quote.text)].join(" "));
  return words.every((word) => text.includes(word));
}

const byDate = (a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || ""));
const buzz = (item) => (item.score || 0) + 2 * (item.comments || 0);

export function feedItems() {
  const { enabledFeeds, customFeeds, mutedTerms } = state.data.settings;
  const active = new Set([...enabledFeeds, ...customFeeds.filter((feed) => feed.enabled).map((feed) => feed.id)]);
  return state.data.snapshot.items.filter((item) => active.has(item.sourceId) && !isMuted(item, mutedTerms));
}

// As outras notícias do mesmo caso, da mais antiga para a mais nova, com esta no meio. Vale o título em
// português quando já há tradução: é o que aproxima uma fonte brasileira de uma estrangeira.
let cases = { byId: new Map() };
export function caseOf(id) {
  const { snapshot, settings, translations } = state.data;
  if (cases.snapshot !== snapshot || cases.settings !== settings || cases.translations !== translations) {
    const items = feedItems();
    const byId = new Map(items.map((item) => [item.id, item]));
    const groups = groupStories(items.map((item) => { const translated = item.lang === "pt" ? null : translationOf(translations, item.id); return translated?.title ? { ...item, title: translated.title, summary: translated.summary || item.summary } : item; }))
      .map((group) => group.map((item) => byId.get(item.id)).sort((a, b) => byDate(b, a)));
    cases = { snapshot, settings, translations, byId: new Map(groups.flatMap((group) => group.map((item) => [item.id, group]))) };
  }
  return cases.byId.get(id) || [];
}

// A notícia nas duas línguas: assunto e gosto não podem depender de a tradução já ter chegado.
export function inBoth(item) {
  const seen = shown(item);
  return seen.translated ? { ...item, title: `${item.title} ${seen.title}`, summary: `${item.summary || ""} ${seen.summary || ""}` } : item;
}
export const follows = (item, term) => mentionsTerm(inBoth(item), term);

let current = {};
export function taste() {
  const { taste: stored, saved, settings, translations } = state.data;
  if (current.stored !== stored || current.saved !== saved || current.settings !== settings || current.translations !== translations) {
    current = { stored, saved, settings, translations, built: buildTaste({ ...stored, saved, follows: settings.followTerms, learn: settings.learn }) };
  }
  return current.built;
}

// Abrir uma notícia já ensina algo; a ordem só muda na próxima visita, senão a lista se embaralharia na leitura.
let ordering = null;
export const newOrder = () => { ordering = null; };
// Vale a primeira resposta da visita, mesmo que ela seja "ainda não há gosto".
function visitTaste() {
  const { snapshot } = state.data;
  if (ordering?.snapshot !== snapshot) ordering = { snapshot, taste: taste() };
  return ordering.taste;
}
export function byTaste(items, options) {
  const known = visitTaste();
  const original = new Map(items.map((item) => [item.id, item]));
  return blend(known.empty ? items : items.map(inBoth), known, options).map((item) => original.get(item.id));
}
export const hasTaste = () => !visitTaste().empty;

// O nome da coleção é livre e pode ter dois-pontos: só o primeiro separa.
const splitView = (view) => { const [kind] = view.split(":"); return [kind, view.slice(kind.length + 1)]; };

function viewItems(view) {
  const [kind, name] = splitView(view);
  const savedEntries = Object.values(state.data.saved);
  if (kind === "salvos" || kind === "colecao") {
    return savedEntries.filter((entry) => kind === "salvos" || entry.collection === name)
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt)).map((entry) => entry.item);
  }
  if (view === "leituras") return listReadingItems(state.data.readings, [...savedEntries.map((entry) => entry.item), ...state.data.snapshot.items]);
  const items = feedItems();
  if (view === "novas") return items.filter(isNew);
  if (view === "nao-lidas") return items.filter((item) => !isRead(item.id) || item.id === state.selectedId);
  if (kind === "seguir") return items.filter((item) => follows(item, name));
  if (kind === "grupo" && GROUPS[name]) return items.filter(GROUPS[name].test);
  return items;
}

export function listItems() {
  let items = viewItems(state.view).filter((item) => matchesQuery(item, state.query));
  if (state.topic) items = items.filter((item) => topicOf(item) === state.topic);
  if (state.sort === "recentes") return items.sort(byDate);
  if (state.sort === "comentadas") return items.sort((a, b) => buzz(b) - buzz(a));
  if (state.sort === "voce") return byTaste(items);
  // O segundo plano já entrega por relevância, com o limite por fonte aplicado; salvos vêm do mais recente.
  return items;
}

export function counts() {
  const items = feedItems();
  return {
    hoje: items.length,
    novas: items.filter(isNew).length,
    "nao-lidas": items.filter((item) => !isRead(item.id)).length,
    salvos: Object.keys(state.data.saved).length,
    leituras: Object.values(state.data.readings).filter((reading) => reading.analysis && !reading.auto).length,
    videos: state.data.snapshot.videos.length,
    ...Object.fromEntries(state.data.settings.followTerms.map((term) => [`seguir:${term}`, items.filter((item) => follows(item, term)).length])),
    ...Object.fromEntries(Object.entries(GROUPS).map(([id, group]) => [`grupo:${id}`, items.filter(group.test).length])),
  };
}

export const collections = () => [...new Set(Object.values(state.data.saved).map((entry) => entry.collection).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));

export function findItem(id) {
  return state.data.snapshot.items.find((item) => item.id === id) || state.data.saved[id]?.item
    || state.data.digests.flatMap((digest) => digest.items).find((item) => item.id === id)
    || listReadingItems(state.data.readings).find((item) => item.id === id) || state.archived.get(id) || null;
}

export function viewLabel(view = state.view) {
  const [kind, name] = splitView(view);
  if (kind === "grupo") return GROUPS[name]?.label || VIEWS.hoje.label;
  if (["colecao", "seguir"].includes(kind)) return name;
  return VIEWS[kind]?.label || VIEWS.hoje.label;
}

export const sourceName = (id) => ALL_SOURCES.find((source) => source.id === id)?.name || state.data.settings.customFeeds.find((feed) => feed.id === id)?.name || id;

const FIELD_BY_KEY = {
  [STORAGE_KEYS.snapshot]: "snapshot", [STORAGE_KEYS.settings]: "settings", [STORAGE_KEYS.saved]: "saved", [STORAGE_KEYS.readIds]: "readIds",
  [STORAGE_KEYS.translations]: "translations", [STORAGE_KEYS.stories]: "readings", [STORAGE_KEYS.digests]: "digests", [STORAGE_KEYS.weekLog]: "weekLog",
  [STORAGE_KEYS.health]: "health", [STORAGE_KEYS.usage]: "usage", [STORAGE_KEYS.taste]: "taste",
};

// Mudou no armazenamento, muda na tela, venha da coleta automática ou de outra janela.
// Chave removida não passa por aqui: só acontece ao apagar tudo, e a página recarrega.
export function applyStorageChanges(changes) {
  const touched = [];
  for (const [key, { newValue }] of Object.entries(changes)) {
    const field = FIELD_BY_KEY[key];
    if (!field || !newValue) continue;
    if (field === "settings") {
      const { apiKey, ...settings } = newValue;
      state.data.settings = { ...settings, hasKey: Boolean(apiKey) };
    } else state.data[field] = newValue;
    touched.push(field);
  }
  return touched;
}
