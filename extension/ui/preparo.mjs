// Pontos principais prontos antes do clique: uma notícia por vez, só com a IA grátis e com a Central aberta.
// Nunca usa a chave da pessoa e nunca abre o site da notícia.
import { freeReady, interrupt, preparePoints, toPrepare, translateFeed } from "./ai.mjs";
import { highlightIds } from "./capa.mjs";
import { button, el } from "./dom.mjs";
import { feedItems, state } from "./state.mjs";

const LOW_BATTERY = 0.2, GIVE_UP = 3;

const tried = new Set();
let running = null, paused = false, done = 0, wake = () => {}, battery;

const enabled = () => state.data.settings.browserAi && state.data.settings.prepare !== "pedido";
const pending = () => (enabled() ? toPrepare(feedItems(), highlightIds(), { level: state.data.settings.prepare, readings: state.data.readings, tried }) : []);

async function lowBattery() {
  if (battery === undefined) {
    battery = await navigator.getBattery?.().catch(() => null) || null;
    for (const name of ["levelchange", "chargingchange"]) battery?.addEventListener(name, () => wake());
  }
  return Boolean(battery && !battery.charging && battery.level < LOW_BATTERY);
}

const label = el("span"), control = button("Pausar", () => { if (paused) resume(); else pause(); }, { kind: "texto", id: "preparo-pausa" });
// Sem role=status: um leitor de tela anunciaria cada notícia da fila.
export const preparoBox = el("div.preparo", { id: "preparo", hidden: true }, label, control);

function show(text, left = 0) {
  preparoBox.hidden = !text;
  label.textContent = text && `${text} ${done} de ${done + left}`;
  control.lastChild.textContent = paused ? "Continuar" : "Pausar";
}

function pause() {
  paused = true;
  interrupt();
  show("Preparo pausado:", pending().length);
  wake();
}
function resume() { paused = false; wake(); }

async function run() {
  let failures = 0;
  done = 0;
  while (failures < GIVE_UP) {
    const left = pending();
    if (!left.length) return;
    const low = await lowBattery();
    if (paused || low) {
      const changed = new Promise((resolve) => { wake = resolve; });
      show(paused ? "Preparo pausado:" : "Bateria baixa, preparo em espera:", left.length);
      await changed;
      continue;
    }
    // A bateria pode ter levado um instante para responder: a situação vale a de agora.
    show("Preparando os pontos principais:", left.length);
    const [item] = left;
    tried.add(item.id);
    try { await preparePoints(item); done += 1; failures = 0; } catch {
      // Interrompida pela pausa ou desligada em Ajustes: não é falha, e ela volta para a fila.
      if (paused || !enabled()) tried.delete(item.id); else failures += 1;
    }
  }
}

// Com a Central aberta em duas janelas, só uma prepara: a outra espera a vez.
export function prepareFeed() {
  const translated = translateFeed().catch(() => {});
  if (running && !enabled()) interrupt();
  wake();
  running ??= (async () => {
    await translated;
    if (!pending().length || !await freeReady("summarizer", "translator")) return;
    await navigator.locks.request("central-ia-preparo", run);
  })().catch(() => {}).finally(() => { running = null; interrupt(); show(""); });
  return running;
}
