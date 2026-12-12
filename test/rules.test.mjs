import assert from 'node:assert/strict';
import test from 'node:test';
import { compileRules, mapMatch, template } from 'stream-replace';

const citation = /\[(?<number>\d+)\]/u;
const thinking = { open: '<think>', close: '</think>', rules: [citation] };
const toolCall = { open: '<tool_call>\n', close: '\n</tool_call>' };
const hidden = { open: '<oai-mem-citation>', close: '</oai-mem-citation>' };
const codeSpan = { open: '`', close: '`' };
const anyTag = /<\/?[a-z]+>/u;
const element = {
  open: /<(?<name>[a-z]+)>/u,
  close: /<\/[a-z]+>/u,
  rules: [anyTag],
};
const quote = { open: '<q>', close: '</q>', rules: [hidden] };

const names = new Map([
  [citation, 'citation'],
  [thinking, 'thinking'],
  [toolCall, 'toolCall'],
  [hidden, 'hidden'],
  [codeSpan, 'codeSpan'],
  [anyTag, 'anyTag'],
  [element, 'element'],
  [quote, 'quote'],
]);

function summary(events) {
  const rows = [];
  for (const event of events) {
    const enclosing = event.enclosingRegions.map((region) => names.get(region));
    const previous = rows.at(-1);
    if (event.kind === 'text' && previous?.[0] === 'text')
      rows[rows.length - 1] = ['text', previous[1] + event.text, enclosing];
    else if (event.kind === 'text') rows.push(['text', event.text, enclosing]);
    else if (event.kind === 'close' && !event.closingMarkerFound)
      rows.push(['unclosed', names.get(event.rule), enclosing]);
    else rows.push([event.kind, event.text, names.get(event.rule), enclosing]);
  }
  return rows;
}

function eventsFor(rules, chunks) {
  const matcher = compileRules(rules).matcher();
  return [
    ...chunks.flatMap((chunk) => matcher.write(chunk)),
    ...matcher.finish(),
  ];
}

const cases = [
  {
    title: 'a rule listed inside a region is found there',
    rules: [citation, thinking],
    input: '<think>See [1]</think>Yes [2]',
    expected: [
      ['open', '<think>', 'thinking', []],
      ['text', 'See ', ['thinking']],
      ['match', '[1]', 'citation', ['thinking']],
      ['close', '</think>', 'thinking', []],
      ['text', 'Yes ', []],
      ['match', '[2]', 'citation', []],
    ],
  },
  {
    title: 'a rule not listed inside a region is not found there',
    rules: [citation, toolCall],
    input: '<tool_call>\n{"ids": [3]}\n</tool_call>',
    expected: [
      ['open', '<tool_call>\n', 'toolCall', []],
      ['text', '{"ids": [3]}', ['toolCall']],
      ['close', '\n</tool_call>', 'toolCall', []],
    ],
  },
  {
    title: 'a region left open at the end of the stream is closed as not found',
    rules: [hidden],
    input: 'See notes<oai-mem-citation>doc A',
    expected: [
      ['text', 'See notes', []],
      ['open', '<oai-mem-citation>', 'hidden', []],
      ['text', 'doc A', ['hidden']],
      ['unclosed', 'hidden', []],
    ],
  },
  {
    title: 'nested regions left open are closed innermost first',
    rules: [quote],
    input: '<q>a<oai-mem-citation>b',
    expected: [
      ['open', '<q>', 'quote', []],
      ['text', 'a', ['quote']],
      ['open', '<oai-mem-citation>', 'hidden', ['quote']],
      ['text', 'b', ['quote', 'hidden']],
      ['unclosed', 'hidden', ['quote']],
      ['unclosed', 'quote', []],
    ],
  },
  {
    title: 'a tag inside a code span opens no region',
    rules: [codeSpan, thinking],
    input: 'Wrap it in `<think>` tags.',
    expected: [
      ['text', 'Wrap it in ', []],
      ['open', '`', 'codeSpan', []],
      ['text', '<think>', ['codeSpan']],
      ['close', '`', 'codeSpan', []],
      ['text', ' tags.', []],
    ],
  },
  {
    title: 'the closing marker wins over an inner rule at the same start',
    rules: [element],
    input: '<a>x<b></a>',
    expected: [
      ['open', '<a>', 'element', []],
      ['text', 'x', ['element']],
      ['match', '<b>', 'anyTag', ['element']],
      ['close', '</a>', 'element', []],
    ],
  },
];

for (const { title, rules, input, expected } of cases)
  test(title, () => {
    assert.deepEqual(summary(eventsFor(rules, [input])), expected);
    assert.deepEqual(summary(eventsFor(rules, [...input])), expected);
    for (let split = 1; split < input.length; split++)
      assert.deepEqual(
        summary(eventsFor(rules, [input.slice(0, split), input.slice(split)])),
        expected,
        `split at ${split}`,
      );
  });

test('text inside a region is returned before the region closes', () => {
  const matcher = compileRules([thinking]).matcher();
  assert.deepEqual(summary(matcher.write('<think>The user wants')), [
    ['open', '<think>', 'thinking', []],
    ['text', 'The user wants', ['thinking']],
  ]);
});

test('a string rule matches itself and a RegExp rule is a pattern', () => {
  assert.deepEqual(
    eventsFor(['a+', /b+/u], ['aa+bb']).map((event) => [
      event.kind,
      event.text,
      event.rule,
    ]),
    [
      ['text', 'a', undefined],
      ['match', 'a+', 'a+'],
      ['match', 'bb', /b+/u],
    ],
  );
});

test('the earliest start wins, then the earlier rule, with each rule keeping its own groups', () => {
  assert.deepEqual(
    eventsFor(['b', 'ab'], ['ab']).map((event) => event.rule),
    ['ab'],
  );
  assert.deepEqual(
    eventsFor([/a(?<tail>b)/u, /(?<head>a)|c/u], ['abac']).map((event) => [
      event.text,
      event.captures,
      event.groups,
    ]),
    [
      ['ab', ['b'], { tail: 'b' }],
      ['a', ['a'], { head: 'a' }],
      ['c', [undefined], { head: undefined }],
    ],
  );
});

test('the opening marker of a region carries its groups', () => {
  const [open] = eventsFor([element], ['<b>']);
  assert.deepEqual([open.captures, open.groups], [['b'], { name: 'b' }]);
});

test('rules that cannot be used are rejected plainly', () => {
  for (const region of [
    { open: /a*/u, close: 'b' },
    { open: 'a', close: /\b/u },
  ])
    assert.throws(() => compileRules([region]), /at least one character/);
  for (const rule of [5, null, { open: 'a' }])
    assert.throws(() => compileRules([rule]), TypeError);
  assert.throws(() => compileRules([/a/]), /needs the u flag/);
  assert.throws(() => compileRules(/a/u), /expects a list of rules/);
});

test('a template reads the groups of whichever rule matched', () => {
  const word = /(?<word>[a-z]+)/u;
  const number = /\d+/u;
  const source = '<$<word>|$1|$&>';
  const replacer = compileRules([word, number]).replacer(template(source));
  assert.equal(
    replacer.write('ab 12') + replacer.finish(),
    `${'ab'.replace(word, source)} ${'12'.replace(number, source)}`,
  );
});

test('a replacement applies to matches and leaves text and region markers as they are', () => {
  const replacer = compileRules([citation, thinking]).replacer(
    mapMatch((match) =>
      match.rule === citation ? `(${match.groups.number})` : match.text,
    ),
  );
  assert.equal(
    replacer.write('<think>See [1]</think>Yes [2]') + replacer.finish(),
    '<think>See (1)</think>Yes (2)',
  );
});
