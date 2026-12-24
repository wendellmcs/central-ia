// Liga as partes da tela: navegação, atalhos e o que muda no armazenamento.
import { mentionsTerm } from "./sources.mjs";
import { reasonsFor, signalOf, tasteWords } from "./gosto.mjs";
import { STORAGE_KEYS } from "./storage.mjs";
import { app, applyStorageChanges, caseOf, findItem, inBoth, isRead, isSaved, newOrder, shown, sourceName, state, taste } from "./ui/state.mjs";
import { busy, button, el, iconButton, openMenu, plural, send, timeAgo, toast } from "./ui/dom.mjs";
import { renderMenu } from "./ui/menu.mjs";
import { renderList, renderListHeader, scrollToSelected, visibleIds } from "./ui/list.mjs";
import { markSelection, renderReader, trackOf } from "./ui/reader.mjs";
import { frontIds, frontPage } from "./ui/capa.mjs";
import { askPage, digestPage, showDigest, videosPage } from "./ui/pages.mjs";
import { goTo, redraw, settingsPage } from "./ui/settings.mjs";
import { prepareFeed } from "./ui/preparo.mjs";
import { drawPlayer } from "./ui/tocador.mjs";
import { canSpeak, enqueue, events as voice, setVoice, stopSpeaking, togglePause } from "./ui/voice.mjs";
import { welcome } from "./ui/welcome.mjs";

const PAGES = { capa: frontPage, resumo: digestPage, videos: videosPage, perguntar: askPage, ajustes: settingsPage };
const root = document.getElementById("app");
const page = document.getElementById("pagina");
const dialog = document.getElementById("dialogo");
const isPage = () => Object.hasOwn(PAGES, state.view) && !state.reading;

let normalWindow = null;
let inTab = true;

function drawPage() {
  const { scrollTop } = page;
  const typed = document.getElementById("pergunta")?.value;
  const focusId = page.contains(document.activeElement) ? document.activeElement.id : "";
  page.replaceChildren(...PAGES[state.view]());
  page.scrollTop = scrollTop;
  if (typed && state.view === "perguntar") document.getElementById("pergunta").value = typed;
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
}

function layout() {
  document.getElementById("lista").hidden = isPage() || state.reading;
  document.getElementById("leitura").hidden = isPage();
  page.hidden = !isPage();
  if (isPage()) root.dataset.tela = "pagina"; else if (state.reading) root.dataset.tela = "materia"; else if (["pagina", "materia"].includes(root.dataset.tela)) root.dataset.tela = "lista";
}

// Trocar a peça entre apertar e soltar engole o clique: todo desenho espera o botão subir.
let pressed = false, owed = false;
// Só o botão principal clica; o direito abre o menu do navegador, que pode engolir o soltar.
addEventListener("pointerdown", ({ button, ctrlKey }) => { pressed = button === 0 && !ctrlKey; }, true);
const release = () => {
  pressed = false;
  // Depois do clique, que vem logo em seguida.
  setTimeout(() => { if (owed) app.render(); if (touchedSince.size) drawChanges(); });
};
for (const name of ["pointerup", "pointercancel"]) addEventListener(name, release, true);
// Sem captura: só a janela perdendo o foco, não cada campo.
addEventListener("blur", release);

app.render = () => {
  owed = pressed;
  if (pressed) return;
  renderMenu();
  layout();
  if (isPage()) { drawPage(); return; }
  if (!state.reading) renderList();
  renderReader();
};

// A leitura em voz alta passou de uma notícia para outra: só refaz as telas que têm botão de ouvir.
voice.changed = (more) => {
  drawPlayer();
  if (more && !(isPage() && !["capa", "resumo"].includes(state.view))) app.render();
};
voice.failed = (text) => toast(text);
app.listenLater = (item) => busy(null, async () => { const answer = enqueue(await trackOf(item)); if (answer === "queued") toast("Entrou na fila"); if (answer === "already") toast("Já está na fila"); });

app.go = (view, section) => {
  newOrder();
  const changed = state.view !== view;
  state.view = view;
  state.reading = false;
  root.classList.remove("menu-aberto");
  if (!isPage()) { state.query = ""; state.topic = ""; root.dataset.tela = "lista"; }
  layout();
  if (!isPage()) renderListHeader();
  app.render();
  if (changed) { page.scrollTop = 0; document.getElementById("lista-corpo").scrollTop = 0; }
  if (section) goTo(section);
  else if (changed) (isPage() ? page : document.getElementById("lista-corpo")).focus({ preventScroll: true });
};

// Mostra o erro e diz se deu certo: ninguém anuncia sucesso do que não gravou.
const quiet = (promise) => promise.then(() => true, (error) => { toast(error.message); return false; });

let frontScroll = 0;

app.select = (id, { open = false } = {}) => {
  const item = findItem(id);
  if (item) state.archived.set(id, item);
  state.selectedId = id;
  if (state.view === "capa") { if (!state.reading) frontScroll = page.scrollTop; state.reading = true; } else if (open) root.dataset.tela = "leitura";
  if (!isRead(id)) { state.data.readIds = [...state.data.readIds, id]; quiet(send("MARK_READ", { ids: [id] })).then((ok) => { if (!ok) { state.data.readIds = state.data.readIds.filter((entry) => entry !== id); app.render(); } }); }
  if (open) noteOpened(item);
  app.render();
  scrollToSelected();
  if (state.reading || (open && matchMedia("(max-width: 720px)").matches)) document.getElementById("leitura").focus({ preventScroll: true });
};

app.back = () => {
  if (state.reading) {
    state.reading = false;
    app.render();
    page.scrollTop = frontScroll;
    (document.getElementById(`capa-${state.selectedId}`) || page).focus({ preventScroll: true });
    return;
  }
  root.dataset.tela = "lista";
  document.querySelector(".linha.ativa .linha-abrir")?.focus();
};

// Notícia antiga traz a tradução junto; ao salvar, ela volta para onde os salvos a procuram.
const keepTranslation = (item) => isSaved(item.id) || !item.translation || quiet(send("SAVE_TRANSLATIONS", { entries: [{ id: item.id, ...item.translation }] }));
app.toggleSaved = async (item) => {
  const before = state.data.saved[item.id];
  if (!await keepTranslation(item)) return;
  if (!await quiet(send("TOGGLE_SAVED", { item }))) return;
  if (before) toast("Removida dos salvos", { label: "Desfazer", run: async () => { await quiet(send("TOGGLE_SAVED", { item })); await quiet(send("UPDATE_SAVED", { id: item.id, collection: before.collection, note: before.note, quotes: before.quotes })); } });
  else toast("Salva");
};

app.mark = async (item, quote) => {
  if (!await keepTranslation(item)) return;
  const { saved, repeated } = await send("ADD_QUOTE", { item, quote });
  getSelection().removeAllRanges();
  if (repeated) { toast("Este trecho já estava marcado"); return; }
  toast(saved ? "Trecho marcado. A notícia foi para os salvos." : "Trecho marcado", { label: "Desfazer", run: async () => { if (saved) await quiet(send("TOGGLE_SAVED", { item })); else await quiet(send("REMOVE_QUOTE", { id: item.id, quote })); } });
};
app.unmark = async (item, quote) => {
  if (await quiet(send("REMOVE_QUOTE", { id: item.id, quote }))) toast("Marca retirada", { label: "Desfazer", run: () => quiet(send("ADD_QUOTE", { item, quote })) });
};

const signal = (item, way) => ({ ...signalOf(inBoth(item)), way });
const noteOpened = (item) => { if (item?.sourceId && item.kind !== "reading" && state.data.settings.learn && !state.data.taste.signals[item.id]) send("TASTE", { id: item.id, signal: signal(item, 0) }).catch(() => {}); };

app.vote = async (item, way) => {
  const before = state.data.taste.signals[item.id] || null;
  const undo = before?.way === way;
  if (!await quiet(send("TASTE", { id: item.id, signal: undo ? null : signal(item, way) }))) return;
  if (undo) toast("Pedido desfeito");
  else toast(`Anotado: ${way > 0 ? "mais" : "menos"} disto. A capa muda na próxima vez que você a abrir.`, { label: "Desfazer", run: () => quiet(send("TASTE", { id: item.id, signal: before, undo: true })) });
};

const changeFollow = (term, remove) => send("CHANGE_TERM", { list: "followTerms", term, remove });
app.unfollow = async (term) => {
  if (!await quiet(changeFollow(term, true))) return;
  if (state.view === `seguir:${term}`) app.go("hoje");
  toast(`Você não segue mais “${term}”`, { label: "Desfazer", run: () => quiet(changeFollow(term)) });
};
app.follow = (item) => {
  const follow = (term) => busy(null, async () => {
    if (!term) { input.focus(); return; }
    await changeFollow(term);
    app.closeDialog();
    toast(`Seguindo “${term}”. Está no menu.`, { label: "Ver", run: () => app.go(`seguir:${term}`) });
  });
  const input = el("input", { type: "text", id: "palavra-seguir", maxLength: 60, placeholder: "Ex.: robótica", onkeydown: (event) => { if (event.key === "Enter") follow(input.value.trim()); } });
  // Nome próprio costuma ser o assunto: vem primeiro.
  const named = (word) => Number(/^\p{Lu}|\d/u.test(word));
  const ideas = tasteWords(shown(item).title).sort((a, b) => named(b) - named(a)).slice(0, 5);
  app.dialog("Seguir um assunto", el("p.suave", {}, "O assunto ganha um lugar no menu, com tudo o que citar a palavra."),
    ideas.length > 0 && el("div.acoes", { id: "ideias-seguir" }, ...ideas.map((word) => button(word, () => follow(word)))),
    el("label.campo", {}, el("span", {}, "Outra palavra ou expressão"), input), el("div.acoes", {}, button("Seguir", () => follow(input.value.trim()), { kind: "primario", id: "confirmar-seguir" })));
  input.focus();
};

app.why = (item) => {
  const loud = (item.score || 0) + 2 * (item.comments || 0) >= 50;
  app.dialog("Por que estou vendo isto?", el("ul", { id: "motivos" }, ...[
    `Vem de ${item.source}, uma das suas fontes.`, item.publishedAt && `Foi publicada ${timeAgo(item.publishedAt)}. As mais novas sobem.`,
    item.lang === "pt" && "Já é em português.", item.sourceCount > 1 && `${plural(item.sourceCount, "fonte publicou", "fontes publicaram")} a mesma notícia.`,
    caseOf(item.id).length > 1 && `Há ${caseOf(item.id).length} notícias sobre o mesmo assunto.`, loud && "Teve muitos votos ou comentários na origem.",
    ...reasonsFor(taste(), inBoth(item))].filter(Boolean).map((text) => el("li", {}, text))),
  el("p.ajuda", {}, "Seu gosto muda a capa e a ordem “Para você”. As outras ordens não o usam."),
  el("div.acoes", {}, button("Ver o que a Central aprendeu", () => { app.closeDialog(); app.go("ajustes", "gosto"); }, { id: "ver-gosto" })));
};

app.itemMenu = (item, opener) => {
  const way = state.data.taste.signals[item.id]?.way;
  openMenu(opener, [
    canSpeak() && ["fila", "Ouvir em seguida", "linha-ouvir", () => app.listenLater(item)],
    ["gostei", "Mais disto", "linha-mais", () => app.vote(item, 1), String(way === 1)], ["naoGostei", "Menos disto", "linha-menos", () => app.vote(item, -1), String(way === -1)],
    ["adicionar", "Seguir assunto", "linha-seguir", () => app.follow(item)], ["silenciar", "Silenciar assunto ou fonte", "linha-silenciar", () => app.mute(item)],
    ["duvida", "Por que estou vendo isto?", "linha-por-que", () => app.why(item)]]);
};

app.toggleRead = (id) => quiet(send("TOGGLE_READ", { id }));

app.markAllRead = async () => {
  const ids = visibleIds().filter((id) => !isRead(id));
  if (!ids.length) { toast("Tudo nesta lista já está lido"); return; }
  if (!await quiet(send("MARK_READ", { ids }))) return;
  toast(plural(ids.length, "notícia marcada como lida", "notícias marcadas como lidas"), { label: "Desfazer", run: async () => { for (const id of ids.filter(isRead)) await quiet(send("TOGGLE_READ", { id })); } });
};

app.refresh = async () => {
  if (state.refreshing) return;
  state.refreshing = true;
  if (!isPage()) renderListHeader();
  app.render();
  try {
    const snapshot = await send("REFRESH_NOW");
    if (snapshot.status === "error") toast("As fontes não responderam. Confira sua conexão.");
  } catch (error) { toast(error.message); }
  state.refreshing = false;
  if (!isPage()) renderListHeader();
  app.render();
};

app.mute = (item) => {
  const input = el("input", { type: "text", id: "palavra-silenciar", maxLength: 60, placeholder: "Ex.: criptomoeda" });
  const muteWord = () => busy(null, async () => {
    const term = input.value.trim();
    if (!term) { input.focus(); return; }
    await send("CHANGE_TERM", { list: "mutedTerms", term });
    app.closeDialog();
    toast(mentionsTerm(item, term) ? `“${term}” silenciada` : `“${term}” silenciada. Esta notícia não usa a palavra e continua na lista.`, { label: "Desfazer", run: () => quiet(send("CHANGE_TERM", { list: "mutedTerms", term, remove: true })) });
  });
  input.addEventListener("keydown", (event) => { if (event.key === "Enter") muteWord(); });
  const builtIn = state.data.settings.enabledFeeds.includes(item.sourceId);
  const custom = state.data.settings.customFeeds.some((feed) => feed.id === item.sourceId && feed.enabled);
  const turn = (on) => (custom ? send("TOGGLE_CUSTOM_FEED", { id: item.sourceId, enabled: on })
    : send("TOGGLE_SOURCE", { ids: [item.sourceId], enabled: on }));
  app.dialog("Ver menos disto",
    el("label.campo", {}, el("span", {}, "Silenciar uma palavra"), input),
    el("div.acoes", {}, button("Silenciar palavra", muteWord, { kind: "primario" }),
      (builtIn || custom) && button(`Desligar ${sourceName(item.sourceId)}`, () => busy(null, async () => { await turn(false); app.closeDialog(); toast(`${sourceName(item.sourceId)} desligada`, { label: "Desfazer", run: () => quiet(turn(true)) }); }))));
  input.focus();
};

app.openMenu = () => { root.classList.add("menu-aberto"); document.querySelector("#menu button").focus(); };
const closeMenu = () => { if (!root.classList.contains("menu-aberto")) return false; root.classList.remove("menu-aberto"); [...document.querySelectorAll(".so-estreito")].find((node) => node.checkVisibility())?.focus(); return true; };
document.getElementById("cortina").addEventListener("click", closeMenu);

app.dialog = (title, ...content) => {
  dialog.replaceChildren(el("div.dialogo-corpo", {}, el("div.dialogo-topo", {}, el("h2", { id: "dialogo-titulo" }, title), iconButton("fechar", "Fechar", () => dialog.close())), ...content));
  if (!dialog.open) dialog.showModal();
};
app.closeDialog = () => dialog.close();

const KEYS = [["J", "Próxima notícia"], ["K", "Notícia anterior"], ["S", "Salvar ou remover dos salvos"], ["M", "Marcar como lida ou não lida"], ["O", "Abrir a notícia original"], ["R", "Buscar notícias"], ["P", "Pausar ou continuar a voz"], ["T", "Marcar o trecho selecionado"], ["/", "Ir para a busca"], ["Esc", "Voltar ou fechar"], ["?", "Mostrar esta lista"]];
app.showShortcuts = async () => {
  const commands = await chrome.commands.getAll();
  const labels = { _execute_action: "Abrir a Central de qualquer página", "abrir-painel": "Abrir no painel lateral" };
  app.dialog("Atalhos do teclado", el("dl.teclas", {}, ...[...KEYS, ...commands.map(({ name, shortcut }) => [shortcut || "sem atalho", labels[name]])].flatMap(([key, label]) => [el("dt", {}, el("kbd", {}, key)), el("dd", {}, label)])));
};

// O painel só abre ao lado de uma janela comum e exige o clique: a janela é descoberta antes.
async function findNormalWindow() {
  normalWindow = (await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null))?.id || null;
}
app.canOpenPanel = () => Boolean(chrome.sidePanel?.open && inTab && normalWindow);
app.openPanel = () => chrome.sidePanel.open({ windowId: normalWindow }).catch(() => toast("Abra uma janela comum do navegador e tente de novo."));

app.applyAppearance = () => {
  const { theme, readingSize, voiceRate, voiceName } = state.data.settings;
  setVoice({ rate: voiceRate, name: voiceName });
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.size = readingSize;
  try { localStorage.setItem("central-ia.tema", theme); } catch { /* só serve para a tela não piscar */ }
};

app.reload = async () => {
  state.data = await send("GET_STATE");
  app.applyAppearance();
  app.render();
};

function move(step) {
  const front = state.view === "capa";
  const ids = front ? frontIds().filter((id) => findItem(id)) : visibleIds();
  if ((isPage() && !front) || !ids.length) return;
  const at = ids.indexOf(state.selectedId);
  const next = ids[at < 0 ? 0 : Math.min(ids.length - 1, Math.max(0, at + step))];
  if (next !== state.selectedId || ["lista", "pagina"].includes(root.dataset.tela)) app.select(next, { open: root.dataset.tela === "leitura" });
}

const SHORTCUTS = {
  j: () => move(1), k: () => move(-1), r: () => app.refresh(), "?": () => app.showShortcuts(), p: togglePause, t: markSelection,
  "/": () => { if (isPage() || state.reading) app.go("hoje"); root.dataset.tela = "lista"; document.getElementById("busca").focus(); },
  s: (item) => item && app.toggleSaved(item), m: (item) => item && app.toggleRead(item.id),
  o: (item) => item?.url && document.querySelector(".leitura-barra a")?.click(),
};

document.addEventListener("keydown", (event) => {
  if (dialog.open || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
  // Menu aberto: o Esc é dele, e letra solta não age na notícia de trás.
  if (document.querySelector(".mais-menu:popover-open")) return;
  const typing = event.target.closest?.("input:not([type=checkbox], [type=radio]), textarea, select");
  if (event.key === "Escape") {
    if (closeMenu()) return;
    if (typing) { event.target.blur(); return; }
    if (["leitura", "materia"].includes(root.dataset.tela)) app.back();
    return;
  }
  if (typing) return;
  const action = SHORTCUTS[event.key.toLowerCase()];
  if (!action) return;
  event.preventDefault();
  action(isPage() ? null : findItem(state.selectedId));
});

function openFromHash() {
  const [kind, raw = ""] = location.hash.slice(1).split("=");
  if (!kind) return;
  history.replaceState(null, "", location.pathname);
  let target = "";
  try { target = decodeURIComponent(raw); } catch { return; }
  if (kind === "ajustes") app.go("ajustes");
  if (kind === "resumo") { showDigest(target); app.go("resumo"); }
  if (["noticia", "salva"].includes(kind)) {
    app.go(kind === "salva" ? "salvos" : "hoje");
    if (findItem(target)) app.select(target, { open: true }); else toast("Esta notícia já saiu da lista.");
  }
}
window.addEventListener("hashchange", openFromHash);

// Texto digitado e ainda não gravado: redesenhar a página o apagaria. Some sozinho quando a parte é refeita.
page.addEventListener("input", ({ target }) => { if (target.matches("[type=text], [type=url], [type=password], #ia-empresa")) target.dataset.rascunho = ""; });
page.addEventListener("input", () => { if (fromOutside && state.view === "ajustes" && !hasDraft()) { fromOutside = false; drawPage(); } });
const hasDraft = (where = "") => [...page.querySelectorAll(`${where} [data-rascunho]`)].some((field) => field.value);

let pending = 0, fromOutside = false;
const touchedSince = new Set();
// Refazer a página desmancharia o texto que a pessoa está selecionando: espera a seleção acabar.
const selecting = () => { const selection = getSelection(); return !selection.isCollapsed && page.contains(selection.anchorNode); };
document.addEventListener("selectionchange", () => { if (touchedSince.size && !selecting()) drawChanges(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !state.data) return;
  // Apagaram tudo em outra janela: recomeça do zero em vez de mostrar o que não existe mais.
  if (Object.values(changes).some((change) => change.newValue === undefined)) { location.reload(); return; }
  applyStorageChanges(changes).forEach((field) => touchedSince.add(field));
  // O foco vale na hora em que a mudança chega, não quando a tela é desenhada.
  if (changes[STORAGE_KEYS.settings] && !document.hasFocus()) fromOutside = true;
  if (touchedSince.size) drawChanges();
});

function drawChanges() {
  if (pending) return;
  pending = requestAnimationFrame(() => {
    pending = 0;
    if (pressed) return;
    const fields = new Set(touchedSince);
    touchedSince.clear();
    const outside = fromOutside;
    // Com texto por gravar, o desenho espera o campo ficar vazio.
    fromOutside = outside && state.view === "ajustes" && hasDraft();
    if (fields.has("settings")) app.applyAppearance();
    renderMenu();
    if (fields.has("snapshot") || fields.has("settings")) prepareFeed();
    // Mudança feita em outra janela: os controles daqui acompanham.
    if (state.view === "ajustes" && outside && !hasDraft()) { drawPage(); return; }
    if (state.view === "ajustes" && fields.has("taste") && !hasDraft("#sec-gosto")) redraw("gosto");
    if (state.view === "ajustes") { if (fields.has("health") && !page.querySelector("input:focus") && !hasDraft("#sec-fontes")) redraw("fontes"); return; }
    // Análise pronta não aparece em nenhuma página inteira: refazê-la só tiraria a seleção de quem está lendo.
    if (state.view === "perguntar" || page.querySelector("iframe") || (isPage() && fields.size === 1 && fields.has("readings"))) return;
    if (isPage() && selecting()) { fields.forEach((field) => touchedSince.add(field)); return; }
    if (isPage()) { drawPage(); return; }
    if (state.reading) { renderReader(); return; }
    if ((fields.has("snapshot") || fields.has("health")) && document.activeElement?.id !== "busca") renderListHeader();
    renderList();
    renderReader();
  });
}

document.addEventListener("visibilitychange", () => { if (!document.hidden && state.data) { send("VISITED").catch(() => {}); if (!isPage() && !state.reading) renderList(); } });
window.addEventListener("focus", findNormalWindow);
window.addEventListener("pagehide", stopSpeaking);

async function start() {
  state.data = await send("GET_STATE");
  state.since = state.data.visit;
  inTab = Boolean(await chrome.tabs.getCurrent());
  await findNormalWindow();
  app.applyAppearance();
  app.go(state.data.settings.startView === "lista" ? "hoje" : "capa");
  openFromHash();
  if (!state.data.settings.onboarded) welcome();
  send("VISITED").catch(() => {});
  const { generatedAt } = state.data.snapshot;
  if (!generatedAt || Date.now() - Date.parse(generatedAt) > state.data.settings.refreshMinutes * 60_000) app.refresh();
  else prepareFeed();
}

start().catch((error) => {
  document.getElementById("lista-corpo").replaceChildren(el("div.vazio", {}, el("h2", {}, "A Central não abriu"), el("p", {}, error.message), button("Tentar de novo", () => location.reload(), { kind: "primario" })));
});
