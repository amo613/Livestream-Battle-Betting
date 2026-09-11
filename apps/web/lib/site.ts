// Öffentliche Basis-URL der Web-App (Open-Graph-Bilder, Teilen-Links). Railway: NEXT_PUBLIC_SITE_URL setzen.
export const siteUrl = (): string => (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://cbmweb-production.up.railway.app').replace(/\/$/, '');
