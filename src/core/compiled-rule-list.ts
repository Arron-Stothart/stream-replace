import {
  compileRegexes,
  rulesMatchingEmptyText,
  type CompiledRegexes,
} from './compiled-regexes.ts';
import type { Expression } from './syntax.ts';

export type ParsedRule<MatchRule, RegionRule> =
  | {
      readonly kind: 'match';
      readonly rule: MatchRule;
      readonly expression: Expression;
    }
  | {
      readonly kind: 'region';
      readonly rule: RegionRule;
      readonly open: Expression;
      readonly close: Expression;
      readonly rules: readonly ParsedRule<MatchRule, RegionRule>[];
    };

export type Outcome<MatchRule, RegionRule> =
  | { readonly kind: 'match'; readonly rule: MatchRule }
  | {
      readonly kind: 'open';
      readonly rule: RegionRule;
      readonly innerRules: CompiledRuleList<MatchRule, RegionRule>;
    }
  | { readonly kind: 'close'; readonly rule: RegionRule };

export interface CompiledRuleList<MatchRule, RegionRule> {
  readonly compiledRegexes: CompiledRegexes;
  readonly outcomes: readonly Outcome<MatchRule, RegionRule>[];
}

type Entry<MatchRule, RegionRule> = readonly [
  Expression,
  Outcome<MatchRule, RegionRule>,
];

export function compileRuleList<MatchRule, RegionRule>(
  rules: readonly ParsedRule<MatchRule, RegionRule>[],
): CompiledRuleList<MatchRule, RegionRule> {
  return compiledRuleList(rules.map(entry));
}

function entry<MatchRule, RegionRule>(
  parsed: ParsedRule<MatchRule, RegionRule>,
): Entry<MatchRule, RegionRule> {
  if (parsed.kind === 'match')
    return [parsed.expression, { kind: 'match', rule: parsed.rule }];
  const closingMarker: Entry<MatchRule, RegionRule> = [
    parsed.close,
    { kind: 'close', rule: parsed.rule },
  ];
  // Earlier entries win ties, so the closing marker is listed before the inner rules.
  const innerRules = compiledRuleList([
    closingMarker,
    ...parsed.rules.map(entry),
  ]);
  return [parsed.open, { kind: 'open', rule: parsed.rule, innerRules }];
}

function compiledRuleList<MatchRule, RegionRule>(
  entries: readonly Entry<MatchRule, RegionRule>[],
): CompiledRuleList<MatchRule, RegionRule> {
  const compiledRegexes = compileRegexes(
    entries.map(([expression]) => expression),
  );
  const outcomes = entries.map(([, outcome]) => outcome);
  const matchingEmptyText = rulesMatchingEmptyText(compiledRegexes);
  if (
    outcomes.some(
      ({ kind }, index) => kind !== 'match' && matchingEmptyText.has(index),
    )
  )
    throw new SyntaxError(
      'The opening and closing markers of a region must each match at least one character.',
    );
  return { compiledRegexes, outcomes };
}
