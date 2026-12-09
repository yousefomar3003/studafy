import 'dart:typed_data';

import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/offline/attachment_image_cache.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/features/ai/application/ask_ai_providers.dart';
import 'package:studafy_mobile/src/features/ai/data/ask_ai_page_image_client.dart';
import 'package:studafy_mobile/src/features/ai/domain/ask_ai_conversation.dart';
import 'package:studafy_mobile/src/features/ai/domain/ask_ai_page_image.dart';
import 'package:studafy_mobile/src/features/ai/presentation/widgets/ask_ai_cited_pages.dart';
import 'package:studafy_mobile/src/features/ai/presentation/widgets/ask_ai_page_image_viewer.dart';

import '../../../support/wrap_with_localization.dart';

/// Answers each page from [answers] (keyed `materialId#page`), one entry per call, repeating the
/// last one; records every call.
class _FakePageImageClient implements AskAiPageImageClient {
  _FakePageImageClient(this.answers);

  final Map<String, List<Object>> answers;
  final calls = <String>[];

  @override
  Future<AskAiPageImage> get({
    required String studentId,
    required String materialId,
    required int page,
  }) async {
    final key = '$materialId#$page';
    final seen = calls.where((c) => c == key).length;
    calls.add(key);
    final list = answers[key] ?? const [AskAiPageImageUnavailable()];
    final answer = list[seen < list.length ? seen : list.length - 1];
    if (answer is Exception) throw answer;
    return answer as AskAiPageImage;
  }
}

/// A 1x1 PNG.
final _png = Uint8List.fromList([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0x00,
  0x00,
  0x00,
  0x0d,
  0x49,
  0x48,
  0x44,
  0x52,
  0x00,
  0x00,
  0x00,
  0x01,
  0x00,
  0x00,
  0x00,
  0x01,
  0x08,
  0x04,
  0x00,
  0x00,
  0x00,
  0xb5,
  0x1c,
  0x0c,
  0x02,
  0x00,
  0x00,
  0x00,
  0x0b,
  0x49,
  0x44,
  0x41,
  0x54,
  0x78,
  0xda,
  0x63,
  0x64,
  0x60,
  0x00,
  0x00,
  0x00,
  0x06,
  0x00,
  0x02,
  0x30,
  0x81,
  0xd0,
  0x2f,
  0x00,
  0x00,
  0x00,
  0x00,
  0x49,
  0x45,
  0x4e,
  0x44,
  0xae,
  0x42,
  0x60,
  0x82,
]);

/// Page pictures without disk or network: [fail] makes every download fail (an expired URL);
/// otherwise a 1x1 PNG comes back at once. These tests are about the card's states, not pixels.
class _FakeImageCache extends AttachmentImageCache {
  _FakeImageCache({required this.fail});

  final bool fail;

  @override
  Future<Uint8List> load(
    String namespace,
    String id,
    String url, {
    void Function(int received, int? total)? onProgress,
  }) async {
    if (fail) throw StateError('expired');
    return _png;
  }
}

AskAiPageImageReady _ready(int page, {String? title = 'Biology Unit 3'}) => AskAiPageImageReady(
  url: 'https://storage.example/page-$page.jpg?sig=1',
  expiresAt: DateTime.utc(2026, 12, 9, 10, 5),
  page: page,
  materialTitle: title,
);

const _pending = AskAiPageImagePending(retryAfter: Duration(seconds: 2));

AskAiCitation _citation(int order, String materialId, int page) => AskAiCitation(
  order: order,
  chunkId: 'c$order',
  materialId: materialId,
  materialTitle: 'Biology Unit 3',
  pageNumber: page,
);

Future<void> _pump(
  WidgetTester tester, {
  required _FakePageImageClient client,
  required String text,
  required List<AskAiCitation> citations,
  String? studentId = 'student-1',
  bool imageFails = false,
  Locale locale = const Locale('en'),
}) async {
  await tester.pumpWidget(
    wrapWithLocalization(
      startLocale: locale,
      ProviderScope(
        overrides: [
          askAiPageImageClientProvider.overrideWithValue(client),
          askAiStudentIdProvider.overrideWithValue(studentId),
          attachmentImageCacheProvider.overrideWithValue(_FakeImageCache(fail: imageFails)),
        ],
        child: Builder(
          builder: (context) => MaterialApp(
            theme: AppTheme.light,
            debugShowCheckedModeBanner: false,
            locale: context.locale,
            supportedLocales: context.supportedLocales,
            localizationsDelegates: context.localizationDelegates,
            home: Scaffold(
              body: AskAiCitedPages(text: text, citations: citations),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('shows the cited page with its caption, and opens it full screen', (tester) async {
    final client = _FakePageImageClient({
      'm1#12': [_ready(12)],
    });
    await _pump(
      tester,
      client: client,
      text: 'Light splits water. [1]',
      citations: [_citation(1, 'm1', 12)],
    );

    expect(client.calls, ['m1#12']);
    expect(find.text('From Biology Unit 3, page 12'), findsOneWidget);
    expect(find.byType(Image), findsOneWidget);

    await tester.tap(find.text('From Biology Unit 3, page 12'));
    await tester.pumpAndSettle();

    expect(find.byType(AskAiPageImageViewer), findsOneWidget);
    expect(find.byType(InteractiveViewer), findsOneWidget);
    await tester.tap(find.byTooltip('Close'));
    await tester.pumpAndSettle();
    expect(find.byType(AskAiPageImageViewer), findsNothing);
  });

  testWidgets('shows at most two pages, the most-cited first', (tester) async {
    final client = _FakePageImageClient({
      'm1#1': [_ready(1)],
      'm1#2': [_ready(2)],
      'm1#3': [_ready(3)],
    });
    await _pump(
      tester,
      client: client,
      text: 'A [1]. B [2] [2] [2]. C [3] [3].',
      citations: [_citation(1, 'm1', 1), _citation(2, 'm1', 2), _citation(3, 'm1', 3)],
    );

    // Page 1 is cited least, so it is never even asked for.
    expect(client.calls, unorderedEquals(['m1#2', 'm1#3']));
    final cards = find.byType(AskAiCitedPageCard);
    expect(cards, findsNWidgets(2));
    expect(tester.widget<AskAiCitedPageCard>(cards.at(0)).page.page, 2);
    expect(tester.widget<AskAiCitedPageCard>(cards.at(1)).page.page, 3);
  });

  testWidgets('shows nothing for an unavailable page or a failed request', (tester) async {
    final client = _FakePageImageClient({
      'm1#4': [const AskAiPageImageUnavailable()],
      'm1#5': [Exception('offline')],
    });
    await _pump(
      tester,
      client: client,
      text: 'A [1]. B [2].',
      citations: [_citation(1, 'm1', 4), _citation(2, 'm1', 5)],
    );

    expect(client.calls, unorderedEquals(['m1#4', 'm1#5']));
    expect(find.textContaining('From '), findsNothing);
    expect(find.byType(Image), findsNothing);
    expect(tester.getSize(find.byType(AskAiCitedPages)).height, 0);
  });

  testWidgets('a picture that fails to download hides its card', (tester) async {
    // A page no other test loads: a picture that did load stays in Flutter's image cache.
    final client = _FakePageImageClient({
      'm9#7': [_ready(7)],
    });
    await _pump(
      tester,
      client: client,
      text: 'A [1].',
      citations: [_citation(1, 'm9', 7)],
      imageFails: true,
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('From '), findsNothing);
  });

  testWidgets('a pending page shows a skeleton, polls, and then shows the page', (tester) async {
    final client = _FakePageImageClient({
      'm1#12': [_pending, _pending, _ready(12)],
    });
    await _pump(tester, client: client, text: 'A [1].', citations: [_citation(1, 'm1', 12)]);

    expect(find.bySemanticsLabel('Loading the cited page'), findsOneWidget);
    expect(find.textContaining('From '), findsNothing);

    await tester.pump(const Duration(seconds: 2));
    expect(client.calls, hasLength(2));
    await tester.pump(const Duration(seconds: 4));
    await tester.pump();

    expect(client.calls, hasLength(3));
    expect(find.text('From Biology Unit 3, page 12'), findsOneWidget);
    expect(find.bySemanticsLabel('Loading the cited page'), findsNothing);
  });

  testWidgets('a page that stays pending is given up on quietly', (tester) async {
    final client = _FakePageImageClient({
      'm1#12': [_pending],
    });
    await _pump(tester, client: client, text: 'A [1].', citations: [_citation(1, 'm1', 12)]);

    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(seconds: 10));
    }

    expect(client.calls, hasLength(1 + AskAiCitedPageCard.maxPolls));
    expect(find.bySemanticsLabel('Loading the cited page'), findsNothing);
    expect(tester.getSize(find.byType(AskAiCitedPages)).height, 0);
  });

  testWidgets('leaving the screen while polling stops the polling', (tester) async {
    final client = _FakePageImageClient({
      'm1#12': [_pending],
    });
    await _pump(tester, client: client, text: 'A [1].', citations: [_citation(1, 'm1', 12)]);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(minutes: 1));

    expect(client.calls, hasLength(1));
  });

  testWidgets('asks nothing without a student, or without a cited page', (tester) async {
    final client = _FakePageImageClient({});
    await _pump(
      tester,
      client: client,
      text: 'A [1].',
      citations: [_citation(1, 'm1', 12)],
      studentId: null,
    );
    await _pump(
      tester,
      client: client,
      text: 'A [1].',
      citations: const [AskAiCitation(order: 1, chunkId: 'c1', materialId: 'm1')],
    );

    expect(client.calls, isEmpty);
    expect(find.byType(AskAiCitedPageCard), findsNothing);
  });

  testWidgets('reads right to left in Arabic, with the Arabic caption', (tester) async {
    final client = _FakePageImageClient({
      'm1#2': [_ready(2)],
      'm1#3': [_ready(3)],
    });
    await _pump(
      tester,
      client: client,
      text: 'أ [1] [1]. ب [2].',
      citations: [_citation(1, 'm1', 2), _citation(2, 'm1', 3)],
      locale: const Locale('ar'),
    );

    expect(find.text('من Biology Unit 3، صفحة 2'), findsOneWidget);
    expect(find.text('من Biology Unit 3، صفحة 3'), findsOneWidget);
    // The most-cited page sits at the start, which in Arabic is the right.
    final first = tester.getRect(find.text('من Biology Unit 3، صفحة 2'));
    final second = tester.getRect(find.text('من Biology Unit 3، صفحة 3'));
    expect(first.left, greaterThan(second.left));
    expect(Directionality.of(tester.element(find.byType(AskAiCitedPages))), TextDirection.rtl);
    expect('askAi.pageImage.caption'.tr(namedArgs: {'title': 'x', 'page': '1'}), 'من x، صفحة 1');
  });
}
