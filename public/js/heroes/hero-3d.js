/**
 * Hero Núcleo (Three.js local):
 * Esfera de puntos con reparto de Fibonacci (uniforme y siempre igual) deformada en
 * un shader según el estado del PC: la CPU la agita, la música le da un latido,
 * cada acción lanza una onda sobre la superficie y sin conexión se apaga en gris.
 * Se puede girar arrastrando, con inercia.
 */

import * as THREE from 'three';

const POINT_COUNT = 1400;
const SPHERE_SCREEN_RATIO = 0.3; // radio de la esfera respecto del lado menor del lienzo
const RIPPLE_SECONDS = 2.4;
const ORBIT_HOLD_MS = 250; // táctil: tiempo con el dedo quieto antes de que la esfera se enganche
const ORBIT_MOVE_TOLERANCE_PX = 8;

/** Valores objetivo por estado; el render interpola hacia ellos para no dar saltos */
const MOOD_TARGETS = {
  idle: { amp: 0.045, speed: 0.6, spin: 0.18, dim: 1, mono: 0 },
  busy: { amp: 0.045, speed: 0.6, spin: 0.18, dim: 1, mono: 0 },
  music: { amp: 0.06, speed: 0.8, spin: 0.2, dim: 1, mono: 0 },
  sleep: { amp: 0.03, speed: 0.25, spin: 0.05, dim: 0.4, mono: 0 },
  offline: { amp: 0.015, speed: 0.1, spin: 0.03, dim: 0.3, mono: 1 }
};

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uAmp;
  uniform float uBeat;
  uniform float uSize;
  uniform vec3 uRippleOrigin;
  uniform float uRippleFront;
  uniform float uRippleStrength;
  varying float vDepth;
  varying float vHot;

  float field(vec3 p, float t) {
    return sin(2.1 * p.x + t * 0.9) * sin(2.6 * p.y + t * 1.1) * sin(2.3 * p.z + t * 0.7)
      + 0.5 * sin(4.3 * p.x - t * 1.3 + 1.0) * sin(4.1 * p.z + t * 0.8 + 2.0);
  }

  void main() {
    vec3 dir = normalize(position);
    float radius = 1.0 + uAmp * field(dir * 1.4, uTime) + uBeat * 0.05;

    float dist = acos(clamp(dot(dir, uRippleOrigin), -1.0, 1.0));
    float hot = exp(-pow(dist - uRippleFront, 2.0) / 0.035) * uRippleStrength;
    radius += hot * 0.22;

    vec4 mv = modelViewMatrix * vec4(dir * radius, 1.0);
    vec4 center = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    vDepth = clamp((mv.z - center.z + 1.3) / 2.6, 0.0, 1.0);
    vHot = hot;

    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * (0.5 + 1.5 * vDepth) * (1.0 + hot * 1.2);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uDim;
  uniform float uMono;
  varying float vDepth;
  varying float vHot;

  void main() {
    float r = length(gl_PointCoord - 0.5);
    if (r > 0.5) discard;
    float soft = smoothstep(0.5, 0.18, r);

    vec3 back = vec3(0.42, 0.62, 0.12);
    vec3 front = vec3(0.72, 1.0, 0.24);
    vec3 col = mix(back, front, vDepth);
    col = mix(col, vec3(0.93, 1.0, 0.84), clamp(vHot * 1.6, 0.0, 1.0));
    col = mix(col, vec3(0.58, 0.62, 0.58), uMono);

    float alpha = uDim * (0.08 + 0.9 * pow(vDepth, 1.8)) * soft;
    alpha = min(1.0, alpha + vHot * 0.6);
    gl_FragColor = vec4(col, alpha);
  }
`;

/** Puntos sobre una esfera unitaria con espiral de Fibonacci */
function fibonacciSphere(count) {
  const positions = new Float32Array(count * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i += 1) {
    const y = 1 - (i / (count - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const theta = golden * i;
    positions[i * 3] = Math.cos(theta) * r;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = Math.sin(theta) * r;
  }
  return positions;
}

function randomUnitVector() {
  const u = Math.random() * 2 - 1;
  const theta = Math.random() * Math.PI * 2;
  const r = Math.sqrt(1 - u * u);
  return new THREE.Vector3(Math.cos(theta) * r, u, Math.sin(theta) * r);
}

export class Hero3D {
  constructor({ canvasHost, dragZone, mood }) {
    this.canvasHost = canvasHost;
    this.dragZone = dragZone;
    this.mood = mood;

    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.paused = false;
    this.active = false;
    this.rafId = null;

    this.isDragging = false;
    this.lastPointer = { x: 0, y: 0 };
    this.velocity = { x: 0, y: 0 };

    this.time = 0;
    this.lastFrame = 0;
    this.ripple = null;
    this.current = { ...MOOD_TARGETS.idle, cpu: 0 };
  }

  init() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.canvasHost.appendChild(this.renderer.domElement);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(fibonacciSphere(POINT_COUNT), 3));

    this.uniforms = {
      uTime: { value: 0 },
      uAmp: { value: this.current.amp },
      uBeat: { value: 0 },
      uSize: { value: 3 },
      uDim: { value: 1 },
      uMono: { value: 0 },
      uRippleOrigin: { value: new THREE.Vector3(0, 1, 0) },
      uRippleFront: { value: 0 },
      uRippleStrength: { value: 0 }
    };

    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.sphere = new THREE.Points(geometry, material);
    this.sphere.rotation.x = 0.38;
    this.scene.add(this.sphere);

    this.mood.addEventListener('action', () => {
      this.ripple = { origin: randomUnitVector(), startedAt: performance.now() };
    });

    this.#bindDrag();
    this.resizeObserver = new ResizeObserver(() => this.#handleResize());
    this.resizeObserver.observe(this.canvasHost);
    this.#handleResize();
  }

  setPaused(paused) {
    this.paused = paused;
  }

  /**
   * Mouse: arrastrar gira directamente.
   * Táctil: un swipe rápido es navegación (lo maneja GestureNavigator); para girar hay
   * que dejar el dedo quieto ORBIT_HOLD_MS hasta que la esfera "se engancha".
   */
  #bindDrag() {
    const zone = this.dragZone;
    const layer = zone.closest('.hero-layer');
    let hold = null;

    const engage = (pointerId, x, y) => {
      this.isDragging = true;
      this.lastPointer = { x, y };
      this.velocity = { x: 0, y: 0 };
      try { zone.setPointerCapture(pointerId); } catch { /* el puntero ya no existe */ }
      layer?.classList.add('is-orbiting');
    };

    const cancelHold = () => {
      if (hold) clearTimeout(hold.timer);
      hold = null;
    };

    zone.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse') {
        if (event.button === 0) engage(event.pointerId, event.clientX, event.clientY);
        return;
      }
      cancelHold();
      hold = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        timer: setTimeout(() => {
          if (!hold) return;
          engage(hold.pointerId, hold.x, hold.y);
          navigator.vibrate?.(12);
          hold = null;
        }, ORBIT_HOLD_MS)
      };
    });

    // Una vez enganchado, el dedo es de la esfera: bloqueamos el scroll nativo
    zone.addEventListener('touchmove', (event) => {
      if (this.isDragging && event.cancelable) event.preventDefault();
    }, { passive: false });

    zone.addEventListener('pointermove', (event) => {
      if (hold && event.pointerId === hold.pointerId) {
        // Se movió antes de engancharse: es un swipe de navegación
        if (Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > ORBIT_MOVE_TOLERANCE_PX) {
          cancelHold();
        }
        return;
      }
      if (!this.isDragging) return;
      const dx = event.clientX - this.lastPointer.x;
      const dy = event.clientY - this.lastPointer.y;
      this.lastPointer = { x: event.clientX, y: event.clientY };
      const sensitivity = 0.0065;
      this.sphere.rotation.y += dx * sensitivity;
      this.sphere.rotation.x += dy * sensitivity;
      this.velocity = { x: dy * sensitivity, y: dx * sensitivity };
      if (!this.active) this.#render();
    });

    const endDrag = (event) => {
      cancelHold();
      if (!this.isDragging) return;
      this.isDragging = false;
      layer?.classList.remove('is-orbiting');
      // Un giro no debe interpretarse además como swipe de navegación
      event.stopPropagation();
    };
    zone.addEventListener('pointerup', endDrag);
    zone.addEventListener('pointercancel', endDrag);
  }

  /** Ajusta la cámara para que la esfera ocupe siempre la misma proporción del lado menor */
  #handleResize() {
    const width = this.canvasHost.clientWidth;
    const height = this.canvasHost.clientHeight;
    if (!width || !height) return;

    const minSide = Math.min(width, height);
    const unitsPerPx = 1 / (minSide * SPHERE_SCREEN_RATIO);
    const halfFov = THREE.MathUtils.degToRad(this.camera.fov / 2);
    this.camera.aspect = width / height;
    this.camera.position.z = (height * unitsPerPx) / 2 / Math.tan(halfFov);
    this.camera.updateProjectionMatrix();

    this.renderer.setSize(width, height, false);
    this.uniforms.uSize.value = Math.max(2, minSide / 260) * this.renderer.getPixelRatio();
    this.#render();
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.lastFrame = performance.now();
    const loop = (now) => {
      if (!this.active) return;
      this.#tick(now);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    this.active = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  #tick(now) {
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;

    const reduced = this.reducedMotion.matches;
    const mood = this.mood.mood;
    const cpu = this.mood.cpu / 100;
    const target = MOOD_TARGETS[mood] || MOOD_TARGETS.idle;
    const live = mood !== 'sleep' && mood !== 'offline';

    // La CPU solo agita la esfera mientras está despierta y conectada
    const goal = {
      amp: target.amp + (live ? cpu * 0.2 : 0),
      speed: reduced ? 0.15 : target.speed + (live ? cpu * 1.6 : 0),
      spin: reduced ? 0.04 : target.spin + (live ? cpu * 0.25 : 0),
      dim: target.dim,
      mono: target.mono
    };
    const ease = 1 - Math.exp(-dt * 2.5);
    for (const key of Object.keys(goal)) {
      this.current[key] += (goal[key] - this.current[key]) * ease;
    }

    if (!this.paused) {
      this.time += dt * this.current.speed;
    }

    if (!this.isDragging) {
      this.sphere.rotation.x += this.velocity.x;
      this.sphere.rotation.y += this.velocity.y;
      this.velocity.x *= 0.94;
      this.velocity.y *= 0.94;
      if (!this.paused) {
        this.sphere.rotation.y += dt * this.current.spin;
      }
    }

    const beat = mood === 'music' && !reduced && !this.paused
      ? Math.pow(Math.max(0, Math.sin((now / 1000) * Math.PI * 2)), 6)
      : 0;

    let rippleFront = 0;
    let rippleStrength = 0;
    if (this.ripple) {
      const age = (now - this.ripple.startedAt) / 1000;
      if (age > RIPPLE_SECONDS) {
        this.ripple = null;
      } else {
        rippleFront = age * 1.9;
        rippleStrength = Math.exp(-age * 1.1);
        this.uniforms.uRippleOrigin.value.copy(this.ripple.origin);
      }
    }

    const u = this.uniforms;
    u.uTime.value = this.time;
    u.uAmp.value = this.current.amp;
    u.uBeat.value = beat;
    u.uDim.value = this.current.dim;
    u.uMono.value = this.current.mono;
    u.uRippleFront.value = rippleFront;
    u.uRippleStrength.value = rippleStrength;

    this.#render();
  }

  #render() {
    this.renderer?.render(this.scene, this.camera);
  }
}
