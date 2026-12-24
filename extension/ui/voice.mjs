// Leitura em voz alta. Prefere as vozes instaladas no computador às que o navegador busca na internet.
import { toast } from "./dom.mjs";

let current = null;
// A lista de vozes só carrega depois do primeiro pedido: sem este, a primeira leitura sairia com a voz errada.
globalThis.speechSynthesis?.getVoices();

export const canSpeak = () => "speechSynthesis" in globalThis;
export const speakingId = () => current?.id ?? null;

export function stopSpeaking() {
  current = null;
  globalThis.speechSynthesis?.cancel();
}

export function speak(id, text, lang, onend) {
  stopSpeaking();
  // Fala muito longa é cortada pelo navegador: vai frase a frase.
  const parts = [...new Intl.Segmenter(lang, { granularity: "sentence" }).segment(text)].map((part) => part.segment).filter((part) => part.trim());
  if (!canSpeak()) { toast("Este navegador não lê em voz alta."); return; }
  if (!parts.length) { toast("Não há o que ler em voz alta aqui."); return; }
  const voices = speechSynthesis.getVoices().filter((option) => option.lang.replace("_", "-").toLowerCase().startsWith(lang.toLowerCase()));
  const voice = voices.find((option) => option.localService) || voices[0];
  // Cada leitura é um objeto novo: o fim atrasado de uma leitura cancelada não encerra a seguinte.
  const turn = { id };
  current = turn;
  const finish = (failed) => {
    if (current !== turn) return;
    stopSpeaking();
    if (failed) toast("O navegador não conseguiu ler em voz alta. Confira se há uma voz instalada para este idioma.");
    onend?.();
  };
  parts.forEach((part, index) => {
    const speech = new SpeechSynthesisUtterance(part);
    speech.lang = lang;
    if (voice) speech.voice = voice;
    speech.onerror = () => finish(true);
    if (index === parts.length - 1) speech.onend = () => finish(false);
    speechSynthesis.speak(speech);
  });
}
