/**
 * ComponentDetail — inspector sidebar for a single Stencil component.
 *
 * Displays collapsible sections for Props, State, Methods, Events, Listeners,
 * and Watchers. Primitive values can be edited inline via {@link PropEditor}.
 */

import { useCallback, useState } from 'react';
import type { StencilMethod } from '../../shared/types';
import { useStore } from '../hooks/useStore';
import { store, sendCommand } from '../store';
import { PropEditor } from './PropEditor';
import styles from './ComponentDetail.module.css';

interface ComponentDetailProps {
  id: string;
}

export function ComponentDetail({ id }: ComponentDetailProps) {
  const node = useStore(useCallback((s) => s.nodes.get(id), [id]));
  const expandedSections = useStore(useCallback((s) => s.expandedSections, []));

  if (!node) return null;

  return (
    <div className={styles.detail}>
      <div className={styles.header}>
        <span className={styles.tagName}>{node.tagName}</span>
        {node.displayName !== node.tagName && (
          <span className={styles.className}>{node.displayName}</span>
        )}
        <div className={styles.headerActions}>
          {node.hasShadowRoot && (
            <span className={styles.badge} title="Has shadow root">shadow</span>
          )}
          <button
            className={styles.actionBtn}
            title="Inspect in Elements panel"
            onClick={() => {
              // Use chrome.devtools.inspectedWindow to select the element
              chrome.devtools.inspectedWindow.eval(
                `inspect(document.querySelector(${JSON.stringify(node.domPath)}))`,
              );
            }}
          >
            ⌕ Elements
          </button>
          <button
            className={styles.actionBtn}
            title="Access in console as $s"
            onClick={() => sendCommand({ type: 'SELECT_CONSOLE', componentId: id })}
          >
            {'$s'}
          </button>
        </div>
      </div>

      {node.props.length > 0 && (
        <Section
          title="Props"
          count={node.props.length}
          expanded={expandedSections.has('props')}
          onToggle={() => store.toggleSection('props')}
        >
          {node.props.map((prop) => (
            <PropEditor
              key={prop.name}
              componentId={id}
              name={prop.name}
              value={prop.value}
              type={prop.type}
              kind="prop"
              readOnly={!prop.mutable}
            />
          ))}
        </Section>
      )}

      {node.states.length > 0 && (
        <Section
          title="State"
          count={node.states.length}
          expanded={expandedSections.has('state')}
          onToggle={() => store.toggleSection('state')}
        >
          {node.states.map((state) => (
            <PropEditor
              key={state.name}
              componentId={id}
              name={state.name}
              value={state.value}
              type={typeof state.value === 'object' && state.value !== null
                ? Array.isArray(state.value) ? 'array' : 'object'
                : typeof state.value}
              kind="state"
            />
          ))}
        </Section>
      )}

      {node.methods.length > 0 && (
        <Section
          title="Methods"
          count={node.methods.length}
          expanded={expandedSections.has('methods')}
          onToggle={() => store.toggleSection('methods')}
        >
          {node.methods.map((method) => (
            <MethodRow key={method.name} componentId={id} method={method} />
          ))}
        </Section>
      )}

      {node.events.length > 0 && (
        <Section
          title="Events"
          count={node.events.length}
          expanded={expandedSections.has('events')}
          onToggle={() => store.toggleSection('events')}
        >
          {node.events.map((event) => (
            <div key={event.name} className={styles.metaRow}>
              <span className={styles.metaName}>{event.name}</span>
              <span className={styles.flags}>
                {event.bubbles && <span className={styles.flag}>bubbles</span>}
                {event.composed && <span className={styles.flag}>composed</span>}
                {event.cancelable && <span className={styles.flag}>cancelable</span>}
              </span>
            </div>
          ))}
        </Section>
      )}

      {node.listeners.length > 0 && (
        <Section
          title="Listeners"
          count={node.listeners.length}
          expanded={expandedSections.has('listeners')}
          onToggle={() => store.toggleSection('listeners')}
        >
          {node.listeners.map((listener, i) => (
            <div key={i} className={styles.metaRow}>
              <span className={styles.metaName}>{listener.name}</span>
              {listener.target && (
                <span className={styles.metaTarget}>@{listener.target}</span>
              )}
              <span className={styles.flags}>
                {listener.capture && <span className={styles.flag}>capture</span>}
                {listener.passive && <span className={styles.flag}>passive</span>}
              </span>
            </div>
          ))}
        </Section>
      )}

      {node.watchers.length > 0 && (
        <Section
          title="Watchers"
          count={node.watchers.length}
          expanded={expandedSections.has('watchers')}
          onToggle={() => store.toggleSection('watchers')}
        >
          {node.watchers.map((watcher, i) => (
            <div key={i} className={styles.metaRow}>
              <span className={styles.metaName}>{watcher.propName}</span>
              <span className={styles.metaSep}>→</span>
              <span className={styles.metaMethod}>{watcher.methodName}()</span>
            </div>
          ))}
        </Section>
      )}

      {node.props.length === 0 && node.states.length === 0 &&
        node.methods.length === 0 && node.events.length === 0 &&
        node.listeners.length === 0 && node.watchers.length === 0 && (
        <div className={styles.empty}>No metadata available</div>
      )}
    </div>
  );
}

interface SectionProps {
  title: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

function Section({ title, count, expanded, onToggle, children }: SectionProps) {
  return (
    <div className={styles.section}>
      <button className={styles.sectionHeader} onClick={onToggle}>
        <span className={styles.sectionArrow}>{expanded ? '▾' : '▸'}</span>
        <span className={styles.sectionTitle}>{title}</span>
        <span className={styles.sectionCount}>{count}</span>
      </button>
      {expanded && <div className={styles.sectionBody}>{children}</div>}
    </div>
  );
}

interface MethodRowProps {
  componentId: string;
  method: StencilMethod;
}

function MethodRow({ componentId, method }: MethodRowProps) {
  const [args, setArgs] = useState('');
  const [result, setResult] = useState<string | null>(null);

  function callMethod() {
    let parsedArgs: unknown[] = [];
    if (args.trim()) {
      try {
        const a = JSON.parse(`[${args}]`);
        parsedArgs = Array.isArray(a) ? a : [a];
      } catch {
        setResult('Error: Invalid arguments (use JSON)');
        return;
      }
    }
    sendCommand({ type: 'CALL_METHOD', componentId, methodName: method.name, args: parsedArgs });
    setResult('Called ✓');
    setTimeout(() => setResult(null), 2000);
  }

  return (
    <div className={styles.methodRow}>
      <div className={styles.methodHeader}>
        <span className={styles.methodName}>{method.name}()</span>
        <button className={styles.callBtn} onClick={callMethod}>Call</button>
      </div>
      <input
        className={styles.argsInput}
        placeholder='Args (JSON, comma-separated)'
        value={args}
        onChange={(e) => setArgs(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && callMethod()}
      />
      {result && <div className={styles.methodResult}>{result}</div>}
    </div>
  );
}
