/**
 * Injected Hook — runs in the page's MAIN world (not isolated).
 * Has direct access to the StencilJS runtime internals.
 *
 * Communication: postMessage → content-script → devtools panel
 */

import type {
  StencilComponentNode,
  StencilProp,
  StencilState,
  StencilMethod,
  StencilEvent,
  StencilListener,
  StencilWatcher,
  Commit,
  RenderEntry,
  ChangedValue,
  HookMessage,
  PanelCommand,
} from '../shared/types';

// ─── StencilJS Runtime Internals ─────────────────────────────────────────────
// These are the internal property names used by Stencil's compiled output.

interface HostRef {
  $flags$: number;
  $cmpMeta$?: StencilRuntimeMeta; // set by registerHost() in lazy/dist output
  $lazyInstance$?: StencilInstance;
  $instanceValues$?: Map<string, unknown>;
  $hostElement$?: Element;
  $onReadyPromise$?: Promise<unknown>;
}

interface StencilInstance {
  [key: string]: unknown;
}

interface StencilRuntimeMeta {
  $members$?: Record<string, MemberMeta>;
  $listeners$?: ListenerMeta[];
  $watchers$?: Record<string, string[]>;
  $events$?: EventMeta[];
  $tagName$?: string;
  $flags$?: number;
}

type MemberMeta = [flags: number, attrName?: string, defaultValue?: unknown];

interface ListenerMeta {
  $flags$: number;
  $name$: string;
  $target$?: string;
  $method$: string;
}

interface EventMeta {
  $name$: string;
  $flags$: number;
}

// Stencil member flags (from Stencil source)
const MEMBER_FLAGS = {
  Prop: 1 << 0,          // 1
  State: 1 << 1,         // 2
  Method: 1 << 6,        // 64
  Mutable: 1 << 12,      // 4096
  ReflectAttr: 1 << 11,  // 2048
};

// Stencil listener flags
const LISTENER_FLAGS = {
  Capture: 1 << 2,
  Passive: 1 << 3,
};

// Stencil event flags
const EVENT_FLAGS = {
  Bubbles: 1 << 0,
  Cancelable: 1 << 1,
  Composed: 1 << 2,
};

// HOST_FLAGS — component state bitmask
const HOST_FLAGS = {
  hasRendered: 1 << 0,
  isWaitingForChildren: 1 << 1,
  isConstructingInstance: 1 << 2,
  isQueuedForUpdate: 1 << 3,
  initialized: 1 << 7,
  renderScheduled: 1 << 8,
};

// ─── Globals ──────────────────────────────────────────────────────────────────

// Registry of all Stencil tag names populated at customElements.define() time.
// Key = tag name (e.g. 'my-button'), Value = runtime metadata from cmpMeta$.
// This is the ground truth for "is this a Stencil component?" — no DOM
// heuristics needed once a tag is in here.
const stencilRegistry = new Map<string, StencilRuntimeMeta>();

let nodeIdCounter = 0;
const elementToId = new WeakMap<Element, string>();
const idToElement = new Map<string, Element>();
// Structural position tracking — kept in sync whenever collectAllNodes runs so
// that COMPONENT_UPDATED can use the correct depth/parentId rather than 0/null.
const idToDepth = new Map<string, number>();
const idToParentId = new Map<string, string | null>();
let isProfiling = false;
let highlightUpdatesEnabled = false;
let currentCommitId = 0;
const activeRenderTimings = new Map<string, number>(); // componentId → start time
const pendingCommitRenders = new Map<string, RenderEntry>();
let commitTimer: ReturnType<typeof setTimeout> | null = null;
let prevInstanceValues = new WeakMap<Element, Map<string, unknown>>();

// ─── Utilities ────────────────────────────────────────────────────────────────

function getOrCreateId(element: Element): string {
  if (elementToId.has(element)) return elementToId.get(element)!;
  const id = `sc-${++nodeIdCounter}`;
  elementToId.set(element, id);
  idToElement.set(id, element);
  return id;
}

function getHostRef(element: Element): HostRef | null {
  const el = element as unknown as Record<string, unknown>;

  // Stencil stores HostRef directly on the element as __stencil$hostRef
  if (el['__stencil$hostRef'] !== undefined) {
    return (el['__stencil$hostRef'] ?? null) as HostRef | null;
  }

  // Fallback: scan for any __*hostRef* property (older Stencil builds)
  // Skip if only s-lr is present — that's a lifecycle flag, not a HostRef container
  for (const key of Object.keys(el)) {
    if (key.startsWith('__') && key.includes('hostRef')) {
      return el[key] as HostRef;
    }
  }

  // NOTE: Do NOT call window.__STENCIL_DEVTOOLS_HOOK__.getHostRef here.
  // That property is set to this very function, which would cause infinite recursion.
  return null;
}

function getRuntimeMeta(element: Element): StencilRuntimeMeta | null {
  const tagName = element.tagName.toLowerCase();

  // 1. Registry — fast path; only use if it has real members (not a placeholder {}).
  const registryMeta = stencilRegistry.get(tagName);
  if (registryMeta && Object.keys(registryMeta).length > 0) return registryMeta;

  // 2. HostRef.$cmpMeta$ — the authoritative source for Stencil's dist/lazy output.
  //    registerHost(elm, cmpMeta) stores it in a private WeakMap, but the HostRef
  //    object itself carries $cmpMeta$. Our getHostRef() can retrieve it when Stencil
  //    writes the ref to the element (some builds / versions store it directly).
  const hostRef = getHostRef(element);
  if (hostRef?.$cmpMeta$) {
    stencilRegistry.set(tagName, hostRef.$cmpMeta$);
    return hostRef.$cmpMeta$;
  }

  // 3. Constructor cmpMeta$ — set by proxyCustomElement() in dist-custom-elements
  //    and www output targets.
  const ctor = customElements.get(tagName);
  if (!ctor) return null;
  const ctorMeta = (ctor as unknown as { cmpMeta$?: StencilRuntimeMeta }).cmpMeta$;
  if (ctorMeta) {
    stencilRegistry.set(tagName, ctorMeta);
    return ctorMeta;
  }

  return null;
}

function getDisplayName(element: Element): string {
  const tagName = element.tagName.toLowerCase();
  const ctor = customElements.get(tagName);
  return ctor?.name ?? tagName;
}

function isStencilComponent(element: Element): boolean {
  const tagName = element.tagName.toLowerCase();
  if (!tagName.includes('-')) return false;

  // Primary: O(1) registry lookup — populated at define() time or by backfill.
  if (stencilRegistry.has(tagName)) return true;

  const ctor = customElements.get(tagName);
  if (!ctor) return false;

  // Secondary: constructor markers (compile-time, e.g. dist-custom-elements).
  if (addToRegistry(tagName, ctor)) {
    diagDetection(tagName, 'lazy add via constructor');
    return true;
  }

  // Tertiary: element-level runtime markers — critical for components that live
  // inside a parent's shadow root. backfillRegistry() uses querySelectorAll('*')
  // which does NOT pierce shadow DOM, so shadow-DOM children are never backfilled.
  // findStencilChildren() recurses into shadow roots and calls isStencilComponent()
  // on each child, so this fallback is the only way to detect them.
  const elAny = element as unknown as Record<string, unknown>;
  const hasRuntimeMarker = (
    elAny['s-lr'] !== undefined ||
    elAny['s-id'] !== undefined ||
    elAny['s-cr'] !== undefined ||
    element.classList.contains('hydrated') ||
    element.classList.contains(`sc-${tagName}-h`) ||
    getHostRef(element) !== null
  );
  if (hasRuntimeMarker) {
    const meta = (ctor as unknown as Record<string, unknown>)['cmpMeta$'] as StencilRuntimeMeta | undefined;
    stencilRegistry.set(tagName, meta ?? ({} as StencilRuntimeMeta));
    const proto = ctor.prototype as Record<string, unknown>;
    if (!proto['__stencilDevtoolsPatched']) patchConstructor(tagName, ctor);
    diagDetection(tagName, 'lazy add via element markers');
    return true;
  }

  return false;
}

function getCssPath(element: Element): string {
  const parts: string[] = [];
  let el: Element | null = element;
  while (el && el !== document.documentElement) {
    let selector = el.tagName.toLowerCase();
    if (el.id) {
      selector += `#${el.id}`;
      parts.unshift(selector);
      break;
    }
    const siblings = Array.from(el.parentElement?.children ?? []).filter(
      (c) => c.tagName === el!.tagName,
    );
    if (siblings.length > 1) {
      const index = siblings.indexOf(el) + 1;
      selector += `:nth-of-type(${index})`;
    }
    parts.unshift(selector);
    el = el.parentElement;
  }
  return parts.join(' > ');
}

function serializeValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'function') return '[Function]';
  if (value instanceof Element) return `[Element: ${(value as Element).tagName}]`;
  if (Array.isArray(value)) {
    if (value.length > 20) return `[Array(${value.length})]`;
    return value.map(serializeValue);
  }
  if (typeof value === 'object') {
    try {
      const keys = Object.keys(value as object);
      if (keys.length > 30) return `[Object(${keys.length} keys)]`;
      const result: Record<string, unknown> = {};
      for (const k of keys.slice(0, 30)) {
        result[k] = serializeValue((value as Record<string, unknown>)[k]);
      }
      return result;
    } catch {
      return String(value);
    }
  }
  return value;
}

function getTypeString(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

// ─── Prototype-based member inference ────────────────────────────────────────
// When cmpMeta$.$members$ is unavailable (lazy/dist output where the HostRef
// WeakMap is private), we fall back to analysing the constructor's prototype.
// Stencil's proxyComponent() always sets up getter/setter pairs for each
// @Prop and @State, and plain function entries for @Method. By subtracting the
// built-in HTMLElement prototype descriptors we are left with component-specific
// members that we can display and read values from.

const BASE_HTML_PROPS = new Set<string>(
  Object.getOwnPropertyNames(HTMLElement.prototype)
    .concat(Object.getOwnPropertyNames(Element.prototype))
    .concat(Object.getOwnPropertyNames(Node.prototype))
    .concat(Object.getOwnPropertyNames(EventTarget.prototype)),
);
// Also exclude Stencil's own infrastructure methods that appear on every component.
const STENCIL_INFRA = new Set([
  'componentWillLoad', 'componentDidLoad', 'componentShouldUpdate',
  'componentWillUpdate', 'componentDidUpdate', 'componentWillRender',
  'componentDidRender', 'componentDidUnload', 'disconnectedCallback',
  'connectedCallback', 'forceUpdate', 'render',
  // Anything we patched
  '__stencilDevtoolsPatched',
]);

function inferMembersFromPrototype(ctor: CustomElementConstructor): Record<string, MemberMeta> {
  const members: Record<string, MemberMeta> = {};
  // Walk up until we hit HTMLElement (stop before built-ins).
  let proto: object | null = ctor.prototype;
  while (proto && proto !== HTMLElement.prototype && proto !== Element.prototype) {
    for (const [name, desc] of Object.entries(Object.getOwnPropertyDescriptors(proto))) {
      if (BASE_HTML_PROPS.has(name) || STENCIL_INFRA.has(name)) continue;
      if (name.startsWith('__') || name === 'constructor') continue;
      if (name in members) continue; // already found on a subclass
      if (desc.get && desc.set) {
        // getter+setter = @Prop or @State (we can't distinguish without cmpMeta$,
        // so we mark as Prop so the UI allows editing).
        members[name] = [MEMBER_FLAGS.Prop];
      } else if (typeof desc.value === 'function') {
        members[name] = [MEMBER_FLAGS.Method];
      }
    }
    proto = Object.getPrototypeOf(proto);
  }
  return members;
}

// ─── Component Serialization ──────────────────────────────────────────────────

function serializeComponent(element: Element, depth: number, parentId: string | null): StencilComponentNode {
  const id = getOrCreateId(element);
  const meta = getRuntimeMeta(element);
  const hostRef = getHostRef(element);
  const instanceValues = hostRef?.$instanceValues$;
  const instance = hostRef?.$lazyInstance$;
  const flags = hostRef?.$flags$ ?? 0;

  // For dist-custom-elements (Stencil v4), properties live directly on the
  // element rather than in a hostRef WeakMap. Fall back to the element itself
  // so props/state are visible even when getHostRef returns null.
  const elProps = element as unknown as Record<string, unknown>;

  // Ensure this component is patched for live updates. Components that were
  // already registered before the hook injected miss the define() interceptor,
  // so we patch them lazily the first time we serialize them.
  const tagNameLower = element.tagName.toLowerCase();
  const ctor = customElements.get(tagNameLower);
  // One-time diagnostic: log which metadata source applies for this component.
  if (!elementToId.has(element)) {
    const hasCmpMeta = !!(meta?.$members$);
    const hasHostRefMeta = !!(hostRef?.$cmpMeta$);
    const hasCtorMeta = !!(ctor && (ctor as unknown as Record<string, unknown>)['cmpMeta$']);
    diag('info', `<${tagNameLower}> meta sources — cmpMeta$.$members$: ${hasCmpMeta}, hostRef.$cmpMeta$: ${hasHostRefMeta}, ctor.cmpMeta$: ${hasCtorMeta}`);
  }
  if (ctor) {
    const proto = ctor.prototype as Record<string, unknown>;
    if (!proto['__stencilDevtoolsPatched'] && isStencilConstructor(ctor)) {
      patchConstructor(tagNameLower, ctor);
    }
  }

  const props: StencilProp[] = [];
  const states: StencilState[] = [];
  const methods: StencilMethod[] = [];

  // Resolve the member map: prefer the authoritative cmpMeta$.$members$, fall
  // back to prototype-inferred members when the runtime meta is unavailable
  // (e.g. Stencil's lazy/dist output where cmpMeta$ lives in a private WeakMap).
  const membersFromMeta = meta?.$members$;
  const members: Record<string, MemberMeta> = membersFromMeta
    ?? (ctor ? inferMembersFromPrototype(ctor) : {});

  if (!membersFromMeta && Object.keys(members).length > 0) {
    diag('info', `<${element.tagName.toLowerCase()}> using prototype-inferred members (no cmpMeta$.$members$ available)`);
  }

  for (const [name, memberMeta] of Object.entries(members)) {
    const [memberFlags] = memberMeta;
    // Value resolution priority:
    //   1. Stencil's internal instanceValues Map (lazy-load / www output)
    //   2. $lazyInstance$ (www output class instance)
    //   3. Element property getter (works for all output targets after proxyComponent)
    const rawValue = instanceValues?.get(name) ?? instance?.[name] ?? elProps[name];
    const value = serializeValue(rawValue);
    const type = getTypeString(rawValue);

    if (memberFlags & MEMBER_FLAGS.Method) {
      methods.push({ name });
    } else if (memberFlags & MEMBER_FLAGS.State) {
      states.push({ name, value });
    } else if (memberFlags & MEMBER_FLAGS.Prop) {
      props.push({
        name,
        type,
        value,
        mutable: !!(memberFlags & MEMBER_FLAGS.Mutable),
        reflect: !!(memberFlags & MEMBER_FLAGS.ReflectAttr),
      });
    }
  }

  const events: StencilEvent[] = (meta?.$events$ ?? []).map((e) => ({
    name: e.$name$,
    bubbles: !!(e.$flags$ & EVENT_FLAGS.Bubbles),
    cancelable: !!(e.$flags$ & EVENT_FLAGS.Cancelable),
    composed: !!(e.$flags$ & EVENT_FLAGS.Composed),
  }));

  const listeners: StencilListener[] = (meta?.$listeners$ ?? []).map((l) => ({
    name: l.$name$,
    target: l.$target$,
    capture: !!(l.$flags$ & LISTENER_FLAGS.Capture),
    passive: !!(l.$flags$ & LISTENER_FLAGS.Passive),
  }));

  const watchers: StencilWatcher[] = [];
  if (meta?.$watchers$) {
    for (const [propName, methodNames] of Object.entries(meta.$watchers$)) {
      for (const methodName of methodNames) {
        watchers.push({ propName, methodName });
      }
    }
  }

  // Find direct Stencil child components
  const childElements = findStencilChildren(element);
  const childIds = childElements.map((c) => getOrCreateId(c));

  // isRendered: use Stencil's host flag if we have a hostRef, otherwise fall
  // back to the 'hydrated' class that Stencil adds after first render.
  const isRendered = hostRef
    ? !!(flags & HOST_FLAGS.hasRendered)
    : element.classList.contains('hydrated');

  return {
    id,
    tagName: element.tagName.toLowerCase(),
    displayName: getDisplayName(element),
    domPath: getCssPath(element),
    depth,
    childIds,
    parentId,
    hasShadowRoot: !!element.shadowRoot,
    isRendered,
    props,
    states,
    methods,
    events,
    listeners,
    watchers,
  };
}

function findStencilChildren(parent: Element): Element[] {
  const results: Element[] = [];
  const roots: (Element | ShadowRoot)[] = [parent];
  if (parent.shadowRoot) roots.push(parent.shadowRoot);

  for (const root of roots) {
    for (const child of Array.from(root.children)) {
      if (isStencilComponent(child)) {
        results.push(child);
      } else {
        // recurse into non-stencil children to find nested stencil components
        results.push(...findStencilChildren(child));
      }
    }
  }
  return results;
}

function collectAllNodes(
  element: Element,
  depth: number,
  parentId: string | null,
  nodes: StencilComponentNode[],
) {
  const node = serializeComponent(element, depth, parentId);
  // Keep position metadata in sync so COMPONENT_UPDATED can use correct values.
  idToDepth.set(node.id, depth);
  idToParentId.set(node.id, parentId);
  nodes.push(node);

  // Attach a shadow root observer so re-renders are detected even when
  // componentDidRender patching doesn't reach the lazy-loaded class instance.
  startObservingShadowRoot(element);

  for (const child of findStencilChildren(element)) {
    collectAllNodes(child, depth + 1, node.id, nodes);
  }
}

function buildComponentTree(): { nodes: StencilComponentNode[]; rootIds: string[] } {
  // Registry-based discovery: query only known Stencil tag names.
  // This is far cheaper than querySelectorAll('*') and never misidentifies
  // non-Stencil elements. Note: querySelectorAll does not pierce shadow DOM,
  // which is intentional — shadow-DOM children are found by the recursive
  // findStencilChildren() walk inside collectAllNodes().
  const stencilElements: Element[] = [];
  for (const tagName of stencilRegistry.keys()) {
    stencilElements.push(...Array.from(document.querySelectorAll(tagName)));
  }

  // Determine roots: elements that have no Stencil ancestor in the light DOM.
  // (A Stencil component inside another's shadow DOM won't appear in the flat
  // querySelectorAll list, so it won't interfere with root detection.)
  const elementSet = new Set(stencilElements);
  const rootElements = stencilElements.filter((el) => {
    let parent = el.parentElement;
    while (parent) {
      if (elementSet.has(parent)) return false;
      parent = parent.parentElement;
    }
    return true;
  });

  const nodes: StencilComponentNode[] = [];
  for (const root of rootElements) {
    collectAllNodes(root, 0, null, nodes);
  }

  diag('info', `Tree built: ${stencilRegistry.size} registered tag(s), ${stencilElements.length} instance(s) in light DOM, ${nodes.length} total nodes, ${rootElements.length} root(s)`);

  return { nodes, rootIds: rootElements.map(getOrCreateId) };
}

// ─── Message Sending ──────────────────────────────────────────────────────────

function sendToPanel(message: HookMessage) {
  window.postMessage(
    { ...message, source: 'stencil-devtools-hook' },
    '*',
  );
}

// ─── Diagnostic Logging ───────────────────────────────────────────────────────

const loggedTags = new Set<string>();

function diag(level: 'info' | 'warn' | 'error', message: string) {
  sendToPanel({
    type: 'DIAG_LOG',
    level,
    tag: 'hook',
    message,
    timestamp: Date.now(),
    source: 'stencil-devtools-hook',
  });
}

function diagDetection(tagName: string, reason: string) {
  if (loggedTags.has(tagName)) return;
  loggedTags.add(tagName);
  diag('info', `<${tagName}> detected via ${reason}`);
}

// ─── Live update helpers ──────────────────────────────────────────────────────

// Shadow roots we are already observing — one observer per shadow root.
const observedShadowRoots = new WeakSet<ShadowRoot>();

// Pending per-element update timers — debounce rapid mutations (e.g. batched
// prop changes) into a single COMPONENT_UPDATED message.
const pendingUpdates = new Map<Element, ReturnType<typeof setTimeout>>();

function scheduleComponentUpdate(element: Element) {
  if (pendingUpdates.has(element)) return;
  const timer = setTimeout(() => {
    pendingUpdates.delete(element);
    const id = elementToId.get(element);
    if (!id) return; // element was removed from tree
    const depth = idToDepth.get(id) ?? 0;
    const parentId = idToParentId.get(id) ?? null;
    const node = serializeComponent(element, depth, parentId);
    sendToPanel({ type: 'COMPONENT_UPDATED', node, source: 'stencil-devtools-hook' });
  }, 50);
  pendingUpdates.set(element, timer);
}

// Attach a MutationObserver to a component's shadow root.
//
// Two cases handled differently:
//   childList mutations  → structural change (new/removed Stencil children) →
//                          rebuild the whole tree so new nodes get added to the panel
//   attribute/text only  → re-render with same structure → targeted COMPONENT_UPDATED
//
// This also handles shadow-DOM removals of tracked nodes, which the main document
// observer never sees because MutationObserver does not pierce shadow boundaries.
function startObservingShadowRoot(element: Element) {
  const shadow = element.shadowRoot;
  if (!shadow || observedShadowRoots.has(shadow)) return;
  observedShadowRoots.add(shadow);

  new MutationObserver((mutations) => {
    let structuralChange = false;

    for (const mutation of mutations) {
      if (mutation.type !== 'childList') continue;
      structuralChange = true;

      // Clean up any tracked Stencil nodes that were removed from this shadow root.
      for (const node of Array.from(mutation.removedNodes)) {
        if (node instanceof Element && elementToId.has(node)) {
          const id = elementToId.get(node)!;
          sendToPanel({ type: 'COMPONENT_REMOVED', id, source: 'stencil-devtools-hook' });
          idToElement.delete(id);
          elementToId.delete(node);
          pendingUpdates.delete(node);
        }
      }
    }

    if (structuralChange) {
      // New or removed children in the shadow root — rebuild the full tree so
      // the panel can add/remove nodes it doesn't know about yet.
      scheduleTreeRebuild(`shadow childList change in <${element.tagName.toLowerCase()}>`);
    } else {
      // Only attribute/text mutations — just a re-render with the same structure.
      scheduleComponentUpdate(element);
    }
  }).observe(shadow, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  });
}

// ─── DOM Mutation Observer ────────────────────────────────────────────────────

function startMutationObserver() {
  const observer = new MutationObserver((mutations) => {
    let treeChanged = false;
    for (const mutation of mutations) {
      // ── New / removed elements ──────────────────────────────────────────────
      for (const node of Array.from(mutation.addedNodes)) {
        if (!(node instanceof Element)) continue;
        // For lazy/dist output, the registry may not yet contain the tag.
        // Try a lazy backfill for this specific element before checking.
        const tag = node.tagName.toLowerCase();
        if (tag.includes('-') && !stencilRegistry.has(tag)) {
          const ctor = customElements.get(tag);
          if (ctor) {
            const elAny = node as unknown as Record<string, unknown>;
            const isStencilEl = addToRegistry(tag, ctor) || (
              elAny['s-lr'] !== undefined ||
              elAny['s-id'] !== undefined ||
              elAny['s-cr'] !== undefined ||
              node.classList.contains('hydrated') ||
              node.classList.contains(`sc-${tag}-h`) ||
              getHostRef(node) !== null
            );
            if (isStencilEl && !stencilRegistry.has(tag)) {
              const meta = (ctor as unknown as Record<string, unknown>)['cmpMeta$'] as StencilRuntimeMeta | undefined;
              stencilRegistry.set(tag, meta ?? ({} as StencilRuntimeMeta));
              const proto = ctor.prototype as Record<string, unknown>;
              if (!proto['__stencilDevtoolsPatched']) patchConstructor(tag, ctor);
            }
          }
        }
        if (isStencilComponent(node)) treeChanged = true;
      }

      for (const node of Array.from(mutation.removedNodes)) {
        if (node instanceof Element && elementToId.has(node)) {
          const id = elementToId.get(node)!;
          sendToPanel({ type: 'COMPONENT_REMOVED', id, source: 'stencil-devtools-hook' });
          idToElement.delete(id);
          elementToId.delete(node);
          pendingUpdates.delete(node);
        }
      }

      // ── Attribute changes ───────────────────────────────────────────────────
      if (mutation.type === 'attributes') {
        const target = mutation.target;
        if (!(target instanceof Element)) continue;
        const tagName = target.tagName.toLowerCase();
        if (!tagName.includes('-')) continue;

        if (mutation.attributeName === 'class' && target.classList.contains('hydrated') && !elementToId.has(target)) {
          // Component just hydrated for the first time — add to tree.
          treeChanged = true;
        } else if (elementToId.has(target)) {
          // Attribute changed on a tracked Stencil element — likely a reflected
          // @Prop update. Send a targeted COMPONENT_UPDATED instead of rebuilding.
          scheduleComponentUpdate(target);
        }
      }
    }
    if (treeChanged) {
      scheduleTreeRebuild('MutationObserver');
    }
  });

  // Watch the full light DOM. We don't pierce shadow DOM here — that's handled
  // by per-component shadow root observers set up in collectAllNodes().
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    // No attributeFilter — we need to catch all reflected prop changes, not just 'class'.
  });
}

// ─── Define Interceptor + Tree-Rebuild ───────────────────────────────────────

// Debounce timer for tree rebuilds triggered by customElements.define.
let defineRebuildTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleTreeRebuild(trigger?: string) {
  if (defineRebuildTimer) clearTimeout(defineRebuildTimer);
  defineRebuildTimer = setTimeout(() => {
    defineRebuildTimer = null;
    diag('info', `Rebuilding tree (trigger: ${trigger ?? 'unknown'})`);
    const { nodes, rootIds } = buildComponentTree();
    sendToPanel({ type: 'COMPONENT_TREE', nodes, rootIds, source: 'stencil-devtools-hook' });
  }, 50);
}

function isStencilConstructor(ctor: CustomElementConstructor): boolean {
  const c = ctor as unknown as Record<string, unknown>;
  return !!(c['cmpMeta$'] || c['__stencil'] || c['is']);
}

function addToRegistry(name: string, ctor: CustomElementConstructor): boolean {
  const ctorAny = ctor as unknown as Record<string, unknown>;
  const meta = ctorAny['cmpMeta$'] as StencilRuntimeMeta | undefined;

  if (meta) {
    stencilRegistry.set(name, meta);
    return true;
  }
  // Stencil builds that don't expose cmpMeta$ directly on the constructor
  // (e.g. some dist-custom-elements configurations) still carry __stencil or is.
  if (ctorAny['__stencil'] || ctorAny['is']) {
    stencilRegistry.set(name, {} as StencilRuntimeMeta); // placeholder; getRuntimeMeta falls back to ctor
    return true;
  }
  return false;
}

// Installed immediately at module evaluation time (before init / DOMContentLoaded)
// so we capture every customElements.define() call, including those from Stencil's
// lazy loader that fires during or just after HTML parsing.
function installDefineInterceptor() {
  const originalDefine = customElements.define.bind(customElements);

  (customElements as unknown as { define: typeof originalDefine }).define = function (
    name: string,
    constructor: CustomElementConstructor,
    options?: ElementDefinitionOptions,
  ) {
    const isStencil = addToRegistry(name, constructor);
    if (isStencil) {
      diag('info', `Registry: <${name}> registered at define() time`);
      const proto = constructor.prototype as Record<string, unknown>;
      if (!proto['__stencilDevtoolsPatched']) {
        patchConstructor(name, constructor);
      }
      scheduleTreeRebuild(`define:${name}`);
    }
    return originalDefine(name, constructor, options);
  };
}

// Catches Stencil components that were already registered (via customElements.define)
// before injected-hook.js finished loading. This happens when Stencil's runtime is
// in the same bundle as the page HTML and executes synchronously during parsing,
// beating our script tag to the punch.
//
// Two-tier detection strategy:
//   1. Constructor markers  — cmpMeta$, __stencil, is  (compile-time, reliable)
//   2. Element-level markers — s-lr, s-id, hydrated, sc-*-h  (runtime, fallback)
// Stencil's dist/lazy output targets don't always expose cmpMeta$ directly on the
// constructor, so element-level markers are essential as a second pass.
function backfillRegistry() {
  const seen = new Set<string>();
  const existing = Array.from(document.querySelectorAll('*'));
  let added = 0;

  for (const el of existing) {
    const tag = el.tagName.toLowerCase();
    if (!tag.includes('-') || seen.has(tag) || stencilRegistry.has(tag)) continue;
    seen.add(tag);

    const ctor = customElements.get(tag);
    if (!ctor) continue;

    // Tier 1: constructor-level markers
    if (addToRegistry(tag, ctor)) {
      const proto = ctor.prototype as Record<string, unknown>;
      if (!proto['__stencilDevtoolsPatched']) patchConstructor(tag, ctor);
      added++;
      diag('info', `Backfill: <${tag}> added via constructor markers`);
      continue;
    }

    // Tier 2: element-level runtime markers written by Stencil's runtime.
    // These are present even when the constructor doesn't expose cmpMeta$.
    const elAny = el as unknown as Record<string, unknown>;
    const hasRuntimeMarker = (
      elAny['s-lr'] !== undefined ||
      elAny['s-id'] !== undefined ||
      elAny['s-cr'] !== undefined ||
      el.classList.contains('hydrated') ||
      el.classList.contains(`sc-${tag}-h`) ||
      getHostRef(el) !== null
    );

    if (hasRuntimeMarker) {
      // Use cmpMeta$ if accessible, otherwise store a placeholder so the registry
      // still drives querySelectorAll. getRuntimeMeta() will re-check the ctor.
      const meta = (ctor as unknown as Record<string, unknown>)['cmpMeta$'] as StencilRuntimeMeta | undefined;
      stencilRegistry.set(tag, meta ?? ({} as StencilRuntimeMeta));
      const proto = ctor.prototype as Record<string, unknown>;
      if (!proto['__stencilDevtoolsPatched']) patchConstructor(tag, ctor);
      added++;
      diag('info', `Backfill: <${tag}> added via element-level runtime markers`);
    }
  }

  diag('info', `Backfill complete: ${added} added, registry now has ${stencilRegistry.size} tag(s)`);
}

function patchConstructor(tagName: string, ctor: CustomElementConstructor) {
  const proto = ctor.prototype as Record<string, unknown>;

  const originalWillRender = proto['componentWillRender'] as (() => void) | undefined;
  const originalDidRender = proto['componentDidRender'] as (() => void) | undefined;

  proto['componentWillRender'] = function (this: Element) {
    if (isProfiling) {
      const id = getOrCreateId(this as unknown as Element);
      activeRenderTimings.set(id, performance.now());
      // Snapshot instanceValues for diff
      const hostRef = getHostRef(this as unknown as Element);
      if (hostRef?.$instanceValues$) {
        prevInstanceValues.set(
          this as unknown as Element,
          new Map(hostRef.$instanceValues$),
        );
      }
    }
    return originalWillRender?.call(this);
  };

  proto['componentDidRender'] = function (this: Element) {
    if (isProfiling) {
      const element = this as unknown as Element;
      const id = getOrCreateId(element);
      const startTime = activeRenderTimings.get(id);
      if (startTime !== undefined) {
        const duration = performance.now() - startTime;
        activeRenderTimings.delete(id);

        const changedProps: ChangedValue[] = [];
        const hostRef = getHostRef(element);
        if (hostRef?.$instanceValues$ && prevInstanceValues.has(element)) {
          const prev = prevInstanceValues.get(element)!;
          for (const [k, newVal] of hostRef.$instanceValues$) {
            const oldVal = prev.get(k);
            if (oldVal !== newVal) {
              changedProps.push({
                name: k,
                oldValue: serializeValue(oldVal),
                newValue: serializeValue(newVal),
              });
            }
          }
        }

        const node = serializeComponent(element, 0, null);
        pendingCommitRenders.set(id, {
          componentId: id,
          tagName: element.tagName.toLowerCase(),
          selfDuration: duration,
          totalDuration: duration, // refined below
          depth: node.depth,
          didRender: true,
          changedProps,
        });

        // Debounce commit flush
        if (commitTimer) clearTimeout(commitTimer);
        commitTimer = setTimeout(flushCommit, 16);

        // Highlight updates
        if (highlightUpdatesEnabled) {
          sendToPanel({
            type: 'HIGHLIGHT_UPDATE',
            componentId: id,
            duration,
            source: 'stencil-devtools-hook',
          });
        }
      }
    }

    // Update component in panel — use tracked depth/parentId so the node's
    // structural position is preserved correctly in the panel store.
    const element = this as unknown as Element;
    const existingId = elementToId.get(element);
    const depth = existingId !== undefined ? (idToDepth.get(existingId) ?? 0) : 0;
    const parentId = existingId !== undefined ? (idToParentId.get(existingId) ?? null) : null;
    const node = serializeComponent(element, depth, parentId);
    sendToPanel({ type: 'COMPONENT_UPDATED', node, source: 'stencil-devtools-hook' });

    return originalDidRender?.call(this);
  };

  proto['__stencilDevtoolsPatched'] = true;
  diag('info', `Patched lifecycle for <${tagName}>`);
}

function flushCommit() {
  if (pendingCommitRenders.size === 0) return;
  const renders = Array.from(pendingCommitRenders.values());
  pendingCommitRenders.clear();

  const totalDuration = renders.reduce((sum, r) => sum + r.selfDuration, 0);
  const commit: Commit = {
    id: ++currentCommitId,
    timestamp: Date.now(),
    duration: totalDuration,
    renders,
  };
  sendToPanel({ type: 'COMMIT', commit, source: 'stencil-devtools-hook' });
}

// ─── Command Handler ──────────────────────────────────────────────────────────

function handleCommand(command: PanelCommand) {
  switch (command.type) {
    case 'GET_COMPONENT_TREE': {
      diag('info', 'Tree requested by panel');
      const { nodes, rootIds } = buildComponentTree();
      sendToPanel({ type: 'COMPONENT_TREE', nodes, rootIds, source: 'stencil-devtools-hook' });
      break;
    }

    case 'SET_PROP': {
      const element = idToElement.get(command.componentId);
      if (!element) break;
      const el = element as unknown as Record<string, unknown>;
      el[command.propName] = command.value;
      break;
    }

    case 'SET_STATE': {
      const element = idToElement.get(command.componentId);
      if (!element) break;
      // Primary: set via the element's own property setter. In dist-custom-elements
      // (Stencil v4) the reactive @State() setter is directly on the element and
      // properly triggers re-renders through Stencil's scheduler.
      (element as unknown as Record<string, unknown>)[command.stateName] = command.value;
      // Secondary: also update $instanceValues$ if accessible, so lazy-loaded
      // (www) components get the value synced in Stencil's internal Map too.
      const hostRef = getHostRef(element);
      if (hostRef?.$instanceValues$) {
        hostRef.$instanceValues$.set(command.stateName, command.value);
        const instance = hostRef.$lazyInstance$;
        if (instance) {
          (instance as Record<string, unknown>)[command.stateName] = command.value;
        }
      }
      break;
    }

    case 'CALL_METHOD': {
      const element = idToElement.get(command.componentId);
      if (!element) break;
      const el = element as unknown as Record<string, unknown>;
      const method = el[command.methodName];
      if (typeof method === 'function') {
        (method as (...args: unknown[]) => unknown).call(element, ...command.args);
      }
      break;
    }

    case 'START_PROFILING': {
      isProfiling = true;
      currentCommitId = 0;
      pendingCommitRenders.clear();
      prevInstanceValues = new WeakMap();
      // Patch already-registered components
      patchRegisteredComponents();
      break;
    }

    case 'STOP_PROFILING': {
      isProfiling = false;
      break;
    }

    case 'HIGHLIGHT_ELEMENT': {
      const element = idToElement.get(command.componentId);
      if (!element) break;
      showHighlightOverlay(element);
      break;
    }

    case 'CLEAR_HIGHLIGHT': {
      removeHighlightOverlay();
      break;
    }

    case 'SELECT_CONSOLE': {
      const element = idToElement.get(command.componentId);
      if (element) {
        (window as unknown as Record<string, unknown>)['$s'] = element;
        (window as unknown as Record<string, unknown>)['$si'] = getHostRef(element)?.$lazyInstance$;
      }
      break;
    }

    case 'TOGGLE_HIGHLIGHT_UPDATES': {
      highlightUpdatesEnabled = command.enabled;
      break;
    }
  }
}

function patchRegisteredComponents() {
  // Ensure the registry is up to date before iterating.
  backfillRegistry();
  for (const tagName of stencilRegistry.keys()) {
    const ctor = customElements.get(tagName);
    if (!ctor) continue;
    const proto = ctor.prototype as Record<string, unknown>;
    if (!proto['__stencilDevtoolsPatched']) {
      patchConstructor(tagName, ctor);
    }
  }
}

// ─── Highlight Overlay ────────────────────────────────────────────────────────

let overlayEl: HTMLElement | null = null;
let overlayTarget: Element | null = null;

function updateOverlayPosition() {
  if (!overlayEl || !overlayTarget) return;
  const rect = overlayTarget.getBoundingClientRect();
  // Hide overlay when target is off-screen rather than showing a stale position.
  if (rect.width === 0 && rect.height === 0) {
    overlayEl.style.display = 'none';
    return;
  }
  overlayEl.style.display = '';
  overlayEl.style.top = `${rect.top}px`;
  overlayEl.style.left = `${rect.left}px`;
  overlayEl.style.width = `${rect.width}px`;
  overlayEl.style.height = `${rect.height}px`;
}

function showHighlightOverlay(element: Element) {
  // Reuse existing overlay element to avoid layout thrash on rapid hover changes.
  if (!overlayEl) {
    const overlay = document.createElement('div');
    overlay.id = '__stencil_devtools_overlay__';
    overlay.style.cssText = `
      position: fixed;
      background: rgba(104, 182, 255, 0.15);
      border: 2px solid rgba(104, 182, 255, 0.8);
      pointer-events: none;
      z-index: 2147483647;
      border-radius: 2px;
      box-sizing: border-box;
      transition: top 0.05s, left 0.05s, width 0.05s, height 0.05s;
    `;
    document.documentElement.appendChild(overlay);
    overlayEl = overlay;

    // Keep the overlay in sync when the page is resized or scrolled.
    window.addEventListener('resize', updateOverlayPosition, { passive: true });
    window.addEventListener('scroll', updateOverlayPosition, { passive: true, capture: true });
  }
  overlayTarget = element;
  updateOverlayPosition();
}

function removeHighlightOverlay() {
  if (overlayEl) {
    overlayEl.remove();
    overlayEl = null;
    overlayTarget = null;
    window.removeEventListener('resize', updateOverlayPosition);
    window.removeEventListener('scroll', updateOverlayPosition, { capture: true } as EventListenerOptions);
  }
}

// ─── Window Message Bridge ────────────────────────────────────────────────────

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const data = event.data as { source?: string; payload?: PanelCommand };
  if (data?.source !== 'stencil-devtools-content') return;
  if (data.payload) handleCommand(data.payload);
});

// ─── Global Hook Interface ────────────────────────────────────────────────────

interface WindowWithHook {
  __STENCIL_DEVTOOLS_HOOK__?: {
    getHostRef?: (el: Element) => HostRef | null;
    version?: string;
  };
}

// Install a global hook that Stencil's runtime can use
(window as unknown as WindowWithHook).__STENCIL_DEVTOOLS_HOOK__ = {
  version: '0.1.0',
  getHostRef: (el: Element) => getHostRef(el),
};

// ─── Init ─────────────────────────────────────────────────────────────────────

function init() {
  diag('info', `Hook loaded (readyState: ${document.readyState}, registry: ${stencilRegistry.size} tag(s) already captured)`);
  startMutationObserver();

  const maxAttempts = 6;
  function scanWithRetry(attemptsLeft: number, delay: number) {
    const attempt = maxAttempts - attemptsLeft + 1;

    // Backfill catches any Stencil components already in the DOM that
    // registered before our define() interceptor was installed.
    backfillRegistry();

    diag('info', `Scan attempt ${attempt}/${maxAttempts + 1} (registry: ${stencilRegistry.size} tag(s), delay: ${delay}ms)`);
    const { nodes, rootIds } = buildComponentTree();
    sendToPanel({ type: 'COMPONENT_TREE', nodes, rootIds, source: 'stencil-devtools-hook' });
    if (nodes.length === 0 && attemptsLeft > 0) {
      diag('warn', `No components found on attempt ${attempt}, retrying in ${delay}ms`);
      setTimeout(() => scanWithRetry(attemptsLeft - 1, Math.min(delay * 2, 2000)), delay);
    } else if (nodes.length > 0) {
      diag('info', `Found ${nodes.length} components on attempt ${attempt}`);
    } else {
      diag('warn', 'All scan attempts exhausted with 0 components found');
    }
  }

  const start = () => scanWithRetry(maxAttempts, 150);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    setTimeout(start, 50);
  }
}

// Install the define() interceptor immediately — before DOMContentLoaded and
// before any Stencil bundles execute — so no component registration is missed.
installDefineInterceptor();

init();
