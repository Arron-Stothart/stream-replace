import type { CompiledRuleList } from './compiled-rule-list.ts';
import { Scanner, type ScannedMatch } from './matching.ts';
import { TextBuffer } from './text.ts';

interface Stretch<RegionRule> {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly enclosingRegions: readonly RegionRule[];
}

interface CaptureTexts {
  readonly captures: readonly (string | undefined)[];
  readonly groups: Readonly<Record<string, string | undefined>> | undefined;
}

export interface TextEvent<RegionRule> extends Stretch<RegionRule> {
  readonly kind: 'text';
}

export interface MatchEvent<MatchRule, RegionRule>
  extends Stretch<RegionRule>, CaptureTexts {
  readonly kind: 'match';
  readonly rule: MatchRule;
}

export interface OpenEvent<RegionRule>
  extends Stretch<RegionRule>, CaptureTexts {
  readonly kind: 'open';
  readonly rule: RegionRule;
}

export interface CloseEvent<RegionRule>
  extends Stretch<RegionRule>, CaptureTexts {
  readonly kind: 'close';
  readonly rule: RegionRule;
  readonly closingMarkerFound: boolean;
}

export type StreamEvent<MatchRule, RegionRule> =
  | TextEvent<RegionRule>
  | MatchEvent<MatchRule, RegionRule>
  | OpenEvent<RegionRule>
  | CloseEvent<RegionRule>;

interface Level<MatchRule, RegionRule> {
  readonly rules: CompiledRuleList<MatchRule, RegionRule>;
  readonly enclosingRegions: readonly RegionRule[];
}

export class StreamMatcher<MatchRule, RegionRule> {
  private readonly maxMatchLength: number;
  private readonly buffer = new TextBuffer();
  private readonly scanners = new Map<
    CompiledRuleList<MatchRule, RegionRule>,
    Scanner
  >();
  private readonly levels: Level<MatchRule, RegionRule>[];
  private scanner: Scanner;

  constructor(
    topLevelRules: CompiledRuleList<MatchRule, RegionRule>,
    maxMatchLength: number,
  ) {
    this.maxMatchLength = maxMatchLength;
    this.levels = [{ rules: topLevelRules, enclosingRegions: [] }];
    this.scanner = this.scannerFor(topLevelRules);
  }

  write(chunk: string): StreamEvent<MatchRule, RegionRule>[] {
    this.buffer.append(chunk);
    return this.scanAvailableText();
  }

  finish(): StreamEvent<MatchRule, RegionRule>[] {
    this.buffer.close();
    return [...this.scanAvailableText(), ...this.closeUnclosedRegions()];
  }

  private get level(): Level<MatchRule, RegionRule> {
    return this.levels[this.levels.length - 1];
  }

  private scannerFor(rules: CompiledRuleList<MatchRule, RegionRule>): Scanner {
    const scanner =
      this.scanners.get(rules) ??
      new Scanner(rules.compiledRegexes, this.maxMatchLength);
    this.scanners.set(rules, scanner);
    return scanner;
  }

  private scanCurrentLevelFrom(offset: number): void {
    this.scanner = this.scannerFor(this.level.rules);
    this.scanner.restart(offset);
  }

  private openRegion(
    region: RegionRule,
    innerRules: CompiledRuleList<MatchRule, RegionRule>,
    contentStart: number,
  ): void {
    this.levels.push({
      rules: innerRules,
      enclosingRegions: [...this.level.enclosingRegions, region],
    });
    this.scanCurrentLevelFrom(contentStart);
  }

  private closeRegion(closingMarkerEnd: number): void {
    this.levels.pop();
    this.scanCurrentLevelFrom(closingMarkerEnd);
  }

  private stretch(
    start: number,
    end: number,
    enclosingRegions: readonly RegionRule[],
  ): Stretch<RegionRule> {
    return {
      text: this.buffer.slice(start, end),
      start,
      end,
      enclosingRegions,
    };
  }

  private captureTexts(
    captureSpans: ScannedMatch['captureSpans'],
    captureNames: readonly (string | null)[],
  ): CaptureTexts {
    const captures = captureSpans.map((span) =>
      span === null ? undefined : this.buffer.slice(span.start, span.end),
    );
    const named = captureNames.flatMap((name, index) =>
      name === null ? [] : [[name, captures[index]] as const],
    );
    return {
      captures,
      groups: named.length === 0 ? undefined : Object.fromEntries(named),
    };
  }

  private scanAvailableText(): StreamEvent<MatchRule, RegionRule>[] {
    const events: StreamEvent<MatchRule, RegionRule>[] = [];
    let textStart = this.scanner.firstUndecidedOffset;
    while (true) {
      const match = this.scanner.next(this.buffer);
      const { rules, enclosingRegions } = this.level;
      const textEnd =
        match === null ? this.scanner.firstUndecidedOffset : match.start;
      if (textStart < textEnd)
        events.push({
          kind: 'text',
          ...this.stretch(textStart, textEnd, enclosingRegions),
        });
      if (match === null) break;
      textStart = match.end;
      const outcome = rules.outcomes[match.ruleIndex];
      const captureTexts = this.captureTexts(
        match.captureSpans,
        rules.compiledRegexes.captureNames[match.ruleIndex],
      );
      switch (outcome.kind) {
        case 'match':
          events.push({
            kind: 'match',
            rule: outcome.rule,
            ...this.stretch(match.start, match.end, enclosingRegions),
            ...captureTexts,
          });
          break;
        case 'open':
          events.push({
            kind: 'open',
            rule: outcome.rule,
            ...this.stretch(match.start, match.end, enclosingRegions),
            ...captureTexts,
          });
          this.openRegion(outcome.rule, outcome.innerRules, match.end);
          break;
        case 'close':
          this.closeRegion(match.end);
          events.push({
            kind: 'close',
            rule: outcome.rule,
            closingMarkerFound: true,
            ...this.stretch(
              match.start,
              match.end,
              this.level.enclosingRegions,
            ),
            ...captureTexts,
          });
          break;
      }
    }
    this.buffer.release(this.scanner.firstUndecidedOffset);
    return events;
  }

  private closeUnclosedRegions(): CloseEvent<RegionRule>[] {
    const { end } = this.buffer;
    const openRegions = this.level.enclosingRegions;
    this.levels.length = 1;
    return openRegions
      .map(
        (region, depth): CloseEvent<RegionRule> => ({
          kind: 'close',
          rule: region,
          closingMarkerFound: false,
          ...this.stretch(end, end, openRegions.slice(0, depth)),
          captures: [],
          groups: undefined,
        }),
      )
      .reverse();
  }
}
