// npm run eval -w @beanz/model  [-- --seed N --users N]
import { formatTable } from './metrics';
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
