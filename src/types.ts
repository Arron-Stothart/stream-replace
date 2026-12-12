import type * as core from './core/stream-matcher.ts';

export type MatchRule = string | RegExp;

export interface Region {
  readonly open: string | RegExp;
  readonly close: string | RegExp;
  readonly rules?: readonly Rule[];
}

export type Rule = MatchRule | Region;

export type TextEvent = core.TextEvent<Region>;
export type MatchEvent = core.MatchEvent<MatchRule, Region>;
export type OpenEvent = core.OpenEvent<Region>;
export type CloseEvent = core.CloseEvent<Region>;
export type StreamEvent = core.StreamEvent<MatchRule, Region>;

export interface ChunkTransform<Output> {
  write(chunk: string): Output;
  finish(): Output;
}

export type Matcher = ChunkTransform<StreamEvent[]>;

export type Replacer = ChunkTransform<string>;
