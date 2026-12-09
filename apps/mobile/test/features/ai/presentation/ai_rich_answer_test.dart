import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_math_fork/flutter_math.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/design/tokens/app_accent_tokens.dart';
import 'package:studafy_mobile/src/features/ai/domain/ask_ai_conversation.dart';
import 'package:studafy_mobile/src/features/ai/presentation/widgets/ai_graph_view.dart';
import 'package:studafy_mobile/src/features/ai/presentation/widgets/ai_rich_answer.dart';
import 'package:studafy_mobile/src/features/ai/presentation/widgets/ask_ai_turn_view.dart';

import '../../../support/wrap_with_localization.dart';

const _graph =
    '[[graph]]\n'
    '{"type":"function","x":[-3,3],"fns":[{"expr":"x^2-1","name":"y = x^2 - 1"}],"xLabel":"x","yLabel":"y"}\n'
    '[[/graph]]';

Widget _host(Widget child, {ThemeData? theme, TextDirection direction = TextDirection.ltr}) {
  return wrapWithLocalization(
    Builder(
      builder: (context) => MaterialApp(
        theme: theme ?? AppTheme.light,
        locale: context.locale,
        supportedLocales: context.supportedLocales,
        localizationsDelegates: context.localizationDelegates,
        home: Scaffold(
          body: Directionality(
            textDirection: direction,
            child: SingleChildScrollView(padding: const EdgeInsets.all(16), child: child),
          ),
        ),
      ),
    ),
  );
}

TextDirection _directionAbove(WidgetTester tester, Finder finder) {
  return tester
      .widget<Directionality>(find.ancestor(of: finder, matching: find.byType(Directionality)).first)
      .textDirection;
}

void main() {
  testWidgets('typesets inline and display formulas between the prose', (tester) async {
    await tester.pumpWidget(
      _host(const AiRichAnswer(text: 'Speed is \$v = \\frac{d}{t}\$ [1].\n\$\$s = ut + \\frac{1}{2}at^2\$\$\nDone.')),
    );
    await tester.pumpAndSettle();

    expect(find.byType(Math), findsNWidgets(2));
    expect(find.textContaining('Speed is', findRichText: true), findsOneWidget);
    expect(find.textContaining('Done.', findRichText: true), findsOneWidget);
    // No delimiter or LaTeX source reaches the screen as text.
    expect(find.textContaining(r'\frac', findRichText: true), findsNothing);
    // Each formula carries its LaTeX as the screen-reader label.
    expect(
      find.byWidgetPredicate((widget) => widget is Semantics && widget.properties.label == r'Formula: v = \frac{d}{t}'),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('a formula the renderer cannot typeset shows as written, never blank', (tester) async {
    await tester.pumpWidget(_host(const AiRichAnswer(text: r'Broken $\frac{1}$ here and $\notacommand{x}$.')));
    await tester.pumpAndSettle();

    expect(find.text(r'$\frac{1}$'), findsOneWidget);
    expect(find.text(r'$\notacommand{x}$'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('money is shown as prose', (tester) async {
    await tester.pumpWidget(_host(const AiRichAnswer(text: r'It costs 5$ or \$7.')));
    await tester.pumpAndSettle();

    expect(find.byType(Math), findsNothing);
    expect(find.text(r'It costs 5$ or $7.'), findsOneWidget);
  });

  testWidgets('draws a graph block, labelled for screen readers', (tester) async {
    final semantics = tester.ensureSemantics();
    await tester.pumpWidget(_host(const AiRichAnswer(text: 'The curve:\n$_graph\nIt opens upwards.')));
    await tester.pumpAndSettle();

    expect(find.byType(AiGraphView), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp('^Graph: y = x\\^2 - 1')), findsOneWidget);
    expect(find.textContaining('"type"', findRichText: true), findsNothing);
    expect(find.textContaining('[[graph]]', findRichText: true), findsNothing);
    expect(tester.takeException(), isNull);
    semantics.dispose();
  });

  testWidgets('an invalid graph block is replaced by a note, never its JSON', (tester) async {
    await tester.pumpWidget(
      _host(const AiRichAnswer(text: 'Look:\n[[graph]]\n{"type":"function","x":[0,1],"fns":[{"expr":"rm -rf"}]}\n[[/graph]]')),
    );
    await tester.pumpAndSettle();

    expect(find.byType(AiGraphView), findsNothing);
    expect(find.text("This graph couldn't be drawn."), findsOneWidget);
    expect(find.textContaining('rm -rf', findRichText: true), findsNothing);
  });

  testWidgets('bar and line graphs draw in the dark theme too', (tester) async {
    await tester.pumpWidget(
      _host(
        const AiRichAnswer(
          text:
              '[[graph]]\n{"type":"bar","title":"الأمطار","labels":["يناير","فبراير"],"series":[{"name":"2024","values":[30,45]},{"name":"2025","values":[25,50]}]}\n[[/graph]]\n'
              '[[graph]]\n{"type":"line","series":[{"points":[[0,0],[1,4.9],[2,19.6]]}],"xLabel":"t (s)","yLabel":"d (m)"}\n[[/graph]]',
        ),
        theme: AppTheme.dark,
        direction: TextDirection.rtl,
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(AiGraphView), findsNWidgets(2));
    expect(find.text('الأمطار'), findsOneWidget);
    expect(find.text('t (s)'), findsOneWidget);
    expect(AiGraphView.seriesColors(Brightness.dark).first, AppAccent.blue.resolve(Brightness.dark).solid);
    expect(tester.takeException(), isNull);
  });

  testWidgets('in an Arabic paragraph the formula stays left to right', (tester) async {
    await tester.pumpWidget(
      _host(
        const AiRichAnswer(text: 'السرعة \$v = \\frac{d}{t}\$ حيث d المسافة.\n\$\$a^2 + b^2 = c^2\$\$'),
        direction: TextDirection.rtl,
      ),
    );
    await tester.pumpAndSettle();

    final formulas = find.byType(Math);
    expect(formulas, findsNWidgets(2));
    for (final formula in formulas.evaluate()) {
      expect(_directionAbove(tester, find.byWidget(formula.widget)), TextDirection.ltr);
    }
    // The prose keeps the paragraph's own direction.
    expect(_directionAbove(tester, find.byType(Text).first), TextDirection.rtl);
    expect(tester.takeException(), isNull);
  });

  testWidgets('while streaming, an unfinished formula or graph is held back behind the cursor', (tester) async {
    Widget streaming(String text) =>
        _host(AiRichAnswer(text: text, streaming: true, trailing: const TextSpan(text: ' ▍')));

    await tester.pumpWidget(streaming('The rule:\n\$\$x = \\frac{1}{'));
    await tester.pumpAndSettle();
    expect(find.byType(Math), findsNothing);
    expect(find.textContaining(r'\frac', findRichText: true), findsNothing);
    expect(find.textContaining('▍', findRichText: true), findsOneWidget);

    await tester.pumpWidget(streaming('See:\n[[graph]]\n{"type":"function","x":[-3,3],"fns":[{"ex'));
    await tester.pumpAndSettle();
    expect(find.byType(AiGraphView), findsNothing);
    expect(find.textContaining('"type"', findRichText: true), findsNothing);
    expect(find.text("This graph couldn't be drawn."), findsNothing);

    await tester.pumpWidget(streaming('See:\n$_graph\nIt'));
    await tester.pumpAndSettle();
    expect(find.byType(AiGraphView), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('the Ask AI answer renders formulas and copies them without delimiters or graph JSON', (tester) async {
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') copied = (call.arguments as Map)['text'] as String?;
      return null;
    });
    addTearDown(() => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null));

    await tester.pumpWidget(
      _host(
        AskAiTurnView(
          turn: const AskAiTurn(
            question: 'What does x^2 - 1 look like?',
            answer: AskAiAnswerComplete(
              messageId: 'm1',
              text: 'A parabola: \$y = x^2 - 1\$ [1].\n$_graph',
              citations: [],
            ),
          ),
          onReport: (_) {},
          onRetry: () {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(Math), findsOneWidget);
    expect(find.byType(AiGraphView), findsOneWidget);

    await tester.tap(find.byIcon(Icons.content_copy_rounded));
    await tester.pumpAndSettle();
    expect(copied, 'A parabola: y = x^2 - 1 [1].');
  });

  testWidgets('a streaming Ask AI answer shows the cursor after the last formula', (tester) async {
    await tester.pumpWidget(
      _host(
        AskAiTurnView(
          turn: const AskAiTurn(question: 'q', answer: AskAiAnswerStreaming('So \$E = mc^2\$')),
          onReport: (_) {},
          onRetry: () {},
        ),
      ),
    );
    await tester.pump();

    expect(find.byType(Math), findsOneWidget);
    expect(find.textContaining('▍', findRichText: true), findsOneWidget);
  });
}
