/**
 * ComponentTree — renders the hierarchical list of Stencil components.
 *
 * Supports:
 *  - Keyboard navigation (↑/↓ arrows, Escape to deselect)
 *  - Hover-to-highlight on the inspected page
 *  - Click-to-select with detail pane; click empty area to deselect
 *  - Search filtering by tag name or display name
 *  - Re-render flash animations driven by the profiler
 */

import { useCallback, useMemo } from 'react';
import type { StencilComponentNode } from '../../shared/types';
import { useStore } from '../hooks/useStore';
import { store, sendCommand } from '../store';
import styles from './ComponentTree.module.css';

// Returns all currently visible node IDs in depth-first display order.
// Used by keyboard navigation to move between nodes.
function getOrderedIds(
  rootIds: string[],
  nodes: Map<string, StencilComponentNode>,
): string[] {
  const result: string[] = [];
  function walk(id: string) {
    const node = nodes.get(id);
    if (!node) return;
    result.push(id);
    for (const childId of node.childIds) walk(childId);
  }
  for (const id of rootIds) walk(id);
  return result;
}

export function ComponentTree() {
  const nodes = useStore(useCallback((s) => s.nodes, []));
  const rootIds = useStore(useCallback((s) => s.rootIds, []));
  const selectedId = useStore(useCallback((s) => s.selectedId, []));
  const searchQuery = useStore(useCallback((s) => s.searchQuery, []));
  const highlightedComponents = useStore(useCallback((s) => s.highlightedComponents, []));
  const hookReachable = useStore(useCallback((s) => s.hookReachable, []));

  const matchingIds = useMemo(() => {
    if (!searchQuery) return null;
    const q = searchQuery.toLowerCase();
    const ids = new Set<string>();
    for (const [id, node] of nodes) {
      if (node.tagName.includes(q) || node.displayName.toLowerCase().includes(q)) {
        ids.add(id);
      }
    }
    return ids;
  }, [nodes, searchQuery]);

  // Escape → deselect; Arrow keys → navigate between visible nodes.
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        store.selectComponent(null);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const orderedIds = getOrderedIds(rootIds, nodes);
        if (orderedIds.length === 0) return;
        const currentIdx = selectedId ? orderedIds.indexOf(selectedId) : -1;
        const nextIdx =
          e.key === 'ArrowDown'
            ? currentIdx === -1 ? 0 : Math.min(currentIdx + 1, orderedIds.length - 1)
            : currentIdx === -1 ? orderedIds.length - 1 : Math.max(currentIdx - 1, 0);
        store.selectComponent(orderedIds[nextIdx] ?? null);
      }
    },
    [rootIds, nodes, selectedId],
  );

  if (nodes.size === 0) {
    if (!hookReachable) {
      return (
        <div className={styles.empty}>
          <div className={styles.emptyIcon}>↺</div>
          <div className={styles.emptyTitle}>Refresh the page</div>
          <div className={styles.emptyHint}>
            The extension was reloaded but the inspected page still has the old
            content script. Press <strong>F5</strong> (or <strong>Cmd+R</strong>) on
            the inspected tab, then re-open this panel.
          </div>
        </div>
      );
    }

    return (
      <div className={styles.empty}>
        <div className={styles.emptyIcon}>◈</div>
        <div className={styles.emptyTitle}>No Stencil components found</div>
        <div className={styles.emptyHint}>
          Open a page that uses StencilJS web components
        </div>
      </div>
    );
  }

  if (matchingIds !== null && matchingIds.size === 0) {
    return (
      <div className={styles.empty}>
        <div className={styles.emptyTitle}>No components match "{searchQuery}"</div>
      </div>
    );
  }

  return (
    // tabIndex makes the tree focusable for keyboard navigation.
    // The container-level onClick deselects when the user clicks empty space.
    <div
      className={styles.tree}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onClick={() => store.selectComponent(null)}
    >
      {rootIds.map((id) => {
        const node = nodes.get(id);
        if (!node) return null;
        return (
          <TreeNode
            key={id}
            node={node}
            nodes={nodes}
            selectedId={selectedId}
            matchingIds={matchingIds}
            highlightedComponents={highlightedComponents}
          />
        );
      })}
    </div>
  );
}

interface TreeNodeProps {
  node: StencilComponentNode;
  nodes: Map<string, StencilComponentNode>;
  selectedId: string | null;
  matchingIds: Set<string> | null;
  highlightedComponents: Map<string, number>;
  depth?: number;
}

function TreeNode({ node, nodes, selectedId, matchingIds, highlightedComponents, depth = 0 }: TreeNodeProps) {
  const isSelected = node.id === selectedId;
  const isHighlighted = highlightedComponents.has(node.id);
  const highlightDuration = highlightedComponents.get(node.id) ?? 0;
  const isFiltered = matchingIds !== null && !matchingIds.has(node.id);

  const highlightClass = isHighlighted
    ? highlightDuration < 5
      ? styles.flashFast
      : highlightDuration < 16
      ? styles.flashMedium
      : styles.flashSlow
    : '';

  if (isFiltered) {
    const children = node.childIds
      .map((id) => nodes.get(id))
      .filter((n): n is StencilComponentNode => !!n);
    if (children.every((c) => matchingIds !== null && !matchingIds.has(c.id))) {
      return null;
    }
    return (
      <>
        {children.map((child) => (
          <TreeNode
            key={child.id}
            node={child}
            nodes={nodes}
            selectedId={selectedId}
            matchingIds={matchingIds}
            highlightedComponents={highlightedComponents}
            depth={depth}
          />
        ))}
      </>
    );
  }

  const hasChildren = node.childIds.length > 0;

  const handleMouseEnter = () => {
    sendCommand({ type: 'HIGHLIGHT_ELEMENT', componentId: node.id });
  };

  const handleMouseLeave = () => {
    if (isSelected) {
      // The selected node keeps its highlight even when the mouse leaves.
      return;
    }
    if (selectedId) {
      // Restore the highlight for the previously selected node.
      sendCommand({ type: 'HIGHLIGHT_ELEMENT', componentId: selectedId });
    } else {
      sendCommand({ type: 'CLEAR_HIGHLIGHT' });
    }
  };

  return (
    <div>
      <div
        className={`${styles.nodeRow} ${isSelected ? styles.selected : ''} ${highlightClass}`}
        style={{ paddingLeft: `${depth * 16 + 8}px` }}
        // stopPropagation prevents the container's onClick from deselecting
        // immediately after this row's click selects.
        onClick={(e) => { e.stopPropagation(); store.selectComponent(node.id); }}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        title={node.domPath}
      >
        <span className={styles.arrow}>
          {hasChildren ? '▾' : ' '}
        </span>
        <span className={styles.tagName}>{node.tagName}</span>
        {!node.isRendered && (
          <span className={styles.badge} title="Not yet rendered">pending</span>
        )}
        {node.hasShadowRoot && (
          <span className={styles.shadowBadge} title="Has shadow root">◉</span>
        )}
        {node.props.length > 0 && (
          <span className={styles.propPreview}>
            {node.props.slice(0, 2).map((p) => (
              <span key={p.name} className={styles.propChip}>
                <span className={styles.propName}>{p.name}</span>
                <span className={styles.propEq}>=</span>
                <ValueInline value={p.value} type={p.type} />
              </span>
            ))}
            {node.props.length > 2 && (
              <span className={styles.propMore}>+{node.props.length - 2}</span>
            )}
          </span>
        )}
      </div>
      {hasChildren && (
        <div>
          {node.childIds.map((id) => {
            const child = nodes.get(id);
            if (!child) return null;
            return (
              <TreeNode
                key={id}
                node={child}
                nodes={nodes}
                selectedId={selectedId}
                matchingIds={matchingIds}
                highlightedComponents={highlightedComponents}
                depth={depth + 1}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

function ValueInline({ value, type }: { value: unknown; type: string }) {
  if (type === 'string') {
    const str = String(value);
    const display = str.length > 20 ? `"${str.slice(0, 20)}…"` : `"${str}"`;
    return <span className={styles.valueString}>{display}</span>;
  }
  if (type === 'number') return <span className={styles.valueNumber}>{String(value)}</span>;
  if (type === 'boolean') return <span className={styles.valueBoolean}>{String(value)}</span>;
  if (value === null || value === undefined) return <span className={styles.valueNull}>{String(value)}</span>;
  return <span className={styles.valueOther}>{type}</span>;
}
