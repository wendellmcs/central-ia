// Primeira abertura: três escolhas, todas com um padrão que já funciona.
import { ALL_SOURCES } from "../sources.mjs";
import { app, state } from "./state.mjs";
import { button, el, toast } from "./dom.mjs";
import { freeAiPanel, save } from "./settings.mjs";

const PACKS = [
  ["Imprensa brasileira", (source) => source.lang === "pt"], ["Imprensa internacional", (source) => source.kind === "press" && source.lang !== "pt"],
  ["Empresas de IA", (source) => source.kind === "official"], ["Comunidade", (source) => source.kind === "community"],
  ["Pesquisa", (source) => source.kind === "research"], ["Código aberto", (source) => source.kind === "open-source"], ["Vídeos", (source) => source.kind === "video"],
];

export function welcome() {
  const enabled = new Set(state.data.settings.enabledFeeds);
  const packOf = (source) => PACKS.find(([, test]) => test(source))?.[0];
  // Quem já usava a versão anterior vê marcado o que tem ligado, e só muda o grupo em que mexer.
  const chosen = new Set(ALL_SOURCES.filter((source) => enabled.has(source.id)).map(packOf));
  // Grupo ligado só em parte aparece assim; clicar nele liga todo.
  const partial = new Set(ALL_SOURCES.filter((source) => chosen.has(packOf(source)) && !enabled.has(source.id)).map(packOf));
  const touched = new Set();
  const finish = async () => {
    const enabledFeeds = ALL_SOURCES.filter((source) => (touched.has(packOf(source)) ? chosen.has(packOf(source)) : enabled.has(source.id))).map((source) => source.id);
    try { await save({ onboarded: true, enabledFeeds }); } catch (error) { toast(`Suas escolhas não foram salvas. ${error.message}`); return; }
    app.closeDialog();
    app.render();
  };
  app.dialog("Bem-vindo à Central IA",
    el("p", {}, "As notícias de inteligência artificial do Brasil e do mundo, em um só lugar. Não precisa de conta e nada do que você faz aqui é rastreado."),
    el("fieldset", {}, el("legend", {}, el("strong", {}, "O que você quer acompanhar?")), el("div.opcoes", {}, ...PACKS.map(([name]) => {
      const label = el("span", {}, partial.has(name) ? `${name} (em parte)` : name);
      return el("label", {}, el("input", { type: "checkbox", checked: chosen.has(name) && !partial.has(name), indeterminate: partial.has(name), onchange: (event) => { touched.add(name); label.textContent = name; if (event.target.checked) chosen.add(name); else chosen.delete(name); } }), label);
    }))),
    el("div.campo", {}, el("strong", {}, "Ler tudo em português, de graça"), el("p.ajuda", {}, "O próprio navegador traduz as notícias, no seu computador. Pode ligar agora ou depois, em Ajustes."), freeAiPanel()),
    el("div.acoes", {}, button("Começar", finish, { kind: "primario", id: "comecar" })));
  // Fechar sem escolher também vale; se não gravar, as boas-vindas só aparecem de novo.
  document.getElementById("dialogo").addEventListener("close", () => { if (!state.data.settings.onboarded) save({ onboarded: true }).catch(() => {}); }, { once: true });
}
