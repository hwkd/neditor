import { isCodeLanguage } from '../model/document.ts';

/** One entry of a code block's language picker. */
export interface CodeLanguageOption {
  /** What the block's `language` becomes: 1 to 32 letters, digits and `_ + # . -`. */
  readonly value: string;
  /** What the picker calls it. A language's name is the same in every locale. */
  readonly label: string;
}

/**
 * The languages the picker offers unless `codeLanguages` says otherwise, by
 * the identifiers Prism, highlight.js and Shiki share.
 */
export const DEFAULT_CODE_LANGUAGES: readonly CodeLanguageOption[] = [
  { value: 'bash', label: 'Bash' },
  { value: 'c', label: 'C' },
  { value: 'cpp', label: 'C++' },
  { value: 'csharp', label: 'C#' },
  { value: 'css', label: 'CSS' },
  { value: 'diff', label: 'Diff' },
  { value: 'go', label: 'Go' },
  { value: 'graphql', label: 'GraphQL' },
  { value: 'html', label: 'HTML' },
  { value: 'java', label: 'Java' },
  { value: 'js', label: 'JavaScript' },
  { value: 'json', label: 'JSON' },
  { value: 'jsx', label: 'JSX' },
  { value: 'kotlin', label: 'Kotlin' },
  { value: 'md', label: 'Markdown' },
  { value: 'php', label: 'PHP' },
  { value: 'python', label: 'Python' },
  { value: 'ruby', label: 'Ruby' },
  { value: 'rust', label: 'Rust' },
  { value: 'scss', label: 'SCSS' },
  { value: 'sql', label: 'SQL' },
  { value: 'swift', label: 'Swift' },
  { value: 'ts', label: 'TypeScript' },
  { value: 'tsx', label: 'TSX' },
  { value: 'yaml', label: 'YAML' },
];

/**
 * The picker's entries for a host's `codeLanguages`: a bare string is its own
 * label, and one no block can name is left out rather than offered and then
 * refused. An empty list draws no picker.
 */
export function resolveCodeLanguages(
  languages: readonly (string | CodeLanguageOption)[] | undefined,
): readonly CodeLanguageOption[] {
  if (!Array.isArray(languages)) {
    return DEFAULT_CODE_LANGUAGES;
  }

  return (languages as readonly (string | CodeLanguageOption)[])
    .map((entry) => (typeof entry === 'string' ? { value: entry, label: entry } : entry))
    .filter((entry) => isCodeLanguage(entry?.value) && typeof entry.label === 'string');
}
