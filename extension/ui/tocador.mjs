// O tocador do rodapé: continua na tela enquanto a pessoa passeia pela Central.
import { VOICE_RATES } from "../storage.mjs";
import { app, findItem, shown, state } from "./state.mjs";
import { el, icon, iconButton, toast } from "./dom.mjs";
import { playing, setVoice, skip, stopSpeaking, togglePause } from "./voice.mjs";
import { save } from "./settings.mjs";

export const rateLabel = (rate) => `${rate.toLocaleString("pt-BR")}×`;

// Resumo comprido vira conversa demais em uma lista: para na frase que passa de 300 letras.
function brief(text) {
  let taken = "";
  for (const { segment } of new Intl.Segmenter("pt-BR", { granularity: "sentence" }).segment(text)) { taken += segment; if (taken.length > 300) break; }
  return taken;
}

// A voz destas listas é em português: o que ainda não foi traduzido fica de fora.
export const newsTracks = (items) => items.filter((item) => item.lang === "pt" || shown(item).translated).map((item) => {
  const { title, summary } = shown(item);
  return { newsId: item.id, title, source: item.source, lang: "pt-BR", text: `${title}.\n${brief(summary || "")}` };
});
export const digestTrack = (digest) => ({ title: "Resumo do dia", lang: "pt-BR", text: digest.text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/^\s*[-*]\s+/gm, "").replace(/[#*_`]/g, "") });

const box = () => document.getElementById("tocador");
let parts = null;

function build() {
  parts = {
    bar: el("div.tocador-andamento", { "aria-hidden": "true" }),
    pause: iconButton("pausar", "Pausar (P)", togglePause, { id: "tocador-pausa" }),
    back: iconButton("anterior", "Voltar", () => skip(-1), { id: "tocador-voltar" }),
    ahead: iconButton("proxima", "Próxima", () => skip(1), { id: "tocador-avancar" }),
    title: el("div.tocador-titulo"),
    rate: el("select", { id: "tocador-velocidade", "aria-label": "Velocidade da voz", onchange: ({ target }) => {
      const voiceRate = Number(target.value);
      setVoice({ rate: voiceRate, name: state.data.settings.voiceName });
      save({ voiceRate }).catch((error) => { toast(error.message); app.applyAppearance(); drawPlayer(); });
    } }, ...VOICE_RATES.map((rate) => el("option", { value: rate }, rateLabel(rate)))),
  };
  box().replaceChildren(parts.bar, el("div.tocador-botoes", {}, parts.back, parts.pause, parts.ahead), parts.title, parts.rate, iconButton("fechar", "Parar de ouvir", stopSpeaking, { id: "tocador-fechar" }));
}

function openTrack(id) {
  if (!["capa"].includes(state.view) && !document.getElementById("pagina").hidden) app.go("hoje");
  app.select(id, { open: true });
}

let titled = "";
export function drawPlayer() {
  const current = playing();
  document.documentElement.toggleAttribute("data-tocando", Boolean(current));
  if (!current) {
    // O teclado estava no tocador, que vai sumir: volta para o conteúdo.
    if (box().contains(document.activeElement)) document.getElementById("conteudo").focus({ preventScroll: true });
    box().hidden = true;
    return;
  }
  if (!parts) build();
  box().hidden = false;
  const { track, at, total, part, parts: count, paused } = current;
  parts.bar.style.transform = `scaleX(${(part + 1) / count})`;
  const label = paused ? "Continuar (P)" : "Pausar (P)";
  if (parts.pause.title !== label) { parts.pause.title = label; parts.pause.setAttribute("aria-label", label); parts.pause.replaceChildren(icon(paused ? "tocar" : "pausar")); }
  parts.ahead.disabled = at + 1 >= total;
  parts.rate.value = state.data.settings.voiceRate;
  const detail = [total > 1 && `${at + 1} de ${total}`, track.source].filter(Boolean).join(" · ");
  const key = JSON.stringify([track.newsId, track.title, detail]);
  if (titled === key) return;
  titled = key;
  const focused = parts.title.contains(document.activeElement);
  parts.title.replaceChildren(track.newsId && findItem(track.newsId) ? el("button", { id: "tocador-abrir", title: track.title, onclick: () => openTrack(track.newsId) }, track.title) : el("span", { title: track.title }, track.title), el("small", {}, detail));
  if (focused) (parts.title.querySelector("button") || parts.pause).focus({ preventScroll: true });
}
