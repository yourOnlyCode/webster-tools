# Stencil DevTools

A Chrome DevTools extension for inspecting and profiling **StencilJS web components** — the equivalent of React DevTools, built specifically for Stencil.

---

## Features

### Components Tab
- **Component tree** — hierarchical view of every Stencil component on the page, matching DOM nesting (including shadow DOM children)
- **Props inspector** — view name, type, value; inline-edit strings/numbers/booleans live
- **State inspector** — view and edit internal `@State()` values
- **Methods** — call any `@Method()` with arguments, right from the panel
- **Events** — see all `@Event()` definitions with `bubbles`, `composed`, `cancelable` flags
- **Listeners** — see all `@Listen()` bindings with their targets and flags
- **Watchers** — see all `@Watch()` property → method mappings
- **Console shortcut** — selected component exposed as `$s` (instance as `$si`) in DevTools console
- **Highlight** — hover or select a component to flash a blue overlay on the page element; overlay tracks scroll and resize
- **Search** — filter the tree by tag name or class name
- **Keyboard navigation** — arrow keys to move through the tree, Escape to deselect
- **Resizable detail pane** — drag the divider between the tree and the inspector

### Profiler Tab
- **Record/Stop** — capture render timing data during a session
- **Commit timeline** — horizontal bar chart of all render commits (green = fast, yellow = medium, red = slow)
- **Flamegraph** — hierarchical render breakdown per commit, click to zoom, gray bars = did not render
- **Ranked chart** — flat list sorted slowest → fastest for quick bottleneck identification
- **"Why did this render?"** — per-component diff of which prop/state changed and old vs. new value
- **Highlight updates** — flash colored borders on components as they re-render in real time
- **Export/Import** — save recordings as JSON and reload them later (with validation on import)

### Diagnostic Log
- Collapsible log pane showing timestamped messages from the hook, store, and content script
- Invaluable for debugging detection failures and message flow issues

---

## Architecture

```
Inspected Page (MAIN world)
  injected-hook.js
    ├── Intercepts customElements.define() to build a Stencil component registry
    ├── Reads HostRef internals (props, state, methods, events, listeners, watchers)
    ├── Patches componentWillRender / componentDidRender for profiling
    ├── Runs MutationObservers on light DOM + each shadow root for live updates
    └── postMessage ↔ content-script

Extension (isolated world / background)
  content-script.js
    ├── Injects injected-hook.js into MAIN world
    └── chrome.runtime.Port relay ↔ service-worker

  service-worker.js (MV3 background)
    ├── Routes messages: content-script ↔ panel (tab-scoped ports)
    ├── Auto-injects content script if panel opens without one
    └── Keep-alive alarm to prevent SW termination

  panel.html / panel.js (React UI)
    ├── Components tab — tree, detail inspector, search, prop editor
    ├── Profiler tab — commit timeline, flamegraph, ranked chart
    └── Diagnostic log pane
```

### StencilJS Introspection

The hook reads the `HostRef` stored on each component element (Stencil's internal structure):

```ts
const hostRef = element.__stencil$hostRef
const instance = hostRef.$lazyInstance$        // class instance
const values   = hostRef.$instanceValues$      // Map of prop/state values
const flags    = hostRef.$flags$               // bitmask (rendered, connected, etc.)
```

Component metadata (types, events, listeners, watchers) is read from `cmpMeta$` — either
on the custom element constructor (`dist-custom-elements` output) or via `hostRef.$cmpMeta$`
(`dist` / lazy output). When `cmpMeta$.$members$` is unavailable, members are inferred
from the constructor's prototype by diffing against `HTMLElement.prototype`.

### Component Detection

Stencil components are detected through a multi-tier strategy:

1. **`customElements.define()` interceptor** — captures every registration at define time
2. **Registry backfill** — scans existing DOM for components registered before the hook loaded
3. **Element-level runtime markers** — `s-lr`, `s-id`, `s-cr`, `hydrated` class, `sc-{tag}-h` — used as a fallback for components inside shadow DOM that can't be found by `querySelectorAll`

---

## Development

### Prerequisites
- Node.js 18+
- Chrome

### Setup

```bash
npm install
npm run dev        # watch mode — rebuilds on file change
npm run build      # production build
npm run typecheck  # TypeScript type checking (no emit)
```

### Load in Chrome
1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** → select the `dist/` folder
4. Open any page that uses StencilJS components
5. Open DevTools → **Stencil** tab

### Project Structure

```
src/
├── shared/
│   └── types.ts                  # TypeScript interfaces shared across all contexts
├── injected-hook/
│   └── index.ts                  # MAIN world hook — Stencil runtime introspection
├── content-script/
│   └── index.ts                  # Isolated world — injects hook, relays messages
├── devtools-page/
│   ├── index.html
│   └── index.ts                  # Creates the "Stencil" DevTools panel
├── service-worker/
│   └── index.ts                  # MV3 background — port routing between tabs
└── panel/
    ├── index.html
    ├── index.tsx                  # React entry point
    ├── App.tsx                    # Tab bar, connection status, window blur/focus
    ├── store.ts                   # Central state store + port communication
    ├── hooks/
    │   └── useStore.ts            # React hook for store subscriptions
    ├── styles/
    │   └── globals.css            # CSS custom properties (dark + light mode)
    ├── components/                # Components tab UI
    │   ├── ComponentsPanel.tsx    # Layout: resizable tree + detail panes
    │   ├── ComponentTree.tsx      # Tree view with keyboard nav, hover highlight
    │   ├── ComponentDetail.tsx    # Props/state/methods/events inspector
    │   ├── PropEditor.tsx         # Inline value editor for primitives
    │   ├── SearchBar.tsx          # Filter input
    │   └── DiagnosticLog.tsx      # Collapsible diagnostic message pane
    └── profiler/                  # Profiler tab UI
        ├── ProfilerPanel.tsx      # Record/stop, import/export, tab toggle
        ├── CommitTimeline.tsx     # Commit bar chart
        ├── FlamegraphView.tsx     # Hierarchical render flame chart
        ├── RankedChart.tsx        # Flat sorted-by-duration list
        └── format.ts             # Shared value formatting utilities
```

---

## Tech Stack

| Concern | Choice |
|---|---|
| Bundler | Vite 6 |
| UI | React 19 + CSS Modules |
| Language | TypeScript 5 (strict mode) |
| Extension API | Chrome MV3 |
| Testing | Vitest |

---

## Contributing

### Code style

- **TypeScript strict mode** — `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`
- **React** — functional components only, PascalCase names
- **CSS** — CSS Modules co-located with their component (`Foo.tsx` + `Foo.module.css`), design tokens in `globals.css`
- **Comments** — file-level JSDoc on every `.tsx` / `.ts` file explaining the module's purpose; avoid inline comments that just narrate what the code does
- **Imports** — relative paths (no path aliases); group: 3rd-party → shared types → local modules → CSS

### Adding a new panel component

1. Create `MyComponent.tsx` + `MyComponent.module.css` in the appropriate folder (`components/` or `profiler/`)
2. Add a file-level JSDoc comment explaining what the component does
3. Use `useStore()` with a `useCallback`-wrapped selector for store subscriptions
4. Export the component and import it from the parent panel

### Shared types

All interfaces that cross context boundaries (hook ↔ content-script ↔ panel) live in `src/shared/types.ts`. If you add a new message type:
1. Add the interface to `types.ts`
2. Add it to the `HookMessage` or `PanelCommand` union
3. Handle it in the hook's `handleCommand()` and/or the store's `handleMessage()`

### Building & testing

```bash
npm run build       # full production build
npm run dev         # watch mode
npm run typecheck   # type-check without emitting
npm test            # run tests (vitest)
```

---

## Roadmap

- [ ] iframe support (multi-frame inspection)
- [ ] Firefox support (WebExtensions API)
- [ ] Custom elements manifest integration for richer type info
- [ ] Network request correlation per component
- [ ] Chrome Web Store listing
- [ ] Unit and integration tests
