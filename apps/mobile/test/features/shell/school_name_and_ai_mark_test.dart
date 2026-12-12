import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/api/generated/models/account_profile.dart';
import 'package:studafy_mobile/src/core/api/generated/models/legal_acceptance_status.dart';
import 'package:studafy_mobile/src/core/api/generated/models/school3.dart';
import 'package:studafy_mobile/src/core/features/features_providers.dart';
import 'package:studafy_mobile/src/core/features/my_features.dart';
import 'package:studafy_mobile/src/features/shell/application/shell_providers.dart';
import 'package:studafy_mobile/src/features/shell/presentation/pill_navigation_bar.dart';

import '../../support/pump_app_shell.dart';
import '../../support/pump_studafy_app.dart';

/// The S+ mark shows for a student whenever Studafy AI is on for them, whoever pays; the profile
/// says which school the person is signed in to.
void main() {
  group('hasAiProvider', () {
    bool hasAi(Map<String, dynamic> aiTutor) {
      final container = ProviderContainer(
        overrides: [
          myFeaturesProvider.overrideWith(
            (ref) async => MyFeatures.fromJson({
              'schoolName': 'Al Noor Academy',
              'features': [aiTutor],
            }),
          ),
        ],
      );
      addTearDown(container.dispose);
      return container.read(hasAiProvider);
    }

    Future<bool> settledHasAi(Map<String, dynamic> aiTutor) async {
      final container = ProviderContainer(
        overrides: [
          myFeaturesProvider.overrideWith(
            (ref) async => MyFeatures.fromJson({
              'schoolName': 'Al Noor Academy',
              'features': [aiTutor],
            }),
          ),
        ],
      );
      addTearDown(container.dispose);
      await container.read(myFeaturesProvider.future);
      return container.read(hasAiProvider);
    }

    Map<String, dynamic> aiTutor({required bool active, String? source}) => {
      'key': FeatureKeys.aiTutor,
      'active': active,
      'sources': [
        if (source != null)
          {'source': source, 'periodEnd': '2027-01-01T00:00:00.000Z'},
      ],
    };

    test('is on when the school provides the AI', () async {
      expect(
        await settledHasAi(aiTutor(active: true, source: 'school_license')),
        isTrue,
      );
    });

    test('is on when the person bought or is trialling it', () async {
      expect(
        await settledHasAi(aiTutor(active: true, source: 'purchase')),
        isTrue,
      );
      expect(
        await settledHasAi(aiTutor(active: true, source: 'trial')),
        isTrue,
      );
    });

    test('stays on when this month\'s limit is used up', () async {
      expect(
        await settledHasAi({
          ...aiTutor(active: true, source: 'school_license'),
          'reason': 'limit_reached',
        }),
        isTrue,
      );
    });

    test('is off when the AI is not active', () async {
      expect(await settledHasAi(aiTutor(active: false)), isFalse);
    });

    test('is off while the features list loads', () {
      expect(hasAi(aiTutor(active: true, source: 'purchase')), isFalse);
    });
  });

  group('the profile names the school', () {
    testWidgets('"Signed in to" the school once the profile loads', (
      tester,
    ) async {
      await _pumpProfile(tester, schoolName: 'Al Noor Academy');
      expect(find.text('Signed in to Al Noor Academy'), findsOneWidget);
    });

    testWidgets('falls back to "Signed in to Studafy" with no school name', (
      tester,
    ) async {
      await _pumpProfile(tester, schoolName: '  ');
      expect(find.text('Signed in to Studafy'), findsOneWidget);
    });

    testWidgets('in Arabic too', (tester) async {
      await _pumpProfile(
        tester,
        schoolName: 'أكاديمية النور',
        startLocale: const Locale('ar'),
      );
      expect(find.text('تم تسجيل الدخول إلى أكاديمية النور'), findsOneWidget);
    });
  });
}

Future<void> _pumpProfile(
  WidgetTester tester, {
  required String schoolName,
  Locale startLocale = const Locale('en'),
}) async {
  await pumpAppShell(
    tester,
    startLocale: startLocale,
    // The viewer shell: its Home tab touches no offline storage.
    session: await fakeAuthenticatedSession(roles: const ['ORG_ADMIN']),
    overrides: [
      accountProfileProvider.overrideWith(
        (ref) async => AccountProfile(
          userId: 'user-1',
          displayName: 'Test Admin',
          email: 'admin@example.com',
          memberIds: const [],
          deletionScheduledFor: null,
          deletionRequiresMemberCredentials: false,
          activeStoreSubscriptions: const [],
          school: School3(id: 'school-1', name: schoolName),
          legalAcceptance: LegalAcceptanceStatus(
            requiredValue: false,
            termsVersion: '2026-11-11',
            privacyVersion: '2026-11-11',
            acceptedAt: DateTime.utc(2026, 11, 11),
          ),
        ),
      ),
    ],
  );
  await tester.pumpAndSettle();
  await tester.tap(
    find.descendant(
      of: find.byType(PillNavigationBar),
      matching: find.byIcon(Icons.person_outline),
    ),
  );
  await tester.pumpAndSettle();
}
