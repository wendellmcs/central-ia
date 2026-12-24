import { isMuted } from "../sources.mjs";
import { searchArchive } from "../arquivo.mjs";
import { GROUPS, SORTS, TOPICS, app, caseOf, follows, isNew, newOrder, isRead, isSaved, listItems, matchesQuery, shown, state, topicOf, viewLabel } from "./state.mjs";
import { arrange, button, el, formatNumber, icon, iconButton, plural, safeImage, timeAgo, timeTag } from "./dom.mjs";

const rows = new Map();
let visible = [];
export const visibleIds = () => visible;

const option = (current) => ([value, label]) => el("option", { value, selected: value === current }, label);

export function renderListHeader() {
  const { snapshot } = state.data;
  const failures = (snapshot.health || []).filter((entry) => !entry.ok).length;
  const top = document.getElementById("lista-topo");
  const focused = top.contains(document.activeElement) ? document.activeElement : null;
  const caret = focused?.id === "busca" ? focused.selectionStart : null;
  top.replaceChildren(
    el("div.titulo-linha", {},
      iconButton("menu", "Abrir o menu", app.openMenu, { className: "botao-icone so-estreito", id: "abrir-menu" }),
      el("h1", {}, viewLabel()),
      state.view.startsWith("seguir:") && iconButton("fechar", `Deixar de seguir ${viewLabel()}`, () => app.unfollow(viewLabel()), { id: "deixar-seguir" }),
      app.canOpenPanel() && iconButton("painel", "Abrir no painel lateral", app.openPanel),
      iconButton("lida", "Marcar todas desta lista como lidas", app.markAllRead),
      iconButton("atualizar", "Atualizar notícias (R)", app.refresh, { id: "atualizar", "aria-busy": state.refreshing ? "true" : undefined })),
    el("div.busca", {}, icon("busca"),
      el("input", { type: "search", id: "busca", value: state.query, placeholder: "Buscar nas notícias", "aria-label": "Buscar nas notícias", oninput: (event) => { state.query = event.target.value; refilter(); } })),
    el("div.filtros", {},
      el("select", { "aria-label": "Tema", id: "tema-noticia", onchange: (event) => { state.topic = event.target.value; refilter(); } }, ...[["", "Todos os temas"], ...Object.entries(TOPICS)].map(option(state.topic))),
      el("select", { "aria-label": "Ordem", id: "ordem", onchange: (event) => { state.sort = event.target.value; refilter(); } }, ...Object.entries(SORTS).map(option(state.sort)))),
    el("div.situacao", {},
      el("span", { id: "situacao", role: "status" }),
      failures > 0 && el("button", { type: "button", onclick: () => app.go("ajustes", "fontes") }, plural(failures, "fonte falhou", "fontes falharam"))),
  );
  if (!focused?.id) return;
  const again = document.getElementById(focused.id);
  again?.focus({ preventScroll: true });
  if (caret !== null) again?.setSelectionRange(caret, caret);
}

// Outra busca, tema ou ordem é outra lista: começa do topo.
function refilter() {
  newOrder();
  renderList();
  document.getElementById("lista-corpo").scrollTop = 0;
}

const quoteCount = (id) => state.data.saved[id]?.quotes?.length || 0;
function createRow(item, seen) {
  const saved = isSaved(item.id), quotes = quoteCount(item.id);
  const photo = safeImage(item.image, "linha-foto");
  return el(`li.linha${isRead(item.id) ? ".lida" : ""}`, { dataset: { id: item.id } },
    el("div.linha-meta", {},
      isNew(item) && !isRead(item.id) && el("span.etiqueta", {}, "Nova"),
      el("span.fonte", {}, item.source || "Análise guardada"),
      item.publishedAt && timeTag(item.publishedAt),
      item.sourceCount > 1 && el("span", {}, `+${plural(item.sourceCount - 1, "fonte", "fontes")}`),
      caseOf(item.id).length > 1 && el("span", {}, `${caseOf(item.id).length} no mesmo assunto`),
      quotes > 0 && el("span", {}, plural(quotes, "trecho marcado", "trechos marcados")),
      item.score > 0 && el("span", { title: "Votos ou estrelas na origem" }, `▲ ${formatNumber(item.score)}`),
      iconButton("salvar", saved ? "Remover dos salvos" : "Salvar", () => app.toggleSaved(item), { "aria-pressed": String(saved) }),
      item.sourceId && iconButton("mais", "Mais ações", (event) => app.itemMenu(item, event.currentTarget), { "aria-haspopup": "true" })),
    el("div.linha-texto", {},
      el("button.linha-abrir", { onclick: () => app.select(item.id, { open: true }), lang: seen.translated || item.lang === "pt" ? undefined : "en" }, el("span", {}, seen.title)),
      seen.summary && el("p.linha-resumo", {}, seen.summary)),
    photo);
}

// Reaproveita a linha que não mudou: a lista se redesenha sem piscar as imagens nem perder a rolagem.
function rowFor(item) {
  const seen = shown(item);
  const signature = JSON.stringify([seen, item.source, item.sourceCount, caseOf(item.id).length, item.score, item.image, isSaved(item.id), quoteCount(item.id), isRead(item.id), isNew(item), timeAgo(item.publishedAt), item.lang, item.url]);
  let row = rows.get(item.id);
  if (row?.signature !== signature) { row = { signature, node: createRow(item, seen) }; rows.set(item.id, row); }
  const active = item.id === state.selectedId;
  row.node.classList.toggle("ativa", active);
  const opener = row.node.querySelector(".linha-abrir");
  if (active) opener.setAttribute("aria-current", "true"); else opener.removeAttribute("aria-current");
  return row.node;
}

const EMPTY = {
  // Estas duas dependem das fontes: só valem quando há notícia na Central.
  novas: ["novas", "Nada novo desde a sua última visita", "Quando chegar notícia, ela aparece aqui."],
  "nao-lidas": ["lida", "Você leu tudo", "Volte mais tarde ou atualize agora."],
  salvos: ["salvar", "Nenhuma notícia salva", "Use a tecla S ou o marcador ao lado da notícia. Ela fica guardada mesmo depois de sair da lista."],
  colecao: ["colecao", "Coleção vazia", "Escolha esta coleção em uma notícia salva."],
  leituras: ["leitura", "Nenhuma análise ainda", "Abra uma notícia e escolha “Analisar com IA”. O resultado fica guardado aqui."],
};

export function emptyState() {
  const { snapshot, settings } = state.data;
  const [kind] = state.view.split(":");
  if (state.query || state.topic) return message("busca", "Nada encontrado", "Tente outra palavra ou outro tema.", button("Limpar a busca", () => { state.query = ""; state.topic = ""; renderListHeader(); renderList(); }));
  if (EMPTY[kind] && (snapshot.items.length || !["novas", "nao-lidas"].includes(kind))) return message(...EMPTY[kind], kind === "nao-lidas" && button("Atualizar", app.refresh));
  if (state.refreshing) return el("div", { "aria-hidden": "true" }, ...Array.from({ length: 6 }, () => el("div.osso")));
  if (!settings.enabledFeeds.length && !settings.customFeeds.length) return message("ajustes", "Todas as fontes estão desligadas", "Ligue ao menos uma para receber notícias.", button("Escolher fontes", () => app.go("ajustes", "fontes"), { kind: "primario" }));
  if (snapshot.status === "error") return message("alerta", "As fontes não responderam", "Confira sua conexão com a internet e tente de novo.", button("Tentar de novo", app.refresh, { kind: "primario" }));
  return message("hoje", "Nenhuma notícia por aqui", `Nada foi publicado no período de ${plural(settings.hours, "hora", "horas")}. Você pode ampliar o período em Ajustes.`, button("Atualizar", app.refresh, { kind: "primario" }));
}

export const message = (iconName, title, text, action) => el("div.vazio", {}, icon(iconName), el("h2", {}, title), el("p", {}, text), action);

const OLDER_MAX = 50;
let older = { key: "", items: [] };
let olderTimer = 0;

// Só as listas de notícias alcançam o que já saiu delas; salvos e análises não saem.
function findOlder(again = false) {
  const { view, query, topic } = state;
  const term = view.startsWith("seguir:") && view.slice(7);
  const group = term ? { test: (item) => follows(item, term) } : GROUPS[view.replace("grupo:", "")];
  const key = query.trim().length > 1 && (view === "hoje" || group) ? JSON.stringify([view, query.trim(), topic, state.data.settings.mutedTerms]) : "";
  if (key === older.key && !again) return;
  clearTimeout(olderTimer);
  const search = older = { key, items: [], pending: Boolean(key) };
  if (!key) return;
  // Espera a pessoa parar de digitar.
  olderTimer = setTimeout(async () => {
    try {
      search.items = await searchArchive((item) => matchesQuery(item, query) && (!group || group.test(item)) && (!topic || topicOf(item) === topic) && !isMuted(item, state.data.settings.mutedTerms), { limit: 300 });
      for (const item of search.items) state.archived.set(item.id, item);
    } catch { search.failed = true; }
    search.pending = false;
    if (search === older && !document.getElementById("lista").hidden) app.render();
  }, 200);
}

function olderSection(items, box) {
  const section = box.querySelector(":scope > .mais-antigas") || el("section.mais-antigas", {}, el("h2", {}, "Mais antigas"), el("p.suave", { role: "status" }), el("ul"));
  const [, status, list] = section.children;
  const text = older.pending ? "Procurando nas notícias antigas…" : older.failed ? "Não deu para consultar as notícias antigas. " : !items.length ? "Nenhuma notícia antiga com estas palavras." : items.length === OLDER_MAX ? `As ${OLDER_MAX} mais recentes. Use mais palavras para chegar às outras.` : "Já saíram da lista, mas continuam guardadas aqui.";
  if (status.textContent !== text || older.failed) status.replaceChildren(text, older.failed ? button("Tentar de novo", () => { findOlder(true); renderList(); }, { kind: "texto", id: "tentar-antigas" }) : "");
  arrange(list, items.map(rowFor));
  return section;
}

export function renderList() {
  const box = document.getElementById("lista-corpo");
  const before = visible;
  const items = listItems();
  findOlder();
  const current = new Set(state.data.snapshot.items.map((item) => item.id));
  const old = older.items.filter((item) => !current.has(item.id)).slice(0, OLDER_MAX);
  visible = [...items, ...old].map((item) => item.id);
  const { scrollTop } = box;
  const focused = box.contains(document.activeElement) ? document.activeElement : null;
  const focusId = focused?.closest(".linha")?.dataset.id;
  const focusClass = focused?.matches("[aria-haspopup]") ? "[aria-haspopup]" : focused?.classList.contains("botao-icone") ? ".botao-icone" : ".linha-abrir";
  const parts = [];
  if (items.length) {
    const list = box.querySelector(":scope > ul") || el("ul");
    arrange(list, items.map(rowFor));
    parts.push(list);
  }
  // "Nada encontrado" só depois de procurar em tudo.
  if (older.key && (items.length || old.length || older.pending || older.failed)) parts.push(olderSection(old, box));
  arrange(box, parts.length ? parts : [emptyState()]);
  box.scrollTop = scrollTop;
  if (focused?.isConnected) focused.focus({ preventScroll: true });
  else if (focused) {
    // A linha em foco pode ter saído da lista: o teclado segue na que ficou no lugar dela.
    const id = visible.includes(focusId) ? focusId : visible[Math.min(Math.max(0, before.indexOf(focusId)), visible.length - 1)];
    (id && box.querySelector(`[data-id="${CSS.escape(id)}"] ${focusClass}`) || box).focus({ preventScroll: true });
  }
  if (rows.size > 600) for (const id of [...rows.keys()]) if (!visible.includes(id)) rows.delete(id);
  const status = document.getElementById("situacao");
  if (status) {
    const { generatedAt } = state.data.snapshot;
    const text = state.refreshing ? "Buscando notícias…" : `${plural(items.length, "notícia", "notícias")}${old.length ? ` e ${plural(old.length, "antiga", "antigas")}` : ""}${generatedAt ? ` · atualizado ${timeAgo(generatedAt)}` : ""}`;
    if (status.textContent !== text) status.textContent = text;
  }
}

export function scrollToSelected() {
  document.querySelector(".linha.ativa")?.scrollIntoView({ block: "nearest" });
}
