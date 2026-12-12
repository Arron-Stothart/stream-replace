Stream Replace is a library for parsing and transforming streamed text. Callers supply a list of rules, and matches for those rules are found while the text is still streaming. A match can be replaced with other text or passed to the caller. Rules can be plain strings, regular expressions, or regions. A region is a pair of matches, one for an opening marker and one for a closing marker, such as `<think>` and `</think>`. The text between the two is streamed as well. Only the text that could still become part of a match is held back, and all text before that point is streamed immediately. 

Stream Replace is intended mainly for text streamed from LLMs. It is intended to cover the uses of the Codex stream parser and the output parsers in vLLM, which include citations, hidden tags, thinking blocks and tool calls. The core contains no code for any one of these uses. Each use is written as a list of rules, so the same core also works for logs, proxies and large files.

The transform will produce a sequence of events, which can be stretches of plain text, matches for a rule, or the start or end of a region.

When more than one match is possible, the match that starts earliest is chosen. If two matches start at the same place, the match for the rule that comes first in the list is chosen.

A region has its own list of rules, which apply to the text between its opening marker and its closing marker, and can include other regions. If the stream ends while a region is open, we should return an event making it clear that the closing marker was never found so the caller can decide what to do.

We should support regular expression stanadrds from any language, but we'll start with JS syntax. Backreferences, lookahead and lookbehind are not current supported in any syntax, but would be cool.

Some rules can hold back an unlimited amount of text. With a regular expression such as `<think>[\s\S]*</think>`, all the text after `<think>` could still become part of a match. A rule can be given a limit on the length of its matches. Text that is further back than the limit can no longer become part of a match, so it is streamed. 

Some settings change the output, such as a limit on the length of matches. Other settings change only speed and memory use, such as the size of a cache.

When a list of rules is compiled, we should give the user a report saying whether any rule can hold back an unlimited amount of text, how large the compiled rules are, and whether a match can begin at almost any character, which makes matching slower. Compiled rules can be shared by many streams, and each stream keeps a small amount of state of its own.

What counts as a match is defined by the rules. Different kinds of rule can be matched by different methods, provided each method finds the same matches and also finds how much of the text can no longer become part of a match. We're thinking regular expressions should be matched by a Pike VM, which reads each character once and records every match that is still possible. The time taken by the Pike VM grows in proportion to the length of the text for every regular expression. Lists of plain strings can be matched with a lookup table.

A rule can also be matched by code that the caller supplies, for conditions that a regular expression cannot describe. That code has to find the same two things: where the matches are, and how much of the text can no longer become part of a match. The statements in this document hold for such a rule only if that code is correct.

The matching engine should be wrriten as a core that adapters for every programming language (such as Web Streams and Node streams in JavaScript and asyncio in Python) can share. Replacing matches and extracting regions are written in these layers, using the events. A replacement can wait for a synchronous process, such as fetching the title of a citation. The output stays in order while the replacement waits, and the wait can be cancelled.

The core has no rules of its own for formats such as Markdown, JSON or HTML. Rules for a format are provided as a separate list that the caller can add. A list of rules for Markdown, for example, makes code spans and code blocks into regions, so that other rules do not match inside code.