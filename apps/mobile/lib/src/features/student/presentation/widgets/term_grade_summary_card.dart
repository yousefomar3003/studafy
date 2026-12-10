import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';

import '../../../../core/api/generated/models/cumulative_grade_summary.dart';
import '../../../../core/api/generated/models/published_term_summary.dart';
import '../../../../core/grading/grade_display.dart';
import '../../../../design/kit/kit.dart';
import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../domain/grade_report.dart';

/// The headline numbers for the selected term, read straight off the published-grades snapshot.
///
/// Under the academic setup (plan item 12) the term's result is the server's `display` as sent
/// ([TermResultStat]), or "not finalized yet" before leadership finalizes the term; then
/// credits and the cumulative GPA. For the older gradebook (or a server from before plan item 12)
/// it shows term average, term GPA, credits and cumulative GPA — every value can be null when the
/// term summary hasn't been materialised yet, and renders as "—" rather than a fabricated zero.
class TermGradeSummaryCard extends StatelessWidget {
  const TermGradeSummaryCard({
    required this.termSummary,
    required this.cumulativeSummary,
    super.key,
  });

  final PublishedTermSummary termSummary;
  final CumulativeGradeSummary cumulativeSummary;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.space16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.insights_outlined, size: 20, color: colorScheme.primary),
                const SizedBox(width: AppSpacing.space8),
                Text('grades.termSummary.title'.tr(), style: textTheme.titleMedium),
              ],
            ),
            const SizedBox(height: AppSpacing.space16),
            Wrap(
              spacing: AppSpacing.space24,
              runSpacing: AppSpacing.space16,
              children: [
                if (termSummary.display != null || publishedGradesUseSetup(termSummary))
                  TermResultStat(
                    label: 'grades.termSummary.result'.tr(),
                    display: termSummary.display,
                  )
                else ...[
                  _Stat(
                    label: 'grades.termSummary.average'.tr(),
                    value: _percent(termSummary.termAveragePercentage),
                  ),
                  _Stat(
                    label: 'grades.termSummary.gpa'.tr(),
                    value: _decimal(termSummary.termGpa),
                  ),
                ],
                _Stat(
                  label: 'grades.termSummary.credits'.tr(),
                  value: _decimal(termSummary.totalCredits),
                ),
                _Stat(
                  label: 'grades.termSummary.cumulativeGpa'.tr(),
                  value: _decimal(cumulativeSummary.cumulativeGpa),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  static String _percent(num? value) => value == null ? '—' : '${_trim(value)}%';

  static String _decimal(num? value) => value == null ? '—' : _trim(value);

  /// Up to two decimals, trailing zeros dropped — "3.5", "92", "17.25".
  static String _trim(num value) {
    final fixed = value.toDouble().toStringAsFixed(2);
    return fixed.contains('.') ? fixed.replaceFirst(RegExp(r'\.?0+$'), '') : fixed;
  }
}

/// The term's result under the academic setup, as the server sent it: its text ("14.958 / 20",
/// "82.5%", "3.25 / 4") coloured by its tone (a failing result is red), the setup's letter under
/// it, and "so far" while provisional. With no [display] the term is not finalized yet, and it
/// says so rather than showing a device-made average. Shared with the parent's child view.
class TermResultStat extends StatelessWidget {
  const TermResultStat({required this.label, required this.display, super.key});

  final String label;
  final GradeDisplay? display;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;
    final display = this.display;
    final tone = display?.appTone ?? AppTone.neutral;
    final letter = display?.separateLabel;

    return Column(
      key: const ValueKey('term-result-stat'),
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          label,
          style: textTheme.labelMedium?.copyWith(color: colorScheme.onSurfaceVariant),
        ),
        const SizedBox(height: AppSpacing.space4),
        if (display == null)
          Text(
            'gradeDisplay.notFinalized'.tr(),
            style: textTheme.bodyMedium?.copyWith(color: colorScheme.onSurfaceVariant),
          )
        else ...[
          GradeDisplayText(
            display: display,
            style: textTheme.titleLarge?.copyWith(
              fontWeight: FontWeight.w700,
              color: tone == AppTone.neutral ? null : tone.colorsOf(context).solid,
            ),
          ),
          if (letter != null || display.provisional)
            Wrap(
              spacing: AppSpacing.space4,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                if (letter != null) AppStatusPill(label: letter, tone: tone),
                if (display.provisional) const GradeProvisionalNote(),
              ],
            ),
        ],
      ],
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          label,
          style: textTheme.labelMedium?.copyWith(color: colorScheme.onSurfaceVariant),
        ),
        const SizedBox(height: AppSpacing.space4),
        Text(
          value,
          style: textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700),
        ),
      ],
    );
  }
}
