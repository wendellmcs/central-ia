import { SORTS, TOPICS, app, isNew, isRead, isSaved, listItems, shown, state, viewLabel } from "./state.mjs";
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
  renderList();
  document.getElementById("lista-corpo").scrollTop = 0;
}

function createRow(item, seen) {
  const saved = isSaved(item.id);
  const photo = safeImage(item.image, "linha-foto");
  return el(`li.linha${isRead(item.id) ? ".lida" : ""}`, { dataset: { id: item.id } },
    el("div.linha-meta", {},
      isNew(item) && !isRead(item.id) && el("span.etiqueta", {}, "Nova"),
      el("span.fonte", {}, item.source || "Análise guardada"),
      item.publishedAt && timeTag(item.publishedAt),
      item.sourceCount > 1 && el("span", {}, `+${plural(item.sourceCount - 1, "fonte", "fontes")}`),
      item.score > 0 && el("span", { title: "Votos ou estrelas na origem" }, `▲ ${formatNumber(item.score)}`),
      iconButton("salvar", saved ? "Remover dos salvos" : "Salvar", () => app.toggleSaved(item), { "aria-pressed": String(saved) })),
    el("div.linha-texto", {},
      el("button.linha-abrir", { onclick: () => app.select(item.id, { open: true }), lang: seen.translated || item.lang === "pt" ? undefined : "en" }, seen.title),
      seen.summary && el("p.linha-resumo", {}, seen.summary)),
    photo);
}

// Reaproveita a linha que não mudou: a lista se redesenha sem piscar as imagens nem perder a rolagem.
function rowFor(item) {
  const seen = shown(item);
  const signature = JSON.stringify([seen, item.source, item.sourceCount, item.score, item.image, isSaved(item.id), isRead(item.id), isNew(item), timeAgo(item.publishedAt), item.lang, item.url]);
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

export function renderList() {
  const box = document.getElementById("lista-corpo");
  const before = visible;
  const items = listItems();
  visible = items.map((item) => item.id);
  const { scrollTop } = box;
  const focused = box.contains(document.activeElement) ? document.activeElement : null;
  const focusId = focused?.closest(".linha")?.dataset.id;
  const focusClass = focused?.classList.contains("botao-icone") ? ".botao-icone" : ".linha-abrir";
  if (items.length) {
    let list = box.querySelector(":scope > ul");
    if (!list) { list = el("ul"); box.replaceChildren(list); }
    arrange(list, items.map(rowFor));
  } else box.replaceChildren(emptyState());
  box.scrollTop = scrollTop;
  if (focused) {
    // A linha em foco pode ter saído da lista: o teclado segue na que ficou no lugar dela.
    const id = visible.includes(focusId) ? focusId : visible[Math.min(Math.max(0, before.indexOf(focusId)), visible.length - 1)];
    (id && box.querySelector(`[data-id="${CSS.escape(id)}"] ${focusClass}`) || box).focus({ preventScroll: true });
  }
  if (rows.size > 600) for (const id of [...rows.keys()]) if (!visible.includes(id)) rows.delete(id);
  const status = document.getElementById("situacao");
  if (status) {
    const { generatedAt } = state.data.snapshot;
    const text = state.refreshing ? "Buscando notícias…" : `${plural(items.length, "notícia", "notícias")}${generatedAt ? ` · atualizado ${timeAgo(generatedAt)}` : ""}`;
    if (status.textContent !== text) status.textContent = text;
  }
}

export function scrollToSelected() {
  document.querySelector(".linha.ativa")?.scrollIntoView({ block: "nearest" });
}
