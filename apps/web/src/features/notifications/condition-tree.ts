import type { NotificationCondition, ConditionPath } from './types.js';

export function replaceCondition(
  root: NotificationCondition,
  path: ConditionPath,
  next: NotificationCondition,
): NotificationCondition {
  if (path.length === 0) {
    return next;
  }
  if (root.type !== 'group') {
    throw new Error('Condition path does not point to a group');
  }

  const [index, ...remaining] = path;
  return {
    ...root,
    children: root.children.map((child, position) =>
      position === index ? replaceCondition(child, remaining, next) : child,
    ),
  };
}

export function removeCondition(
  root: NotificationCondition,
  path: ConditionPath,
): NotificationCondition {
  if (path.length === 0 || root.type !== 'group') {
    throw new Error('Cannot remove the root condition');
  }

  const [index, ...remaining] = path;
  return {
    ...root,
    children:
      remaining.length === 0
        ? root.children.filter((_, position) => position !== index)
        : root.children.map((child, position) =>
            position === index ? removeCondition(child, remaining) : child,
          ),
  };
}
