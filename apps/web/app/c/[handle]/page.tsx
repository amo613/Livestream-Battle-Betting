import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CreatorView } from '../../../features/creator/creator-page.tsx';
import { readCreatorPage } from '../../../lib/creators.ts';
import { sessionViewer } from '../../../lib/session.ts';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ handle: string }> }): Promise<Metadata> {
  const { handle } = await params;
  return { title: `@${handle.replace(/^@/, '')}` };
}

export default async function CreatorPage({ params }: { params: Promise<{ handle: string }> }) {
  const [{ handle }, viewer] = await Promise.all([params, sessionViewer()]);
  const data = await readCreatorPage(decodeURIComponent(handle), viewer?.wallets.map((w) => w.address) ?? []);
  if (!data) notFound();
  return (
    <main style={{ maxWidth: 940 }}>
      <CreatorView data={data} />
    </main>
  );
}
