// Respostas previsíveis para cada fonte e para a IA, usadas pelo teste de navegador.
const escapar = (texto) => texto.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const haHoras = (horas) => new Date(Date.now() - horas * 3_600_000);

export function rss(nome, itens) {
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>${nome}</title>${itens.map((item) => `<item><title>${escapar(item.titulo)}</title><link>${item.url}</link><description>${escapar(item.resumo || "")}</description><pubDate>${(item.data || haHoras(2)).toUTCString()}</pubDate></item>`).join("")}</channel></rss>`;
}

export function criarFontes(estado = {}) {
  estado.rodada ??= 1;
  estado.maxTokens ??= [];
  return (pedido) => {
    const { host, url } = pedido;
    if (host === "ia.teste") {
      if (url.endsWith("/models")) return { tipo: "application/json", corpo: JSON.stringify({ data: [{ id: "modelo-teste" }, { id: "outro-modelo" }] }) };
      const corpo = JSON.parse(pedido.corpo || "{}");
      estado.maxTokens.push(corpo.max_tokens ?? corpo.max_completion_tokens);
      const pergunta = corpo.messages?.at(-1)?.content || "";
      estado.chamadasIa = (estado.chamadasIa || 0) + 1;
      estado.ultimaPergunta = pergunta;
      if (estado.falharIa) return { status: 401, tipo: "application/json", corpo: "{}" };
      const ids = [...pergunta.matchAll(/\(id: ([^)]+)\)/g)].map((match) => match[1]);
      let conteudo = `Resposta simulada ${estado.chamadasIa}`;
      if (ids.length) conteudo = JSON.stringify(ids.map((id) => ({ id, title: `Título IA ${estado.chamadasIa}`, summary: "Resumo da IA.", analysis: `## O que aconteceu\n\nAnálise ${estado.chamadasIa}` })));
      else if (/tradutor editorial/i.test(pergunta)) conteudo = JSON.stringify([...pergunta.matchAll(/^\{"id":"([^"]+)"/gm)].map((match, n) => ({ id: match[1], title: `Girassol traduzido ${n}`, summary: "Resumo traduzido" })));
      return { tipo: "application/json", corpo: JSON.stringify({ model: "modelo-teste", choices: [{ message: { content: conteudo } }], usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } }) };
    }
    if (host === "hn.algolia.com") return { tipo: "application/json", corpo: JSON.stringify({ hits: [{ objectID: "1", title: "Show HN: a tiny inference engine", url: "https://exemplo.dev/engine", created_at: haHoras(3).toISOString(), points: 321, num_comments: 88 }] }) };
    // Uma foto de verdade, de 1 ponto: carrega, mas é pequena demais para a capa.
    if (url === "/pequena.png") return { tipo: "image/png", corpo: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") };
    if (host === "exemplo.dev") return estado.materiaFora ? { status: 403, tipo: "text/html", corpo: "" } : estado.materiaCurta ? { tipo: "text/html", corpo: "<article><p>We use cookies to improve your visit here.</p></article>" } : { tipo: "text/html", corpo: `<article>${Array.from({ length: 5 }, (_, n) => `<p>Engine detail ${n}, a sentence long enough to be the body of the story about inference.</p>`).join("")}</article>` };
    if (host === "openai.com" && url.startsWith("/index/")) return { tipo: "text/html", corpo: `<html><body><nav>menu</nav><div class="related">lixo relacionado</div><article><h2>Subtítulo</h2>${Array.from({ length: 5 }, (_, n) => `<p>Paragraph ${n} of the full story, long enough to be the body of an article about models and people.</p>`).join("")}<script>window.invadido=1</script><p onclick="x()">Last paragraph with <img src=x onerror="window.invadido=1"> an attempt to inject something in the reading area.</p></article></body></html>` };
    if (host === "tecnoblog.net") return { tipo: "application/rss+xml", corpo: rss("Tecnoblog", [{ titulo: "Inteligência artificial chega às escolas públicas com regras novas", url: "https://tecnoblog.net/ia-escolas", resumo: "O governo publicou as regras." }]) };
    if (host === "www.youtube.com") return { tipo: "application/atom+xml", corpo: `<feed xmlns:yt="x" xmlns:media="y"><entry><yt:videoId>abc123def45</yt:videoId><title>Video about new AI models</title><link rel="alternate" href="https://www.youtube.com/watch?v=abc123def45"/><author><name>Canal Teste</name></author><published>${haHoras(5).toISOString()}</published></entry></feed>` };
    if (host === "openai.com") return { tipo: "application/rss+xml", corpo: rss("OpenAI", [{ titulo: `Notícia oficial da rodada ${estado.rodada}`, url: `https://openai.com/index/rodada-${estado.rodada}`, resumo: "Um modelo novo de inteligência artificial." }]) };
    if (host === "aws.amazon.com") return { tipo: "application/rss+xml", corpo: rss("AWS", Array.from({ length: 12 }, (_, n) => ({ titulo: `AWS publica o artigo número ${n} sobre Bedrock ${"abcdefghijkl"[n].repeat(6)}`, url: `https://aws.amazon.com/blogs/${n}`, resumo: "Bedrock.", data: haHoras(1 + n / 10) }))) };
    if (host === "blog.novo.teste") return { tipo: "application/rss+xml", corpo: rss("Blog Novo", [{ titulo: "Novidade do blog adicionado", url: "https://blog.novo.teste/1", resumo: "IA." }]) };
    if (/lobste\.rs|api\.github\.com|semanticscholar|huggingface\.co\/api/.test(host + url)) return { tipo: "application/json", corpo: /lobste|daily_papers/.test(host + url) ? "[]" : '{"items":[],"data":[]}' };
    if (/youtube-nocookie\.com$/.test(host)) return { tipo: "text/html", corpo: "<p>player</p>" };
    return { tipo: "application/rss+xml", corpo: rss(host, []) };
  };
}
