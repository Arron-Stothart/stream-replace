import {
  compileRuleList,
  type CompiledRuleList,
  type ParsedRule,
} from './core/compiled-rule-list.ts';
import { StreamMatcher } from './core/stream-matcher.ts';
import { literalExpression, parse, type Expression } from './core/syntax.ts';
import {
  compileReplacement,
  renderReplacements,
  type Replacement,
} from './replacement.ts';
import type {
  ChunkTransform,
  Matcher,
  MatchRule,
  Region,
  Replacer,
  Rule,
} from './types.ts';

export interface MatchOptions {
  readonly maxMatchLength?: number;
}

function regExpExpression(regExp: RegExp): Expression {
  if (regExp.flags.includes('v'))
    throw new SyntaxError(
      'The v flag is not supported. Use the u flag instead.',
    );
  if (!regExp.unicode)
    throw new SyntaxError(
      'A RegExp rule needs the u flag, for example /abc/u.',
    );
  if (regExp.sticky) throw new SyntaxError('The y flag is not supported.');
  return parse(regExp.source, {
    ignoreCase: regExp.ignoreCase,
    multiline: regExp.multiline,
    dotAll: regExp.dotAll,
  });
}

const isMatchRule = (value: unknown): value is MatchRule =>
  typeof value === 'string' || value instanceof RegExp;

const expression = (rule: MatchRule): Expression =>
  typeof rule === 'string' ? literalExpression(rule) : regExpExpression(rule);

function parsedRule(rule: Rule): ParsedRule<MatchRule, Region> {
  if (isMatchRule(rule))
    return { kind: 'match', rule, expression: expression(rule) };
  const isRegion =
    rule !== null &&
    typeof rule === 'object' &&
    isMatchRule(rule.open) &&
    isMatchRule(rule.close) &&
    (rule.rules === undefined || Array.isArray(rule.rules));
  if (!isRegion)
    throw new TypeError(
      'A rule must be a string, a RegExp, or a region whose open and close are each a string or a RegExp.',
    );
  return {
    kind: 'region',
    rule,
    open: expression(rule.open),
    close: expression(rule.close),
    rules: (rule.rules ?? []).map(parsedRule),
  };
}

function validatedMaxMatchLength({
  maxMatchLength = Infinity,
}: MatchOptions): number {
  const isValid =
    maxMatchLength === Infinity ||
    (Number.isSafeInteger(maxMatchLength) && maxMatchLength >= 0);
  if (!isValid)
    throw new RangeError('maxMatchLength must be a whole number, 0 or more.');
  return maxMatchLength;
}

function withCallOrderChecks<Output>(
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

export class CompiledRules {
  private readonly compiledRuleList: CompiledRuleList<MatchRule, Region>;

  constructor(rules: readonly Rule[]) {
    if (!Array.isArray(rules))
      throw new TypeError('compileRules() expects a list of rules.');
    this.compiledRuleList = compileRuleList(rules.map(parsedRule));
  }

  matcher(options: MatchOptions = {}): Matcher {
    return withCallOrderChecks(this.streamMatcher(options));
  }

  replacer(replacement: Replacement, options: MatchOptions = {}): Replacer {
    const replacementText = compileReplacement(replacement);
    const matcher = this.streamMatcher(options);
    return withCallOrderChecks({
      write: (chunk) =>
        renderReplacements(matcher.write(chunk), replacementText),
      finish: () => renderReplacements(matcher.finish(), replacementText),
    });
  }

  private streamMatcher(
    options: MatchOptions,
  ): StreamMatcher<MatchRule, Region> {
    return new StreamMatcher(
      this.compiledRuleList,
      validatedMaxMatchLength(options),
    );
  }
}

export const compileRules = (rules: readonly Rule[]): CompiledRules =>
  new CompiledRules(rules);
