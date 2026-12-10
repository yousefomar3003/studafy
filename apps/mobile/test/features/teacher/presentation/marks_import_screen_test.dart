import 'dart:typed_data';

import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/files/file_exchange.dart';
import 'package:studafy_mobile/src/core/localization/app_locales.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/features/teacher/application/mark_sheet_providers.dart';
import 'package:studafy_mobile/src/features/teacher/domain/mark_sheet.dart';
import 'package:studafy_mobile/src/features/teacher/domain/marks_import.dart';
import 'package:studafy_mobile/src/features/teacher/presentation/mark_sheet_screen.dart';
import 'package:studafy_mobile/src/features/teacher/presentation/marks_import_screen.dart';

import '../../../support/ensure_date_formatting.dart';
import '../../../support/wrap_with_localization.dart';
import '../mark_sheet_fixtures.dart';
import '../marks_import_fixtures.dart';

/// Records what the flow shared, saved and picked; [next] is what the picker returns.
class _FakeFiles implements FileExchange {
  PickedDocument? next = (
    name: 'marks-7A-math.xlsx',
    sizeBytes: 2048,
    readBytes: () async => Uint8List(2048),
  );
  int picks = 0;
  final shared = <String>[];
  final saved = <String>[];

  @override
  Future<PickedDocument?> pickDocument({
    required List<String> extensions,
  }) async {
    expect(extensions, ['xlsx']);
    picks++;
    return next;
  }

  @override
  Future<void> shareFile({
    required Uint8List bytes,
    required String fileName,
    required String mimeType,
    Rect? origin,
  }) async => shared.add(fileName);

  @override
  Future<bool> saveFile({
    required Uint8List bytes,
    required String fileName,
    required String mimeType,
  }) async {
    saved.add(fileName);
    return true;
  }
}

Future<void> _pump(
  WidgetTester tester,
  FakeMarkSheetClient client,
  _FakeFiles files, {
  Locale locale = AppLocales.fallback,
}) async {
  tester.view.physicalSize = const Size(1080, 4000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);

  await tester.pumpWidget(
    wrapWithLocalization(
      ProviderScope(
        overrides: [
          markSheetClientProvider.overrideWithValue(client),
          fileExchangeProvider.overrideWithValue(files),
        ],
        child: Builder(
          builder: (context) => MaterialApp(
            debugShowCheckedModeBanner: false,
            locale: context.locale,
            supportedLocales: context.supportedLocales,
            localizationsDelegates: context.localizationDelegates,
            theme: AppTheme.light,
            home: const MarkSheetScreen(
              sectionId: 'sec-1',
              subjectId: 'sub-math',
              title: 'Mathematics',
            ),
          ),
        ),
      ),
      startLocale: locale,
    ),
  );
  await tester.pumpAndSettle();
}

final _menu = find.byIcon(Icons.more_vert);

Future<void> _openImport(
  WidgetTester tester, {
  String label = 'Import from Excel',
}) async {
  await tester.tap(_menu);
  await tester.pumpAndSettle();
  await tester.tap(find.text(label));
  await tester.pumpAndSettle();
}

Future<void> _upload(
  WidgetTester tester, {
  String label = 'Choose .xlsx file',
}) async {
  await tester.tap(find.text(label));
  await tester.pumpAndSettle();
}

FilledButton _confirmButton(
  WidgetTester tester, {
  String label = 'Save marks',
}) => tester.widget<FilledButton>(find.widgetWithText(FilledButton, label));

/// [markSheetJson] after the import: Midterm no longer misses Omar's mark.
MarkSheet _sheetAfterImport() {
  final json = markSheetJson();
  final assessments = [
    for (final assessment in json['assessments']! as List<Object?>)
      Map<String, Object?>.from(assessment! as Map),
  ];
  assessments[1]['missing_count'] = 0;
  final students = [
    for (final student in json['students']! as List<Object?>)
      Map<String, Object?>.from(student! as Map),
  ];
  final omar = students[1];
  omar['marks'] = [
    ...omar['marks']! as List<Object?>,
    {
      'id': 'm-5',
      'assessment_id': 'a-mid',
      'attempt': 1,
      'status': 'graded',
      'score': 64,
      'remarks': null,
      'updated_at': '2026-12-10T08:05:00.000Z',
    },
  ];
  omar['preview'] = {
    ...Map<String, Object?>.from(omar['preview']! as Map),
    'missing_assessment_ids': ['a-quiz2'],
  };
  return MarkSheet.fromJson({
    ...json,
    'assessments': assessments,
    'students': students,
  });
}

void main() {
  setUpAll(ensureDateFormattingInitialized);

  group('Import from Excel action', () {
    testWidgets('shows on an editable period and opens the import flow', (
      tester,
    ) async {
      await _pump(
        tester,
        FakeMarkSheetClient(markSheetFixture()),
        _FakeFiles(),
      );

      expect(_menu, findsOneWidget);
      await _openImport(tester);

      expect(find.text('Import marks from Excel'), findsOneWidget);
      expect(find.text('Share template'), findsOneWidget);
      expect(find.text('Choose .xlsx file'), findsOneWidget);
    });

    testWidgets('is hidden when the year is not active', (tester) async {
      await _pump(
        tester,
        FakeMarkSheetClient(markSheetFixture(canEditMarks: false)),
        _FakeFiles(),
      );

      expect(_menu, findsNothing);
    });

    testWidgets('is hidden for a coordinator (read-only)', (tester) async {
      await _pump(
        tester,
        FakeMarkSheetClient(
          MarkSheet.fromJson({...markSheetJson(), 'access': 'coordinator'}),
        ),
        _FakeFiles(),
      );

      expect(_menu, findsNothing);
    });

    testWidgets('follows the selected period: hidden on a submitted one', (
      tester,
    ) async {
      await _pump(
        tester,
        FakeMarkSheetClient(markSheetFixture(term1Status: 'submitted')),
        _FakeFiles(),
      );

      // Lands on Term 2, which is open.
      expect(_menu, findsOneWidget);

      await tester.tap(find.widgetWithText(ChoiceChip, 'Term 1'));
      await tester.pumpAndSettle();
      expect(_menu, findsNothing);
    });
  });

  group('MarksImportScreen', () {
    testWidgets(
      'shares and saves the template for the selected term, in the app language',
      (tester) async {
        final client = FakeMarkSheetClient(markSheetFixture());
        final files = _FakeFiles();
        await _pump(tester, client, files);
        await _openImport(tester);

        await tester.tap(find.text('Share template'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Save to device'));
        await tester.pumpAndSettle();

        expect(files.shared, ['marks-template.xlsx']);
        expect(files.saved, ['marks-template.xlsx']);
        // Downloaded once, reused for the second action.
        expect(client.templateCalls, [(termId: 't1', lang: 'en')]);
        expect(find.text('Template saved.'), findsOneWidget);
      },
    );

    testWidgets('refuses a file over 2 MB on the device', (tester) async {
      final client = FakeMarkSheetClient(markSheetFixture())
        ..importPreview = marksImportFixture();
      final files = _FakeFiles()
        ..next = (
          name: 'big.xlsx',
          sizeBytes: marksImportMaxBytes + 1,
          readBytes: () async => Uint8List(0),
        );
      await _pump(tester, client, files);
      await _openImport(tester);
      await _upload(tester);

      expect(
        find.text(
          'This file is larger than 2 MB. Remove extra sheets or pictures and try again.',
        ),
        findsOneWidget,
      );
      expect(client.uploadCalls, isEmpty);
    });

    testWidgets('shows a friendly message for a wrong template', (
      tester,
    ) async {
      final client = FakeMarkSheetClient(markSheetFixture())
        ..uploadError = problem(400, 'MARKS_IMPORT_WRONG_TEMPLATE');
      await _pump(tester, client, _FakeFiles());
      await _openImport(tester);
      await _upload(tester);

      expect(
        find.text(
          "This isn't the template for this class and subject. Download the template here and use that one.",
        ),
        findsOneWidget,
      );
      expect(find.text('Check the changes'), findsNothing);
    });

    testWidgets('a preview with issues keeps confirm disabled', (tester) async {
      final client = FakeMarkSheetClient(markSheetFixture())
        ..importPreview = marksImportFixture(withIssues: true);
      await _pump(tester, client, _FakeFiles());
      await _openImport(tester);
      await _upload(tester);

      expect(find.text('Check the changes'), findsOneWidget);
      expect(client.uploadCalls, [
        (fileName: 'marks-7A-math.xlsx', size: 2048),
      ]);
      expect(find.text('Problems to fix (2)'), findsOneWidget);
      expect(
        find.text('Score 120 is above the maximum of 100.'),
        findsOneWidget,
      );
      expect(find.text('Row 3 · Cell \u2066D3\u2069'), findsOneWidget);
      expect(find.text('Row 5'), findsOneWidget);
      expect(
        find.textContaining('Nothing can be saved while the file has problems'),
        findsOneWidget,
      );
      expect(_confirmButton(tester).onPressed, isNull);
    });

    testWidgets(
      'a preview with changes confirms, refreshes the sheet and reports the count',
      (tester) async {
        final client = FakeMarkSheetClient(markSheetFixture())
          ..importPreview = marksImportFixture()
          ..confirmResult = ConfirmMarksImportResult(
            saved: 2,
            marksImport: MarksImport.fromJson(
              marksImportJson(status: 'confirmed', savedCount: 2),
            ),
            sheet: _sheetAfterImport(),
          );
        await _pump(tester, client, _FakeFiles());
        expect(find.text('Missing: 1'), findsOneWidget); // Midterm, before

        await _openImport(tester);
        await _upload(tester);

        expect(find.text('Changes (2)'), findsOneWidget);
        expect(find.text('Omar Saleh'), findsOneWidget);
        expect(find.text('—  →  64'), findsOneWidget);
        expect(find.text('15  →  ABS'), findsOneWidget);

        expect(_confirmButton(tester).onPressed, isNotNull);
        await tester.tap(find.text('Save marks'));
        await tester.pumpAndSettle();

        expect(client.confirmCalls, ['imp-1']);
        expect(find.byType(MarksImportScreen), findsNothing);
        expect(find.text('2 marks saved'), findsOneWidget);
        // The mark sheet shows the sheet the confirm returned, without another fetch.
        expect(find.text('Missing: 1'), findsNothing);
      },
    );

    testWidgets('a stale preview offers to upload again', (tester) async {
      final client = FakeMarkSheetClient(markSheetFixture())
        ..importPreview = marksImportFixture()
        ..confirmError = problem(409, 'MARKS_IMPORT_STALE');
      final files = _FakeFiles();
      await _pump(tester, client, files);
      await _openImport(tester);
      await _upload(tester);

      await tester.tap(find.text('Save marks'));
      await tester.pumpAndSettle();

      expect(find.text('Upload the file again'), findsOneWidget);
      expect(
        find.text(
          'The marks changed after you uploaded this file. Upload it again to see the latest changes.',
        ),
        findsOneWidget,
      );

      client.confirmError = null;
      await tester.tap(find.widgetWithText(FilledButton, 'Upload again'));
      await tester.pumpAndSettle();

      expect(files.picks, 2);
      expect(client.uploadCalls, hasLength(2));
      expect(find.text('Check the changes'), findsOneWidget);
      expect(_confirmButton(tester).onPressed, isNotNull);
    });

    testWidgets(
      'an expired preview, when the teacher declines, returns to the upload step',
      (tester) async {
        final client = FakeMarkSheetClient(markSheetFixture())
          ..importPreview = marksImportFixture()
          ..confirmError = problem(409, 'MARKS_IMPORT_EXPIRED');
        final files = _FakeFiles();
        await _pump(tester, client, files);
        await _openImport(tester);
        await _upload(tester);

        await tester.tap(find.text('Save marks'));
        await tester.pumpAndSettle();
        expect(find.text('Upload the file again'), findsOneWidget);

        await tester.tap(find.text('Cancel'));
        await tester.pumpAndSettle();

        expect(files.picks, 1);
        expect(find.text('Check the changes'), findsNothing);
        expect(find.text('Choose .xlsx file'), findsOneWidget);
        expect(
          find.text('This preview has expired. Upload the file again.'),
          findsOneWidget,
        );
      },
    );

    testWidgets('confirm refused for errors re-reads the preview', (
      tester,
    ) async {
      final client = FakeMarkSheetClient(markSheetFixture())
        ..importPreview = marksImportFixture()
        ..importAfterGet = marksImportFixture(withIssues: true)
        ..confirmError = problem(409, 'MARKS_IMPORT_HAS_ERRORS');
      await _pump(tester, client, _FakeFiles());
      await _openImport(tester);
      await _upload(tester);

      await tester.tap(find.text('Save marks'));
      await tester.pumpAndSettle();

      expect(
        find.text('The file still has problems. Fix them and upload it again.'),
        findsOneWidget,
      );
      expect(find.text('Problems to fix (2)'), findsOneWidget);
      expect(_confirmButton(tester).onPressed, isNull);
    });

    testWidgets('an Arabic preview is right-to-left with marks left-to-right', (
      tester,
    ) async {
      final client = FakeMarkSheetClient(markSheetFixture())
        ..importPreview = marksImportFixture(withIssues: true);
      await _pump(tester, client, _FakeFiles(), locale: const Locale('ar'));
      await _openImport(tester, label: 'استيراد من Excel');
      await _upload(tester, label: 'اختيار ملف \u2066.xlsx\u2069');

      expect(find.text('راجع التغييرات'), findsOneWidget);
      expect(
        Directionality.of(tester.element(find.text('راجع التغييرات'))),
        TextDirection.rtl,
      );

      // The issue in Arabic, with its cell kept left-to-right.
      expect(find.text('الدرجة 120 أعلى من الحد الأقصى 100.'), findsOneWidget);
      expect(find.text('الصف 3 · الخلية \u2066D3\u2069'), findsOneWidget);

      // "old → new" stays left-to-right inside the right-to-left screen.
      final change = tester.widget<RichText>(
        find.descendant(
          of: find.byType(MarkChangeText).first,
          matching: find.byType(RichText),
        ),
      );
      expect(change.textDirection, TextDirection.ltr);
      expect(change.text.toPlainText(), '—  →  64');

      expect(_confirmButton(tester, label: 'حفظ الدرجات').onPressed, isNull);
    });
  });
}
