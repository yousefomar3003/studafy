import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../core/router/route_paths.dart';
import '../../../../design/kit/kit.dart';
import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../application/parent_providers.dart';
import 'fee_format.dart';
import 'fee_progress_lines.dart';
import 'parent_section_card.dart';

/// The whole family's fees on the parent home: what is left to pay for all the children together
/// (per currency), how much of this year is paid, anything overdue and the next payment. Tapping
/// it opens the family fees screen, which lists every child.
///
/// Shown only when two or more children have fees: with one child, `ChildFeesCard` already says
/// the same thing. Draws nothing while loading or on error — the child's own fees card shows
/// those states — and brings its own gap below when it does draw.
class HouseholdFeesCard extends ConsumerWidget {
  const HouseholdFeesCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final view = ref.watch(familyFinanceProvider).value;
    if (view == null || view.sections.length < 2) return const SizedBox.shrink();
    final summaries = [
      for (final summary in view.householdSummary)
        if (summary.netMinor != 0 || summary.totalOutstandingMinor != 0) summary,
    ];
    void open() => context.push(RoutePaths.parentFees);
    final textTheme = Theme.of(context).textTheme;

    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.space16),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: open,
        child: ParentSectionCard(
          titleKey: 'parent.fees.household.title',
          icon: Icons.family_restroom_outlined,
          accent: AppAccent.amber,
          trailing: FeeCardChevron(onPressed: open),
          child: summaries.every((summary) => summary.isSettled)
              ? const ParentCardMessage(
                  messageKey: 'parent.fees.household.settled',
                  icon: Icons.check_circle_outline,
                )
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    for (final (index, summary) in summaries.indexed) ...[
                      if (index > 0) const SizedBox(height: AppSpacing.space12),
                      Text(
                        'parent.fees.household.remaining'.tr(namedArgs: {
                          'amount': context.formatFee(summary.money(summary.totalOutstandingMinor)),
                        }),
                        style: textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
                      ),
                      FeeProgressLines(summary: summary),
                    ],
                  ],
                ),
        ),
      ),
    );
  }
}
