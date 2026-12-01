/**
 * Utilidades de transición y animación sin popeo.
 * Implementa Scoped View Transitions (Element.startViewTransition) con fallback limpio
 * y animaciones de entrada/salida con @starting-style y allow-discrete.
 */

let cachedSupportsDisplayTransition;

/**
 * Comprueba de forma fiable si el navegador soporta transiciones reales sobre `display`
 * (evita el falso positivo en navegadores que parsean `allow-discrete` sin animar `display`).
 */
export function canTransitionDisplay() {
  if (cachedSupportsDisplayTransition !== undefined) {
    return cachedSupportsDisplayTransition;
  }
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    cachedSupportsDisplayTransition = false;
    return false;
  }

  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  cachedSupportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return cachedSupportsDisplayTransition;
}

/**
 * Ejecuta una actualización de DOM dentro de una View Transition acotada al elemento raíz
 * del componente (para no bloquear el resto de la página ni tapar el top layer).
 */
export function runScopedTransition(scopeEl, updateDOM) {
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const supportsScoped = Boolean(scopeEl && 'startViewTransition' in Element.prototype);

  if (!supportsScoped || prefersReduced) {
    updateDOM();
    return Promise.resolve();
  }

  const transition = scopeEl.startViewTransition(() => {
    updateDOM();
  });

  transition.ready.catch(() => {});
  return transition.finished.catch(() => {});
}

/**
 * Muestra un elemento previamente oculto con `[hidden]`, limpiando el estado de cierre.
 */
export function showAnimatedElement(el) {
  el.removeAttribute('data-closing');
  el.hidden = false;
}

/**
 * Oculta un elemento esperando a que termine su animación de salida (sin popeo).
 */
export async function hideAnimatedElement(el, fallbackMs = 450) {
  if (el.hidden) return;

  if (canTransitionDisplay()) {
    el.hidden = true;
  } else {
    el.setAttribute('data-closing', '');
  }

  const animations = el.getAnimations();
  if (animations.length > 0) {
    await Promise.race([
      Promise.allSettled(animations.map((anim) => anim.finished)),
      new Promise((resolve) => setTimeout(resolve, fallbackMs))
    ]);
  }

  if (el.hasAttribute('data-closing')) {
    el.removeAttribute('data-closing');
    el.hidden = true;
  }
}

/**
 * Anima la salida de un nodo efímero (como un toast) y luego lo elimina del DOM.
 */
export async function removeAnimatedElement(el, fallbackMs = 450) {
  el.setAttribute('data-closing', '');
  const animations = el.getAnimations();
  if (animations.length > 0) {
    await Promise.race([
      Promise.allSettled(animations.map((anim) => anim.finished)),
      new Promise((resolve) => setTimeout(resolve, fallbackMs))
    ]);
  }
  el.remove();
}
