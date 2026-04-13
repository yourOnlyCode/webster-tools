/**
 * FlamegraphView — hierarchical bar chart of render times for a single commit.
 *
 * Each row represents a depth level in the component tree. Bar width is
 * proportional to self-duration relative to the total commit duration.
 *
 * Interactions:
 *  - Click a bar to view its detail panel (props changed, timing).
 *  - Double-click to zoom into that subtree.
 */

import { useState } from 'react';
import type { Commit, RenderEntry, ChangedValue } from '../../shared/types';
import { formatValue } from './format';
import styles from './FlamegraphView.module.css';

interface FlamegraphViewProps {
  commit: Commit;
}

export function FlamegraphView({ commit }: FlamegraphViewProps) {
  const [selectedEntry, setSelectedEntry] = useState<RenderEntry | null>(null);
  const [zoomedId, setZoomedId] = useState<string | null>(null);

  const totalDuration = commit.duration || 1;

  const byDepth = new Map<number, RenderEntry[]>();
  for (const entry of commit.renders) {
    if (!byDepth.has(entry.depth)) byDepth.set(entry.depth, []);
    byDepth.get(entry.depth)!.push(entry);
  }

  const maxDepth = Math.max(...commit.renders.map((r) => r.depth), 0);

  // Exact ID match — `===` instead of `startsWith` to avoid prefix collisions
  // (e.g. "sc-1" would incorrectly match "sc-10" or "sc-100").
  const displayEntries = zoomedId
    ? commit.renders.filter((r) => r.componentId === zoomedId)
    : commit.renders;

  return (
    <div className={styles.container}>
      <div className={styles.graph}>
        <div className={styles.graphHeader}>
          <span className={styles.graphLabel}>Flamegraph</span>
          {zoomedId && (
            <button className={styles.resetZoom} onClick={() => setZoomedId(null)}>
              ← Reset zoom
            </button>
          )}
        </div>
        <div className={styles.rows}>
          {Array.from({ length: maxDepth + 1 }, (_, depth) => {
            const entries = (byDepth.get(depth) ?? []).filter((e) =>
              zoomedId ? displayEntries.includes(e) : true,
            );
            if (entries.length === 0) return null;

            return (
              <div key={depth} className={styles.row}>
                {entries.map((entry) => {
                  const widthPct = (entry.selfDuration / totalDuration) * 100;
                  const isSelected = selectedEntry?.componentId === entry.componentId;
                  const colorClass = entry.selfDuration < 1
                    ? styles.barFast
                    : entry.selfDuration < 5
                    ? styles.barMedium
                    : styles.barSlow;

                  if (!entry.didRender) {
                    return (
                      <div
                        key={entry.componentId}
                        className={styles.barSkipped}
                        style={{ width: `${Math.max(widthPct, 0.5)}%` }}
                        title={`${entry.tagName} — did not render`}
                      />
                    );
                  }

                  return (
                    <div
                      key={entry.componentId}
                      className={`${styles.bar} ${colorClass} ${isSelected ? styles.barActive : ''}`}
                      style={{ width: `${Math.max(widthPct, 0.5)}%` }}
                      onClick={() => setSelectedEntry(isSelected ? null : entry)}
                      onDoubleClick={() => setZoomedId(entry.componentId)}
                      title={`${entry.tagName}\nSelf: ${entry.selfDuration.toFixed(2)}ms\nTotal: ${entry.totalDuration.toFixed(2)}ms`}
                    >
                      <span className={styles.barLabel}>{entry.tagName}</span>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {selectedEntry && (
        <div className={styles.detail}>
          <EntryDetail entry={selectedEntry} />
        </div>
      )}
    </div>
  );
}

function EntryDetail({ entry }: { entry: RenderEntry }) {
  return (
    <div className={styles.entryDetail}>
      <div className={styles.entryHeader}>
        <span className={styles.entryTag}>{entry.tagName}</span>
      </div>

      <div className={styles.entrySection}>
        <div className={styles.entryStat}>
          <span className={styles.entryStatLabel}>Self time</span>
          <span className={styles.entryStatValue}>{entry.selfDuration.toFixed(2)}ms</span>
        </div>
        <div className={styles.entryStat}>
          <span className={styles.entryStatLabel}>Total time</span>
          <span className={styles.entryStatValue}>{entry.totalDuration.toFixed(2)}ms</span>
        </div>
      </div>

      {entry.changedProps.length > 0 ? (
        <div className={styles.entrySection}>
          <div className={styles.whyTitle}>Why did this render?</div>
          <div className={styles.changedProps}>
            {entry.changedProps.map((change) => (
              <ChangedPropRow key={change.name} change={change} />
            ))}
          </div>
        </div>
      ) : (
        <div className={styles.entrySection}>
          <div className={styles.whyTitle}>Why did this render?</div>
          <div className={styles.whyUnknown}>Unknown (initial render or external trigger)</div>
        </div>
      )}
    </div>
  );
}

function ChangedPropRow({ change }: { change: ChangedValue }) {
  return (
    <div className={styles.changeProp}>
      <span className={styles.changeName}>{change.name}</span>
      <div className={styles.changeValues}>
        <span className={styles.changeOld}>{formatValue(change.oldValue)}</span>
        <span className={styles.changeArrow}>→</span>
        <span className={styles.changeNew}>{formatValue(change.newValue)}</span>
      </div>
    </div>
  );
}
