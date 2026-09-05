// Betriebslog der Engine: eine Zeile je Ereignis auf stdout. Es wird nichts auf die Platte geschrieben
// (Entscheidung 05.09.2026); was dauerhaft gebraucht wird, steht in der Datenbank (battles, ticks, events).
export function logEvent(type: string, detail: Record<string, unknown>) {
  const short = JSON.stringify(detail);
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${type} ${short.length > 220 ? short.slice(0, 220) + "…" : short}`);
}
