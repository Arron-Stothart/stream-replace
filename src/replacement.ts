import type { MatchEvent, StreamEvent } from './core/chunk-processor.ts';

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

type Part =
  | string
  | { readonly kind: 'match' }
  | { readonly kind: 'group'; readonly index: number };

const references = /(\$(?:[$&`']|\d\d?))/;
const namedReferences = /(\$(?:[$&`']|\d\d?|<[^>]*>))/;

class Template {
  private readonly parts: readonly Part[];

  constructor(source: string, names: readonly (string | null)[]) {
    const named = names.some((name) => name !== null);
    const resolve = (token: string): readonly Part[] => {
      const body = token.slice(1);
      if (body === '$') return ['$'];
      if (body === '&') return [{ kind: 'match' }];
      if (body === '`' || body === "'")
        throw new SyntaxError(
          `$${body} is not supported, because it needs text from outside the match.`,
        );
      if (body.startsWith('<')) {
        const index = names.indexOf(body.slice(1, -1));
        return index < 0 ? [] : [{ kind: 'group', index }];
      }
      const digits =
        body.length === 2 && Number(body) > names.length ? body[0] : body;
      const rest = body.slice(digits.length);
      const index = Number(digits);
      return index >= 1 && index <= names.length
        ? [{ kind: 'group', index: index - 1 }, rest]
        : [`$${digits}`, rest];
    };
    this.parts = source
      .split(named ? namedReferences : references)
      .flatMap((piece, index) => (index % 2 === 0 ? [piece] : resolve(piece)));
  }

  render(match: MatchEvent): string {
    return this.parts
      .map((part) =>
        typeof part === 'string'
          ? part
          : part.kind === 'match'
            ? match.text
            : (match.captures[part.index] ?? ''),
      )
      .join('');
  }
}

export function matchReplacer(
  replacement: Replacement,
  captureNames: readonly (string | null)[],
): (events: readonly StreamEvent[]) => string {
  const replacementText = replacementTextFunction(replacement, captureNames);
  return (events) =>
    events
      .map((event) =>
        event.kind === 'text' ? event.text : replacementText(event),
      )
      .join('');
}

function replacementTextFunction(
  replacement: Replacement,
  captureNames: readonly (string | null)[],
): (match: MatchEvent) => string {
  switch (replacement?.kind) {
    case 'literal': {
      const { value } = replacement;
      if (typeof value !== 'string') break;
      return () => value;
    }
    case 'template': {
      if (typeof replacement.source !== 'string') break;
      const template = new Template(replacement.source, captureNames);
      return (match) => template.render(match);
    }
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
