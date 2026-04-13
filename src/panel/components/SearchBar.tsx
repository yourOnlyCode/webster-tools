/**
 * SearchBar — text input for filtering the component tree by tag or class name.
 */

import { useCallback, useRef } from 'react';
import { useStore } from '../hooks/useStore';
import { store } from '../store';
import styles from './SearchBar.module.css';

export function SearchBar() {
  const query = useStore(useCallback((s) => s.searchQuery, []));
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className={styles.searchBar}>
      <span className={styles.icon}>⌕</span>
      <input
        ref={inputRef}
        type="text"
        className={styles.input}
        placeholder="Search components…"
        value={query}
        onChange={(e) => store.setSearchQuery(e.target.value)}
      />
      {query && (
        <button
          className={styles.clearBtn}
          onClick={() => {
            store.setSearchQuery('');
            inputRef.current?.focus();
          }}
        >
          ✕
        </button>
      )}
    </div>
  );
}
