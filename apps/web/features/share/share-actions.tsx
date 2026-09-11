'use client';
// Buttons der Teilen-Seite: Link kopieren, Bild in neuem Tab (dort speichern), auf X posten (Intent-Link, kein API-Key).
import { useState } from 'react';

export function ShareActions({ url, image, text }: { url: string; image: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy the link', url);
    }
  };
  const intent = `https://x.com/intent/post?text=${encodeURIComponent(`${text} ${url}`)}`;
  return (
    <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
      <button type="button" className="btn btn-accent" onClick={copy}>
        {copied ? 'Link copied' : 'Copy link'}
      </button>
      <a className="btn btn-outline" href={intent} target="_blank" rel="noreferrer">
        Post on X
      </a>
      <a className="btn btn-ghost" href={image} target="_blank" rel="noreferrer">
        Open image
      </a>
    </div>
  );
}
