/**
 * DevTools Page — the hidden page loaded by chrome's devtools_page manifest key.
 *
 * Its only job is to create the Stencil panel inside DevTools. All message
 * routing is now handled directly between the panel and the service worker
 * using a tab-specific port name, so no relay code is needed here.
 */

chrome.devtools.panels.create(
  'Stencil',
  '', // icon path (empty = default)
  'panel.html',
);
