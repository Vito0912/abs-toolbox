export type RuleNode<TPredicate> =
  | { type: 'group'; operator: 'and' | 'or'; children: RuleNode<TPredicate>[] }
  | { type: 'predicate'; predicate: TPredicate };
