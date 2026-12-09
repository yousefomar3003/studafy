/// Splits an AI tutor answer into what the app draws: prose, formulas and graphs.
///
/// The tutor writes plain text, with formulas in LaTeX and graphs as small JSON blocks
/// (`apps/api/src/modules/ai/language.ts`, `MATH_TEXT_RULE` and `GRAPH_RULE`):
///
///   - `$...$`: an inline formula, inside a line of prose;
///   - `$$...$$`: a display formula, drawn on its own line (it may span lines);
///   - `[[graph]]` JSON `[[/graph]]`: a graph (`ai_graph_spec.dart`), drawn by the app.
///
/// A dollar sign is often not math, so the inline rules are the ones Pandoc uses for `$`, plus one
/// for prices written the Arabic way ("5$"):
///
///   - `\$` is a literal dollar sign, never a delimiter;
///   - an opening `$` must be followed by a non-space and not be preceded by a digit ("5$ each",
///     "سعره 5$") — so "costs $5 and $7" and "5$ or 7$" stay prose;
///   - the closing `$` is the first unescaped `$` after it on the same line, and must be preceded
///     by a non-space and not followed by a digit; otherwise the opening `$` was literal;
///   - a formula holding Arabic letters stays prose: the math renderer cannot join Arabic letters,
///     so it would draw them separate and reversed (the prompt keeps words outside formulas).
///
/// [streaming] is for an answer still arriving token by token (Ask AI streams its answer). There,
/// an unclosed construct at the end is held back instead of shown raw, until its closing
/// delimiter arrives: an unfinished `$$` formula or graph block, a `$` whose formula is still being
/// written on the last line, or the first characters of `[[graph]]`. Once the answer is complete,
/// an unclosed `$`/`$$` is shown as the literal text it is, and an unclosed graph block (an answer
/// cut off mid-graph) becomes an invalid graph, which the view hides.
///
/// Citation markers (`[2]`) are left in the prose; the source chips under the answer come from the
/// server's validated citation list, not from this parser.
library;

import 'ai_graph_spec.dart';

sealed class AiAnswerSegment {
  const AiAnswerSegment();
}

/// Prose, drawn as written.
class AiTextSegment extends AiAnswerSegment {
  const AiTextSegment(this.text);
  final String text;

  @override
  bool operator ==(Object other) => other is AiTextSegment && other.text == text;
  @override
  int get hashCode => text.hashCode;
  @override
  String toString() => 'AiTextSegment(${text.replaceAll('\n', r'\n')})';
}

/// A formula. [tex] is the LaTeX between the delimiters; [source] is the text as written,
/// delimiters included, which the view shows if the renderer cannot typeset [tex].
class AiMathSegment extends AiAnswerSegment {
  const AiMathSegment({required this.tex, required this.source, required this.display});
  final String tex;
  final String source;

  /// True for `$$...$$`: drawn as its own block, centred. False for `$...$`, inside the prose.
  final bool display;

  @override
  bool operator ==(Object other) =>
      other is AiMathSegment && other.tex == tex && other.source == source && other.display == display;
  @override
  int get hashCode => Object.hash(tex, source, display);
  @override
  String toString() => 'AiMathSegment(${display ? 'display' : 'inline'}: $tex)';
}

/// A graph block. [spec] is null when its JSON did not validate (or the block was cut off): the
/// view then hides it, never showing the JSON.
class AiGraphSegment extends AiAnswerSegment {
  const AiGraphSegment({required this.spec, required this.source});
  final AiGraphSpec? spec;
  final String source;

  bool get isValid => spec != null;

  @override
  bool operator ==(Object other) => other is AiGraphSegment && other.source == source;
  @override
  int get hashCode => source.hashCode;
  @override
  String toString() => 'AiGraphSegment(${isValid ? 'valid' : 'invalid'})';
}

const _graphOpen = '[[graph]]';
const _graphClose = '[[/graph]]';

/// Longest inline formula. Also how much of a streaming answer's last line an unclosed `$` may
/// hold back: past this, it cannot be a formula, so the text shows as prose.
const aiInlineMathMaxLength = 300;

/// Longest display formula; past this an unclosed `$$` is prose.
const aiDisplayMathMaxLength = 3000;

final _arabicLetter = RegExp(r'[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]');

bool _isDigit(String char) => char.codeUnitAt(0) >= 0x30 && char.codeUnitAt(0) <= 0x39;
bool _isSpace(String char) => char == ' ' || char == '\t' || char == '\n' || char == '\r';

/// Parses [text] into segments, in order. Never throws: whatever does not parse is prose.
List<AiAnswerSegment> parseAiAnswer(String text, {bool streaming = false}) => _AnswerParser(text, streaming).parse();

/// The answer as text to copy: prose and formulas as written (a formula keeps its LaTeX, without
/// the dollar signs), graph blocks left out — their JSON means nothing outside the app.
String aiAnswerCopyText(String text) {
  final buffer = StringBuffer();
  for (final segment in parseAiAnswer(text)) {
    switch (segment) {
      case AiTextSegment(:final text):
        buffer.write(text);
      case AiMathSegment(:final tex, display: false):
        buffer.write(tex);
      case AiMathSegment(:final tex, display: true):
        buffer.write('\n$tex\n');
      case AiGraphSegment():
        buffer.write('\n');
    }
  }
  return buffer.toString().replaceAll(RegExp(r'\n{3,}'), '\n\n').trim();
}

class _AnswerParser {
  _AnswerParser(this.text, this.streaming);

  final String text;
  final bool streaming;
  final List<AiAnswerSegment> _segments = [];
  final StringBuffer _prose = StringBuffer();

  /// Set after a block: the line break that put the block on its own line is dropped from the
  /// prose that follows it.
  var _skipLeadingBreak = false;

  List<AiAnswerSegment> parse() {
    var i = 0;
    while (i < text.length) {
      final char = text[i];

      if (char == r'\' && i + 1 < text.length && text[i + 1] == r'$') {
        _prose.write(r'$');
        i += 2;
        continue;
      }

      if (char == '[' && text.startsWith(_graphOpen, i)) {
        final next = _graph(i);
        if (next == null) break; // streaming: hold the unfinished block back
        i = next;
        continue;
      }

      if (char == r'$' && i + 1 < text.length && text[i + 1] == r'$') {
        final next = _displayMath(i);
        if (next == null) break; // streaming: hold the unfinished formula back
        i = next;
        continue;
      }

      if (char == r'$') {
        final next = _inlineMath(i);
        if (next == null) break; // streaming: the formula on the last line is still arriving
        i = next;
        continue;
      }

      if (streaming && _isHeldBackTail(i)) break;
      _prose.write(char);
      i++;
    }
    _flushProse();
    return _segments;
  }

  /// While streaming, the last few characters may be the start of a delimiter that the next
  /// token completes: a lone `$` or `\`, or the beginning of `[[graph]]`.
  bool _isHeldBackTail(int i) {
    final rest = text.substring(i);
    if (rest == r'\') return true;
    return rest.length < _graphOpen.length && _graphOpen.startsWith(rest);
  }

  /// A graph block at [start]. Returns the index after it, or null to stop (streaming, unclosed).
  int? _graph(int start) {
    final bodyStart = start + _graphOpen.length;
    final close = text.indexOf(_graphClose, bodyStart);
    if (close < 0) {
      if (streaming) return null;
      _block(AiGraphSegment(spec: null, source: text.substring(start)));
      return text.length;
    }
    final end = close + _graphClose.length;
    final json = text.substring(bodyStart, close);
    _block(AiGraphSegment(spec: AiGraphSpec.tryParse(json), source: text.substring(start, end)));
    return end;
  }

  /// A `$$` formula at [start]. Returns the index after it, or null to stop (streaming, unclosed).
  int? _displayMath(int start) {
    final bodyStart = start + 2;
    var close = -1;
    for (var j = bodyStart; j < text.length - 1; j++) {
      if (text[j] == r'\') {
        j++; // an escaped character, `\$` included, never closes
        continue;
      }
      if (text[j] == r'$' && text[j + 1] == r'$') {
        close = j;
        break;
      }
    }
    if (close < 0) {
      if (streaming && text.length - bodyStart <= aiDisplayMathMaxLength) return null;
      _prose.write(r'$$');
      return bodyStart;
    }
    final tex = text.substring(bodyStart, close).trim();
    final end = close + 2;
    if (tex.isEmpty || tex.length > aiDisplayMathMaxLength || _arabicLetter.hasMatch(tex)) {
      _prose.write(text.substring(start, end));
      return end;
    }
    _block(AiMathSegment(tex: tex, source: text.substring(start, end), display: true));
    return end;
  }

  /// A `$` at [start]: an inline formula, or a literal dollar sign. Returns the index to continue
  /// from, or null to stop (streaming, a formula still arriving on the last line).
  int? _inlineMath(int start) {
    final before = start > 0 ? text[start - 1] : null;
    final after = start + 1 < text.length ? text[start + 1] : null;
    if (after == null) {
      // A `$` at the very end: while streaming, the next token decides what it is.
      if (streaming) return null;
      _prose.write(r'$');
      return start + 1;
    }
    if (_isSpace(after) || (before != null && _isDigit(before))) {
      _prose.write(r'$');
      return start + 1;
    }

    var close = -1;
    var j = start + 1;
    for (; j < text.length; j++) {
      final c = text[j];
      if (c == '\n') break;
      if (c == r'\') {
        j++;
        continue;
      }
      if (c == r'$') {
        close = j;
        break;
      }
    }

    if (close < 0) {
      final reachedEnd = j >= text.length;
      if (streaming && reachedEnd && text.length - start <= aiInlineMathMaxLength) return null;
      _prose.write(r'$');
      return start + 1;
    }

    final tex = text.substring(start + 1, close);
    final closeBefore = text[close - 1];
    final closeAfter = close + 1 < text.length ? text[close + 1] : null;
    final valid =
        !_isSpace(closeBefore) &&
        (closeAfter == null || !_isDigit(closeAfter)) &&
        tex.length <= aiInlineMathMaxLength &&
        !_arabicLetter.hasMatch(tex);
    if (!valid) {
      _prose.write(r'$');
      return start + 1;
    }
    _flushProse();
    _skipLeadingBreak = false;
    _segments.add(AiMathSegment(tex: tex, source: text.substring(start, close + 1), display: false));
    return close + 1;
  }

  /// Adds a block (display formula or graph), trimming the line breaks around it: the block is
  /// drawn on its own line, so the newlines that put it there in the text would double the gap.
  void _block(AiAnswerSegment segment) {
    final before = _prose.toString().replaceFirst(RegExp(r'[ \t]*\n[ \t\n]*$'), '');
    _prose
      ..clear()
      ..write(before);
    _flushProse();
    _segments.add(segment);
    _skipLeadingBreak = true;
  }

  void _flushProse() {
    var prose = _prose.toString();
    _prose.clear();
    if (_skipLeadingBreak) {
      prose = prose.replaceFirst(RegExp(r'^[ \t]*\n[ \t\n]*'), '');
      if (prose.isNotEmpty) _skipLeadingBreak = false;
    }
    if (prose.isEmpty) return;
    final last = _segments.isEmpty ? null : _segments.last;
    if (last is AiTextSegment) {
      _segments[_segments.length - 1] = AiTextSegment(last.text + prose);
    } else {
      _segments.add(AiTextSegment(prose));
    }
  }
}
