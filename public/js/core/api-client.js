/**
 * Cliente HTTP REST y WebSocket con reconexión automática.
 * Sincroniza en tiempo real los cambios de la PC y de la configuración entre dispositivos.
 */

export class ApiClient {
  constructor(store) {
    this.store = store;
    this.ws = null;
    this.reconnectTimer = null;
    // Una pestaña oculta (iPad bloqueado, otra app) no retiene permisos de agentes
    document.addEventListener('visibilitychange', () => this.#sendVisibility());
  }

  #sendVisibility() {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'visibility', visible: document.visibilityState === 'visible' }));
  }

  /** Inicia la carga inicial y abre el canal WebSocket */
  async connect() {
    this.openWebSocket();
    this.request('/api/agents')
      .then((res) => this.store.setAgents(res.agents))
      .catch(() => { /* el WS también manda la lista al conectarse */ });
    try {
      const [deckState, sysStatus] = await Promise.all([
        this.request('/api/state'),
        this.request('/api/system/status')
      ]);
      this.store.setDeckState(deckState);
      this.store.setSystemStatus(sysStatus);
    } catch (error) {
      console.error('[ApiClient] Error inicializando estado:', error);
    }
  }

  /** Abre o reconecta el WebSocket hacia `/ws` */
  openWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;

    this.store.setConnection('connecting');
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.addEventListener('open', () => {
      this.store.setConnection('online');
      this.#sendVisibility();
    });

    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'state-updated') {
          this.store.setDeckState(msg.payload);
        } else if (msg.type === 'system-status') {
          this.store.setSystemStatus(msg.payload);
        } else if (msg.type === 'agents') {
          this.store.setAgents(msg.payload);
        }
      } catch {
        // Ignora tramas malformadas
      }
    });

    ws.addEventListener('close', () => {
      this.store.setConnection('offline');
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => this.openWebSocket(), 2000);
    });

    ws.addEventListener('error', () => {
      ws.close();
    });
  }

  /** Helper genérico para peticiones JSON */
  async request(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Error HTTP ${res.status}`);
    }
    return data;
  }

  updateLayout(payload) {
    return this.request('/api/layout', {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }).then((state) => {
      this.store.setDeckState(state);
      return state;
    });
  }

  createButton(payload) {
    return this.request('/api/buttons', {
      method: 'POST',
      body: JSON.stringify(payload)
    }).then((res) => {
      this.store.setDeckState(res.state);
      return res.button;
    });
  }

  updateButton(id, payload) {
    return this.request(`/api/buttons/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }).then((res) => {
      this.store.setDeckState(res.state);
      return res.button;
    });
  }

  deleteButton(id) {
    return this.request(`/api/buttons/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    }).then((res) => {
      this.store.setDeckState(res.state);
    });
  }

  /** Deshacer un borrado: vuelve a crear la instantánea de botones (y su contenido) */
  restoreButtons(buttons) {
    return this.request('/api/buttons/restore', {
      method: 'POST',
      body: JSON.stringify({ buttons })
    }).then((res) => {
      this.store.setDeckState(res.state);
      return res.restored;
    });
  }

  moveButton(id, { parentId = null, slot } = {}) {
    return this.request(`/api/buttons/${encodeURIComponent(id)}/move`, {
      method: 'POST',
      body: JSON.stringify({ parentId, slot })
    }).then((res) => {
      this.store.setDeckState(res.state);
      return res.button;
    });
  }

  executeButton(id) {
    return this.request(`/api/buttons/${encodeURIComponent(id)}/execute`, {
      method: 'POST'
    });
  }

  uploadImage(dataUrl) {
    return this.request('/api/upload', {
      method: 'POST',
      body: JSON.stringify({ dataUrl })
    });
  }

  listApps() {
    return this.request('/api/apps').then((res) => res.apps || []);
  }

  getConnectQr() {
    return this.request('/api/connect-qr');
  }

  sendSystemAction(action, value) {
    return this.request('/api/system/action', {
      method: 'POST',
      body: JSON.stringify({ action, value })
    }).then((res) => {
      if (res.status) {
        this.store.setSystemStatus(res.status);
      }
      return res;
    });
  }

  /** Responde un permiso pendiente de un agente ('allow' | 'deny') */
  decideAgent(id, behavior, requestId) {
    return this.request(`/api/agents/${encodeURIComponent(id)}/decision`, {
      method: 'POST',
      body: JSON.stringify({ behavior, requestId })
    });
  }

  /** Pone al frente en la PC la terminal del agente */
  focusAgent(id) {
    return this.request(`/api/agents/${encodeURIComponent(id)}/focus`, { method: 'POST' });
  }

  /** Contesta una pregunta (AskUserQuestion) de un agente: { "<pregunta>": label | label[] } */
  answerAgent(id, requestId, answers) {
    return this.request(`/api/agents/${encodeURIComponent(id)}/decision`, {
      method: 'POST',
      body: JSON.stringify({ behavior: 'answer', requestId, answers })
    });
  }

  /** Deja el pedido para responderlo en la terminal de la PC */
  deferAgent(id, requestId) {
    return this.request(`/api/agents/${encodeURIComponent(id)}/decision`, {
      method: 'POST',
      body: JSON.stringify({ behavior: 'defer', requestId })
    });
  }
}
