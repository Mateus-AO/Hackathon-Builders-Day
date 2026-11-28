import { z } from "zod";

export const MAX_TEXT_CHARS = 500;
export const MAX_BODY_BYTES = 4096;
/** Teto da explicação; acima disso o provedor falhou. */
export const MAX_MESSAGE_CHARS = 1500;

const latLngSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});

/** Body do `POST /api/chat` e entrada de `handleChatMessage`. */
export const chatRequestSchema = z.object({
  channel: z.enum(["web", "whatsapp"]),
  userId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[A-Za-z0-9_.:@+-]+$/, "userId só aceita letras, números e _.:@+-"),
  text: z.string().trim().min(1).max(MAX_TEXT_CHARS),
  location: latLngSchema.optional(),
});

/** Lugar citado pelo passageiro, como o modelo entendeu. `lat`/`lng` só se o dicionário não achar o nome. */
const placeMentionSchema = z.object({
  name: z.string().trim().min(1).max(120),
  lat: z.number().finite().nullable(),
  lng: z.number().finite().nullable(),
});

/** Passo 1: o que o passageiro pediu. Resposta da ponte e do Gateway passam por aqui. */
export const extractionSchema = z.object({
  origin: placeMentionSchema.nullable(),
  destination: placeMentionSchema.nullable(),
  preferences: z.array(z.enum(["fastest", "cheapest", "safest"])).max(3),
});
export type Extraction = z.infer<typeof extractionSchema>;
export type PlaceMention = z.infer<typeof placeMentionSchema>;

/** Passo 2: o texto que explica as rotas. */
export const explanationSchema = z.object({
  message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
});

/** Conversa em andamento guardada no Redis. Lida de volta como entrada não confiável. */
const placeSchema = z.object({ name: z.string().max(200).optional(), location: latLngSchema });
export const draftSchema = z.object({
  origin: placeSchema.optional(),
  destination: placeSchema.optional(),
  preferences: z.array(z.enum(["fastest", "cheapest", "safest"])).max(3).optional(),
  awaiting: z.enum(["origin", "destination"]).optional(),
});
export type Draft = z.infer<typeof draftSchema>;

/** Texto puro: sem tags, sem marcação de markdown, sem caracteres de controle. */
export function toPlainText(text: string): string {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/[*_`#>]+/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
    .trim()
    .slice(0, MAX_MESSAGE_CHARS);
}
