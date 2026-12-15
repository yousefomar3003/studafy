import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/features/features_providers.dart';
import '../../../design/tokens/app_spacing_tokens.dart';
import '../application/parent_providers.dart';
import '../application/student_ai_providers.dart';
import 'widgets/child_summary.dart';
import 'widgets/child_switcher.dart';
import 'widgets/family_plus_coverage_card.dart';
import 'widgets/household_fees_card.dart';
import 'widgets/parent_notifications_card.dart';
import 'widgets/parent_recent_grades_card.dart';
import 'widgets/student_ai_home_card.dart';
import '../../../design/layout/bottom_inset_padding.dart';

/// The parent home tab: a switcher across the parent's linked children, the selected child's
/// per-term summary (attendance, latest grades, fees due), the family's fees across all the
/// children (when there are two or more), the newest exam marks and assignment
/// grades across all the children, Student AI for the children the school offers it to, and the
/// combined notifications feed.
///
/// Each card owns its provider and its own loading / empty / error state, so a slow finance
/// lookup never holds up attendance from rendering. Pull-to-refresh re-runs them all.
class ParentHomeScreen extends ConsumerWidget {
  const ParentHomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return RefreshIndicator(
      onRefresh: () async {
        ref
          ..invalidate(childComparisonProvider)
          ..invalidate(parentFamilyIdProvider)
          ..invalidate(familyFinanceProvider)
          ..invalidate(parentNotificationsProvider)
          ..invalidate(parentRecentGradesProvider)
          ..invalidate(studentAiOffersProvider)
          ..invalidate(myFeaturesProvider);
      },
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.space16).withBottomInset(context),
        children: const [
          ChildSwitcher(),
          SizedBox(height: AppSpacing.space16),
          ChildSummary(),
          SizedBox(height: AppSpacing.space16),
          // Only when two or more children have fees; brings its own gap below.
          HouseholdFeesCard(),
          ParentRecentGradesCard(),
          SizedBox(height: AppSpacing.space16),
          // Only when the school offered Student AI to a child; brings its own gap below.
          StudentAiHomeCard(),
          FamilyPlusCoverageCard(),
          SizedBox(height: AppSpacing.space16),
          ParentNotificationsCard(),
        ],
      ),
    );
  }
}
