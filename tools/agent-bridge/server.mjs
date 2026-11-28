#!/usr/bin/env node
// Ponte do agente (#13): recebe um passo do /api/chat e roda o CLI do Claude com Haiku,
// sem ferramentas, numa pasta vazia. Só escuta em 127.0.0.1; o túnel ngrok é o caminho de fora.
import { spawn } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = Number(process.env.AGENT_BRIDGE_PORT) || 8787;
const SECRET = process.env.AGENT_BRIDGE_SECRET ?? "";
const MODEL = process.env.AGENT_BRIDGE_MODEL || "claude-haiku-5-5";
const MAX_BODY_BYTES = 16_384;
const CLI_TIMEOUT_MS = 20_000;
const MAX_CONCURRENT = 2;
const STEPS = new Set(["extract", "explain"]);

if (SECRET.length < 32) {
  console.error("Defina AGENT_BRIDGE_SECRET com pelo menos 32 caracteres (ex.: openssl rand -hex 32).");
  process.exit(1);
}

// Hash dos dois lados: comparação em tempo constante mesmo com tamanhos diferentes.
const secretDigest = createHash("sha256").update(SECRET).digest();
function secretMatches(given) {
  if (typeof given !== "string") return false;
  return timingSafeEqual(createHash("sha256").update(given).digest(), secretDigest);
}

/**
 * Cada CLI precisa de uma configuração conhecida que desliga ferramentas, MCP e
 * configurações do usuário. Sem entrada aqui, a ponte não roda o CLI.
 */
const CLIS = {
  claude: (system, schema) => ({
    command: "claude",
    args: [
      "-p",
      "--model", MODEL,
      "--output-format", "json",
      "--json-schema", JSON.stringify(schema),
      "--tools", "",
      "--strict-mcp-config",
      "--setting-sources", "project",
      "--no-session-persistence",
      "--system-prompt", system,
    ],
    parse(stdout) {
      const result = JSON.parse(stdout);
      if (result.is_error || result.subtype !== "success") throw new Error("CLI terminou com erro");
      return result.structured_output;
    },
  }),
};
const cli = CLIS[process.env.AGENT_BRIDGE_CLI || "claude"];
if (!cli) {
  console.error(`AGENT_BRIDGE_CLI sem configuração segura conhecida. Opções: ${Object.keys(CLIS).join(", ")}`);
  process.exit(1);
}

let running = 0;

function runCli(system, schema, prompt) {
  const { command, args, parse } = cli(system, schema);
  const cwd = mkdtempSync(join(tmpdir(), "agent-bridge-"));
  return new Promise((resolve, reject) => {
    // Sem shell: o texto do passageiro vai pelo stdin, nunca pela linha de comando.
    const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"], shell: false });
    let stdout = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), CLI_TIMEOUT_MS);
    const cleanup = () => {
      clearTimeout(timer);
      rmSync(cwd, { recursive: true, force: true });
    };
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (stdout.length > 1_000_000) child.kill("SIGKILL");
    });
    child.stderr.resume();
    child.on("error", (error) => {
      cleanup();
      reject(error);
    });
    child.on("close", (code) => {
      cleanup();
      if (code !== 0) return reject(new Error(`CLI saiu com código ${code}`));
      try {
        resolve(parse(stdout));
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(prompt);
  });
}

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("too_big"));
        req.removeAllListeners("data");
        req.resume();
      } else chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function validRequest(body) {
  return (
    body &&
    STEPS.has(body.step) &&
    typeof body.system === "string" && body.system.length <= 4000 &&
    typeof body.prompt === "string" && body.prompt.length <= 8000 &&
    body.schema && typeof body.schema === "object"
  );
}

const server = createServer(async (req, res) => {
  const began = Date.now();
  if (req.method !== "POST") return send(res, 405, { error: "method" });
  if (!secretMatches(req.headers["x-bridge-secret"])) return send(res, 401, { error: "unauthorized" });
  if (running >= MAX_CONCURRENT) return send(res, 503, { error: "busy" });
  // Reserva a vaga antes de qualquer await, para uma rajada não passar de MAX_CONCURRENT.
  running++;
  try {
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (error) {
      return send(res, error.message === "too_big" ? 413 : 400, { error: "body" });
    }
    if (!validRequest(body)) return send(res, 400, { error: "shape" });

    try {
      const output = await runCli(body.system, body.schema, body.prompt);
      send(res, 200, { output });
      // Só passo e tempo: nunca o texto do passageiro nem o segredo.
      console.log(`${body.step} ok ${Date.now() - began}ms`);
    } catch (error) {
      send(res, 502, { error: "cli" });
      console.log(`${body.step} falhou (${error.message}) ${Date.now() - began}ms`);
    }
  } finally {
    running--;
  }
});

server.listen(PORT, "127.0.0.1", () => console.log(`Ponte do agente em http://127.0.0.1:${PORT} (CLI: ${process.env.AGENT_BRIDGE_CLI || "claude"}, modelo: ${MODEL})`));
