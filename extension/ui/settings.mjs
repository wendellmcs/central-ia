// Ajustes: cada mudança é gravada na hora. Só a conexão com a IA tem botão, porque precisa ser testada.
import { ALL_SOURCES, OPENAI, SOURCE_IDS, askAi, buildChatUrl, canonicalUrl, failureText, isLocalEndpoint } from "../sources.mjs";
import { learned } from "../gosto.mjs";
import { archiveSize } from "../arquivo.mjs";
import { VOICE_RATES, buildBackup, estimatePeriodCost, getSettings } from "../storage.mjs";
import { browserAvailability, browserSession, hasOwnAi, translateFeed } from "./ai.mjs";
import { prepareFeed } from "./preparo.mjs";
import { fileName, fromOpml, savedNotes, toMarkdown, toOpml } from "./files.mjs";
import { canSpeak, play, voicesFor } from "./voice.mjs";
import { app, shown, state, taste } from "./state.mjs";
import { busy, button, download, el, formatNumber, iconButton, link, plural, send, timeAgo, toast } from "./dom.mjs";
import { pageFrame } from "./pages.mjs";

const settings = () => state.data.settings;

export async function save(patch) {
  const answer = await send("SAVE_SETTINGS", { settings: patch });
  state.data.settings = answer.settings;
  app.applyAppearance();
}
// Se a pessoa já mexeu de novo no mesmo controle, a falha do clique anterior não pode desfazer o mais novo.
const turns = new Map();
const isLast = (key) => { const turn = {}; turns.set(key, turn); return () => turns.get(key) === turn; };
// Devolve se gravou. Se não gravou, `undo` volta só o controle mexido: refazer a página apagaria o que está digitado em outro campo.
const saveNow = (patch, undo) => { const last = isLast(Object.keys(patch)[0]); return save(patch).then(() => true, (error) => { toast(error.message); if (last()) undo?.(); return false; }); };

const check = (key, label, help) => el("label.chave", {},
  el("input", { type: "checkbox", id: `aj-${key}`, checked: settings()[key], onchange: ({ target }) => saveNow({ [key]: target.checked }, () => { target.checked = settings()[key]; }) }),
  el("span", {}, label, help && el("small", {}, help)));

const radios = (key, options) => el("div.opcoes", { role: "radiogroup" }, ...Object.entries(options).map(([value, label]) => el("label", {},
  el("input", { type: "radio", name: key, value, checked: settings()[key] === value, onchange: () => saveNow({ [key]: value }, () => document.getElementsByName(key).forEach((input) => { input.checked = input.value === settings()[key]; })) }), label)));

const select = (key, label, options, help, cast = Number) => {
  const current = settings()[key];
  // Valor gravado por outra versão pode não estar na lista: aparece mesmo assim, em vez de mostrar outro.
  const known = options.some(([value]) => value === current) ? options : [[current, String(current)], ...options];
  return el("label.campo", {}, el("span", {}, label),
    el("select", { id: `aj-${key}`, onchange: ({ target }) => saveNow({ [key]: cast(target.value) }, () => { target.value = settings()[key]; }) }, ...known.map(([value, text]) => el("option", { value, selected: value === current }, text))),
    help && el("small", {}, help));
};

const number = (key, label, help) => el("label.campo", {}, el("span", {}, label),
  el("input", { type: "number", id: `aj-${key}`, min: 0, step: "any", value: settings()[key], onchange: ({ target }) => {
    const undo = () => { target.value = settings()[key]; };
    if (target.validity.valid && target.value !== "") saveNow({ [key]: Number(target.value) }, undo); else { undo(); toast("Digite um número a partir de zero."); }
  } }),
  help && el("small", {}, help));

const sections = {};
const section = (id, title, build) => { sections[id] = () => el("section.secao", { id: `sec-${id}` }, el("h2", { tabIndex: -1 }, title), ...build().flat()); return [id, title]; };
export const redraw = (id) => {
  const old = document.getElementById(`sec-${id}`);
  if (!old) return;
  const focusId = old.contains(document.activeElement) ? document.activeElement.id : "";
  old.replaceWith(sections[id]());
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
};

// A lista de vozes chega depois de a página abrir: sem isto, o aviso de "sem voz em português" ficaria na tela.
globalThis.speechSynthesis?.addEventListener?.("voiceschanged", () => { if (state.view === "ajustes") redraw("aparencia"); });

const INDEX = [
  section("ia", "Inteligência artificial", aiSection),
  section("fontes", "Fontes", sourcesSection),
  section("avisos", "Avisos e resumo do dia", alertsSection),
  section("gosto", "Seu gosto", tasteSection),
  section("silenciados", "Silenciados", mutedSection),
  section("aparencia", "Aparência e abertura", lookSection),
  section("dados", "Seus dados", dataSection),
];

export function settingsPage() {
  return pageFrame("Ajustes", null,
    el("div.atalhos-secao", { role: "navigation", "aria-label": "Partes dos ajustes" }, ...INDEX.map(([id, title]) => el("button", { type: "button", onclick: () => goTo(id) }, title))),
    ...INDEX.map(([id]) => sections[id]()));
}

export function goTo(id) {
  const target = document.getElementById(`sec-${id}`);
  target?.scrollIntoView();
  target?.querySelector("h2").focus({ preventScroll: true });
}

// ---- IA ----
const PRESETS = [
  { id: "openai", name: "OpenAI", ...OPENAI },
  { id: "outro", name: "Outro serviço compatível", url: "", model: "" },
  { id: "local", name: "IA no seu computador", url: "http://localhost:11434/v1", model: "" },
];
const presetFor = (url) => PRESETS.find(({ id }) => id === (!url || url === OPENAI.url ? "openai" : isLocalEndpoint(url) ? "local" : "outro"));

const FREE = [["translator", "Tradução da lista e dos textos"], ["summarizer", "Pontos principais da notícia"], ["chat", "Perguntas sobre as notícias"]];

export function freeAiPanel(onReady) {
  // O navegador pode levar segundos para responder: o painel já nasce do tamanho final, para não empurrar o botão de baixo na hora do clique.
  const waiting = button("Verificando…", () => {}, { kind: "primario" });
  waiting.disabled = true;
  const note = () => el("small", {}, "O navegador baixa os modelos uma vez e guarda. Pode levar alguns minutos e ocupar alguns GB.");
  const box = el("div.campo", {}, el("ul", {}, ...FREE.map(([, label]) => el("li", {}, `${label}: `, el("span.suave", {}, "verificando se o navegador oferece…")))), el("div.acoes", {}, waiting), note());
  const draw = async () => {
    const found = await Promise.all(FREE.map(async ([kind, label]) => ({ kind, label, status: await browserAvailability(kind) })));
    // Altura exata: `offsetHeight` arredonda, e o painel crescia meio pixel.
    const { height } = box.getBoundingClientRect();
    if (height) box.style.minHeight ||= `${height}px`;
    const usable = found.filter(({ status }) => status !== "unavailable");
    if (!usable.some(({ kind }) => kind === "translator")) {
      box.replaceChildren(el("p", {}, "Este navegador não oferece a tradução grátis. Ela existe no Chrome e no Edge recentes, em computador com espaço livre. Dá para usar uma chave de IA no lugar."));
      return;
    }
    const missing = usable.filter(({ status }) => status !== "available");
    const on = settings().browserAi;
    box.replaceChildren(
      el("ul", {}, ...found.map(({ label, status }) => el("li", {}, `${label}: `, el(`span.${status === "available" && on ? "ok" : "suave"}`, {}, status === "unavailable" ? "não disponível neste navegador" : status === "available" ? (on ? "ligado" : "pronto para ligar") : "precisa baixar")))),
      el("div.acoes", {},
        (!on || missing.length > 0) && button(missing.length ? "Baixar e ligar" : "Ligar", (event) => turnOn(event.currentTarget, missing.map(({ kind }) => kind)), { kind: "primario", id: "ligar-gratis" }),
        on && button("Desligar", async () => { await saveNow({ browserAi: false }); draw(); }, { id: "desligar-gratis" })),
      ...(missing.length ? [note()] : []));
  };
  // Cada download precisa nascer do mesmo clique: todos começam juntos, antes de qualquer espera.
  const turnOn = (node, kinds) => busy(node, async () => {
    const bars = new Map(kinds.map((kind) => [kind, el("progress", { max: 1, value: 0, "aria-label": FREE.find(([id]) => id === kind)[1] })]));
    const jobs = kinds.map((kind) => browserSession(kind, (loaded) => { bars.get(kind).value = loaded; }));
    // Perguntar em português usa também o par inverso, que o navegador baixa à parte.
    if (kinds.includes("chat")) browserSession("toEnglish").catch(() => {});
    box.append(...bars.values());
    const results = await Promise.allSettled(jobs);
    if (await browserAvailability("translator") !== "available") {
      toast("O navegador não conseguiu baixar a tradução. Confira a conexão e o espaço livre.");
      await draw();
      return;
    }
    await save({ browserAi: true });
    if (results.some(({ status }) => status === "rejected")) toast("A tradução está ligada. Outra parte não pôde ser baixada neste computador.");
    else toast("IA grátis ligada");
    await draw();
    onReady?.();
    translateFeed().catch((error) => toast(error.message)).then(prepareFeed);
  });
  draw();
  return box;
}

const originOf = (url) => { try { return new URL(url).origin; } catch { return ""; } };

async function connect(form, status) {
  const endpointUrl = form.url.value.trim(), model = form.model.value.trim(), typed = form.key.value.trim();
  try { buildChatUrl(endpointUrl); } catch (error) { status(error.message, true); return; }
  const local = isLocalEndpoint(endpointUrl);
  const allowed = await chrome.permissions.request({ origins: [`${originOf(endpointUrl)}/*`] });
  if (!allowed) { status("Sem a autorização do navegador não dá para falar com esta IA.", true); return; }
  // Trocar de serviço não pode levar a chave antiga para a nova.
  const current = await getSettings(SOURCE_IDS);
  const apiKey = typed || (originOf(current.endpointUrl) === originOf(endpointUrl) ? current.apiKey : "");
  if (!apiKey && !local) { status("Cole a chave deste serviço.", true); form.key.focus(); return; }
  status("Buscando os modelos…");
  const { names, problem, refused } = await listModels(endpointUrl, apiKey);
  form.models.replaceChildren(...names.map((name) => el("option", { value: name })));
  if (!model && problem) { status(problem, true); (apiKey && refused ? form.key : form.url).focus(); return; }
  if (!model) { status(names.length ? `${plural(names.length, "modelo encontrado", "modelos encontrados")}. Escolha no campo Modelo e conecte de novo.` : "Escreva o nome do modelo e conecte de novo.", !names.length); form.model.focus(); return; }
  status("Testando uma resposta…");
  try {
    const response = await askAi({ settings: { ...current, endpointUrl, model, apiKey }, prompt: "Responda apenas: ok", maxTokens: 400, timeoutMs: 45_000 });
    await send("RECORD_USAGE", { usage: { ...response.usage, model: response.model, purpose: "teste" } });
  } catch (error) { status(`Não conectou: ${error.message}`, true); return; }
  await save({ endpointUrl, model, apiKey });
  form.key.value = "";
  redraw("ia");
  toast(`Conectado: ${model}`);
}

const PRESET_HELP = {
  openai: () => ["Crie a chave em ", link("https://platform.openai.com/api-keys", "platform.openai.com"), ". O uso é cobrado pela OpenAI."],
  outro: () => ["Qualquer serviço que aceite o formato da OpenAI. Copie o endereço, a chave e o nome do modelo da sua conta nele."],
  local: () => ["Em geral não precisa de chave. Confira no seu programa de IA o número da porta e libere nele o acesso (CORS) para ", el("code", {}, `chrome-extension://${chrome.runtime.id}`)],
};

async function listModels(endpointUrl, apiKey) {
  let response;
  try {
    response = await fetch(`${endpointUrl.replace(/\/+$/, "").replace(/\/chat\/completions$/, "")}/models`, { credentials: "omit", headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {}, signal: AbortSignal.timeout(15_000) });
  } catch {
    return { names: [], problem: isLocalEndpoint(endpointUrl) ? "O serviço não respondeu. Confira se ele está aberto e liberado para esta extensão." : "Não foi possível falar com este serviço. Confira o endereço e a sua conexão." };
  }
  if ([401, 403].includes(response.status)) return { names: [], refused: true, problem: apiKey ? "O serviço recusou a chave. Confira se ela foi copiada inteira." : "O serviço recusou a conexão. Confira se ele pede chave ou se precisa ser liberado para esta extensão." };
  // Há serviço sem lista de modelos: aí basta escrever o nome.
  if ([404, 405].includes(response.status)) return { names: [] };
  if (!response.ok) return { names: [], problem: `O serviço ${failureText(new Error(`HTTP ${response.status}`))}. ${response.status === 429 || response.status >= 500 ? "Tente de novo mais tarde." : "Confira o endereço, a chave e a sua conta."}` };
  try {
    const { data } = await response.json();
    return { names: data.map((entry) => String(entry.id).replace(/^models\//, "")).filter(Boolean).sort().slice(0, 500) };
  } catch (error) { return error.name === "TimeoutError" ? { names: [], problem: "O serviço demorou demais para responder. Tente de novo." } : { names: [] }; }
}

function aiSection() {
  const now = settings();
  const chosen = presetFor(now.endpointUrl);
  const form = {};
  const line = el("p", { role: "status", id: "ia-situacao" }, hasOwnAi() ? el("span.ok", {}, `Conectada: ${now.model}`) : "");
  const status = (text, failed = false) => line.replaceChildren(el(`span${failed ? ".falha" : ".suave"}`, {}, text));
  const help = el("small");
  const explain = (preset) => help.replaceChildren(...PRESET_HELP[preset.id]());
  form.url = el("input", { type: "url", id: "ia-endereco", value: now.endpointUrl || chosen.url, placeholder: "https://…/v1", autocomplete: "off", spellcheck: false });
  form.key = el("input", { type: "password", id: "ia-chave", placeholder: now.hasKey ? "Chave guardada. Digite para trocar." : "Cole a chave aqui", autocomplete: "off", spellcheck: false });
  form.models = el("datalist", { id: "ia-modelos" });
  form.model = el("input", { type: "text", id: "ia-modelo", value: now.endpointUrl ? now.model : chosen.model, list: "ia-modelos", placeholder: "Conecte para ver a lista", autocomplete: "off", spellcheck: false });
  explain(chosen);
  const cost = estimatePeriodCost(state.data.usage, now);
  const tokens = state.data.usage.reduce((sum, entry) => sum + (entry.totalTokens || entry.promptTokens + entry.completionTokens), 0);
  return [
    el("p.suave", {}, "A Central funciona sem IA. Ligue uma para traduzir, resumir e perguntar."),
    el("h3", {}, "Grátis, do próprio navegador"),
    el("p.ajuda", {}, "Roda no seu computador. Nada do que você lê sai daqui."),
    freeAiPanel(),
    el("h3", {}, "Com a sua chave"),
    el("p.ajuda", {}, "Respostas melhores. O título e o resumo das notícias, o texto das matérias que você mandar traduzir ou analisar e as suas perguntas vão para o serviço que você escolher. A chave fica só neste navegador."),
    el("label.campo", {}, el("span", {}, "Serviço"), el("select", { id: "ia-empresa", onchange: (event) => { const preset = PRESETS.find(({ id }) => id === event.target.value); form.url.value = preset.url; form.model.value = preset.model; form.key.value = ""; form.models.replaceChildren(); explain(preset); } },
      ...PRESETS.map((preset) => el("option", { value: preset.id, selected: preset === chosen }, preset.name))), help),
    el("label.campo", {}, el("span", {}, "Endereço"), form.url),
    el("label.campo", {}, el("span", {}, "Chave de API"), form.key),
    el("label.campo", {}, el("span", {}, "Modelo"), form.model, form.models),
    line,
    el("div.acoes", {}, button("Conectar e testar", (event) => busy(event.currentTarget, () => connect(form, status)), { kind: "primario", id: "ia-conectar" }),
      (now.hasKey || now.endpointUrl) && button("Remover a chave", async () => { if (!await saveNow({ apiKey: "", endpointUrl: "", model: "" })) return; redraw("ia"); toast("Chave removida deste navegador"); }, { kind: "perigo", id: "ia-remover" })),
    el("h3", {}, "O que a IA faz sozinha"),
    check("autoTranslate", "Traduzir notícias em inglês", "Com a IA grátis ou com a sua chave."),
    select("prepare", "Deixar os pontos principais prontos", [["tudo", "De tudo o que der"], ["destaques", "Só dos destaques da capa"], ["pedido", "Só quando eu pedir"]], "Só com a IA grátis, nunca com a sua chave, e com a Central aberta. Vale para notícias em inglês que vieram com texto. Com a bateria abaixo de 20%, espera.", String),
    check("autoEnrich", "Analisar as 8 principais a cada coleta", "Só com chave. Gasta mais."),
    el("div.linha-campos", {}, number("dailyTokenLimit", "Limite diário automático (tokens)", "Ao chegar nele, a IA só trabalha quando você pede. Token é um pedaço de palavra.")),
    el("details", {}, el("summary", {}, `Uso: ${plural(state.data.usage.length, "chamada recente", "chamadas recentes")}, ${formatNumber(tokens)} tokens`),
      el("div.linha-campos", {}, number("inputPrice", "Preço de entrada (US$ por 1 milhão)"), number("outputPrice", "Preço de saída (US$ por 1 milhão)")),
      el("p.ajuda", {}, cost.total ? `Estimativa: US$ ${cost.total.toLocaleString("pt-BR", { maximumFractionDigits: 4 })} nessas chamadas, cerca de US$ ${cost.perMonth.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} por mês.` : "Informe os preços do seu modelo para ver a estimativa de custo.")),
  ];
}

// ---- Fontes ----
const SOURCE_GROUPS = [
  ["Brasil", (source) => source.lang === "pt"], ["Imprensa internacional", (source) => source.kind === "press" && source.lang !== "pt"],
  ["Empresas de IA", (source) => source.kind === "official"], ["Comunidade, pesquisa, código e vídeos", (source) => ["community", "research", "open-source", "video"].includes(source.kind)],
];

function healthText(id) {
  const health = state.data.health[id];
  if (!health) return el("small", {}, "Ainda não consultada");
  if (!health.ok) return el("small.falha", {}, `Falhou ${timeAgo(health.at)}: ${health.message || "sem resposta"}`);
  return el("small", {}, health.count ? `${plural(health.count, "item", "itens")} ${timeAgo(health.at)}` : `Sem novidade ${timeAgo(health.at)}`);
}

const sourceRow = (source, checked, onchange, ...extra) => el("div.fonte-linha", {},
  el("label.chave", {}, el("input", { type: "checkbox", id: `fonte-${source.id}`, checked, onchange }), el("span", {}, source.name, healthText(source.id))), ...extra);

// Só a fonte clicada vai na mensagem: mandar a lista inteira desfaria o clique anterior ou o de outra janela.
const enableSources = async (ids, enabled) => { state.data.settings = (await send("TOGGLE_SOURCE", { ids, enabled })).settings; };
const undoCheck = (id, box, stored) => { const last = isLast(`fonte-${id}`); return (error) => { toast(error.message); if (last()) box.checked = stored(); }; };
const toggleSource = (id, box) => enableSources([id], box.checked).catch(undoCheck(id, box, () => settings().enabledFeeds.includes(id)));
const toggleCustom = (id, box) => send("TOGGLE_CUSTOM_FEED", { id, enabled: box.checked }).then((answer) => { state.data.settings.customFeeds = answer.customFeeds; }).catch(undoCheck(id, box, () => Boolean(settings().customFeeds.find((feed) => feed.id === id)?.enabled)));

// Primeiro clique: pede a permissão do endereço digitado. Se o feed mora em outro endereço, mostra um segundo botão.
async function addFeed(input, status) {
  const typed = input.value.trim();
  let origin;
  try { origin = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`).origin; } catch { origin = "null"; }
  if (!typed || origin === "null") { status(el("span.falha", {}, "Digite um endereço de site válido.")); return; }
  if (!await chrome.permissions.request({ origins: [`${origin}/*`] })) { status(el("span.falha", {}, "Sem a autorização do navegador não dá para ler este site.")); return; }
  await finishFeed(typed, status);
}

async function finishFeed(url, status) {
  status(el("span.suave", {}, "Procurando o feed…"));
  const answer = await chrome.runtime.sendMessage({ type: "ADD_CUSTOM_FEED", url });
  if (answer.needsOrigin) {
    const { hostname } = new URL(answer.needsOrigin);
    status(el("span", {}, `As notícias deste site ficam em ${hostname}. `), button(`Autorizar ${hostname}`, (event) => busy(event.currentTarget, async () => {
      if (await chrome.permissions.request({ origins: [`${answer.needsOrigin}/*`] })) await finishFeed(url, status);
      else status(el("span.falha", {}, "Sem a autorização do navegador não dá para ler este site."));
    }), { id: "autorizar-origem" }));
    return;
  }
  if (answer.error) { status(el("span.falha", {}, answer.error)); return; }
  state.data.settings.customFeeds = answer.customFeeds;
  redraw("fontes");
  toast(`Fonte adicionada: ${answer.feed.name}`, { label: "Buscar agora", run: app.refresh });
}

function pickFile(accept, read) {
  el("input", { type: "file", accept, onchange: async (event) => {
    const [file] = event.target.files;
    if (!file) return;
    try { if (file.size > 20_000_000) throw new Error("O arquivo é grande demais."); await read(await file.text()); } catch (error) { toast(error instanceof SyntaxError ? "Este arquivo está danificado." : error.message); }
  } }).click();
}

function importOpml(text) {
  const { feeds, known } = fromOpml(text);
  const origins = [...new Set(feeds.map((feed) => `${originOf(feed.url)}/*`))];
  app.dialog("Importar fontes", el("p", {}, `${plural(feeds.length + known.length, "fonte encontrada", "fontes encontradas")} no arquivo.${known.length ? ` ${plural(known.length, "já vem com a Central e só será ligada", "já vêm com a Central e só serão ligadas")} aqui.` : ""}${origins.length ? ` O navegador vai pedir autorização para ler ${plural(origins.length, "site", "sites")}.` : ""}`),
    el("div.acoes", {}, button(origins.length ? "Autorizar e importar" : "Importar", (event) => busy(event.currentTarget, async () => {
      if (origins.length && !await chrome.permissions.request({ origins })) { toast("Importação cancelada."); return; }
      const { customFeeds } = await send("IMPORT_FEEDS", { feeds });
      state.data.settings.customFeeds = customFeeds;
      if (known.length) await enableSources(known, true);
      app.closeDialog();
      redraw("fontes");
      const left = feeds.filter((feed) => !customFeeds.some((entry) => canonicalUrl(entry.url) === canonicalUrl(feed.url))).length;
      toast(left ? `Fontes importadas. ${plural(left, "ficou de fora", "ficaram de fora")}: o limite é de ${customFeeds.length}.` : "Fontes importadas", { label: "Buscar agora", run: app.refresh });
    }), { kind: "primario" })));
}

function sourcesSection() {
  const { enabledFeeds, customFeeds } = settings();
  const input = el("input", { type: "text", id: "nova-fonte", inputMode: "url", placeholder: "site.com.br ou canal do YouTube", autocomplete: "off", onkeydown: (event) => { if (event.key === "Enter") document.getElementById("adicionar-fonte").click(); } });
  const line = el("div.acoes", { role: "status" });
  const status = (...nodes) => line.replaceChildren(...nodes);
  return [
    check("autoRefresh", "Buscar notícias sozinha"),
    el("div.linha-campos", {},
      select("refreshMinutes", "Buscar a cada", [[15, "15 minutos"], [30, "30 minutos"], [60, "1 hora"], [180, "3 horas"], [360, "6 horas"]]),
      select("hours", "Mostrar notícias das últimas", [[24, "24 horas"], [48, "48 horas"], [72, "3 dias"], [168, "7 dias"], [720, "30 dias"]]),
      select("maxItems", "No máximo", [[50, "50 notícias"], [100, "100 notícias"], [150, "150 notícias"], [250, "250 notícias"]])),
    el("h3", {}, "Adicionar uma fonte"),
    el("div.linha-campos", {}, el("label.campo", {}, el("span.so-leitor", {}, "Endereço do site"), input), button("Adicionar", (event) => busy(event.currentTarget, () => addFeed(input, status)), { kind: "primario", id: "adicionar-fonte" })),
    line,
    customFeeds.length > 0 && el("h3", {}, "Minhas fontes"),
    customFeeds.length > 0 && el("div.fontes", {}, ...customFeeds.map((feed) => sourceRow(feed, feed.enabled, (event) => toggleCustom(feed.id, event.target),
      iconButton("fechar", `Remover ${feed.name}`, (event) => busy(event.currentTarget, async () => {
        const { customFeeds: rest } = await send("REMOVE_CUSTOM_FEED", { id: feed.id });
        state.data.settings.customFeeds = rest;
        redraw("fontes");
        toast(`${feed.name} removida`, { label: "Desfazer", run: async () => { state.data.settings.customFeeds = (await send("IMPORT_FEEDS", { feeds: [feed] })).customFeeds; redraw("fontes"); } });
      }))))),
    ...SOURCE_GROUPS.flatMap(([title, test]) => [el("h3", {}, title), el("div.fontes", {}, ...ALL_SOURCES.filter(test).map((source) => sourceRow(source, enabledFeeds.includes(source.id), (event) => toggleSource(source.id, event.target))))]),
    el("div.acoes", {}, button("Importar OPML", () => pickFile(".opml,.xml", importOpml)), button("Exportar OPML", () => download(fileName("fontes", "opml"), toOpml(settings()), "text/x-opml")), el("span.ajuda", {}, "OPML é o formato que os leitores de notícias usam para trocar listas de fontes.")),
  ];
}

// ---- Avisos, silenciados ----
function terms(list, label, placeholder, sectionId) {
  const change = async (term, remove = false) => {
    if (!term.trim()) return;
    try { state.data.settings[list] = (await send("CHANGE_TERM", { list, term, remove }))[list]; redraw(sectionId); document.getElementById(`novo-${list}`)?.focus(); } catch (error) { toast(error.message); }
  };
  const input = el("input", { type: "text", id: `novo-${list}`, maxLength: 60, placeholder, onkeydown: (event) => { if (event.key === "Enter") change(input.value); } });
  return [
    el("div.linha-campos", {}, el("label.campo", {}, el("span", {}, label), input), button("Adicionar", () => change(input.value))),
    settings()[list].length > 0 && el("ul.termos", {}, ...settings()[list].map((term) => el("li.termo", {}, term, iconButton("fechar", `Remover ${term}`, () => change(term, true))))),
  ];
}

function alertsSection() {
  return [
    check("notifications", "Avisar quando chegar notícia nova", "Só na busca automática. No Mac e no Windows, o navegador também precisa ter permissão de notificar."),
    check("badge", "Mostrar a quantidade de novas no ícone"),
    ...terms("watchTerms", "Avisar com destaque quando aparecer", "Ex.: Gemini, regulação", "avisos"),
    check("digestEnabled", "Montar o resumo do dia sozinha", "Sem IA, traz os destaques. Com a sua chave, vem escrito."),
    el("div.linha-campos", {}, el("label.campo", {}, el("span", {}, "Horário do resumo"), el("input", { type: "time", id: "aj-digestTime", value: settings().digestTime, onchange: ({ target }) => { if (target.value) saveNow({ digestTime: target.value }, () => { target.value = settings().digestTime; }); } }))),
  ];
}

function tasteSection() {
  const { up, down } = learned(taste());
  const list = (title, entries) => (entries.length ? [el("h3", {}, title), el("ul.termos", {}, ...entries.map(({ kind, label }) => el("li.termo", {}, `${label} `, el("small", {}, kind))))] : []);
  return [
    el("p.suave", {}, "A capa e a ordem “Para você” usam o que você pediu mais, pediu menos, salvou e abriu. Uma em cada quatro vem de fora do seu gosto, para variar. Tudo isto fica só neste navegador."),
    ...terms("followTerms", "Seguir um assunto", "Ex.: Gemini, robótica", "gosto"),
    check("learn", "Aprender com o que eu abro e salvo", "Desligado, só valem “Mais disto”, “Menos disto” e os assuntos seguidos."),
    ...list("Aparece mais", up), ...list("Aparece menos", down),
    !up.length && !down.length && el("p.ajuda", {}, "Ainda não aprendi nada. Use “Mais disto” e “Menos disto” nas notícias."),
    el("div.acoes", {}, button("Esquecer tudo", confirmForget, { id: "esquecer-gosto" })),
  ];
}

function confirmForget() {
  app.dialog("Esquecer o seu gosto?", el("p", {}, "A Central esquece o que aprendeu com seus pedidos, salvos e leituras. As notícias salvas e os assuntos que você segue continuam."),
    el("div.acoes", {}, button("Esquecer tudo", (event) => busy(event.currentTarget, async () => { state.data.taste = (await send("FORGET_TASTE")).taste; app.closeDialog(); redraw("gosto"); toast("Gosto esquecido"); }), { kind: "perigo", id: "confirmar-esquecer" }), button("Cancelar", app.closeDialog)));
}

function mutedSection() {
  return [el("p.suave", {}, "Notícias com estas palavras não aparecem na lista, nos avisos nem no resumo."), ...terms("mutedTerms", "Palavra ou expressão", "Ex.: criptomoeda", "silenciados")];
}

function voiceFields() {
  if (!canSpeak()) return [];
  const voices = voicesFor("pt-BR").map((voice) => [voice.name, `${voice.name}${voice.localService ? "" : " (pela internet: recebe o texto lido)"}`]);
  return [el("h3", {}, "Voz alta"), el("div.linha-campos", {},
    select("voiceRate", "Velocidade", VOICE_RATES.map((rate) => [rate, `${rate.toLocaleString("pt-BR")}×`])),
    select("voiceName", "Voz em português", [["", "Escolher sozinha"], ...voices], "", String),
    button("Ouvir um exemplo", () => play("exemplo", [{ title: "Exemplo de voz", lang: "pt-BR", text: "Esta é a voz que lê as notícias para você." }]), { iconName: "ouvir", id: "ouvir-exemplo" })),
  !voices.length && el("p.ajuda", {}, "Este computador não tem voz em português instalada. Você pode baixar uma nos ajustes de fala do sistema.")];
}

function lookSection() {
  return [
    el("h3", {}, "Tema"), radios("theme", { system: "Do sistema", light: "Claro", dark: "Escuro" }),
    el("h3", {}, "Letra da leitura"), radios("readingSize", { normal: "Normal", grande: "Grande" }),
    ...voiceFields(),
    el("h3", {}, "A Central começa em"), radios("startView", { capa: "Capa", lista: "Lista" }),
    el("h3", {}, "Ao clicar no ícone, abrir em"), radios("openMode", { janela: "Janela própria", aba: "Aba", painel: "Painel lateral" }),
    el("div.acoes", {}, button("Mudar os atalhos do navegador", () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" })), button("Ver atalhos do teclado", app.showShortcuts)),
  ];
}

// ---- Dados ----
function exportSaved() {
  const entries = Object.values(state.data.saved);
  if (!entries.length) { toast("Você ainda não salvou notícias."); return; }
  download(fileName("salvos", "md"), toMarkdown("Notícias salvas", entries.map(({ item }) => ({ ...item, ...shown(item) })), (item) => savedNotes(state.data.saved[item.id])), "text/markdown");
}

async function restoreCopy(text) {
  const backup = JSON.parse(text), { saved, left, quotesLeft, asks } = await send("RESTORE_BACKUP", { backup });
  const done = `Cópia restaurada: ${plural(saved, "notícia salva", "notícias salvas")}${left ? `. ${plural(left, "não coube", "não couberam")} no limite de 500` : ""}${quotesLeft ? `. ${plural(quotesLeft, "trecho marcado ficou de fora", "trechos marcados ficaram de fora")}: cabem 40 por notícia` : ""}`;
  await app.reload();
  // Com a pergunta aberta, o aviso de baixo ficaria atrás dela: o resultado vai dentro da pergunta.
  if (asks) confirmCopySettings(backup, asks, done); else toast(done);
}

// A cópia pode ter vindo de outra pessoa: o que gasta a chave, as fontes e as fotos só entram com o sim.
function confirmCopySettings(backup, asks, done) {
  app.dialog("Trocar também estes ajustes pelos da cópia?", el("p", { id: "copia-feita" }, `${done}. Os outros ajustes também.`),
    el("p", {}, `A cópia ainda quer trocar ${new Intl.ListFormat("pt-BR").format(asks)}. O que você aceitar substitui o que está aqui. Aceite só se a cópia é sua: feita por outra pessoa, ela pode gastar a sua chave, trazer fontes que você não escolheu ou buscar imagens em sites que você não conhece.`),
    el("div.acoes", {}, button("Manter os meus", app.closeDialog, { id: "copia-manter" }), button("Trocar pelos da cópia", (event) => busy(event.currentTarget, async () => {
      await send("RESTORE_BACKUP", { backup, asked: true });
      app.closeDialog();
      await app.reload();
      toast("Ajustes da cópia aplicados.");
    }), { id: "copia-trocar" })));
}

function confirmErase() {
  app.dialog("Apagar tudo deste navegador?", el("p", {}, "Somem os salvos, as anotações, os trechos marcados, os resumos, as notícias antigas, as fontes que você adicionou, os ajustes e a chave de IA. Não dá para desfazer. Se quiser guardar algo, baixe uma cópia antes."),
    el("div.acoes", {}, button("Apagar tudo", (event) => busy(event.currentTarget, async () => {
      await send("CLEAR_LOCAL_DATA");
      localStorage.removeItem("central-ia.tema");
      location.replace(location.pathname);
    }), { kind: "perigo", id: "confirmar-apagar" }), button("Cancelar", app.closeDialog)));
}

function archivePanel() {
  const total = el("p.ajuda", { id: "antigas-total", role: "status" }, "Contando as notícias antigas guardadas…");
  const count = () => archiveSize().then(({ count: kept, bytes }) => { total.textContent = `${plural(kept, "notícia antiga guardada", "notícias antigas guardadas")}${bytes ? `, em cerca de ${formatNumber(Math.max(0.1, Math.round(bytes / 1e5) / 10))} MB` : ""}. A busca procura nelas também.`; }, () => { total.textContent = "O navegador não deixou consultar as notícias antigas."; });
  count();
  const field = select("archiveDays", "Guardar notícias para a busca por", [[30, "30 dias"], [90, "90 dias"], [180, "180 dias"]]);
  field.addEventListener("change", () => setTimeout(count, 600));
  return [field, total];
}

function dataSection() {
  return [
    ...archivePanel(),
    el("p.suave", {}, "Tudo fica neste navegador. Não há conta, servidor nosso nem rastreamento. A Central só fala com as fontes ligadas, com os sites que você autorizar e com a IA que você escolher. As imagens e miniaturas vêm direto de quem publicou."),
    el("div.acoes", {},
      button("Baixar cópia de segurança", (event) => busy(event.currentTarget, async () => download(fileName("copia", "json"), JSON.stringify(await buildBackup(SOURCE_IDS), null, 2), "application/json")), { iconName: "baixar", id: "baixar-copia" }),
      button("Restaurar cópia", () => pickFile(".json", restoreCopy)),
      button("Exportar salvos em Markdown", exportSaved)),
    el("p.ajuda", {}, "A cópia leva salvos, anotações, fontes e ajustes. Leva também o seu gosto. As notícias antigas, a chave e o endereço da IA ficam de fora. Ao restaurar, a Central pergunta antes de trocar o que gasta a chave (modelo, limite, análise, tradução e resumo automáticos, IA grátis) , as fontes e as fotos das notícias salvas."),
    el("div.acoes", {}, button("Apagar tudo", confirmErase, { kind: "perigo", id: "apagar-tudo" })),
    el("p.ajuda", {}, `Central IA ${chrome.runtime.getManifest().version}`),
  ];
}
