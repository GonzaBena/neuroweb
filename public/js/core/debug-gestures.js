/**
 * Telemetría temporal de gestos para depurar Safari en el iPad.
 * Solo se activa con `?debug=1`: registra los eventos crudos que recibe el navegador
 * y las decisiones de slide-drawer.js, y los manda en lotes a /api/debug-log.
 */

export function setupGestureDebug() {
  if (!new URLSearchParams(location.search).has('debug')) {
    window.__nwLog = () => {};
    return;
  }

  const t0 = performance.now();
  let buffer = [];
  let flushTimer = 0;

  const stamp = () => String(Math.round(performance.now() - t0)).padStart(6, ' ');
  const log = (kind, data = '') => {
    buffer.push(`${stamp()} ${kind} ${data}`.trimEnd());
    if (!flushTimer) flushTimer = setTimeout(flush, 200);
  };
  window.__nwLog = log;

  function flush() {
    flushTimer = 0;
    if (buffer.length === 0) return;
    const lines = buffer;
    buffer = [];
    fetch('/api/debug-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lines }),
      keepalive: true
    }).catch(() => {});
  }

  const describe = (el) => {
    if (!el?.tagName) return '?';
    const cls = typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/)[0]}` : '';
    return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${cls}`;
  };
  const px = (n) => Math.round(n);

  log('=== sesión', `${new Date().toISOString()} ${navigator.userAgent}`);
  log('viewport', `${innerWidth}x${innerHeight} dpr=${devicePixelRatio} standalone=${navigator.standalone ?? 'n/a'}`);
  log('soporte', `scrollend=${'onscrollend' in window} initialTarget=${CSS.supports('scroll-initial-target', 'nearest')}`);

  for (const id of ['cc-scroller', 'agents-scroller']) {
    const el = document.getElementById(id);
    if (!el) continue;
    const cs = getComputedStyle(el);
    log('css', `${id} overflow-x=${cs.overflowX} touch-action=${cs.touchAction} snap=${cs.scrollSnapType}`);
  }

  let lastMove = 0;
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
    window.addEventListener(type, (event) => {
      if (type === 'pointermove') {
        if (event.timeStamp - lastMove < 40) return; // un registro cada ~40 ms
        lastMove = event.timeStamp;
      }
      let extra = '';
      if (type === 'pointerdown') {
        extra = ` target=${describe(event.target)} touch-action=${getComputedStyle(event.target).touchAction}`;
      }
      log(type, `id=${event.pointerId} ${event.pointerType} x=${px(event.clientX)} y=${px(event.clientY)}${extra}`);
    }, { capture: true, passive: true });
  }

  for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
    window.addEventListener(type, (event) => {
      if (type === 'touchmove') {
        if (event.timeStamp - lastMove < 40) return;
      }
      const touch = event.touches[0] ?? event.changedTouches[0];
      log(type, `x=${px(touch?.clientX ?? 0)} y=${px(touch?.clientY ?? 0)} cancelable=${event.cancelable}`);
    }, { capture: true, passive: true });
  }

  for (const id of ['cc-scroller', 'agents-scroller']) {
    const scroller = document.getElementById(id);
    if (!scroller) continue;
    let last = 0;
    scroller.addEventListener('scroll', () => {
      const now = performance.now();
      if (now - last < 50) return;
      last = now;
      log('scroll', `${id} left=${px(scroller.scrollLeft)}/${px(scroller.scrollWidth - scroller.clientWidth)}`);
    }, { passive: true });
    scroller.addEventListener('scrollend', () => {
      log('scrollend', `${id} left=${px(scroller.scrollLeft)}`);
    });
  }

  for (const id of ['cc-drawer', 'agents-drawer']) {
    const drawer = document.getElementById(id);
    drawer?.addEventListener('close', () => log('dialog:close', id));
    drawer?.addEventListener('cancel', () => log('dialog:cancel', id));
  }

  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
}
