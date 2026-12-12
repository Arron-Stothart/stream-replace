import type { MatchEvent, StreamEvent } from './types.ts';

export type Replacement =
  | { readonly kind: 'literal'; readonly value: string }
  | { readonly kind: 'template'; readonly source: string }
  | { readonly kind: 'map'; readonly apply: (match: MatchEvent) => string };

export const literal = (value: string): Replacement => ({
  kind: 'literal',
  value,
});

export const template = (source: string): Replacement => ({
  kind: 'template',
  source,
});

export const mapMatch = (
  apply: (match: MatchEvent) => string,
): Replacement => ({
  kind: 'map',
  apply,
});

type ReplacementText = (match: MatchEvent) => string;

const references = /(\$(?:[$&`']|\d\d?|<[^>]*>))/;
const referencesWithoutNames = /(\$(?:[$&`']|\d\d?))/;

function referenceText(reference: string): ReplacementText {
  const body = reference.slice(1);
  switch (body[0]) {
    case '$':
      return () => '$';
    case '&':
      return (match) => match.text;
    case '`':
    case "'":
      throw new SyntaxError(
        `$${body} is not supported, because it needs text from outside the match.`,
      );
    case '<': {
      const name = body.slice(1, -1);
      const withoutNamedGroups = templateText(body, referencesWithoutNames);
      return (match) => {
        if (match.groups === undefined) return `$${withoutNamedGroups(match)}`;
        return Object.hasOwn(match.groups, name)
          ? (match.groups[name] ?? '')
          : '';
      };
    }
    default:
      return ({ captures }) => {
        const digits =
          body.length === 2 && Number(body) > captures.length ? body[0] : body;
        const rest = body.slice(digits.length);
        const number = Number(digits);
        return number >= 1 && number <= captures.length
          ? (captures[number - 1] ?? '') + rest
          : `$${digits}${rest}`;
      };
  }
}

function templateText(
  source: string,
  referencePattern: RegExp,
): ReplacementText {
  const parts = source
    .split(referencePattern)
    .map((piece, index) =>
      index % 2 === 0 ? () => piece : referenceText(piece),
    );
  return (match) => parts.map((part) => part(match)).join('');
}

export function compileReplacement(replacement: Replacement): ReplacementText {
  switch (replacement?.kind) {
    case 'literal': {
      const { value } = replacement;
      if (typeof value !== 'string') break;
      return () => value;
    }
    case 'template':
      if (typeof replacement.source !== 'string') break;
      return templateText(replacement.source, references);
    case 'map': {
      const { apply } = replacement;
      if (typeof apply !== 'function') break;
      return (match) => {
        const text = apply(match);
        if (typeof text !== 'string')
          throw new TypeError(
            `The mapMatch function must return a string, not ${typeof text}.`,
          );
        return text;
      };
    }
  }
  throw new TypeError(
    'The replacement must come from literal(), template() or mapMatch().',
  );
}

export function renderReplacements(
  events: readonly StreamEvent[],
  replacementText: ReplacementText,
): string {
  return events
    .map((event) =>
      event.kind === 'match' ? replacementText(event) : event.text,
    )
    .join('');
}
