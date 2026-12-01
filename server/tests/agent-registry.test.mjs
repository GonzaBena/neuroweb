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
  const { requestId: _id, ...shown } = r.list()[0].pending;
  assert.deepEqual(shown, { kind: 'permission', tool: 'Bash', input: { command: 'ls' } });
  const { requestId } = r.list()[0].pending;
  assert.equal(r.decide('a', 'allow', requestId), true);
  assert.equal(r.decide('a', 'deny', requestId), false);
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
});

test('Stop resuelve el permiso pendiente con null', async () => {
  const r = new AgentRegistry({ isAlive: () => true });
  const p = r.requestPermission(ev('PermissionRequest'), { hasViewers: true });
  r.ingest(ev('Stop'));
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

test('decide exige el requestId del pedido que se mostró', async () => {
  const r = new AgentRegistry({ isAlive: () => true });
  const first = r.requestPermission(ev('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } }), { hasViewers: true });
  const shownId = r.list()[0].pending.requestId;
  assert.ok(shownId);
  const second = r.requestPermission(ev('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'rm -rf build' } }), { hasViewers: true });
  assert.equal(await first, null);
  assert.notEqual(r.list()[0].pending.requestId, shownId);
  assert.equal(r.decide('a', 'allow', shownId), false);
  assert.equal(r.decide('a', 'allow', r.list()[0].pending.requestId), true);
  assert.equal(await second, 'allow');
});

test('actividad paralela y Notification no cancelan el permiso pendiente', async () => {
  const r = new AgentRegistry({ isAlive: () => true });
  const p = r.requestPermission(ev('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } }), { hasViewers: true });
  r.ingest(ev('PreToolUse', { tool_name: 'Read', tool_input: { file_path: '/x' } }));
  r.ingest(ev('PostToolUse', { tool_name: 'Read', tool_input: { file_path: '/x' } }));
  r.ingest(ev('Notification', { notification_type: 'permission_prompt' }));
  assert.equal(r.list()[0].status, 'needs');
  assert.equal(r.list()[0].pending.kind, 'permission');
  r.ingest(ev('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } }));
  assert.equal(await p, null);
  assert.equal(r.list()[0].pending, null);
});

test('un permiso que pasa a la terminal deja la tarjeta en needs', async () => {
  const r = new AgentRegistry({ permissionTimeoutMs: 10, isAlive: () => true });
  assert.equal(await r.requestPermission(ev('PermissionRequest'), { hasViewers: true }), null);
  assert.equal(r.list()[0].status, 'needs');
  assert.equal(r.list()[0].pending, null);
  assert.equal(await r.requestPermission(ev('PermissionRequest'), { hasViewers: false }), null);
  assert.equal(r.list()[0].status, 'needs');
});

test('releaseAll libera todos los permisos pendientes hacia la terminal', async () => {
  const r = new AgentRegistry({ isAlive: () => true });
  const p1 = r.requestPermission(ev('PermissionRequest'), { hasViewers: true });
  const p2 = r.requestPermission(ev('PermissionRequest', { session_id: 'b' }), { hasViewers: true });
  r.releaseAll();
  assert.deepEqual(await Promise.all([p1, p2]), [null, null]);
  assert.ok(r.list().every((a) => a.status === 'needs' && a.pending === null));
});
