#!/usr/bin/env node
import { coletar } from "./fontes.mjs";
import { resumir } from "./ia.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const AQUI = dirname(fileURLToPath(import.meta.url));

const C = {
  reset: "\x1b[0m", dim: "\x1b[2m", neg: "\x1b[1m",
  ciano: "\x1b[36m", verde: "\x1b[32m", amarelo: "\x1b[33m",
  vermelho: "\x1b[31m", magenta: "\x1b[35m",
};

const AJUDA = `
${C.neg}ai-news${C.reset} — briefing de IA sob demanda

  node index.mjs [opções]

  -h, --horas N      janela de coleta (padrão: 24)
  -l, --limite N     quantos itens crus mostrar (padrão: 15)
  -m, --modelo ID    modelo do serviço (padrão: qwen/qwen3.8-max:free)
  -s, --salvar       grava em ./briefings/AAAA-MM-DD.md (sem IA, AAAA-MM-DD-lista.md)
      --sem-ia       só a lista crua, sem chamar modelo
      --cru          mostra a lista crua além do briefing
      --ajuda        esta tela
`;

function sair(mensagem) {
  console.error(`${C.vermelho}${mensagem}${C.reset} Veja as opções com --ajuda.`);
  process.exit(2);
}

const MAX_HORAS = 8760;

function args() {
  let v;
  try {
    v = parseArgs({ options: {
      horas: { type: "string", short: "h" }, limite: { type: "string", short: "l" }, modelo: { type: "string", short: "m" },
      "sem-ia": { type: "boolean" }, salvar: { type: "boolean", short: "s" }, cru: { type: "boolean" }, ajuda: { type: "boolean" },
    } }).values;
  } catch (e) {
    // A mensagem do Node vem em inglês: dela só se aproveita o que foi digitado.
    const trecho = limpo(e.message.match(/'([^']+)'/)?.[1] || "").replace(" <value>", "");
    if (e.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") sair(`Opção desconhecida: ${trecho}.`);
    if (e.code === "ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL") sair(`Não entendi “${trecho}”.`);
    sair(`Valor ausente ou inválido em ${trecho}.`);
  }
  if (v.ajuda) { console.log(AJUDA); process.exit(0); }
  const numero = (nome, padrao, maximo) => {
    const n = v[nome] === undefined ? padrao : Number(v[nome]);
    return Number.isInteger(n) && n >= 1 && n <= maximo ? n : sair(`--${nome} precisa de um número inteiro de 1 a ${maximo}.`);
  };
  return { horas: numero("horas", 24, MAX_HORAS), limite: numero("limite", 15, 1000), semIa: v["sem-ia"], salvar: v.salvar, cru: v.cru, modelo: v.modelo };
}

function tempoRelativo(d) {
  const min = Math.round((Date.now() - d.getTime()) / 60000);
  if (min < 60) return `${min}min`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

const diaLocal = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

function salvar(itens, porFonte, texto = "") {
  try { gravar(itens, porFonte, texto); } catch (e) {
    console.log(`${C.vermelho}Não foi possível salvar:${C.reset} ${e.message}`);
    process.exitCode = 1;
  }
}

function gravar(itens, porFonte, texto) {
  const dir = join(AQUI, "briefings");
  mkdirSync(dir, { recursive: true });
  // A lista sem resumo tem nome próprio: não pode apagar o briefing feito mais cedo.
  const caminho = join(dir, `${diaLocal()}${texto ? "" : "-lista"}.md`);
  const cab = `# Briefing IA — ${new Date().toLocaleString("pt-BR")}\n\n` +
              `Fontes: ${Object.entries(porFonte).map(([k, v]) => `${k} (${v})`).join(", ")}\n\n`;
  const links = "## Itens coletados\n\n" +
    itens.slice(0, 30).map((it) => `- [${it.fonte}] [${it.titulo}](${it.url})${it.pontos ? ` — ${it.pontos} pts` : ""}`).join("\n");
  writeFileSync(caminho, `${cab}${texto ? `${texto}\n\n` : ""}${links}\n`, "utf8");
  console.log(`${C.verde}salvo:${C.reset} ${caminho}`);
}

// Texto de terceiros pode trazer códigos que mexem no terminal. Tabulação e quebra de linha ficam.
function limpo(texto) { return String(texto).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ""); }

function imprimirCrus(itens, limite) {
  console.log(`\n${C.neg}${C.ciano}━━ ITENS CRUS (top ${limite}) ━━${C.reset}\n`);
  for (const it of itens.slice(0, limite)) {
    let marca = "     ";
    if (it.prioridade === 2) marca = `${C.verde}  ofc${C.reset}`;
    else if (it.pontos) marca = `${C.amarelo}${String(it.pontos).padStart(5)}${C.reset}`;
    console.log(`${marca} ${C.dim}[${it.fonte}]${C.reset} ${limpo(it.titulo)}`);
    console.log(`      ${C.dim}${tempoRelativo(it.quando)} atrás · ${limpo(it.url)}${C.reset}`);
  }
}

const o = args();
const chave = process.env.XKIRO_KEY;

console.log(`\n${C.dim}coletando as últimas ${o.horas}h...${C.reset}`);
const t0 = Date.now();
const { itens, falhas } = await coletar({ horas: o.horas });
const dt = ((Date.now() - t0) / 1000).toFixed(1);

const porFonte = itens.reduce((acc, it) => {
  const f = it.fonte.startsWith("r/") ? "Reddit" : it.fonte;
  acc[f] = (acc[f] || 0) + 1;
  return acc;
}, {});

console.log(
  `${C.verde}${itens.length} itens${C.reset} em ${dt}s ` +
  `${C.dim}(${Object.entries(porFonte).map(([k, v]) => `${k}:${v}`).join(" ")})${C.reset}`
);
for (const f of falhas) console.log(`${C.vermelho}fonte falhou${C.reset} ${C.dim}${limpo(f)}${C.reset}`);

if (itens.length === 0) {
  console.log(`\n${C.amarelo}${falhas.length ? "Nada encontrado, e há fontes que não responderam. Confira sua conexão e tente de novo." : `Nada publicado em ${o.horas}h.${o.horas < MAX_HORAS ? ` Tente --horas ${Math.min(o.horas * 2, MAX_HORAS)}.` : ""}`}${C.reset}\n`);
  process.exit(falhas.length ? 1 : 0);
}

function soLista() {
  imprimirCrus(itens, o.limite);
  if (o.salvar) salvar(itens, porFonte);
  console.log("");
}

// `process.exit()` sem número respeita o código que `salvar` deixou.
if (o.semIa) { soLista(); process.exit(); }

if (!chave) {
  console.log(`\n${C.amarelo}XKIRO_KEY não definida — mostrando só a lista crua.${C.reset}`);
  const comando = process.platform === "win32" ? '$env:XKIRO_KEY = "sua-chave"' : 'export XKIRO_KEY="sua-chave"';
  console.log(`${C.dim}Defina com:  ${comando}${C.reset}`);
  soLista();
  process.exit();
}

console.log(`${C.dim}resumindo...${C.reset}`);
try {
  const t1 = Date.now();
  const { texto, uso, modelo } = await resumir(itens, { modelo: o.modelo || undefined, chave });
  const dt2 = ((Date.now() - t1) / 1000).toFixed(1);

  console.log(`\n${C.neg}${C.magenta}━━━━━━━━━━━━ BRIEFING ━━━━━━━━━━━━${C.reset}\n`);
  console.log(limpo(texto));
  console.log(`\n${C.dim}${"─".repeat(40)}${C.reset}`);
  console.log(`${C.dim}modelo: ${modelo} · ${dt2}s${C.reset}`);
  if (uso) {
    console.log(
      `${C.dim}tokens: entrada ${uso.prompt_tokens ?? "?"} · ` +
      `saída ${uso.completion_tokens ?? "?"} · total ${uso.total_tokens ?? "?"}${C.reset}`
    );
  }

  if (o.cru) imprimirCrus(itens, o.limite);

  if (o.salvar) salvar(itens, porFonte, texto);
  console.log("");
} catch (e) {
  console.log(`\n${C.vermelho}Falha ao resumir:${C.reset} ${limpo(e.message)}`);
  console.log(`${C.dim}Mostrando a lista crua no lugar.${C.reset}`);
  soLista();
}
