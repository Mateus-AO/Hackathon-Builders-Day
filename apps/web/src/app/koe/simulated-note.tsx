/** Regra do evento: dado de exemplo precisa aparecer marcado como simulado. */
export function SimulatedNote() {
  return (
    <p className="koe-sim" role="note">
      <strong>Simulado</strong> Bloqueios e riscos desta versão são dados de exemplo, não informação ao vivo.
    </p>
  );
}
