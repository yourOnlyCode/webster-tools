// ─── Stencil Component Metadata ──────────────────────────────────────────────

export interface StencilProp {
  name: string;
  type: string;
  value: unknown;
  mutable: boolean;
  reflect: boolean;
}

export interface StencilState {
  name: string;
  value: unknown;
}

export interface StencilMethod {
  name: string;
}

export interface StencilEvent {
  name: string;
  bubbles: boolean;
  cancelable: boolean;
  composed: boolean;
}

export interface StencilListener {
  name: string;
  target?: string;
  capture: boolean;
  passive: boolean;
}

export interface StencilWatcher {
  propName: string;
  methodName: string;
}

export interface StencilComponentNode {
  id: string;           // unique per-session id (e.g. element path)
  tagName: string;
  displayName: string;  // class name if available
  domPath: string;      // CSS selector path for re-querying
  depth: number;
  childIds: string[];
  parentId: string | null;
  hasShadowRoot: boolean;
  isRendered: boolean;
  props: StencilProp[];
  states: StencilState[];
  methods: StencilMethod[];
  events: StencilEvent[];
  listeners: StencilListener[];
  watchers: StencilWatcher[];
}

// ─── Profiler Data ────────────────────────────────────────────────────────────

export interface RenderEntry {
  componentId: string;
  tagName: string;
  selfDuration: number;   // ms
  totalDuration: number;  // ms including children
  depth: number;
  didRender: boolean;
  changedProps: ChangedValue[];
}

export interface ChangedValue {
  name: string;
  oldValue: unknown;
  newValue: unknown;
}

export interface Commit {
  id: number;
  timestamp: number;
  duration: number;      // total commit duration ms
  renders: RenderEntry[];
}

export interface ProfilerRecording {
  startTime: number;
  commits: Commit[];
}

// ─── Messages (page ↔ content-script ↔ devtools) ─────────────────────────────

export type MessageSource = 'stencil-devtools-page' | 'stencil-devtools-content' | 'stencil-devtools-hook';

export interface BaseMessage {
  source: MessageSource;
  tabId?: number;
}

// Hook → content-script → panel
export interface ComponentTreeMessage extends BaseMessage {
  type: 'COMPONENT_TREE';
  nodes: StencilComponentNode[];
  rootIds: string[];
}

export interface ComponentUpdatedMessage extends BaseMessage {
  type: 'COMPONENT_UPDATED';
  node: StencilComponentNode;
}

export interface ComponentRemovedMessage extends BaseMessage {
  type: 'COMPONENT_REMOVED';
  id: string;
}

export interface CommitMessage extends BaseMessage {
  type: 'COMMIT';
  commit: Commit;
}

export interface HighlightUpdateMessage extends BaseMessage {
  type: 'HIGHLIGHT_UPDATE';
  componentId: string;
  duration: number;
}

export interface DiagLogMessage extends BaseMessage {
  type: 'DIAG_LOG';
  level: 'info' | 'warn' | 'error';
  tag: string;
  message: string;
  timestamp: number;
}

export interface DiagLogEntry {
  level: 'info' | 'warn' | 'error';
  tag: string;
  message: string;
  timestamp: number;
}

// Panel → page (commands)
export interface GetComponentTreeCommand {
  type: 'GET_COMPONENT_TREE';
}

export interface SetPropCommand {
  type: 'SET_PROP';
  componentId: string;
  propName: string;
  value: unknown;
}

export interface SetStateCommand {
  type: 'SET_STATE';
  componentId: string;
  stateName: string;
  value: unknown;
}

export interface CallMethodCommand {
  type: 'CALL_METHOD';
  componentId: string;
  methodName: string;
  args: unknown[];
}

export interface StartProfilingCommand {
  type: 'START_PROFILING';
}

export interface StopProfilingCommand {
  type: 'STOP_PROFILING';
}

export interface HighlightElementCommand {
  type: 'HIGHLIGHT_ELEMENT';
  componentId: string;
}

export interface ClearHighlightCommand {
  type: 'CLEAR_HIGHLIGHT';
}

export interface SelectConsoleCommand {
  type: 'SELECT_CONSOLE';
  componentId: string;
}

export interface ToggleHighlightUpdatesCommand {
  type: 'TOGGLE_HIGHLIGHT_UPDATES';
  enabled: boolean;
}

export type HookMessage =
  | ComponentTreeMessage
  | ComponentUpdatedMessage
  | ComponentRemovedMessage
  | CommitMessage
  | HighlightUpdateMessage
  | DiagLogMessage;

export type PanelCommand =
  | GetComponentTreeCommand
  | SetPropCommand
  | SetStateCommand
  | CallMethodCommand
  | StartProfilingCommand
  | StopProfilingCommand
  | HighlightElementCommand
  | ClearHighlightCommand
  | SelectConsoleCommand
  | ToggleHighlightUpdatesCommand;

// Wrapper for relay through content-script
export interface RelayMessage {
  source: MessageSource;
  tabId?: number;
  payload: HookMessage | PanelCommand;
}
