/**
 * Formato de las tarjetas del panel de Agentes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { describeToolInput, formatAgo, shortToolName, projectHue, statusLabel, summarize } from '../../public/js/core/agent-format.js';

test('formatAgo', () => {
  assert.equal(formatAgo(5_000), 'ahora');
  assert.equal(formatAgo(3 * 60_000), '3 min');
  assert.equal(formatAgo(2 * 3_600_000), '2 h');
  assert.equal(formatAgo(3 * 86_400_000), '3 d');
});

test('projectHue es estable y está en rango', () => {
  assert.equal(projectHue('Neuroweb'), projectHue('Neuroweb'));
  assert.notEqual(projectHue('Neuroweb'), projectHue('DnSolo'));
  assert.ok(projectHue('x') >= 0 && projectHue('x') < 360);
});

test('summarize', () => {
  assert.deepEqual(
    summarize([{ status: 'working' }, { status: 'needs' }, { status: 'done' }]),
    { active: 2, total: 3 }
  );
});

test('statusLabel', () => {
  assert.equal(statusLabel('idle'), 'inactivo');
  assert.equal(statusLabel('thinking'), 'pensando');
  assert.equal(statusLabel('working'), 'trabajando');
  assert.equal(statusLabel('needs'), 'te necesita');
  assert.equal(statusLabel('done'), 'listo');
});

test('describeToolInput', () => {
  assert.equal(describeToolInput('Bash', { command: 'npm test' }), 'npm test');
  assert.equal(describeToolInput('Edit', { file_path: '/a/b.js', old_string: 'x' }), '/a/b.js');
  assert.equal(describeToolInput('WebFetch', { url: 'https://x.dev' }), 'https://x.dev');
  assert.equal(describeToolInput('Foo', { a: 1 }), '{"a":1}');
  assert.equal(describeToolInput('Bash', { command: 'x'.repeat(500) }).length, 401);
  assert.equal(describeToolInput('Bash', null), '');
});

test('shortToolName deja solo la herramienta de los nombres MCP', () => {
  assert.equal(shortToolName('mcp__plugin_playwright_playwright__browser_take_screenshot'), 'browser_take_screenshot');
  assert.equal(shortToolName('mcp__github__create_issue'), 'create_issue');
  assert.equal(shortToolName('Bash'), 'Bash');
  assert.equal(shortToolName(null), '');
});
