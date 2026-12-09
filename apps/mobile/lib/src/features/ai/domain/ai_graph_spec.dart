/// A graph the AI tutor asked the app to draw, parsed and validated from the JSON line of a
/// `[[graph]]` block (`ai_answer_segments.dart`).
///
/// The model cannot draw, so it describes the graph in the small format its prompt defines
/// (`apps/api/src/modules/ai/language.ts`, `GRAPH_RULE`):
///
/// ```text
/// [[graph]]
/// {"type":"function","x":[-3,3],"fns":[{"expr":"x^2-1","name":"y = x^2 - 1"}],"xLabel":"x","yLabel":"y"}
/// [[/graph]]
/// ```
///
///   - `"function"`: `fns`, 1-4 of `{"expr", "name"?}` (expressions in `x`, `ai_math_expression.dart`),
///     `x: [min, max]` and an optional `y: [min, max]`;
///   - `"line"` or `"points"`: `series`, 1-4 of `{"name"?, "points": [[x, y], ...]}`;
///   - `"bar"`: `labels` (one per bar group) and `series`, 1-3 of `{"name"?, "values": [...]}` with
///     one value per label;
///   - optional `title`, `xLabel`, `yLabel` on every type.
///
/// The text is model output, so validation is strict on everything it reads: a wrong type, a
/// value out of range, an expression outside the grammar or a list too long rejects the whole
/// graph (the answer then hides the block; it never shows the JSON). Keys it does not know are
/// ignored rather than rejected, so a harmless extra field does not cost the student the graph.
library;

import 'dart:convert';

import 'ai_math_expression.dart';

enum AiGraphType { function, line, points, bar }

/// One plotted function.
class AiGraphFunction {
  const AiGraphFunction({required this.expression, this.name});
  final AiMathExpression expression;

  /// The legend label, e.g. "y = x^2 - 1". Null shows the expression itself.
  final String? name;

  String get label => name ?? 'y = ${expression.source}';
}

/// One data series: [points] for a line or scatter graph, [values] (one per label) for bars.
class AiGraphSeries {
  const AiGraphSeries({this.name, this.points = const [], this.values = const []});
  final String? name;
  final List<(double, double)> points;
  final List<double> values;
}

/// A closed numeric range, `min < max`.
class AiGraphRange {
  const AiGraphRange(this.min, this.max);
  final double min;
  final double max;
  double get span => max - min;
}

class AiGraphSpec {
  const AiGraphSpec._({
    required this.type,
    this.title,
    this.xLabel,
    this.yLabel,
    this.xRange,
    this.yRange,
    this.functions = const [],
    this.series = const [],
    this.labels = const [],
  });

  /// Largest JSON accepted: a few hundred points of data at most.
  static const maxJsonLength = 8000;
  static const maxFunctions = 4;
  static const maxSeries = 4;
  static const maxBarSeries = 3;
  static const maxPoints = 200;
  static const maxBars = 24;
  static const maxTitleLength = 80;
  static const maxLabelLength = 40;

  /// Widest axis accepted, and the narrowest: beyond either the tick labels stop being readable.
  static const maxSpan = 1e6;
  static const minSpan = 1e-6;

  final AiGraphType type;
  final String? title;
  final String? xLabel;
  final String? yLabel;

  /// The x range for a function graph (always set) or as the model gave it.
  final AiGraphRange? xRange;
  final AiGraphRange? yRange;
  final List<AiGraphFunction> functions;
  final List<AiGraphSeries> series;

  /// The bar groups' labels, for a bar graph.
  final List<String> labels;

  /// The legend's entries, in drawing order.
  List<String?> get seriesNames => type == AiGraphType.function
      ? [for (final function in functions) function.label]
      : [for (final item in series) item.name];

  /// Parses and validates one block's JSON, or returns null when it is not a valid graph.
  static AiGraphSpec? tryParse(String json) {
    try {
      return parse(json);
    } on FormatException {
      return null;
    }
  }

  /// Parses and validates one block's JSON; throws a [FormatException] saying why it is invalid.
  static AiGraphSpec parse(String json) {
    final trimmed = json.trim();
    if (trimmed.length > maxJsonLength) throw const FormatException('graph JSON too long');
    final Object? decoded;
    try {
      decoded = jsonDecode(trimmed);
    } on FormatException {
      throw const FormatException('graph is not JSON');
    }
    if (decoded is! Map<String, Object?>) throw const FormatException('graph is not an object');

    final type = switch (decoded['type']) {
      'function' => AiGraphType.function,
      'line' => AiGraphType.line,
      'points' => AiGraphType.points,
      'bar' => AiGraphType.bar,
      _ => throw const FormatException('unknown graph type'),
    };
    final title = _optionalText(decoded['title'], maxTitleLength);
    final xLabel = _optionalText(decoded['xLabel'], maxLabelLength);
    final yLabel = _optionalText(decoded['yLabel'], maxLabelLength);
    final xRange = _optionalRange(decoded['x']);
    final yRange = _optionalRange(decoded['y']);

    switch (type) {
      case AiGraphType.function:
        if (xRange == null) throw const FormatException('a function graph needs an x range');
        final functions = _list(decoded['fns'], 1, maxFunctions).map(_function).toList();
        return AiGraphSpec._(
          type: type,
          title: title,
          xLabel: xLabel,
          yLabel: yLabel,
          xRange: xRange,
          yRange: yRange,
          functions: functions,
        );
      case AiGraphType.line:
      case AiGraphType.points:
        final series = _list(decoded['series'], 1, maxSeries).map(_pointSeries).toList();
        return AiGraphSpec._(
          type: type,
          title: title,
          xLabel: xLabel,
          yLabel: yLabel,
          xRange: xRange,
          yRange: yRange,
          series: series,
        );
      case AiGraphType.bar:
        final labels = [for (final label in _list(decoded['labels'], 1, maxBars)) _text(label, maxLabelLength)];
        final series = _list(decoded['series'], 1, maxBarSeries).map(_barSeries).toList();
        if (series.any((item) => item.values.length != labels.length)) {
          throw const FormatException('each bar series needs one value per label');
        }
        return AiGraphSpec._(
          type: type,
          title: title,
          xLabel: xLabel,
          yLabel: yLabel,
          yRange: yRange,
          series: series,
          labels: labels,
        );
    }
  }

  static List<Object?> _list(Object? value, int min, int max) {
    if (value is! List<Object?> || value.length < min || value.length > max) {
      throw FormatException('expected a list of $min to $max items');
    }
    return value;
  }

  static String _text(Object? value, int maxLength) {
    if (value is! String) throw const FormatException('expected text');
    final text = value.replaceAll(RegExp(r'\s+'), ' ').trim();
    if (text.isEmpty || text.length > maxLength) throw const FormatException('text too long or empty');
    return text;
  }

  static String? _optionalText(Object? value, int maxLength) {
    if (value == null) return null;
    return _text(value, maxLength);
  }

  static double _number(Object? value) {
    if (value is! num) throw const FormatException('expected a number');
    final number = value.toDouble();
    if (!number.isFinite || number.abs() > 1e12) throw const FormatException('number out of range');
    return number;
  }

  static AiGraphRange? _optionalRange(Object? value) {
    if (value == null) return null;
    final pair = _list(value, 2, 2);
    final min = _number(pair[0]);
    final max = _number(pair[1]);
    final span = max - min;
    if (!(span >= minSpan) || span > maxSpan) throw const FormatException('bad range');
    return AiGraphRange(min, max);
  }

  static AiGraphFunction _function(Object? value) {
    if (value is! Map<String, Object?>) throw const FormatException('expected a function');
    final expr = value['expr'];
    if (expr is! String) throw const FormatException('a function needs an expr');
    final expression = AiMathExpression.tryParse(expr);
    if (expression == null) throw const FormatException('expression outside the grammar');
    return AiGraphFunction(expression: expression, name: _optionalText(value['name'], maxLabelLength));
  }

  static AiGraphSeries _pointSeries(Object? value) {
    if (value is! Map<String, Object?>) throw const FormatException('expected a series');
    final points = <(double, double)>[];
    for (final point in _list(value['points'], 1, maxPoints)) {
      final pair = _list(point, 2, 2);
      points.add((_number(pair[0]), _number(pair[1])));
    }
    return AiGraphSeries(name: _optionalText(value['name'], maxLabelLength), points: points);
  }

  static AiGraphSeries _barSeries(Object? value) {
    if (value is! Map<String, Object?>) throw const FormatException('expected a series');
    final values = [for (final item in _list(value['values'], 1, maxBars)) _number(item)];
    return AiGraphSeries(name: _optionalText(value['name'], maxLabelLength), values: values);
  }
}
