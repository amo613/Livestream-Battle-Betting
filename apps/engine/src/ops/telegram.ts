// Telegram Bot API, minimal: Nachricht senden und Befehle per Long-Polling holen. Kein Webhook, keine Library.
// Ein Modul für den Ops-Bot (Alerts, /health) und später den Nutzer-Bot (Favoriten-Nachrichten): jeweils eigener Token.
export interface TelegramMessage {
  chatId: string;
  text: string;
}

export interface Telegram {
  send(chatId: string, text: string): Promise<void>;
  /** Ruft `onMessage` für jede eingehende Textnachricht; gibt eine Stop-Funktion zurück. */
  listen(onMessage: (m: TelegramMessage) => Promise<string | void>): () => void;
}

const POLL_TIMEOUT_S = 30;

export const createTelegram = (token: string): Telegram => {
  const call = async (method: string, body: Record<string, unknown>, timeoutMs = 15_000): Promise<any> => {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json = (await res.json()) as { ok: boolean; result?: unknown; description?: string };
    if (!json.ok) throw new Error(`telegram ${method}: ${json.description ?? res.status}`);
    return json.result;
  };
  const send = async (chatId: string, text: string) => {
    // Telegram deckelt bei 4096 Zeichen; längere Antworten (z. B. /markets) in Stücken senden
    for (let i = 0; i < text.length; i += 4000) await call("sendMessage", { chat_id: chatId, text: text.slice(i, i + 4000) });
  };
  return {
    send,
    listen(onMessage) {
      let stopped = false;
      let offset = 0;
      void (async () => {
        while (!stopped) {
          try {
            const updates: any[] = await call("getUpdates", { offset, timeout: POLL_TIMEOUT_S, allowed_updates: ["message"] }, (POLL_TIMEOUT_S + 10) * 1000);
            for (const u of updates) {
              offset = u.update_id + 1;
              const text: string | undefined = u.message?.text;
              const chatId = u.message?.chat?.id;
              if (!text || chatId == null) continue;
              const reply = await onMessage({ chatId: String(chatId), text }).catch((e: unknown) => `error: ${e instanceof Error ? e.message : e}`);
              if (reply) await send(String(chatId), reply);
            }
          } catch (e) {
            console.warn(`[telegram] ${e instanceof Error ? e.message : e}`);
            await new Promise((r) => setTimeout(r, 5_000));
          }
        }
      })();
      return () => {
        stopped = true;
      };
    },
  };
};
