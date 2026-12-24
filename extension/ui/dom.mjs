// Peças de tela. Texto entra sempre como texto, nunca como HTML: notícia é conteúdo de terceiros.
const SVG = "http://www.w3.org/2000/svg";

const ICONS = {
  menu: "M4 7h16M4 12h16M4 17h16",
  busca: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16.2 16.2 20 20",
  atualizar: "M20 5v5h-5M4 19v-5h5M19 10a7.5 7.5 0 0 0-13.4-2.5M5 14a7.5 7.5 0 0 0 13.4 2.5",
  salvar: "M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z",
  lida: "M4.5 12.5l5 5 10-11",
  naoLida: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  ouvir: "M5 10v4h3l4 3.5v-11L8 10H5M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11",
  parar: "M7 7h10v10H7z",
  fila: "M5 7h14M5 12h8M5 17h8M16 13.500v6l4-3z",
  pausar: "M8.5 6v12M15.5 6v12",
  anterior: "M7 6v12M18 6l-8 6 8 6z",
  proxima: "M17 6v12M6 6l8 6-8 6z",
  marcar: "M14.500 5 19 9.500 10.500 18H6v-4.500zM5 21h14",
  copiar: "M9 9h10v11H9zM15 9V5H5v11h4",
  compartilhar: "M12 15V4M8 7.5 12 4l4 3.5M6 12v7h12v-7",
  abrir: "M14 5h5v5M19 5l-8 8M17 14v5H5V7h5",
  voltar: "M14.5 5.5 8 12l6.5 6.5",
  fechar: "M6 6l12 12M18 6 6 18",
  hoje: "M4 5h12v14H6a2 2 0 0 1-2-2zM16 9h4v8a2 2 0 0 1-2 2h-2M7 9h6M7 12.5h6M7 16h4",
  novas: "M12 3v4M12 17v4M3 12h4M17 12h4M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5",
  resumo: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4",
  video: "M4 6h16v12H4zM10 9.5v5l4.5-2.5z",
  tocar: "M8 5.5v13l11-6.5z",
  perguntar: "M5 5h14v11h-7l-4 3.5V16H5zM9 9h6M9 12h4",
  ajustes: "M4 8h9M17 8h3M4 16h3M11 16h9M15 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M9 13.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5",
  painel: "M4 5h16v14H4zM14 5v14",
  colecao: "M4 6h6l2 2.5h8V18H4z",
  silenciar: "M5 10v4h3l4 3.5v-11L8 10H5M16 10l4 4M20 10l-4 4",
  texto: "M5 6h14M5 10h14M5 14h14M5 18h8",
  leitura: "M12 7c-2-1.5-4.5-2-8-2v12c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2V5c-3.5 0-6 .5-8 2zM12 7v12",
  baixar: "M12 4v11M8 11.5 12 15l4-3.5M5 19h14",
  imprimir: "M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z",
  seguir: "M9.5 5.5 16 12l-6.5 6.5",
  gostei: "M7 11v8H4v-8zM7 11l4-7c1.5 0 2.3 1 2 2.500L12.500 10H19a1.500 1.500 0 0 1 1.500 1.800l-1.300 6A1.500 1.500 0 0 1 17.700 19H7",
  naoGostei: "M7 13V5H4v8zM7 13l4 7c1.500 0 2.300-1 2-2.500L12.500 14H19a1.500 1.500 0 0 0 1.500-1.800l-1.300-6A1.500 1.500 0 0 0 17.700 5H7",
  adicionar: "M12 5v14M5 12h14",
  duvida: "M9 9.500a3 3 0 1 1 4.500 2.600c-1 .6-1.500 1.200-1.500 2.400M12 17.500h.01",
  mais: "M5 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M17 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0",
  alerta: "M12 4 3 19h18zM12 10v4M12 16.5h.01",
};

export function icon(name) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icone");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", ICONS[name] || "");
  svg.append(path);
  return svg;
}

// el("button.primario", { onclick, "aria-label": "Salvar" }, "texto", outroElemento)
export function el(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split(".");
  const node = document.createElement(tag || "div");
  if (classes.length) node.className = classes.join(" ");
  if (tag === "button") node.type = "button";
  // Os filhos entram antes: um select só aceita `value` quando as opções já existem.
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  for (const [key, value] of Object.entries(props || {})) {
    // Em aria-*, falso é um estado que o leitor de tela anuncia, não ausência.
    if (key.startsWith("aria-") && typeof value === "boolean") { node.setAttribute(key, String(value)); continue; }
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key in node && !key.startsWith("aria-") && key !== "list") node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  return node;
}

// Deixa a caixa só com estes nós, nesta ordem, sem tirar da tela o que já está no lugar certo.
export function arrange(box, nodes) {
  if (!box.firstChild) { box.append(...nodes); return; }
  const wanted = new Set(nodes);
  for (const node of [...box.childNodes]) if (!wanted.has(node)) node.remove();
  nodes.forEach((node, index) => { if (box.childNodes[index] !== node) box.insertBefore(node, box.childNodes[index] || null); });
}

export function iconButton(name, label, onclick, extra = {}) {
  return el("button.botao-icone", { "aria-label": label, title: label, onclick, ...extra }, icon(name));
}

export function button(label, onclick, { iconName, kind = "secundario", ...extra } = {}) {
  return el(`button.botao.${kind}`, { onclick, ...extra }, iconName && icon(iconName), el("span", {}, label));
}

// Menu de ações junto do botão que o abriu. Esc, clique fora e volta do foco são do próprio navegador.
export function openMenu(opener, choices) {
  document.getElementById("linha-menu")?.remove();
  const menu = el("div.mais-menu", { id: "linha-menu", popover: "auto" }, ...choices.filter(Boolean).map(([iconName, label, id, run, pressed]) => button(label, () => { menu.hidePopover(); run(); }, { iconName, kind: "texto", id, "aria-pressed": pressed })));
  menu.addEventListener("toggle", ({ newState }) => { if (newState === "closed") menu.remove(); });
  document.body.append(menu);
  menu.showPopover();
  const { right, bottom, top } = opener.getBoundingClientRect(), { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(right - width, innerWidth - width - 8))}px`;
  menu.style.top = `${bottom + 4 + height > innerHeight ? Math.max(8, top - height - 4) : bottom + 4}px`;
  menu.querySelector("button").focus();
}

export async function send(type, payload = {}) {
  const answer = await chrome.runtime.sendMessage({ type, ...payload }).catch((error) => {
    console.error(error);
    throw new Error("A Central perdeu contato com o navegador. Recarregue esta página.");
  });
  if (answer?.error) throw new Error(answer.error);
  return answer;
}

const FALLBACK = "Não foi possível concluir. Tente de novo.";
// Só Error simples traz texto nosso, em português; TypeError e erros do navegador vêm em inglês e com jargão.
function errorText(error) {
  if (error?.name === "Error" && error.message) return error.message;
  console.error(error);
  return FALLBACK;
}

let toastTimer;
export function toast(message, action) {
  const box = document.getElementById("aviso");
  clearTimeout(toastTimer);
  box.replaceChildren(el("span", {}, message), ...(action ? [button(action.label, async () => { box.hidden = true; try { await action.run(); } catch (error) { toast(errorText(error)); } }, { kind: "texto" })] : []));
  box.hidden = false;
  // Reabrir como popover põe o aviso por cima de uma janela de diálogo aberta.
  if (box.matches(":popover-open")) box.hidePopover();
  box.showPopover();
  toastTimer = setTimeout(() => { box.hidden = true; }, action ? 7000 : 4000);
}

// Botão que espera uma tarefa: mostra que está trabalhando, ignora clique repetido e conta o erro.
export async function busy(node, work) {
  if (node?.getAttribute("aria-busy") === "true") return undefined;
  node?.setAttribute("aria-busy", "true");
  try { return await work(); } catch (error) { toast(errorText(error)); return undefined; } finally { node?.removeAttribute("aria-busy"); }
}

const relative = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });
const shortDate = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short" });
const oldDate = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", year: "numeric" });
const fullDate = new Intl.DateTimeFormat("pt-BR", { dateStyle: "long", timeStyle: "short" });
const numbers = new Intl.NumberFormat("pt-BR");

export const formatNumber = (value) => numbers.format(value);
export const plural = (count, one, many) => `${numbers.format(count)} ${count === 1 ? one : many}`;

export function timeAgo(value, now = Date.now()) {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return "sem data";
  const minutes = Math.round((time - now) / 60_000);
  if (Math.abs(minutes) < 1) return "agora";
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  if (Math.abs(minutes) < 1440) return relative.format(Math.round(minutes / 60), "hour");
  // "Ontem" é o dia do calendário, não as últimas 24 horas.
  const days = Math.round((new Date(time).setHours(12, 0, 0, 0) - new Date(now).setHours(12, 0, 0, 0)) / 86_400_000);
  if (Math.abs(days) < 7) return relative.format(days, "day");
  return (new Date(time).getFullYear() === new Date(now).getFullYear() ? shortDate : oldDate).format(time);
}

export function timeTag(value) {
  if (!value || Number.isNaN(Date.parse(value))) return el("span", {}, "sem data");
  return el("time", { dateTime: value, title: fullDate.format(Date.parse(value)) }, timeAgo(value));
}

export function safeImage(url, className) {
  if (!/^https:\/\//.test(url || "")) return null;
  const image = el(`img.${className}`, { alt: "", loading: "lazy", decoding: "async", referrerPolicy: "no-referrer", src: url });
  image.addEventListener("error", () => image.remove());
  return image;
}

export function link(url, label, props = {}) {
  let safe = "";
  try { const parsed = new URL(url); if (["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password) safe = parsed.href; } catch { /* endereço inválido vira texto */ }
  return safe ? el("a", { href: safe, target: "_blank", rel: "noopener noreferrer", ...props }, label) : el("span", {}, label);
}

export function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
