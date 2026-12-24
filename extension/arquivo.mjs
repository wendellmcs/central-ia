// As notícias que já saíram da lista, para a busca. Ficam no IndexedDB, o banco do próprio navegador:
// são milhares, e chrome.storage regravaria tudo a cada coleta. Só título, resumo, tradução e endereço.
import { translationOf } from "./storage.mjs";

const STORE = "noticias";
const DAY_MS = 86_400_000;

const settle = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

// Abre e fecha a cada uso: conexão parada em uma aba impediria outra de atualizar o banco.
async function withStore(mode, work) {
  const opening = indexedDB.open("central-ia", 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE, { keyPath: "id" }).createIndex("at", "at");
  const db = await settle(opening);
  try {
    const transaction = db.transaction(STORE, mode);
    const done = new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = transaction.onerror = () => reject(transaction.error || new DOMException("Banco interrompido", "AbortError"));
    });
    // Erro no meio de `work` já conta a história: a promessa do fim não pode sobrar sem quem a escute.
    done.catch(() => {});
    const result = await work(transaction.objectStore(STORE));
    await done;
    return result;
  } finally { db.close(); }
}

const text = (value, max) => String(value || "").slice(0, max);

function toRecord(item, translations, now) {
  const translation = item.lang === "pt" ? null : translationOf(translations, item.id);
  return {
    id: item.id, title: text(item.title, 300), summary: text(item.summary, 500), url: text(item.url, 2000),
    source: text(item.source, 120), sourceId: text(item.sourceId, 160), kind: text(item.kind, 40), lang: item.lang,
    publishedAt: item.publishedAt || "", at: Date.parse(item.publishedAt) || Date.parse(item.arrivedAt) || now,
    ...(translation?.title ? { translation: { title: text(translation.title, 300), summary: text(translation.summary, 500) } } : {}),
  };
}

const removeBefore = async (store, limit) => { for (const key of await settle(store.index("at").getAllKeys(IDBKeyRange.upperBound(limit, true)))) store.delete(key); };

// `cancelled` é conferido já dentro do banco: "Apagar tudo" no meio da coleta não pode ser desfeito por ela.
export async function archiveNews(items = [], { translations = {}, days = 90, now = Date.now(), cancelled = () => false } = {}) {
  const limit = now - days * DAY_MS;
  const records = items.filter((item) => item?.id && item.title).map((item) => toRecord(item, translations, now)).filter((record) => record.at >= limit);
  await withStore("readwrite", async (store) => {
    if (cancelled()) return;
    for (const record of records) store.put(record);
    await removeBefore(store, limit);
  });
}

export const pruneArchive = (days, now = Date.now()) => withStore("readwrite", (store) => removeBefore(store, now - days * DAY_MS));

// Da mais nova para a mais antiga.
export async function searchArchive(matches, { limit = 50 } = {}) {
  const records = await withStore("readonly", (store) => settle(store.index("at").getAll()));
  const found = [];
  for (let index = records.length - 1; index >= 0 && found.length < limit; index -= 1) if (matches(records[index])) found.push(records[index]);
  return found;
}

export async function archiveSize() {
  const count = await withStore("readonly", (store) => settle(store.count()));
  const { usageDetails } = await navigator.storage?.estimate?.() || {};
  return { count, bytes: usageDetails?.indexedDB || 0 };
}

export async function clearArchive() {
  if (!globalThis.indexedDB) return;
  // Banco estragado não abre para ser esvaziado, mas ainda pode ser jogado fora inteiro.
  try { await withStore("readwrite", (store) => settle(store.clear())); }
  catch {
    const removal = indexedDB.deleteDatabase("central-ia");
    // Outra janela com o banco aberto só atrasa: a exclusão acontece quando ela o fecha.
    await new Promise((resolve, reject) => { removal.onsuccess = resolve; removal.onerror = reject; setTimeout(reject, 5000, new DOMException("Banco ocupado", "TimeoutError")); });
  }
}
