import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';

import '../../../../core/api/generated/models/setup_subject_term_result.dart';
import '../../../../core/grading/grade_display.dart';
import '../../../../design/kit/kit.dart';
import '../../../../design/tokens/app_spacing_tokens.dart';

/// The term's finalized result per subject under the academic setup (plan item 12): one row per
/// subject with the server's text exactly as sent ("15.5 / 20", "Excellent"), the setup's letter
/// and a pill coloured by its tone (a failing subject is red). Until leadership finalizes the
/// term, [results] is empty and the card says the results are not finalized yet. Nothing here is
/// averaged, rounded or lettered on the device.
///
/// Shared by the student's grades screen and the parent's view of a child's grades.
class SubjectTermResultsCard extends StatelessWidget {
  const SubjectTermResultsCard({required this.results, super.key});

  final List<SetupSubjectTermResult> results;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return AppSectionCard(
      key: const ValueKey('subject-term-results'),
      title: 'grades.subjectResults.title'.tr(),
      icon: Icons.fact_check_outlined,
      accent: AppAccent.indigo,
      child: results.isEmpty
          ? Text(
              'grades.subjectResults.notFinalized'.tr(),
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final result in results) _ResultRow(result: result),
              ],
            ),
    );
  }
}

class _ResultRow extends StatelessWidget {
  const _ResultRow({required this.result});

  final SetupSubjectTermResult result;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final display = result.display;
    final letter = display.separateLabel;
    return Padding(
      key: ValueKey('subject-term-result-${result.subjectId}'),
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.space4),
      child: Row(
        children: [
          Expanded(
            child: Text(
              result.subjectName,
              style: theme.textTheme.bodyMedium,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
            ),
          ),
          if (letter != null) ...[
            Text(
              letter,
              style: theme.textTheme.labelLarge?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(width: AppSpacing.space8),
          ],
          Flexible(child: GradeDisplayPill(display: display)),
        ],
      ),
    );
  }
}
