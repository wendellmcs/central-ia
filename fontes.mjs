// Coletores de noticias. Cada fonte devolve itens normalizados.
// Nenhuma exige chave de API. Falha de uma fonte nao derruba as outras.
//
// prioridade: 2 = anuncio oficial de lab, 1 = discussao com votos, 0 = resto

const UA = "ai-news/1.0 (leitor de noticias em linha de comando)";

const TERMOS = [
  "AI", "LLM", "OpenAI", "Anthropic", "Claude", "Gemini",
  "DeepSeek", "Qwen", "open weights", "agent",
];

// Feeds oficiais. O Reddit saiu da lista: fechou a API publica (403).
const FEEDS = [
  ["OpenAI", "https://openai.com/news/rss.xml"],
  ["HuggingFace", "https://huggingface.co/blog/feed.xml"],
  ["Google AI", "https://blog.google/technology/ai/rss/"],
  ["DeepMind", "https://deepmind.google/blog/rss.xml"],
];

async function buscar(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(url, {
      redirect: "follow",
      headers: { "user-agent": UA, ...(opts.headers || {}) },
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return opts.texto ? await r.text() : await r.json();
  } finally {
    clearTimeout(t);
  }
}

const limpar = (s) =>
  (s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// ---------------------------------------------------------------- Hacker News
async function hackerNews(desde) {
  const itens = [];
  for (const termo of TERMOS) {
    const url =
      `https://hn.algolia.com/api/v1/search_by_date?tags=story` +
      `&query=${encodeURIComponent(termo)}` +
      `&numericFilters=created_at_i>${desde},points>15&hitsPerPage=20`;
    const j = await buscar(url);
    for (const h of j.hits || []) {
      itens.push({
        fonte: "HackerNews",
        titulo: h.title,
        url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
        pontos: h.points || 0,
        comentarios: h.num_comments || 0,
        quando: new Date(h.created_at_i * 1000),
        prioridade: 1,
      });
    }
  }
  return itens;
}

// ------------------------------------------------------------------ Lobsters
async function lobsters(desde) {
  const j = await buscar("https://lobste.rs/t/ai.json");
  const itens = [];
  for (const s of j || []) {
    const quando = new Date(s.created_at);
    if (quando.getTime() / 1000 < desde) continue;
    itens.push({
      fonte: "Lobsters",
      titulo: s.title,
      url: s.url || s.comments_url,
      pontos: s.score || 0,
      comentarios: s.comment_count || 0,
      quando,
      prioridade: 1,
    });
  }
  return itens;
}

// ------------------------------------------------- Blogs oficiais (RSS/Atom)
async function feeds(desde, falhas) {
  const itens = [];
  const erros = [];

  await Promise.all(
    FEEDS.map(async ([nome, url]) => {
      try {
        const xml = await buscar(url, { texto: true });
        if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) throw new Error("resposta inesperada");
        const blocos = xml.includes("<item>") ? xml.split("<item>").slice(1)
                                              : xml.split("<entry>").slice(1);
        for (const b of blocos.slice(0, 15)) {
          const tag = (t) => {
            const m = b.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`));
            return m ? limpar(m[1]) : "";
          };
          let link = tag("link");
          if (!link) {
            const m = b.match(/<link[^>]*href="([^"]+)"/);
            link = m ? m[1] : "";
          }
          const dataTxt = tag("pubDate") || tag("published") || tag("updated");
          const quando = new Date(dataTxt);
          if (isNaN(quando)) continue; // sem data nao da para saber se e novo
          if (quando.getTime() / 1000 < desde) continue;

          itens.push({
            fonte: nome,
            titulo: tag("title"),
            url: link,
            resumo: (tag("description") || tag("summary")).slice(0, 300),
            pontos: 0,
            comentarios: 0,
            quando,
            prioridade: 2, // anuncio oficial pesa mais que votos
          });
        }
      } catch (e) {
        erros.push(`${nome}: ${e.message}`);
      }
    })
  );

  falhas.push(...erros);
  return itens;
}

// -------------------------------------------------------------------- arXiv
async function arxiv(desde, dias) {
  const xml = await buscar(
    "https://export.arxiv.org/api/query?search_query=cat:cs.AI+OR+cat:cs.CL+OR+cat:cs.LG" +
      "&sortBy=submittedDate&sortOrder=descending&max_results=" + Math.min(200, 60 * dias),
    { texto: true }
  );
  if (!xml.includes("<feed")) throw new Error("resposta inesperada");
  return xml.split("<entry>").slice(1).map((b) => {
    const tag = (t) => {
      const m = b.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`));
      return m ? limpar(m[1]) : "";
    };
    return {
      fonte: "arXiv",
      titulo: tag("title"),
      url: tag("id"),
      resumo: tag("summary").slice(0, 350),
      pontos: 0,
      comentarios: 0,
      quando: new Date(tag("published")),
      prioridade: 0,
    };
  }).filter((it) => it.quando.getTime() / 1000 >= desde);
}

// ------------------------------------------------------------------- GitHub
// A busca do GitHub nao aceita OR entre qualificadores: uma query por topico.
// Janela minima de 7 dias — repo criado ontem raramente tem estrelas.
async function github(diasAtras, falhas) {
  const dias = Math.max(7, diasAtras);
  const d = new Date(Date.now() - dias * 864e5).toISOString().slice(0, 10);
  const topicos = ["llm", "ai-agent", "generative-ai"];
  const itens = [];
  const erros = [];

  for (const topico of topicos) {
    try {
      const j = await buscar(
        `https://api.github.com/search/repositories?q=` +
          encodeURIComponent(`topic:${topico} created:>${d}`) +
          `&sort=stars&order=desc&per_page=10`,
        { headers: { accept: "application/vnd.github+json" } }
      );
      for (const r of j.items || []) {
        if ((r.stargazers_count || 0) < 20) continue;
        itens.push({
          fonte: "GitHub",
          titulo: `${r.full_name} — ${r.description || "sem descrição"}`,
          url: r.html_url,
          pontos: r.stargazers_count || 0,
          comentarios: 0,
          quando: new Date(r.created_at),
          prioridade: 0,
        });
      }
    } catch (e) {
      erros.push(`GitHub (${topico}): ${e.message}`);
    }
  }

  falhas.push(...erros);
  return itens;
}

// ------------------------------------------------------------------ agregador
export async function coletar({ horas = 24 } = {}) {
  const desde = Math.floor((Date.now() - horas * 3600 * 1000) / 1000);
  const dias = Math.max(1, Math.ceil(horas / 24));

  const falhas = [];
  const tarefas = [
    ["HackerNews", hackerNews(desde)],
    ["Blogs oficiais", feeds(desde, falhas)],
    ["Lobsters", lobsters(desde)],
    ["arXiv", arxiv(desde, dias)],
    ["GitHub", github(dias, falhas)],
  ];

  const itens = [];

  (await Promise.allSettled(tarefas.map(([, p]) => p))).forEach((r, i) => {
    if (r.status === "fulfilled") itens.push(...r.value);
    else falhas.push(`${tarefas[i][0]}: ${r.reason?.message || r.reason}`);
  });

  // Ordena antes de tirar as repetidas: entre a copia e o anuncio oficial, fica o oficial.
  itens.sort(
    (a, b) =>
      (b.prioridade ?? 0) - (a.prioridade ?? 0) ||
      b.pontos - a.pontos ||
      b.quando - a.quando
  );

  const vistos = new Map();
  const PERTO = 3 * 24 * 3_600_000;
  const unicos = [];
  for (const it of itens) {
    if (!it.titulo) continue;
    // Mesmo endereco e a mesma noticia. Mesmo titulo, so se sairam perto: a edicao semanal repete o nome.
    // Titulo curto ("Novidades") se repete em noticias diferentes: ai so o endereco vale.
    const titulo = it.titulo.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    const datas = vistos.get(titulo) || [];
    if (vistos.has(it.url) || (titulo.length >= 15 && datas.some((data) => Math.abs(data - it.quando) < PERTO))) continue;
    if (it.url) vistos.set(it.url, []);
    vistos.set(titulo, [...datas, it.quando]);
    unicos.push(it);
  }

  return { itens: unicos, falhas };
}
