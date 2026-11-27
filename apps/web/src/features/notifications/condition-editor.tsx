import { DisabledHint } from '../../components/ui/disabled-hint.js';
import { Button } from '../../components/ui/button.js';
import type { ConditionEditorProps, NotificationCondition } from './types.js';

const fields = [
  ['libraryId', 'Library'],
  ['userId', 'User'],
] as const;

export function ConditionEditor({
  node,
  path,
  removable,
  allowedFields,
  variables,
  users,
  libraries,
  libraryReason,
  userReason,
  retryLibraries,
  retryUsers,
  onUpdate,
  onRemove,
}: ConditionEditorProps) {
  if (node.type === 'group') {
    function append(child: NotificationCondition) {
      if (node.type === 'group') {
        onUpdate(path, { ...node, children: [...node.children, child] });
      }
    }

    return (
      <div className="rounded-xl border border-zinc-700 bg-zinc-900/60 p-4">
        <div className="mb-3 flex items-center gap-3">
          <label className="field min-w-32 flex-1">
            Match
            <select
              className="select"
              value={node.operator}
              onChange={(event) =>
                onUpdate(path, { ...node, operator: event.target.value as 'and' | 'or' })
              }
            >
              <option value="and">All conditions</option>
              <option value="or">Any condition</option>
            </select>
          </label>
          {removable && (
            <Button
              className="button-secondary button-delete self-end"
              onClick={() => onRemove(path)}
            >
              Remove group
            </Button>
          )}
        </div>

        <div className="space-y-3">
          {node.children.map((child, index) => (
            <ConditionEditor
              key={`${path.join('.')}.${index}`}
              node={child}
              path={[...path, index]}
              removable={true}
              allowedFields={allowedFields}
              variables={variables}
              users={users}
              libraries={libraries}
              libraryReason={libraryReason}
              userReason={userReason}
              retryLibraries={retryLibraries}
              retryUsers={retryUsers}
              onUpdate={onUpdate}
              onRemove={onRemove}
            />
          ))}
        </div>

        <div className="mt-3 flex gap-3">
          <Button
            className="button-secondary"
            onClick={() =>
              append({
                type: 'predicate',
                predicate: { field: allowedFields[0] ?? 'libraryId', operator: 'is', value: '' },
              })
            }
          >
            + Condition
          </Button>
          <Button
            className="button-secondary"
            onClick={() =>
              append({
                type: 'group',
                operator: 'or',
                children: [
                  {
                    type: 'predicate',
                    predicate: {
                      field: allowedFields[0] ?? 'libraryId',
                      operator: 'is',
                      value: '',
                    },
                  },
                ],
              })
            }
          >
            + Group
          </Button>
        </div>
      </div>
    );
  }

  const options =
    node.predicate.field === 'libraryId'
      ? libraries
      : node.predicate.field === 'userId'
        ? users
        : [];
  const named = ['libraryId', 'userId'].includes(node.predicate.field);
  const fieldVariable = variables.find((variable) => variable.path === node.predicate.field);
  const fieldLabel =
    fields.find(([field]) => field === node.predicate.field)?.[1] ??
    fieldVariable?.label ??
    node.predicate.field;
  const textComparison =
    !named &&
    typeof fieldVariable?.example !== 'boolean' &&
    typeof fieldVariable?.example !== 'number';
  const reason =
    node.predicate.field === 'libraryId'
      ? libraryReason
      : node.predicate.field === 'userId'
        ? userReason
        : undefined;
  const retry =
    node.predicate.field === 'libraryId'
      ? retryLibraries
      : node.predicate.field === 'userId'
        ? retryUsers
        : undefined;
  const selectedAvailable = options.some((option) => option.value === node.predicate.value);
  const selectionWarning =
    named && !reason && node.predicate.value && !selectedAvailable
      ? `This ${node.predicate.field === 'libraryId' ? 'library' : node.predicate.field === 'userId' ? 'user' : 'selection'} is unavailable. Choose an available value.`
      : undefined;

  return (
    <div className="grid gap-3 rounded-lg bg-zinc-950/70 p-3 sm:grid-cols-[minmax(8rem,1fr)_minmax(7rem,0.7fr)_minmax(12rem,1.5fr)_auto] sm:items-end">
      <label className="field">
        Field
        <select
          className="select"
          value={node.predicate.field}
          onChange={(event) =>
            onUpdate(path, {
              type: 'predicate',
              predicate: {
                field: event.target.value as typeof node.predicate.field,
                operator: 'is',
                value: '',
              },
            })
          }
        >
          {allowedFields.map((field) => (
            <option key={field} value={field}>
              {fields.find(([name]) => name === field)?.[1] ??
                variables.find((variable) => variable.path === field)?.label ??
                field}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        Comparison
        <select
          className="select"
          value={node.predicate.operator}
          onChange={(event) =>
            onUpdate(path, {
              ...node,
              predicate: {
                ...node.predicate,
                operator: event.target.value as typeof node.predicate.operator,
              },
            })
          }
        >
          <option value="is">equals</option>
          <option value="is-not">does not equal</option>
          {textComparison && (
            <>
              <option value="contains">contains</option>
              <option value="not-contains">does not contain</option>
              <option value="starts-with">starts with</option>
              <option value="ends-with">ends with</option>
            </>
          )}
        </select>
      </label>
      <DisabledHint reason={reason ?? selectionWarning}>
        <label className="field">
          {fieldLabel}
          {named ? (
            <select
              className="select"
              value={node.predicate.value}
              disabled={!!reason || options.length === 0}
              onChange={(event) =>
                onUpdate(path, {
                  ...node,
                  predicate: { ...node.predicate, value: event.target.value },
                })
              }
            >
              <option value="">Choose {fieldLabel.toLowerCase()}</option>
              {!selectedAvailable && node.predicate.value && (
                <option value={node.predicate.value}>Unavailable selection</option>
              )}
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : typeof fieldVariable?.example === 'boolean' ? (
            <select
              className="select"
              value={node.predicate.value}
              onChange={(event) =>
                onUpdate(path, {
                  ...node,
                  predicate: { ...node.predicate, value: event.target.value },
                })
              }
            >
              <option value="">Choose value</option>
              <option value="true">True</option>
              <option value="false">False</option>
            </select>
          ) : (
            <input
              value={node.predicate.value}
              type={typeof fieldVariable?.example === 'number' ? 'number' : 'text'}
              placeholder={`Enter ${fieldLabel.toLowerCase()}`}
              onChange={(event) =>
                onUpdate(path, {
                  ...node,
                  predicate: { ...node.predicate, value: event.target.value },
                })
              }
            />
          )}
        </label>
        {retry && (
          <Button className="button-secondary mt-1" onClick={retry}>
            Retry {fieldLabel.toLowerCase()}
          </Button>
        )}
      </DisabledHint>
      {textComparison && (
        <label className="flex items-center gap-2 text-xs text-zinc-400 sm:col-start-3 sm:row-start-2">
          <input
            type="checkbox"
            checked={node.predicate.caseSensitive ?? false}
            onChange={(event) =>
              onUpdate(path, {
                ...node,
                predicate: { ...node.predicate, caseSensitive: event.target.checked },
              })
            }
          />
          Match case
        </label>
      )}
      {removable && (
        <Button
          className="button-secondary button-delete justify-self-end sm:col-start-4 sm:row-start-1"
          onClick={() => onRemove(path)}
        >
          Remove
        </Button>
      )}
    </div>
  );
}
