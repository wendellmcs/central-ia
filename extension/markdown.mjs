import { canonicalUrl } from './sources.mjs';

const SAFE_PROTOCOLS = new Set(['http:', 'https:']);

export function safeMarkdownUrl(value = '') {
  try {
    const url = new URL(String(value).trim());
    if (!SAFE_PROTOCOLS.has(url.protocol) || url.username || url.password) return '';
    return url.href;
  } catch { return ''; }
}

export function parseMarkdown(input = '') {
  const lines = String(input).replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index += 1; continue; }
    const fence = line.match(/^\s*```\s*([\w.+-]*)\s*$/);
    if (fence) {
      const content = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) content.push(lines[index++]);
      if (index < lines.length) index += 1;
      blocks.push({ type: 'code', language: fence[1], text: content.join('\n') });
      continue;
    }
    const heading = line.match(/^\s{0,3}(#{1,4})\s+(.+?)\s*#*\s*$/);
    if (heading) { blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] }); index += 1; continue; }
    if (/^\s*>/.test(line)) {
      const quote = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) quote.push(lines[index++].replace(/^\s*>\s?/, ''));
      blocks.push({ type: 'quote', text: quote.join('\n') });
      continue;
    }
    const list = line.match(/^\s*([-*+] |\d+[.)] )(.+)$/);
    if (list) {
      const ordered = /^\d/.test(list[1]);
      const items = [];
      while (index < lines.length) {
        const match = lines[index].match(/^\s*([-*+] |\d+[.)] )(.+)$/);
        if (!match || /^\d/.test(match[1]) !== ordered) break;
        items.push(match[2]); index += 1;
      }
      blocks.push({ type: ordered ? 'ol' : 'ul', items });
      continue;
    }
    const paragraph = [line.trim()]; index += 1;
    while (index < lines.length && lines[index].trim() && !/^\s*#{1,4}\s+/.test(lines[index]) && !/^\s*```/.test(lines[index]) && !/^\s*>/.test(lines[index]) && !/^\s*([-*+] |\d+[.)] )/.test(lines[index])) paragraph.push(lines[index].trim()), index += 1;
    blocks.push({ type: 'paragraph', text: paragraph.join('\n') });
  }
  return blocks;
}

function appendInline(parent, value, known) {
  const text = String(value);
  const pattern = /(\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)|\*([^*\n]+)\*|_([^_\n]+)_)/g;
  let cursor = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match.index > cursor) parent.append(document.createTextNode(text.slice(cursor, match.index)));
    if (match[2] || match[3]) { const strong = document.createElement('strong'); strong.textContent = match[2] || match[3]; parent.append(strong); }
    else if (match[4]) { const code = document.createElement('code'); code.textContent = match[4]; parent.append(code); }
    else if (match[5]) {
      const url = safeMarkdownUrl(match[6]);
      if (url && known.has(canonicalUrl(url))) { const link = document.createElement('a'); link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = match[5]; parent.append(link); }
      else parent.append(document.createTextNode(match[5]));
    } else if (match[7] || match[8]) { const em = document.createElement('em'); em.textContent = match[7] || match[8]; parent.append(em); }
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parent.append(document.createTextNode(text.slice(cursor)));
}

// Uma notícia pode induzir a IA a escrever um link falso: só vira link o endereço de alguma das notícias em `items`.
export function renderMarkdown(container, input, items = []) {
  const known = new Set(items.flatMap((item) => [item.url, ...(item.sources || []).map((source) => source.url)]).filter(Boolean).map(canonicalUrl));
  container.replaceChildren();
  for (const block of parseMarkdown(input)) {
    let element;
    if (block.type === 'heading') { element = document.createElement(`h${Math.min(4, block.level + 1)}`); appendInline(element, block.text, known); }
    else if (block.type === 'code') { element = document.createElement('pre'); const code = document.createElement('code'); if (block.language) code.dataset.language = block.language; code.textContent = block.text; element.append(code); }
    else if (block.type === 'quote') { element = document.createElement('blockquote'); appendInline(element, block.text, known); }
    else if (block.type === 'ul' || block.type === 'ol') { element = document.createElement(block.type); block.items.forEach((item) => { const li = document.createElement('li'); appendInline(li, item, known); element.append(li); }); }
    else { element = document.createElement('p'); appendInline(element, block.text, known); }
    container.append(element);
  }
  return container;
}
