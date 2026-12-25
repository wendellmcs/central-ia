// Abre Chrome/Edge de verdade com a extensão carregada, sem dependências.
// Perfil temporário e rede desviada para um servidor local: nenhum dado do
// usuário entra no teste e, com `porta`, nenhuma requisição sai da máquina.
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

const NAVEGADORES = {
  chrome: [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
  ],
  edge: [
    process.env.EDGE_PATH,
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/microsoft-edge",
  ],
};

export function acharNavegador(nome) {
  if (!NAVEGADORES[nome]) throw new Error(`navegador desconhecido: ${nome}`);
  const [indicado] = NAVEGADORES[nome];
  // Caminho indicado e errado não pode virar, em silêncio, o navegador padrão.
  if (indicado && !existsSync(indicado)) throw new Error(`${nome.toUpperCase()}_PATH aponta para um arquivo que não existe`);
  return NAVEGADORES[nome].find((caminho) => caminho && existsSync(caminho)) || "";
}

export const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function comPrazo(promessa, ms, descricao) {
  let relogio;
  const prazo = new Promise((_, reject) => { relogio = setTimeout(() => reject(Object.assign(new Error(`sem resposta em ${ms} ms: ${descricao}`), { prazo: true })), ms); });
  return Promise.race([promessa, prazo]).finally(() => clearTimeout(relogio));
}

export async function ate(condicao, descricao, limite = 5_000) {
  const fim = Date.now() + limite;
  let ultimo, viu = false;
  while (Date.now() < fim) {
    try { ultimo = await comPrazo(condicao(), Math.max(1, fim - Date.now()), descricao); if (ultimo) return ultimo; } catch (erro) { if (!erro.prazo || !viu) ultimo = erro.message; }
    viu = true;
    await esperar(100);
  }
  throw new Error(`tempo esgotado: ${descricao} (último: ${JSON.stringify(ultimo)})`);
}

export async function servidorFalso(responder) {
  const pasta = mkdtempSync(join(tmpdir(), "central-ia-cert-"));
  const chave = join(pasta, "k.pem"), cert = join(pasta, "c.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", chave, "-out", cert, "-days", "1", "-subj", "/CN=teste.local"], { stdio: "ignore" });
  const pedidos = [];
  const servidor = createServer({ key: readFileSync(chave), cert: readFileSync(cert) }, (req, res) => {
    const partes = [];
    req.on("data", (parte) => partes.push(parte));
    req.on("end", async () => {
      const pedido = { host: req.headers.host, url: req.url, metodo: req.method, cabecalhos: req.headers, corpo: Buffer.concat(partes).toString() };
      pedidos.push(pedido);
      let resposta;
      try { resposta = await responder(pedido) || { status: 404 }; } catch (erro) {
        console.error(`servidor de teste falhou em ${pedido.host}${pedido.url}: ${erro.message}`);
        resposta = { status: 500 };
      }
      const { status = 200, tipo = "text/plain; charset=utf-8", corpo = "" } = resposta;
      res.writeHead(status, { "content-type": tipo, "access-control-allow-origin": "null" });
      res.end(corpo);
    });
  });
  await new Promise((resolve) => servidor.listen(0, "127.0.0.1", resolve));
  rmSync(pasta, { recursive: true });
  return { porta: servidor.address().port, pedidos, fechar: () => { servidor.closeAllConnections(); servidor.close(); } };
}

export async function abrirNavegador({ nome, extensao, porta }) {
  const executavel = acharNavegador(nome);
  if (!executavel) throw new Error(`${nome} não encontrado`);
  const perfil = mkdtempSync(join(tmpdir(), `central-ia-${nome}-`));
  const processo = spawn(executavel, [
    "--headless=new", "--remote-debugging-pipe", "--enable-unsafe-extension-debugging",
    `--user-data-dir=${perfil}`, "--no-first-run", "--no-default-browser-check", "--disable-sync",
    // No Windows, o Edge pode se reiniciar ao abrir e soltar os canais por onde o teste fala com ele.
    ...(nome === "edge" ? ["--edge-skip-compat-layer-relaunch"] : []),
    // Sem porta, o navegador usa a internet de verdade.
    ...(porta ? ["--ignore-certificate-errors", `--host-resolver-rules=MAP * 127.0.0.1:${porta}`] : []),
    // Mais alta que o maior tamanho que os testes pedem: uma tela simulada maior que a janela de verdade deixa o rodapé fora dela.
    "--window-size=1440,1100", "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });

  let contador = 0, resto = "";
  const pendentes = new Map(), ouvintes = new Set();
  let encerrado = null;
  // Só conta depois de alguém ligar `Network.enable` na página ou no segundo plano.
  const rede = { bytes: 0, respostas: 0, revalidadas: 0 };
  function contarRede({ method, params }) {
    if (method === "Network.loadingFinished") { rede.bytes += params.encodedDataLength; rede.respostas += 1; }
    if (method === "Network.responseReceivedExtraInfo" && params.statusCode === 304) rede.revalidadas += 1;
  }
  const encerrar = (motivo) => {
    encerrado ??= new Error(`${nome} encerrou: ${motivo}`);
    pendentes.forEach((espera) => espera.reject(encerrado));
    pendentes.clear();
  };
  processo.once("error", (erro) => encerrar(erro.message));
  processo.once("exit", (codigo, sinal) => encerrar(`código ${codigo ?? sinal}`));
  processo.stdio[3].on("error", (erro) => encerrar(erro.message));
  // O texto chega em blocos que podem cortar uma letra acentuada ao meio.
  processo.stdio[4].setEncoding("utf8");
  processo.stdio[4].on("data", (dados) => {
    const linhas = (resto + dados).split("\0");
    resto = linhas.pop();
    for (const linha of linhas) {
      const mensagem = JSON.parse(linha);
      const espera = pendentes.get(mensagem.id);
      if (espera) {
        pendentes.delete(mensagem.id);
        if (mensagem.error) espera.reject(new Error(`${espera.metodo}: ${mensagem.error.message}`));
        else espera.resolve(mensagem.result);
      } else { contarRede(mensagem); ouvintes.forEach((ouvinte) => ouvinte(mensagem)); }
    }
  });
  // Navegador vivo que não responde (um alert aberto, por exemplo) também não pode prender o teste.
  const enviar = (method, params = {}, sessionId) => comPrazo(new Promise((resolve, reject) => {
    if (encerrado) { reject(encerrado); return; }
    const id = ++contador;
    pendentes.set(id, { resolve, reject, metodo: method });
    processo.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  }), 30_000, method);

  let idExtensao;
  try {
    const path = typeof extensao === "function" ? extensao(perfil) : extensao;
    ({ id: idExtensao } = await enviar("Extensions.loadUnpacked", { path }));
  } catch (erro) { await fechar(); throw erro; }

  async function anexar(targetId) {
    const { sessionId } = await enviar("Target.attachToTarget", { targetId, flatten: true });
    const erros = [];
    ouvintes.add((mensagem) => {
      if (mensagem.sessionId !== sessionId) return;
      if (mensagem.method === "Runtime.exceptionThrown") erros.push(mensagem.params.exceptionDetails.exception?.description || mensagem.params.exceptionDetails.text);
      if (mensagem.method === "Runtime.consoleAPICalled" && mensagem.params.type === "error") erros.push(mensagem.params.args.map((arg) => String(arg.subtype === "null" ? null : arg.value ?? arg.description ?? arg.type)).join(" "));
    });
    const cdp = (method, params) => enviar(method, params, sessionId);
    await cdp("Runtime.enable");
    const avaliar = async (codigo, gesto = false) => {
      const { result, exceptionDetails } = await cdp("Runtime.evaluate", { expression: `(async () => { ${codigo} })()`, awaitPromise: true, returnByValue: true, userGesture: gesto });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    };
    return { cdp, avaliar, erros, targetId };
  }

  async function abrirPagina(caminho, { url } = {}) {
    const { targetId } = await enviar("Target.createTarget", { url: url || `chrome-extension://${idExtensao}/${caminho}` });
    const pagina = await anexar(targetId);
    await pagina.cdp("Page.enable");
    // O navegador responde antes de a página mudar de tamanho: um clique medido nesse meio-tempo cairia no lugar antigo.
    pagina.tamanho = async (width, height) => {
      await pagina.cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await ate(() => pagina.avaliar(`return innerWidth === ${width} && innerHeight === ${height}`), `janela em ${width}x${height}`);
    };
    pagina.tema = (valor) => pagina.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: valor }] });
    pagina.capturar = async () => Buffer.from((await pagina.cdp("Page.captureScreenshot", { format: "png" })).data, "base64");
    // Clique de verdade, no ponto visível: pega botão coberto, escondido ou fora da tela.
    pagina.clicar = async (seletor, tentativa = 1) => {
      let motivo = "a página não respondeu";
      const ponto = await ate(async () => {
        const lido = await pagina.avaliar(`
          const alvo = document.querySelector(${JSON.stringify(seletor)});
          if (!alvo) return { motivo: "não existe na tela" };
          if (alvo.disabled) return { motivo: "está desativado" };
          alvo.scrollIntoView({ block: "center", behavior: "instant" });
          const r = alvo.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
          const medida = [r.x, r.y, r.width, r.height].map(Math.round).join(", ") + " em " + innerWidth + "x" + innerHeight;
          if (!r.width || !r.height) return { motivo: "sem tamanho (" + medida + ")" };
          const topo = document.elementFromPoint(x, y);
          if (!topo) return { motivo: "fora da janela (" + medida + ")" };
          // Só o alvo, o que há dentro dele ou o rótulo que o liga: a caixa em volta quer dizer que o alvo está invisível ou não recebe clique.
          const noAlvo = (no) => alvo.contains(no) || no === alvo.closest("label");
          if (noAlvo(topo)) {
            window.toqueDoTeste = null;
            // A Central pode ter trocado o alvo por outro igual: procura de novo. Só vale ele ou o que estava no ponto medido: o espaço vazio em volta quer dizer que a tela se moveu.
            addEventListener("pointerdown", ({ target }) => { const atual = document.querySelector(${JSON.stringify(seletor)}); window.toqueDoTeste = { certo: target === topo || Boolean(atual?.contains(target)), onde: target.outerHTML.slice(0, 120) + " (era " + medida + ", agora " + innerWidth + "x" + innerHeight + " e o alvo em y " + Math.round(atual?.getBoundingClientRect().y) + ")" }; }, { capture: true, once: true });
            // Onde o botão foi solto e onde o clique nasceu: é o que explica um clique que chegou e não fez efeito.
            for (const [evento, campo] of [["pointerup", "soltou"], ["click", "clicou"]]) addEventListener(evento, ({ target }) => { if (window.toqueDoTeste) window.toqueDoTeste[campo] = target.outerHTML.slice(0, 100); }, { capture: true, once: true });
          }
          return noAlvo(topo) ? { x, y } : { motivo: (topo.contains(alvo) ? "invisível ou sem clique; no lugar dele, " : "coberto por ") + topo.outerHTML.slice(0, 120) + " (" + medida + ")" };`);
        motivo = lido.motivo;
        return motivo ? null : lido;
      }, `clicar em ${seletor}`).catch((erro) => { throw new Error(`${erro.message}: ${motivo}`); });
      for (const type of ["mousePressed", "mouseReleased"]) await pagina.cdp("Input.dispatchMouseEvent", { type, ...ponto, button: "left", clickCount: 1 });
      // Clique que nem chegou à página é do ambiente, e repete. O que chegou e não fez efeito é defeito, e nunca repete.
      const toque = await pagina.avaliar("return window.toqueDoTeste").catch(() => undefined); // sem resposta: o clique trocou de página
      if (toque === null) {
        if (tentativa === 3) throw new Error(`o clique em ${seletor} não chegou à página em 3 tentativas`);
        console.log(`${nome}: o clique em ${seletor} não chegou à página; repetindo`);
        await esperar(200);
        return pagina.clicar(seletor, tentativa + 1);
      }
      if (toque && !toque.certo) throw new Error(`o clique em ${seletor} caiu em ${toque.onde}`);
      pagina.ultimoClique = toque && { seletor, ...toque };
      // Apertou e o soltar não chegou: também é do ambiente. Só o soltar se repete, uma vez; o clique inteiro, nunca.
      if (toque && !toque.soltou) {
        console.log(`${nome}: o soltar do clique em ${seletor} não chegou à página; soltando de novo`);
        await esperar(200);
        await pagina.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...ponto, button: "left", clickCount: 1 });
        pagina.ultimoClique = { seletor, soltouDeNovo: true, ...await pagina.avaliar("return window.toqueDoTeste").catch(() => ({})) };
      }
    };
    pagina.digitar = async (seletor, texto) => {
      await pagina.avaliar(`const c = document.querySelector(${JSON.stringify(seletor)}); c.focus(); c.select?.();`);
      await pagina.cdp("Input.insertText", { text: texto });
    };
    pagina.tecla = async (key, extras = {}) => {
      const text = key.length === 1 && !extras.modifiers ? key : key === "Enter" ? "\r" : undefined;
      const codigos = { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38 };
      await pagina.cdp("Input.dispatchKeyEvent", { type: "keyDown", key, text, windowsVirtualKeyCode: codigos[key] || key.toUpperCase().charCodeAt(0), ...extras });
      await pagina.cdp("Input.dispatchKeyEvent", { type: "keyUp", key, ...extras });
    };
    pagina.fechar = () => enviar("Target.closeTarget", { targetId });
    // A aba nasce em "about:blank", que também conta como carregada.
    await ate(() => pagina.avaliar("return location.href !== 'about:blank' && document.readyState === 'complete'"), "página carregar");
    return pagina;
  }

  async function segundoPlano() {
    const alvo = await ate(async () => (await enviar("Target.getTargets")).targetInfos.find((info) => info.type === "service_worker" && info.url.includes(idExtensao)), "segundo plano");
    return anexar(alvo.targetId);
  }

  async function fechar() {
    // `encerrado` também marca o cano fechado; quem diz se o programa saiu é o próprio processo.
    const vivo = () => Boolean(processo.pid) && processo.exitCode === null && processo.signalCode === null;
    const saiu = new Promise((resolve) => { if (vivo()) processo.once("exit", resolve); else resolve(); });
    await comPrazo(enviar("Browser.close"), 3000, "fechar").catch(() => {});
    await comPrazo(saiu, 3000, "sair").catch(() => {});
    if (vivo()) { processo.kill("SIGKILL"); await comPrazo(saiu, 3000, "sair").catch(() => {}); }
    rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return { idExtensao, abrirPagina, segundoPlano, fechar, enviar, recebidos: () => ({ ...rede }) };
}
