/**
 * CommitTimeline — horizontal bar chart showing all profiler commits.
 *
 * Each bar's height is proportional to commit duration. Color coding:
 * green (<5ms), yellow (5–16ms), red (>16ms). Click a bar to inspect
 * its renders in the flamegraph or ranked chart.
 */

import type { Commit } from '../../shared/types';
import styles from './CommitTimeline.module.css';

interface CommitTimelineProps {
  commits: Commit[];
  selectedIndex: number | null;
  onSelect: (index: number) => void;
}

export function CommitTimeline({ commits, selectedIndex, onSelect }: CommitTimelineProps) {
  const maxDuration = Math.max(...commits.map((c) => c.duration), 1);

  return (
    <div className={styles.timeline}>
      <div className={styles.header}>
        <span className={styles.label}>Commits</span>
        <span className={styles.hint}>{commits.length} total — click a bar to inspect</span>
      </div>
      <div className={styles.bars}>
        {commits.map((commit, index) => {
          const heightPct = (commit.duration / maxDuration) * 100;
          const isSelected = index === selectedIndex;
          const colorClass = commit.duration < 5
            ? styles.barFast
            : commit.duration < 16
            ? styles.barMedium
            : styles.barSlow;

          return (
            <div
              key={commit.id}
              className={`${styles.barWrapper} ${isSelected ? styles.barSelected : ''}`}
              onClick={() => onSelect(index)}
              title={`Commit #${commit.id}\n${commit.duration.toFixed(2)}ms\n${commit.renders.length} renders`}
            >
              <div
                className={`${styles.bar} ${colorClass} ${isSelected ? styles.barSelectedInner : ''}`}
                style={{ height: `${Math.max(heightPct, 4)}%` }}
              />
              <div className={styles.barLabel}>{index + 1}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
