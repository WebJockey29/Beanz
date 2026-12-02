// Runs `npm run dev` in every workspace that defines a dev script, in parallel,
// prefixing each output line with the workspace name. Workspaces added later
// (apps/web, ...) are picked up automatically.
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const pkgs = [];
for (const group of ['packages', 'apps']) {
  const dir = join(root, group);
  if (!existsSync(dir)) continue;
  for (const name of readdirSync(dir)) {
    const file = join(dir, name, 'package.json');
    if (!existsSync(file)) continue;
    const pkg = JSON.parse(readFileSync(file, 'utf8'));
    if (pkg.scripts?.dev) pkgs.push(pkg.name);
  }
}

if (!pkgs.length) {
  console.error('No workspace defines a dev script.');
  process.exit(1);
}

const children = pkgs.map((name) => {
  const child = spawn('npm', ['run', 'dev', '-w', name], { cwd: root, stdio: ['inherit', 'pipe', 'pipe'] });
  const prefix = `[${name}] `;
  const pipe = (stream, out) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) out.write(prefix + l + '\n');
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code) => {
    console.log(`${prefix}exited with code ${code}`);
    for (const c of children) if (c !== child) c.kill('SIGTERM');
    process.exitCode = code ?? 0;
  });
  return child;
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => children.forEach((c) => c.kill(sig)));
