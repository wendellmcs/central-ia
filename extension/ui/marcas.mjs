// Marca-texto do texto completo: do que a pessoa selecionou para o que se guarda, e de volta para a tela.
// Fora do lugar guardado, palavra curta apareceria marcada onde ninguém marcou.
const SEARCHABLE = 12;

// Para cada parágrafo, os pedaços [começo, fim] que devem aparecer marcados.
export function rangesFor(blocks, quotes = []) {
  const found = blocks.map(() => []);
  const put = (text, index, start) => {
    let at = blocks[index]?.text.startsWith(text, start) ? index : -1;
    if (at < 0 && text.length >= SEARCHABLE) {
      at = blocks.findIndex((block) => block.text.includes(text));
      start = at < 0 ? 0 : blocks[at].text.indexOf(text);
    }
    if (at >= 0) found[at].push([start, start + text.length]);
    return at >= 0;
  };
  for (const { text, block = 0, start = 0, parts } of quotes) {
    // Cada pedaço sabe de onde saiu; o texto deles vem emendado por quebras de linha.
    if (parts) { let from = 0; for (const part of parts) { put(text.slice(from, from + part.length), part.block, part.start); from += part.length + 1; } continue; }
    // Código tem quebra de linha dentro do próprio parágrafo: tenta inteiro antes de dividir.
    if (!put(text, block, start)) text.split("\n").forEach((part, index, all) => { if (part && all.length > 1) put(part, block + index, index ? 0 : start); });
  }
  return found.map((ranges) => ranges.sort((a, b) => a[0] - b[0]).reduce((merged, [from, to]) => {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to); else merged.push([from, to]);
    return merged;
  }, []));
}

// O que está selecionado dentro da caixa; nulo se a seleção não toca nenhum parágrafo dela.
export function quoteFrom(selection, box) {
  if (!box || !selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const pieces = [...box.querySelectorAll("[data-bloco]")].filter((node) => range.intersectsNode(node)).map((node) => {
    const upTo = (container, offset) => { const before = document.createRange(); before.selectNodeContents(node); before.setEnd(container, offset); return before.toString().length; };
    const from = node.contains(range.startContainer) ? upTo(range.startContainer, range.startOffset) : 0;
    const to = node.contains(range.endContainer) ? upTo(range.endContainer, range.endOffset) : node.textContent.length;
    const text = node.textContent.slice(from, to);
    return { text: text.trim(), block: Number(node.dataset.bloco), start: from + text.length - text.trimStart().length };
  }).filter((piece) => piece.text);
  if (!pieces.length) return null;
  const parts = pieces.map(({ text, block, start }) => ({ block, start, length: text.length }));
  return { text: pieces.map((piece) => piece.text).join("\n"), block: pieces[0].block, start: pieces[0].start, ...(parts.length > 1 && { parts }) };
}

// O botão que aparece ao lado do que foi selecionado. `boxOf` diz onde se pode marcar.
export function watchSelection(boxOf, button) {
  let timer = 0, held = false;
  document.body.append(button);
  button.hidden = true;
  // Apertar o botão não pode desfazer a seleção que ele vai marcar.
  button.addEventListener("pointerdown", (event) => event.preventDefault());
  const place = () => {
    if (held) return;
    const selection = getSelection();
    button.hidden = !quoteFrom(selection, boxOf());
    if (button.hidden) return;
    const rects = selection.getRangeAt(0).getClientRects(), last = rects[rects.length - 1], area = boxOf().closest("#leitura").getBoundingClientRect();
    if (!last || last.bottom < area.top || last.top > area.bottom) { button.hidden = true; return; }
    const { width, height } = button.getBoundingClientRect();
    button.style.left = `${Math.max(area.left + 8, Math.min(last.right - width / 2, area.right - width - 8))}px`;
    button.style.top = `${last.bottom + 8 + height > area.bottom ? Math.max(area.top + 8, last.top - height - 8) : last.bottom + 8}px`;
  };
  const soon = () => { button.hidden = true; clearTimeout(timer); timer = setTimeout(place, 150); };
  document.addEventListener("selectionchange", soon);
  document.addEventListener("scroll", () => { if (!getSelection().isCollapsed) soon(); }, true);
  addEventListener("resize", soon);
  const onButton = ({ target }) => target instanceof Node && button.contains(target);
  addEventListener("pointerdown", (event) => { held = event.button === 0 && !event.ctrlKey && !onButton(event); }, true);
  // No toque, o clique vem depois de o dedo subir: esconder o botão aqui jogaria o clique no que está embaixo.
  for (const name of ["pointerup", "pointercancel"]) addEventListener(name, (event) => { held = false; if (!onButton(event)) soon(); }, true);
}
