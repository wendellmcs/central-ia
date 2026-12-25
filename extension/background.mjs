import { SOURCE_IDS, collectNews, askAi, failureText, fetchText, canonicalUrl, pageAddress, pageRoute, rankItems, isMuted, createTranslationPrompt, createReadingPrompt, hasSubstance, createDailyPrompt, parseReadings, pickHighlights, discoverFeedLink, extractYoutubeChannelFeed, youtubeChannelIdFromUrl, matchWatchTerms, isLocalEndpoint, safeHttpUrl, storyId } from './sources.mjs';
import { getSettings, updateSettings, getSnapshot, saveSnapshot, recordUsage, getDailyTokens, getUsage, getTranslations, saveTranslations, translationOf, getReadings, saveReading, getSeenIds, markSeen, diffNewIds, getSaved, toggleSaved, updateSaved, saveItem, addQuote, removeQuote, getReadIds, markRead, toggleRead, getWeekLog, recordWeekEntries, getDigests, saveDigest, getQueue, saveQueue, getHealth, recordHealth, getVisit, saveVisit, restoreBackup, restoreAskedSettings, localDateKey, clearLocalData, normalizeCustomFeeds, normalizeWatchTerms, getTaste, recordSignal, forgetTaste } from './storage.mjs';
import { archiveNews, clearArchive, pruneArchive } from './arquivo.mjs';

const extensionApi = globalThis.chrome || globalThis.browser;
const PAGE = 'dashboard.html';
const REFRESH_ALARM = 'ai-news-refresh';
const DIGEST_ALARM = 'ai-news-digest';
const QUEUE_ALARM = 'ai-news-queue';
// O navegador encerra o segundo plano se uma resposta demora mais de 30 s.
const BACKGROUND_TIMEOUT_MS = 28_000;

// Muda quando a pessoa apaga tudo: trabalho começado antes não pode regravar o que foi apagado.
let dataEpoch = 0;
let activeRefresh = null;
let activeQueue = null;
let activeDigest = null;

export function nextDigestAt(time = '08:00', now = new Date()) {
  const [hours, minutes] = time.split(':').map(Number);
  const next = new Date(now);
  next.setHours(hours, minutes, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next.getTime();
}

// Recriar um alarme reinicia a contagem. Como o segundo plano acorda a toda hora,
// só mexe no que mudou; senão a coleta automática nunca chegaria a acontecer.
async function scheduleAlarms() {
  const alarms = extensionApi?.alarms;
  if (!alarms) return;
  const settings = await getSettings(SOURCE_IDS);
  const current = await alarms.get(REFRESH_ALARM);
  if (!settings.autoRefresh) await alarms.clear(REFRESH_ALARM);
  else if (current?.periodInMinutes !== settings.refreshMinutes) await alarms.create(REFRESH_ALARM, { periodInMinutes: settings.refreshMinutes });
  if (!settings.digestEnabled) { await alarms.clear(DIGEST_ALARM); return; }
  const when = nextDigestAt(settings.digestTime);
  const digest = await alarms.get(DIGEST_ALARM);
  if (Math.abs((digest?.scheduledTime || 0) - when) > 60_000) await alarms.create(DIGEST_ALARM, { when });
}

// Fonte fora do ar não apaga o que já tinha chegado dela: a notícia fica até sair da janela.
function keepFromFailedSources(result, previous, settings, skipped) {
  const failed = new Set([...result.health.filter((entry) => !entry.ok).map((entry) => entry.id), ...skipped]);
  if (!failed.size) return { items: result.items, videos: result.videos };
  const since = Date.now() - settings.hours * 3_600_000;
  const urls = new Set(result.items.map((item) => canonicalUrl(item.url)));
  const kept = previous.items.filter((item) => failed.has(item.sourceId) && Date.parse(item.publishedAt || item.arrivedAt) >= since && !urls.has(canonicalUrl(item.url)));
  return {
    items: kept.length ? rankItems([...result.items, ...kept]).slice(0, settings.maxItems) : result.items,
    videos: failed.has('youtube') && !result.videos.length ? previous.videos : result.videos,
  };
}

async function collectAndSave(reason) {
  const epoch = dataEpoch;
  // Confere colado em cada gravação: a limpeza entra na mesma fila, então o que passar daqui é apagado por ela.
  const erased = () => epoch !== dataEpoch;
  const settings = await getSettings(SOURCE_IDS);
  const health = await getHealth();
  const active = new Set([...settings.enabledFeeds, ...settings.customFeeds.filter((feed) => feed.enabled).map((feed) => feed.id)]);
  // Só a coleta automática respeita a espera; quem clica em "Atualizar" quer tentar agora.
  const skipped = reason === 'scheduled' ? [...active].filter((id) => (health[id]?.retryAt || 0) > Date.now()) : [];
  const result = await collectNews({ hours: settings.hours, enabledFeeds: settings.enabledFeeds, maxItems: settings.maxItems, customFeeds: settings.customFeeds, skip: skipped });
  const previous = await getSnapshot();
  if (erased()) return previous;
  const { items, videos } = keepFromFailedSources(result, previous, settings, skipped);
  const now = new Date().toISOString();
  const arrival = new Map(previous.items.map((item) => [item.id, item.arrivedAt]));
  const snapshot = await saveSnapshot({ ...result, videos, reason, items: items.map((item) => ({ ...item, arrivedAt: arrival.get(item.id) || now })) });
  if (!erased()) await recordHealth(result.health);
  if (!erased()) await recordWeekEntries(snapshot.items);
  // Banco cheio ou bloqueado não pode parar a coleta; quem avisa é a busca, quando alguém for usá-lo.
  // As da coleta anterior vão junto: a tradução pode ter chegado depois, e elas talvez estejam saindo da lista.
  if (!erased()) await getTranslations().then((translations) => archiveNews([...previous.items, ...snapshot.items], { translations, days: settings.archiveDays, cancelled: erased })).catch(() => {});
  if (!erased()) await notifyNews(snapshot, reason, settings, erased);
  await updateBadge().catch(() => {});
  if (!erased()) {
    await enqueue(snapshot, settings, erased);
    runQueue().catch(() => {});
  }
  return snapshot;
}

export function refreshFeed({ reason = 'scheduled' } = {}) {
  if (activeRefresh) return activeRefresh;
  const run = collectAndSave(reason).finally(() => { if (activeRefresh === run) activeRefresh = null; });
  activeRefresh = run;
  return run;
}

const canUseAi = (settings) => Boolean(settings.endpointUrl && settings.model && (settings.apiKey || isLocalEndpoint(settings.endpointUrl)));

async function enqueue(snapshot, settings, erased) {
  if (!canUseAi(settings)) return;
  const translations = await getTranslations();
  const readings = await getReadings();
  const foreign = snapshot.items.filter((item) => item.lang !== 'pt' && !translationOf(translations, item.id));
  const videos = snapshot.videos.slice(0, 20).map((video) => `vid:${video.videoId}`).filter((id) => !translationOf(translations, id));
  if (erased()) return;
  await saveQueue({
    enrich: settings.autoEnrich ? snapshot.items.filter(hasSubstance).slice(0, 8).filter((item) => { const reading = translationOf(readings, item.id); return !reading?.analysis || reading.auto; }).map((item) => item.id) : [],
    // Com a tradução do navegador ligada, quem traduz é a tela, de graça.
    translate: settings.autoTranslate && !settings.browserAi ? [...foreign.slice(0, 60).map((item) => item.id), ...videos] : [],
  });
}

const TRANSLATE_BATCH = 8;
const ENRICH_BATCH = 2;

async function processQueue() {
  const epoch = dataEpoch;
  let failures = 0;
  while (epoch === dataEpoch) {
    const queue = await getQueue();
    const kind = queue.translate.length ? 'translate' : queue.enrich.length ? 'enrich' : null;
    const settings = await getSettings(SOURCE_IDS);
    // Limite do dia ou duas falhas seguidas: para tudo. A próxima coleta remonta a fila.
    if (!kind || !canUseAi(settings) || failures > 1 || await getDailyTokens() >= settings.dailyTokenLimit) { await saveQueue({}); return; }
    const ids = queue[kind].slice(0, kind === 'translate' ? TRANSLATE_BATCH : ENRICH_BATCH);
    const snapshot = await getSnapshot();
    const known = new Map([...snapshot.items.map((item) => [item.id, item]), ...snapshot.videos.map((video) => [`vid:${video.videoId}`, { id: `vid:${video.videoId}`, title: video.title, summary: '' }])]);
    const items = ids.map((id) => known.get(id)).filter(Boolean);
    if (items.length) {
      try {
        const prompt = kind === 'translate' ? createTranslationPrompt(items) : createReadingPrompt(items);
        const response = await askAi({ settings, prompt, maxTokens: 3200, timeoutMs: BACKGROUND_TIMEOUT_MS });
        if (epoch !== dataEpoch) return;
        await recordUsage({ ...response.usage, model: response.model, purpose: kind === 'translate' ? 'tradução' : 'leitura', automatic: true });
        const wanted = new Set(items.map((item) => item.id));
        const entries = parseReadings(response.answer).filter((entry) => wanted.has(entry.id));
        if (kind === 'enrich') for (const entry of entries) if (entry.analysis) await saveReading(entry);
        await saveTranslations(entries);
        failures = entries.length ? 0 : failures + 1;
      } catch { failures += 1; }
    }
    if (epoch !== dataEpoch) return;
    const latest = await getQueue();
    await saveQueue({ ...latest, [kind]: latest[kind].filter((id) => !ids.includes(id)) });
  }
}

export async function runQueue() {
  if (activeQueue) return activeQueue;
  const { translate, enrich } = await getQueue();
  if (!translate.length && !enrich.length) { await extensionApi?.alarms?.clear?.(QUEUE_ALARM); return undefined; }
  // Se o segundo plano for desligado no meio, este alarme acorda e continua da fila gravada.
  await extensionApi?.alarms?.create?.(QUEUE_ALARM, { periodInMinutes: 1 });
  if (activeQueue) return activeQueue;
  const run = processQueue().finally(async () => {
    if (activeQueue !== run) return;
    activeQueue = null;
    await extensionApi?.alarms?.clear?.(QUEUE_ALARM);
  });
  activeQueue = run;
  return run;
}

function notify(id, title, message) {
  try {
    extensionApi?.notifications?.create?.(id, { type: 'basic', iconUrl: extensionApi.runtime.getURL('icons/icon128.png'), title, message: String(message).slice(0, 220) });
  } catch { /* notificação indisponível neste ambiente */ }
}

// Avisa só o que apareceu desde o último aviso, e só na coleta automática: quem clicou em atualizar já está olhando.
// Na coleta feita para o resumo do dia sai só o alerta de palavra: o próprio resumo já é um aviso.
async function notifyNews(snapshot, reason, settings, erased) {
  const seen = await getSeenIds();
  if (erased()) return;
  const fresh = new Set(diffNewIds(snapshot.items.map((item) => item.id), seen));
  await markSeen(snapshot.items.map((item) => item.id));
  if (!seen.length || !fresh.size || !['scheduled', 'digest'].includes(reason) || !settings.notifications) return;
  const items = snapshot.items.filter((item) => fresh.has(item.id) && !isMuted(item, settings.mutedTerms));
  if (!items.length) return;
  const hits = matchWatchTerms(items, settings.watchTerms).slice(0, 3);
  for (const hit of hits) notify(`ai-news|noticia|${hit.id}`, `Alerta: ${hit.term}`, hit.title);
  if (hits.length || reason === 'digest') return;
  const title = items.length === 1 ? '1 notícia nova de IA' : `${items.length} notícias novas de IA`;
  notify(`ai-news|noticia|${items[0].id}`, title, items.slice(0, 3).map((item) => item.title).join(' • '));
}

async function updateBadge() {
  const action = extensionApi?.action;
  if (!action?.setBadgeText) return;
  const settings = await getSettings(SOURCE_IDS);
  const visit = await getVisit();
  const { items } = await getSnapshot();
  const count = settings.badge && visit ? items.filter((item) => item.arrivedAt > visit && !isMuted(item, settings.mutedTerms)).length : 0;
  await action.setBadgeText({ text: count ? (count > 99 ? '99+' : String(count)) : '' });
  await action.setBadgeBackgroundColor?.({ color: '#c2410c' });
}

export async function buildDigest({ force = false, reason = 'manual' } = {}) {
  const epoch = dataEpoch;
  const settings = await getSettings(SOURCE_IDS);
  const date = localDateKey();
  const existing = (await getDigests()).find((digest) => digest.date === date);
  if (existing && !force) return existing;
  // Sem IA sairia só a lista, por cima de um texto que a pessoa já pagou.
  if (existing?.text && !canUseAi(settings)) throw new Error('Para refazer é preciso ligar uma IA em Ajustes, com endereço, modelo e, se ela pedir, chave. O resumo anterior continua aqui.');
  let snapshot = await getSnapshot();
  if (Date.now() - Date.parse(snapshot.generatedAt || 0) > 2 * 3_600_000) snapshot = await refreshFeed({ reason });
  const items = pickHighlights(snapshot.items, { mutedTerms: settings.mutedTerms });
  if (!items.length) return null;
  let text = '';
  const allowed = canUseAi(settings) && (force || await getDailyTokens() < settings.dailyTokenLimit);
  if (allowed) {
    try {
      const response = await askAi({ settings, prompt: createDailyPrompt(items), maxTokens: 1600, timeoutMs: BACKGROUND_TIMEOUT_MS });
      if (epoch !== dataEpoch) return null;
      await recordUsage({ ...response.usage, model: response.model, purpose: 'resumo do dia', automatic: !force });
      text = response.answer;
    } catch (error) {
      // Refazer não pode trocar um texto pronto por nada. Na primeira vez, o resumo sai com os destaques escolhidos aqui.
      if (existing?.text) throw new Error(`${error.message} O resumo anterior continua aqui.`);
    }
  }
  if (epoch !== dataEpoch) return null;
  return saveDigest({ date, text, byAi: Boolean(text), items });
}

// Navegador fechado na hora marcada: o resumo sai na próxima vez que ele abrir.
function digestIfDue() {
  // Dois alarmes quase juntos pagariam duas vezes pelo mesmo resumo.
  activeDigest ??= makeDueDigest().finally(() => { activeDigest = null; });
  return activeDigest;
}

async function makeDueDigest() {
  const settings = await getSettings(SOURCE_IDS);
  const now = new Date();
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  if (!settings.digestEnabled || clock < settings.digestTime) return;
  if ((await getDigests()).some((digest) => digest.date === localDateKey(now))) return;
  const digest = await buildDigest({ reason: 'digest' });
  if (digest && settings.notifications) notify(`ai-news|resumo|${digest.date}`, 'Seu resumo do dia está pronto', digest.items.slice(0, 3).map((item) => item.title).join(' • '));
}

const hasPermission = async (origin) => (extensionApi?.permissions?.contains ? extensionApi.permissions.contains({ origins: [`${origin}/*`] }) : true);

// A permissão é pedida pela página, dentro do clique. Aqui só se confere, e se
// devolve a origem que falta: o feed pode morar em outro endereço que o site.
async function addCustomFeed(rawUrl, rawName = '') {
  const input = String(rawUrl || '').trim();
  let url;
  try { url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`); } catch { return { error: 'Digite um endereço de site válido.' }; }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return { error: 'Digite um endereço de site válido.' };
  if (!await hasPermission(url.origin)) return { needsOrigin: url.origin };
  let page = '';
  try { page = await fetchText(url.href); } catch (error) { return { error: `O site ${failureText(error)}.` }; }
  const channelFeed = extractYoutubeChannelFeed(page, url.href);
  // Guardar a página comum criaria uma fonte morta: só vale como feed se a resposta for RSS ou Atom.
  const pageIsFeed = /<(rss|feed|rdf:RDF)(\s|>)/i.test(page.trimStart().slice(0, 600));
  const feedUrl = pageIsFeed ? url.href : channelFeed || discoverFeedLink(page, url.href);
  if (!feedUrl) return { error: 'Este site não oferece um feed RSS. Procure no site um link chamado “RSS” ou “Feed” e cole aqui.' };
  const feedOrigin = new URL(feedUrl).origin;
  if (!await hasPermission(feedOrigin)) return { needsOrigin: feedOrigin };
  const title = (page.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/\s+/g, ' ').trim();
  const name = String(rawName || '').trim() || title || url.hostname;
  const channelId = youtubeChannelIdFromUrl(feedUrl);
  const isYoutube = Boolean(channelId) || /(^|\.)youtube\.com$/i.test(new URL(feedUrl).hostname);
  const [feed] = normalizeCustomFeeds([isYoutube ? { name, url: feedUrl, kind: 'youtube', channelId } : { name, url: feedUrl, kind: 'custom' }]);
  if (!feed) return { error: 'Digite um endereço de site válido.' };
  const { customFeeds } = await changeFeeds((feeds) => [...feeds.filter((entry) => entry.id !== feed.id), feed]);
  if (!customFeeds.some((entry) => entry.id === feed.id)) return { error: `Você já tem ${customFeeds.length} fontes suas, que é o limite. Remova alguma para adicionar esta.` };
  return { feed, customFeeds };
}

async function changeFeeds(change) {
  const { customFeeds } = await updateSettings((current) => ({ ...current, customFeeds: change(current.customFeeds) }), SOURCE_IDS);
  return { customFeeds };
}

async function changeSettings(patch = {}) {
  const settings = await updateSettings((current) => ({ ...current, ...(typeof patch === 'function' ? patch(current) : patch) }), SOURCE_IDS);
  // Já está gravado: alarme, ícone ou painel com defeito não pode virar "não salvou".
  await Promise.allSettled([scheduleAlarms(), applyOpenMode(settings), updateBadge(), ...(Object.hasOwn(patch, 'archiveDays') ? [pruneArchive(settings.archiveDays)] : [])]);
  return settings;
}

const withoutKey = ({ apiKey, ...settings }) => ({ ...settings, hasKey: Boolean(apiKey) });

async function getState() {
  const saved = await getSaved();
  return {
    settings: withoutKey(await getSettings(SOURCE_IDS)), snapshot: await getSnapshot(), saved,
    readIds: await getReadIds(), translations: await getTranslations(), readings: await getReadings(),
    digests: await getDigests(), weekLog: await getWeekLog(), health: await getHealth(), visit: await getVisit(),
    taste: await getTaste(), usage: await getUsage(), dailyTokens: await getDailyTokens(),
  };
}

const handlers = {
  GET_STATE: getState,
  REFRESH_NOW: () => refreshFeed({ reason: 'manual' }),
  // Listas têm mensagem própria: uma janela desatualizada não pode apagar o que outra acabou de incluir.
  SAVE_SETTINGS: async ({ settings: { customFeeds: _feeds, watchTerms: _watch, mutedTerms: _muted, followTerms: _follow, ...patch } = {} }) => ({ settings: withoutKey(await changeSettings(patch)) }),
  TOGGLE_SOURCE: async ({ ids, enabled }) => ({ settings: withoutKey(await changeSettings(({ enabledFeeds }) => {
    const rest = enabledFeeds.filter((id) => !ids.includes(id));
    return { enabledFeeds: enabled ? [...rest, ...ids] : rest };
  })) }),
  CHANGE_TERM: async ({ list, term, remove }) => {
    if (!['watchTerms', 'mutedTerms', 'followTerms'].includes(list)) return { error: 'Lista desconhecida.' };
    const same = (entry) => entry.toLocaleLowerCase('pt-BR') === String(term).trim().toLocaleLowerCase('pt-BR');
    const settings = await updateSettings((current) => ({ ...current, [list]: remove ? current[list].filter((entry) => !same(entry)) : [...current[list], term] }), SOURCE_IDS);
    const [wanted] = normalizeWatchTerms([term]);
    if (!remove && wanted && !settings[list].some((entry) => entry.toLocaleLowerCase() === wanted.toLocaleLowerCase())) return { error: `Você já tem ${settings[list].length} palavras aqui, que é o limite. Remova alguma para incluir esta.` };
    await updateBadge().catch(() => {});
    return { [list]: settings[list] };
  },
  ADD_CUSTOM_FEED: ({ url, name }) => addCustomFeed(url, name),
  IMPORT_FEEDS: ({ feeds }) => changeFeeds((current) => [...current, ...(Array.isArray(feeds) ? feeds : [])]),
  REMOVE_CUSTOM_FEED: ({ id }) => changeFeeds((current) => current.filter((feed) => feed.id !== id)),
  TOGGLE_CUSTOM_FEED: ({ id, enabled }) => changeFeeds((current) => current.map((feed) => (feed.id === id ? { ...feed, enabled: enabled !== false } : feed))),
  TASTE: async ({ id, signal, undo }) => ({ taste: await recordSignal(id, signal, { undo: Boolean(undo) }) }),
  FORGET_TASTE: async () => ({ taste: await forgetTaste() }),
  TOGGLE_SAVED: ({ item }) => toggleSaved(item),
  UPDATE_SAVED: ({ id, collection, note, quotes }) => updateSaved(id, { collection, note, quotes }),
  ADD_QUOTE: ({ item, quote }) => addQuote(item, quote),
  REMOVE_QUOTE: ({ id, quote }) => removeQuote(id, quote),
  TOGGLE_READ: ({ id }) => toggleRead(id),
  MARK_READ: async ({ ids, id }) => ({ readIds: await markRead(Array.isArray(ids) ? ids : [id].filter(Boolean)) }),
  SAVE_TRANSLATIONS: async ({ entries }) => ({ saved: await saveTranslations(entries) }),
  SAVE_READING: async ({ entry }) => ({ reading: await saveReading(entry) }),
  RECORD_USAGE: async ({ usage }) => ({ usage: await recordUsage(usage) }),
  BUILD_DIGEST: async ({ force }) => ({ digest: await buildDigest({ force }) }),
  VISITED: async () => { const at = await saveVisit(); await updateBadge().catch(() => {}); return { at }; },
  // `asked` só vem depois de a pessoa aceitar a troca do que gasta a chave e das fontes.
  RESTORE_BACKUP: async ({ backup, asked }) => { const result = asked === true ? await restoreAskedSettings(backup, SOURCE_IDS) : await restoreBackup(backup, SOURCE_IDS); await changeSettings(); return result || {}; },
  CLEAR_LOCAL_DATA: async () => {
    dataEpoch += 1;
    activeRefresh = null;
    activeQueue = null;
    // Primeiro o que pode falhar: dizer "apagado" com notícia guardada seria mentira.
    try { await clearArchive(); } catch { throw new Error('O navegador não conseguiu apagar as notícias antigas, e por isso o resto continua aqui. Feche e abra o navegador e tente de novo.'); }
    await clearLocalData();
    await Promise.allSettled([scheduleAlarms(), updateBadge()]);
    return { cleared: true };
  },
};

async function applyOpenMode(settings) {
  await extensionApi?.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: settings.openMode === 'painel' });
}

// Reaproveita a Central já aberta em vez de encher a barra de abas.
async function openCentral(hash = '') {
  const url = `${extensionApi.runtime.getURL(PAGE)}${hash}`;
  const [open] = await extensionApi.runtime.getContexts?.({ contextTypes: ['TAB'] }).catch(() => []) || [];
  if (open?.tabId > 0) {
    try {
      await extensionApi.tabs.update(open.tabId, { active: true, ...(hash ? { url } : {}) });
      await extensionApi.windows.update(open.windowId, { focused: true });
      return;
    } catch { /* a aba fechou neste instante: abre outra */ }
  }
  const { openMode } = await getSettings(SOURCE_IDS);
  if (openMode === 'aba') await extensionApi.tabs.create({ url });
  else await extensionApi.windows.create({ url, type: 'popup', width: 1360, height: 880, focused: true });
}

// O player do YouTube recusa ("Erro 153") página que não se identifica, e páginas
// de extensão não mandam Referer. A regra vale só para o player aberto por esta extensão.
async function identifyToYoutube() {
  await extensionApi?.declarativeNetRequest?.updateDynamicRules?.({
    removeRuleIds: [1],
    addRules: [{
      id: 1, priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: `https://${extensionApi.runtime.id}.chromiumapp.org/` }] },
      condition: { initiatorDomains: [extensionApi.runtime.id], requestDomains: ['www.youtube-nocookie.com'], resourceTypes: ['sub_frame'] },
    }],
  });
}

const WEB = ['http://*/*', 'https://*/*'];
async function createMenus() {
  const menus = extensionApi?.contextMenus;
  if (!menus) return;
  await menus.removeAll();
  menus.create({ id: 'guardar-pagina', title: 'Guardar na Central IA', contexts: ['page', 'selection'], documentUrlPatterns: WEB });
  menus.create({ id: 'guardar-link', title: 'Guardar este link na Central IA', contexts: ['link'], targetUrlPatterns: WEB });
}

// O navegador não conta o texto do link: o nome sai do próprio endereço.
function titleFromUrl({ pathname, hostname }) {
  let name = pathname.split('/').filter(Boolean).at(-1) || '';
  try { name = decodeURIComponent(name); } catch { /* endereço com % solto: fica como está */ }
  name = name.replace(/\.\w{2,5}$/, '').replace(/[-_+]+/g, ' ').trim();
  return (name.match(/\p{L}{3,}/gu) || []).length > 1 ? name.charAt(0).toLocaleUpperCase('pt-BR') + name.slice(1) : `Página de ${hostname.replace(/^www\./, '')}`;
}

// Guarda só título e endereço: a página não é lida, nem aqui nem agora.
async function keepPage(address, title) {
  const url = safeHttpUrl(address);
  if (!url || url.username || url.password || url.href.length > 2000) return { error: 'Este endereço não pode ser guardado. Só valem páginas da web, sem senha no endereço.' };
  const wanted = pageAddress(url.href), route = pageRoute(url.href);
  const { items } = await getSnapshot();
  const listed = items.find((item) => [item, ...(item.sources || [])].some((source) => pageAddress(source.url) === wanted));
  const name = String(title || '').replace(/\s+/g, ' ').trim() || titleFromUrl(url);
  const guess = await extensionApi.i18n?.detectLanguage?.(name).catch(() => null);
  return saveItem(listed || { id: storyId(route ? `${name} ${route}` : name, url.href), title: name, url: url.href, source: url.hostname.replace(/^www\./, ''), kind: 'page', lang: guess?.languages?.[0]?.language === 'pt' ? 'pt' : '' });
}

extensionApi?.contextMenus?.onClicked?.addListener(async (info, tab) => {
  const isLink = info.menuItemId === 'guardar-link';
  const answer = await keepPage(isLink ? info.linkUrl : tab?.url || info.pageUrl, isLink ? '' : tab?.title).catch(() => ({ error: 'O navegador não deixou gravar. Tente de novo.' }));
  if (answer.error) { notify('ai-news|erro|guardar', 'Não foi guardada', answer.error); return; }
  const { item } = answer.entry;
  if ((await getSettings(SOURCE_IDS)).notifications) { notify(`ai-news|salva|${item.id}`, answer.saved ? 'Guardada na Central IA' : 'Já estava guardada', item.title); return; }
  await extensionApi.action?.setBadgeText?.({ text: '✓' });
  setTimeout(() => updateBadge().catch(() => {}), 2000).unref?.();
});

extensionApi?.runtime?.onInstalled?.addListener(async () => {
  await createMenus();
  await scheduleAlarms();
  await identifyToYoutube();
  if (!(await getSnapshot()).generatedAt) await refreshFeed({ reason: 'installed' });
});

extensionApi?.runtime?.onStartup?.addListener(async () => {
  await scheduleAlarms();
  await updateBadge();
  await digestIfDue();
});

extensionApi?.alarms?.onAlarm?.addListener(async ({ name }) => {
  if (name === REFRESH_ALARM) { await refreshFeed({ reason: 'scheduled' }); await digestIfDue(); }
  if (name === DIGEST_ALARM) { await digestIfDue(); await scheduleAlarms(); }
  if (name === QUEUE_ALARM) await runQueue();
});

extensionApi?.action?.onClicked?.addListener(() => openCentral());

extensionApi?.commands?.onCommand?.addListener((command, tab) => {
  if (command === 'abrir-painel' && tab?.windowId) extensionApi.sidePanel?.open?.({ windowId: tab.windowId });
});

extensionApi?.notifications?.onClicked?.addListener((id) => {
  const [, kind, target] = String(id).split('|');
  extensionApi.notifications.clear?.(id);
  openCentral(kind && target && kind !== 'erro' ? `#${kind}=${encodeURIComponent(target)}` : '');
});

extensionApi?.runtime?.onMessage?.addListener((message, _sender, sendResponse) => {
  const handler = Object.hasOwn(handlers, message?.type) ? handlers[message.type] : null;
  if (!handler) return false;
  // Só Error simples traz texto nosso, em português; o resto é falha do navegador ou de programação.
  Promise.resolve(handler(message)).then(sendResponse).catch((error) => sendResponse({ error: error?.name === 'Error' && error.message ? error.message : 'Não foi possível concluir. Tente de novo.' }));
  return true;
});

scheduleAlarms().catch(() => {});
getSettings(SOURCE_IDS).then(applyOpenMode).catch(() => {});
runQueue().catch(() => {});
