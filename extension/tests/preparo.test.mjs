import assert from "node:assert/strict";
import test from "node:test";
import { getReadings, listReadingItems, normalizeSettings, saveReading } from "../storage.mjs";
import { analyze, preparePoints, quietTime, toPrepare } from "../ui/ai.mjs";

const texto = "Resumo comprido o bastante para a IA ter o que ler, com mais de oitenta letras no total, sem dúvida.";
const noticia = (id, extra = {}) => ({ id, title: `Notícia ${id}`, summary: texto, lang: "en", ...extra });
const memoria = () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: (key) => store.delete(key) };
};
const ids = (items) => items.map((item) => item.id);

test("prepara os destaques primeiro e depois a lista, sem repetir", () => {
  const items = ["a", "b", "c", "d"].map((id) => noticia(id));
  assert.deepEqual(ids(toPrepare(items, ["c", "b", "sumiu"], { level: "tudo" })), ["c", "b", "a", "d"]);
  assert.deepEqual(ids(toPrepare(items, ["c", "b"], { level: "destaques" })), ["c", "b"]);
  assert.deepEqual(toPrepare(items, ["c"], { level: "pedido" }), []);
});

test("fica de fora o que só tem título, o que está em português, o que já tem análise e o que já foi tentado", () => {
  const items = [noticia("curta", { summary: "Só isto." }), noticia("pt", { lang: "pt" }), noticia("pronta"), noticia("tentada"), noticia("falta")];
  assert.deepEqual(ids(toPrepare(items, ["pronta", "curta"], { level: "tudo", readings: { "pronta|pt-BR": { analysis: "- a" } }, tried: new Set(["tentada"]) })), ["falta"]);
});

test("o preparo automático nunca apaga nem empurra para fora a análise que a pessoa pediu", async () => {
  memoria();
  await saveReading({ id: "pedida", analysis: "## Da pessoa" });
  await saveReading({ id: "pedida", analysis: "- automática", auto: true });
  assert.equal((await getReadings())["pedida|pt-BR"].analysis, "## Da pessoa");
  for (let i = 0; i < 255; i += 1) await saveReading({ id: `auto-${i}`, analysis: "- x", auto: true });
  const guardadas = await getReadings();
  assert.equal(guardadas["pedida|pt-BR"].analysis, "## Da pessoa");
  assert.equal(Object.values(guardadas).filter((reading) => reading.auto).length, 250);
  await saveReading({ id: "auto-254", analysis: "## Refeita" });
  assert.equal((await getReadings())["auto-254|pt-BR"].auto, undefined, "a pedida toma o lugar da automática");
});

test("“Análises da IA” mostra só as que a pessoa pediu", () => {
  const readings = { "a|pt-BR": { analysis: "- a", at: "2", auto: true }, "b|pt-BR": { analysis: "## b", at: "1" } };
  assert.deepEqual(ids(listReadingItems(readings, [noticia("a"), noticia("b")])), ["b"]);
});

test("o nível do preparo começa em tudo e recusa valor desconhecido", () => {
  assert.equal(normalizeSettings({}).prepare, "tudo");
  assert.equal(normalizeSettings({ prepare: "destaques" }).prepare, "destaques");
  assert.equal(normalizeSettings({ prepare: "sempre" }).prepare, "tudo");
});

test("o prazo do preparo automático não derruba a análise que a pessoa pediu, e o preparo espera a vez dela", async (t) => {
  memoria();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { state } = await import("../ui/state.mjs");
  state.data = { settings: { browserAi: true } };
  const abertas = [], gravadas = [];
  const respira = async () => { for (let n = 0; n < 30; n += 1) await null; };
  globalThis.chrome = { runtime: { sendMessage: async (message) => { gravadas.push(message.entry); return {}; } } };
  globalThis.Translator = { create: async () => ({ translate: async (text) => text, destroy() {} }) };
  globalThis.Summarizer = { create: async () => { const sessao = {}; abertas.push(sessao); return { summarize: () => new Promise((resolve, reject) => Object.assign(sessao, { resolve, reject })), destroy: () => sessao.reject?.(new Error("fechada")) }; } };
  const automatica = preparePoints(noticia("fila")).then(() => "pronta", () => "parada");
  await respira();
  t.mock.timers.tick(170_000);
  const pedida = analyze(noticia("pedida"));
  await respira();
  let livre = false;
  quietTime().then(() => { livre = true; });
  t.mock.timers.tick(11_000);
  assert.equal(await automatica, "parada");
  await respira();
  assert.equal(livre, false, "ninguém começa outra enquanto a pessoa espera");
  abertas.at(-1).resolve("- ponto");
  await pedida;
  await respira();
  assert.equal(livre, true);
  assert.deepEqual(gravadas.map(({ id, auto }) => [id, auto]), [["pedida", undefined]]);
});
