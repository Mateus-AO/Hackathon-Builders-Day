/** Formatos oficiais `modelo-eventos.csv` e `modelo-decisoes.csv` da Trilha 1. */
import type { EventRecord } from "@/domain/types";

function cell(value: string | number): string {
  const raw = String(value);
  // Texto livre começando como fórmula é neutralizado para abrir em planilha.
  const safe = typeof value === "string" && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const toCsv = (rows: (string | number)[][]) => rows.map((r) => r.map(cell).join(",")).join("\n") + "\n";

const sorted = (records: readonly EventRecord[]) =>
  [...records].sort((a, b) => a.event.detectedAt.localeCompare(b.event.detectedAt) || a.event.id.localeCompare(b.event.id));

export function eventsCsv(records: readonly EventRecord[]): string {
  return toCsv([
    ["id_evento", "detectado_em", "tipo", "servico", "id_veiculo", "stop_id", "descricao", "evidencia", "confianca", "modelo_detector"],
    ...sorted(records).map(({ event: e }) => [
      e.id, e.detectedAt, e.kind, e.line, e.vehicleId ?? "", e.stopId ?? "", e.description, e.evidence, e.confidence.toFixed(2), e.detector,
    ]),
  ]);
}

/** Só entra evento com decisão humana. */
export function decisionsCsv(records: readonly EventRecord[]): string {
  return toCsv([
    ["id_evento", "avaliado_em", "modelo_triagem", "confianca_triagem", "recomendacao", "texto_sugerido", "justificativa", "decisao_humana", "operador", "decidido_em", "texto_final"],
    ...sorted(records).flatMap(({ event, triage: t, decision: d }) =>
      d
        ? [[event.id, t.evaluatedAt, t.model, t.confidence.toFixed(2), t.recommendation, t.suggestedText, t.justification, d.verdict, d.operator, d.decidedAt, d.finalText]]
        : [],
    ),
  ]);
}
