import { useState } from 'react';
import CodeMirror, { EditorView } from '@uiw/react-codemirror';
import { json } from '@codemirror/lang-json';
import { Button } from './button.js';
import { ErrorState, StatusMessage } from './state.js';
import type { RuleTextEditorProps, RuleTextDraftProps } from './types.js';

const extensions = [
  json(),
  EditorView.lineWrapping,
  EditorView.theme(
    {
      '&': { backgroundColor: '#09090b', color: '#e4e4e7' },
      '.cm-gutters': {
        backgroundColor: '#111113',
        color: '#71717a',
        borderRight: '1px solid #27272a',
      },
      '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: '#18181b' },
      '.cm-content': { caretColor: '#fafafa' },
      '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
        backgroundColor: '#3f3f46',
      },
    },
    { dark: true },
  ),
];

export function RuleTextEditor<T>({ value, ...props }: RuleTextEditorProps<T>) {
  const source = JSON.stringify(value, null, 2);
  const [applied, setApplied] = useState(false);
  return (
    <div className="space-y-3">
      <RuleTextDraft
        key={source}
        source={source}
        {...props}
        onApply={(value) => {
          props.onApply(value);
          setApplied(true);
        }}
        onDirtyChange={(dirty) => {
          props.onDirtyChange(dirty);
          if (dirty) setApplied(false);
        }}
      />
      {applied && <StatusMessage tone="success">JSON applied to the visual form.</StatusMessage>}
    </div>
  );
}

function RuleTextDraft<T>({
  source,
  label,
  schema,
  onApply,
  onDirtyChange,
  disabled = false,
}: RuleTextDraftProps<T>) {
  const [draft, setDraft] = useState(source);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const dirty = draft !== source;

  function apply() {
    setError(null);
    setMessage(null);
    try {
      const value: unknown = JSON.parse(draft);
      const parsed = schema.safeParse(value);
      if (!parsed.success) {
        setError(
          parsed.error.issues
            .map((issue) => `${issue.path.join('.') || 'Rule'}: ${issue.message}`)
            .join(' · '),
        );
        return;
      }
      onApply(parsed.data);
      onDirtyChange(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Invalid JSON');
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(draft);
      setError(null);
      setMessage('Copied.');
    } catch {
      setError('Could not copy automatically. Select and copy the JSON in the editor.');
    }
  }

  return (
    <div className="space-y-3">
      <CodeMirror
        value={draft}
        theme="none"
        extensions={[...extensions, EditorView.contentAttributes.of({ 'aria-label': label })]}
        minHeight="280px"
        maxHeight="480px"
        editable={!disabled}
        basicSetup={{ foldGutter: true }}
        onChange={(value) => {
          setDraft(value);
          onDirtyChange(value !== source);
          setError(null);
          setMessage(null);
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={disabled}
          onClick={() => {
            void copy();
          }}
        >
          Copy JSON
        </Button>
        <Button disabled={disabled} onClick={apply}>
          Apply JSON
        </Button>
        {dirty && (
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => {
              setDraft(source);
              onDirtyChange(false);
              setError(null);
              setMessage(null);
            }}
          >
            Discard changes
          </Button>
        )}
      </div>
      {dirty && <StatusMessage>Apply JSON before previewing or saving.</StatusMessage>}
      {message && <StatusMessage tone="success">{message}</StatusMessage>}
      {error && <ErrorState message={error} />}
    </div>
  );
}
