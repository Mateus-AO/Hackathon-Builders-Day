const DEFAULT_APP_URL = "https://hackathon-builders-day-delta.vercel.app";

/** Base dos links para o app web (`PUBLIC_APP_URL`), sem barra no fim. */
export function appUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return (env.PUBLIC_APP_URL?.trim() || DEFAULT_APP_URL).replace(/\/+$/, "");
}

/** `?dryRun=1` (ou `true`): devolve as mensagens no corpo em vez de enviá-las. */
export function isDryRun(url: string): boolean {
  const value = new URL(url).searchParams.get("dryRun");
  return value === "1" || value === "true";
}
