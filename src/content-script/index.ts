/**
 * Content Script — runs in the isolated world of the inspected page.
 * Responsibilities:
 *   1. Inject injected-hook.js into the page's MAIN world
 *   2. Relay messages from injected-hook → devtools panel (via runtime port)
 *   3. Relay commands from panel → injected-hook (via postMessage)
 */

import type { HookMessage, RelayMessage } from '../shared/types';

// ─── Main-frame guard ─────────────────────────────────────────────────────────
// The manifest uses all_frames:true so Chrome injects this script into every
// iframe too. An iframe (analytics pixel, ad frame, etc.) connects to the
// service worker with the same tabId as the main frame, causing tabPorts.set()
// to overwrite the main-frame port with the iframe's port. All subsequent
// GET_COMPONENT_TREE commands then land in the iframe's near-empty document,
// returning 0 components and clearing the panel.
// Only the top-level frame should inject the hook and own the relay port.
const IN_MAIN_FRAME: boolean = (() => {
  try { return window === window.top; } catch { return false; }
})();

// ─── Extension Context Guard ──────────────────────────────────────────────────

// chrome.runtime.id becomes undefined when the extension is reloaded or
// disabled while this content script is still alive on the page. Calling any
// chrome.runtime API after that throws "Extension context invalidated". Check
// this before every runtime call so we fail silently instead of crashing.
function isContextValid(): boolean {
  return typeof chrome !== 'undefined' && !!chrome.runtime?.id;
}

// ─── Inject Hook into Main World ──────────────────────────────────────────────

function injectHook() {
  if (!isContextValid()) return;
  const script = document.createElement('script');
  script.src = chrome.runtime.getURL('injected-hook.js');
  script.dataset.stencilDevtools = 'true';
  (document.head || document.documentElement).appendChild(script);
  script.addEventListener('load', () => script.remove());
}

// Use a document attribute as the injection guard.
// Unlike the <script data-stencil-devtools> tag (which removes itself after load),
// this attribute persists for the lifetime of the document. When the extension
// context is invalidated (extension reloaded) the disconnect handler removes it,
// so a freshly programmatically-injected content script can take over cleanly.
const HOOK_ATTR = 'data-stencil-devtools';
if (IN_MAIN_FRAME && !document.documentElement.hasAttribute(HOOK_ATTR)) {
  document.documentElement.setAttribute(HOOK_ATTR, '');
  injectHook();
}

// ─── Port to DevTools Page ────────────────────────────────────────────────────

let devtoolsPort: chrome.runtime.Port | null = null;

function connectToDevtools() {
  if (!isContextValid()) return; // extension was reloaded — stop the retry loop

  try {
    devtoolsPort = chrome.runtime.connect({ name: 'stencil-devtools-content' });
  } catch {
    // Context became invalid between the guard check and the connect call
    return;
  }

  devtoolsPort.onMessage.addListener((message: RelayMessage) => {
    // Forward commands from panel → page
    if (message.source === 'stencil-devtools-page') {
      window.postMessage(
        { source: 'stencil-devtools-content', payload: message.payload },
        '*',
      );
    }
  });

  devtoolsPort.onDisconnect.addListener(() => {
    devtoolsPort = null;
    if (!isContextValid()) {
      // Extension was reloaded/disabled — release the injection guard so a
      // freshly injected content script (from the new extension version) can
      // re-run without thinking a relay is already active.
      document.documentElement.removeAttribute(HOOK_ATTR);
      return; // stop the reconnect loop
    }
    // Normal disconnect (devtools closed/reopened) — reconnect.
    setTimeout(connectToDevtools, 1000);
  });
}

if (IN_MAIN_FRAME) {
  connectToDevtools();
}

// ─── Relay Hook Messages → DevTools Panel ────────────────────────────────────

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const data = event.data as { source?: string } & HookMessage;
  if (data?.source !== 'stencil-devtools-hook') return;
  if (!devtoolsPort) return;

  try {
    const relay: RelayMessage = {
      source: 'stencil-devtools-content',
      payload: data,
    };
    devtoolsPort.postMessage(relay);
  } catch {
    // Port became invalid (extension reloaded) — drop the message
    devtoolsPort = null;
  }
});

// ─── Page Navigation Handling ─────────────────────────────────────────────────

// Re-inject only on back/forward cache restores (event.persisted === true).
// On initial load pageshow also fires, but we already injected above so skip it.
// Without the persisted check, two concurrent hook instances would run with
// separate WeakMaps and state, corrupting the component tree.
if (IN_MAIN_FRAME) {
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      injectHook();
    }
  });
}
