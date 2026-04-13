/**
 * App — root component for the Stencil DevTools panel.
 *
 * Renders the tab bar (Components | Profiler), connection status indicator,
 * the active tab's panel, and the diagnostic log. Manages the highlight
 * overlay lifecycle on window blur/focus so the overlay disappears when
 * the user switches away from DevTools.
 */

import { useCallback, useEffect } from 'react';
import { useStore } from './hooks/useStore';
import { store, sendCommand } from './store';
import { ComponentsPanel } from './components/ComponentsPanel';
import { ProfilerPanel } from './profiler/ProfilerPanel';
import { DiagnosticLog } from './components/DiagnosticLog';
import styles from './App.module.css';

export function App() {
  const activeTab = useStore(useCallback((s) => s.activeTab, []));
  const isConnected = useStore(useCallback((s) => s.isConnected, []));

  // Clear the highlight overlay when the user exits the DevTools panel
  // (clicks into the inspected page or switches tabs). The selection itself
  // is preserved so the detail pane is still visible when they return.
  useEffect(() => {
    const handleBlur = () => sendCommand({ type: 'CLEAR_HIGHLIGHT' });
    const handleFocus = () => {
      const { selectedId } = store.getState();
      if (selectedId) sendCommand({ type: 'HIGHLIGHT_ELEMENT', componentId: selectedId });
    };
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    return () => {
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  return (
    <div className={styles.app}>
      <div className={styles.tabBar}>
        <button
          className={`${styles.tab} ${activeTab === 'components' ? styles.tabActive : ''}`}
          onClick={() => store.setActiveTab('components')}
        >
          Components
        </button>
        <button
          className={`${styles.tab} ${activeTab === 'profiler' ? styles.tabActive : ''}`}
          onClick={() => store.setActiveTab('profiler')}
        >
          Profiler
        </button>
        <div className={styles.tabSpacer} />
        <div className={`${styles.connectionIndicator} ${isConnected ? styles.connected : styles.disconnected}`}>
          {isConnected ? 'Stencil detected' : 'Waiting for Stencil…'}
        </div>
      </div>

      <div className={styles.panelContent}>
        {activeTab === 'components' ? <ComponentsPanel /> : <ProfilerPanel />}
      </div>
      <DiagnosticLog />
    </div>
  );
}
