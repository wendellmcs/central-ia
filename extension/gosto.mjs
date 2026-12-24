// O gosto da pessoa: o que ela pediu, salvou e abriu vira peso por fonte, tema e palavra. Tudo fica neste
// navegador, e cada peso pode ser mostrado em palavras. Nada aqui grava nem mexe na tela.
import { COMMON_WORDS, clusterStoriesLocally, mentionsTerm } from "./sources.mjs";

export const TOPICS = { models: "Modelos", tools: "Ferramentas", research: "Estudos", business: "Negócios", other: "Outros" };

const DAY_MS = 86_400_000;
const ASKED = 1, KEPT = 0.4, OPENED = 0.1;
// Em dois meses, um sinal vale metade: gosto muda.
const HALF_LIFE = 60;
// Abaixo disto não é gosto, é acaso.
const NEUTRAL = 0.15;

const plain = (word) => word.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/\p{M}/gu, "");
export const topicOf = (item) => clusterStoriesLocally([{ ...item, id: item.id || "x" }])[0]?.key || "other";

export function tasteWords(title = "") {
  const words = new Map();
  for (const [word] of String(title).matchAll(/[\p{L}\p{N}][\p{L}\p{N}.-]*[\p{L}\p{N}]/gu)) {
    const key = plain(word);
    if (key.length <= 3 || COMMON_WORDS.has(key) || !/\p{L}/u.test(key) || words.has(key)) continue;
    // A maiúscula do começo da frase não faz da palavra um nome.
    words.set(key, !words.size && title.trimStart().startsWith(word) && !/.\p{Lu}|\d/u.test(word) ? word.toLocaleLowerCase("pt-BR") : word);
  }
  return [...words.values()].slice(0, 12);
}

// O que se guarda de uma notícia para aprender com ela.
export const signalOf = (item) => ({ sourceId: item.sourceId, source: item.source, topic: topicOf(item), words: tasteWords(item.title) });

export function buildTaste({ signals = {}, since = "", saved = {}, follows = [], learn = true, now = Date.now() } = {}) {
  const sources = new Map(), topics = new Map(), words = new Map(), votes = new Map();
  const add = (map, key, label, weight) => { if (!key) return; const entry = map.get(key) || { label, weight: 0, times: 0 }; entry.weight += weight; entry.times += 1; map.set(key, entry); };
  const count = (signal, weight, at) => {
    const value = weight * 0.5 ** (Math.max(0, now - (Date.parse(at) || now)) / DAY_MS / HALF_LIFE);
    add(sources, signal.sourceId, signal.source || signal.sourceId, value);
    if (signal.topic !== "other") add(topics, signal.topic, TOPICS[signal.topic], value);
    for (const word of signal.words) add(words, plain(word), word, value);
  };
  for (const [id, signal] of Object.entries(signals)) {
    if (signal.way) votes.set(id, signal.way);
    if (signal.way || learn) count(signal, signal.way ? ASKED * signal.way : OPENED, signal.at);
  }
  // Salvo sem dizer nada também conta, menos o que é anterior a "Esquecer tudo".
  if (learn) for (const [id, entry] of Object.entries(saved)) if (!votes.has(id) && entry.savedAt > since) count(signalOf(entry.item), KEPT, entry.savedAt);
  // Nome próprio diz algo já no primeiro sinal; palavra comum, só quando se repete.
  for (const [key, { label, times }] of words) if (times < 2 && !/\p{Lu}|\d/u.test(label)) words.delete(key);
  return { sources, topics, words, votes, follows, known: new Map(), empty: ![sources, topics, words].some((map) => map.size) && !follows.length };
}

const strength = (entry, scale) => (entry ? Math.tanh(entry.weight / scale) : 0);

export function tasteOf(taste, item) {
  if (taste.empty) return { score: 0, parts: [] };
  const known = taste.known.get(item.id);
  if (known) return known;
  const parts = [];
  const push = (kind, label, value) => { if (value) parts.push({ kind, label, value }); };
  push("voto", "", taste.votes.get(item.id) || 0);
  for (const term of taste.follows) if (mentionsTerm(item, term)) { push("seguido", term, 0.7); break; }
  push("fonte", item.source || item.sourceId, 0.9 * strength(taste.sources.get(item.sourceId), 1.5));
  const topic = topicOf(item);
  push("tema", TOPICS[topic], 0.4 * strength(taste.topics.get(topic), 2));
  tasteWords(item.title).map((word) => [word, 0.5 * strength(taste.words.get(plain(word)), 1)]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3)
    .forEach(([word, value]) => push("palavra", word, value));
  const score = Math.max(-2, Math.min(2, parts.reduce((sum, { value }) => sum + value, 0)));
  const result = { score, parts };
  taste.known.set(item.id, result);
  return result;
}

// Recebe por relevância e devolve por gosto. Uma em cada quatro vem de fora dele, para ninguém ficar preso
// ao que já gosta; o que a pessoa pediu menos não conta como novidade.
export function blend(items, taste, { count = items.length, perSource = Infinity } = {}) {
  if (taste.empty) return items.slice(0, count);
  const rated = items.map((item, index) => { const { score } = tasteOf(taste, item); return { item, score, value: score + 1 - index / items.length }; });
  const chosen = new Set(), used = new Map();
  const take = (entries, wanted, limit) => {
    const taken = [];
    for (const entry of entries) {
      if (taken.length >= wanted) break;
      const { sourceId } = entry.item, times = used.get(sourceId) || 0;
      if (chosen.has(entry) || times >= limit) continue;
      chosen.add(entry); used.set(sourceId, times + 1); taken.push(entry);
    }
    return taken;
  };
  const fresh = take(rated.filter(({ score }) => Math.abs(score) < NEUTRAL), Math.ceil(count / 4), perSource);
  const best = [...rated].sort((a, b) => b.value - a.value), room = count - fresh.length;
  const liked = take(best, room, perSource);
  // Poucas fontes: melhor repetir uma do que deixar buraco.
  liked.push(...take(best, room - liked.length, Infinity));
  const mixed = [];
  while (liked.length || fresh.length) mixed.push((mixed.length % 4 === 3 && fresh.length) || !liked.length ? fresh.shift() : liked.shift());
  return mixed.map(({ item }) => item);
}

export function reasonsFor(taste, item) {
  const { score, parts } = tasteOf(taste, item);
  if (taste.empty) return [];
  const words = { voto: (_, up) => (up ? "Você pediu mais notícias como esta." : "Você pediu menos notícias como esta."), seguido: (label) => `Você segue “${label}”.`,
    fonte: (label, up) => (up ? `Você costuma gostar de ${label}.` : `Você pediu menos de ${label}.`), tema: (label, up) => `O tema ${label} ${up ? "costuma interessar a você" : "interessa menos a você"}.`,
    palavra: (label, up) => `Fala de “${label}”, que ${up ? "costuma interessar a você" : "você pediu menos"}.` };
  const told = parts.filter(({ value }) => Math.abs(value) >= 0.05).map(({ kind, label, value }) => words[kind](label, value > 0));
  return Math.abs(score) < NEUTRAL ? [...told, "Tem pouca ligação com o seu gosto: serve para variar."] : told;
}

export function learned(taste) {
  const all = [["fonte", taste.sources, 0.3], ["tema", taste.topics, 0.5], ["palavra", taste.words, 0.6]]
    .flatMap(([kind, map, least]) => [...map.values()].filter(({ weight }) => Math.abs(weight) >= least).map(({ label, weight }) => ({ kind, label, weight })))
    .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  return { up: all.filter(({ weight }) => weight > 0).slice(0, 12), down: all.filter(({ weight }) => weight < 0).slice(0, 12) };
}
