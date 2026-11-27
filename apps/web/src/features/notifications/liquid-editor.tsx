import { useMemo, useRef, useState } from 'react';
import CodeMirror, { EditorView } from '@uiw/react-codemirror';
import { liquid } from '@codemirror/lang-liquid';
import { snippet } from '@codemirror/autocomplete';
import { Button } from '../../components/ui/button.js';
import type { LiquidEditorProps } from './types.js';

const editorTheme = EditorView.theme(
  {
    '&': { color: '#e4e4e7', backgroundColor: '#09090b' },
    '.cm-content': { caretColor: '#fafafa' },
    '.cm-gutters': {
      color: '#71717a',
      backgroundColor: '#111113',
      borderRight: '1px solid #27272a',
    },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: '#18181b' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: '#3f3f46',
    },
    '.cm-tooltip': { backgroundColor: '#18181b', border: '1px solid #3f3f46', color: '#fafafa' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: '#3f3f46',
      color: '#fafafa',
    },
  },
  { dark: true },
);

export function LiquidEditor({
  label,
  value,
  onChange,
  variables: templateVariables,
  multiline = false,
}: LiquidEditorProps) {
  const view = useRef<EditorView | null>(null);
  const [selectedVariable, setVariable] = useState('media.title');
  const variable = templateVariables.some((entry) => entry.path === selectedVariable)
    ? selectedVariable
    : (templateVariables[0]?.path ?? '');
  const extensions = useMemo(
    () => [
      liquid({
        variables: [...new Set(templateVariables.map((entry) => entry.path.split('.')[0]!))].map(
          (name) => ({ label: name, type: 'variable' }),
        ),
        properties: (path) => {
          const prefix = `${path.join('.')}.`;
          const entries = templateVariables.filter((entry) => entry.path.startsWith(prefix));
          return [
            ...new Map(
              entries.map((entry) => {
                const label = entry.path.slice(prefix.length).split('.')[0]!;
                return [
                  label,
                  { label, type: 'property', detail: entry.optional ? 'Optional' : entry.label },
                ];
              }),
            ).values(),
          ];
        },
      }),
      editorTheme,
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': label }),
    ],
    [label, templateVariables],
  );

  function insert(kind: 'variable' | 'if' | 'else') {
    const editor = view.current;
    if (!editor) return;
    const { from, to } = editor.state.selection.main;
    const text =
      kind === 'variable'
        ? `{{ ${variable} }}`
        : kind === 'if'
          ? `{% if ${variable} %}\${text}{% endif %}`
          : `{% if ${variable} %}\${text}{% else %}\${fallback}{% endif %}`;
    snippet(text)(editor, null, from, to);
    editor.focus();
  }

  return (
    <div className="space-y-2">
      <div className="text-sm font-medium text-zinc-300">{label}</div>
      <CodeMirror
        value={value}
        onChange={onChange}
        extensions={extensions}
        theme="none"
        minHeight={multiline ? '144px' : '36px'}
        maxHeight={multiline ? '320px' : '100px'}
        basicSetup={{
          lineNumbers: multiline,
          foldGutter: false,
          highlightActiveLine: multiline,
          highlightActiveLineGutter: multiline,
        }}
        onCreateEditor={(editor) => {
          view.current = editor;
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="select min-w-0 basis-full sm:basis-auto sm:flex-1 sm:min-w-48"
          aria-label={`${label} variable`}
          value={variable}
          onChange={(event) => setVariable(event.target.value)}
        >
          {templateVariables.map((entry) => (
            <option key={entry.path} value={entry.path}>
              {entry.label} · {entry.path}
            </option>
          ))}
        </select>
        <Button className="button-secondary" onClick={() => insert('variable')}>
          Insert variable
        </Button>
        <Button className="button-secondary" onClick={() => insert('if')}>
          If
        </Button>
        <Button className="button-secondary" onClick={() => insert('else')}>
          If / else
        </Button>
      </div>
    </div>
  );
}
