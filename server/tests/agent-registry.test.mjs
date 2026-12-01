/**
 * Registro en memoria de sesiones de Claude Code para el panel de Agentes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { AgentRegistry } from '../services/agent-registry.mjs';

const ev = (name, extra = {}) => ({
  session_id: 'a',
  cwd: '/home/u/Neuroweb',
  pid: 10,
  hook_event_name: name,
  ...extra
});

test('transiciones de estado', () => {
  const r = new AgentRegistry({ now: () => 1000, isAlive: () => true });
  r.ingest(ev('SessionStart'));
  assert.equal(r.list()[0].status, 'idle');
  assert.equal(r.list()[0].project, 'Neuroweb');
  assert.equal(r.list()[0].updatedAt, 1000);
  r.ingest(ev('UserPromptSubmit'));
  assert.equal(r.list()[0].status, 'thinking');
  r.ingest(ev('PreToolUse', { tool_name: 'Bash' }));
  assert.equal(r.list()[0].status, 'working');
  assert.equal(r.list()[0].lastTool, 'Bash');
  r.ingest(ev('PreToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions: [] } }));
  assert.equal(r.list()[0].status, 'needs');
  assert.equal(r.list()[0].pending.kind, 'question');
  r.ingest(ev('PostToolUse', { tool_name: 'AskUserQuestion' }));
  assert.equal(r.list()[0].status, 'working');
  assert.equal(r.list()[0].pending, null);
  r.ingest(ev('Stop'));
  assert.equal(r.list()[0].status, 'done');
  r.ingest(ev('SessionEnd'));
  assert.equal(r.list().length, 0);
});

test('Notification permission_prompt marca needs; idle_prompt no cambia', () => {
  const r = new AgentRegistry({ isAlive: () => true });
  r.ingest(ev('Stop'));
  r.ingest(ev('Notification', { notification_type: 'idle_prompt' }));
  assert.equal(r.list()[0].status, 'done');
  r.ingest(ev('Notification', { notification_type: 'permission_prompt' }));
  assert.equal(r.list()[0].status, 'needs');
});

test('requestPermission se resuelve con decide; la segunda decisión falla', async () => {
  const r = new AgentRegistry({ isAlive: () => true });
  const p = r.requestPermission(
    ev('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } }),
    { hasViewers: true }
  );
  assert.equal(r.list()[0].status, 'needs');
  assert.deepEqual(r.list()[0].pending, { kind: 'permission', tool: 'Bash', input: { command: 'ls' } });
  assert.equal(r.decide('a', 'allow'), true);
  assert.equal(r.decide('a', 'deny'), false);
  assert.equal(await p, 'allow');
  assert.equal(r.list()[0].pending, null);
  assert.equal(r.list()[0].status, 'working');
});

test('requestPermission: timeout, abort y sin viewers devuelven null', async () => {
  const r = new AgentRegistry({ permissionTimeoutMs: 20, isAlive: () => true });
  assert.equal(await r.requestPermission(ev('PermissionRequest'), { hasViewers: true }), null);
  assert.equal(r.list()[0].pending, null);

  const ac = new AbortController();
  const p = r.requestPermission(ev('PermissionRequest'), { hasViewers: true, signal: ac.signal });
  ac.abort();
  assert.equal(await p, null);
  assert.equal(r.list()[0].pending, null);

  assert.equal(await r.requestPermission(ev('PermissionRequest'), { hasViewers: false }), null);
  assert.equal(r.list()[0].status, 'working');
});

test('un evento nuevo de la sesión resuelve el permiso pendiente con null', async () => {
  const r = new AgentRegistry({ isAlive: () => true });
  const p = r.requestPermission(ev('PermissionRequest'), { hasViewers: true });
  r.ingest(ev('PostToolUse', { tool_name: 'Bash' }));
  assert.equal(await p, null);
  assert.equal(r.list()[0].pending, null);
});

test('prune borra sesiones con pid muerto y emite change', () => {
  let alive = true;
  const r = new AgentRegistry({ isAlive: () => alive });
  r.ingest(ev('SessionStart'));
  let changes = 0;
  r.addEventListener('change', () => changes++);
  alive = false;
  r.prune();
  assert.equal(r.list().length, 0);
  assert.equal(changes, 1);
});

test('list ordena por actividad más reciente', () => {
  let t = 0;
  const r = new AgentRegistry({ now: () => ++t, isAlive: () => true });
  r.ingest(ev('SessionStart', { session_id: 'viejo' }));
  r.ingest(ev('SessionStart', { session_id: 'nuevo' }));
  assert.deepEqual(r.list().map((a) => a.id), ['nuevo', 'viejo']);
});
