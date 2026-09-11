// Schriften für die Server-gerenderte Gewinn-Karte (Satori kann keine variablen Achsen): statische TTFs aus
// apps/web/assets/fonts, per fs gelesen und im Modul gecacht. Arbeitsverzeichnis ist im Container /app (Repo-Root),
// lokal ebenfalls das Repo-Root; beide Pfade werden probiert.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const FILES = { archivoNarrow700: 'archivo-narrow-700.ttf', archivo900: 'archivo-900.ttf', mono400: 'martian-mono-400.ttf', mono700: 'martian-mono-700.ttf' } as const;

const dir = (): string => {
  for (const d of [path.join(process.cwd(), 'apps/web/assets/fonts'), path.join(process.cwd(), 'assets/fonts')]) if (existsSync(d)) return d;
  throw new Error('share-card fonts not found (apps/web/assets/fonts)');
};

let cache: Record<keyof typeof FILES, ArrayBuffer> | null = null;

export const shareFonts = (): Record<keyof typeof FILES, ArrayBuffer> => {
  if (cache) return cache;
  const d = dir();
  const read = (f: string) => {
    const b = readFileSync(path.join(d, f));
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  };
  cache = { archivoNarrow700: read(FILES.archivoNarrow700), archivo900: read(FILES.archivo900), mono400: read(FILES.mono400), mono700: read(FILES.mono700) };
  return cache;
};
