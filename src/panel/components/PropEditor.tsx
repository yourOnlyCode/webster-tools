/**
 * PropEditor — inline value editor for component props and state.
 *
 * Supports editing primitive types (string, number, boolean, null) via a JSON
 * input. Press Enter to commit, Escape to cancel, or click away to commit.
 * Non-primitive values are displayed read-only.
 */

import { useState, useRef, useEffect, KeyboardEvent } from 'react';
import { sendCommand } from '../store';
import styles from './PropEditor.module.css';

interface PropEditorProps {
  componentId: string;
  name: string;
  value: unknown;
  type: string;
  kind: 'prop' | 'state';
  readOnly?: boolean;
}

export function PropEditor({ componentId, name, value, type, kind, readOnly }: PropEditorProps) {
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  // Allow editing primitives and null/undefined — null props often represent
  // "not yet set" and should be settable to a real value via the panel.
  const canEdit = !readOnly && (
    type === 'string' || type === 'number' || type === 'boolean' ||
    type === 'null' || type === 'undefined'
  );

  function startEdit() {
    if (!canEdit) return;
    setEditValue(JSON.stringify(value));
    setEditing(true);
  }

  function commitEdit() {
    setEditing(false);
    try {
      const parsed = JSON.parse(editValue);
      if (kind === 'prop') {
        sendCommand({ type: 'SET_PROP', componentId, propName: name, value: parsed });
      } else {
        sendCommand({ type: 'SET_STATE', componentId, stateName: name, value: parsed });
      }
    } catch {
      // Invalid JSON — revert
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') commitEdit();
    if (e.key === 'Escape') setEditing(false);
  }

  return (
    <div className={styles.row}>
      <span className={styles.name}>{name}</span>
      <span className={styles.separator}>:</span>
      {editing ? (
        <input
          ref={inputRef}
          className={styles.editInput}
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onBlur={commitEdit}
          onKeyDown={handleKeyDown}
        />
      ) : (
        <span
          className={`${styles.value} ${canEdit ? styles.editable : ''} ${getValueClass(type)}`}
          onClick={startEdit}
          title={canEdit ? 'Click to edit' : undefined}
        >
          <FormattedValue value={value} type={type} />
        </span>
      )}
    </div>
  );
}

function getValueClass(type: string): string {
  switch (type) {
    case 'string': return styles.string;
    case 'number': return styles.number;
    case 'boolean': return styles.boolean;
    case 'null': return styles.null;
    default: return styles.other;
  }
}

function FormattedValue({ value, type }: { value: unknown; type: string }) {
  if (type === 'string') return <>{`"${String(value)}"`}</>;
  if (type === 'boolean') return <>{String(value)}</>;
  if (value === null) return <>null</>;
  if (value === undefined) return <>undefined</>;
  if (typeof value === 'object') {
    try {
      const json = JSON.stringify(value);
      if (json.length > 60) {
        return <span title={json}>{Array.isArray(value) ? `Array(${(value as unknown[]).length})` : '{…}'}</span>;
      }
      return <>{json}</>;
    } catch {
      return <>{String(value)}</>;
    }
  }
  return <>{String(value)}</>;
}
