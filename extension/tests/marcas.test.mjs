// Marca-texto: achar de novo o trecho no texto e levá-lo na exportação.
import test from "node:test";
import assert from "node:assert/strict";
import { rangesFor } from "../ui/marcas.mjs";
import { savedNotes, toMarkdown } from "../ui/files.mjs";

const blocks = ["O modelo novo é o modelo mais rápido.", "Ele chega em março ao Brasil.", "O preço não foi divulgado ainda."].map((text) => ({ tag: "p", text }));

test("a marca volta no lugar certo, mesmo com a palavra repetida", () => {
  assert.deepEqual(rangesFor(blocks, [{ text: "modelo", block: 0, start: 18 }]), [[[18, 24]], [], []]);
});

test("trecho que atravessa parágrafos marca cada pedaço", () => {
  assert.deepEqual(rangesFor(blocks, [{ text: "mais rápido.\nEle chega", block: 0, start: 25 }]), [[[25, 37]], [[0, 9]], []]);
});

test("marcas que se encostam ou se cruzam viram uma só", () => {
  assert.deepEqual(rangesFor(blocks, [{ text: "chega em março", block: 1, start: 4 }, { text: "março ao Brasil", block: 1, start: 13 }])[1], [[4, 28]]);
});

test("o site mudou: trecho longo é procurado no texto todo; palavra curta não marca lugar errado", () => {
  const changed = [{ tag: "p", text: "Parágrafo novo." }, ...blocks];
  assert.deepEqual(rangesFor(changed, [{ text: "não foi divulgado ainda", block: 2, start: 8 }])[3], [[8, 31]]);
  assert.deepEqual(rangesFor(changed, [{ text: "modelo", block: 0, start: 2 }]), [[], [], [], []]);
  assert.deepEqual(rangesFor(blocks, [{ text: "isto não está em lugar nenhum", block: 0, start: 0 }]), [[], [], []]);
});

test("Markdown leva os trechos e a anotação, cada um com o seu nome", () => {
  const text = toMarkdown("Salvos", [{ id: "1", title: "T", url: "https://a.dev/1", summary: "R" }], () => savedNotes({ note: "ler\ndepois", quotes: [{ text: "um\ndois" }, { text: "três" }] }));
  assert.match(text, /R\n\n\*\*Trechos marcados\*\*\n\n> um\n> dois\n\n> três\n\n\*\*Anotação\*\*\n\n> ler\n> depois/);
  assert.equal(savedNotes({ note: "" }), "", "salvo da 1.0 não tem trechos");
});

test("trecho que passa por um bloco de código marca cada pedaço no lugar de onde saiu", () => {
  const code = ["import numpy as np no começo.", "Veja o exemplo:", "import numpy as np\nx = 1\nprint(x)", "Depois do código."].map((text) => ({ tag: "p", text }));
  const quote = { text: "exemplo:\nimport numpy as np\nx = 1\nprint(x)\nDepois", block: 1, start: 7, parts: [{ block: 1, start: 7, length: 8 }, { block: 2, start: 0, length: 33 }, { block: 3, start: 0, length: 6 }] };
  assert.deepEqual(rangesFor(code, [quote]), [[], [[7, 15]], [[0, 33]], [[0, 6]]]);
});
