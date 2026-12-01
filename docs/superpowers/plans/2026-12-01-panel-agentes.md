# Panel de Agentes — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Página "Agentes" a la izquierda del Hero que muestra en vivo las sesiones de Claude Code de la PC, deja aprobar o denegar permisos desde el iPad y enfoca en la PC la terminal de un agente.

**Architecture:** Un hook de Claude Code (`hooks/neuroweb-agent-hook.mjs`) le manda cada evento por HTTP de loopback a Neuroweb. Un `AgentRegistry` en memoria arma el estado y lo difunde por el WebSocket que ya existe. `PermissionRequest` es un long-poll que se resuelve con la decisión del iPad. En el frontend, un drawer izquierdo (extraído del patrón del Centro de Control) muestra una grilla de tarjetas con sprites pixel-art.

**Tech Stack:** Node ESM + `ws` (sin dependencias nuevas), `node:test`, frontend vanilla con módulos ES y CSS con tokens, `hyprctl`.

**Spec:** `docs/superpowers/specs/2026-12-01-panel-agentes-design.md`

## Global Constraints

- Sin dependencias npm nuevas.
- El dispositivo objetivo es iPad Safari (WebKit). Los gestos y el scroll-snap se prueban ahí, no solo en Chromium.
- Si el hook no llega a Neuroweb, sale con código 0, sin stdout y en **< 1 s** (timeout HTTP de 500 ms).
- El long-poll de permisos dura **120 s** por defecto (`NEUROWEB_PERMISSION_TIMEOUT_MS`). El `timeout` del hook en `settings.json` es **130** (segundos).
- `POST /api/agents/events` y `POST /api/agents/permission` solo aceptan `remoteAddress` loopback (`127.0.0.1`, `::1`, `::ffff:127.0.0.1`). El resto recibe 403.
- Color de aviso: `--accent-lime` / `--accent-lime-glow`. Sin toast ni sonido para "te necesita".
- Con `prefers-reduced-motion: reduce` o `body[data-motion-paused]`: sin animaciones, brillo fijo.
- No tocar los cambios sin commitear de `public/js/components/button-grid.js` y `public/styles/button-grid.css`. Commitear siempre con rutas explícitas.
- Textos de UI en español rioplatense. Estados: `idle`→"inactivo", `thinking`→"pensando", `working`→"trabajando", `needs`→"te necesita", `done`→"listo".

## Review Focus

1. **Ningún iPad conectado cuando llega un permiso:** el long-poll responde enseguida `{ behavior: null }` y la terminal muestra su diálogo sin esperar 120 s. Esto es decisión mía, para que no se trabe el uso normal en la PC. Test en Task 3.
2. **El hook muere a mitad del long-poll** (Ctrl+C en Claude o el proceso termina): se cancela el pendiente y la tarjeta deja de estar roja. Test en Task 3 (abortar el fetch).
3. **Doble respuesta desde dos iPads:** la primera gana y la segunda recibe 409. Test en Task 2.
4. **`settings.json` con hooks propios del usuario:** instalar y desinstalar dos veces no duplica ni borra entradas ajenas. Test en Task 1.
5. **El swipe del drawer izquierdo en Safari** no debe romper el cierre por mitades del Centro de Control. Los tests puros de `drawerOpenness` y `settleAction` cubren los dos lados (Task 5). La verificación final es manual en iPad (Task 9).

---

### Task 1: Hook de Claude Code e instalador

**Files:**
- Create: `hooks/neuroweb-agent-hook.mjs`
- Create: `hooks/proc.mjs`
- Create: `scripts/agent-hooks.mjs`
- Modify: `package.json` (scripts `hooks:install`, `hooks:uninstall`)
- Test: `server/tests/agent-hooks.test.mjs`

**Interfaces:**
- Produces (hook → servidor):
  - `POST /api/agents/events` body `{ session_id, cwd, hook_event_name, tool_name?, tool_input?, notification_type?, pid }`
  - `POST /api/agents/permission` con el mismo body. Responde `{ behavior: 'allow'|'deny'|null }`.
- Produces (`scripts/agent-hooks.mjs`, exports):
  - `HOOK_EVENTS = ['SessionStart','UserPromptSubmit','PreToolUse','PostToolUse','Notification','PermissionRequest','Stop','SessionEnd']`
  - `addHooks(settings: object, command: string) -> object` (sin mutar; idempotente)
  - `removeHooks(settings: object) -> object` (quita solo las entradas cuyo `command` incluye `neuroweb-agent-hook.mjs`; borra arrays y `hooks` si quedan vacíos)
- Produces (`hooks/proc.mjs`):
  - `readParentPid(pid) -> number|null`: 4.º campo de `/proc/<pid>/stat` después del `)` final
  - `readComm(pid) -> string|null`: `/proc/<pid>/comm` sin el salto de línea
  - `findClaudePid(startPid, { getParent = readParentPid, getComm = readComm } = {}) -> number`: sube desde `startPid` (como máximo 8 saltos) hasta el primer proceso con `comm === 'claude'`. Si no lo encuentra, devuelve `startPid`. **Por qué:** Claude Code puede lanzar el hook vía `sh -c`, y ese shell muere enseguida. Si se reportara su pid, `prune()` borraría la sesión.
- Produces (hook, exports para test): `buildPermissionOutput(behavior: 'allow'|'deny') -> object` y `main({ stdin, fetchImpl, baseUrl, ppid }) -> Promise<string>` (devuelve lo que imprime; `''` si nada).

- [ ] **Step 1: Write the failing tests**

```js
test('addHooks agrega los 8 eventos una sola vez y respeta hooks ajenos', () => {
  const mine = { type: 'command', command: 'echo propio' };
  const base = { theme: 'dark', hooks: { Stop: [{ hooks: [mine] }] } };
  const cmd = 'node /x/hooks/neuroweb-agent-hook.mjs';
  const once = addHooks(base, cmd);
  const twice = addHooks(once, cmd);
  assert.deepEqual(twice, once);
  assert.equal(once.theme, 'dark');
  assert.ok(once.hooks.Stop.some((g) => g.hooks.includes(mine)));
  for (const ev of HOOK_EVENTS) {
    const ours = once.hooks[ev].flatMap((g) => g.hooks).filter((h) => h.command === cmd);
    assert.equal(ours.length, 1, ev);
  }
  const perm = once.hooks.PermissionRequest.find((g) => g.hooks.some((h) => h.command === cmd));
  assert.equal(perm.matcher, '*');
  assert.equal(perm.hooks[0].timeout, 130);
});

test('removeHooks deja solo lo ajeno', () => {
  const mine = { type: 'command', command: 'echo propio' };
  const base = { hooks: { Stop: [{ hooks: [mine] }] } };
  const cleaned = removeHooks(addHooks(base, 'node /x/hooks/neuroweb-agent-hook.mjs'));
  assert.deepEqual(cleaned, base);
  assert.deepEqual(removeHooks(addHooks({}, 'node /x/hooks/neuroweb-agent-hook.mjs')), {});
});

test('buildPermissionOutput arma el JSON de decisión de Claude Code', () => {
  assert.deepEqual(buildPermissionOutput('allow'),
    { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  assert.equal(buildPermissionOutput('deny').hookSpecificOutput.decision.behavior, 'deny');
  assert.ok(buildPermissionOutput('deny').hookSpecificOutput.decision.message);
});

test('findClaudePid salta el shell intermedio', () => {
  const parents = { 50: 40, 40: 30, 30: 1 };
  const comms = { 50: 'sh', 40: 'claude', 30: 'zsh' };
  assert.equal(findClaudePid(50, { getParent: (p) => parents[p] ?? null, getComm: (p) => comms[p] ?? null }), 40);
  assert.equal(findClaudePid(30, { getParent: (p) => parents[p] ?? null, getComm: (p) => comms[p] ?? null }), 30);
});

test('readParentPid del propio proceso', () => {
  assert.equal(readParentPid(process.pid), process.ppid);
});

test('hook con servidor caído sale en menos de 1 s sin imprimir nada', async () => {
  const t0 = Date.now();
  const out = await main({
    stdin: JSON.stringify({ session_id: 's', cwd: '/p', hook_event_name: 'PermissionRequest' }),
    baseUrl: 'http://127.0.0.1:9', ppid: 123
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
  const out = await main({ stdin: JSON.stringify({ session_id: 's', cwd: '/p', hook_event_name: 'PermissionRequest' }),
    fetchImpl, baseUrl: 'http://x', ppid: 123 });
  assert.deepEqual(JSON.parse(out), buildPermissionOutput('allow'));
});

test('hook PermissionRequest con behavior null no imprime nada', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ behavior: null }));
  const out = await main({ stdin: JSON.stringify({ session_id: 's', cwd: '/p', hook_event_name: 'PermissionRequest' }),
    fetchImpl, baseUrl: 'http://x', ppid: 1 });
  assert.equal(out, '');
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test server/tests/agent-hooks.test.mjs`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement**

- **Hook:** `pid` = `findClaudePid(process.ppid)` (en `main` se inyecta como `ppid` en los tests y se usa tal cual). Lee todo stdin y elige el endpoint según `hook_event_name`. El timeout es `AbortSignal.timeout(500)` para eventos y `AbortSignal.timeout(125_000)` para permisos, pero el *connect* tiene que fallar rápido: el `ECONNREFUSED` ya es inmediato. `baseUrl` sale de `NEUROWEB_URL` (por defecto `http://127.0.0.1:3434`). Todo error da `''`. El mensaje de deny es `"Denegado desde Neuroweb"`. Solo se ejecuta como script si `import.meta.url === file://argv[1]`: escribe el resultado en stdout y hace `process.exit(0)`.
- **Instalador:** el comando es `node <ruta absoluta>/hooks/neuroweb-agent-hook.mjs`. Cada evento lleva un grupo `{ hooks:[{type:'command', command, timeout}] }`. `PreToolUse`, `PostToolUse` y `PermissionRequest` llevan `matcher: '*'`. El timeout es 130 para `PermissionRequest` y 5 para el resto. La CLI `node scripts/agent-hooks.mjs install|uninstall` lee `~/.claude/settings.json`, escribe un backup `settings.json.neuroweb.bak` y guarda con 2 espacios.
- Antes de cerrar, confirmar el formato de salida de `PermissionRequest` contra https://code.claude.com/docs/en/hooks. Si difiere, se ajustan `buildPermissionOutput` y su test.

- [ ] **Step 4: Run tests**

Run: `node --test server/tests/agent-hooks.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add hooks/neuroweb-agent-hook.mjs hooks/proc.mjs scripts/agent-hooks.mjs server/tests/agent-hooks.test.mjs package.json
git commit -m "Agentes: hook de Claude Code e instalador"
```

---

### Task 2: AgentRegistry

**Files:**
- Create: `server/services/agent-registry.mjs`
- Test: `server/tests/agent-registry.test.mjs`

**Interfaces:**
- Produces: `class AgentRegistry extends EventTarget`
  - `constructor({ permissionTimeoutMs = 120_000, isAlive = (pid) => boolean, now = Date.now })`
  - `ingest(event) -> void`: aplica un evento del hook y dispara `'change'`.
  - `requestPermission(event, { signal, hasViewers }) -> Promise<'allow'|'deny'|null>`
  - `decide(id, behavior) -> boolean`: `false` si no hay pendiente (la ruta lo traduce a 409).
  - `prune() -> void`: borra las sesiones con `pid` muerto.
  - `list() -> AgentView[]`, ordenada por `updatedAt` descendente.
  - `AgentView = { id, project, cwd, pid, status: 'idle'|'thinking'|'working'|'needs'|'done', lastTool: string|null, pending: null|{ kind:'permission'|'question', tool, input }, updatedAt }`
  - `project = path.basename(cwd)`.

- [ ] **Step 1: Write the failing tests**

```js
const ev = (name, extra = {}) => ({ session_id: 'a', cwd: '/home/u/Neuroweb', pid: 10, hook_event_name: name, ...extra });

test('transiciones de estado', () => {
  const r = new AgentRegistry({ now: () => 1000, isAlive: () => true });
  r.ingest(ev('SessionStart'));            assert.equal(r.list()[0].status, 'idle');
  assert.equal(r.list()[0].project, 'Neuroweb');
  r.ingest(ev('UserPromptSubmit'));        assert.equal(r.list()[0].status, 'thinking');
  r.ingest(ev('PreToolUse', { tool_name: 'Bash' }));
  assert.equal(r.list()[0].status, 'working'); assert.equal(r.list()[0].lastTool, 'Bash');
  r.ingest(ev('PreToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions: [] } }));
  assert.equal(r.list()[0].status, 'needs'); assert.equal(r.list()[0].pending.kind, 'question');
  r.ingest(ev('PostToolUse', { tool_name: 'AskUserQuestion' }));
  assert.equal(r.list()[0].status, 'working'); assert.equal(r.list()[0].pending, null);
  r.ingest(ev('Stop'));                    assert.equal(r.list()[0].status, 'done');
  r.ingest(ev('SessionEnd'));              assert.equal(r.list().length, 0);
});

test('Notification permission_prompt marca needs; idle_prompt no cambia', () => {
  const r = new AgentRegistry({ isAlive: () => true });
  r.ingest(ev('Stop'));
  r.ingest(ev('Notification', { notification_type: 'idle_prompt' }));       assert.equal(r.list()[0].status, 'done');
  r.ingest(ev('Notification', { notification_type: 'permission_prompt' })); assert.equal(r.list()[0].status, 'needs');
});

test('requestPermission se resuelve con decide; la segunda decisión falla', async () => {
  const r = new AgentRegistry({ isAlive: () => true });
  const p = r.requestPermission(ev('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } }), { hasViewers: true });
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
  assert.equal(await r.requestPermission(ev('PermissionRequest'), { hasViewers: false }), null);
  assert.equal(r.list()[0].status, 'working');
});

test('prune borra sesiones con pid muerto y emite change', () => {
  let alive = true;
  const r = new AgentRegistry({ isAlive: () => alive });
  r.ingest(ev('SessionStart'));
  let changes = 0; r.addEventListener('change', () => changes++);
  alive = false; r.prune();
  assert.equal(r.list().length, 0); assert.equal(changes, 1);
});
```

- [ ] **Step 2: Run to verify it fails** — `node --test server/tests/agent-registry.test.mjs`, que falla porque no existe el módulo.
- [ ] **Step 3: Implement** — `Map` por `session_id` más un `Map` de resolvers pendientes. Cualquier evento de la sesión con un pendiente de tipo permiso resuelve `null` y lo limpia (se respondió en la terminal). Al terminar el pendiente, el estado vuelve a `working`. El `isAlive` por defecto es `process.kill(pid, 0)` en un `try`.
- [ ] **Step 4: Run tests** — PASS.
- [ ] **Step 5: Commit** — `git add server/services/agent-registry.mjs server/tests/agent-registry.test.mjs && git commit -m "Agentes: registro de sesiones en memoria"`

---

### Task 3: Rutas de agentes y conexión con el servidor

**Files:**
- Create: `server/routes/agents-routes.mjs`
- Modify: `server/routes/api-router.mjs` (despachar `handleAgentsRoutes` antes del 404)
- Modify: `server/index.mjs` (crear el registry, exponer `agentRegistry` y `hasViewers: () => clients.size > 0` en `context`, mandar `{type:'agents', payload}` en cada `change` y al conectarse un WS, `setInterval(prune, 30_000).unref()`, cerrar el intervalo junto con `pollTimer`)
- Test: `server/tests/agents-routes.test.mjs`

**Interfaces:**
- Consumes: `AgentRegistry` (Task 2) y `focusAgentWindow(pid)` (Task 4). Esta task deja la ruta `focus` llamando a `context.focusAgentWindow`, que la Task 4 conecta. Hasta entonces devuelve 501.
- Produces (HTTP):
  - `GET /api/agents` → `{ agents: AgentView[] }`
  - `POST /api/agents/events` (loopback) → `204`
  - `POST /api/agents/permission` (loopback) → `{ behavior }`. Se cancela con `req.on('close')` si el socket se cierra antes de responder.
  - `POST /api/agents/:id/decision` `{ behavior:'allow'|'deny' }` → `200 {ok:true}` / `400` / `409`
  - `POST /api/agents/:id/focus` → `200 {ok:true}` / `404`
- Produces (WS): `{ type: 'agents', payload: AgentView[] }`
- Produces (export para tests): `isLoopback(address: string) -> boolean`

- [ ] **Step 1: Write the failing tests** (con `startServer(0, '127.0.0.1')`, igual que `neuroweb.test.mjs`)

```js
test('isLoopback', () => {
  for (const a of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.equal(isLoopback(a), true);
  for (const a of ['192.168.1.5', '::ffff:192.168.1.5', undefined]) assert.equal(isLoopback(a), false);
});

test('flujo HTTP: evento → lista → permiso → decisión', async () => {
  // startServer, base = http://127.0.0.1:port; abrir un WebSocket a /ws para que haya viewers
  // 1. POST /api/agents/events {session_id:'a', cwd:'/x/Neuroweb', hook_event_name:'SessionStart', pid: process.pid} → 204
  // 2. GET /api/agents → agents[0].project === 'Neuroweb'
  // 3. const perm = fetch POST /api/agents/permission {...hook_event_name:'PermissionRequest', tool_name:'Bash'}
  // 4. esperar un mensaje WS {type:'agents'} con payload[0].status === 'needs'
  // 5. POST /api/agents/a/decision {behavior:'deny'} → 200;  repetir → 409;  {behavior:'x'} → 400
  // 6. (await perm).json() → {behavior:'deny'}
});

test('permiso sin viewers responde null al instante', async () => {
  // sin WS abierto: POST /api/agents/permission → {behavior:null} en < 200 ms
});

test('abortar el long-poll limpia el pendiente', async () => {
  // con WS abierto: fetch permission con AbortController, abort a los 50 ms,
  // luego GET /api/agents → agents[0].pending === null
});
```

- [ ] **Step 2: Run to verify it fails** — `node --test server/tests/agents-routes.test.mjs`
- [ ] **Step 3: Implement** con `readJsonBody` y `sendJson` de `http-helpers.mjs`, y el patrón `return true` de `system-routes.mjs`. Desde fuera de loopback, eventos y permiso devuelven 403 `{error:'Solo local'}`.
- [ ] **Step 4: Run** `pnpm test` — todo PASS (incluye los tests viejos).
- [ ] **Step 5: Commit** — `git add server/routes/agents-routes.mjs server/routes/api-router.mjs server/index.mjs server/tests/agents-routes.test.mjs && git commit -m "Agentes: API REST y difusión por WebSocket"`

---

### Task 4: Enfocar la terminal en Hyprland

**Files:**
- Create: `server/services/agent-window.mjs`
- Modify: `server/index.mjs` (`context.focusAgentWindow = (pid) => focusAgentWindow(pid)`)
- Test: `server/tests/agent-window.test.mjs`

**Interfaces:**
- Produces:
  - `findWindowAddress(pid: number, clients: {pid:number,address:string}[], getParent: (pid)=>number|null) -> string|null`: sube por los ancestros (como máximo 32 saltos, corta en `pid <= 1`) y devuelve el `address` del primer cliente cuyo `pid` coincide.
  - (usa `readParentPid` de `hooks/proc.mjs`, Task 1)
  - `focusAgentWindow(pid) -> Promise<boolean>`: ejecuta `hyprctl clients -j`, `findWindowAddress` y `hyprctl dispatch focuswindow address:<addr>` con `execFile`.

- [ ] **Step 1: Failing tests**

```js
test('findWindowAddress sube por los ancestros hasta la ventana', () => {
  const parents = { 300: 200, 200: 100, 100: 1 };
  const clients = [{ pid: 999, address: '0xa' }, { pid: 100, address: '0xkitty' }];
  assert.equal(findWindowAddress(300, clients, (p) => parents[p] ?? null), '0xkitty');
  assert.equal(findWindowAddress(300, [{ pid: 5, address: '0xz' }], (p) => parents[p] ?? null), null);
  assert.equal(findWindowAddress(7, clients, () => 7), null); // ciclo: no se cuelga
});
```

- [ ] **Step 2–4:** fallar, implementar, pasar (`node --test server/tests/agent-window.test.mjs`).
- [ ] **Step 5: Commit** — `git add server/services/agent-window.mjs server/index.mjs server/tests/agent-window.test.mjs && git commit -m "Agentes: enfocar la terminal del agente con hyprctl"`

---

### Task 5: Drawer genérico y página de Agentes a la izquierda

Se extrae la lógica del Centro de Control a una clase reutilizable con lado configurable, **sin cambiar su comportamiento**, y se usa para el nuevo drawer izquierdo.

**Files:**
- Create: `public/js/core/slide-drawer.js`
- Modify: `public/js/core/gestures.js` (la lógica de drawer de `openControlCenter`, `closeControlCenter` y `#setupControlCenterDrawer` pasa a `SlideDrawer`; `GestureNavigator` recibe `ccDrawer` y `agentsDrawer` ya construidos. En el Hero: `dx > 0 && passes` → `agentsDrawer.open()`. Teclado: `ArrowRight` en el Hero abre Agentes)
- Modify: `public/js/main.js` (construir los dos `SlideDrawer`)
- Modify: `public/index.html` (`<dialog class="cc-drawer agents-drawer" id="agents-drawer">` con `.cc-scroller#agents-scroller`, con el **sheet primero y `.cc-snap-closed` después**. Header `.cc-header` con `#agents-close-btn` (chevron izquierdo) y el título "Agentes". Más `<button class="edge-hint edge-hint--left icon-start" id="open-agents-btn">Agentes</button>` en el Hero)
- Modify: `public/styles/gestures.css` (variante `.agents-drawer`: el sheet usa `scroll-snap-align: start` y el snap cerrado usa `end` con `scroll-initial-target: nearest`), `public/styles/heroes.css` (`.edge-hint--left`, espejo de `--right` con `--icon-chevron-right`)
- Test: `server/tests/slide-drawer.test.mjs`

**Interfaces:**
- Produces:
  - `drawerOpenness(scrollLeft: number, max: number, side: 'right'|'left') -> number` (px visibles del sheet: `right` → `scrollLeft`, `left` → `max - scrollLeft`)
  - `settleAction(openness: number, max: number) -> 'close'|'open'|'complete'` (`<= 2` → close, `>= max-2` → open, `< max/2` → close, si no → complete). Son exactamente los umbrales de hoy.
  - `class SlideDrawer { constructor({ drawer, scroller, sheet, openBtn, closeBtn, side }); open(): Promise<void>; close(): void; get isOpen(): boolean }`. `side='left'` abre con `scrollTo({left:0})` y cierra con `scrollTo({left:max})`. El swipe de cierre sobre el sheet se invierte (izquierda cierra).

- [ ] **Step 1: Failing tests**

```js
test('drawerOpenness espeja según el lado', () => {
  assert.equal(drawerOpenness(300, 1000, 'right'), 300);
  assert.equal(drawerOpenness(300, 1000, 'left'), 700);
});
test('settleAction conserva los umbrales del Centro de Control', () => {
  assert.equal(settleAction(1, 1000), 'close');
  assert.equal(settleAction(999, 1000), 'open');
  assert.equal(settleAction(400, 1000), 'close');
  assert.equal(settleAction(600, 1000), 'complete');
});
```

- [ ] **Step 2–4:** fallar, implementar, pasar (`node --test server/tests/slide-drawer.test.mjs`). Todos los comentarios de Safari de `gestures.js` se mudan junto con la lógica.
- [ ] **Step 5: Verificación manual en Chromium** (`pnpm dev`): el Centro de Control abre y cierra igual que antes (botón, swipe, Esc). El drawer de Agentes abre deslizando hacia la derecha en el Hero y con el botón "Agentes", y cierra con el chevron, con swipe a la izquierda y con Esc.
- [ ] **Step 6: Commit** — `git add public/js/core/slide-drawer.js public/js/core/gestures.js public/js/main.js public/index.html public/styles/gestures.css public/styles/heroes.css server/tests/slide-drawer.test.mjs && git commit -m "Agentes: drawer izquierdo reutilizando el patrón del Centro de Control"`

---

### Task 6: Grilla de tarjetas y sprites

**Files:**
- Create: `public/js/components/agents-panel.js`, `public/js/components/agent-sprite.js`, `public/js/core/agent-format.js`, `public/styles/agents.css`
- Modify: `public/js/core/store.js` (`this.agents = []`, `setAgents(list)` → evento `'agents-change'`), `public/js/core/api-client.js` (en `connect()` cargar `GET /api/agents`, manejar el mensaje WS `type:'agents'`, y agregar `decideAgent(id, behavior)` y `focusAgent(id)`), `public/js/main.js`, `public/index.html` (`<link>` a `agents.css` y el contenedor `#agents-content` dentro del sheet), `public/js/heroes/hero-manager.js` (`setPaused` además hace `document.body.toggleAttribute('data-motion-paused', paused)`)
- Test: `server/tests/agent-format.test.mjs`

**Interfaces:**
- Produces (`agent-format.js`):
  - `formatAgo(ms: number) -> string`: `< 60 s` → `'ahora'`, `< 1 h` → `'3 min'`, `< 1 d` → `'2 h'`, si no → `'3 d'`
  - `statusLabel(status) -> string` (los textos de Global Constraints)
  - `projectHue(name: string) -> number` en `[0, 360)`, estable (hash FNV-1a mod 360)
  - `summarize(agents) -> { active: number, total: number }` (`active` = `thinking|working|needs`)
- Produces (`agent-sprite.js`): `renderAgentSprite(hue: number) -> SVGElement`, un bicho propio de 9×8 celdas con ojos como los de la Mascota (rectángulos `shape-rendering="crispEdges"`, cuerpo `hsl(hue 80% 60%)`).
- Produces (`agents-panel.js`): `class AgentsPanel { constructor({ store, api, container, onPermission }); init() }`. Cada tarjeta es un `<button class="agent-card" data-status="…" data-agent-id="…">`. Al tocarla: si `pending?.kind === 'permission'` llama a `onPermission(agent)`, y si no, a `api.focusAgent(id)`. Si falla, muestra un toast "No encontré la ventana de ese agente".

- [ ] **Step 1: Failing tests**

```js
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
  assert.deepEqual(summarize([{ status: 'working' }, { status: 'needs' }, { status: 'done' }]), { active: 2, total: 3 });
});
test('statusLabel', () => assert.equal(statusLabel('needs'), 'te necesita'));
```

- [ ] **Step 2–4:** fallar, implementar, pasar (`node --test server/tests/agent-format.test.mjs`).
- [ ] **Step 5: Implement UI**: encabezado `agentes · {active} trabajando · {total} en total`. Grilla `repeat(auto-fill, minmax(170px, 1fr))` con tarjetas estilo pad (`--surface-pad`, radios de la Botonera). `data-status="needs"` → borde y fondo `--accent-red` con pulso. "Hace cuánto" se refresca con `setInterval` cada 30 s solo mientras el drawer está abierto. Estado vacío: "Ningún agente activo. Abrí Claude Code en una terminal." Las animaciones del sprite van por estado y se desactivan con `prefers-reduced-motion` o `body[data-motion-paused]`.
- [ ] **Step 6: Verificación manual**: con `curl -X POST localhost:3434/api/agents/events -d '{"session_id":"t","cwd":"/tmp/Demo","hook_event_name":"UserPromptSubmit","pid":1}'` aparece una tarjeta "Demo · pensando" sin recargar.
- [ ] **Step 7: Commit** con las rutas explícitas de esta task: `"Agentes: grilla de tarjetas con sprites pixel-art"`.

---

### Task 7: Hoja de permiso

**Files:**
- Create: `public/js/components/permission-sheet.js`
- Modify: `public/index.html` (`<dialog class="app-dialog" id="permission-dialog">`, con la estructura `dialog-card` / `dialog-header` / `dialog-footer` de `modal.css`), `public/js/core/agent-format.js` (`describeToolInput`), `public/js/main.js`
- Test: `server/tests/agent-format.test.mjs` (agregar)

**Interfaces:**
- Produces: `describeToolInput(tool: string, input: object) -> string`. `Bash` → `input.command`. `Edit`/`Write`/`Read` → `input.file_path`. `WebFetch` → `input.url`. Cualquier otro → `JSON.stringify(input)`. Todo se recorta a 400 caracteres con `…`.
- Produces: `class PermissionSheet { constructor({ dialog, api, store, toast }); show(agent) }`. Botones **Denegar** (`btn-secondary`) y **Permitir** (`btn-primary`). Si llega un `agents-change` donde ese agente ya no tiene `pending`, la hoja se cierra sola. Un 409 cierra la hoja y muestra el toast "Ya se respondió".

- [ ] **Step 1: Failing test**

```js
test('describeToolInput', () => {
  assert.equal(describeToolInput('Bash', { command: 'npm test' }), 'npm test');
  assert.equal(describeToolInput('Edit', { file_path: '/a/b.js', old_string: 'x' }), '/a/b.js');
  assert.equal(describeToolInput('Foo', { a: 1 }), '{"a":1}');
  assert.equal(describeToolInput('Bash', { command: 'x'.repeat(500) }).length, 401);
});
```

- [ ] **Step 2–4:** fallar, implementar, pasar.
- [ ] **Step 5: Verificación manual** con el hook real: `node hooks/neuroweb-agent-hook.mjs <<< '{"session_id":"t","cwd":"/tmp/Demo","hook_event_name":"PermissionRequest","tool_name":"Bash","tool_input":{"command":"ls"}}'`, con el navegador abierto. La tarjeta se pone roja, al tocarla se abre la hoja y "Permitir" hace que el comando imprima el JSON con `allow`.
- [ ] **Step 6: Commit** — `"Agentes: responder permisos desde el iPad"`

---

### Task 8: Aviso suave en lima

**Files:**
- Modify: `public/js/components/agents-panel.js` (en cada `agents-change`, `document.body.toggleAttribute('data-agents-attention', agents.some(a => a.status === 'needs'))`)
- Modify: `public/styles/agents.css`

**Interfaces:**
- Consumes: `store.agents` (Task 6).

- [ ] **Step 1: Implement CSS**: `body[data-agents-attention] :is(#open-agents-btn, #close-deck-btn, #cc-close-btn)` con `@keyframes agents-breathe`: color `--accent-lime`, borde `--border-lime` y `box-shadow: 0 0 0 0 → 0 0 18px 2px var(--accent-lime-glow)`, en un ciclo de 2.4 s `ease-in-out infinite`. `#open-agents-btn` además sube a `opacity: 1`. Con `@media (prefers-reduced-motion: reduce)` o `body[data-motion-paused]`: sin animación, con el brillo en su punto máximo fijo.
- [ ] **Step 2: Verificación manual**: con un permiso pendiente (el curl de la Task 7), respira el chevron "Agentes" en el Hero, la ▼ en la Botonera y el ‹ en el Centro de Control. Al responder, se apaga en las tres.
- [ ] **Step 3: Commit** — `"Agentes: aviso suave en lima cuando un agente te necesita"`

---

### Task 9: Instalación real y prueba en iPad

- [ ] **Step 1:** `pnpm test`: todo PASS.
- [ ] **Step 2:** `pnpm hooks:install` y revisar el diff de `~/.claude/settings.json` contra el backup. Solo tienen que aparecer las entradas de Neuroweb.
- [ ] **Step 3:** `pnpm restart` y abrir Neuroweb en Safari del iPad.
- [ ] **Step 4:** en una terminal kitty nueva, abrir `claude` en un proyecto y pedirle algo que requiera permiso de Bash. Comprobar: tarjeta roja, aviso lima en las tres pantallas, Permitir → sigue, Denegar → Claude recibe la negativa.
- [ ] **Step 5:** tocar una tarjeta en estado "listo": la ventana kitty de ese agente pasa al frente en la PC.
- [ ] **Step 6:** apagar Neuroweb (`pnpm stop`) y comprobar que Claude Code funciona normal, con el diálogo de permiso en la terminal y sin demora visible.
- [ ] **Step 7:** con Neuroweb encendido y sin el iPad conectado: el permiso aparece en la terminal al instante (Review Focus 1).
- [ ] **Step 8:** en el iPad, abrir y cerrar varias veces los dos drawers con swipes rápidos y lentos. Ninguno queda trabado a mitad de camino.
