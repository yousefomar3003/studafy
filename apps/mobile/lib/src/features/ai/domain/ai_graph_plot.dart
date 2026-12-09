/// The geometry of an AI tutor graph, in data coordinates: the visible ranges, the ticks, and the
/// polylines to draw. Pure Dart, so the sampling and range rules are unit-tested apart from the
/// painter (`presentation/widgets/ai_graph_view.dart`), which only maps these onto pixels.
library;

import 'dart:math' as math;

import 'ai_graph_spec.dart';

class AiGraphPlot {
  const AiGraphPlot._({
    required this.x,
    required this.y,
    required this.xTicks,
    required this.yTicks,
    this.runs = const [],
    this.dots = const [],
  });

  /// Samples per function across the x range: smooth at phone width, cheap to evaluate.
  static const functionSamples = 240;

  final AiGraphRange x;
  final AiGraphRange y;
  final List<double> xTicks;
  final List<double> yTicks;

  /// Per series, the connected pieces of its line. A function's line breaks where it is undefined
  /// (`sqrt` left of zero) or jumps across an asymptote (`tan`, `1/x`), so no false vertical line
  /// is drawn there. Empty for points and bar graphs.
  final List<List<List<(double, double)>>> runs;

  /// Per series, the points marked with a dot: the data of a line or points graph.
  final List<List<(double, double)>> dots;

  factory AiGraphPlot.of(AiGraphSpec spec) => switch (spec.type) {
    AiGraphType.function => _function(spec),
    AiGraphType.line || AiGraphType.points => _data(spec),
    AiGraphType.bar => _bar(spec),
  };

  /// True when there is something to draw: a function defined somewhere in its range, or data.
  bool get hasContent => runs.any((series) => series.isNotEmpty) || dots.any((series) => series.isNotEmpty);

  static AiGraphPlot _function(AiGraphSpec spec) {
    final x = spec.xRange!;
    final samples = <List<(double, double)?>>[];
    final finiteYs = <double>[];
    for (final function in spec.functions) {
      final points = <(double, double)?>[];
      for (var i = 0; i <= functionSamples; i++) {
        final xi = x.min + x.span * i / functionSamples;
        final yi = function.expression.evaluate(xi);
        if (yi.isFinite) {
          points.add((xi, yi));
          finiteYs.add(yi);
        } else {
          points.add(null);
        }
      }
      samples.add(points);
    }

    final y = spec.yRange ?? _autoRange(finiteYs, robust: true);
    final middle = (y.min + y.max) / 2;
    bool outside(double value) => value < y.min || value > y.max;

    final runs = <List<List<(double, double)>>>[];
    for (final points in samples) {
      final pieces = <List<(double, double)>>[];
      var current = <(double, double)>[];
      (double, double)? previous;
      for (final point in points) {
        if (point == null) {
          if (current.length > 1) pieces.add(current);
          current = [];
          previous = null;
          continue;
        }
        if (previous != null) {
          final (_, y0) = previous;
          final (_, y1) = point;
          // An asymptote: the line leaves the view on one side and comes back on the other.
          final jumpsAcross =
              (y1 - y0).abs() > y.span && (outside(y0) || outside(y1)) && (y0 - middle).sign != (y1 - middle).sign;
          if (jumpsAcross) {
            if (current.length > 1) pieces.add(current);
            current = [];
          }
        }
        current.add(point);
        previous = point;
      }
      if (current.length > 1) pieces.add(current);
      runs.add(pieces);
    }

    return AiGraphPlot._(x: x, y: y, xTicks: niceTicks(x), yTicks: niceTicks(y), runs: runs);
  }

  static AiGraphPlot _data(AiGraphSpec spec) {
    final xs = [
      for (final series in spec.series)
        for (final (px, _) in series.points) px,
    ];
    final ys = [
      for (final series in spec.series)
        for (final (_, py) in series.points) py,
    ];
    final x = spec.xRange ?? _autoRange(xs, pad: 0.05);
    final y = spec.yRange ?? _autoRange(ys);
    final dots = [for (final series in spec.series) series.points];
    final runs = spec.type == AiGraphType.line
        ? [
            for (final series in spec.series)
              [
                if (series.points.length > 1) [...series.points]..sort((a, b) => a.$1.compareTo(b.$1)),
              ],
          ]
        : const <List<List<(double, double)>>>[];
    return AiGraphPlot._(x: x, y: y, xTicks: niceTicks(x), yTicks: niceTicks(y), runs: runs, dots: dots);
  }

  static AiGraphPlot _bar(AiGraphSpec spec) {
    final values = [for (final series in spec.series) ...series.values];
    final AiGraphRange y;
    if (spec.yRange != null) {
      y = spec.yRange!;
    } else {
      // Bars grow from zero, so zero is always in view.
      final low = math.min(0.0, values.reduce(math.min));
      final high = math.max(0.0, values.reduce(math.max));
      final span = high - low == 0 ? 1.0 : high - low;
      y = AiGraphRange(low < 0 ? low - span * 0.08 : 0, high > 0 ? high + span * 0.1 : span * 0.1);
    }
    // One slot per label; the x range is the slot index range.
    final x = AiGraphRange(-0.5, spec.labels.length - 0.5);
    return AiGraphPlot._(x: x, y: y, xTicks: const [], yTicks: niceTicks(y));
  }

  /// The range a set of values needs, padded. With [robust], a few huge outliers (the samples
  /// right next to an asymptote) do not squash the rest of the curve into a flat line.
  static AiGraphRange _autoRange(List<double> values, {double pad = 0.08, bool robust = false}) {
    if (values.isEmpty) return const AiGraphRange(-1, 1);
    final sorted = [...values]..sort();
    var low = sorted.first;
    var high = sorted.last;
    if (robust && sorted.length >= 20) {
      final q05 = sorted[(sorted.length * 0.05).floor()];
      final q95 = sorted[(sorted.length * 0.95).floor().clamp(0, sorted.length - 1)];
      if (high - low > 20 * (q95 - q05) && q95 > q05) {
        final spread = q95 - q05;
        low = q05 - spread * 0.5;
        high = q95 + spread * 0.5;
      }
    }
    var span = high - low;
    if (span < AiGraphSpec.minSpan) {
      final half = math.max(1.0, low.abs() * 0.5);
      return AiGraphRange(low - half, high + half);
    }
    span = math.min(span, AiGraphSpec.maxSpan);
    return AiGraphRange(low - span * pad, high + span * pad);
  }
}

/// Up to about six round tick values (1, 2 or 5 times a power of ten apart) inside [range].
List<double> niceTicks(AiGraphRange range, {int target = 5}) {
  final step = niceStep(range.span / target);
  if (!(step > 0) || !step.isFinite) return const [];
  final first = (range.min / step).ceil();
  final last = (range.max / step).floor();
  if (last - first > 50) return const [];
  return [
    for (var i = first; i <= last; i++)
      // Snap -0.0 and float noise (0.30000000000000004) to the round value it stands for.
      double.parse((i * step).toStringAsPrecision(12)) + 0.0,
  ];
}

/// The round step (1, 2 or 5 times a power of ten) nearest above [rough].
double niceStep(double rough) {
  if (!(rough > 0) || !rough.isFinite) return 0;
  final magnitude = math.pow(10, (math.log(rough) / math.ln10).floor()).toDouble();
  final fraction = rough / magnitude;
  final nice = fraction <= 1
      ? 1
      : fraction <= 2
      ? 2
      : fraction <= 5
      ? 5
      : 10;
  return nice * magnitude;
}

/// A tick value as a short label: no trailing zeros, at most four decimals.
String formatTick(double value, double step) {
  if (value == 0) return '0';
  final decimals = step >= 1 ? 0 : math.min(4, -(math.log(step) / math.ln10).floor());
  final abs = value.abs();
  if (abs >= 1e5 || abs < 1e-4) {
    return value.toStringAsExponential(1).replaceFirst('e+', 'e');
  }
  return value.toStringAsFixed(decimals);
}
