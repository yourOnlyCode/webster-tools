/**
 * RankedChart — flat list of components sorted by self-duration (slowest first).
 *
 * Clicking a row expands an inline "Why did this render?" panel showing the
 * prop/state values that changed between the previous and current render.
 */

import { useState } from 'react';
import type { Commit, RenderEntry } from '../../shared/types';
import { formatValue } from './format';
import styles from './RankedChart.module.css';

interface RankedChartProps {
  commit: Commit;
}

export function RankedChart({ commit }: RankedChartProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const sorted = [...commit.renders]
    .filter((r) => r.didRender)
    .sort((a, b) => b.selfDuration - a.selfDuration);

  const maxDuration = sorted[0]?.selfDuration ?? 1;

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <span className={styles.label}>Ranked — slowest to fastest</span>
      </div>
      <div className={styles.list}>
        {sorted.map((entry) => {
          const widthPct = (entry.selfDuration / maxDuration) * 100;
          const isSelected = entry.componentId === selectedId;
          const colorClass = entry.selfDuration < 1
            ? styles.barFast
            : entry.selfDuration < 5
            ? styles.barMedium
            : styles.barSlow;

          return (
            <div
              key={entry.componentId}
              className={`${styles.row} ${isSelected ? styles.rowSelected : ''}`}
              onClick={() => setSelectedId(isSelected ? null : entry.componentId)}
            >
              <div className={styles.rowLabel}>
                <span className={styles.tagName}>{entry.tagName}</span>
                {entry.changedProps.length > 0 && (
                  <span className={styles.changed} title={entry.changedProps.map((c) => c.name).join(', ')}>
                    {entry.changedProps.length} change{entry.changedProps.length !== 1 ? 's' : ''}
                  </span>
                )}
              </div>
              <div className={styles.barTrack}>
                <div
                  className={`${styles.bar} ${colorClass}`}
                  style={{ width: `${widthPct}%` }}
                />
              </div>
              <div className={styles.duration}>{entry.selfDuration.toFixed(2)}ms</div>

              {isSelected && entry.changedProps.length > 0 && (
                <WhyPanel entry={entry} />
              )}
            </div>
          );
        })}
        {sorted.length === 0 && (
          <div className={styles.empty}>No renders in this commit</div>
        )}
      </div>
    </div>
  );
}

function WhyPanel({ entry }: { entry: RenderEntry }) {
  return (
    <div className={styles.whyPanel}>
      <div className={styles.whyTitle}>Why did this render?</div>
      {entry.changedProps.map((change) => (
        <div key={change.name} className={styles.changeRow}>
          <span className={styles.changeName}>{change.name}</span>
          <span className={styles.changeOld}>{formatValue(change.oldValue)}</span>
          <span className={styles.changeArrow}>→</span>
          <span className={styles.changeNew}>{formatValue(change.newValue)}</span>
        </div>
      ))}
    </div>
  );
}
