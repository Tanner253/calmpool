// A loop still running when site-switch moves the site to another network must not publish into the
// new network's site/data or deploy it (2026-12-18: a devnet generation landed in the mainnet lineage).
// Simulated in one process by changing EIDOS_SITE_CLUSTER (what data/site-cluster.txt says); nothing
// is written or deployed.
import { join } from 'node:path';
delete process.env.EIDOS_CLUSTER;
process.env.EIDOS_SITE_CLUSTER = 'devnet';
const { cluster, siteCluster } = await import('../loop/lib/net.mjs');
const { ROOT, siteData } = await import('../loop/lib/paths.mjs');
const { deploySite } = await import('../loop/lib/publish.mjs');
let pass = 0, fail = 0;
const check = (ok, what) => { ok ? pass++ : fail++; console.log(ok ? '  ok  ' : '  FAIL', what); };

check(cluster() === 'devnet' && siteData() === join(ROOT, 'site', 'data'), 'before the switch: a devnet loop publishes to site/data');
process.env.EIDOS_SITE_CLUSTER = 'mainnet'; // site-switch ran while this loop was mid-generation
check(siteCluster() === 'mainnet', 'the site now shows mainnet');
check(cluster() === 'devnet', 'the running loop stays on devnet');
check(siteData() === join(ROOT, 'data', 'site-devnet'), 'its next generation goes to data/site-devnet, not the mainnet site');
const logs = [];
const r = deploySite((m) => logs.push(m));
check(r.skipped === true && r.ok === false, 'and it does not deploy the mainnet site');
process.env.EIDOS_SITE_CLUSTER = 'devnet'; // switched back
check(siteData() === join(ROOT, 'site', 'data'), 'after a switch back, devnet publishes to site/data again');
delete process.env.EIDOS_SITE_CLUSTER;
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
