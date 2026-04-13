/**
 * DiagnosticLog — collapsible log pane at the bottom of the panel.
 *
 * Displays timestamped diagnostic messages from the hook, store, and content
 * script. Useful for debugging detection failures and message flow issues.
 * Auto-scrolls to the latest entry while expanded.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DiagLogEntry } from '../../shared/types';
import { useStore } from '../hooks/useStore';
import { store } from '../store';
import styles from './DiagnosticLog.module.css';

function formatTime(ts: number): string {
  const d = new Date(ts);
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  const s = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${h}:${m}:${s}.${ms}`;
}

function tagClass(tag: string): string {
  if (tag === 'hook') return styles.tagHook;
  if (tag === 'store') return styles.tagStore;
  if (tag === 'content') return styles.tagContent;
  return styles.tagHook;
}

function levelClass(level: DiagLogEntry['level']): string {
  if (level === 'warn') return styles.levelWarn;
  if (level === 'error') return styles.levelError;
  return '';
}

export function DiagnosticLog() {
  const logs = useStore(useCallback((s) => s.diagnosticLogs, []));
  const [collapsed, setCollapsed] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!collapsed && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [logs, collapsed]);

  return (
    <div className={styles.container}>
      <div className={styles.header} onClick={() => setCollapsed((c) => !c)}>
        <span className={styles.arrow}>{collapsed ? '▸' : '▾'}</span>
        <span className={styles.title}>Diagnostic Log</span>
        <span className={styles.count}>{logs.length}</span>
        <span className={styles.spacer} />
        {!collapsed && logs.length > 0 && (
          <button
            className={styles.clearBtn}
            onClick={(e) => {
              e.stopPropagation();
              store.clearDiagLogs();
            }}
          >
            Clear
          </button>
        )}
      </div>
      {!collapsed && (
        <div className={styles.logList} ref={listRef}>
          {logs.length === 0 ? (
            <div className={styles.empty}>No log entries yet</div>
          ) : (
            logs.map((entry, i) => (
              <div key={i} className={`${styles.entry} ${levelClass(entry.level)}`}>
                <span className={styles.timestamp}>{formatTime(entry.timestamp)}</span>
                <span className={`${styles.tag} ${tagClass(entry.tag)}`}>{entry.tag}</span>
                <span className={styles.message}>{entry.message}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
