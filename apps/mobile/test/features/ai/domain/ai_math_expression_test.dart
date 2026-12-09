import 'dart:math' as math;

import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/features/ai/domain/ai_math_expression.dart';

double eval(String source, [double x = 0]) => AiMathExpression.parse(source).evaluate(x);

void main() {
  group('evaluates the grammar the prompt promises', () {
    test('arithmetic and precedence', () {
      expect(eval('1 + 2 * 3'), 7);
      expect(eval('(1 + 2) * 3'), 9);
      expect(eval('10 / 4 - 1'), 1.5);
      expect(eval('2^3^2'), 512); // right-associative
      expect(eval('-x^2', 3), -9); // power binds tighter than the minus
      expect(eval('2^-1'), 0.5);
      expect(eval('--x', 2), 2);
      expect(eval('.5 + 0.25'), 0.75);
    });

    test('the variable, constants and functions', () {
      expect(eval('x^2 - 2*x + 1', 3), 4);
      expect(eval('pi'), math.pi);
      expect(eval('π'), math.pi);
      expect(eval('e'), math.e);
      expect(eval('sin(pi/2)'), closeTo(1, 1e-12));
      expect(eval('cos(0)'), 1);
      expect(eval('tan(0)'), 0);
      expect(eval('sqrt(16)'), 4);
      expect(eval('abs(-3)'), 3);
      expect(eval('ln(e)'), closeTo(1, 1e-12));
      expect(eval('log(1000)'), closeTo(3, 1e-12));
      expect(eval('exp(0)'), 1);
      expect(eval('SIN(0)'), 0);
    });

    test('implicit multiplication the way models write it', () {
      expect(eval('2x', 3), 6);
      expect(eval('3(x+1)', 1), 6);
      expect(eval('2pi'), 2 * math.pi);
      expect(eval('x sin(x)', 0), 0);
      expect(eval('(x+1)(x-1)', 3), 8);
      expect(eval('2x^2', 3), 18);
    });

    test('unicode operators models sometimes use', () {
      expect(eval('6 × 2 ÷ 3 − 1'), 3);
    });

    test('values outside the domain are NaN or infinite, never a throw', () {
      expect(eval('sqrt(x)', -1).isNaN, isTrue);
      expect(eval('ln(x)', 0).isInfinite, isTrue);
      expect(eval('1/x', 0).isInfinite, isTrue);
      expect(eval('x^0.5', -4).isNaN, isTrue);
    });

    test('an odd root of a negative number is real', () {
      expect(eval('x^(1/3)', -8), closeTo(-2, 1e-9));
    });
  });

  group('rejects anything else', () {
    for (final source in [
      '',
      '   ',
      'x +',
      '(x + 1',
      'x + 1)',
      'sin x',
      'sinx',
      'asin(x)',
      'y + 1',
      'x2',
      '1e5',
      '2 3',
      'x ** 2',
      'x; 1',
      'x = 2',
      'x,2',
      'Math.sin(x)',
      'eval(x)',
      '\$x\$',
      r'\frac{1}{x}',
      '1..2',
    ]) {
      test('"$source"', () {
        expect(AiMathExpression.tryParse(source), isNull);
        expect(() => AiMathExpression.parse(source), throwsA(isA<AiMathExpressionException>()));
      });
    }

    test('an expression that is too long', () {
      expect(AiMathExpression.tryParse(List.filled(100, 'x').join('+')), isNull);
    });

    test('nesting that is too deep', () {
      expect(AiMathExpression.tryParse('${'(' * 40}x${')' * 40}'), isNull);
      expect(AiMathExpression.tryParse('${'(' * 10}x${')' * 10}'), isNotNull);
    });
  });
}
