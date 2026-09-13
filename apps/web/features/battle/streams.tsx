'use client';
// Beide FLV-Streams über mpegts.js, stumm, als schräg geschnittene Frames mit Live-Chip und
// TikTok-Link. Fällt der Stream aus, bleibt der Ghost-Buchstabe und der Link.
import { useEffect, useRef, useState } from 'react';
import type { BattleSummary, Creator } from '@cbm/domain/types';
import { fmtCompact } from '../../lib/fmt.ts';
import styles from './battle.module.css';

// Player-Modul schon beim Laden der Seite holen, nicht erst, wenn die Stream-URL feststeht (spart den Chunk aus der Startkette)
if (typeof window !== 'undefined') void import('mpegts.js');

function Stream({ url, creator, side, viewers }: { url: string | null; creator: Creator; side: 'A' | 'B'; viewers: number | null }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!url || !video) return;
    let player: { destroy(): void } | null = null;
    let cancelled = false;
    import('mpegts.js').then((mod) => {
      const mpegts = mod.default;
      if (cancelled || !mpegts.isSupported()) {
        if (!cancelled) setError('FLV not supported here');
        return;
      }
      const p = mpegts.createPlayer({ type: 'flv', isLive: true, url }, { enableStashBuffer: false, liveBufferLatencyChasing: true });
      p.attachMediaElement(video);
      p.on(mpegts.Events.ERROR, () => setError('Stream unavailable'));
      p.load();
      p.play()?.catch(() => {});
      player = p;
    });
    return () => {
      cancelled = true;
      player?.destroy();
    };
  }, [url]);

  const isA = side === 'A';
  return (
    <div className={`${styles.frame} ${isA ? styles.frameA : styles.frameB}`}>
      <span className={`display ${styles.ghost} ${isA ? styles.ghostA : styles.ghostB}`} aria-hidden>
        {side}
      </span>
      <video ref={videoRef} muted playsInline autoPlay className={styles.video} />
      <div className={`${styles.frameBar} ${isA ? styles.frameBarA : styles.frameBarB}`} aria-hidden />
      <div className={`${styles.frameChip} ${isA ? styles.frameChipA : styles.frameChipB}`}>
        <span className="live-dot" aria-hidden />
        <span>Live</span>
        <span className={isA ? 'side-a' : 'side-b'}>@{creator.displayId}</span>
      </div>
      <div className={`${styles.frameFoot} ${isA ? styles.frameFootA : styles.frameFootB}`}>
        {viewers != null && <span className="muted">{fmtCompact(viewers)} viewers</span>}
        <a className={styles.tiktok} href={`https://www.tiktok.com/@${creator.displayId}/live`} target="_blank" rel="noreferrer">
          TikTok ↗
        </a>
        {(!url || error) && <span className="faint">{error ?? 'No stream link'}</span>}
      </div>
    </div>
  );
}

export function Streams({ battle }: { battle: BattleSummary }) {
  return (
    <div className={styles.strip}>
      <Stream url={battle.streamUrlA} creator={battle.creatorA} side="A" viewers={battle.viewers} />
      <Stream url={battle.streamUrlB} creator={battle.creatorB} side="B" viewers={null} />
    </div>
  );
}
