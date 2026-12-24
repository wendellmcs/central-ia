// Listas de fontes em OPML e notícias em Markdown. A cópia de segurança fica em storage.mjs.
import { FEEDS, canonicalUrl } from "../sources.mjs";
import { localDateKey } from "../storage.mjs";

const escapeXml = (text) => String(text).replace(/[<>&"']/g, (char) => `&#${char.charCodeAt(0)};`);

export const fileName = (kind, extension) => `central-ia-${kind}-${localDateKey()}.${extension}`;

export function toOpml(settings) {
  const feeds = [...FEEDS.filter((feed) => settings.enabledFeeds.includes(feed.id)), ...settings.customFeeds];
  const lines = feeds.map((feed) => `    <outline type="rss" text="${escapeXml(feed.name)}" title="${escapeXml(feed.name)}" xmlUrl="${escapeXml(feed.url)}"/>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>Central IA</title></head>\n  <body>\n${lines.join("\n")}\n  </body>\n</opml>\n`;
}

export function fromOpml(text) {
  const doc = new DOMParser().parseFromString(text, "text/xml");
  if (doc.documentElement.localName.toLowerCase() !== "opml") throw new Error("Este arquivo não é uma lista de fontes. No outro leitor de notícias, exporte as fontes em OPML e escolha aquele arquivo.");
  // Arquivo pela metade vira uma lista menor sem avisar: melhor recusar.
  if (doc.querySelector("parsererror")) throw new Error("Este arquivo está danificado ou incompleto. Exporte a lista de novo no outro leitor.");
  const builtIn = new Map(FEEDS.map((feed) => [canonicalUrl(feed.url), feed.id]));
  const feeds = [...doc.querySelectorAll("outline[xmlUrl]")]
    .map((node) => ({ url: node.getAttribute("xmlUrl").trim(), name: node.getAttribute("title") || node.getAttribute("text") || "" }))
    .filter((feed) => canonicalUrl(feed.url));
  if (!feeds.length) throw new Error("Este arquivo não tem nenhuma fonte.");
  // Fonte que a Central já traz só precisa ser ligada de novo.
  return {
    feeds: feeds.filter((feed) => !builtIn.has(canonicalUrl(feed.url))),
    known: [...new Set(feeds.map((feed) => builtIn.get(canonicalUrl(feed.url))).filter(Boolean))],
  };
}

const clean = (text) => String(text || "").replace(/[\[\]\\]/g, "").replace(/\s+/g, " ").trim();

const cleanUrl = (url) => String(url || "").replace(/[()\s]/g, (char) => (char === "(" ? "%28" : char === ")" ? "%29" : "%20"));

const quoted = (text) => `> ${text.replace(/\n/g, "\n> ")}`;
// O que a pessoa acrescentou a uma notícia salva.
export const savedNotes = ({ note, quotes = [] }) => [
  quotes.length && `**Trechos marcados**\n\n${quotes.map(({ text }) => quoted(text)).join("\n\n")}`,
  note && `**Anotação**\n\n${quoted(note)}`,
].filter(Boolean).map((part) => `\n\n${part}`).join("");

export function toMarkdown(title, items, extra = () => "") {
  const body = items.map((item) => `## ${item.url ? `[${clean(item.title) || "Sem título"}](${cleanUrl(item.url)})` : clean(item.title) || "Sem título"}\n\n${item.source || ""}${item.publishedAt ? ` · ${new Date(item.publishedAt).toLocaleDateString("pt-BR")}` : ""}\n\n${item.summary || ""}${extra(item)}`).join("\n\n");
  return `# ${title}\n\n${new Date().toLocaleDateString("pt-BR", { dateStyle: "long" })}\n\n${body}\n`;
}
