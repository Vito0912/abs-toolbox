import { Button } from '../../components/ui/button.js';
import { DisabledHint } from '../../components/ui/disabled-hint.js';
import type { SmartRule } from '@abs-toolbox/automation/smart-lists';
import type { RuleField, RuleNodeEditorProps } from './types.js';
import { ValuePicker } from './value-picker.js';

const fields: Array<[RuleField, string]> = [
  ['author', 'Author'],
  ['narrator', 'Narrator'],
  ['genre', 'Genre'],
  ['tag', 'Tag'],
  ['series', 'Series'],
  ['publisher', 'Publisher'],
  ['language', 'Language'],
  ['publishedDecade', 'Published decade'],
];

export function RuleNodeEditor({
  node,
  path,
  values,
  unavailableReason,
  update,
  remove,
}: RuleNodeEditorProps) {
  if (node.type === 'group') {
    const append = (child: SmartRule) =>
      update(path, { ...node, children: [...node.children, child] });
    return (
      <div className="rule-group">
        <div className="mb-3 flex items-center gap-2">
          <span className="text-xs uppercase tracking-wide text-zinc-500">Match</span>
          <select
            className="select"
            value={node.operator}
            onChange={(event) =>
              update(path, { ...node, operator: event.target.value as 'and' | 'or' })
            }
          >
            <option value="and">All conditions</option>
            <option value="or">Any condition</option>
          </select>
          {path.length > 0 && (
            <Button className="button-secondary button-delete" onClick={() => remove(path)}>
              Remove group
            </Button>
          )}
        </div>
        <div className="space-y-3">
          {node.children.map((child, index) => (
            <RuleNodeEditor
              key={`${path.join('.')}.${index}`}
              node={child}
              path={[...path, index]}
              values={values}
              unavailableReason={unavailableReason}
              update={update}
              remove={remove}
            />
          ))}
        </div>
        <div className="mt-3 flex gap-3">
          <Button
            className="button-secondary"
            onClick={() =>
              append({
                type: 'predicate',
                predicate: { field: 'author', operator: 'is', value: '' },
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
                  { type: 'predicate', predicate: { field: 'genre', operator: 'is', value: '' } },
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
  const options = values
    ? {
        author: values.authors,
        narrator: values.narrators,
        genre: values.genres,
        tag: values.tags,
        series: values.series,
        publisher: values.publishers,
        language: values.languages,
        publishedDecade: values.publishedDecades,
      }[node.predicate.field]
    : [];
  const references =
    node.predicate.field === 'author'
      ? values?.authorOptions
      : node.predicate.field === 'series'
        ? values?.seriesOptions
        : undefined;
  return (
    <div className="grid gap-2 rounded-lg bg-zinc-950/70 p-3 sm:grid-cols-[minmax(8rem,12rem)_minmax(6rem,8rem)_minmax(12rem,1fr)_auto] sm:items-center">
      <select
        className="select"
        value={node.predicate.field}
        onChange={(event) =>
          update(path, {
            type: 'predicate',
            predicate: {
              field: event.target.value as RuleField,
              operator: node.predicate.operator,
              value: '',
            },
          })
        }
      >
        {fields.map(([field, label]) => (
          <option key={field} value={field}>
            {label}
          </option>
        ))}
      </select>
      <select
        className="select"
        value={node.predicate.operator}
        onChange={(event) =>
          update(path, {
            type: 'predicate',
            predicate: { ...node.predicate, operator: event.target.value as 'is' | 'isNot' },
          })
        }
      >
        <option value="is">is</option>
        <option value="isNot">is not</option>
      </select>
      <DisabledHint
        reason={
          unavailableReason
            ? `${unavailableReason} to choose ${fields.find(([field]) => field === node.predicate.field)?.[1].toLowerCase() ?? 'a value'}.`
            : options.length === 0
              ? `This library has no ${fields.find(([field]) => field === node.predicate.field)?.[1].toLowerCase() ?? 'matching'} values.`
              : undefined
        }
      >
        <ValuePicker
          disabled={!!unavailableReason || options.length === 0}
          value={
            references?.find((reference) => reference.id === node.predicate.valueId)?.name ??
            node.predicate.value
          }
          options={options}
          references={references}
          label={node.predicate.field}
          onSelect={(value, valueId) =>
            update(path, {
              type: 'predicate',
              predicate: {
                field: node.predicate.field,
                operator: node.predicate.operator,
                value,
                ...(valueId ? { valueId } : {}),
              },
            })
          }
        />
      </DisabledHint>
      <Button
        className="button-secondary button-delete justify-self-end"
        onClick={() => remove(path)}
      >
        Remove
      </Button>
    </div>
  );
}
