import { hasSubstance, relatedStories } from "../sources.mjs";
import { translationOf } from "../storage.mjs";
import { renderMarkdown } from "../markdown.mjs";
import { analyze, canAnalyze, canTranslate, translateItem, translateParagraphs } from "./ai.mjs";
import { readArticle, requestSite } from "./article.mjs";
import { app, caseOf, collections, feedItems, findItem, isRead, isSaved, kindLabel, shown, state } from "./state.mjs";
import { busy, button, el, iconButton, link, plural, safeImage, send, timeTag, toast } from "./dom.mjs";
import { message } from "./list.mjs";
import { videoCard } from "./pages.mjs";
import { canSpeak, play, speaks, stopSpeaking } from "./voice.mjs";
import { quoteFrom, rangesFor, watchSelection } from "./marcas.mjs";

// Textos completos abertos nesta sessão: { blocks, translated, original, working }.
const articles = new Map();
// Pedidos em andamento, por notícia: a tela pode ser refeita no meio, e o botão novo tem de nascer ocupado.
const running = new Set();
let drawn = "";
let postponed = false;

const box = () => document.getElementById("leitura");
const readingOf = (id) => translationOf(state.data.readings, id);
const needAi = () => toast("Para isso é preciso ligar uma IA. Há uma opção grátis.", { label: "Ligar IA", run: () => app.go("ajustes", "ia") });

const task = (key, item, work) => (event) => busy(event.currentTarget, async () => {
  const id = `${key}|${item.id}`;
  running.add(id);
  try { await work(); } finally { running.delete(id); if (state.selectedId === item.id) renderReader(true); }
});
const busyMark = (key, item) => (running.has(`${key}|${item.id}`) ? "true" : undefined);
// Fonte adicionada pela pessoa pode estar em qualquer idioma; só as da Central são sabidamente em inglês.
const anyLang = (item) => ["custom", "page"].includes(item.kind);
const foreignLang = (item) => (anyLang(item) ? undefined : "en");
const foreignText = (item) => (anyLang(item) ? "Texto em outro idioma." : "Texto em inglês.");

// O que se lê desta notícia: o texto completo, se estiver aberto; senão, título e resumo.
export async function trackOf(item) {
  const seen = shown(item);
  const article = articles.get(item.id);
  const blocks = article && (article.translated && !article.original ? article.translated : article.blocks);
  // Vale o idioma do que vai ser lido: título e texto completo são traduzidos separadamente.
  const portuguese = item.lang === "pt" || (blocks ? blocks !== article.blocks : seen.translated);
  const body = blocks ? blocks.map((block) => block.text).join("\n") : seen.summary;
  // Título que ainda não foi traduzido não entra: a voz em português o leria errado.
  const title = !portuguese ? item.title : item.lang === "pt" || seen.translated ? seen.title : "";
  const text = [title && `${title}.`, body].filter(Boolean).join("\n");
  const lang = portuguese ? "pt-BR" : foreignLang(item) ? "en-US" : (await chrome.i18n.detectLanguage(text).catch(() => null))?.languages.find(({ language }) => language !== "und")?.language || "en-US";
  return { newsId: item.id, title: seen.title, source: item.source, text, lang };
}

const listen = async (item) => { if (speaks(item.id)) stopSpeaking(); else play(item.id, [await trackOf(item)]); };

const markable = () => document.querySelector("#texto-completo .prosa");
export function markSelection() {
  const quote = quoteFrom(getSelection(), markable());
  if (!quote) { toast("Abra o texto completo e selecione o trecho que quer marcar."); return; }
  busy(null, () => app.mark(findItem(state.selectedId), quote));
}
watchSelection(markable, button("Marcar trecho", markSelection, { iconName: "marcar", kind: "primario", id: "marcar", title: "Marcar trecho (T)" }));

async function copy(text) {
  await navigator.clipboard.writeText(text);
  toast("Link copiado");
}

async function share(item) {
  if (!navigator.share) return copy(`${shown(item).title}\n${item.url}`);
  try { await navigator.share({ title: shown(item).title, url: item.url }); } catch (error) { if (error.name !== "AbortError") throw error; }
  return undefined;
}

// O navegador fecha o menu com Esc ou clique fora; aqui só se decide onde ele abre.
function moreMenu(...choices) {
  const menu = el("div.mais-menu", { id: "mais-menu", popover: "auto" }, ...choices.filter(Boolean).map(([iconName, label, id, run]) => button(label, (event) => { menu.hidePopover(); opener.focus(); run(event); }, { iconName, kind: "texto", id })));
  const opener = button("Mais", null, { iconName: "mais", kind: "texto", id: "mais", popoverTargetElement: menu, "aria-haspopup": "true" });
  menu.addEventListener("toggle", ({ newState }) => { if (newState === "open") menu.querySelector("button").focus(); });
  menu.addEventListener("beforetoggle", () => {
    const { left, bottom } = opener.getBoundingClientRect();
    menu.style.top = `${bottom + 4}px`;
    menu.style.left = `${Math.max(8, Math.min(left, innerWidth - 288))}px`;
  });
  return [opener, menu];
}

function toolbar(item) {
  const saved = isSaved(item.id), read = isRead(item.id), speaking = speaks(item.id);
  return el("div.leitura-barra", {},
    iconButton("voltar", state.reading ? "Voltar para a capa (Esc)" : "Voltar para a lista", app.back, { className: "botao-icone voltar", id: "voltar" }),
    button(saved ? "Salva" : "Salvar", () => app.toggleSaved(item), { iconName: "salvar", kind: "texto", "aria-pressed": String(saved), title: saved ? "Remover dos salvos (S)" : "Salvar (S)", id: "salvar" }),
    canSpeak() && button(speaking ? "Parar" : "Ouvir", () => listen(item), { iconName: speaking ? "parar" : "ouvir", kind: "texto", id: "ouvir" }),
    ...moreMenu(
      canSpeak() && !speaking && ["fila", "Ouvir em seguida", "ouvir-depois", () => app.listenLater(item)],
      [read ? "naoLida" : "lida", read ? "Marcar como não lida" : "Marcar como lida", "marcar-lida", () => app.toggleRead(item.id)],
      item.url && ["copiar", "Copiar o link", "copiar-link", () => busy(null, () => copy(item.url))],
      item.url && ["compartilhar", "Compartilhar", "compartilhar", () => busy(null, () => share(item))],
      ["imprimir", "Imprimir ou salvar em PDF", "imprimir", () => window.print()],
      ["silenciar", "Silenciar assunto ou fonte", "silenciar", () => app.mute(item)]),
    el("span.espaco"),
    item.url && link(item.url, "Abrir original", { className: "botao secundario", title: "Abrir no site (O)" }));
}

function translationNote(item) {
  if (item.lang === "pt" || item.kind === "reading") return null;
  const seen = shown(item);
  const flip = () => { if (state.originals.has(item.id)) state.originals.delete(item.id); else state.originals.add(item.id); app.render(); };
  if (seen.translated) return el("p.nota-traducao", {}, "Traduzido por IA.", el("button", { type: "button", id: "ver-original", onclick: flip }, "Ver o original"));
  if (state.originals.has(item.id)) return el("p.nota-traducao", {}, "Texto original.", el("button", { type: "button", id: "ver-original", onclick: flip }, "Ver a tradução"));
  return el("p.nota-traducao", {}, foreignText(item), el("button", { type: "button", id: "traduzir", "aria-busy": busyMark("traduzir", item), onclick: task("traduzir", item, async () => {
    if (!await canTranslate()) { needAi(); return; }
    await translateItem(item);
  }) }, "Traduzir para o português"));
}

async function loadFullText(item) {
  // O pedido de permissão vem primeiro: só vale dentro do clique.
  if (!await requestSite(item.url)) throw new Error("Sem a sua autorização não dá para ler este site aqui. Tente de novo ou use “Abrir original”.");
  articles.set(item.id, { blocks: await readArticle(item) });
  renderReader(true);
}

async function openFullText(item) {
  await loadFullText(item);
  await autoTranslateArticle(item);
}

async function autoTranslateArticle(item) {
  const article = articles.get(item.id);
  if (item.lang !== "pt" && state.data.settings.browserAi && state.data.settings.autoTranslate && await canTranslate()) await translateArticle(item, article);
}

async function translateArticle(item, article) {
  article.working = true;
  renderReader(true);
  try { article.translated = await translateParagraphs(article.blocks); } finally { article.working = false; renderReader(true); }
}

function fullText(item) {
  const article = articles.get(item.id);
  if (!article) return null;
  const blocks = article.translated && !article.original ? article.translated : article.blocks;
  const prose = el("div.prosa", { lang: blocks === article.blocks && item.lang !== "pt" ? foreignLang(item) : undefined });
  const ranges = rangesFor(blocks, state.data.saved[item.id]?.quotes);
  let list = null;
  blocks.forEach(({ tag, text }, index) => {
    const pieces = [];
    let done = 0;
    for (const [from, to] of ranges[index]) { pieces.push(text.slice(done, from), el("mark", {}, text.slice(from, to))); done = to; }
    const node = el(tag, { dataset: { bloco: index } }, ...[...pieces, text.slice(done)].filter(Boolean));
    if (tag !== "li") { list = null; prose.append(node); return; }
    if (!list) prose.append(list = el("ul"));
    list.append(node);
  });
  return el("section.bloco", { id: "texto-completo", tabIndex: -1 }, el("h2", {}, "Texto completo"),
    item.lang !== "pt" && el("p.nota-traducao", { id: "nota-texto", tabIndex: -1, role: "status" }, article.working ? "Traduzindo o texto…"
      : article.translated ? [article.original ? "Texto original." : article.translated.some((block) => block.missing) ? "Traduzido por IA em parte: alguns trechos ficaram no original." : "Traduzido por IA.", el("button", { type: "button", id: "ver-texto-original", onclick: () => { article.original = !article.original; renderReader(true); } }, article.original ? "Ver a tradução" : "Ver o original")]
        : [foreignText(item), el("button", { type: "button", id: "traduzir-texto", onclick: (event) => busy(event.currentTarget, async () => {
          if (!await canTranslate()) { needAi(); return; }
          await translateArticle(item, article);
        }) }, "Traduzir o texto")]),
    prose, article.blocks.cut && el("p.ajuda", {}, "O texto é muito longo e foi cortado aqui. Leia o resto em “Abrir original”."));
}

function savedPanel(item) {
  const entry = state.data.saved[item.id];
  if (!entry) return null;
  const update = (patch) => send("UPDATE_SAVED", { id: item.id, ...patch }).then((answer) => (answer.error ? toast(answer.error) : toast("Guardado"))).catch((error) => toast(error.message));
  const quotes = entry.quotes || [];
  return el("section.bloco.nao-imprime", { id: "guardada" }, el("h2", {}, "Nos seus salvos"),
    quotes.length > 0 && el("div.campo", {}, el("span", { id: "trechos-titulo" }, "Trechos marcados"), el("ul.trechos", { "aria-labelledby": "trechos-titulo" }, ...quotes.map((quote) => el("li", {}, el("blockquote", {}, quote.text),
      iconButton("fechar", "Tirar esta marca", () => app.unmark(item, quote)))))),
    el("label.campo", {}, el("span", {}, "Coleção"), el("input", { type: "text", id: "colecao", value: entry.collection, maxLength: 40, placeholder: "Ex.: Trabalho", list: "colecoes", onchange: (event) => update({ collection: event.target.value }) }),
      el("datalist", { id: "colecoes" }, ...collections().map((name) => el("option", { value: name })))),
    el("label.campo", {}, el("span", {}, "Anotação"), el("textarea", { id: "anotacao", value: entry.note, maxLength: 2000, placeholder: "Só você vê. Fica neste navegador.", onchange: (event) => update({ note: event.target.value }) })));
}

function analysisPanel(item) {
  const reading = readingOf(item.id);
  if (!reading?.analysis) return null;
  return el("section.bloco", { id: "analise" }, el("h2", {}, reading.auto ? "Pontos principais" : "Análise da IA"), renderMarkdown(el("div.prosa"), reading.analysis, [item]),
    el("p.ajuda", {}, reading.auto ? "Preparados pela IA do navegador a partir do resumo da fonte. Podem conter erros: confira na fonte." : "Feita por IA a partir do texto coletado. Pode conter erros: confira na fonte."));
}

function timeline(item) {
  const items = caseOf(item.id);
  if (items.length < 2) return null;
  return el("section.bloco.nao-imprime", { id: "assunto" }, el("h2", {}, "Linha do tempo do assunto"), el("ol.relacionadas.linha-do-tempo", {}, ...items.map((other) => el("li", {},
    el("button", { type: "button", "aria-current": other.id === item.id ? "true" : undefined, onclick: () => app.select(other.id, { open: true }) }, el("small", {}, other.publishedAt && timeTag(other.publishedAt), " · ", other.source, other.id === item.id && " · você está nesta"), shown(other).title)))),
    el("p.ajuda", {}, "Reunidas automaticamente pelos títulos. Pode haver engano."));
}

function tastePanel(item) {
  if (!item.sourceId || item.kind === "reading") return null;
  const way = state.data.taste.signals[item.id]?.way || 0;
  return el("section.bloco.nao-imprime", { id: "gosto" }, el("h2", {}, "Quer ver mais notícias assim?"), el("div.acoes", {},
    button("Mais disto", () => app.vote(item, 1), { iconName: "gostei", id: "mais-disto", "aria-pressed": String(way === 1) }),
    button("Menos disto", () => app.vote(item, -1), { iconName: "naoGostei", id: "menos-disto", "aria-pressed": String(way === -1) }),
    button("Seguir assunto", () => app.follow(item), { iconName: "adicionar", id: "seguir-assunto" }),
    button("Por que estou vendo isto?", () => app.why(item), { kind: "texto", id: "por-que" })));
}

function related(item) {
  const sameCase = new Set(caseOf(item.id));
  const items = relatedStories(item, feedItems().filter((other) => !sameCase.has(other)));
  if (!items.length) return null;
  return el("section.bloco.nao-imprime", {}, el("h2", {}, "Veja também"), el("ul.relacionadas", {}, ...items.map((other) => el("li", {},
    el("button", { type: "button", onclick: () => app.select(other.id, { open: true }) }, shown(other).title, el("small", {}, other.source))))));
}

function sources(item) {
  if (!(item.sources?.length > 1)) return null;
  return el("section.bloco", {}, el("h2", {}, "Quem também publicou"), el("ul.relacionadas", {}, ...item.sources.map((source) => el("li", {}, link(source.url, source.name)))));
}

async function doAnalyze(item) {
  if (!await canAnalyze(item)) { needAi(); return; }
  const mustRead = !hasSubstance(item) && !articles.has(item.id);
  if (mustRead) {
    try {
      if (!item.url) throw new Error("Ela não tem endereço para abrir.");
      await loadFullText(item);
    } catch (error) { throw new Error(`Esta notícia veio quase só com o título, e a IA inventaria o resto. ${error.message}`, { cause: error }); }
  }
  await analyze(item, (articles.get(item.id)?.blocks || []).map((block) => block.text).join("\n"));
  toast("Análise pronta");
  if (mustRead) await autoTranslateArticle(item);
}

// Botão que some quando a ação dá certo: o teclado segue no que entrou no lugar dele.
const FOCUS_NEXT = { traduzir: "ver-original", "ver-original": "traduzir", "traduzir-texto": "nota-texto", "ler-tudo": "texto-completo" };

export function renderReader(force = false) {
  const item = state.selectedId && findItem(state.selectedId);
  if (!item) {
    if (drawn === "vazio") return;
    drawn = "vazio";
    box().replaceChildren(message("leitura", "Escolha uma notícia", "Use J e K para passar de uma para outra."));
    return;
  }
  const seen = shown(item);
  const saved = state.data.saved[item.id];
  const signature = JSON.stringify([item.id, seen, Boolean(saved), saved?.collection, saved?.note, saved?.quotes?.map((quote) => quote.text), speaks(item.id), isRead(item.id), readingOf(item.id)?.at, item.sources?.length, caseOf(item.id).map((other) => shown(other).title), state.data.taste.signals[item.id]?.way || 0, state.reading]);
  if (!force && signature === drawn) return;
  const sameItem = box().dataset.id === item.id;
  // Quem está escrevendo uma anotação não pode perder o texto porque chegou notícia.
  // O desenho fica para quando ela sair do campo; a pausa deixa terminar o clique que tirou o foco.
  if (sameItem && box().querySelector("input:focus, textarea:focus")) {
    if (!postponed) box().addEventListener("focusout", () => setTimeout(() => { postponed = false; renderReader(true); }, 300), { once: true });
    postponed = true;
    return;
  }
  // Refazer a barra fecharia o menu na cara de quem está escolhendo.
  const menu = sameItem && box().querySelector("#mais-menu:popover-open");
  if (menu) { menu.ontoggle = ({ newState }) => { if (newState === "closed") renderReader(true); }; return; }
  drawn = signature;
  const { scrollTop } = box();
  const focused = box().contains(document.activeElement) ? document.activeElement : null;
  const reading = readingOf(item.id);
  const article = articles.get(item.id);
  // Ritmo comum de leitura em silêncio: 200 palavras por minuto.
  const minutes = article && Math.max(1, Math.round(article.blocks.reduce((sum, { text }) => sum + text.split(/\s+/).length, 0) / 200));
  box().dataset.id = item.id;
  box().replaceChildren(toolbar(item), article ? el("div.progresso", { "aria-hidden": "true" }) : "", el("div.materia", {},
    el("div.materia-meta", {}, item.source && el("strong", {}, item.source), el("span", {}, kindLabel(item)), item.publishedAt && timeTag(item.publishedAt), minutes && el("span", {}, `${minutes} min de leitura`), item.comments > 0 && el("span", {}, plural(item.comments, "comentário", "comentários"))),
    el("h1", { lang: seen.translated || item.lang === "pt" ? undefined : foreignLang(item) }, seen.title),
    translationNote(item),
    safeImage(item.image, "materia-foto"),
    seen.summary ? el("div.prosa", { lang: seen.translated || item.lang === "pt" ? undefined : foreignLang(item) }, el("p", {}, seen.summary)) : el("p.suave", {}, item.kind === "page" ? "Você guardou só o título e o endereço desta página." : "Esta fonte não enviou resumo."),
    el("div.acoes", {},
      item.url && !article && button("Ler o texto completo aqui", task("ler", item, () => openFullText(item)), { iconName: "texto", kind: "primario", id: "ler-tudo", "aria-busy": busyMark("ler", item) }),
      item.kind !== "reading" && button(reading?.analysis && !reading.auto ? "Refazer a análise" : "Analisar com IA", task("analisar", item, () => doAnalyze(item)), { iconName: "leitura", id: "analisar", "aria-busy": busyMark("analisar", item) })),
    analysisPanel(item), fullText(item), savedPanel(item),
    item.videos?.length > 0 && el("section.bloco.nao-imprime", {}, el("h2", {}, "Vídeos sobre isto"), el("div.grade-videos", {}, ...item.videos.map((video) => videoCard(video, "h3")))),
    timeline(item), sources(item), tastePanel(item), related(item)));
  box().scrollTop = sameItem ? scrollTop : 0;
  if (sameItem && focused) (document.getElementById(focused.id) || document.getElementById(FOCUS_NEXT[focused.id]) || box()).focus({ preventScroll: true });
}
