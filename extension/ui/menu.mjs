import { GROUPS, VIEWS, app, collections, counts, state } from "./state.mjs";
import { preparoBox } from "./preparo.mjs";
import { arrange, button, el, formatNumber, icon } from "./dom.mjs";

// Cada botão é criado uma vez e só atualizado: trocar o botão no meio de um clique faz o navegador perder o clique.
const items = new Map();

function item(view, label, iconName, count = 0, extra = "") {
  let node = items.get(view);
  if (!node) {
    node = el(`button.menu-item${extra}`, { onclick: () => app.go(view), dataset: { view } }, iconName && icon(iconName), el("span.nome", {}, label), el("span.conta"));
    items.set(view, node);
  }
  node.lastChild.textContent = count > 0 ? formatNumber(count) : "";
  if (count > 0) node.setAttribute("aria-label", `${label}, ${formatNumber(count)}`); else node.removeAttribute("aria-label");
  if (state.view === view) node.setAttribute("aria-current", "page"); else node.removeAttribute("aria-current");
  return node;
}

const brand = el("p.marca", {}, "Central ", el("span", {}, "IA"));
const savedTitle = el("h2.menu-titulo", {}, "Guardadas");
const followTitle = el("h2.menu-titulo", {}, "Seguindo");
const groupsTitle = el("h2.menu-titulo", {}, "Assuntos");
const footer = el("div.menu-fim", {}, preparoBox, item("ajustes", "Ajustes", "ajustes"), button("Atalhos do teclado", () => app.showShortcuts(), { kind: "texto" }));

export function renderMenu() {
  const total = counts();
  item("ajustes", "Ajustes", "ajustes"); // já está no rodapé: aqui só se marca se é a página atual
  const groups = Object.entries(GROUPS).filter(([id]) => total[`grupo:${id}`] || state.view === `grupo:${id}`);
  const nodes = [
    brand,
    ...["capa", "hoje", "novas", "nao-lidas", "resumo", "videos"].map((view) => item(view, VIEWS[view].label, VIEWS[view].icon, total[view])),
    item("perguntar", "Perguntar à IA", "perguntar"),
    savedTitle,
    item("salvos", VIEWS.salvos.label, VIEWS.salvos.icon, total.salvos),
    ...collections().map((name) => item(`colecao:${name}`, name, null, 0, ".recuado")),
    item("leituras", VIEWS.leituras.label, VIEWS.leituras.icon, total.leituras),
    ...(state.data.settings.followTerms.length ? [followTitle] : []),
    ...state.data.settings.followTerms.map((term) => item(`seguir:${term}`, term, null, total[`seguir:${term}`])),
    ...(groups.length ? [groupsTitle] : []),
    ...groups.map(([id, group]) => item(`grupo:${id}`, group.label, null, total[`grupo:${id}`])),
    footer,
  ];
  arrange(document.getElementById("menu"), nodes);
}
