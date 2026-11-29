import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/features/notifications/presentation/notification_detail_screen.dart';
import 'package:studafy_mobile/src/features/viewer/application/viewer_providers.dart';
import 'package:studafy_mobile/src/features/viewer/presentation/widgets/announcements_overview_card.dart';

import '../../../support/wrap_with_localization.dart';

void main() {
  testWidgets('tapping an announcement on the overview opens it on its own screen', (tester) async {
    await tester.pumpWidget(
      wrapWithLocalization(
        ProviderScope(
          overrides: [
            viewerRecentAnnouncementsProvider.overrideWith(
              (ref) async => [
                (
                  id: 'a-1',
                  title: 'Parents evening',
                  body: 'Parents evening is on Thursday at 5pm in the main hall.',
                  publishedAt: DateTime(2026, 11, 20),
                ),
              ],
            ),
          ],
          child: Builder(
            builder: (context) => MaterialApp(
              theme: AppTheme.light,
              locale: context.locale,
              supportedLocales: context.supportedLocales,
              localizationsDelegates: context.localizationDelegates,
              home: const Scaffold(body: AnnouncementsOverviewCard()),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Parents evening'));
    await tester.pumpAndSettle();

    final page = find.byType(NotificationDetailScreen);
    expect(page, findsOneWidget);
    expect(
      find.descendant(
        of: page,
        matching: find.byWidgetPredicate(
          (widget) =>
              widget is SelectableText &&
              widget.data == 'Parents evening is on Thursday at 5pm in the main hall.',
        ),
      ),
      findsOneWidget,
    );
  });
}
