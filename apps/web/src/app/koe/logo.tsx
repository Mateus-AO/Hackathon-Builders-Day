/** Logo oficial do Koé: "koé" em minúsculas, Inter Tight 800, com o "é" amarelo. */
export const KOE_YELLOW = "#ffd23f";

export function KoeLogo({ color = "#ffffff", height = 32 }: { color?: string; height?: number }) {
  return (
    <svg viewBox="0 0 150 72" height={height} width={(height * 150) / 72} role="img" aria-label="koé">
      <text x="2" y="56" fontFamily="'Inter Tight', Inter, system-ui, sans-serif" fontWeight={800} fontSize={66} letterSpacing={-2.5} fill={color}>
        ko<tspan fill={KOE_YELLOW}>é</tspan>
      </text>
    </svg>
  );
}
