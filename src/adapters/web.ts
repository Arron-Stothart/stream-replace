import { CompiledRules, type MatchOptions } from '../api.ts';
import type { Replacement } from '../replacement.ts';
import type { ChunkTransform, Rule, StreamEvent } from '../types.ts';

export interface MatchStreamOptions extends MatchOptions {
  readonly rules: readonly Rule[] | CompiledRules;
}

export interface ReplaceStreamOptions extends MatchStreamOptions {
  readonly replacement: Replacement;
}

const compiledRulesFrom = ({ rules }: MatchStreamOptions): CompiledRules =>
  rules instanceof CompiledRules ? rules : new CompiledRules(rules);

function toTransformStream<Output, Chunk>(
  chunkTransform: ChunkTransform<Output>,
  chunksIn: (output: Output) => readonly Chunk[],
): TransformStream<string, Chunk> {
  const send = (
    output: Output,
    controller: TransformStreamDefaultController<Chunk>,
  ) => {
    for (const chunk of chunksIn(output)) controller.enqueue(chunk);
  };
  return new TransformStream({
    transform: (chunk, controller) =>
      send(chunkTransform.write(chunk), controller),
    flush: (controller) => send(chunkTransform.finish(), controller),
  });
}

export const replaceInStream = (
  options: ReplaceStreamOptions,
): TransformStream<string, string> =>
  toTransformStream(
    compiledRulesFrom(options).replacer(options.replacement, options),
    (text) => (text ? [text] : []),
  );

export const matchInStream = (
  options: MatchStreamOptions,
): TransformStream<string, StreamEvent> =>
  toTransformStream(
    compiledRulesFrom(options).matcher(options),
    (events) => events,
  );
