import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { cluster, siteCluster } from './net.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const KEYS = join(ROOT, 'keys');
export const DATA = join(ROOT, 'data');
export const SITE = join(ROOT, 'site');
// Only the network the site shows (loop/lib/net.mjs) publishes into site/data. Any other run (the
// local validator in tests, devnet after a switch to mainnet) keeps its artifacts in data/site-<cluster>,
// so it can never overwrite what the public site shows. Decided at each write, from
// data/site-cluster.txt as it is then: a loop still running when site-switch moves the site to another
// network writes its next generation to data/site-<its network>, never into the new network's lineage.
export const siteData = () => (cluster() === siteCluster() ? join(ROOT, 'site', 'data') : join(ROOT, 'data', `site-${cluster()}`));
