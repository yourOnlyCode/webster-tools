/**
 * Service Worker — MV3 background script.
 *
 * Port naming convention:
 *   stencil-devtools-content   → content script in a tab (sender.tab.id identifies the tab)
 *   stencil-devtools-panel-N   → DevTools panel for tab N (N = inspectedWindow.tabId)
 *
 * The service worker bridges the two for each tab:
 *   content script → panel  (hook messages / tree updates)
 *   panel → content script  (commands: GET_COMPONENT_TREE, SET_PROP, …)
 */

import type { RelayMessage } from '../shared/types';

// tabId → content-script port
const tabPorts = new Map<number, chrome.runtime.Port>();
// tabId → panel port
const panelPorts = new Map<number, chrome.runtime.Port>();

// ── Keep-alive ────────────────────────────────────────────────────────────────
// MV3 service workers are terminated after ~30 s of inactivity, which drops
// all port state. An alarm every 25 s prevents that while the extension is in use.
chrome.alarms.create('keepAlive', { periodInMinutes: 0.4 });
chrome.alarms.onAlarm.addListener(() => { /* no-op — just keeps the SW alive */ });

// ── Helpers ───────────────────────────────────────────────────────────────────

const GET_TREE: RelayMessage = {
  source: 'stencil-devtools-page',
  payload: { type: 'GET_COMPONENT_TREE' },
};

// ── Port routing ──────────────────────────────────────────────────────────────

chrome.runtime.onConnect.addListener((port) => {
  // ── Content script connecting from a tab ──────────────────────────────────
  if (port.name === 'stencil-devtools-content') {
    const tabId = port.sender?.tab?.id;
    const frameId = port.sender?.frameId;
    // Reject connections that are explicitly from a sub-frame (frameId > 0).
    // frameId is 0 for the main frame and positive for child frames.
    // If frameId is undefined Chrome didn't populate it — allow through rather
    // than accidentally blocking the main frame.
    if (tabId === undefined) return;
    if (frameId !== undefined && frameId !== 0) return;

    tabPorts.set(tabId, port);

    // Hook messages → panel
    port.onMessage.addListener((message: RelayMessage) => {
      panelPorts.get(tabId)?.postMessage(message);
    });

    port.onDisconnect.addListener(() => {
      tabPorts.delete(tabId);
    });

    // If the panel is already open for this tab, ask the hook for the current
    // tree. This handles the case where the page was refreshed (new content
    // script, same panel) or the service worker just restarted and the panel
    // reconnected first.
    if (panelPorts.has(tabId)) {
      port.postMessage(GET_TREE);
    }

    return;
  }

  // ── DevTools panel connecting for a specific tab ──────────────────────────
  if (port.name.startsWith('stencil-devtools-panel-')) {
    const tabId = parseInt(port.name.slice('stencil-devtools-panel-'.length), 10);
    if (isNaN(tabId)) return;

    panelPorts.set(tabId, port);

    // Panel commands → content script
    port.onMessage.addListener((message: RelayMessage) => {
      tabPorts.get(tabId)?.postMessage(message);
    });

    port.onDisconnect.addListener(() => {
      panelPorts.delete(tabId);
    });

    if (tabPorts.has(tabId)) {
      // Content script already connected — ask for the tree immediately.
      tabPorts.get(tabId)!.postMessage(GET_TREE);
    } else {
      // No content script yet. This happens when:
      //   a) The extension was just reloaded while the page was open (old
      //      content script was context-invalidated and cleaned up).
      //   b) The panel opened faster than the content script connected.
      // Wait briefly for a natural connect, then inject the content script
      // programmatically so the user doesn't have to refresh the page.
      setTimeout(() => {
        if (tabPorts.has(tabId)) return; // connected naturally in time
        chrome.scripting.executeScript({
          target: { tabId, allFrames: false },
          files: ['content-script.js'],
        }).catch(() => {
          // Tab may not be injectable (chrome://, file://, etc.) — silently ignore.
        });
      }, 600);
    }

    return;
  }
});

export {};
