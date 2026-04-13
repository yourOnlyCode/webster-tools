/**
 * Central panel state store using a simple event-emitter based approach.
 * Avoids heavy state management libraries while keeping reactivity clean.
 */

import type {
  StencilComponentNode,
  ProfilerRecording,
  Commit,
  HookMessage,
  PanelCommand,
  RelayMessage,
  DiagLogEntry,
} from '../shared/types';

// ─── State Shape ──────────────────────────────────────────────────────────────

export interface PanelState {
  nodes: Map<string, StencilComponentNode>;
  rootIds: string[];
  selectedId: string | null;
  searchQuery: string;
  activeTab: 'components' | 'profiler';
  isConnected: boolean;
  // True once any hook message (even a DIAG_LOG) has been received this session.
  // If false after retries exhaust, the content script relay is not active and
  // the user must refresh the inspected page.
  hookReachable: boolean;

  // Profiler
  isProfiling: boolean;
  recording: ProfilerRecording | null;
  selectedCommitIndex: number | null;
  highlightUpdatesEnabled: boolean;
  highlightedComponents: Map<string, number>; // id → render duration for flash

  // Component detail view
  expandedSections: Set<string>; // e.g. 'props', 'state', 'events', etc.

  // Diagnostic log
  diagnosticLogs: DiagLogEntry[];
}

function createInitialState(): PanelState {
  return {
    nodes: new Map(),
    rootIds: [],
    selectedId: null,
    searchQuery: '',
    activeTab: 'components',
    isConnected: false,
    hookReachable: false,
    isProfiling: false,
    recording: null,
    selectedCommitIndex: null,
    highlightUpdatesEnabled: false,
    highlightedComponents: new Map(),
    expandedSections: new Set(['props', 'state', 'methods', 'events', 'listeners', 'watchers']),
    diagnosticLogs: [],
  };
}

// ─── Validation ──────────────────────────────────────────────────────────────

/**
 * Lightweight shape check for imported profiler recordings. Validates that the
 * top-level structure matches {@link ProfilerRecording} without deep-checking
 * every render entry.
 */
function isValidRecording(data: unknown): data is ProfilerRecording {
  if (typeof data !== 'object' || data === null) return false;
  const obj = data as Record<string, unknown>;
  if (typeof obj.startTime !== 'number') return false;
  if (!Array.isArray(obj.commits)) return false;
  for (const commit of obj.commits) {
    if (typeof commit !== 'object' || commit === null) return false;
    const c = commit as Record<string, unknown>;
    if (typeof c.id !== 'number' || typeof c.duration !== 'number') return false;
    if (!Array.isArray(c.renders)) return false;
  }
  return true;
}

// ─── Store ────────────────────────────────────────────────────────────────────

type Listener = () => void;

class Store {
  private state: PanelState = createInitialState();
  private listeners = new Set<Listener>();

  getState(): PanelState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private setState(updater: (state: PanelState) => PanelState | Partial<PanelState>) {
    const update = updater(this.state);
    this.state = { ...this.state, ...update };
    this.notify();
  }

  // ─── Actions ────────────────────────────────────────────────────────────────

  setConnected(connected: boolean) {
    this.setState(() => ({ isConnected: connected }));
  }

  setHookReachable(reachable: boolean) {
    this.setState(() => ({ hookReachable: reachable }));
  }

  handleMessage(message: HookMessage) {
    switch (message.type) {
      case 'COMPONENT_TREE': {
        const nodes = new Map<string, StencilComponentNode>();
        for (const node of message.nodes) {
          nodes.set(node.id, node);
        }
        this.setState(() => ({
          nodes,
          rootIds: message.rootIds,
          // Keep selection if still valid
          selectedId: this.state.selectedId && nodes.has(this.state.selectedId)
            ? this.state.selectedId
            : null,
        }));
        break;
      }

      case 'COMPONENT_UPDATED': {
        const { node } = message;
        this.setState((s) => {
          const nodes = new Map(s.nodes);
          const existing = nodes.get(node.id);
          if (existing) {
            // Preserve depth and parentId — COMPONENT_UPDATED is serialized
            // without structural position context (depth=0, parentId=null).
            // childIds CAN change legitimately on every re-render (conditional
            // rendering, list rendering), so we use the fresh value from the hook.
            // If new childIds reference nodes not yet in the map, the tree rebuild
            // triggered by the shadow-root observer will add them shortly.
            nodes.set(node.id, {
              ...node,
              depth: existing.depth,
              parentId: existing.parentId,
            });
          } else {
            nodes.set(node.id, node);
          }
          return { nodes };
        });
        break;
      }

      case 'COMPONENT_REMOVED': {
        const { id } = message;
        this.setState((s) => {
          const nodes = new Map(s.nodes);
          nodes.delete(id);
          return {
            nodes,
            selectedId: s.selectedId === id ? null : s.selectedId,
          };
        });
        break;
      }

      case 'COMMIT': {
        const { commit } = message;
        this.setState((s) => {
          const recording = s.recording ?? { startTime: Date.now(), commits: [] };
          return {
            recording: {
              ...recording,
              commits: [...recording.commits, commit],
            },
            // Auto-select latest commit
            selectedCommitIndex: recording.commits.length,
          };
        });
        break;
      }

      case 'HIGHLIGHT_UPDATE': {
        const { componentId, duration } = message;
        this.setState((s) => {
          const highlighted = new Map(s.highlightedComponents);
          highlighted.set(componentId, duration);
          return { highlightedComponents: highlighted };
        });
        setTimeout(() => {
          this.setState((s) => {
            const highlighted = new Map(s.highlightedComponents);
            highlighted.delete(componentId);
            return { highlightedComponents: highlighted };
          });
        }, 500);
        break;
      }

      case 'DIAG_LOG': {
        this.pushLog({
          level: message.level,
          tag: message.tag,
          message: message.message,
          timestamp: message.timestamp,
        });
        break;
      }
    }
  }

  addDiagLog(level: DiagLogEntry['level'], tag: string, message: string) {
    this.pushLog({ level, tag, message, timestamp: Date.now() });
  }

  clearDiagLogs() {
    this.setState(() => ({ diagnosticLogs: [] }));
  }

  private pushLog(entry: DiagLogEntry) {
    this.setState((s) => {
      const logs = s.diagnosticLogs.length >= 200
        ? [...s.diagnosticLogs.slice(-199), entry]
        : [...s.diagnosticLogs, entry];
      return { diagnosticLogs: logs };
    });
  }

  selectComponent(id: string | null) {
    this.setState(() => ({ selectedId: id }));
    if (id) {
      sendCommand({ type: 'HIGHLIGHT_ELEMENT', componentId: id });
      sendCommand({ type: 'SELECT_CONSOLE', componentId: id });
    } else {
      sendCommand({ type: 'CLEAR_HIGHLIGHT' });
    }
  }

  setSearchQuery(query: string) {
    this.setState(() => ({ searchQuery: query }));
  }

  setActiveTab(tab: 'components' | 'profiler') {
    this.setState(() => ({ activeTab: tab }));
  }

  toggleSection(section: string) {
    this.setState((s) => {
      const expandedSections = new Set(s.expandedSections);
      if (expandedSections.has(section)) {
        expandedSections.delete(section);
      } else {
        expandedSections.add(section);
      }
      return { expandedSections };
    });
  }

  startProfiling() {
    this.setState(() => ({
      isProfiling: true,
      recording: { startTime: Date.now(), commits: [] },
      selectedCommitIndex: null,
    }));
    sendCommand({ type: 'START_PROFILING' });
  }

  stopProfiling() {
    this.setState(() => ({ isProfiling: false }));
    sendCommand({ type: 'STOP_PROFILING' });
  }

  clearProfiling() {
    this.setState(() => ({
      recording: null,
      selectedCommitIndex: null,
    }));
  }

  selectCommit(index: number | null) {
    this.setState(() => ({ selectedCommitIndex: index }));
  }

  getSelectedCommit(): Commit | null {
    const { recording, selectedCommitIndex } = this.state;
    if (!recording || selectedCommitIndex === null) return null;
    return recording.commits[selectedCommitIndex] ?? null;
  }

  toggleHighlightUpdates() {
    const enabled = !this.state.highlightUpdatesEnabled;
    this.setState(() => ({ highlightUpdatesEnabled: enabled }));
    sendCommand({ type: 'TOGGLE_HIGHLIGHT_UPDATES', enabled });
  }

  exportRecording() {
    const { recording } = this.state;
    if (!recording) return;
    const blob = new Blob([JSON.stringify(recording, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stencil-profile-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  importRecording(file: File) {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = JSON.parse(e.target?.result as string);
        if (!isValidRecording(data)) {
          this.addDiagLog('error', 'store', 'Import failed: file is not a valid Stencil DevTools recording');
          return;
        }
        this.setState(() => ({
          recording: data as ProfilerRecording,
          selectedCommitIndex: data.commits.length > 0 ? 0 : null,
          isProfiling: false,
        }));
        this.addDiagLog('info', 'store', `Imported recording with ${data.commits.length} commits`);
      } catch {
        this.addDiagLog('error', 'store', 'Import failed: file is not valid JSON');
      }
    };
    reader.readAsText(file);
  }
}

export const store = new Store();

// ─── Port Communication ───────────────────────────────────────────────────────

let port: chrome.runtime.Port | null = null;

function isContextValid(): boolean {
  return typeof chrome !== 'undefined' && !!chrome.runtime?.id;
}

function connectPort() {
  if (!isContextValid()) return;

  const tabId = chrome.devtools.inspectedWindow.tabId;
  const portName = `stencil-devtools-panel-${tabId}`;

  store.addDiagLog('info', 'store', `Connecting port: ${portName}`);

  try {
    port = chrome.runtime.connect({ name: portName });
  } catch {
    store.addDiagLog('error', 'store', 'chrome.runtime.connect() threw — context invalidated');
    return;
  }

  port.onMessage.addListener((message: RelayMessage) => {
    if (message.payload && 'type' in message.payload) {
      const msg = message.payload as HookMessage;
      // Any message from the hook confirms the content-script relay is alive.
      if (!store.getState().hookReachable) {
        store.setHookReachable(true);
      }
      if (msg.type === 'COMPONENT_TREE') {
        store.addDiagLog('info', 'store', `Received COMPONENT_TREE: ${(msg as { nodes: unknown[] }).nodes.length} nodes`);
      }
      store.handleMessage(msg);
    }
  });

  port.onDisconnect.addListener(() => {
    store.addDiagLog('warn', 'store', 'Port disconnected, will retry in 1s');
    port = null;
    store.setConnected(false);
    store.setHookReachable(false);
    setTimeout(connectPort, 1000);
  });

  store.setConnected(true);
  store.addDiagLog('info', 'store', 'Port connected, requesting initial tree');
  sendCommand({ type: 'GET_COMPONENT_TREE' });

  let retries = 0;
  const retryInterval = setInterval(() => {
    if (store.getState().nodes.size > 0 || retries >= 8 || !port) {
      if (store.getState().nodes.size > 0) {
        store.addDiagLog('info', 'store', `Panel retry stopped — ${store.getState().nodes.size} nodes loaded`);
      } else if (retries >= 8) {
        store.addDiagLog('warn', 'store', 'Panel retry exhausted (8 attempts, 0 nodes)');
      }
      clearInterval(retryInterval);
      return;
    }
    retries++;
    store.addDiagLog('info', 'store', `Panel retry ${retries}/8 — requesting tree`);
    sendCommand({ type: 'GET_COMPONENT_TREE' });
  }, 500);
}

export function sendCommand(command: PanelCommand) {
  if (!port) return;
  try {
    const message: RelayMessage = {
      source: 'stencil-devtools-page',
      payload: command,
    };
    port.postMessage(message);
  } catch {
    port = null;
    store.setConnected(false);
  }
}

connectPort();
