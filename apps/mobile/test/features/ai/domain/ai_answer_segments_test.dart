import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/features/ai/domain/ai_answer_segments.dart';

AiMathSegment inline(String tex) => AiMathSegment(tex: tex, source: '\$$tex\$', display: false);

const _graphJson = '{"type":"function","x":[-3,3],"fns":[{"expr":"x^2-1","name":"y = x^2 - 1"}]}';

void main() {
  group('prose and inline formulas', () {
    test('plain text is one text segment', () {
      expect(parseAiAnswer('Photosynthesis makes sugar [1].'), [
        const AiTextSegment('Photosynthesis makes sugar [1].'),
      ]);
    });

    test('an inline formula sits between prose', () {
      expect(parseAiAnswer(r'Speed is $v = \frac{d}{t}$ here.'), [
        const AiTextSegment('Speed is '),
        inline(r'v = \frac{d}{t}'),
        const AiTextSegment(' here.'),
      ]);
    });

    test('a citation right after or before a formula stays prose', () {
      expect(parseAiAnswer(r'So $E = mc^2$[2] and [1]$x$.'), [
        const AiTextSegment('So '),
        inline('E = mc^2'),
        const AiTextSegment('[2] and [1]'),
        inline('x'),
        const AiTextSegment('.'),
      ]);
    });

    test('a bracketed index inside a formula is part of the formula', () {
      expect(parseAiAnswer(r'$\sqrt[3]{27} = 3$ [1]'), [inline(r'\sqrt[3]{27} = 3'), const AiTextSegment(' [1]')]);
    });

    test('Arabic prose around a formula', () {
      expect(parseAiAnswer(r'السرعة $v = \frac{d}{t}$ حيث d المسافة.'), [
        const AiTextSegment('السرعة '),
        inline(r'v = \frac{d}{t}'),
        const AiTextSegment(' حيث d المسافة.'),
      ]);
    });

    test('a formula holding Arabic letters stays prose', () {
      expect(parseAiAnswer(r'$السرعة = 5$'), [const AiTextSegment(r'$السرعة = 5$')]);
    });
  });

  group('dollar signs that are not math', () {
    test('prices written before or after the number', () {
      for (final text in [
        r'It costs $5 and $7 today.',
        r'It costs 5$ and 7$ today.',
        r'سعره 5$ أو 7$ فقط',
        r'5$و7$',
        r'Pay $ 5 or $10.',
      ]) {
        expect(parseAiAnswer(text), [AiTextSegment(text)], reason: text);
      }
    });

    test('an escaped dollar is a literal dollar', () {
      expect(parseAiAnswer(r'It costs \$5, and \$x\$ is not math.'), [
        const AiTextSegment(r'It costs $5, and $x$ is not math.'),
      ]);
    });

    test('a closing dollar followed by a digit is not a close', () {
      expect(parseAiAnswer(r'From $a to $5 off'), [const AiTextSegment(r'From $a to $5 off')]);
    });

    test('an unclosed dollar in a complete answer is literal', () {
      expect(parseAiAnswer(r'The sign $x+1 is open'), [const AiTextSegment(r'The sign $x+1 is open')]);
      expect(parseAiAnswer(r'Ends with $'), [const AiTextSegment(r'Ends with $')]);
    });

    test('inline math never spans a line break', () {
      expect(parseAiAnswer('Cost \$x\nand y\$ more'), [const AiTextSegment('Cost \$x\nand y\$ more')]);
    });
  });

  group('display formulas', () {
    test(r'a $$ block on its own line drops the line breaks around it', () {
      expect(parseAiAnswer('The formula:\n\$\$x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}\$\$\nwhere a ≠ 0 [1].'), [
        const AiTextSegment('The formula:'),
        const AiMathSegment(
          tex: r'x = \frac{-b \pm \sqrt{b^2-4ac}}{2a}',
          source: r'$$x = \frac{-b \pm \sqrt{b^2-4ac}}{2a}$$',
          display: true,
        ),
        const AiTextSegment('where a ≠ 0 [1].'),
      ]);
    });

    test('a display formula may span lines', () {
      final segments = parseAiAnswer('\$\$\na + b\n= c\n\$\$');
      expect(segments, hasLength(1));
      expect((segments.single as AiMathSegment).tex, 'a + b\n= c');
      expect((segments.single as AiMathSegment).display, isTrue);
    });

    test(r'an unclosed $$ in a complete answer is literal', () {
      expect(parseAiAnswer(r'Broken $$x = 1'), [const AiTextSegment(r'Broken $$x = 1')]);
    });

    test(r'an empty $$$$ is literal', () {
      expect(parseAiAnswer(r'a $$$$ b'), [const AiTextSegment(r'a $$$$ b')]);
    });
  });

  group('graph blocks', () {
    test('a valid block becomes a graph segment between prose', () {
      final segments = parseAiAnswer('Here is the curve:\n[[graph]]\n$_graphJson\n[[/graph]]\nIt opens upwards.');
      expect(segments, hasLength(3));
      expect(segments[0], const AiTextSegment('Here is the curve:'));
      expect((segments[1] as AiGraphSegment).isValid, isTrue);
      expect(segments[2], const AiTextSegment('It opens upwards.'));
    });

    test('an invalid block is an invalid graph, never prose', () {
      final segments = parseAiAnswer('A\n[[graph]]\n{"type":"pie"}\n[[/graph]]\nB');
      expect((segments[1] as AiGraphSegment).isValid, isFalse);
      expect(segments.whereType<AiTextSegment>().map((s) => s.text).join(), isNot(contains('pie')));
    });

    test('an unclosed block of a cut-off answer is an invalid graph to the end', () {
      final segments = parseAiAnswer('A\n[[graph]]\n{"type":"function"');
      expect(segments, [const AiTextSegment('A'), isA<AiGraphSegment>()]);
      expect((segments[1] as AiGraphSegment).isValid, isFalse);
    });

    test('dollar signs inside a graph block are not math', () {
      final segments = parseAiAnswer(
        '[[graph]]\n{"type":"bar","labels":["\$5","\$10"],"series":[{"values":[1,2]}]}\n[[/graph]]',
      );
      expect(segments, hasLength(1));
      expect((segments.single as AiGraphSegment).spec!.labels, [r'$5', r'$10']);
    });
  });

  group('while streaming', () {
    test('an inline formula still being written on the last line is held back', () {
      expect(parseAiAnswer(r'Speed is $v = \fr', streaming: true), [const AiTextSegment('Speed is ')]);
    });

    test('once its line ends, an unclosed dollar shows as prose', () {
      expect(parseAiAnswer('It costs \$5 each\nThen', streaming: true), [
        const AiTextSegment('It costs \$5 each\nThen'),
      ]);
    });

    test('a long unclosed tail cannot be a formula, so it shows', () {
      final tail = 'a' * (aiInlineMathMaxLength + 10);
      expect(parseAiAnswer('\$$tail', streaming: true), [AiTextSegment('\$$tail')]);
    });

    test(r'an unfinished $$ formula is held back', () {
      expect(parseAiAnswer('The rule:\n\$\$x = \\frac{1}{', streaming: true), [const AiTextSegment('The rule:\n')]);
    });

    test('an unfinished graph block is held back, never shown as JSON', () {
      expect(parseAiAnswer('See:\n[[graph]]\n{"type":"func', streaming: true), [const AiTextSegment('See:\n')]);
    });

    test('the first characters of a graph marker, a lone dollar or backslash are held back', () {
      expect(parseAiAnswer('See:\n[[gra', streaming: true), [const AiTextSegment('See:\n')]);
      expect(parseAiAnswer('Cost: \$', streaming: true), [const AiTextSegment('Cost: ')]);
      expect(parseAiAnswer(r'Cost: \', streaming: true), [const AiTextSegment('Cost: ')]);
    });

    test('a citation at the end is not mistaken for a graph marker', () {
      expect(parseAiAnswer('Water [1', streaming: true), [const AiTextSegment('Water [1')]);
    });

    test('a finished formula and graph render mid-stream', () {
      final segments = parseAiAnswer('So \$x^2\$ and\n[[graph]]\n$_graphJson\n[[/graph]]\nThe', streaming: true);
      expect(segments, hasLength(5));
      expect(segments[1], inline('x^2'));
      expect(segments[2], const AiTextSegment(' and'));
      expect((segments[3] as AiGraphSegment).isValid, isTrue);
      expect(segments[4], const AiTextSegment('The'));
    });

    test('every prefix of a full answer parses without throwing', () {
      const answer =
          'السرعة \$v = \\frac{d}{t}\$ [1].\n\$\$a^2 + b^2 = c^2\$\$\nIt costs 5\$ or \\\$4.\n'
          '[[graph]]\n$_graphJson\n[[/graph]]\nDone [2].';
      for (var i = 0; i <= answer.length; i++) {
        expect(() => parseAiAnswer(answer.substring(0, i), streaming: true), returnsNormally);
      }
    });
  });

  group('copy text', () {
    test('keeps prose and LaTeX, drops the delimiters and graph JSON', () {
      expect(
        aiAnswerCopyText('So \$x^2\$ grows:\n\$\$y = x^2\$\$\n[[graph]]\n$_graphJson\n[[/graph]]\nDone [1].'),
        'So x^2 grows:\ny = x^2\n\nDone [1].',
      );
    });
  });
}
