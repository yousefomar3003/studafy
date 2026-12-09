import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/features/ai/domain/ai_graph_plot.dart';
import 'package:studafy_mobile/src/features/ai/domain/ai_graph_spec.dart';

void main() {
  group('AiGraphSpec.parse', () {
    test('the prompt example is a valid function graph', () {
      // Kept identical to the example in apps/api/src/modules/ai/language.ts (GRAPH_RULE).
      final spec = AiGraphSpec.parse(
        '{"type":"function","x":[-3,3],"fns":[{"expr":"x^2-1","name":"y = x^2 - 1"}],"xLabel":"x","yLabel":"y"}',
      );
      expect(spec.type, AiGraphType.function);
      expect(spec.xRange!.min, -3);
      expect(spec.xRange!.max, 3);
      expect(spec.functions.single.expression.evaluate(2), 3);
      expect(spec.seriesNames, ['y = x^2 - 1']);
      expect(spec.xLabel, 'x');
      expect(spec.yLabel, 'y');
    });

    test('a function without a name is labelled by its expression', () {
      final spec = AiGraphSpec.parse('{"type":"function","x":[0,1],"y":[0,2],"fns":[{"expr":"sin(x)"}]}');
      expect(spec.seriesNames, ['y = sin(x)']);
      expect(spec.yRange!.max, 2);
    });

    test('line and points series', () {
      final spec = AiGraphSpec.parse(
        '{"type":"line","title":"المسافة والزمن","series":[{"name":"سيارة","points":[[0,0],[1,2.5],[2,5]]}]}',
      );
      expect(spec.type, AiGraphType.line);
      expect(spec.title, 'المسافة والزمن');
      expect(spec.series.single.points, [(0.0, 0.0), (1.0, 2.5), (2.0, 5.0)]);
      expect(AiGraphSpec.parse('{"type":"points","series":[{"points":[[1,1]]}]}').type, AiGraphType.points);
    });

    test('bars with one value per label', () {
      final spec = AiGraphSpec.parse(
        '{"type":"bar","labels":["Mon","Tue"],"series":[{"name":"Rain","values":[3,5]},{"values":[1,0]}]}',
      );
      expect(spec.labels, ['Mon', 'Tue']);
      expect(spec.series.map((s) => s.values), [
        [3.0, 5.0],
        [1.0, 0.0],
      ]);
      expect(spec.seriesNames, ['Rain', null]);
    });

    test('unknown keys are ignored', () {
      expect(AiGraphSpec.tryParse('{"type":"function","x":[0,1],"fns":[{"expr":"x"}],"legend":true}'), isNotNull);
    });

    group('rejects', () {
      for (final (why, json) in [
        ('not JSON', '{type: function}'),
        ('not an object', '[1,2]'),
        ('an unknown type', '{"type":"pie","series":[]}'),
        ('a function graph without x', '{"type":"function","fns":[{"expr":"x"}]}'),
        ('an empty function list', '{"type":"function","x":[0,1],"fns":[]}'),
        (
          'too many functions',
          '{"type":"function","x":[0,1],"fns":[{"expr":"x"},{"expr":"x"},{"expr":"x"},{"expr":"x"},{"expr":"x"}]}',
        ),
        ('an expression outside the grammar', '{"type":"function","x":[0,1],"fns":[{"expr":"alert(1)"}]}'),
        ('a reversed range', '{"type":"function","x":[1,0],"fns":[{"expr":"x"}]}'),
        ('an empty range', '{"type":"function","x":[1,1],"fns":[{"expr":"x"}]}'),
        ('a huge range', '{"type":"function","x":[-1e9,1e9],"fns":[{"expr":"x"}]}'),
        ('a range of strings', '{"type":"function","x":["0","1"],"fns":[{"expr":"x"}]}'),
        ('a three-number range', '{"type":"function","x":[0,1,2],"fns":[{"expr":"x"}]}'),
        ('a point that is not a pair', '{"type":"line","series":[{"points":[[1,2,3]]}]}'),
        ('a non-numeric point', '{"type":"line","series":[{"points":[[1,"a"]]}]}'),
        ('bars missing a value', '{"type":"bar","labels":["a","b"],"series":[{"values":[1]}]}'),
        ('too many bar series', '{"type":"bar","labels":["a"],"series":[{"values":[1]},{"values":[1]},{"values":[1]},{"values":[1]}]}'),
        ('a title that is not text', '{"type":"points","title":5,"series":[{"points":[[1,1]]}]}'),
        ('an empty label', '{"type":"bar","labels":[" "],"series":[{"values":[1]}]}'),
        ('a label too long', '{"type":"bar","labels":["${'a' * 41}"],"series":[{"values":[1]}]}'),
      ]) {
        test(why, () {
          expect(AiGraphSpec.tryParse(json), isNull);
          expect(() => AiGraphSpec.parse(json), throwsFormatException);
        });
      }

      test('too many points', () {
        final points = List.generate(AiGraphSpec.maxPoints + 1, (i) => '[$i,$i]').join(',');
        expect(AiGraphSpec.tryParse('{"type":"line","series":[{"points":[$points]}]}'), isNull);
      });
    });
  });

  group('AiGraphPlot', () {
    test('samples a function across its range', () {
      final plot = AiGraphPlot.of(AiGraphSpec.parse('{"type":"function","x":[-2,2],"fns":[{"expr":"x^2"}]}'));
      expect(plot.runs.single, hasLength(1));
      final run = plot.runs.single.single;
      expect(run.first, (-2.0, 4.0));
      expect(run.last, (2.0, 4.0));
      expect(run, hasLength(AiGraphPlot.functionSamples + 1));
      expect(plot.y.min, lessThan(0));
      expect(plot.y.max, greaterThan(4));
      expect(plot.xTicks, containsAll(<double>[-2, -1, 0, 1, 2]));
    });

    test('skips where a function is undefined', () {
      final plot = AiGraphPlot.of(AiGraphSpec.parse('{"type":"function","x":[-4,4],"fns":[{"expr":"sqrt(x)"}]}'));
      final run = plot.runs.single.single;
      expect(run.every((point) => point.$1 >= 0), isTrue);
    });

    test('breaks the line at an asymptote instead of joining across it', () {
      final plot = AiGraphPlot.of(
        AiGraphSpec.parse('{"type":"function","x":[-3.14,3.14],"y":[-5,5],"fns":[{"expr":"tan(x)"}]}'),
      );
      // tan has asymptotes at ±pi/2, so three separate branches.
      expect(plot.runs.single, hasLength(3));
      final hyperbola = AiGraphPlot.of(
        AiGraphSpec.parse('{"type":"function","x":[-1,1],"y":[-10,10],"fns":[{"expr":"1/x"}]}'),
      );
      expect(hyperbola.runs.single, hasLength(2));
    });

    test('an automatic y range is not squashed by an asymptote', () {
      final plot = AiGraphPlot.of(AiGraphSpec.parse('{"type":"function","x":[-3,3],"fns":[{"expr":"tan(x)"}]}'));
      expect(plot.y.span, lessThan(200));
    });

    test('a function undefined everywhere has nothing to draw', () {
      final plot = AiGraphPlot.of(AiGraphSpec.parse('{"type":"function","x":[-3,-1],"fns":[{"expr":"ln(x)"}]}'));
      expect(plot.hasContent, isFalse);
    });

    test('a line graph joins its points in x order; a points graph does not join', () {
      final line = AiGraphPlot.of(AiGraphSpec.parse('{"type":"line","series":[{"points":[[2,4],[0,0],[1,1]]}]}'));
      expect(line.runs.single.single.map((p) => p.$1), [0, 1, 2]);
      expect(line.dots.single, hasLength(3));
      final points = AiGraphPlot.of(AiGraphSpec.parse('{"type":"points","series":[{"points":[[0,0],[1,1]]}]}'));
      expect(points.runs, isEmpty);
      expect(points.hasContent, isTrue);
    });

    test('bars always include zero', () {
      final plot = AiGraphPlot.of(
        AiGraphSpec.parse('{"type":"bar","labels":["a","b"],"series":[{"values":[50,80]}]}'),
      );
      expect(plot.y.min, 0);
      expect(plot.y.max, greaterThan(80));
    });
  });

  group('ticks', () {
    test('round steps', () {
      expect(niceStep(0.8), 1);
      expect(niceStep(1.3), 2);
      expect(niceStep(3), 5);
      expect(niceStep(7), 10);
      expect(niceStep(0.03), closeTo(0.05, 1e-12));
    });

    test('tick values are clean numbers', () {
      expect(niceTicks(const AiGraphRange(-0.25, 0.45)), [-0.2, 0.0, 0.2, 0.4]);
      // 3 × 0.2 is 0.6000000000000001 in floating point; the tick is snapped to 0.6.
      expect(niceTicks(const AiGraphRange(0, 0.7)), [0.0, 0.2, 0.4, 0.6]);
      // -0.0 would print as "-0"; zero is always the positive zero.
      expect(niceTicks(const AiGraphRange(-1, 1)).singleWhere((tick) => tick == 0).isNegative, isFalse);
      expect(formatTick(0.30000000000000004, 0.1), '0.3');
      expect(formatTick(-2, 1), '-2');
      expect(formatTick(250000, 50000), '2.5e5');
    });
  });
}
