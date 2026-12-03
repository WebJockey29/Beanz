// Smoke test for a running API (local `wrangler dev`, or the deployed Worker).
//   SMOKE_URL=https://beanz-api.<you>.workers.dev SMOKE_TOKEN=… node apps/api/scripts/smoke.mjs
// Read-only by default (safe against production). SMOKE_WRITE=1 also creates records under a
// throwaway machine (local databases only): REST + sync writes, the learnedParams refresh that
// runs after the response, and the duplicate-machine merge.
const base = (process.env.SMOKE_URL ?? 'http://localhost:8787').replace(/\/$/, '');
const token = process.env.SMOKE_TOKEN ?? '';
const write = process.env.SMOKE_WRITE === '1';
const origin = process.env.SMOKE_ORIGIN;

let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};
const call = async (path, { method = 'GET', body, auth = true, headers = {} } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(auth && token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
};

const health = await call('/api/health', { auth: false });
check(health.status === 200 && health.json.status === 'ok', `GET /api/health → ${health.status} (db: ${health.json?.db})`);

const anon = await call('/api/machines', { auth: false });
check(anon.status === 401 && anon.json?.error?.code === 'unauthorized', `GET /api/machines without token → ${anon.status}`);
const wrong = await call('/api/machines', { auth: false, headers: { authorization: 'Bearer not-the-token' } });
check(wrong.status === 401, `GET /api/machines with a wrong token → ${wrong.status}`);

if (origin) {
  const pre = await fetch(base + '/api/sync', {
    method: 'OPTIONS',
    headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' },
  });
  check(
    pre.status === 204 && pre.headers.get('access-control-allow-origin') === origin,
    `CORS preflight from ${origin} → ${pre.status} allow-origin=${pre.headers.get('access-control-allow-origin')}`,
  );
}

if (token) {
  const list = await call('/api/machines');
  check(list.status === 200 && Array.isArray(list.json.items), `GET /api/machines with token → ${list.status}`);
}

if (write && token) {
  const id = () => crypto.randomUUID();
  const presetId = `smoke-${id()}`; // unique, so the merge only sees this run's machines
  const machine = { id: id(), name: 'Smoke grinder', brand: null, model: null, scaleMin: 1, scaleMax: 16, step: 1,
    stepped: true, scaleLabels: null, secondaryAdjustment: null, defaultDose: 18, defaultRatio: 2,
    targetTimeMin: 25, targetTimeMax: 30, learnedParams: null, presetId };
  const created = await call('/api/machines', { method: 'POST', body: machine });
  check(created.status === 201 && created.json.presetId === presetId, `POST /api/machines → ${created.status}`);

  const bean = { id: id(), name: 'Smoke bean', roastLevel: 'medium' };
  const b = await call('/api/beans', { method: 'POST', body: bean });
  const bag = { id: id(), beanId: bean.id, machineId: machine.id };
  const g = await call('/api/bags', { method: 'POST', body: bag });
  const shot = await call('/api/shots', {
    method: 'POST',
    body: { id: id(), bagId: bag.id, machineId: machine.id, grindSetting: 6, doseG: 18, yieldG: 36, timeS: 22 },
  });
  check(b.status === 201 && g.status === 201 && shot.status === 201, `POST bean/bag/shot → ${b.status}/${g.status}/${shot.status}`);

  // learnedParams is refreshed after the response (ctx.waitUntil on Workers): poll briefly.
  let learned = null;
  for (let i = 0; i < 20 && !learned; i++) {
    learned = (await call(`/api/machines/${machine.id}`)).json.learnedParams;
    if (!learned) await new Promise((r) => setTimeout(r, 250));
  }
  check(learned !== null, 'learnedParams refreshed after a shot write');

  // Second device onboarded offline: same preset + config, never synced (cursor null).
  const dupe = { ...machine, id: id(), deletedAt: null };
  const dupBag = { id: id(), beanId: bean.id, machineId: dupe.id, openedAt: null, finishedAt: null, deletedAt: null };
  const dupShot = { id: id(), bagId: dupBag.id, machineId: dupe.id, grindSetting: 5, doseG: 18, yieldG: 36, timeS: 27,
    feedbackTags: [], rating: null, notes: null, predictedSetting: null, predictedTime: null,
    pulledAt: new Date().toISOString(), deletedAt: null };
  const sync = await call('/api/sync', {
    method: 'POST',
    body: { cursor: null, changes: { machines: [dupe], bags: [dupBag], shots: [dupShot] } },
  });
  const tomb = sync.json?.changes?.machines?.find((m) => m.id === dupe.id);
  const pulledShot = sync.json?.changes?.shots?.find((s) => s.id === dupShot.id);
  check(
    sync.status === 200 && sync.json.accepted.machines.includes(dupe.id) && tomb?.mergedIntoId === machine.id && tomb.deletedAt !== null,
    `sync merges the duplicate machine → mergedIntoId ${tomb?.mergedIntoId === machine.id ? 'ok' : tomb?.mergedIntoId}`,
  );
  check(pulledShot?.machineId === machine.id, 'shot pushed for the duplicate is re-pointed to the original');

  await call(`/api/machines/${machine.id}`, { method: 'DELETE' });
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
