import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_math_fork/flutter_math.dart';

import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../domain/ai_answer_segments.dart';
import 'ai_graph_view.dart';

/// An AI tutor answer, drawn: prose as text, `$...$` formulas typeset inside the line, `$$...$$`
/// formulas on a line of their own, and `[[graph]]` blocks as graphs (`ai_answer_segments.dart`
/// splits the text; `ai_graph_view.dart` draws a graph).
///
/// Used for Ask AI's answer bubble and the explain card, the surfaces whose prompt asks the model
/// for LaTeX (`apps/api/src/modules/ai/language.ts`, `MATH_TEXT_RULE`). Nothing here can fail
/// loudly: a formula the renderer cannot typeset shows as the text the model wrote, and a graph
/// that does not validate is replaced by a one-line note, never by its JSON.
///
/// Formulas are always laid out left to right, also inside an Arabic (right-to-left) paragraph,
/// the way Arabic maths books print them; the prose around them keeps the ambient direction.
///
/// While [streaming], an unfinished formula or graph at the end of the text is held back until it
/// is complete (see `parseAiAnswer`), and [trailing] (the typing cursor) follows the last line.
class AiRichAnswer extends StatelessWidget {
  const AiRichAnswer({
    required this.text,
    this.style,
    this.streaming = false,
    this.selectable = false,
    this.trailing,
    super.key,
  });

  final String text;

  /// The prose style; formulas take its size and colour.
  final TextStyle? style;

  final bool streaming;

  /// Wraps the answer in a [SelectionArea], so the prose can be selected and copied in part.
  final bool selectable;

  /// A span appended after the last line, e.g. the streaming cursor.
  final InlineSpan? trailing;

  @override
  Widget build(BuildContext context) {
    final textStyle = DefaultTextStyle.of(context).style.merge(style);
    final segments = parseAiAnswer(text, streaming: streaming);
    final blocks = <Widget>[];
    var paragraph = <InlineSpan>[];

    void flushParagraph() {
      if (paragraph.isEmpty) return;
      blocks.add(Text.rich(TextSpan(children: paragraph), style: textStyle));
      paragraph = [];
    }

    for (final segment in segments) {
      switch (segment) {
        case AiTextSegment(:final text):
          paragraph.add(TextSpan(text: text));
        case AiMathSegment(display: false):
          paragraph.add(
            WidgetSpan(
              alignment: PlaceholderAlignment.middle,
              child: _Formula(segment: segment, style: textStyle),
            ),
          );
        case AiMathSegment(display: true):
          flushParagraph();
          blocks.add(_Formula(segment: segment, style: textStyle));
        case AiGraphSegment(:final spec?):
          flushParagraph();
          blocks.add(AiGraphView(spec: spec));
        case AiGraphSegment():
          flushParagraph();
          blocks.add(const _GraphUnavailable());
      }
    }
    if (trailing != null) paragraph.add(trailing!);
    flushParagraph();

    final column = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 0; i < blocks.length; i++) ...[if (i > 0) const SizedBox(height: AppSpacing.space8), blocks[i]],
      ],
    );
    return selectable ? SelectionArea(child: column) : column;
  }
}

/// One formula, typeset left to right. Falls back to the LaTeX as written (delimiters included)
/// when the renderer cannot parse or lay it out, so the student never gets a blank or a crash.
class _Formula extends StatelessWidget {
  const _Formula({required this.segment, required this.style});

  final AiMathSegment segment;
  final TextStyle style;

  @override
  Widget build(BuildContext context) {
    final math = Math.tex(
      segment.tex,
      mathStyle: segment.display ? MathStyle.display : MathStyle.text,
      // The renderer needs a concrete size and colour; the prose style normally has both.
      textStyle: style.copyWith(
        height: 1,
        fontSize: style.fontSize ?? 16,
        color: style.color ?? Theme.of(context).colorScheme.onSurface,
      ),
      onErrorFallback: (_) => Text(segment.source, style: style, textDirection: TextDirection.ltr),
    );
    // A long formula scrolls sideways instead of overflowing the bubble.
    final scrollable = SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      padding: segment.display ? const EdgeInsets.symmetric(vertical: AppSpacing.space4) : null,
      child: math,
    );
    return Semantics(
      label: 'aiAnswer.formula'.tr(args: [segment.tex]),
      child: ExcludeSemantics(
        child: Directionality(
          textDirection: TextDirection.ltr,
          child: segment.display ? Center(child: scrollable) : scrollable,
        ),
      ),
    );
  }
}

/// Stands in for a graph block that did not validate (or was cut off with the answer).
class _GraphUnavailable extends StatelessWidget {
  const _GraphUnavailable();

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final color = theme.colorScheme.onSurfaceVariant;
    return Row(
      children: [
        Icon(Icons.insert_chart_outlined, size: 16, color: color),
        const SizedBox(width: AppSpacing.space4),
        Expanded(
          child: Text(
            'aiAnswer.graph.unavailable'.tr(),
            style: theme.textTheme.bodySmall?.copyWith(color: color, fontStyle: FontStyle.italic),
          ),
        ),
      ],
    );
  }
}
