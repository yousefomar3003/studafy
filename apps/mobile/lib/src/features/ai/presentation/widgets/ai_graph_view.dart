import 'dart:math' as math;

import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';

import '../../../../design/tokens/app_accent_tokens.dart';
import '../../../../design/tokens/app_radius_tokens.dart';
import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../domain/ai_graph_plot.dart';
import '../../domain/ai_graph_spec.dart';

/// Draws a graph the AI tutor described (`ai_graph_spec.dart`): function curves, data lines or
/// points, or grouped bars, on round-numbered axes.
///
/// The plot area is always left-to-right, x growing rightwards, also in an Arabic answer: that is
/// how graphs are drawn in Arabic textbooks too. The title, axis names and legend are ordinary
/// text in the reading direction, so Arabic labels join and read correctly. Colours come from the
/// app's accent palette for the current brightness, so the graph follows light and dark mode.
///
/// One semantics label describes the whole graph for a screen reader ("Graph: y = x^2"); the
/// painted details are excluded.
class AiGraphView extends StatelessWidget {
  const AiGraphView({required this.spec, super.key});

  final AiGraphSpec spec;

  /// Series colours, in order. Distinct hues that hold contrast on the card in both modes.
  static const _hues = [AppAccent.blue, AppAccent.orange, AppAccent.emerald, AppAccent.fuchsia];

  static List<Color> seriesColors(Brightness brightness) => [for (final hue in _hues) hue.resolve(brightness).solid];

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final colors = seriesColors(theme.brightness);
    final plot = AiGraphPlot.of(spec);
    final names = spec.seriesNames;
    final hasLegend = names.length > 1 || (names.length == 1 && names.first != null);
    final caption = theme.textTheme.labelMedium?.copyWith(color: colorScheme.onSurfaceVariant);

    return Semantics(
      container: true,
      image: true,
      label: _semanticsLabel(),
      child: ExcludeSemantics(
        child: Container(
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.space12,
            AppSpacing.space12,
            AppSpacing.space12,
            AppSpacing.space8,
          ),
          decoration: BoxDecoration(
            color: colorScheme.surface,
            borderRadius: AppRadius.lgRadius,
            border: Border.all(color: colorScheme.outlineVariant),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (spec.title != null) ...[
                Text(spec.title!, style: theme.textTheme.titleSmall, textAlign: TextAlign.center),
                const SizedBox(height: AppSpacing.space8),
              ],
              if (spec.yLabel != null) ...[
                Text(spec.yLabel!, style: caption),
                const SizedBox(height: AppSpacing.space4),
              ],
              LayoutBuilder(
                builder: (context, constraints) {
                  final width = constraints.maxWidth;
                  final height = math.min(260.0, math.max(160.0, width * 0.68));
                  return Directionality(
                    // The plot itself is always left to right; see the class comment.
                    textDirection: TextDirection.ltr,
                    child: CustomPaint(
                      size: Size(width, height),
                      painter: _GraphPainter(
                        spec: spec,
                        plot: plot,
                        colors: colors,
                        axisColor: colorScheme.onSurfaceVariant,
                        gridColor: colorScheme.outlineVariant.withValues(alpha: 0.6),
                        labelStyle: (theme.textTheme.labelSmall ?? const TextStyle(fontSize: 11)).copyWith(
                          color: colorScheme.onSurfaceVariant,
                        ),
                        labelDirection: Directionality.of(context),
                      ),
                    ),
                  );
                },
              ),
              if (spec.xLabel != null) ...[
                const SizedBox(height: AppSpacing.space4),
                Text(spec.xLabel!, style: caption, textAlign: TextAlign.center),
              ],
              if (hasLegend) ...[
                const SizedBox(height: AppSpacing.space8),
                Wrap(
                  spacing: AppSpacing.space12,
                  runSpacing: AppSpacing.space4,
                  children: [
                    for (var i = 0; i < names.length; i++)
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            width: 10,
                            height: 10,
                            decoration: BoxDecoration(
                              color: colors[i % colors.length],
                              borderRadius: AppRadius.smRadius,
                            ),
                          ),
                          const SizedBox(width: AppSpacing.space4),
                          Text(names[i] ?? '${i + 1}', style: caption),
                        ],
                      ),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  String _semanticsLabel() {
    final parts = [
      ?spec.title,
      ...spec.seriesNames.nonNulls,
      if (spec.xLabel != null && spec.yLabel != null) '${spec.yLabel} / ${spec.xLabel}',
    ];
    if (parts.isEmpty) return 'aiAnswer.graph.untitled'.tr();
    return 'aiAnswer.graph.label'.tr(args: [parts.join('; ')]);
  }
}

class _GraphPainter extends CustomPainter {
  _GraphPainter({
    required this.spec,
    required this.plot,
    required this.colors,
    required this.axisColor,
    required this.gridColor,
    required this.labelStyle,
    required this.labelDirection,
  });

  final AiGraphSpec spec;
  final AiGraphPlot plot;
  final List<Color> colors;
  final Color axisColor;
  final Color gridColor;
  final TextStyle labelStyle;

  /// The reading direction for bar labels, which may be Arabic words.
  final TextDirection labelDirection;

  TextPainter _label(String text, {TextDirection direction = TextDirection.ltr, double? maxWidth}) {
    return TextPainter(
      text: TextSpan(text: text, style: labelStyle),
      textDirection: direction,
      maxLines: 1,
      ellipsis: '…',
    )..layout(maxWidth: maxWidth ?? double.infinity);
  }

  @override
  void paint(Canvas canvas, Size size) {
    final yStep = plot.yTicks.length > 1 ? plot.yTicks[1] - plot.yTicks[0] : plot.y.span;
    final xStep = plot.xTicks.length > 1 ? plot.xTicks[1] - plot.xTicks[0] : plot.x.span;
    final yLabels = [for (final tick in plot.yTicks) _label(formatTick(tick, yStep))];
    final leftMargin = yLabels.fold<double>(0, (widest, label) => math.max(widest, label.width)) + 6;
    final bottomMargin = labelStyle.fontSize! * 1.4 + 6;
    final area = Rect.fromLTRB(leftMargin, 6, size.width - 6, size.height - bottomMargin);
    if (area.width <= 0 || area.height <= 0) return;

    double px(double x) => area.left + (x - plot.x.min) / plot.x.span * area.width;
    double py(double y) => area.bottom - (y - plot.y.min) / plot.y.span * area.height;

    final grid = Paint()
      ..color = gridColor
      ..strokeWidth = 1;
    final axis = Paint()
      ..color = axisColor
      ..strokeWidth = 1.25;

    // Horizontal grid lines with their labels.
    for (var i = 0; i < plot.yTicks.length; i++) {
      final y = py(plot.yTicks[i]);
      canvas.drawLine(Offset(area.left, y), Offset(area.right, y), grid);
      final label = yLabels[i];
      label.paint(canvas, Offset(area.left - 4 - label.width, y - label.height / 2));
    }
    for (final label in yLabels) {
      label.dispose();
    }

    if (spec.type == AiGraphType.bar) {
      _paintBars(canvas, area, py);
    } else {
      // Vertical grid lines with their labels.
      for (final tick in plot.xTicks) {
        final x = px(tick);
        canvas.drawLine(Offset(x, area.top), Offset(x, area.bottom), grid);
        final label = _label(formatTick(tick, xStep));
        final left = (x - label.width / 2).clamp(0.0, size.width - label.width);
        label
          ..paint(canvas, Offset(left, area.bottom + 4))
          ..dispose();
      }
      // The axes through zero, when zero is in view.
      if (plot.y.min <= 0 && plot.y.max >= 0) {
        canvas.drawLine(Offset(area.left, py(0)), Offset(area.right, py(0)), axis);
      }
      if (plot.x.min <= 0 && plot.x.max >= 0) {
        canvas.drawLine(Offset(px(0), area.top), Offset(px(0), area.bottom), axis);
      }
      _paintSeries(canvas, area, px, py);
    }

    // The frame's bottom and left edges, so a graph away from zero still reads as a graph.
    canvas.drawLine(area.bottomLeft, area.bottomRight, axis);
    canvas.drawLine(area.bottomLeft, area.topLeft, axis);
  }

  void _paintSeries(Canvas canvas, Rect area, double Function(double) px, double Function(double) py) {
    canvas.save();
    canvas.clipRect(area.inflate(1));
    for (var s = 0; s < plot.runs.length; s++) {
      final line = Paint()
        ..color = colors[s % colors.length]
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.25
        ..strokeJoin = StrokeJoin.round
        ..strokeCap = StrokeCap.round;
      for (final run in plot.runs[s]) {
        final path = Path();
        for (var i = 0; i < run.length; i++) {
          final (x, y) = run[i];
          // Clamp far-off values so the path stays numerically sane; the clip hides the excess.
          final dy = py(y).clamp(area.top - area.height * 4, area.bottom + area.height * 4);
          if (i == 0) {
            path.moveTo(px(x), dy);
          } else {
            path.lineTo(px(x), dy);
          }
        }
        canvas.drawPath(path, line);
      }
    }
    for (var s = 0; s < plot.dots.length; s++) {
      final dot = Paint()..color = colors[s % colors.length];
      for (final (x, y) in plot.dots[s]) {
        canvas.drawCircle(Offset(px(x), py(y)), 3.5, dot);
      }
    }
    canvas.restore();
  }

  void _paintBars(Canvas canvas, Rect area, double Function(double) py) {
    final groups = spec.labels.length;
    final slot = area.width / groups;
    final seriesCount = spec.series.length;
    final groupWidth = slot * 0.72;
    final barWidth = groupWidth / seriesCount;
    final zero = py(0.0.clamp(plot.y.min, plot.y.max));
    canvas.save();
    canvas.clipRect(area);
    for (var g = 0; g < groups; g++) {
      final groupLeft = area.left + slot * g + (slot - groupWidth) / 2;
      for (var s = 0; s < seriesCount; s++) {
        final top = py(spec.series[s].values[g]);
        final rect = Rect.fromLTRB(
          groupLeft + barWidth * s + 1,
          math.min(top, zero),
          groupLeft + barWidth * (s + 1) - 1,
          math.max(top, zero),
        );
        canvas.drawRRect(
          RRect.fromRectAndCorners(rect, topLeft: const Radius.circular(3), topRight: const Radius.circular(3)),
          Paint()..color = colors[s % colors.length],
        );
      }
    }
    canvas.restore();
    // Category labels, centred under each group, shortened to the slot.
    for (var g = 0; g < groups; g++) {
      final label = _label(spec.labels[g], direction: labelDirection, maxWidth: math.max(8, slot - 2));
      label
        ..paint(canvas, Offset(area.left + slot * g + (slot - label.width) / 2, area.bottom + 4))
        ..dispose();
    }
  }

  @override
  bool shouldRepaint(_GraphPainter old) =>
      old.spec != spec ||
      old.axisColor != axisColor ||
      old.gridColor != gridColor ||
      old.labelStyle != labelStyle ||
      old.labelDirection != labelDirection ||
      !_sameColors(old.colors, colors);

  static bool _sameColors(List<Color> a, List<Color> b) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i] != b[i]) return false;
    }
    return true;
  }
}
