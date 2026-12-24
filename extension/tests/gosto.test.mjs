import test from "node:test";
import assert from "node:assert/strict";
import { blend, buildTaste, learned, reasonsFor, signalOf, tasteOf } from "../gosto.mjs";
import { STORAGE_KEYS, buildBackup, clearLocalData, forgetTaste, getTaste, recordSignal, restoreBackup, updateSettings } from "../storage.mjs";

const item = (id, sourceId, title, extra = {}) => ({ id, sourceId, source: sourceId, title, summary: "", kind: "press", ...extra });
const vote = (entry, way, at = new Date().toISOString()) => ({ [entry.id]: { ...signalOf(entry), way, at } });
const memory = () => {
  const box = new Map();
  globalThis.localStorage = { getItem: (key) => box.get(key) ?? null, setItem: (key, value) => box.set(key, value), removeItem: (key) => box.delete(key) };
  return box;
};

test("mais e menos disto puxam a fonte e as palavras para os lados certos", () => {
  const taste = buildTaste({ signals: { ...vote(item("a", "verge", "Fábrica testa o Optimus"), 1), ...vote(item("b", "forum", "Queda da criptomoeda"), -1), ...vote(item("b2", "forum2", "Golpe com criptomoeda"), -1) } });
  assert.ok(tasteOf(taste, item("c", "outra", "Loja compra Optimus")).score > 0.15);
  assert.equal(tasteOf(taste, item("g", "outra", "Fábrica testa caminhão")).score, 0, "palavra comum em um pedido só é acaso");
  assert.ok(tasteOf(taste, item("d", "verge", "Assunto qualquer")).score > 0.15);
  assert.ok(tasteOf(taste, item("e", "outra", "Nova criptomoeda chega")).score < -0.15);
  assert.equal(tasteOf(taste, item("f", "neutra", "Hospital testa exame")).score, 0);
});

test("salvar pesa menos que pedir mais, e abrir pesa menos ainda", () => {
  const one = item("a", "verge", "Robô humanoide"), next = item("z", "verge", "Outro tema");
  const score = (parts) => tasteOf(buildTaste(parts), next).score;
  const asked = score({ signals: vote(one, 1) }), kept = score({ saved: { a: { item: one, savedAt: new Date().toISOString() } } }), opened = score({ signals: vote(one, 0) });
  assert.ok(asked > kept && kept > opened && opened > 0, `${asked} ${kept} ${opened}`);
  assert.equal(score({ learn: false, signals: vote(one, 0), saved: { a: { item: one, savedAt: new Date().toISOString() } } }), 0, "aprender desligado");
  assert.ok(score({ learn: false, signals: vote(one, 1) }) > 0, "pedido direto continua valendo");
  assert.ok(score({ signals: vote(one, 1, new Date(Date.now() - 120 * 864e5).toISOString()) }) < asked, "gosto antigo enfraquece");
});

test("um quarto dos destaques vem de fora do gosto, ao menos um, sem perder nem repetir notícia", () => {
  const taste = buildTaste({ signals: vote(item("v", "verge", "x"), 1) });
  const items = [...Array(20)].map((_, n) => item(`g${n}`, "verge", "Tema")).concat([...Array(6)].map((_, n) => item(`n${n}`, `s${n}`, "Tema")));
  for (const count of [1, 4, 5, 10]) {
    const picked = blend(items, taste, { count });
    assert.equal(picked.length, count);
    assert.ok(picked.filter((entry) => entry.sourceId !== "verge").length >= Math.ceil(count / 4), `${count}`);
  }
  const all = blend(items, taste);
  assert.deepEqual(all.map((entry) => entry.id).sort(), items.map((entry) => entry.id).sort());
  assert.deepEqual(blend(items, buildTaste({})), items, "sem gosto, a ordem de sempre");
});

test("gostar de uma fonte não entrega a capa a ela", () => {
  const taste = buildTaste({ follows: ["OpenAI"], signals: vote(item("v", "verge", "x"), 1) });
  const items = [...Array(12)].map((_, n) => item(`v${n}`, "verge", "OpenAI muda")).concat([...Array(12)].map((_, n) => item(`n${n}`, `s${n}`, "Tema")));
  const picked = blend(items, taste, { count: 8, perSource: 2 });
  assert.equal(picked.length, 8);
  assert.equal(picked.filter((entry) => entry.sourceId === "verge").length, 2);
  assert.equal(blend(items.slice(0, 12), taste, { count: 8, perSource: 2 }).length, 8, "só há uma fonte: melhor repetir que deixar vazio");
});

test("o que a pessoa pediu menos não volta como novidade", () => {
  const taste = buildTaste({ signals: vote(item("v", "forum", "x"), -1) });
  const items = [item("f1", "forum", "a"), item("f2", "forum", "b"), item("n1", "s1", "c"), item("n2", "s2", "d")];
  assert.deepEqual(blend(items, taste, { count: 1 }).map((entry) => entry.id), ["n1"]);
  const refused = buildTaste({ signals: { ...vote(items[0], -1) } });
  const order = blend(items, refused).map((entry) => entry.id);
  assert.ok(order.indexOf("f1") > order.indexOf("f2") && order.indexOf("f1") > order.indexOf("n2"), `a recusada desce: ${order}`);
});

test("assunto seguido sobe e aparece no motivo; o que foi aprendido pode ser lido", () => {
  const taste = buildTaste({ follows: ["Gemini"], signals: vote(item("a", "verge", "Robô humanoide"), 1) });
  const found = item("b", "verge", "Gemini ganha voz");
  assert.ok(tasteOf(taste, found).score > 0.5);
  const reasons = reasonsFor(taste, found).join("\n");
  assert.match(reasons, /Você segue “Gemini”/);
  assert.match(reasons, /verge/);
  assert.ok(learned(taste).up.some(({ label }) => label === "verge"));
  assert.deepEqual(learned(taste).down, []);
});

test("sinais: abrir não apaga um pedido, o limite descarta primeiro o que só foi aberto, e esquecer zera", async () => {
  const box = memory();
  const one = item("a", "verge", "Robô humanoide");
  await recordSignal("a", { ...signalOf(one), way: -1 });
  await recordSignal("a", { ...signalOf(one), way: 0 });
  assert.equal((await getTaste()).signals.a.way, -1);
  for (let n = 0; n < 420; n += 1) await recordSignal(`o${n}`, { ...signalOf(one), way: 0 });
  const { signals } = await getTaste();
  assert.ok(Object.keys(signals).length <= 400);
  assert.equal(signals.a.way, -1);
  await recordSignal("a", null);
  assert.equal((await getTaste()).signals.a, undefined);
  await recordSignal("x", { way: 9, sourceId: "s", words: "<b>", topic: "inventado" });
  assert.equal((await getTaste()).signals.x?.way ?? 0, 0);
  const before = Date.now();
  await forgetTaste();
  const empty = await getTaste();
  assert.deepEqual(empty.signals, {});
  assert.ok(Date.parse(empty.since) >= before);
  const saved = { a: { item: one, savedAt: new Date(before - 1000).toISOString() } };
  assert.equal(tasteOf(buildTaste({ ...empty, saved }), item("z", "verge", "y")).score, 0, "salvo de antes também é esquecido");
  await recordSignal("a", { ...signalOf(one), way: 1 });
  await clearLocalData();
  assert.equal(box.has(STORAGE_KEYS.taste), false);
});

test("cópia de segurança leva gosto e assuntos seguidos, e a da 1.0 continua valendo", async () => {
  memory();
  await updateSettings((current) => ({ ...current, followTerms: ["Gemini", "gemini", ""] }), []);
  await recordSignal("a", { ...signalOf(item("a", "verge", "Robô humanoide")), way: 1 });
  const copy = JSON.parse(JSON.stringify(await buildBackup([])));
  assert.deepEqual(copy.settings.followTerms, ["Gemini"]);
  memory();
  await restoreBackup(copy, []);
  assert.equal((await getTaste()).signals.a.way, 1);
  const { taste: _taste, ...old } = copy;
  delete old.settings.followTerms;
  memory();
  await restoreBackup(old, []);
  assert.deepEqual((await getTaste()).signals, {});
});

test("desfazer o voto volta ao que era antes, mesmo que antes fosse só uma abertura", async () => {
  memory();
  const one = signalOf(item("a", "verge", "Robô humanoide"));
  await recordSignal("a", { ...one, way: 0 });
  const before = (await getTaste()).signals.a;
  await recordSignal("a", { ...one, way: 1 });
  await recordSignal("a", before, { undo: true });
  assert.deepEqual((await getTaste()).signals.a, before);
});

test("restaurar: “Esquecer tudo” continua valendo, e o pedido da cópia vence uma simples abertura", async () => {
  memory();
  await forgetTaste();
  const one = signalOf(item("a", "verge", "Robô humanoide"));
  await recordSignal("a", { ...one, way: -1 });
  await recordSignal("b", { ...one, way: 1 });
  const copy = JSON.parse(JSON.stringify(await buildBackup([])));
  memory();
  await recordSignal("a", { ...one, way: 0 });
  await recordSignal("b", { ...one, way: -1 });
  await restoreBackup(copy, []);
  const taste = await getTaste();
  assert.equal(taste.since, copy.taste.since);
  assert.deepEqual([taste.signals.a.way, taste.signals.b.way], [-1, -1]);
  await restoreBackup({ ...copy, taste: { since: "2999-01-01T00:00:00.000Z" } }, []);
  assert.equal((await getTaste()).since, copy.taste.since, "data no futuro desligaria o aprendizado");
});

test("a primeira notícia aberta não muda a ordem da visita; a próxima visita, sim", async () => {
  const { hasTaste, newOrder, state } = await import("../ui/state.mjs");
  const signals = { a: { ...signalOf(item("a", "verge", "Robô Humanoide")), way: 0, at: new Date().toISOString() } };
  state.data = { snapshot: { items: [] }, saved: {}, translations: {}, settings: { followTerms: [], learn: true }, taste: { signals: {}, since: "" } };
  newOrder();
  assert.equal(hasTaste(), false);
  state.data.taste = { signals, since: "" };
  assert.equal(hasTaste(), false);
  newOrder();
  assert.equal(hasTaste(), true);
});
