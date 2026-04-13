/**
 * ComponentsPanel — top-level layout for the Components tab.
 *
 * Splits the view into a resizable tree pane (left) and a detail pane (right)
 * that shows props/state/methods/events for the currently selected component.
 */

import { useCallback, useRef, useState } from 'react';
import { useStore } from '../hooks/useStore';
import { sendCommand } from '../store';
import { ComponentTree } from './ComponentTree';
import { ComponentDetail } from './ComponentDetail';
import { SearchBar } from './SearchBar';
import styles from './ComponentsPanel.module.css';

const MIN_DETAIL_WIDTH = 200;
const MAX_DETAIL_WIDTH = 640;
const DEFAULT_DETAIL_WIDTH = 340;

export function ComponentsPanel() {
  const selectedId = useStore(useCallback((s) => s.selectedId, []));
  const nodeCount = useStore(useCallback((s) => s.nodes.size, []));

  const [detailWidth, setDetailWidth] = useState(DEFAULT_DETAIL_WIDTH);
  // Track width in a ref so the mousemove handler closure always reads the
  // latest value without re-registering the document listeners.
  const startXRef = useRef(0);
  const startWidthRef = useRef(DEFAULT_DETAIL_WIDTH);

  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    startXRef.current = e.clientX;
    startWidthRef.current = detailWidth;

    const handleMouseMove = (ev: MouseEvent) => {
      // Dragging the handle leftward (toward the tree) widens the detail pane.
      const delta = startXRef.current - ev.clientX;
      const newWidth = Math.max(MIN_DETAIL_WIDTH, Math.min(MAX_DETAIL_WIDTH, startWidthRef.current + delta));
      setDetailWidth(newWidth);
    };

    const handleMouseUp = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    // Prevent text selection and cursor flicker while dragging.
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, [detailWidth]);

  return (
    <div className={styles.panel}>
      <div className={styles.toolbar}>
        <SearchBar />
        <button
          className={styles.refreshBtn}
          title="Refresh component tree"
          onClick={() => sendCommand({ type: 'GET_COMPONENT_TREE' })}
        >
          ↺
        </button>
        <span className={styles.nodeCount}>{nodeCount} component{nodeCount !== 1 ? 's' : ''}</span>
      </div>

      <div className={styles.content}>
        <div className={styles.treePane}>
          <ComponentTree />
        </div>
        {selectedId && (
          <>
            <div
              className={styles.resizeHandle}
              onMouseDown={handleResizeStart}
              title="Drag to resize"
            />
            <div className={styles.detailPane} style={{ width: detailWidth }}>
              <ComponentDetail id={selectedId} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
