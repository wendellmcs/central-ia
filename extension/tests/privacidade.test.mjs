// Trava de privacidade: o projeto é público, então nenhum arquivo que o git
// levaria pode ter segredo ou dado desta máquina. Os dados pessoais são lidos do
// ambiente na hora do teste; escrevê-los aqui seria o próprio vazamento.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = fileURLToPath(new URL("../../", import.meta.url));

// Falha do git derruba o teste: engolir o erro deixaria a trava aberta.
const git = (raiz, args, env = process.env) => execFileSync("git", args, { cwd: raiz, env, maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

// Depois de uma palavra ("exemplo.com/home/", "src/home/") é página de site ou pasta do projeto, não pasta de alguém.
const SEGREDOS = [
  ["chave sk-", /\bsk-[A-Za-z0-9_-]{20,}/],
  ["token do GitHub", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
  ["chave do Google", /\bAIza[0-9A-Za-z_-]{30,}/],
  ["chave da AWS", /\bAKIA[0-9A-Z]{16}\b/],
  ["chave do Groq", /\bgsk_[A-Za-z0-9]{20,}/],
  ["chave privada", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["caminho pessoal", /(?:(?:(?<!(?<!\\)[\p{L}\p{N}_.-])|(?<=\/(?:[a-z]|var|export|Data|@fs))|(?<=(?:^|\s)-[A-Z]))\/(?:Users|home)\/|[A-Za-z]:\\+Users\\+)[\p{L}\p{N}._-]+/u],
  ["e-mail", /[A-Za-z0-9._%+-]+@(?:gmail|hotmail|outlook|yahoo|icloud|live)\.[a-z.]{2,}/i],
];

const ENV_REAL = /(^|\/)\.env(\.(?!example$)[^/]*)?$/;

function acharVazamentos(conteudo, pessoais = []) {
  // Byte nulo indica UTF-16 (comum no Windows): lê também nesse formato.
  const utf8 = conteudo.toString("utf8");
  const texto = (utf8.includes("\0") ? `${utf8.replaceAll("\0", "")}\n${conteudo.toString("utf16le")}` : utf8).normalize("NFC");
  const achados = SEGREDOS.filter(([nome, padrao]) => padrao.test(texto)).map(([nome]) => nome);
  const minusculo = texto.toLowerCase();
  if (pessoais.some((valor) => minusculo.includes(valor.normalize("NFC").toLowerCase()))) achados.push("dado desta máquina");
  return achados;
}

// Confere as duas versões: a preparada para o commit e a que está no disco.
function varrer(raiz, pessoais, env) {
  const nomes = (args) => git(raiz, args, env).toString("utf8").split("\0").filter(Boolean);
  const vazamentos = new Set(), arquivos = new Set();
  // Só o nome do arquivo e o tipo: imprimir o trecho vazaria no registro.
  const conferir = (arquivo, conteudo) => { for (const tipo of acharVazamentos(conteudo, pessoais)) vazamentos.add(`${arquivo}: ${tipo}`); };
  for (const linha of nomes(["ls-files", "--stage", "-z"])) {
    const [dados, arquivo] = [linha.slice(0, linha.indexOf("\t")), linha.slice(linha.indexOf("\t") + 1)];
    const [modo, objeto] = dados.split(" ");
    arquivos.add(arquivo);
    if (modo !== "160000") conferir(arquivo, git(raiz, ["cat-file", "blob", objeto], env));
  }
  for (const arquivo of nomes(["ls-files", "--cached", "--others", "--exclude-standard", "-z"])) {
    arquivos.add(arquivo);
    const caminho = join(raiz, arquivo);
    const tipo = lstatSync(caminho, { throwIfNoEntry: false });
    if (tipo?.isFile()) conferir(arquivo, readFileSync(caminho));
    // O git guarda o destino do atalho, que costuma ser um caminho desta máquina.
    if (tipo?.isSymbolicLink()) conferir(arquivo, Buffer.from(readlinkSync(caminho)));
  }
  return { vazamentos: [...vazamentos], arquivos: [...arquivos] };
}

const achar = (texto, pessoais) => acharVazamentos(Buffer.from(texto), pessoais);

test("a trava reconhece cada tipo de segredo, caminho e e-mail", () => {
  // Montados em partes para este arquivo não disparar a própria trava.
  const exemplos = {
    "chave sk-": "sk" + "-" + "a".repeat(24),
    "token do GitHub": "gh" + "p_" + "a".repeat(24),
    "chave do Google": "AI" + "za" + "a".repeat(32),
    "chave da AWS": "AK" + "IA" + "A".repeat(16),
    "chave do Groq": "gs" + "k_" + "a".repeat(24),
    "chave privada": "-----BEGIN RSA " + "PRIVATE KEY-----",
    "caminho pessoal": "/Us" + "ers/Érica/projeto",
    "e-mail": "fulana@" + "gmail.com",
  };
  assert.deepEqual(Object.keys(exemplos), SEGREDOS.map(([nome]) => nome), "todo padrão precisa de um exemplo");
  for (const [tipo, texto] of Object.entries(exemplos)) {
    assert.deepEqual(achar(texto), [tipo]);
    assert.deepEqual(acharVazamentos(Buffer.from(texto, "utf16le")), [tipo], `${tipo} em UTF-16`);
  }
  for (const antes of ["", "-I", "a\n", "file://", "https://exemplo.com "]) assert.deepEqual(achar(`${antes}/ho` + "me/fulana"), ["caminho pessoal"], antes);
  assert.deepEqual(achar("C:" + "\\Users\\fulana"), ["caminho pessoal"]);
  for (const antes of ["https://exemplo.com\\n", "https://exemplo.com,", "http://localhost:5173/@fs", "/c", "/mnt/c", "C:", "/System/Volumes/Data"]) assert.deepEqual(achar(`${antes}/Us` + "ers/fulana/app.js"), ["caminho pessoal"], antes);
  for (const comum of ["src/home/index.js", "exemplo.com/home/index.html", "https://api.exemplo.com/Users/123"]) assert.deepEqual(achar(comum), [], comum);
  assert.deepEqual(achar("maquina-da-érica", ["Maquina-da-Érica"]), ["dado desta máquina"]);
  assert.deepEqual(achar("texto comum, sua-chave, https://exemplo.com/home/index.html"), []);
  assert.deepEqual([".env", "a/.env.local", ".env.example", ".environment.js"].filter((nome) => ENV_REAL.test(nome)), [".env", "a/.env.local"]);
});

test("a trava lê o que está preparado para o commit, mesmo já limpo ou apagado no disco", () => {
  // Dentro do gancho de commit o git exporta GIT_DIR e GIT_INDEX_FILE: sem
  // tirá-los, estes comandos mexeriam no repositório de verdade.
  const env = Object.fromEntries(Object.entries(process.env).filter(([nome]) => !nome.startsWith("GIT_")));
  const pasta = mkdtempSync(join(tmpdir(), "central-ia-trava-"));
  const chave = "sk" + "-" + "a".repeat(24);
  try {
    git(pasta, ["init", "--quiet"], env);
    for (const nome of ["limpo.txt", "apagado.txt", " com espaço.txt"]) writeFileSync(join(pasta, nome), chave);
    git(pasta, ["add", "--all"], env);
    writeFileSync(join(pasta, "limpo.txt"), "nada");
    rmSync(join(pasta, "apagado.txt"));
    writeFileSync(join(pasta, "novo.txt"), chave);
    // No Windows, criar atalho exige permissão especial.
    if (process.platform !== "win32") symlinkSync("/ho" + "me/fulana/x", join(pasta, "z-atalho"));
    assert.deepEqual(varrer(pasta, [], env).vazamentos.sort(), [" com espaço.txt: chave sk-", "apagado.txt: chave sk-", "limpo.txt: chave sk-", "novo.txt: chave sk-", ...(process.platform === "win32" ? [] : ["z-atalho: caminho pessoal"])]);
  } finally { rmSync(pasta, { recursive: true, force: true }); }
});

test("nenhum arquivo do repositório leva segredo ou dado pessoal", (t) => {
  if (!existsSync(join(RAIZ, ".git"))) { t.skip("fora de um repositório git"); return; }
  let email = "";
  try { email = git(RAIZ, ["config", "user.email"]).toString("utf8").trim(); } catch (erro) { if (erro.status !== 1) throw erro; }
  const maquina = hostname();
  // Nome curto de computador ("mac") aparece em texto comum: avisa em vez de acusar.
  const conferirMaquina = maquina.length >= 8 && maquina !== "localhost";
  if (!conferirMaquina) t.diagnostic("nome do computador genérico ou curto demais: não foi procurado");
  // Pasta pessoal de uma parte só ("/root") aparece em texto comum.
  const casa = homedir().split(/[\\/]/).filter(Boolean).length >= 2 ? homedir() : "";
  const pessoais = [casa, email, conferirMaquina ? maquina : ""].filter(Boolean);
  const { vazamentos, arquivos } = varrer(RAIZ, pessoais);
  assert.ok(arquivos.length, "o git não listou nenhum arquivo");
  assert.deepEqual(vazamentos, []);
  assert.deepEqual(arquivos.filter((arquivo) => /^(\.claude|\.sworn|briefings)\//.test(arquivo) || ENV_REAL.test(arquivo)), []);
});
