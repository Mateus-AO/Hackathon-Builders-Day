import type { SampleZone } from "./stub";

/**
 * Bloqueios e riscos INVENTADOS em locais reais do Rio, para roteamento e interface
 * trabalharem antes do modelo. Não são dados ao vivo: todo motivo começa com "Simulado:".
 */
export const RIO_SAMPLE_ZONES: readonly SampleZone[] = [
  {
    center: { lat: -22.9139, lng: -43.185 }, // Rua do Riachuelo, Lapa
    radiusMeters: 150,
    modes: ["bus"],
    signal: { blocked: true, reasons: ["Simulado: Rua do Riachuelo interditada na Lapa"] },
  },
  {
    center: { lat: -22.9045, lng: -43.1898 }, // Av. Presidente Vargas, Campo de Santana
    radiusMeters: 200,
    modes: ["bus"],
    signal: { blocked: true, reasons: ["Simulado: Av. Presidente Vargas interditada no Campo de Santana"] },
  },
  {
    center: { lat: -22.9105, lng: -43.2135 }, // Praça da Bandeira
    radiusMeters: 400,
    modes: ["bus", "walk"],
    signal: {
      blocked: false,
      riskScore: 0.7,
      delaySeconds: 600,
      reasons: ["Simulado: risco de alagamento na Praça da Bandeira"],
    },
  },
  {
    center: { lat: -22.8605, lng: -43.2425 }, // Av. Brasil, altura da Maré
    radiusMeters: 800,
    modes: ["bus"],
    signal: {
      blocked: false,
      riskScore: 0.8,
      delaySeconds: 420,
      reasons: ["Simulado: ocorrência de segurança na Av. Brasil, altura da Maré"],
    },
  },
  {
    center: { lat: -22.905, lng: -43.178 }, // Av. Rio Branco, Centro
    radiusMeters: 200,
    modes: ["vlt"],
    signal: {
      blocked: false,
      riskScore: 0.2,
      delaySeconds: 300,
      reasons: ["Simulado: VLT lento na Av. Rio Branco por obra"],
    },
  },
];
