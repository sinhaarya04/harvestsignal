import summaries from '@/data/sentinel-summaries.json';
import { scopeFor } from './domain';
import type { ProcessedSentinel, Region } from './types';
export function processedSentinel(region:Region):ProcessedSentinel|null{
  const data=(summaries.regions as unknown as Record<string,ProcessedSentinel>)[region.id];
  return data?.scope===scopeFor(region)?data:null;
}
