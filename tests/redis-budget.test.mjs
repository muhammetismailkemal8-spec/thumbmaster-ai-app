import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import test from 'node:test';
import { reserveUpstashQuota } from '../api/_upstash-quota.ts';

const exec = promisify(execFile);

async function command(socket, ...args) {
  const { stdout } = await exec('redis-cli', ['-s', socket, '--json', ...args]);
  return JSON.parse(stdout);
}

// Each contender runs the production reservation in its own Node process.
// Replace only the REST transport with redis-cli against the isolated socket.
if (process.argv[2] === 'reserve') {
  const [, , , socket, identity, mode] = process.argv;
  globalThis.fetch = async (_url, options) => Response.json({
    result: await command(socket, ...JSON.parse(options.body)),
  });
  const result = await reserveUpstashQuota(identity, 1, mode);
  process.stdout.write(JSON.stringify(result));
} else {
  test('two processes share the final project attempt and roll over both quotas on the UTC day', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'tm-redis-'));
    const socket = join(dir, 'redis.sock');
    const server = spawn('redis-server', ['--port', '0', '--unixsocket', socket, '--dir', dir, '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
    const closed = once(server, 'close');
    t.after(async () => { server.kill(); await closed; await rm(dir, { recursive: true, force: true }); });
    for (let i = 0; i < 100; i++) {
      try { if (await command(socket, 'PING') === 'PONG') break; } catch { await delay(20); }
    }
    const reserve = async (id, mode = 'first', budget = '1') => {
      const { stdout } = await exec(process.execPath, ['--import', 'tsx', 'tests/redis-budget.test.mjs', 'reserve', socket, id, mode], {
        env: { PATH: process.env.PATH, NODE_ENV: 'production', VERCEL_ENV: 'production',
          UPSTASH_REDIS_KV_REST_API_URL: 'https://fixture.invalid', UPSTASH_REDIS_KV_REST_API_TOKEN: 'fixture',
          RATE_LIMIT_IDENTITY_SALT: 'synthetic-salt-for-isolated-local-test', AI_PROJECT_DAILY_MODEL_ATTEMPTS: budget },
      });
      return JSON.parse(stdout);
    };
    const pair = await Promise.all(['identity-a', 'identity-b'].map(id => reserve(id)));
    assert.deepEqual(pair.map(r => r.state).sort(), ['exhausted', 'reserved']);
    const loser = pair[0].state === 'exhausted' ? 'identity-a' : 'identity-b';
    const winner = loser === 'identity-a' ? 'identity-b' : 'identity-a';
    assert.equal(pair.find(r => r.state === 'exhausted').scope, 'project');
    // Identity exhaustion must not consume a project unit either.
    assert.equal((await reserve(winner, 'first', '3')).state, 'exhausted');
    assert.equal((await reserve(loser, 'first', '3')).count, 1);
    assert.equal((await reserve(winner, 'fallback', '3')).state, 'reserved');
    const project = 'thumbmaster:{daily}:project';
    assert.equal(await command(socket, 'HGET', project, 'count'), '3');
    const day = Math.floor(Number((await command(socket, 'TIME'))[0]) / 86400);
    assert.equal(await command(socket, 'EXPIRETIME', project), (day + 1) * 86400);
    // Persist yesterday's state to exercise Redis TIME without changing the host clock.
    for (const key of await command(socket, 'KEYS', 'thumbmaster:*')) await command(socket, 'HSET', key, 'day', String(day - 1));
    const next = await reserve(winner);
    assert.equal(next.count, 1);
    assert.equal(await command(socket, 'HGET', project, 'count'), '1');
    assert.equal(next.resetTime, (day + 1) * 86400000);
  });
}
