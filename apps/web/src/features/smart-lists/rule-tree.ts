import type { SmartRule } from '@abs-toolbox/automation/smart-lists';
import type { RulePath } from './types.js';

export function replaceRule(root: SmartRule, path: RulePath, next: SmartRule): SmartRule {
  if (path.length === 0) {
    return next;
  }
  if (root.type !== 'group') {
    throw new Error('Rule path does not point to a group');
  }
  const [index, ...rest] = path;
  return {
    ...root,
    children: root.children.map((child, position) =>
      position === index ? replaceRule(child, rest, next) : child,
    ),
  };
}

export function removeRule(root: SmartRule, path: RulePath): SmartRule {
  if (path.length === 0) {
    throw new Error('Cannot remove the root group');
  }
  if (root.type !== 'group') {
    throw new Error('Rule path does not point to a group');
  }
  const [index, ...rest] = path;
  return rest.length === 0
    ? { ...root, children: root.children.filter((_, position) => position !== index) }
    : {
        ...root,
        children: root.children.map((child, position) =>
          position === index ? removeRule(child, rest) : child,
        ),
      };
}
