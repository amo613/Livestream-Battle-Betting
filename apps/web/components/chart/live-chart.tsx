'use client';
// Client-Wrapper um das vendored Liveline (components/chart/liveline, MIT). Ein Theme (dunkel),
// sonst Durchreichen. Alle Charts der App gehen hierdurch.
import { Liveline } from './liveline/index';
import type { LivelineProps } from './liveline/index';

export type { Marker, LivelinePoint, LivelineSeries } from './liveline/index';

export function LiveChart(props: Omit<LivelineProps, 'theme'>) {
  return <Liveline theme="dark" {...props} />;
}
