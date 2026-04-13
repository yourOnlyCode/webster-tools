/**
 * ProfilerPanel — the top-level UI for the Profiler tab.
 *
 * Manages record/stop, import/export, and renders the commit timeline with
 * either a flamegraph or ranked chart for the currently selected commit.
 */

import { useCallback, useRef, useState } from 'react';
import type { Commit } from '../../shared/types';
import { useStore } from '../hooks/useStore';
import { store } from '../store';
import { CommitTimeline } from './CommitTimeline';
import { FlamegraphView } from './FlamegraphView';
import { RankedChart } from './RankedChart';
import styles from './ProfilerPanel.module.css';

export function ProfilerPanel() {
  const isProfiling = useStore(useCallback((s) => s.isProfiling, []));
  const recording = useStore(useCallback((s) => s.recording, []));
  const highlightUpdatesEnabled = useStore(useCallback((s) => s.highlightUpdatesEnabled, []));
  const selectedCommitIndex = useStore(useCallback((s) => s.selectedCommitIndex, []));
  const fileInputRef = useRef<HTMLInputElement>(null);

  const hasData = recording && recording.commits.length > 0;
  const selectedCommit = store.getSelectedCommit();

  return (
    <div className={styles.panel}>
      {/* Toolbar */}
      <div className={styles.toolbar}>
        <button
          className={`${styles.recordBtn} ${isProfiling ? styles.recording : ''}`}
          onClick={() => isProfiling ? store.stopProfiling() : store.startProfiling()}
          title={isProfiling ? 'Stop profiling' : 'Start profiling'}
        >
          <span className={styles.recordDot} />
          {isProfiling ? 'Stop' : 'Record'}
        </button>

        <div className={styles.divider} />

        <button
          className={`${styles.toolbarBtn} ${highlightUpdatesEnabled ? styles.active : ''}`}
          onClick={() => store.toggleHighlightUpdates()}
          title="Highlight re-renders on the page"
        >
          ◉ Highlight updates
        </button>

        <div className={styles.spacer} />

        {hasData && (
          <>
            <button
              className={styles.toolbarBtn}
              onClick={() => store.exportRecording()}
              title="Export recording"
            >
              ↓ Export
            </button>
            <button
              className={styles.toolbarBtn}
              onClick={() => store.clearProfiling()}
              title="Clear recording"
            >
              ✕ Clear
            </button>
          </>
        )}

        <button
          className={styles.toolbarBtn}
          onClick={() => fileInputRef.current?.click()}
          title="Import a saved recording"
        >
          ↑ Import
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) store.importRecording(file);
            e.target.value = '';
          }}
        />
      </div>

      {/* Content */}
      {!hasData && !isProfiling && (
        <ProfilerEmpty />
      )}

      {isProfiling && !hasData && (
        <div className={styles.profilingState}>
          <div className={styles.pulseDot} />
          <span>Recording… interact with your components</span>
        </div>
      )}

      {hasData && (
        <div className={styles.content}>
          <CommitTimeline
            commits={recording!.commits}
            selectedIndex={selectedCommitIndex}
            onSelect={(i) => store.selectCommit(i)}
          />

          {selectedCommit && (
            <ProfilerCharts commit={selectedCommit} />
          )}
        </div>
      )}
    </div>
  );
}

function ProfilerEmpty() {
  return (
    <div className={styles.empty}>
      <div className={styles.emptyIcon}>◎</div>
      <div className={styles.emptyTitle}>Click Record to start profiling</div>
      <div className={styles.emptyHint}>
        Stencil DevTools will record render timing data for every component
        update while profiling is active.
      </div>
    </div>
  );
}

type ProfilerView = 'flamegraph' | 'ranked';

function ProfilerCharts({ commit }: { commit: Commit }) {
  const [activeView, setActiveView] = useState<ProfilerView>('flamegraph');

  return (
    <div className={styles.charts}>
      <div className={styles.chartsToolbar}>
        <span className={styles.commitInfo}>
          Commit #{commit.id} — {commit.duration.toFixed(2)}ms — {commit.renders.length} component{commit.renders.length !== 1 ? 's' : ''} rendered
        </span>
        <div className={styles.viewToggle}>
          <div className={styles.viewToggleBtns}>
            <button
              className={`${styles.viewBtn} ${activeView === 'flamegraph' ? styles.viewBtnActive : ''}`}
              title="Flamegraph view"
              onClick={() => setActiveView('flamegraph')}
            >
              ▦ Flamegraph
            </button>
            <button
              className={`${styles.viewBtn} ${activeView === 'ranked' ? styles.viewBtnActive : ''}`}
              title="Ranked chart view"
              onClick={() => setActiveView('ranked')}
            >
              ≡ Ranked
            </button>
          </div>
        </div>
      </div>
      <div className={styles.chartContent}>
        {activeView === 'flamegraph' ? (
          <FlamegraphView commit={commit} />
        ) : (
          <RankedChart commit={commit} />
        )}
      </div>
    </div>
  );
}
