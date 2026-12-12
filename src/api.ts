import { compile } from './core/compiled-pattern.ts';
import {
  createChunkProcessor,
  type StreamEvent,
} from './core/chunk-processor.ts';
import { parse, type Flags } from './core/syntax.ts';
import { matchReplacer, type Replacement } from './replacement.ts';

export interface MatchOptions {
  readonly maxMatchLength?: number;
}

export interface ChunkTransform<Output> {
  write(chunk: string): Output;
  finish(): Output;
}

export type Replacer = ChunkTransform<string>;

export type Matcher = ChunkTransform<StreamEvent[]>;

export interface Pattern {
  readonly source: string;
  readonly flags: string;
  matcher(options?: MatchOptions): Matcher;
  replacer(replacement: Replacement, options?: MatchOptions): Replacer;
}

function readSource(
  pattern: string | RegExp,
  flags: string | undefined,
): { source: string; flags: string; settings: Flags } {
  if (pattern instanceof RegExp) {
    if (flags !== undefined)
      throw new TypeError(
        'Flags can only be passed with a string pattern. A RegExp already has its own flags.',
      );
    if (!pattern.unicode && !pattern.flags.includes('v'))
      throw new SyntaxError(
        'A RegExp pattern needs the u flag, for example /abc/u.',
      );
  }
  const source = pattern instanceof RegExp ? pattern.source : pattern;
  const given = (pattern instanceof RegExp ? pattern.flags : flags) ?? '';
  if (given.includes('v'))
    throw new SyntaxError(
      'The v flag is not supported. Use the u flag instead.',
    );
  if (/[^dgimsu]/.test(given) || new Set(given).size !== given.length)
    throw new SyntaxError(
      `"${given}" has an unknown or repeated flag. Use only d, g, i, m, s and u, each once.`,
    );
  const canonical = [...'ims'].filter((flag) => given.includes(flag)).join('');
  return {
    source,
    flags: `${canonical}u`,
    settings: {
      ignoreCase: given.includes('i'),
      multiline: given.includes('m'),
      dotAll: given.includes('s'),
    },
  };
}

function checked<Output>(
  inner: ChunkTransform<Output>,
): ChunkTransform<Output> {
  let status: 'ready' | 'running' | 'finished' | 'failed' = 'ready';
  function run(final: boolean, operation: () => Output): Output {
    if (status !== 'ready')
      throw new TypeError(
        {
          running:
            'This stream is still running an earlier call. Wait for it to return first.',
          finished: 'This stream has already finished.',
          failed: 'This stream failed earlier and cannot be used again.',
        }[status],
      );
    status = 'running';
    try {
      const output = operation();
      status = final ? 'finished' : 'ready';
      return output;
    } catch (error) {
      status = 'failed';
      throw error;
    }
  }
  return {
    write: (chunk) => {
      if (typeof chunk !== 'string')
        throw new TypeError(`write() expects a string, not ${typeof chunk}.`);
      return run(false, () => inner.write(chunk));
    },
    finish: () => run(true, () => inner.finish()),
  };
}

function limitOf({ maxMatchLength = Infinity }: MatchOptions): number {
  if (
    maxMatchLength !== Infinity &&
    !(Number.isSafeInteger(maxMatchLength) && maxMatchLength >= 0)
  )
    throw new RangeError('maxMatchLength must be a whole number, 0 or more.');
  return maxMatchLength;
}

export function compilePattern(
  pattern: string | RegExp,
  flags?: string,
): Pattern {
  const { source, flags: canonical, settings } = readSource(pattern, flags);
  const compiledPattern = compile([parse(source, settings)]);

  function replacer(
    replacement: Replacement,
    options: MatchOptions = {},
  ): Replacer {
    const replaceMatches = matchReplacer(
      replacement,
      compiledPattern.captures[0],
    );
    const processor = createChunkProcessor(compiledPattern, limitOf(options));
    return checked({
      write: (chunk) => replaceMatches(processor.write(chunk)),
      finish: () => replaceMatches(processor.finish()),
    });
  }

  function matcher(options: MatchOptions = {}): Matcher {
    return checked(createChunkProcessor(compiledPattern, limitOf(options)));
  }

  return { source, flags: canonical, matcher, replacer };
}
