import { redisConfig } from "@/signals/closure-store";

/** O que o passageiro pode escolher depois de receber a pergunta das rotas. */
export type ChoiceKey = "fastest" | "cheapest" | "safest" | "overall";

/** Uma opção já formatada: a escolha só manda a mensagem guardada, sem rodar o roteamento de novo. */
export type RouteChoice = { key: ChoiceKey; message: string };

/** As opções da última busca de cada chat, para responder "1", "2", "barata"... */
export type RouteChoiceStore = {
  /** `undefined` se não há busca recente ou se o store falhou. */
  get(chatId: string): Promise<RouteChoice[] | undefined>;
  /** Falha no Redis cai para a memória da instância sem erro. */
  set(chatId: string, choices: RouteChoice[]): Promise<void>;
};

const TTL_SECONDS = 30 * 60;
const TIMEOUT_MS = 800;
const MAX_CHATS = 1000;
const KEYS: readonly ChoiceKey[] = ["fastest", "cheapest", "safest", "overall"];

function parseChoices(raw: unknown): RouteChoice[] | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return undefined;
    const choices = value.filter(
      (c): c is RouteChoice =>
        typeof c === "object" && c !== null && KEYS.includes(c.key) && typeof c.message === "string",
    );
    return choices.length > 0 ? choices : undefined;
  } catch {
    return undefined;
  }
}

/** Só vale nesta instância; esquece os chats mais antigos acima do limite. */
export function createMemoryRouteChoiceStore(max = MAX_CHATS, now = () => Date.now()): RouteChoiceStore {
  const entries = new Map<string, { choices: RouteChoice[]; expiresAt: number }>();
  return {
    async get(chatId) {
      const entry = entries.get(chatId);
      if (!entry || entry.expiresAt < now()) return undefined;
      return entry.choices;
    },
    async set(chatId, choices) {
      entries.delete(chatId);
      entries.set(chatId, { choices, expiresAt: now() + TTL_SECONDS * 1000 });
      for (const oldest of entries.keys()) {
        if (entries.size <= max) break;
        entries.delete(oldest);
      }
    },
  };
}

/** Vale entre instâncias da Vercel: `whatsapp:choices:<chatId>` no Upstash (REST), com TTL. */
export function createRedisRouteChoiceStore(
  config: { url: string; token: string },
  fallback: RouteChoiceStore,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  warn: (...args: unknown[]) => void = console.warn,
): RouteChoiceStore {
  const url = config.url.replace(/\/+$/, "");
  async function run(command: (string | number)[]): Promise<unknown> {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`Redis respondeu ${response.status}`);
    const body = (await response.json()) as { result?: unknown; error?: unknown };
    if (body.error !== undefined) throw new Error(`Redis recusou ${command[0]}`);
    return body.result;
  }
  return {
    async get(chatId) {
      try {
        return parseChoices(await run(["GET", `whatsapp:choices:${chatId}`]));
      } catch (error) {
        warn("[whatsapp] falha ao ler as opções no Redis; usando a memória", error instanceof Error ? error.message : "");
        return fallback.get(chatId);
      }
    },
    async set(chatId, choices) {
      await fallback.set(chatId, choices);
      try {
        await run(["SET", `whatsapp:choices:${chatId}`, JSON.stringify(choices), "EX", TTL_SECONDS]);
      } catch (error) {
        warn("[whatsapp] falha ao gravar as opções no Redis; só na memória", error instanceof Error ? error.message : "");
      }
    },
  };
}

let memory: RouteChoiceStore | undefined;

/** Redis (`KV_REST_API_URL`/`KV_REST_API_TOKEN`) se configurado; senão, memória da instância. */
export function getRouteChoiceStore(env: Record<string, string | undefined> = process.env): RouteChoiceStore {
  memory ??= createMemoryRouteChoiceStore();
  const redis = redisConfig(env);
  return redis ? createRedisRouteChoiceStore(redis, memory) : memory;
}

const WORDS: [RegExp, ChoiceKey][] = [
  [/r[aá]pid/, "fastest"],
  [/barat|econ[oô]m/, "cheapest"],
  [/segur/, "safest"],
  [/geral|melhor|equilibr/, "overall"],
];

/**
 * A resposta curta à pergunta: o número da opção ("2", "2️⃣") ou a palavra ("barata", "a mais segura").
 * Frases longas ou que citam lugares seguem para o chat como um pedido novo.
 */
export function parseRouteChoice(text: string, choices: readonly RouteChoice[]): RouteChoice | undefined {
  const clean = text.trim().toLowerCase().replace(/️?⃣/g, "");
  const number = clean.match(/^(?:op[cç][aã]o\s*)?(\d)[.)!]?$/);
  if (number) return choices[Number(number[1]) - 1];
  if (clean.length > 30 || /(^|\s)(para|pra|pro|até)\s/.test(clean)) return undefined;
  for (const [pattern, key] of WORDS) {
    if (pattern.test(clean)) return choices.find((c) => c.key === key);
  }
  return undefined;
}
