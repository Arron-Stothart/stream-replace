export { compileRules } from './api.ts';
export type { CompiledRules, MatchOptions } from './api.ts';
export type {
  ChunkTransform,
  CloseEvent,
  MatchEvent,
  Matcher,
  MatchRule,
  OpenEvent,
  Region,
  Replacer,
  Rule,
  StreamEvent,
  TextEvent,
} from './types.ts';
export { literal, template, mapMatch } from './replacement.ts';
export type { Replacement } from './replacement.ts';
export { replaceInStream, matchInStream } from './adapters/web.ts';
export type {
  MatchStreamOptions,
  ReplaceStreamOptions,
} from './adapters/web.ts';
