// Busca a página da matéria e fica só com o texto. Pede permissão ao site na hora, dentro do clique.
import { failureText, fetchText } from "../sources.mjs";

const cache = new Map();
const JUNK = "script,style,noscript,template,nav,aside,footer,header,button,figure:not(:has(pre,table)),iframe,svg,dialog,[hidden],[aria-hidden=true],[role=navigation],[role=complementary]";
// Nome de classe engana: há site que põe "share" ou "comments" na própria matéria. Só sai se for parte pequena do texto.
const MAYBE_JUNK = "form,[class*=related i],[class*=newsletter i],[class*=share i],[class*=comment i],[class*=cookie i],[class*=promo i]";
const TEXT = "p,h2,h3,h4,h5,h6,li,blockquote,pre,tr";
const WHOLE = "li,blockquote,pre,tr";
const BLOCK = "p,div,section,ul,ol,li,dt,dd,h1,h2,h3,h4,h5,h6,blockquote,pre,td,th";
const CODE = "\u0000";
const MAX_TEXT = 60_000;

const textOf = (node) => node.textContent.replace(/\s+/g, " ").trim();

// Texto solto ao lado de títulos e parágrafos ganha um parágrafo próprio; sem isso, ele sumiria.
function wrapLoose(box) {
  let run = null;
  for (const child of [...box.childNodes]) {
    const isBlock = child.nodeType === 1 && (child.matches(`${BLOCK},table`) || child.querySelector(`${BLOCK},table`));
    if (!isBlock) {
      if (!run) { run = box.ownerDocument.createElement("p"); child.before(run); }
      run.append(child);
    } else {
      run = null;
      if (!child.matches(`${TEXT},ul,ol,table`)) wrapLoose(child);
    }
  }
}

// Coluna só com os números das linhas (1, 2, 3…), ao lado do código. Números sozinhos podem ser o resultado de um programa.
function isLineNumbers(pre) {
  const lines = pre.textContent.trim().split(/\s*\n\s*/);
  return lines.every((line, index) => /^\d+$/.test(line) && Number(line) === Number(lines[0]) + index) && pre.closest("table")?.querySelectorAll("pre").length > 1;
}

export function extractArticle(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  // Código que guarda outros códigos (números de linha em tabela): valem os de dentro.
  doc.body.querySelectorAll("pre:has(pre)").forEach((node) => { const box = doc.createElement("div"); box.append(...node.childNodes); node.replaceWith(box); });
  doc.body.querySelectorAll("pre").forEach((node) => { if (isLineNumbers(node)) node.remove(); });
  // textContent emenda blocos vizinhos: "fim.Começo". Um espaço em volta de cada um resolve.
  doc.body.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
  // No código, cada linha pode ser um bloco: ali o que separa é a quebra de linha.
  doc.body.querySelectorAll("pre div:not(:has(div))").forEach((node) => { if (!node.textContent.endsWith("\n")) node.append("\n"); });
  doc.body.querySelectorAll(BLOCK).forEach((node) => { if (!node.closest("pre div")) { node.before(" "); node.after(" "); } });
  // Tabela usada para montar a página, e não para mostrar dados: cada célula guarda títulos ou parágrafos.
  doc.body.querySelectorAll("tr").forEach((row) => {
    if (!row.querySelector("table") && ![...row.cells].some((cell) => cell.querySelector("h1,h2,h3,h4") || cell.querySelectorAll("p").length > 1)) return;
    const section = doc.createElement("div");
    section.append(...row.childNodes);
    wrapLoose(section);
    row.replaceWith(section);
  });
  const prose = (node) => [...node.querySelectorAll("p")].map((paragraph) => textOf(paragraph).length).filter((length) => length >= 40).reduce((sum, length) => sum + length, 0);
  doc.body.querySelectorAll(JUNK).forEach((node) => node.remove());
  const total = prose(doc.body);
  doc.body.querySelectorAll(MAYBE_JUNK).forEach((node) => { if (prose(node) < total * 0.3) node.remove(); });
  // O corpo da matéria é o menor elemento que guarda a maior parte do texto corrido da página.
  let root = doc.body;
  const enough = prose(root) * 0.6;
  for (let next = root; next; next = [...root.children].find((child) => prose(child) >= enough && enough > 0)) root = next;
  const blocks = [];
  let size = 0;
  const add = (tag, text) => {
    if (text.length < 3 || blocks.cut) return;
    if (size > MAX_TEXT) { blocks.cut = true; return; }
    size += text.length;
    blocks.push({ tag: { tr: "p", h5: "h4", h6: "h4" }[tag] || tag, text });
  };
  const addCode = (node) => add("pre", node.textContent.replace(/^\s*\n/, "").trimEnd());
  for (const node of root.querySelectorAll(TEXT)) {
    // Já entrou junto com o bloco de fora. Vale só dentro do corpo: a matéria inteira pode estar numa citação.
    const tag = node.tagName.toLowerCase();
    const outer = node.parentElement.closest(WHOLE);
    if (outer && outer !== root && root.contains(outer)) continue;
    if (tag === "pre") { addCode(node); continue; }
    // Código dentro de item, citação ou tabela sai à parte, no lugar certo, para não perder as quebras de linha.
    const own = node.cloneNode(true);
    const codes = [...own.querySelectorAll("pre")];
    codes.forEach((code) => code.replaceWith(CODE));
    const text = tag === "tr" ? [...own.cells].map(textOf).filter(Boolean).join(" · ") : textOf(own);
    text.split(CODE).forEach((piece, index) => {
      add(index && tag === "li" ? "p" : tag, piece.replace(/^[\s·]+|[\s·]+$/g, ""));
      if (codes[index]) addCode(codes[index]);
    });
    if (blocks.cut) break;
  }
  return size < 250 ? [] : blocks;
}

export const requestSite = (url) => chrome.permissions.request({ origins: [`${new URL(url).origin}/*`] });

function advice(error) {
  const status = Number(/^HTTP (\d+)/.exec(error?.message || "")?.[1]);
  if ([404, 410].includes(status)) return "";
  return status === 429 || status >= 500 ? " Tente de novo mais tarde." : " Tente “Abrir original”.";
}

export async function readArticle(item) {
  if (cache.has(item.id)) return cache.get(item.id);
  let html = "";
  try { html = await fetchText(item.url, { headers: { accept: "text/html" } }); } catch (error) {
    throw new Error(`O site ${failureText(error)}.${advice(error)}`, { cause: error });
  }
  const blocks = extractArticle(html);
  if (!blocks.length) throw new Error("Este site não entregou o texto da matéria. Abra a página original.");
  cache.set(item.id, blocks);
  return blocks;
}
