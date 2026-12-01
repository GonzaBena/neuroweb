/**
 * API REST del panel de Agentes y su difusión por WebSocket.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';

import { isLoopback } from '../routes/agents-routes.mjs';
import { startServer } from '../index.mjs';

const post = (url, body, init = {}) =>
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...init
  });

/** Levanta un servidor efímero y lo cierra al terminar `fn`. */
async function withServer(fn) {
  const { server, wss, pollTimer } = await startServer(0, '127.0.0.1');
  const sockets = [];
  const base = `http://127.0.0.1:${server.address().port}`;
  const openViewer = (wsOptions = {}) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, wsOptions);
      const messages = [];
      ws.on('message', (raw) => messages.push(JSON.parse(raw)));
      ws.once('open', () => resolve({ ws, messages }));
      ws.once('error', reject);
      sockets.push(ws);
    });
  try {
    await fn({ base, openViewer });
  } finally {
    for (const ws of sockets) ws.terminate();
    clearInterval(pollTimer);
    wss.close();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

const waitFor = async (predicate, timeoutMs = 2000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const value = predicate();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('waitFor: tiempo agotado');
};

const hookEvent = (name, extra = {}) => ({
  session_id: 'a',
  cwd: '/x/Neuroweb',
  hook_event_name: name,
  pid: process.pid,
  ...extra
});

test('isLoopback', () => {
  for (const a of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.equal(isLoopback(a), true);
  for (const a of ['192.168.1.5', '::ffff:192.168.1.5', undefined]) assert.equal(isLoopback(a), false);
});

test('flujo HTTP: evento → lista → permiso → decisión', async () => {
  await withServer(async ({ base, openViewer }) => {
    const viewer = await openViewer();

    const evRes = await post(`${base}/api/agents/events`, hookEvent('SessionStart'));
    assert.equal(evRes.status, 204);

    const list = await (await fetch(`${base}/api/agents`)).json();
    assert.equal(list.agents[0].project, 'Neuroweb');

    const perm = post(`${base}/api/agents/permission`, hookEvent('PermissionRequest', { tool_name: 'Bash' }));
    const msg = await waitFor(() =>
      viewer.messages.find((m) => m.type === 'agents' && m.payload[0]?.pending?.kind === 'permission')
    );
    const { requestId } = msg.payload[0].pending;

    const decide = (body) => post(`${base}/api/agents/a/decision`, body);
    assert.equal((await decide({ behavior: 'x', requestId })).status, 400);
    assert.equal((await decide({ behavior: 'allow', requestId: 'otro' })).status, 409);
    assert.equal((await decide({ behavior: 'deny', requestId })).status, 200);
    assert.equal((await decide({ behavior: 'deny', requestId })).status, 409);
    assert.deepEqual(await (await perm).json(), { behavior: 'deny' });
  });
});

test('el WS manda la lista de agentes al conectarse', async () => {
  await withServer(async ({ base, openViewer }) => {
    await post(`${base}/api/agents/events`, hookEvent('SessionStart'));
    const viewer = await openViewer();
    const msg = await waitFor(() => viewer.messages.find((m) => m.type === 'agents'));
    assert.equal(msg.payload[0].id, 'a');
  });
});

test('permiso sin viewers responde null al instante', async () => {
  await withServer(async ({ base }) => {
    const t0 = Date.now();
    const res = await post(`${base}/api/agents/permission`, hookEvent('PermissionRequest'));
    assert.deepEqual(await res.json(), { behavior: null });
    assert.ok(Date.now() - t0 < 200);
  });
});

test('abortar el long-poll limpia el pendiente', async () => {
  await withServer(async ({ base, openViewer }) => {
    await openViewer();
    const ac = new AbortController();
    const perm = post(`${base}/api/agents/permission`, hookEvent('PermissionRequest'), { signal: ac.signal });
    await waitFor(async () => true);
    await new Promise((r) => setTimeout(r, 50));
    ac.abort();
    await perm.catch(() => {});
    await new Promise((r) => setTimeout(r, 50));
    const list = await (await fetch(`${base}/api/agents`)).json();
    assert.equal(list.agents[0].pending, null);
  });
});

test('una pestaña oculta no cuenta como viewer', async () => {
  await withServer(async ({ base, openViewer }) => {
    const viewer = await openViewer();
    viewer.ws.send(JSON.stringify({ type: 'visibility', visible: false }));
    await new Promise((r) => setTimeout(r, 50));
    const t0 = Date.now();
    const res = await post(`${base}/api/agents/permission`, hookEvent('PermissionRequest'));
    assert.deepEqual(await res.json(), { behavior: null });
    assert.ok(Date.now() - t0 < 200);
  });
});

test('un socket que no responde el latido se descarta', async () => {
  process.env.NEUROWEB_WS_HEARTBEAT_MS = '40';
  try {
    await withServer(async ({ base, openViewer }) => {
      await openViewer({ autoPong: false });
      const t0 = Date.now();
      const res = await post(`${base}/api/agents/permission`, hookEvent('PermissionRequest'));
      assert.deepEqual(await res.json(), { behavior: null });
      assert.ok(Date.now() - t0 < 1000, 'el pedido se libera al caer el socket zombi');
    });
  } finally {
    delete process.env.NEUROWEB_WS_HEARTBEAT_MS;
  }
});

test('contestar una pregunta desde el iPad devuelve updatedInput al hook', async () => {
  await withServer(async ({ base, openViewer }) => {
    const viewer = await openViewer();
    const input = { questions: [{ question: '¿Color?', header: 'Color', multiSelect: false,
      options: [{ label: 'Rojo', description: '' }, { label: 'Verde', description: '' }] }] };
    const perm = post(`${base}/api/agents/permission`, hookEvent('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: input }));
    const msg = await waitFor(() =>
      viewer.messages.find((m) => m.type === 'agents' && m.payload[0]?.pending?.kind === 'question')
    );
    const { requestId } = msg.payload[0].pending;
    const decide = (body) => post(`${base}/api/agents/a/decision`, body);
    assert.equal((await decide({ behavior: 'answer', requestId, answers: { '¿Color?': 'Azul' } })).status, 400);
    assert.equal((await decide({ behavior: 'answer', requestId: 'otro', answers: { '¿Color?': 'Verde' } })).status, 409);
    assert.equal((await decide({ behavior: 'answer', requestId, answers: { '¿Color?': 'Verde' } })).status, 200);
    assert.deepEqual(await (await perm).json(), {
      behavior: 'allow',
      updatedInput: { ...input, answers: { '¿Color?': 'Verde' } }
    });
  });
});

test('responder en la PC (defer) libera la pregunta con behavior null', async () => {
  await withServer(async ({ base, openViewer }) => {
    const viewer = await openViewer();
    const perm = post(`${base}/api/agents/permission`, hookEvent('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: { questions: [] } }));
    const msg = await waitFor(() => viewer.messages.find((m) => m.payload?.[0]?.pending?.requestId));
    const { requestId } = msg.payload[0].pending;
    assert.equal((await post(`${base}/api/agents/a/decision`, { behavior: 'defer', requestId })).status, 200);
    assert.deepEqual(await (await perm).json(), { behavior: null });
  });
});
