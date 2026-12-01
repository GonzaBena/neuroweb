/**
 * Hook de Claude Code para el panel de Agentes y su instalador en ~/.claude/settings.json.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { HOOK_EVENTS, addHooks, removeHooks } from '../../scripts/agent-hooks.mjs';
import { buildPermissionOutput, main } from '../../hooks/neuroweb-agent-hook.mjs';
import { findClaudePid, readParentPid } from '../../hooks/proc.mjs';

const CMD = 'node /x/hooks/neuroweb-agent-hook.mjs';

test('addHooks agrega los 8 eventos una sola vez y respeta hooks ajenos', () => {
  const mine = { type: 'command', command: 'echo propio' };
  const base = { theme: 'dark', hooks: { Stop: [{ hooks: [mine] }] } };
  const once = addHooks(base, CMD);
  const twice = addHooks(once, CMD);
  assert.deepEqual(twice, once);
  assert.equal(once.theme, 'dark');
  assert.ok(once.hooks.Stop.some((g) => g.hooks.some((h) => h.command === mine.command)));
  for (const ev of HOOK_EVENTS) {
    const ours = once.hooks[ev].flatMap((g) => g.hooks).filter((h) => h.command === CMD);
    assert.equal(ours.length, 1, ev);
  }
  const perm = once.hooks.PermissionRequest.find((g) => g.hooks.some((h) => h.command === CMD));
  assert.equal(perm.matcher, '*');
  assert.equal(perm.hooks[0].timeout, 130);
  // No muta la entrada
  assert.equal(base.hooks.Stop.length, 1);
});

test('removeHooks deja solo lo ajeno', () => {
  const mine = { type: 'command', command: 'echo propio' };
  const base = { hooks: { Stop: [{ hooks: [mine] }] } };
  const cleaned = removeHooks(addHooks(base, CMD));
  assert.deepEqual(cleaned, base);
  assert.deepEqual(removeHooks(addHooks({}, CMD)), {});
});

test('buildPermissionOutput arma el JSON de decisión de Claude Code', () => {
  assert.deepEqual(buildPermissionOutput('allow'), {
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } }
  });
  assert.equal(buildPermissionOutput('deny').hookSpecificOutput.decision.behavior, 'deny');
  assert.ok(buildPermissionOutput('deny').hookSpecificOutput.decision.message);
});

test('findClaudePid salta el shell intermedio', () => {
  const parents = { 50: 40, 40: 30, 30: 1 };
  const comms = { 50: 'sh', 40: 'claude', 30: 'zsh' };
  const deps = { getParent: (p) => parents[p] ?? null, getComm: (p) => comms[p] ?? null };
  assert.equal(findClaudePid(50, deps), 40);
  assert.equal(findClaudePid(30, deps), 30);
});

test('readParentPid del propio proceso', () => {
  assert.equal(readParentPid(process.pid), process.ppid);
});

test('hook con servidor caído sale en menos de 1 s sin imprimir nada', async () => {
  const t0 = Date.now();
  const out = await main({
    stdin: JSON.stringify({ session_id: 's', cwd: '/p', hook_event_name: 'PermissionRequest' }),
    baseUrl: 'http://127.0.0.1:9',
    ppid: 123
  });
  assert.equal(out, '');
  assert.ok(Date.now() - t0 < 1000);
});

test('hook PermissionRequest imprime la decisión que devuelve el servidor', async () => {
  const fetchImpl = async (url, opts) => {
    assert.match(url, /\/api\/agents\/permission$/);
    assert.equal(JSON.parse(opts.body).pid, 123);
    return new Response(JSON.stringify({ behavior: 'allow' }));
  };
  const out = await main({
    stdin: JSON.stringify({ session_id: 's', cwd: '/p', hook_event_name: 'PermissionRequest' }),
    fetchImpl,
    baseUrl: 'http://x',
    ppid: 123
  });
  assert.deepEqual(JSON.parse(out), buildPermissionOutput('allow'));
});

test('hook PermissionRequest con behavior null no imprime nada', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ behavior: null }));
  const out = await main({
    stdin: JSON.stringify({ session_id: 's', cwd: '/p', hook_event_name: 'PermissionRequest' }),
    fetchImpl,
    baseUrl: 'http://x',
    ppid: 1
  });
  assert.equal(out, '');
});

test('hook de evento común postea a /events y no imprime nada', async () => {
  let posted = null;
  const fetchImpl = async (url, opts) => {
    posted = { url, body: JSON.parse(opts.body) };
    return new Response(null, { status: 204 });
  };
  const out = await main({
    stdin: JSON.stringify({ session_id: 's', cwd: '/p', hook_event_name: 'Stop' }),
    fetchImpl,
    baseUrl: 'http://x',
    ppid: 7
  });
  assert.equal(out, '');
  assert.match(posted.url, /\/api\/agents\/events$/);
  assert.equal(posted.body.pid, 7);
  assert.equal(posted.body.hook_event_name, 'Stop');
});

test('hook pasa updatedInput cuando el iPad contestó una pregunta', async () => {
  const updatedInput = { questions: [], answers: { '¿Color?': 'Verde' } };
  const fetchImpl = async () => new Response(JSON.stringify({ behavior: 'allow', updatedInput }));
  const out = await main({
    stdin: JSON.stringify({ session_id: 's', cwd: '/p', hook_event_name: 'PermissionRequest', tool_name: 'AskUserQuestion' }),
    fetchImpl,
    baseUrl: 'http://x',
    ppid: 1
  });
  assert.deepEqual(JSON.parse(out), buildPermissionOutput('allow', updatedInput));
  assert.deepEqual(JSON.parse(out).hookSpecificOutput.decision, { behavior: 'allow', updatedInput });
});
