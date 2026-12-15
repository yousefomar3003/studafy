import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/router/route_paths.dart';
import '../../../design/layout/bottom_inset_padding.dart';
import '../../../design/tokens/app_spacing_tokens.dart';
import '../application/parent_providers.dart';
import '../domain/family_finance.dart';
import 'widgets/child_detail_placeholders.dart';
import 'widgets/child_finance_view.dart';
import 'widgets/fee_format.dart';
import 'widgets/fee_progress_lines.dart';
import 'widgets/tuition_summary_card.dart';

/// A child's name for the fees screens: as the finance view sends it, else as the linked-children
/// report has it; null when neither knows the child yet.
String? _childName(WidgetRef ref, String studentId, FamilyFinanceView? view) {
  final fromFinance = view?.sectionFor(studentId)?.studentName;
  if (fromFinance != null && fromFinance.isNotEmpty) return fromFinance;
  for (final child in ref.watch(linkedChildrenProvider).value ?? const []) {
    if (child.studentId == studentId) return child.studentName;
  }
  return null;
}

/// One child's fees (`/parent/fees/:studentId`): the same view as the child detail's Finance tab,
/// on its own screen so the home's fees card and a fee notification can open it directly.
class ChildFeesScreen extends ConsumerWidget {
  const ChildFeesScreen({required this.studentId, super.key});

  final String studentId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final name = _childName(ref, studentId, ref.watch(familyFinanceProvider).value);

    return Scaffold(
      appBar: AppBar(
        title: Text(
          name == null
              ? 'parent.feesScreen.childTitleFallback'.tr()
              : 'parent.feesScreen.childTitle'.tr(namedArgs: {'name': context.isolateFee(name)}),
        ),
      ),
      body: ChildFinanceView(studentId: studentId),
    );
  }
}

/// The family's fees (`/parent/fees`): the household total per currency, then every child with
/// what is left to pay, how much is paid and the next payment; a child opens their own fees.
class FamilyFeesScreen extends ConsumerWidget {
  const FamilyFeesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final finance = ref.watch(familyFinanceProvider);

    return Scaffold(
      appBar: AppBar(title: Text('parent.feesScreen.familyTitle'.tr())),
      body: RefreshIndicator(
        onRefresh: () async {
          ref
            ..invalidate(parentFamilyIdProvider)
            ..invalidate(familyFinanceProvider);
        },
        child: finance.when(
          loading: () => const ChildDetailSkeleton(),
          error: (_, _) => const ChildDetailMessage(
            messageKey: 'parent.feesScreen.error',
            icon: Icons.error_outline,
          ),
          data: (view) {
            if (view == null || view.sections.isEmpty) {
              return const ChildDetailMessage(
                messageKey: 'parent.feesScreen.empty',
                icon: Icons.info_outline,
              );
            }
            final summaries = [
              for (final summary in view.householdSummary)
                if (summary.netMinor != 0 || summary.totalOutstandingMinor != 0) summary,
            ];
            final textTheme = Theme.of(context).textTheme;

            return ListView(
              padding: const EdgeInsets.all(AppSpacing.space16).withBottomInset(context),
              physics: const AlwaysScrollableScrollPhysics(),
              children: [
                for (final summary in summaries) ...[
                  TuitionSummaryCard(
                    summary: summary,
                    title: 'parent.feesScreen.householdTotal'.tr(),
                    dataAsOf: view.dataAsOf,
                  ),
                  const SizedBox(height: AppSpacing.space16),
                ],
                Padding(
                  padding: const EdgeInsetsDirectional.only(
                    start: AppSpacing.space4,
                    bottom: AppSpacing.space8,
                  ),
                  child: Text('parent.feesScreen.children'.tr(), style: textTheme.titleMedium),
                ),
                for (final section in view.sections) ...[
                  _ChildFeesTile(
                    section: section,
                    name: _childName(ref, section.studentId, view),
                  ),
                  const SizedBox(height: AppSpacing.space12),
                ],
              ],
            );
          },
        ),
      ),
    );
  }
}

class _ChildFeesTile extends StatelessWidget {
  const _ChildFeesTile({required this.section, required this.name});

  final FamilyStudentFinance section;
  final String? name;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;
    final summaries = [
      for (final summary in section.tuitionSummary)
        if (summary.netMinor != 0 || summary.totalOutstandingMinor != 0) summary,
    ];

    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => context.push(RoutePaths.parentChildFeesFor(section.studentId)),
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.space16),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      name ?? 'parent.feesScreen.childTitleFallback'.tr(),
                      style: textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: AppSpacing.space4),
                    if (summaries.every((summary) => summary.isSettled))
                      Text(
                        'parent.feesScreen.childSettled'.tr(),
                        style: textTheme.bodyMedium?.copyWith(color: colorScheme.primary),
                      )
                    else
                      for (final summary in summaries) ...[
                        Text(
                          'parent.feesScreen.childRemaining'.tr(namedArgs: {
                            'amount':
                                context.formatFee(summary.money(summary.totalOutstandingMinor)),
                          }),
                          style: textTheme.bodyMedium?.copyWith(
                            fontWeight: FontWeight.w600,
                            color: summary.overdueMinor > 0 ? colorScheme.error : null,
                          ),
                        ),
                        FeeProgressLines(summary: summary),
                      ],
                  ],
                ),
              ),
              const SizedBox(width: AppSpacing.space8),
              Icon(Icons.chevron_right, color: colorScheme.onSurfaceVariant),
            ],
          ),
        ),
      ),
    );
  }
}
