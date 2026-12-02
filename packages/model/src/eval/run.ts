// npm run eval -w @beanz/model  [-- --seed N --users N --compare-users N --no-compare]
//
// 1. Phase 0 baseline table (legacy linear world, legacy model). Unchanged on purpose:
//    e2e/model/model.spec.ts guards these numbers.
// 2. Phase 1 candidate comparison (src/eval/compare.ts): every candidate on the linear and
//    realistic truths, Barista Express plus a stepless 0–40 and a stepped 1–30 grinder.
import { runComparison } from './compare';
import { formatTable, type Metrics } from './metrics';
import { runScenarios } from './scenarios';
import { DEFAULT_SIM } from './simulator';

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isFinite(v) ? v : fallback;
}

const seed = arg('seed', DEFAULT_SIM.seed);
const users = arg('users', DEFAULT_SIM.users);
const started = performance.now();
const rows = runScenarios(undefined, { seed, users });

console.log(
  `Beanz model eval: current (legacy-equivalent) model · seed ${seed} · ${users} users × ` +
    `${DEFAULT_SIM.bagsPerUser} bags × ${DEFAULT_SIM.shotsPerBag} shots\n`,
);
console.log(formatTable(rows));
console.log(`\n(${((performance.now() - started) / 1000).toFixed(1)} s)`);

if (!process.argv.includes('--no-compare')) {
  const cUsers = arg('compare-users', 200);
  const t0 = performance.now();
  console.log(`\n## Phase 1 candidate comparison · seed ${seed} · ${cUsers} users × 6 bags × 10 shots`);
  console.log('(setting errors in Barista-Express-equivalent steps = 1/15 of the scale)');
  let current = '';
  let block: Array<[string, Metrics]> = [];
  const flush = () => {
    if (block.length) console.log(`\n### ${current}\n\n${formatTable(block)}`);
    block = [];
  };
  for (const r of runComparison({ seed, users: cUsers })) {
    if (r.scenario !== current) {
      flush();
      current = r.scenario;
    }
    block.push([r.candidate, r.metrics]);
  }
  flush();
  console.log(`\n(${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}
