// Leitura em voz alta, com fila. Fala uma frase por vez: é o que permite pausar, mudar a velocidade e
// passar de notícia sem depender do `pause()` do navegador, que falha em algumas vozes.
let now = null;
let prefs = { rate: 1, name: "" };
// Quem mostra na tela se inscreve aqui: `changed(outra)` a cada frase, com `outra` se mudou mais que a frase.
export const events = { changed: () => {}, failed: () => {} };

// A lista de vozes só carrega depois do primeiro pedido: sem este, a primeira leitura sairia com a voz errada.
globalThis.speechSynthesis?.getVoices();

export const canSpeak = () => "speechSynthesis" in globalThis;
export const playing = () => now && { id: now.id, track: now.tracks[now.at], at: now.at, total: now.tracks.length, part: now.part, parts: now.tracks[now.at].parts.length, paused: now.paused };
// Vale para o conjunto ("Ouvir o dia") e para a notícia que está sendo lida agora, não para a que já passou.
export const speaks = (id) => Boolean(now) && (now.tracks[now.at].newsId === id || (now.id === id && !now.tracks.some((track) => track.newsId === id)));

// As instaladas no computador primeiro: as da internet recebem o texto lido.
export function voicesFor(lang) {
  const wanted = lang.toLowerCase().split("-")[0];
  return (globalThis.speechSynthesis?.getVoices() || []).filter((voice) => voice.lang.toLowerCase().split(/[-_]/)[0] === wanted)
    .sort((a, b) => Number(b.localService) - Number(a.localService));
}
function voiceFor(lang) {
  const voices = voicesFor(lang);
  const exact = voices.filter((voice) => voice.lang.replace("_", "-").toLowerCase() === lang.toLowerCase() && voice.localService);
  return voices.find((voice) => voice.name === prefs.name) || exact[0] || voices[0];
}

const split = ({ text, lang, ...track }) => ({ ...track, lang, parts: [...new Intl.Segmenter(lang, { granularity: "sentence" }).segment(text)].map((part) => part.segment).filter((part) => part.trim()) });
const quiet = () => { if (globalThis.speechSynthesis?.speaking || globalThis.speechSynthesis?.pending) speechSynthesis.cancel(); };

function say() {
  const { lang, parts } = now.tracks[now.at];
  // A fala fica guardada em `now`: solta, o navegador pode descartá-la e nunca avisar o fim.
  // E o aviso atrasado de uma fala cancelada não é confundido com o da atual.
  const speech = now.speech = new SpeechSynthesisUtterance(parts[now.part]);
  const voice = voiceFor(lang);
  speech.lang = lang;
  speech.rate = prefs.rate;
  if (voice) speech.voice = voice;
  speech.onend = () => { if (now?.speech === speech) next(); };
  speech.onerror = () => {
    if (now?.speech !== speech) return;
    stopSpeaking();
    events.failed("O navegador não conseguiu ler em voz alta. Confira se há uma voz instalada para este idioma.");
  };
  speechSynthesis.speak(speech);
}

function next() {
  if (now.part + 1 < now.tracks[now.at].parts.length) { now.part += 1; say(); events.changed(false); return; }
  goTo(now.at + 1);
}

function goTo(at) {
  if (at >= now.tracks.length) { stopSpeaking(); return; }
  now.speech = null;
  quiet();
  now.at = at;
  now.part = 0;
  if (!now.paused) say();
  events.changed(true);
}

export function stopSpeaking() {
  if (!now) return;
  now = null;
  quiet();
  events.changed(true);
}

export function play(id, tracks) {
  if (!canSpeak()) { events.failed("Este navegador não lê em voz alta."); return false; }
  const ready = tracks.map(split).filter((track) => track.parts.length);
  if (!ready.length) { events.failed("Não há o que ler em voz alta aqui."); return false; }
  now = null;
  quiet();
  now = { id, tracks: ready, at: 0, part: 0, paused: false, speech: null };
  goTo(0);
  return true;
}

export function enqueue(track) {
  if (!now) return play(track.newsId, [track]) ? "started" : "failed";
  if (now.tracks.slice(now.at).some((other) => other.newsId === track.newsId)) return "already";
  const ready = split(track);
  if (!ready.parts.length) { events.failed("Não há o que ler em voz alta aqui."); return "failed"; }
  now.tracks.push(ready);
  events.changed(true);
  return "queued";
}

export function togglePause() {
  if (!now) return;
  now.paused = !now.paused;
  now.speech = null;
  quiet();
  if (!now.paused) say();
  events.changed(true);
}

export function skip(step) {
  if (!now) return;
  goTo(step < 0 ? (now.part > 0 ? now.at : Math.max(0, now.at - 1)) : now.at + 1);
}

export function setVoice({ rate = 1, name = "" }) {
  if (rate === prefs.rate && name === prefs.name) return;
  prefs = { rate, name };
  if (!now || now.paused) return;
  now.speech = null;
  quiet();
  say();
}
