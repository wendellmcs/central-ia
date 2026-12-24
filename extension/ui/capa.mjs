// A capa: manchete, destaques e blocos por assunto. Cada notícia aparece uma vez só.
import { hasSubstance, pickHighlights } from "../sources.mjs";
import { renderMarkdown } from "../markdown.mjs";
import { localDateKey } from "../storage.mjs";
import { GROUPS, app, byTaste, caseOf, feedItems, hasTaste, isRead, shown, state } from "./state.mjs";
import { button, el, icon, iconButton, plural, safeImage, timeAgo, timeTag } from "./dom.mjs";
import { emptyState } from "./list.mjs";
import { canSpeak, play, speaks, stopSpeaking } from "./voice.mjs";
import { digestTrack, newsTracks } from "./tocador.mjs";

const CARDS = 4, BRIEF = 5, PER_GROUP = 4;
// Foto menor que isto, esticada, fica borrada: melhor só o texto.
const MIN_WIDTH = { manchete: 480, cartao: 200 };

let order = [];
export const frontIds = () => order;

// Imagem de repositório e de estudo é um cartaz com o próprio título: não conta como foto.
const pictured = (item) => /^https:/.test(item.image || "") && !["open-source", "research"].includes(item.kind);

function choose() {
  // De cada assunto entra só a primeira, com a contagem; as outras estão na leitura e na lista.
  const told = new Set();
  const items = feedItems().filter((item) => { if (told.has(item.id)) return false; caseOf(item.id).forEach((other) => told.add(other.id)); return true; });
  const count = 1 + CARDS + BRIEF;
  // Com gosto aprendido, escolhe entre mais candidatas; sem ele, vale só a relevância.
  const pick = (options) => (hasTaste() ? byTaste(pickHighlights(items, { ...options, count: 4 * count }), { count, perSource: 2 }) : pickHighlights(items, { ...options, count }));
  const today = pick();
  // De madrugada ou com poucas fontes, um dia só não enche a capa.
  const best = today.length > CARDS ? today : pick({ since: 0 });
  // A manchete precisa ter o que contar: foto e texto, ou ao menos texto.
  const full = best.filter(hasSubstance);
  const lead = full.find(pictured) || full[0] || best[0];
  const rest = best.filter((item) => item !== lead);
  // Só com título não enche um cartão: vai para a coluna.
  const weight = (item) => 2 * pictured(item) + hasSubstance(item);
  const cards = [...rest].sort((a, b) => weight(b) - weight(a)).slice(0, CARDS);
  const brief = rest.filter((item) => !cards.includes(item));
  const used = new Set(best);
  const groups = Object.entries(GROUPS).map(([id, { label, test }]) => {
    const all = items.filter(test);
    const picked = all.filter((item) => !used.has(item)).slice(0, PER_GROUP);
    if (picked.length < 2 && all.length > picked.length) return null;
    picked.forEach((item) => used.add(item));
    return picked.length ? { id, label, total: feedItems().filter(test).length, picked } : null;
  }).filter(Boolean);
  return { lead, cards, brief, groups };
}

// Os destaques de agora, mesmo com outra tela aberta.
export const highlightIds = () => { const { lead, cards, brief } = choose(); return lead ? [lead, ...cards, ...brief].map((item) => item.id) : []; };

// A peça que não mudou é a mesma: a tradução chega aos poucos e a foto não pode piscar a cada vez.
const pieces = new Map();
function story(item, kind, heading) {
  const seen = shown(item), read = isRead(item.id), key = `${kind}|${item.id}`;
  const signature = JSON.stringify([seen, read, item.source, item.sourceCount, caseOf(item.id).length, item.image, item.lang, timeAgo(item.publishedAt)]);
  const known = pieces.get(key);
  if (known?.signature === signature) return known.node;
  const photo = kind === "titulo" || !pictured(item) ? null : safeImage(item.image, "foto");
  photo?.addEventListener("load", () => { if (photo.naturalWidth < MIN_WIDTH[kind]) photo.remove(); });
  const node = el(`article.${kind}${read ? ".lida" : ""}`, { dataset: { id: item.id } }, photo,
    el("div.texto", {},
      el(heading, {}, el("button.abrir", { id: `capa-${item.id}`, onclick: () => app.select(item.id, { open: true }), lang: seen.translated || item.lang === "pt" ? undefined : "en" }, el("span", {}, seen.title))),
      kind !== "titulo" && seen.summary && el("p.resumo", {}, seen.summary),
      el("p.credito", {}, el("strong", {}, item.source), item.publishedAt && timeTag(item.publishedAt), item.sourceCount > 1 && el("span", {}, `+${plural(item.sourceCount - 1, "fonte", "fontes")}`), caseOf(item.id).length > 1 && el("span", {}, `${caseOf(item.id).length} no mesmo assunto`))));
  pieces.set(key, { signature, node });
  return node;
}

const LISTEN = "capa";
function listen({ lead, cards, brief }, digest) {
  if (speaks(LISTEN)) stopSpeaking();
  else play(LISTEN, [...newsTracks([lead, ...cards, ...brief]), ...(digest ? [digestTrack(digest)] : [])]);
}

const today = () => { const text = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }); return text.charAt(0).toUpperCase() + text.slice(1); };

export function frontPage() {
  const { snapshot, digests } = state.data;
  const front = choose();
  const { lead, cards, brief, groups } = front;
  const digest = digests.find((entry) => entry.date === localDateKey() && entry.text);
  order = lead ? [lead, ...cards, ...brief, ...groups.flatMap(({ picked }) => picked)].map((item) => item.id) : [];
  const speaking = speaks(LISTEN);
  const top = el("header.pagina-topo.capa-topo", {},
    iconButton("menu", "Abrir o menu", app.openMenu, { className: "botao-icone so-estreito", id: "menu-capa" }),
    el("h1", {}, today()),
    el("span.suave.capa-situacao", { role: "status" }, state.refreshing ? "Buscando notícias…" : snapshot.generatedAt ? `Atualizado ${timeAgo(snapshot.generatedAt)}` : ""),
    lead && canSpeak() && button(speaking ? "Parar" : "Ouvir o dia", () => listen(front, digest), { iconName: speaking ? "parar" : "ouvir", id: "ouvir-dia" }),
    iconButton("atualizar", "Atualizar notícias (R)", app.refresh, { id: "atualizar-capa", "aria-busy": state.refreshing ? "true" : undefined }));
  if (!lead) return [top, emptyState()];
  if (pieces.size > 400) for (const [key] of pieces) if (!order.includes(key.slice(key.indexOf("|") + 1))) pieces.delete(key);
  return [top, el("div.capa-corpo", {},
    el("div.capa-abertura", {},
      story(lead, "manchete", "h2"),
      (digest || brief.length > 0) && el("section.minuto", {}, el("h2", {}, "O dia em 1 minuto"),
        digest ? [renderMarkdown(el("div.prosa"), digest.text, digest.items), el("p.ajuda", {}, "Escrito por IA. Pode conter erros: confira nas fontes.")]
          : brief.map((item) => story(item, "titulo", "h3")))),
    cards.length > 0 && el("div.capa-cartoes", {}, ...cards.map((item) => story(item, "cartao", "h2"))),
    digest && brief.length > 0 && el("section.capa-tambem", {}, el("h2", {}, "Também hoje"), el("div.capa-tambem-lista", {}, ...brief.map((item) => story(item, "titulo", "h3")))),
    el("div.capa-assuntos", {}, ...groups.map(({ id, label, total, picked }) => el("section.bloco-assunto", {},
      el("div.bloco-topo", {}, el("h2", {}, label), el("button.ver-todas", { id: `ver-${id}`, onclick: () => app.go(`grupo:${id}`), "aria-label": `Ver ${plural(total, "notícia", "notícias")}: ${label}` }, "Ver ", String(total), icon("seguir"))),
      ...picked.map((item, index) => story(item, index === 0 && pictured(item) ? "cartao" : "titulo", "h3"))))),
  )];
}
