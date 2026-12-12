import type { CompiledPattern } from './compiled-pattern.ts';
import { Scanner, type ScannedMatch } from './matching.ts';
import { TextBuffer } from './text.ts';

export interface TextEvent {
  readonly kind: 'text';
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export interface MatchEvent {
  readonly kind: 'match';
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly captures: readonly (string | undefined)[];
  readonly groups: Readonly<Record<string, string | undefined>> | undefined;
}

export type StreamEvent = TextEvent | MatchEvent;

export interface ChunkProcessor {
  write(chunk: string): StreamEvent[];
  finish(): StreamEvent[];
}

export function createChunkProcessor(
  compiledPattern: CompiledPattern,
  limit: number,
): ChunkProcessor {
  const buffer = new TextBuffer();
  const scanner = new Scanner(compiledPattern, limit);

  const textEvent = (start: number, end: number): TextEvent => ({
    kind: 'text',
    text: buffer.slice(start, end),
    start,
    end,
  });

  function matchEvent({
    rule,
    start,
    end,
    captures,
  }: ScannedMatch): MatchEvent {
    const captured = captures.map((span) =>
      span === null ? undefined : buffer.slice(span.start, span.end),
    );
    const named = compiledPattern.captures[rule].flatMap((name, index) =>
      name === null ? [] : [[name, captured[index]] as const],
    );
    return {
      kind: 'match',
      text: buffer.slice(start, end),
      start,
      end,
      captures: captured,
      groups: named.length === 0 ? undefined : Object.fromEntries(named),
    };
  }

  function run(): StreamEvent[] {
    const { start, end, matches } = scanner.run(buffer);
    const events: StreamEvent[] = [];
    let from = start;
    for (const match of matches) {
      if (from < match.start) events.push(textEvent(from, match.start));
      events.push(matchEvent(match));
      from = match.end;
    }
    if (from < end) events.push(textEvent(from, end));
    buffer.release(end);
    return events;
  }

  return {
    write(chunk) {
      buffer.append(chunk);
      return run();
    },
    finish() {
      buffer.close();
      return run();
    },
  };
}
