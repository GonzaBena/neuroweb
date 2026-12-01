# Panel de Agentes — Diseño

Fecha: 2026-12-01 · Estado: borrador para aprobación

## Intención

Ver de un vistazo, desde el iPad, todas las sesiones de Claude Code que corren en la PC, enterarse al
instante cuando una necesita algo y responder los pedidos de permiso sin ir a la compu. Si el agente
no pide nada, tocar su tarjeta pone al frente **en el monitor de la PC** la terminal donde corre.

Referencia visual: un gadget externo con una grilla de tarjetas pixel-art (un bicho por agente,
nombre, estado, "hace cuánto" y la tarjeta roja cuando el agente te necesita).

## Objetivos

- Página nueva **a la izquierda del Hero**: se abre deslizando hacia la derecha, como el Centro de
  Control que está a la derecha y la Botonera abajo.
- Encabezado con resumen: `agentes · N trabajando · M en total`.
- Grilla de tarjetas, una por sesión, con:
  - un bichito pixel-art de color estable por proyecto,
  - el nombre del proyecto (la carpeta `cwd`),
  - el estado (`pensando`, `trabajando`, `te necesita`, `listo`, `inactivo`) y hace cuánto,
  - la tarjeta en rojo y animada cuando el agente espera una respuesta tuya.
- Tocar una tarjeta:
  - **Con un permiso pendiente:** se abre una hoja en el iPad con la herramienta y su detalle (por
    ejemplo `Bash: npm test`) y los botones **Permitir** y **Denegar**. La respuesta vuelve a Claude
    Code y el agente sigue.
  - **Sin nada pendiente**, o con una pregunta de opciones (`AskUserQuestion`): se enfoca en la PC
    la ventana de la terminal de esa sesión con `hyprctl`.
- Actualización en tiempo real por el WebSocket que ya existe.
- **Aviso suave fuera de la página de Agentes** (sin toast, sin sonido, sin cambiar de pantalla):
  mientras haya al menos un agente que te necesita, el botón por el que se sale de la pantalla actual
  **respira en lima** (`--accent-lime` / `--accent-lime-glow`):
  - Home (Hero): el indicador del borde izquierdo, "Agentes".
  - Botonera: la flecha ▼ de salida (`#close-deck-btn`).
  - Centro de Control: el botón ‹ de volver (`#cc-close-btn`).
  Se apaga solo cuando ya no hay nada pendiente. Con `prefers-reduced-motion` o la pausa global queda
  un brillo fijo, sin animación. Se implementa como un atributo en `<body>`
  (`data-agents-attention`) más CSS, sin lógica por pantalla.

## No-objetivos (v1)

- Mostrar la conversación en el iPad.
- Contestar `AskUserQuestion` desde el iPad. Queda para después de verificar si un hook puede hacerlo.
- Lanzar agentes nuevos desde Neuroweb (tmux o Agent SDK).
- Cambiar de pestaña dentro de kitty si hay varias sesiones en la misma ventana: se enfoca la ventana.

## Anti-objetivos (sería un fracaso aunque funcione)

- **Que Neuroweb rompa o trabe Claude Code.** Si el servidor está apagado o no responde, el hook
  termina en menos de 1 s sin decidir nada y Claude sigue como siempre.
- Que un permiso quede colgado para siempre: si nadie responde en el iPad, se cae al diálogo normal
  de la terminal.
- Que cualquier aparato de la red pueda **inyectar** eventos de agentes falsos: los endpoints que usa
  el hook solo aceptan conexiones desde `127.0.0.1`.

## Restricciones

- El dispositivo objetivo es **iPad Safari (WebKit)**: hay que probar ahí los gestos y el scroll-snap.
- Stack actual: Node ESM sin framework, `ws`, frontend vanilla con módulos ES y CSS con tokens. No se
  suman dependencias.
- Escritorio: Hyprland (`hyprctl`) y terminal kitty. Hoy cada ventana de kitty es su propio proceso,
  padre de `zsh → claude`.
- El servidor escucha en `0.0.0.0` sin autenticación, como hoy. Aprobar permisos desde la red local
  tiene la misma confianza que la Botonera actual, que ya ejecuta acciones en la PC. Queda anotado
  como riesgo aceptado.
- Hay cambios sin commitear en `button-grid.js` y `button-grid.css` que no se tocan.

## Enfoques considerados

1. **Hooks de Claude Code → Neuroweb (elegido).** Un script registrado en `~/.claude/settings.json`
   le avisa a Neuroweb de cada evento. El hook `PermissionRequest` bloquea hasta que llega la decisión
   del iPad. Funciona con las terminales de siempre.
2. **Solo leer los transcripts en `~/.claude/projects`.** Es pasivo: no detecta con confianza "te
   necesita" y no puede aprobar. Se descartó como base. Podría servir después para listar sesiones
   viejas.
3. **Lanzar los agentes desde Neuroweb (tmux / Agent SDK).** Da control total, pero obliga a cambiar
   cómo se abre Claude. Se descartó.

El usuario eligió **A**.

## Diseño

### Flujo

```
claude ──hook (stdin JSON)──▶ neuroweb-agent-hook.mjs ──HTTP localhost──▶ Neuroweb server
                                                                  │  AgentRegistry (memoria)
                                                                  │  broadcast {type:'agents'}
                                                                  ▼
                                                       iPad: página Agentes
                                                                  │  POST /api/agents/:id/decision
                                                                  │  POST /api/agents/:id/focus
                                                                  ▼
                                          responde al hook que espera / hyprctl focuswindow
```

### Hook (`hooks/neuroweb-agent-hook.mjs`, en este repo)

- Un solo script en Node para todos los eventos. Lee el JSON de stdin (`session_id`, `cwd`,
  `hook_event_name`, `tool_name`, `tool_input`, …) y le suma `pid` = `process.ppid` (el proceso de
  `claude`).
- Eventos que se registran: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`,
  `Notification`, `PermissionRequest`, `Stop` y `SessionEnd`.
- Para todos menos `PermissionRequest`: `POST http://127.0.0.1:3434/api/agents/events` con un timeout
  de ~500 ms. Los errores se ignoran y la salida siempre es 0 sin nada en stdout.
- Para `PermissionRequest`: `POST /api/agents/permission`, que **espera** la decisión (long-poll).
  - Respuesta `allow` o `deny`: se imprime el JSON de decisión que pide Claude Code
    (`hookSpecificOutput.decision.behavior`).
  - Timeout (por defecto **120 s**, configurable) o servidor caído: no se imprime nada, y Claude Code
    muestra su diálogo normal en la terminal.
  - El `timeout` del hook en `settings.json` es mayor que el del long-poll.
- La instalación es un script `npm run hooks:install` que agrega las entradas a
  `~/.claude/settings.json` sin pisar lo que ya hay, con un backup. `hooks:uninstall` las quita.

### Servidor

- `server/services/agent-registry.mjs`: un `Map` en memoria por `session_id` con
  `{ id, project, cwd, pid, status, lastEvent, lastTool, updatedAt, pending }`.
  - Pasos de estado: `SessionStart` → `inactivo`; `UserPromptSubmit` → `pensando`; `PreToolUse` →
    `trabajando` (guarda `lastTool`); `PermissionRequest` → `te necesita` (con `pending`);
    `Notification` → `te necesita` si el mensaje habla de esperar input; `Stop` → `listo`;
    `SessionEnd` → se borra.
  - Al recibir el próximo evento de esa sesión, `pending` y `te necesita` se limpian, porque significa
    que se respondió en la terminal. Si el long-poll se corta, también.
  - Limpieza: cada 30 s se borran las sesiones cuyo `pid` ya no existe.
  - Se emite `change` y el server hace `broadcast({ type: 'agents', payload: [...] })`.
- `server/routes/agents-routes.mjs`:
  - `POST /api/agents/events` y `POST /api/agents/permission`: **solo desde loopback**.
  - `GET /api/agents`: la lista actual.
  - `POST /api/agents/:id/decision` `{ behavior: 'allow'|'deny' }`: resuelve el long-poll pendiente.
  - `POST /api/agents/:id/focus`: busca entre los ancestros de `pid` el que coincide con un `pid` de
    `hyprctl clients -j` y ejecuta `hyprctl dispatch focuswindow address:<addr>`. Si no lo encuentra,
    devuelve 404 y el iPad muestra un toast.
- Cuando se conecta un cliente WS, también se le manda la lista de agentes.

### Frontend

- `public/index.html`: una vista nueva `agents-screen` a la izquierda. El mecanismo concreto (otro
  drawer `<dialog>` como el Centro de Control, pero desde la izquierda) sigue el patrón de
  `gestures.js` y `control-center.css`. En el Hero va un `edge-hint--left` con el texto "Agentes".
- `public/js/components/agents-panel.js`: renderiza el encabezado y la grilla, escucha `agents` en el
  store y abre la hoja de permiso o pide `focus`.
- `public/js/components/agent-sprite.js`: un bicho pixel-art **propio**, de la misma familia que la
  Mascota, hecho como SVG de celdas. El color sale de un hash del nombre del proyecto. La animación
  depende del estado (respira si está inactivo, salta si trabaja, parpadea en rojo si te necesita) y
  respeta `prefers-reduced-motion` y la pausa global.
- `public/styles/agents.css`: tarjetas estilo pads de la Botonera, fondo OLED, tokens existentes.
- "Hace cuánto" se recalcula en el cliente cada 30 s.

### Pruebas

- Unitarias (`node --test`): transiciones de estado del registry, long-poll (decisión, timeout,
  cancelación), filtro loopback, búsqueda de ventana con un `hyprctl` simulado y el hook con un
  servidor caído (sale rápido y sin stdout).
- Manuales: una sesión real de Claude Code pidiendo un permiso Bash, aprobarlo y denegarlo desde
  Safari en el iPad, y tocar una tarjeta en reposo para que salte la ventana de kitty.

### Casos borde (decisiones mías)

- Las sesiones que ya estaban abiertas antes de instalar los hooks, o de reiniciar Neuroweb, aparecen
  recién con su próximo evento: el registro vive en memoria y no se persiste.
- Si dos iPads responden el mismo permiso, gana el primero. El segundo recibe 409 y su hoja se cierra.
- Los subagentes comparten `session_id` con su sesión padre, así que no tienen tarjeta propia.

## A criterio del que construye

- Los nombres exactos de archivos y clases, dentro de las convenciones actuales.
- El diseño fino del sprite y las animaciones, dentro de la estética OLED de la app.
- Cuántas columnas tiene la grilla según la orientación (reusar `grid-layout.js` si encaja).

## Anexo 2026-12-01: contestar preguntas desde el iPad

**Por qué:** en la prueba real, `AskUserQuestion` llega como `PermissionRequest` y la hoja mostraba el
JSON crudo con Permitir/Denegar. El usuario quería desde el principio poder elegir la opción en el iPad.

**Verificado con un experimento** (Claude interactivo en tmux con un hook de prueba): un
`PermissionRequest` de `AskUserQuestion` respondido con
`decision: { behavior: 'allow', updatedInput: { ...tool_input, answers: { "<texto de la pregunta>": "<label>" } } }`
hace que Claude reciba esa respuesta ("¿Qué color preferís? → Verde").

**Diseño (elegido: opción 2 con la 1 de respaldo):**
- Un `PermissionRequest` con `tool_name === 'AskUserQuestion'` queda pendiente como
  `pending.kind = 'question'` con `requestId` (respondible). Un `PreToolUse` de `AskUserQuestion` sin
  `PermissionRequest` posterior (otros modos de permisos) sigue siendo `question` sin `requestId`: tocar la
  tarjeta enfoca la terminal (respaldo, opción 1).
- La hoja, en modo pregunta, muestra cada pregunta con un botón por opción (con su descripción). En
  `multiSelect` las opciones se alternan y la respuesta es la unión de labels con `", "`. **Enviar** se
  habilita cuando todas tienen respuesta. **Responder en la PC** libera el pedido (el hook no imprime nada,
  la pregunta aparece en la terminal) y enfoca la terminal.
- `POST /api/agents/:id/decision` acepta `{ behavior: 'answer', requestId, answers }` y
  `{ behavior: 'defer', requestId }`. El servidor valida que cada pregunta tenga respuesta y que cada label
  exista entre sus opciones (400 si no), y arma `updatedInput`. El long-poll devuelve
  `{ behavior: 'allow', updatedInput }`, que el hook pasa tal cual.
- Sin texto libre ("Other") en v1.
