import type { BlockType } from '../model/document.ts';

/**
 * Markdown input rules.
 *
 * A prefix becomes a block type the moment you type the trailing
 * space (`# ` becomes a heading). The rule set is data, not control flow, so
 * new shortcuts are one array entry.
 */

export interface InputRule {
  /** Must match from the start of the block text. */
  readonly pattern: RegExp;
  readonly type: BlockType;
  /** For a to-do: whether the prefix wrote it as already done (`[x] `). */
  readonly checked?: boolean;
  /** When set, the text after the prefix, up to its first line break, must match. */
  readonly restOfLine?: RegExp;
}

export const INPUT_RULES: readonly InputRule[] = [
  { pattern: /^# $/, type: 'heading1' },
  { pattern: /^## $/, type: 'heading2' },
  { pattern: /^### $/, type: 'heading3' },
  { pattern: /^#### $/, type: 'heading4' },
  { pattern: /^##### $/, type: 'heading5' },
  { pattern: /^###### $/, type: 'heading6' },
  { pattern: /^[-*+] $/, type: 'bulleted_list' },
  { pattern: /^\d+[.)] $/, type: 'numbered_list' },
  { pattern: /^> $/, type: 'quote' },
  { pattern: /^\[ ?\] $/, type: 'todo' },
  // `[x]` is "done" here exactly as it is in the Markdown this editor reads
  // back; one rule for both spellings accepted the x and then dropped it.
  { pattern: /^\[[xX]\] $/, type: 'todo', checked: true },
  // A fence's info string may not hold a backtick, in CommonMark and in the
  // Markdown reader: ```` ``` ```` typed in front of `` npm install``` `` is
  // the opening of a code span, not of a code block.
  { pattern: /^```$/, type: 'code', restOfLine: /^[^`\n]*(?:\n|$)/ },
  // The fence a display equation is written between, as a code block's is.
  { pattern: /^\$\$$/, type: 'math' },
  // `***` waits for a space: fired on the third star it took the opening of
  // `***bold italic***` and made a divider of it. `---` has no such reading.
  // Nor has a dash with a hyphen: iOS and macOS turn the first two hyphens
  // into one dash as they are typed, and the third then made `\u2014-`, so on
  // an iPhone no divider could be typed at all.
  { pattern: /^(?:---|[\u2013\u2014]-|\*\*\* )$/, type: 'divider' },
];

export interface InputRuleMatch {
  readonly type: BlockType;
  /** Text remaining after the prefix is consumed. */
  readonly rest: string;
  /** Set when the rule created a to-do that starts done. */
  readonly checked?: boolean;
}

/**
 * Tests the text before the caret against every rule.
 *
 * Only the prefix is examined, so a rule fires exactly once, as the caret
 * leaves the prefix, and never mid-sentence.
 */
export function matchInputRule(textBeforeCaret: string, fullText: string): InputRuleMatch | null {
  for (const rule of INPUT_RULES) {
    if (rule.pattern.test(textBeforeCaret)) {
      const rest = fullText.slice(textBeforeCaret.length);

      if (rule.restOfLine && !rule.restOfLine.test(rest)) {
        continue;
      }

      return rule.checked ? { type: rule.type, rest, checked: true } : { type: rule.type, rest };
    }
  }

  return null;
}
