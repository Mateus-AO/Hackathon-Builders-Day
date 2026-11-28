import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { KoeLogo } from "./logo";

export type Tab = "inicio" | "rotas" | "riscos" | "ajustes";

const NAV: { id: Tab; label: string; icon: ReactNode }[] = [
  {
    id: "inicio",
    label: "Início",
    icon: (
      <>
        <circle cx="6" cy="18" r="2.5" />
        <circle cx="18" cy="6" r="2.5" />
        <path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5" />
      </>
    ),
  },
  { id: "rotas", label: "Minhas rotas", icon: <path d="M6 3h12v18l-6-4-6 4z" /> },
  {
    id: "riscos",
    label: "Riscos",
    icon: (
      <>
        <path d="M12 3 2.5 20h19L12 3z" />
        <path d="M12 10v4M12 17h.01" />
      </>
    ),
  },
  {
    id: "ajustes",
    label: "Ajustes",
    icon: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
      </>
    ),
  },
];

/** Cada aba é uma página. `/rotas` é a busca; as rotas salvas ficam em `/minhas-rotas`. */
export const TAB_HREF: Record<Tab, string> = { inicio: "/", rotas: "/minhas-rotas", riscos: "/riscos", ajustes: "/ajustes" };

export function BottomNav({ tab, hiddenOnPhone }: { tab: Tab | null; hiddenOnPhone: boolean }) {
  return (
    <nav aria-label="Navegação" className={`koe-nav ${hiddenOnPhone ? "phone-hidden" : ""}`}>
      <span className="koe-nav-logo">
        <KoeLogo color="var(--koe-logo)" height={40} />
      </span>
      {NAV.map((n) => (
        <Link key={n.id} href={TAB_HREF[n.id]} aria-current={tab === n.id ? "page" : undefined}>
          <Icon size={24}>{n.icon}</Icon>
          {n.label}
        </Link>
      ))}
    </nav>
  );
}

export function Icon({ children, size = 22, stroke = 2, style }: { children: ReactNode; size?: number; stroke?: number; style?: CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={style}>
      {children}
    </svg>
  );
}

export const ArrowRight = () => (
  <Icon size={22} stroke={2.4}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </Icon>
);

export const Back = () => (
  <Icon size={24} stroke={2.4}>
    <path d="m15 6-6 6 6 6" />
  </Icon>
);

export const Close = () => (
  <Icon size={20} stroke={2.2}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
);

export const TRIP_ICONS = {
  work: "M4 8h16v11H4zM9 8V5h6v3M4 13h16",
  study: "M2 9l10-5 10 5-10 5zM6 11v5c3 2 9 2 12 0v-5",
  home: "M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6",
  line: "M7 3h10M12 3v3M6 6h12v11H6zM6 12h12M9 20l-1.5 2M15 20l1.5 2M9 17v3M15 17v3",
  other: "M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z",
} as const;

export function Badge({ code, bg, ink }: { code: string; bg: string; ink: string }) {
  return (
    <span className="koe-badge" style={{ background: bg, color: ink }}>
      {code}
    </span>
  );
}

/** Selo a partir do código da linha nos dados de exemplo (L1, L2, L4, VLT 3, número de ônibus). */
export function CodeBadge({ code }: { code: string }) {
  const c =
    code === "L1" ? { bg: "#F37021", ink: "#fff" } :
    code === "L2" ? { bg: "#00A859", ink: "#fff" } :
    code === "L4" ? { bg: "#FFC20E", ink: "#1a1400" } :
    code.startsWith("VLT") ? { bg: "#0098A6", ink: "#fff" } :
    { bg: "#1d4ed8", ink: "#fff" };
  return <Badge code={code} {...c} />;
}

export function Simulado({ children }: { children: ReactNode }) {
  return (
    <p className="koe-sim" role="note">
      <strong>Simulado</strong> {children}
    </p>
  );
}
