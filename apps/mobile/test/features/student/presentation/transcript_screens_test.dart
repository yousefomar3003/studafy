import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/localization/app_locales.dart';
import 'package:studafy_mobile/src/design/kit/kit.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/design/widgets/protected_screen.dart';
import 'package:studafy_mobile/src/features/student/application/transcript_providers.dart';
import 'package:studafy_mobile/src/features/student/data/transcript_client.dart';
import 'package:studafy_mobile/src/features/student/domain/transcript.dart';
import 'package:studafy_mobile/src/features/student/presentation/transcript_detail_screen.dart';
import 'package:studafy_mobile/src/features/student/presentation/widgets/transcripts_section.dart';

import '../../../support/conformance_displays.dart';
import '../../../support/ensure_date_formatting.dart';
import '../../../support/wrap_with_localization.dart';

Map<String, Object?> _year(
  String id,
  String name,
  String grade, {
  required num average,
}) => {
  'academic_year': {'id': id, 'code': id, 'name': name},
  'grade_level_name': grade,
  'section_name': 'A',
  'finalization': {
    'id': 'fin-$id',
    'version': 1,
    'finalized_at': '2026-06-20T09:00:00.000Z',
  },
  'subjects': [
    {
      'code': 'MAT',
      'name': 'Mathematics',
      'requirement': 'mandatory',
      'marks_obtained': average,
      'max_marks': 100,
      'percentage': average,
      'grade_label': 'A',
      'gpa_points': 4,
      'passed': true,
      'exempt': false,
      'include_in_average': true,
      'average_weight': 3,
    },
  ],
  'overall': {
    'average_percentage': average,
    'total_obtained': average,
    'total_max': 100,
    'grade_label': 'A',
    'subjects_failed': 0,
    'academic_status': 'promoted',
    // The grade shows results out of 20.
    'display': {'format': 'out_of', 'value': average / 5, 'max': 20},
  },
};

Map<String, Object?> _transcript({
  String id = 'tr-1',
  String status = 'issued',
  bool needsReissue = false,
  num? gpa = 3.13,
  String? gpaReason,
  List<String> withoutPoints = const [],
  String? revokeReason,
}) => {
  'id': id,
  'serial_number': 'TR-7K2M9QX4PB',
  'status': status,
  'student_id': 'st-1',
  'issued_at': '2026-07-02T09:00:00.000Z',
  'supersedes_id': null,
  'reissue_reason': null,
  'revoked_at': status == 'revoked' ? '2026-07-05T09:00:00.000Z' : null,
  'revoke_reason': revokeReason,
  'content_sha256': 'abc',
  'needs_reissue': needsReissue,
  'stale_reasons': needsReissue ? ['corrected'] : <String>[],
  'content': {
    'version': 1,
    'kind': 'transcript',
    'serial_number': 'TR-7K2M9QX4PB',
    'issued_at': '2026-07-02T09:00:00.000Z',
    'school': {'id': 'school-1', 'name': 'Al Noor School'},
    'student': {
      'id': 'st-1',
      'first_name': 'Lina',
      'last_name': 'Haddad',
      'admission_number': 'ADM-001',
    },
    'years': [
      _year('y1', '2024–2025', 'Grade 9', average: 90),
      _year('y2', '2025–2026', 'Grade 10', average: 80),
    ],
    'cumulative': {
      'average_percentage': 81.25,
      'gpa': gpa,
      'gpa_unavailable_reason': gpaReason,
      'subjects_without_gpa_points': withoutPoints,
      'years_covered': 2,
      'subjects_counted': 3,
    },
    'issued_by': {'user_id': 'user-1', 'name': 'Principal Rana'},
    'reissue': null,
  },
};

class _FakeTranscriptClient implements TranscriptClient {
  _FakeTranscriptClient(this.rows);

  final List<Map<String, Object?>> rows;
  final List<String> requestedStudents = [];

  @override
  Future<List<AcademicTranscript>> fetchTranscripts(String studentId) async {
    requestedStudents.add(studentId);
    return [for (final row in rows) AcademicTranscript.fromJson(row)];
  }

  @override
  Future<AcademicTranscript> fetchTranscript(String transcriptId) async =>
      AcademicTranscript.fromJson(
        rows.firstWhere((row) => row['id'] == transcriptId),
      );
}

Future<void> _pump(
  WidgetTester tester,
  _FakeTranscriptClient client,
  Widget home, {
  Locale locale = AppLocales.fallback,
}) async {
  tester.view.physicalSize = const Size(1080, 4000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);

  await tester.pumpWidget(
    wrapWithLocalization(
      ProviderScope(
        overrides: [transcriptClientProvider.overrideWithValue(client)],
        child: Builder(
          builder: (context) => MaterialApp(
            debugShowCheckedModeBanner: false,
            locale: context.locale,
            supportedLocales: context.supportedLocales,
            localizationsDelegates: context.localizationDelegates,
            theme: AppTheme.light,
            home: home,
          ),
        ),
      ),
      startLocale: locale,
    ),
  );
  await tester.pumpAndSettle();
}

Widget _section(String studentId) => Scaffold(
  body: ListView(children: [TranscriptsSection(studentId: studentId)]),
);

void main() {
  setUpAll(ensureDateFormattingInitialized);

  testWidgets('lists a student\'s transcripts and opens one as issued', (
    tester,
  ) async {
    final client = _FakeTranscriptClient([_transcript()]);
    await _pump(tester, client, _section('st-1'));

    expect(client.requestedStudents, ['st-1']);
    expect(find.text('Transcripts'), findsOneWidget);
    expect(
      find.text('Academic transcript · 2024–2025 – 2025–2026'),
      findsOneWidget,
    );
    expect(find.textContaining('TR-7K2M9QX4PB'), findsOneWidget);

    await tester.tap(find.text('Academic transcript · 2024–2025 – 2025–2026'));
    await tester.pumpAndSettle();

    expect(find.byType(TranscriptDetailScreen), findsOneWidget);
    // QA-084: no screenshots, hidden in the app switcher.
    expect(
      find.ancestor(
        of: find.text('Al Noor School'),
        matching: find.byType(ProtectedScreen),
      ),
      findsOneWidget,
    );
    expect(find.text('Al Noor School'), findsOneWidget);
    expect(find.text('Lina Haddad'), findsOneWidget);
    expect(find.text('2024–2025'), findsOneWidget);
    expect(find.text('Grade 10 · A'), findsOneWidget);
    expect(find.text('81.25%'), findsOneWidget);
    expect(find.text('3.13'), findsOneWidget);
    expect(find.text('Principal Rana'), findsOneWidget);
    expect(find.textContaining('no longer valid'), findsNothing);
  });

  testWidgets('no transcript explains the school issues it', (tester) async {
    await _pump(tester, _FakeTranscriptClient(const []), _section('st-1'));
    expect(find.textContaining('No transcript issued yet'), findsOneWidget);
  });

  testWidgets('a GPA that cannot be worked out names the subjects', (
    tester,
  ) async {
    final client = _FakeTranscriptClient([
      _transcript(
        gpa: null,
        gpaReason: 'missing_gpa_points',
        withoutPoints: ['Art (2025–2026)'],
      ),
    ]);
    await _pump(
      tester,
      client,
      const TranscriptDetailScreen(transcriptId: 'tr-1'),
    );
    expect(
      find.text(
        'No cumulative GPA: these subjects have no GPA points: Art (2025–2026).',
      ),
      findsOneWidget,
    );
  });

  testWidgets(
    'shows the cumulative weighted GPA and credits when issued with them',
    (tester) async {
      final row = _transcript();
      final content = row['content']! as Map<String, Object?>;
      final cumulative = content['cumulative']! as Map<String, Object?>;
      cumulative['weighted_gpa'] = 3.5;
      cumulative['credits_attempted'] = 8;
      cumulative['credits_earned'] = 7.5;
      await _pump(
        tester,
        _FakeTranscriptClient([row]),
        const TranscriptDetailScreen(transcriptId: 'tr-1'),
      );
      expect(find.text('Cumulative weighted GPA'), findsOneWidget);
      expect(find.text('3.5'), findsOneWidget);
      expect(find.text('Credits earned (all years)'), findsOneWidget);
      expect(find.text('7.5 / 8'), findsOneWidget);
    },
  );

  testWidgets(
    'shows whether graduation requirements were met, only when issued with them',
    (tester) async {
      final row = _transcript();
      final content = row['content']! as Map<String, Object?>;
      content['graduation_requirements'] = [
        {
          'name': 'High school diploma',
          'status': 'met',
          'rules_met': 5,
          'rules_total': 5,
        },
        // A status a newer API might send is shown neutrally.
        {'name': 'Honors diploma', 'status': 'later', 'rules_met': 1},
      ];
      await _pump(
        tester,
        _FakeTranscriptClient([row]),
        const TranscriptDetailScreen(transcriptId: 'tr-1'),
      );
      expect(
        find.text('Graduation requirements: High school diploma'),
        findsOneWidget,
      );
      expect(find.text('Met (5 of 5)'), findsOneWidget);
      expect(find.text('Not available (1 of 0)'), findsOneWidget);

      // A transcript issued before graduation requirements existed shows no line.
      await _pump(
        tester,
        _FakeTranscriptClient([_transcript(id: 'tr-2')]),
        const TranscriptDetailScreen(transcriptId: 'tr-2'),
      );
      expect(find.textContaining('Graduation requirements'), findsNothing);
    },
  );

  testWidgets('years on different GPA scales explain the missing GPA', (
    tester,
  ) async {
    final row = _transcript(gpa: null, gpaReason: 'mixed_gpa_scales');
    final content = row['content']! as Map<String, Object?>;
    (content['cumulative']! as Map<String, Object?>)['mixed_gpa_scales'] = [
      {'academic_year_name': '2024–2025', 'max': 4},
      {'academic_year_name': '2025–2026', 'max': 5},
    ];
    await _pump(
      tester,
      _FakeTranscriptClient([row]),
      const TranscriptDetailScreen(transcriptId: 'tr-1'),
    );
    expect(
      find.text(
        'No cumulative GPA: the years use different GPA scales '
        '(2024–2025: out of 4, 2025–2026: out of 5), so their points can\'t be averaged.',
      ),
      findsOneWidget,
    );
  });

  testWidgets('a descriptive subject shows its descriptor and skills', (
    tester,
  ) async {
    final row = _transcript();
    final content = row['content']! as Map<String, Object?>;
    final year =
        (content['years']! as List<Object?>).first! as Map<String, Object?>;
    year['subjects'] = [
      ...(year['subjects']! as List<Object?>),
      {
        'code': 'RD',
        'name': 'Reading',
        'requirement': 'mandatory',
        'marks_obtained': null,
        'max_marks': 100,
        'percentage': null,
        'grade_label': 'Very good',
        'gpa_points': null,
        'passed': true,
        'exempt': false,
        'include_in_average': false,
        'average_weight': 1,
        'descriptive': true,
        'skills': [
          {
            'name': 'Reads fluently',
            'category_name': 'Reading',
            'descriptor_label': 'Excellent',
          },
        ],
      },
    ];
    await _pump(
      tester,
      _FakeTranscriptClient([row]),
      const TranscriptDetailScreen(transcriptId: 'tr-1'),
    );
    expect(find.text('Reading'), findsOneWidget);
    expect(find.text('Very good'), findsOneWidget);
    expect(find.text('Reads fluently: Excellent'), findsOneWidget);
  });

  testWidgets('a revoked transcript is flagged, an outdated one says so', (
    tester,
  ) async {
    final client = _FakeTranscriptClient([
      _transcript(status: 'revoked', revokeReason: 'Wrong address'),
      _transcript(id: 'tr-2', needsReissue: true),
    ]);
    await _pump(
      tester,
      client,
      const TranscriptDetailScreen(transcriptId: 'tr-1'),
    );
    expect(find.textContaining('no longer valid'), findsOneWidget);
    expect(find.text('Reason: Wrong address'), findsOneWidget);

    await _pump(
      tester,
      client,
      const TranscriptDetailScreen(transcriptId: 'tr-2'),
    );
    expect(
      find.textContaining('The school will issue an updated one'),
      findsOneWidget,
    );
  });

  testWidgets('renders in Arabic', (tester) async {
    final client = _FakeTranscriptClient([_transcript()]);
    await _pump(
      tester,
      client,
      const TranscriptDetailScreen(transcriptId: 'tr-1'),
      locale: const Locale('ar'),
    );
    expect(find.text('المعدل التراكمي'), findsOneWidget);
    expect(find.text('السجل الأكاديمي'), findsWidgets);
    expect(
      Directionality.of(tester.element(find.text('المعدل التراكمي'))).name,
      'rtl',
    );
  });

  group('the setup conformance school (server display)', () {
    /// A transcript issued after plan item 12: every year, subject and the cumulative carry the
    /// setup's display (out of 20, 3 decimals floored, Distinction / Merit / Pass / Below).
    Map<String, Object?> conformanceTranscript() {
      final row = _transcript();
      final content = row['content']! as Map<String, Object?>;
      final years = content['years']! as List<Object?>;
      final latest = years[1]! as Map<String, Object?>;
      latest['overall'] = {
        ...latest['overall']! as Map<String, Object?>,
        'display': {...amalOverallT1Json, 'format': 'out_of'},
      };
      latest['subjects'] = [
        {
          ...(latest['subjects']! as List<Object?>)[0]! as Map<String, Object?>,
          'grade_label': 'Below',
          'passed': false,
          'display': badrMathT1Json,
        },
      ];
      content['cumulative'] = {
        ...content['cumulative']! as Map<String, Object?>,
        'display': conformanceDisplayJson(
          text: '16.302 / 20',
          value: 16.302,
          percentage: 81.51,
          label: 'Merit',
          status: 'none',
          tone: 'neutral',
        ),
      };
      return row;
    }

    testWidgets('prints each year, subject and the cumulative as sent', (
      tester,
    ) async {
      await _pump(
        tester,
        _FakeTranscriptClient([conformanceTranscript()]),
        const TranscriptDetailScreen(transcriptId: 'tr-1'),
      );

      expect(find.text('14.958 / 20'), findsOneWidget);
      expect(find.text('74.791%'), findsOneWidget);
      expect(find.text('11.125 / 20'), findsOneWidget);
      expect(find.text('Below'), findsOneWidget);
      final failing = tester.widget<AppStatusPill>(
        find.byKey(const ValueKey('subject-outcome-MAT')).last,
      );
      expect(failing.tone, AppTone.danger);
      // The cumulative result in the latest year's format, and its percentage as sent.
      expect(
        find.descendant(
          of: find.byKey(const ValueKey('transcript-cumulative')),
          matching: find.text('16.302 / 20'),
        ),
        findsOneWidget,
      );
      expect(find.text('81.51%'), findsOneWidget);
      // The older year has no display: it keeps the client's own formatting.
      expect(find.text('18 / 20'), findsOneWidget);
    });

    testWidgets('a provisional cumulative is marked "so far"', (tester) async {
      final row = conformanceTranscript();
      final content = row['content']! as Map<String, Object?>;
      (content['cumulative']! as Map<String, Object?>)['display'] =
          amalMathProvisionalJson;
      await _pump(
        tester,
        _FakeTranscriptClient([row]),
        const TranscriptDetailScreen(transcriptId: 'tr-1'),
      );

      expect(find.text('16.625 / 20'), findsOneWidget);
      expect(find.text('so far'), findsOneWidget);
    });

    testWidgets('without a display the transcript shows the old figures', (
      tester,
    ) async {
      await _pump(
        tester,
        _FakeTranscriptClient([_transcript()]),
        const TranscriptDetailScreen(transcriptId: 'tr-1'),
      );

      expect(find.byKey(const ValueKey('transcript-cumulative')), findsNothing);
      expect(find.text('81.25%'), findsOneWidget);
      expect(find.text('16 / 20'), findsOneWidget);
      expect(find.text('%'), findsNWidgets(2));
    });

    testWidgets('in Arabic the cumulative stays left to right', (tester) async {
      await _pump(
        tester,
        _FakeTranscriptClient([conformanceTranscript()]),
        const TranscriptDetailScreen(transcriptId: 'tr-1'),
        locale: const Locale('ar'),
      );

      expect(find.text('النتيجة'), findsWidgets);
      final number = find.descendant(
        of: find.byKey(const ValueKey('transcript-cumulative')),
        matching: find.text('16.302 / 20'),
      );
      expect(Directionality.of(tester.element(number)), TextDirection.ltr);
      expect(
        tester
            .widget<AppStatusPill>(
              find.byKey(const ValueKey('subject-outcome-MAT')).last,
            )
            .label,
        'راسب',
      );
    });
  });
}
