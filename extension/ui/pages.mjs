// Páginas inteiras: resumo do dia, vídeos e perguntas.
import { buildWeeklyDigest, createWeeklyPrompt, isMuted, mentionsTerm } from "../sources.mjs";
import { searchArchive } from "../arquivo.mjs";
import { renderMarkdown } from "../markdown.mjs";
import { localDateKey, translationOf } from "../storage.mjs";
import { answerQuestion, askWithKey, canAsk, hasOwnAi } from "./ai.mjs";
import { fileName, toMarkdown } from "./files.mjs";
import { app, feedItems, matchesQuery, shown, state } from "./state.mjs";
import { busy, button, download, el, icon, iconButton, link, safeImage, send, timeTag, toast } from "./dom.mjs";
import { message } from "./list.mjs";
import { speak, speakingId, stopSpeaking } from "./voice.mjs";

export function pageFrame(title, actions, ...content) {
  return [
    el("header.pagina-topo", {}, iconButton("menu", "Abrir o menu", app.openMenu, { className: "botao-icone so-estreito" }), el("h1", {}, title), ...[actions].flat()),
    el("div.pagina-corpo", {}, ...content),
  ];
}

const day = (date) => new Date(`${date}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

let digestDate = "";
// O texto da IA custa caro para jogar fora: fica até a pessoa pedir outro, com a hora em que foi escrito.
let weekText = null;
export const showDigest = (date) => { digestDate = date; };

export const digestSpeech = (digest) => (digest.text ? digest.text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[#*_`]/g, "") : digest.items.map((item) => `${shown(item).title}. ${shown(item).summary.slice(0, 220)}`).join("\n"));

function listenDigest(digest) {
  const id = `resumo-${digest.date}`;
  if (speakingId() === id) stopSpeaking(); else speak(id, digestSpeech(digest), "pt-BR", app.render);
  app.render();
}

function digestItems(digest) {
  return el("ol.relacionadas", {}, ...digest.items.map((item) => el("li", {},
    el("button", { type: "button", onclick: () => { app.go("hoje"); app.select(item.id, { open: true }); } }, shown(item).title, el("small", {}, item.source, item.publishedAt ? " · " : "", item.publishedAt && timeTag(item.publishedAt))))));
}

export function digestPage() {
  const { digests, settings, weekLog } = state.data;
  const make = (force) => (event) => busy(event.currentTarget, async () => {
    const { digest } = await send("BUILD_DIGEST", { force });
    if (!digest) toast("Ainda não há notícias das últimas 24 horas para resumir.");
    digestDate = digest?.date || digestDate;
    app.render();
  });
  const week = digestDate === "semana";
  const digest = week ? null : digests.find((entry) => entry.date === digestDate) || digests[0];
  const choices = el("select", { id: "resumo-data", "aria-label": "Escolher o resumo", onchange: (event) => { digestDate = event.target.value; app.render(); } },
    ...digests.map((entry) => el("option", { value: entry.date, selected: entry === digest }, capital(day(entry.date)))),
    el("option", { value: "semana", selected: week }, "O que mudou na semana"));
  const top = el("div.linha-campos", {}, el("div.campo", {}, choices));

  if (week) {
    const local = buildWeeklyDigest(weekLog);
    if (!local) return pageFrame("Resumo da semana", null, top, message("resumo", "Ainda não há histórico", "A Central guarda os destaques de cada dia. Volte amanhã."));
    const note = weekText && `Escrito por IA às ${weekText.at.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} de ${weekText.at.toLocaleDateString("pt-BR")}, com o que havia até ali. Pode conter erros: confira nas fontes.`;
    return pageFrame("Resumo da semana", iconButton("baixar", "Baixar em Markdown", () => download(fileName("semana", "md"), weekText ? `${weekText.text}\n\n${note}\n` : local, "text/markdown")), top,
      el("div.acoes", {}, button(weekText ? "Escrever de novo" : "Escrever com IA", (event) => busy(event.currentTarget, async () => {
        if (!hasOwnAi()) { toast("O texto da semana precisa de uma IA com chave.", { label: "Ligar IA", run: () => app.go("ajustes", "ia") }); return; }
        weekText = { text: await askWithKey("resumo da semana", createWeeklyPrompt(weekLog)), at: new Date() };
        app.render();
      }), { iconName: "leitura" })),
      note && el("p.ajuda", {}, note),
      renderMarkdown(el("div.prosa"), weekText?.text || local));
  }
  if (!digest) {
    return pageFrame("Resumo do dia", null, message("resumo", "Seu primeiro resumo", settings.digestEnabled ? `Ele fica pronto todo dia às ${settings.digestTime}. Se o navegador estiver fechado, sai quando você abrir.` : "O resumo automático está desligado em Ajustes, mas você pode criar um agora.", button("Criar agora", make(false), { kind: "primario", id: "criar-resumo" })));
  }
  const isToday = digest.date === localDateKey();
  const hasToday = digests.some((entry) => entry.date === localDateKey());
  const speaking = speakingId() === `resumo-${digest.date}`;
  return pageFrame("Resumo do dia", [
    iconButton(speaking ? "parar" : "ouvir", speaking ? "Parar de ouvir" : "Ouvir em voz alta", () => listenDigest(digest)),
    iconButton("baixar", "Baixar em Markdown", () => download(fileName(`resumo-${digest.date}`, "md"), digest.text || toMarkdown(`Resumo de ${day(digest.date)}`, digest.items.map((item) => ({ ...item, ...shown(item) }))), "text/markdown")),
    iconButton("imprimir", "Imprimir ou salvar em PDF", () => window.print()),
  ],
  top,
  isToday && el("div.acoes", {}, button("Refazer agora", make(true), { iconName: "atualizar" })),
  !hasToday && el("div.acoes", {}, button("Criar o resumo de hoje", make(false), { kind: "primario", id: "criar-resumo" })),
  digest.text && renderMarkdown(el("div.prosa"), digest.text),
  digest.text && el("p.ajuda", {}, "Escrito por IA. Pode conter erros: confira nas fontes."),
  el("section.secao", {}, el("h2", {}, digest.text ? "Notícias usadas" : `Os destaques de ${day(digest.date)}`), digestItems(digest)));
}

export function videoCard(video, heading = "h2") {
  const title = (state.originals.has("videos") ? null : translationOf(state.data.translations, `vid:${video.videoId}`)?.title) || video.title;
  const frame = el("button.video-quadro", { "aria-label": `Reproduzir: ${title}`, onclick: () => {
    // O player só é carregado depois do clique: até aí nada vai para o YouTube além da miniatura.
    frame.replaceWith(el("div.video-quadro", {}, el("iframe", { src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(video.videoId)}?autoplay=1&hl=pt-BR&cc_lang_pref=pt`, title, allow: "autoplay; encrypted-media; picture-in-picture; fullscreen", allowFullscreen: true })));
  } }, safeImage(video.thumbnail, "capa"), icon("tocar"));
  return el("div.video", {}, frame, el(heading, {}, title),
    el("p.suave", {}, video.channelName, " · ", timeTag(video.publishedAt), " · ", link(`https://www.youtube.com/watch?v=${encodeURIComponent(video.videoId)}`, "Abrir no YouTube")));
}

export function videosPage() {
  const { videos } = state.data.snapshot;
  const [top, body] = pageFrame("Vídeos", iconButton("atualizar", "Atualizar", app.refresh, { "aria-busy": state.refreshing ? "true" : undefined }),
    videos.length ? el("div.grade-videos", {}, ...videos.map((video) => videoCard(video)))
      : state.refreshing ? message("video", "Buscando vídeos", "Eles aparecem aqui assim que os canais responderem.")
      : message("video", "Nenhum vídeo novo", "Os canais acompanhados não publicaram no período. Você pode adicionar canais em Ajustes.", button("Adicionar canal", () => app.go("ajustes", "fontes"))));
  body.classList.add("larga");
  return [top, body];
}

const talks = [];
const EXAMPLES = ["Quais são as três notícias mais importantes de hoje?", "Que modelos novos foram lançados?", "O que muda para quem trabalha no Brasil?"];

const COMMON = new Set(["para", "qual", "quais", "sobre", "como", "quando", "onde", "mais", "notícia", "notícias", "hoje", "esta", "este", "foram", "quem", "muda", "novo", "novos", "nova", "novas", "ia",
  "que", "uma", "uns", "com", "por", "dos", "das", "nos", "nas", "aos", "seu", "sua", "meu", "são", "tem", "foi", "vai", "ser", "ter", "não", "sim", "ele", "ela", "mas", "nem", "sem", "bem", "the", "and", "for", "dia", "ano", "fez", "faz", "diz", "pra", "era", "há", "já", "só", "de", "da", "do", "em", "no", "na", "os", "as", "um", "se", "ou", "eu", "me", "te", "ao", "é", "is", "of", "to", "in", "on", "at", "by", "or", "an", "it"]);

// Junta primeiro as notícias que citam a pergunta, depois as antigas que a citam, e completa com as mais relevantes.
export async function contextFor(question) {
  const items = feedItems();
  // Sigla curta (AMD, GPT, xAI) costuma ser o assunto; palavra de ligação, nunca.
  const words = question.split(/[^\p{L}\p{N}.-]+/u).map((word) => word.replace(/^[.-]+|[.-]+$/g, "")).filter((word) => word.length > 1 && !COMMON.has(word.toLocaleLowerCase("pt-BR")));
  // Palavra curta só vale inteira: "hp" não pode casar com "PHP".
  const cites = (item, word) => (word.length > 3 ? matchesQuery(item, word) : mentionsTerm(item, word) || mentionsTerm(shown(item), word));
  const cited = (item) => words.filter((word) => cites(item, word)).length;
  const byCitations = (list) => list.map((item) => ({ item, times: cited(item) })).filter(({ times }) => times).sort((a, b) => b.times - a.times).map(({ item }) => item);
  const hits = byCitations(items);
  const current = new Set(state.data.snapshot.items.map((item) => item.id));
  let old = [], partial = false;
  try {
    if (words.length) old = byCitations(await searchArchive((item) => !current.has(item.id) && !isMuted(item, state.data.settings.mutedTerms) && cited(item) > 0, { limit: 200 })).slice(0, 8);
  } catch { partial = true; }
  // Pouca coisa atual sobre o tema: as antigas não podem ficar atrás de notícia que nada tem a ver.
  return { items: [...new Set([...hits.slice(0, 12), ...old, ...items])].slice(0, 25).map((item) => (item.translation ? { ...item, ...shown(item) } : item)), partial };
}

let asking = false;
async function ask(question) {
  if (!question.trim() || asking) return;
  asking = true;
  try { await askOnce(question); } finally { asking = false; }
}

async function askOnce(question) {
  if (!await canAsk()) { toast("Para perguntar é preciso ligar uma IA.", { label: "Ligar IA", run: () => app.go("ajustes", "ia") }); return; }
  const talk = { question: question.trim(), answer: "", error: "" };
  talks.unshift(talk);
  const field = document.getElementById("pergunta");
  if (field) field.value = "";
  app.render(true);
  try { const context = await contextFor(question); talk.partial = context.partial; talk.answer = await answerQuestion(talk.question, context.items); if (!talk.answer) throw new Error("A IA respondeu vazio. Tente de novo."); } catch (error) { talk.error = error.message || "A IA não respondeu."; }
  if (state.view === "perguntar") app.render(true);
}

export function askPage() {
  const field = el("textarea", { id: "pergunta", maxLength: 1000, placeholder: "Escreva sua pergunta sobre as notícias", "aria-label": "Pergunta", onkeydown: (event) => { if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); ask(field.value); } } });
  const waiting = talks[0] && !talks[0].answer && !talks[0].error;
  return pageFrame("Perguntar à IA", null,
    el("section.secao", {}, field,
      el("div.acoes", {}, button("Perguntar", () => ask(field.value), { kind: "primario", id: "enviar-pergunta", disabled: waiting }), el("span.ajuda", {}, "A resposta usa só as notícias da sua Central, incluindo as antigas.")),
      !talks.length && el("div.acoes", {}, ...EXAMPLES.map((text) => button(text, () => ask(text))))),
    talks.length > 0 && el("ul.conversa", { "aria-live": "polite" }, ...talks.map((talk) => el("li", {}, el("p.pergunta", {}, talk.question),
      talk.answer ? renderMarkdown(el("div.prosa"), talk.answer) : talk.error ? el("p.falha", {}, talk.error) : el("p.suave", { "aria-busy": "true" }, "Lendo as notícias…"),
      talk.answer && talk.partial && el("p.ajuda", {}, "As notícias antigas não puderam ser consultadas: a resposta usou só as da lista."),
      talk.answer && el("div.acoes", {}, button("Copiar", () => navigator.clipboard.writeText(talk.answer).then(() => toast("Resposta copiada"), () => toast("O navegador não deixou copiar. Selecione o texto e copie.")), { iconName: "copiar" }))))));
}
