/** Logo oficial do koé: "koé" sempre em minúscula, com o "é" amarelo. Traçado de logo-koe/final/nome-koe-*.svg. */
const LETTERS = [
  { transform: "translate(30.47 72) scale(0.09200 -0.09200)", d: "M364 0 227 259 363 492H574L398 229L403 293L584 0ZM47 0V732H243V0Z", accent: false },
  { transform: "translate(83.83 72) scale(0.09200 -0.09200)", d: "M295 -12Q214 -12 150.5 21.5Q87 55 50.5 114.0Q14 173 14 247Q14 321 50.0 379.0Q86 437 149.5 470.5Q213 504 294 504Q375 504 438.0 470.5Q501 437 537.5 379.0Q574 321 574 247Q574 173 538.0 114.0Q502 55 439.0 21.5Q376 -12 295 -12ZM294 160Q319 160 337.5 170.5Q356 181 366.0 200.5Q376 220 376 246Q376 272 365.5 291.5Q355 311 337.0 321.5Q319 332 294 332Q270 332 251.5 321.0Q233 310 222.5 290.5Q212 271 212 245Q212 220 222.5 200.5Q233 181 251.5 170.5Q270 160 294 160Z", accent: false },
  { transform: "translate(137.92 72) scale(0.09200 -0.09200)", d: "M303 -12Q217 -12 152.0 20.5Q87 53 50.5 111.5Q14 170 14 246Q14 321 49.5 379.0Q85 437 147.0 470.5Q209 504 287 504Q364 504 423.0 472.5Q482 441 515.5 385.0Q549 329 549 257Q549 242 547.5 225.5Q546 209 541 187L97 184V304L468 307L377 254Q377 294 367.5 319.5Q358 345 339.0 358.0Q320 371 291 371Q261 371 239.0 356.0Q217 341 205.5 313.0Q194 285 194 245Q194 204 206.5 176.5Q219 149 243.0 135.0Q267 121 303 121Q338 121 364.5 132.5Q391 144 413 169L511 72Q474 30 422.0 9.0Q370 -12 303 -12ZM202 532 152 629 342 764 425 612Z", accent: true },
] as const;

export const KOE_YELLOW = "#ffd23f";

export function KoeLogo({ color = "#ffffff", height = 32 }: { color?: string; height?: number }) {
  return (
    <svg viewBox="0 0 220 90" height={height} width={(height * 220) / 90} role="img" aria-label="koé">
      {LETTERS.map((l) => (
        <path key={l.transform} transform={l.transform} d={l.d} style={{ fill: l.accent ? KOE_YELLOW : color }} />
      ))}
    </svg>
  );
}

/** O mesmo logo como string SVG, para ícones e imagens de compartilhamento (ImageResponse). */
export function koeLogoSvg(color = "#ffffff", background?: string): string {
  const paths = LETTERS.map((l) => `<path transform="${l.transform}" d="${l.d}" fill="${l.accent ? KOE_YELLOW : color}"/>`).join("");
  if (!background) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 90">${paths}</svg>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220"><rect width="220" height="220" rx="48" fill="${background}"/><g transform="translate(0 65)">${paths}</g></svg>`;
}

export const koeLogoDataUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
