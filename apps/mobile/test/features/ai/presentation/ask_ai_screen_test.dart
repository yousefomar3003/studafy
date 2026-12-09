import 'dart:async';
import 'dart:typed_data';

import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart' hide Material;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';
import 'package:studafy_mobile/src/core/api/api_exception.dart';
import 'package:studafy_mobile/src/core/api/generated/models/material.dart';
import 'package:studafy_mobile/src/core/offline/cached_value.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/features/ai/application/ask_ai_controller.dart';
import 'package:studafy_mobile/src/features/ai/application/ask_ai_providers.dart';
import 'package:studafy_mobile/src/features/ai/data/ai_photo_text_client.dart';
import 'package:studafy_mobile/src/features/ai/data/ask_ai_client.dart';
import 'package:studafy_mobile/src/features/ai/data/ask_ai_events.dart';
import 'package:studafy_mobile/src/features/ai/domain/ask_ai_conversation.dart';
import 'package:studafy_mobile/src/features/ai/presentation/ask_ai_screen.dart';
import 'package:studafy_mobile/src/features/ai/presentation/widgets/ask_ai_citation_chip.dart';
import 'package:studafy_mobile/src/features/student/application/materials_providers.dart';
import 'package:studafy_mobile/src/features/student/application/student_context_providers.dart';

import '../../../support/wrap_with_localization.dart';

class _FakeAskAiClient implements AskAiClient {
  _FakeAskAiClient(this._events);

  final Stream<AskAiEvent> Function() _events;

  @override
  Stream<AskAiEvent> ask({
    required String studentId,
    required String question,
    String? conversationId,
    String? materialId,
    String level = 'high',
  }) => _events();
}

/// Answers each question with the next stream in [_answers], in order.
class _QueuedAskAiClient implements AskAiClient {
  _QueuedAskAiClient(this._answers);

  final List<Stream<AskAiEvent>> _answers;

  @override
  Stream<AskAiEvent> ask({
    required String studentId,
    required String question,
    String? conversationId,
    String? materialId,
    String level = 'high',
  }) => _answers.removeAt(0);
}

class _RecordingAskAiClient implements AskAiClient {
  _RecordingAskAiClient(this._onAsk);

  final void Function(String question, String? materialId) _onAsk;

  @override
  Stream<AskAiEvent> ask({
    required String studentId,
    required String question,
    String? conversationId,
    String? materialId,
    String level = 'high',
  }) {
    _onAsk(question, materialId);
    return Stream.fromIterable([
      const AskAiDoneEvent(messageId: 'msg-1', text: 'Start with chapter 4.', citations: []),
    ]);
  }
}

/// A picker that hands back [bytes] (or nothing, like a cancelled picker) for any source.
class _FakePhotoPicker implements AiPhotoPicker {
  _FakePhotoPicker(this.bytes);

  final Uint8List? bytes;
  final sources = <ImageSource>[];

  @override
  Future<Uint8List?> pick(ImageSource source) async {
    sources.add(source);
    return bytes;
  }
}

class _FakePhotoTextClient implements AiPhotoTextClient {
  _FakePhotoTextClient(this.result);

  final AiPhotoText result;
  final formatsRead = <AiPhotoFormat>[];

  @override
  Future<AiPhotoText> read(Uint8List bytes, AiPhotoFormat format) async {
    formatsRead.add(format);
    return result;
  }
}

Material _material({
  required String id,
  required String title,
  required bool aiVisible,
  String ingestStatus = 'ready',
}) {
  return Material.fromJson({
    'id': id,
    'school_id': 'school-1',
    'class_id': 'class-1',
    'uploaded_by_user_id': 'teacher-1',
    'last_edited_by_user_id': 'teacher-1',
    'title': title,
    'description': null,
    'storage_key': 'permanent/school-1/materials/$id.pdf',
    'original_file_name': '$id.pdf',
    'mime_type': 'application/pdf',
    'size_bytes': 1024,
    'checksum_sha256': null,
    'ai_visible': aiVisible,
    'ingest_status': ingestStatus,
    'ingest_error': null,
    'ingested_at': null,
    'created_at': '2026-01-01T00:00:00.000Z',
    'updated_at': '2026-01-01T00:00:00.000Z',
  });
}

final _jpeg = Uint8List.fromList([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

Widget _screen({
  required AskAiClient client,
  String? studentId = 'student-1',
  AskAiMaterialScope? initialMaterial,
  AiPhotoPicker? picker,
  AiPhotoTextClient? photoClient,
  List<dynamic> extraOverrides = const [],
  Locale locale = const Locale('en'),
}) {
  return wrapWithLocalization(
    startLocale: locale,
    ProviderScope(
      overrides: [
        askAiClientProvider.overrideWithValue(client),
        askAiStudentIdProvider.overrideWithValue(studentId),
        if (picker != null) aiPhotoPickerProvider.overrideWithValue(picker),
        if (photoClient != null) aiPhotoTextClientProvider.overrideWithValue(photoClient),
        ...extraOverrides.cast(),
      ],
      child: Builder(
        builder: (context) => MaterialApp(
          theme: AppTheme.light,
          debugShowCheckedModeBanner: false,
          locale: context.locale,
          supportedLocales: context.supportedLocales,
          localizationsDelegates: context.localizationDelegates,
          home: AskAiScreen(initialMaterial: initialMaterial),
        ),
      ),
    ),
  );
}

Future<void> _ask(WidgetTester tester, String question) async {
  await tester.enterText(find.byType(TextField).first, question);
  await tester.pump();
  await tester.tap(find.byIcon(Icons.arrow_upward_rounded));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('shows the signed-out notice when there is no session', (tester) async {
    await tester.pumpWidget(
      _screen(client: _FakeAskAiClient(() => const Stream.empty()), studentId: null),
    );
    await tester.pumpAndSettle();

    expect(find.text('Sign in to ask Studafy Assistant a question.'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
  });

  testWidgets('shows the empty state before any question', (tester) async {
    await tester.pumpWidget(_screen(client: _FakeAskAiClient(() => const Stream.empty())));
    await tester.pumpAndSettle();

    expect(find.text('Ask about your study materials'), findsOneWidget);
  });

  testWidgets('a question opened from a material is asked about that material only', (
    tester,
  ) async {
    final asked = <(String, String?)>[];
    await tester.pumpWidget(
      _screen(
        client: _RecordingAskAiClient((question, materialId) => asked.add((question, materialId))),
        initialMaterial: const AskAiMaterialScope(id: 'mat-1', title: 'Biology Unit 3'),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Asking about: Biology Unit 3'), findsOneWidget);
    expect(find.text('Answers come only from Biology Unit 3.'), findsOneWidget);

    await _ask(tester, 'What is osmosis?');
    expect(asked, [('What is osmosis?', 'mat-1')]);

    // Removing the chip goes back to every material for the next question.
    await tester.tap(find.byTooltip('Ask about all materials'));
    await tester.pumpAndSettle();
    expect(find.text('Asking about: Biology Unit 3'), findsNothing);

    await _ask(tester, 'And diffusion?');
    expect(asked.last, ('And diffusion?', null));
  });

  testWidgets('the material picker is always on screen and explains unavailable materials', (
    tester,
  ) async {
    final asked = <(String, String?)>[];
    await tester.pumpWidget(
      _screen(
        client: _RecordingAskAiClient((question, materialId) => asked.add((question, materialId))),
        extraOverrides: [
          currentEnrolledClassIdsProvider.overrideWithValue(const ['class-1']),
          materialsClassCodeProvider('class-1').overrideWith((ref) async => 'BIO-A'),
          materialsForClassProvider('class-1').overrideWith(
            (ref) => Stream.value(
              CachedValue(
                data: [
                  _material(id: 'm-ready', title: 'Cells', aiVisible: true),
                  _material(id: 'm-busy', title: 'Genetics', aiVisible: true, ingestStatus: 'processing'),
                  _material(id: 'm-private', title: 'Answer key', aiVisible: false),
                ],
                fetchedAt: DateTime(2026, 11, 14),
                source: CacheSource.network,
              ),
            ),
          ),
        ],
      ),
    );
    await tester.pumpAndSettle();

    // Visible without opening the + menu.
    expect(find.text('Asking about: all my materials'), findsOneWidget);
    await tester.tap(find.byKey(const Key('askAiMaterialScopeChip')));
    await tester.pumpAndSettle();

    expect(find.text('All my materials'), findsOneWidget);
    expect(find.text('Being prepared for the AI…'), findsOneWidget);
    expect(find.text("Your teacher hasn't shared this with the AI."), findsOneWidget);

    // An unavailable material can't be picked.
    await tester.tap(find.text('Genetics'));
    await tester.pumpAndSettle();
    expect(find.text('All my materials'), findsOneWidget);

    await tester.tap(find.text('Cells'));
    await tester.pumpAndSettle();
    expect(find.text('Asking about: Cells'), findsOneWidget);

    await _ask(tester, 'What is a cell wall?');
    expect(asked.last, ('What is a cell wall?', 'm-ready'));

    // Back to every material through the sheet's first row.
    await tester.tap(find.byKey(const Key('askAiMaterialScopeChip')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('askAiMaterialAll')));
    await tester.pumpAndSettle();
    expect(find.text('Asking about: all my materials'), findsOneWidget);
  });

  testWidgets('a photo\'s text is put into the field to check before sending', (tester) async {
    final picker = _FakePhotoPicker(_jpeg);
    final photoClient = _FakePhotoTextClient(
      const AiPhotoText(text: 'Explain question 3', truncated: false, confidence: 93),
    );
    await tester.pumpWidget(
      _screen(
        client: _FakeAskAiClient(() => const Stream.empty()),
        picker: picker,
        photoClient: photoClient,
      ),
    );
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField), 'Help me with:');
    await tester.tap(find.byTooltip('Add a photo or material'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Choose a photo'));
    await tester.pumpAndSettle();

    expect(picker.sources, [ImageSource.gallery]);
    expect(photoClient.formatsRead, [AiPhotoFormat.jpeg]);
    expect(
      tester.widget<TextField>(find.byType(TextField)).controller!.text,
      'Help me with:\n\nExplain question 3',
    );
    // Nothing is sent until the student sends it.
    expect(find.text('Ask about your study materials'), findsOneWidget);
  });

  testWidgets('a hard-to-read photo asks the student to check the text', (tester) async {
    await tester.pumpWidget(
      _screen(
        client: _FakeAskAiClient(() => const Stream.empty()),
        picker: _FakePhotoPicker(_jpeg),
        photoClient: _FakePhotoTextClient(
          const AiPhotoText(text: 'Expl4in qvestion', truncated: false, confidence: 41),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byTooltip('Add a photo or material'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Take a photo'));
    await tester.pumpAndSettle();

    expect(find.text('Some of the text may be wrong. Check it before sending.'), findsOneWidget);
  });

  testWidgets('a file that is not a JPEG or PNG is never uploaded', (tester) async {
    final photoClient = _FakePhotoTextClient(
      const AiPhotoText(text: 'x', truncated: false, confidence: 99),
    );
    await tester.pumpWidget(
      _screen(
        client: _FakeAskAiClient(() => const Stream.empty()),
        picker: _FakePhotoPicker(Uint8List.fromList('GIF89a'.codeUnits)),
        photoClient: photoClient,
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byTooltip('Add a photo or material'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Choose a photo'));
    await tester.pumpAndSettle();

    expect(photoClient.formatsRead, isEmpty);
    expect(find.text('Only JPEG or PNG photos can be read.'), findsOneWidget);
  });

  testWidgets('the send button sits centred in a single-line composer', (tester) async {
    await tester.pumpWidget(_screen(client: _FakeAskAiClient(() => const Stream.empty())));
    await tester.pumpAndSettle();

    final field = tester.getRect(
      find.ancestor(of: find.byType(TextField), matching: find.byType(AnimatedContainer)),
    );
    final button = tester.getRect(find.byTooltip('Send'));
    expect(button.center.dy, field.center.dy);
    expect(field.bottom - button.bottom, field.right - button.right);
  });

  testWidgets('tapping a suggested prompt sends it as the first question', (tester) async {
    String? asked;
    final client = _RecordingAskAiClient((question, _) => asked = question);
    await tester.pumpWidget(_screen(client: client));
    await tester.pumpAndSettle();

    const prompt = 'What should I review before my next test?';
    await tester.tap(find.text(prompt));
    await tester.pumpAndSettle();

    expect(asked, prompt);
    expect(find.text('Ask about your study materials'), findsNothing);
    expect(find.text(prompt), findsOneWidget);
  });

  group('while an answer streams', () {
    /// Asks a question whose answer streams 'Partial answer' and then stays open.
    Future<StreamController<AskAiEvent>> askAndStream(WidgetTester tester) async {
      final events = StreamController<AskAiEvent>(onCancel: () {});
      await tester.pumpWidget(_screen(client: _FakeAskAiClient(() => events.stream)));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, 'How does photosynthesis work?');
      await tester.pump();
      await tester.tap(find.byKey(const Key('askAiSendButton')));
      events
        ..add(const AskAiSourcesEvent(conversationId: 'conv-1', sources: []))
        ..add(const AskAiDeltaEvent('Partial answer'));
      // Not pumpAndSettle: the open stream keeps the answer's cursor on screen.
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      return events;
    }

    testWidgets('the button is Stop and the field still takes the next question', (tester) async {
      final events = await askAndStream(tester);

      expect(find.byKey(const Key('askAiStopButton')), findsOneWidget);
      expect(find.byTooltip('Stop answering'), findsOneWidget);
      expect(find.byKey(const Key('askAiSendButton')), findsNothing);

      final field = find.byType(TextField).first;
      expect(tester.widget<TextField>(field).enabled, isNot(false));
      await tester.enterText(field, 'And the dark reactions?');
      await tester.pump();
      expect(find.text('And the dark reactions?'), findsOneWidget);
      await events.close();
    });

    testWidgets('Stop keeps the partial answer, marks it stopped, and brings Send back', (
      tester,
    ) async {
      final events = await askAndStream(tester);
      await tester.enterText(find.byType(TextField).first, 'Next question');
      await tester.pump();

      await tester.tap(find.byKey(const Key('askAiStopButton')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));

      expect(find.text('Partial answer'), findsOneWidget);
      expect(find.byKey(const Key('askAiStoppedMark')), findsOneWidget);
      expect(find.text('Stopped'), findsOneWidget);
      expect(find.byKey(const Key('askAiStopButton')), findsNothing);
      // What the student typed meanwhile is still there, ready to send.
      expect(find.text('Next question'), findsOneWidget);
      final send = tester.widget<IconButton>(find.byKey(const Key('askAiSendButton')));
      expect(send.onPressed, isNotNull);
      unawaited(events.close());
    });
  });

  testWidgets('streams an answer and renders its citation chip and report action', (tester) async {
    final client = _FakeAskAiClient(
      () => Stream.fromIterable([
        const AskAiSourcesEvent(conversationId: 'conv-1', sources: []),
        const AskAiDeltaEvent('Light '),
        const AskAiDeltaEvent('reactions.'),
        const AskAiDoneEvent(
          messageId: 'msg-1',
          text: 'Light reactions split water. [1]',
          citations: [
            AskAiCitation(
              order: 1,
              chunkId: 'c1',
              materialId: 'm1',
              materialTitle: 'Biology Unit 3',
              pageNumber: 12,
            ),
          ],
        ),
      ]),
    );
    await tester.pumpWidget(_screen(client: client));
    await tester.pumpAndSettle();

    await _ask(tester, 'How do light reactions work?');

    expect(find.text('How do light reactions work?'), findsOneWidget);
    expect(find.text('Light reactions split water. [1]'), findsOneWidget);
    expect(find.byType(AskAiCitationChip), findsOneWidget);
    expect(find.textContaining('Biology Unit 3'), findsOneWidget);
    expect(find.text('Report answer'), findsOneWidget);
  });

  testWidgets('renders a grounding refusal distinctly from an answer', (tester) async {
    final client = _FakeAskAiClient(
      () => Stream.fromIterable([
        const AskAiRefusalEvent([
          AskAiNearestTopic(chunkId: 'c1', materialTitle: 'Algebra Basics'),
        ]),
      ]),
    );
    await tester.pumpWidget(_screen(client: client));
    await tester.pumpAndSettle();

    await _ask(tester, 'Prove Fermat’s last theorem');

    expect(find.text('Not enough to answer that'), findsOneWidget);
    expect(find.textContaining('Algebra Basics'), findsOneWidget);
    expect(find.text('Report answer'), findsNothing);
  });

  testWidgets('a quota problem renders the send-error banner', (tester) async {
    final client = _FakeAskAiClient(
      () => Stream<AskAiEvent>.error(
        const ApiException(status: 429, title: 'quota', code: 'AI_QUOTA_EXCEEDED'),
      ),
    );
    await tester.pumpWidget(_screen(client: client));
    await tester.pumpAndSettle();

    await _ask(tester, 'anything');

    expect(find.text("You've used up this month's AI questions."), findsOneWidget);
  });

  group('scrolling while an answer streams', () {
    String paragraphs(String prefix, int count) =>
        List.generate(count, (i) => '$prefix paragraph ${i + 1}.').join('\n\n');

    AskAiEvent doneAnswer(String id) =>
        AskAiDoneEvent(messageId: id, text: paragraphs('Earlier answer', 20), citations: const []);

    ScrollPosition chatPosition(WidgetTester tester) => tester
        .state<ScrollableState>(
          find.descendant(of: find.byType(ListView), matching: find.byType(Scrollable)).first,
        )
        .position;

    // The typing indicator pulses for as long as the answer streams, so these tests step the
    // clock instead of waiting for the screen to settle.
    Future<void> pumpFrames(WidgetTester tester) async {
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
    }

    /// A chat taller than the screen whose last answer is still streaming; returns its stream.
    Future<StreamController<AskAiEvent>> openLongChat(
      WidgetTester tester, {
      Locale locale = const Locale('en'),
    }) async {
      final live = StreamController<AskAiEvent>();
      addTearDown(live.close);
      final client = _QueuedAskAiClient([
        Stream.value(doneAnswer('msg-1')),
        Stream.value(doneAnswer('msg-2')),
        live.stream,
      ]);
      await tester.pumpWidget(_screen(client: client, locale: locale));
      await tester.pumpAndSettle();
      await _ask(tester, 'First question');
      await _ask(tester, 'Second question');

      await tester.enterText(find.byType(TextField).first, 'Third question');
      await tester.pump();
      await tester.tap(find.byIcon(Icons.arrow_upward_rounded));
      live.add(AskAiDeltaEvent(paragraphs('Streaming', 5)));
      await pumpFrames(tester);
      return live;
    }

    Future<void> scrollUp(WidgetTester tester) async {
      await tester.drag(find.byType(ListView), const Offset(0, 400));
      await pumpFrames(tester);
    }

    testWidgets('at the bottom, streamed text keeps the view at the bottom', (tester) async {
      final live = await openLongChat(tester);
      final position = chatPosition(tester);
      expect(position.pixels, position.maxScrollExtent);
      final extentBefore = position.maxScrollExtent;

      live.add(AskAiDeltaEvent('\n\n${paragraphs('More', 10)}'));
      await pumpFrames(tester);

      expect(position.maxScrollExtent, greaterThan(extentBefore));
      expect(position.pixels, position.maxScrollExtent);
      expect(find.byKey(const Key('askAiJumpToLatest')), findsNothing);
    });

    testWidgets('scrolled up, streamed text leaves the view alone and offers Jump to latest', (
      tester,
    ) async {
      final live = await openLongChat(tester);
      final position = chatPosition(tester);
      await scrollUp(tester);
      final readingAt = position.pixels;
      expect(position.maxScrollExtent - readingAt, greaterThan(askAiFollowThreshold));
      final extentBefore = position.maxScrollExtent;

      live.add(AskAiDeltaEvent('\n\n${paragraphs('More', 10)}'));
      await pumpFrames(tester);

      expect(position.maxScrollExtent, greaterThan(extentBefore));
      expect(position.pixels, readingAt);
      expect(find.text('Jump to latest'), findsOneWidget);
      expect(find.byTooltip('Scroll down to the newest message'), findsOneWidget);
    });

    testWidgets('Jump to latest returns to the bottom and follows the answer again', (
      tester,
    ) async {
      final live = await openLongChat(tester);
      final position = chatPosition(tester);
      await scrollUp(tester);
      live.add(AskAiDeltaEvent('\n\n${paragraphs('More', 10)}'));
      await pumpFrames(tester);

      await tester.tap(find.byKey(const Key('askAiJumpToLatest')));
      await pumpFrames(tester);

      expect(position.pixels, position.maxScrollExtent);
      expect(find.byKey(const Key('askAiJumpToLatest')), findsNothing);

      // Following again: the next piece of the answer keeps the view at the bottom.
      final extentBefore = position.maxScrollExtent;
      live.add(AskAiDeltaEvent('\n\n${paragraphs('Even more', 5)}'));
      await pumpFrames(tester);
      expect(position.maxScrollExtent, greaterThan(extentBefore));
      expect(position.pixels, position.maxScrollExtent);
    });

    testWidgets('a new question scrolls to the bottom even when scrolled up', (tester) async {
      final client = _QueuedAskAiClient([
        for (var i = 1; i <= 3; i++) Stream<AskAiEvent>.value(doneAnswer('msg-$i')),
      ]);
      await tester.pumpWidget(_screen(client: client));
      await tester.pumpAndSettle();
      await _ask(tester, 'First question');
      await _ask(tester, 'Second question');
      final position = chatPosition(tester);
      await scrollUp(tester);
      expect(position.pixels, lessThan(position.maxScrollExtent - askAiFollowThreshold));

      await _ask(tester, 'Third question');

      expect(position.pixels, position.maxScrollExtent);
      expect(find.byKey(const Key('askAiJumpToLatest')), findsNothing);
    });

    testWidgets('works the same right to left, in Arabic', (tester) async {
      final live = await openLongChat(tester, locale: const Locale('ar'));
      final position = chatPosition(tester);
      expect(Directionality.of(tester.element(find.byType(ListView))).name, 'rtl');
      await scrollUp(tester);
      final readingAt = position.pixels;

      live.add(AskAiDeltaEvent('\n\n${paragraphs('More', 10)}'));
      await pumpFrames(tester);
      expect(position.pixels, readingAt);

      await tester.tap(find.text('الانتقال إلى الأحدث'));
      await pumpFrames(tester);
      expect(position.pixels, position.maxScrollExtent);
    });
  });
}
