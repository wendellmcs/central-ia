// O tocador, com uma voz de mentira: quem decide a ordem das frases é a Central, não o navegador.
import test from "node:test";
import assert from "node:assert/strict";

const said = [];
let failNext = false;
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
globalThis.speechSynthesis = {
  speaking: false,
  voices: [
    { name: "Internet", lang: "pt-BR", localService: false }, { name: "Luciana", lang: "pt_BR", localService: true },
    { name: "Felipe", lang: "pt-BR", localService: true }, { name: "Samantha", lang: "en-US", localService: true },
  ],
  getVoices() { return this.voices; },
  speak(speech) { this.speaking = true; said.push(speech); if (failNext) { failNext = false; speech.onerror({ error: "synthesis-failed" }); } },
  // O navegador avisa o fim da fala cancelada depois, com erro: quem ouve não pode confundir com a atual.
  cancel() { this.speaking = false; const last = said.at(-1); queueMicrotask(() => last?.onerror?.({ error: "canceled" })); },
};
const voice = await import("../ui/voice.mjs");
const texts = () => said.map((speech) => speech.text.trim());
const end = () => { speechSynthesis.speaking = false; said.at(-1).onend(); };
const reset = () => { voice.stopSpeaking(); voice.setVoice({ rate: 1, name: "" }); said.length = 0; };
const a = { newsId: "a", title: "A", text: "Primeira frase. Segunda frase. Terceira frase.", lang: "pt-BR" };
const b = { newsId: "b", title: "B", text: "Outra notícia.", lang: "pt-BR" };

test("fila: lê frase a frase, passa sozinha para a próxima e termina", () => {
  reset();
  voice.play("dia", [a, { title: "Vazia", text: "  ", lang: "pt-BR" }, b]);
  assert.equal(voice.playing().total, 2, "o que não tem texto não entra");
  end(); end(); end();
  assert.equal(voice.playing().track.newsId, "b");
  assert.ok(voice.speaks("b") && voice.speaks("dia") && !voice.speaks("a"));
  end();
  assert.equal(voice.playing(), null);
  assert.deepEqual(texts(), ["Primeira frase.", "Segunda frase.", "Terceira frase.", "Outra notícia."]);
});

test("pausar guarda a frase e continuar recomeça dela, mesmo com o aviso atrasado do navegador", async () => {
  reset();
  voice.play("a", [a]);
  end();
  voice.togglePause();
  await null; await null;
  assert.equal(voice.playing().paused, true, "o cancelamento não encerra a leitura");
  voice.togglePause();
  assert.equal(voice.playing().paused, false);
  assert.deepEqual(texts(), ["Primeira frase.", "Segunda frase.", "Segunda frase."]);
});

test("avançar e voltar: voltar no meio recomeça a mesma, no começo vai para a anterior", () => {
  reset();
  voice.play("dia", [b, a]);
  voice.skip(1);
  end();
  voice.skip(-1);
  assert.deepEqual([voice.playing().track.newsId, voice.playing().part], ["a", 0], "no meio, a mesma");
  voice.skip(-1);
  assert.equal(voice.playing().track.newsId, "b", "no começo, a anterior");
  voice.play("dia", [a, b]);
  voice.skip(1);
  assert.equal(voice.playing().track.newsId, "b");
  voice.skip(-1);
  assert.equal(voice.playing().track.newsId, "a");
  voice.skip(1);
  voice.skip(1);
  assert.equal(voice.playing(), null, "avançar na última encerra");
});

test("pausado, trocar de notícia não volta a falar sozinho", () => {
  reset();
  voice.play("dia", [a, b]);
  voice.togglePause();
  const before = said.length;
  voice.skip(1);
  assert.equal(said.length, before);
  assert.deepEqual([voice.playing().track.newsId, voice.playing().paused], ["b", true]);
});

test("pôr na fila: entra depois, sem repetir; sem nada tocando, começa", () => {
  reset();
  assert.equal(voice.enqueue(a), "started");
  assert.equal(voice.enqueue(b), "queued");
  assert.equal(voice.enqueue(b), "already");
  assert.equal(voice.playing().total, 2);
  assert.equal(voice.playing().track.newsId, "a");
  voice.skip(1);
  assert.ok(voice.speaks("b") && !voice.speaks("a"), "“Parar” só na notícia que está tocando");
});

test("velocidade nova vale na hora, a partir da mesma frase", () => {
  reset();
  voice.play("a", [a]);
  end();
  voice.setVoice({ rate: 1.5, name: "" });
  assert.deepEqual([said.at(-1).text.trim(), said.at(-1).rate], ["Segunda frase.", 1.5]);
  const before = said.length;
  voice.setVoice({ rate: 1.5, name: "" });
  assert.equal(said.length, before, "ajuste igual não interrompe");
});

test("voz: a escolhida, no idioma dela; senão, a do computador antes da que vem da internet", () => {
  reset();
  voice.play("a", [a]);
  assert.equal(said.at(-1).voice.name, "Luciana");
  voice.setVoice({ rate: 1, name: "Felipe" });
  assert.equal(said.at(-1).voice.name, "Felipe");
  voice.play("c", [{ title: "C", text: "In English.", lang: "en-US" }]);
  assert.equal(said.at(-1).voice.name, "Samantha", "voz de português não lê inglês");
  assert.deepEqual(voice.voicesFor("pt-BR").map(({ name }) => name), ["Luciana", "Felipe", "Internet"]);
});

test("voz que falha encerra e avisa uma vez", () => {
  reset();
  const notes = [];
  voice.events.failed = (text) => notes.push(text);
  failNext = true;
  voice.play("a", [a]);
  assert.equal(voice.playing(), null);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /voz/);
});
