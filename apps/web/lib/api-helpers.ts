// Übernommen aus Solana-Stock-Comparison (ohne Admin-Schutz: gibt es hier nicht).
import { z } from 'zod';

/** Einheitliches Fehlerformat aller API-Routen: { error, code? } + Status. `code` = Programmfehler-Name aus der IDL (lib/program-error.ts). */
export const jsonError = (status: number, message: string, code?: string): Response => Response.json({ error: message, ...(code ? { code } : {}) }, { status });

type Parsed<S extends z.ZodType> = { ok: true; data: z.output<S> } | { ok: false; response: Response };

/** JSON-Body validieren — 400 bei kaputtem JSON oder Schema-Verstoß. */
export const parseBody = async <S extends z.ZodType>(request: Request, schema: S): Promise<Parsed<S>> => {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: jsonError(400, 'Body is not valid JSON') };
  }
  const parsed = schema.safeParse(raw);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, response: jsonError(400, z.prettifyError(parsed.error)) };
};

/** Unerwartete Fehler als JSON-500 statt Next-HTML-Fehlerseite. */
export const withErrors =
  <Args extends unknown[]>(handler: (request: Request, ...args: Args) => Promise<Response>) =>
  async (request: Request, ...args: Args): Promise<Response> => {
    try {
      return await handler(request, ...args);
    } catch (err) {
      console.error('[api]', err);
      return jsonError(500, err instanceof Error ? err.message : 'Internal error');
    }
  };
