import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';

import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../domain/exam.dart';
import 'exam_study_reference_chip.dart';

/// One question in the submitted exam's review: right or wrong at a glance, what the student
/// answered against the right answer, why the right answer is right, and the page to re-read.
///
/// Laid out with start/end (never left/right) geometry, so it mirrors under Arabic. Answers are
/// wrapped in Unicode first-strong isolates before they are placed inside a translated sentence:
/// an English answer inside an Arabic label (or the reverse), or one that ends in a number or
/// punctuation, then keeps its own direction instead of reordering the label around it.
class ExamReviewItemCard extends StatelessWidget {
  const ExamReviewItemCard({required this.item, super.key});

  final ExamReviewItem item;

  /// U+2068 FIRST STRONG ISOLATE / U+2069 POP DIRECTIONAL ISOLATE.
  static final String _isolateStart = String.fromCharCode(0x2068);
  static final String _isolateEnd = String.fromCharCode(0x2069);

  static String _isolate(String text) => '$_isolateStart$text$_isolateEnd';

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final statusColor = item.isCorrect ? colorScheme.primary : colorScheme.error;
    final statusLabel = item.isCorrect
        ? 'examMode.report.correct'.tr()
        : 'examMode.report.incorrect'.tr();
    final yourAnswer = item.submittedAnswerText;
    // The key is shown whenever it is worth reading: after a wrong answer, and after a right one
    // that was worded differently (accepted by meaning), so the student sees the expected wording.
    final showCorrectAnswer = !item.isCorrect || item.gradedBy == ExamGradingMethod.ai;
    final explanation = item.explanation;

    return Card(
      margin: const EdgeInsetsDirectional.only(bottom: AppSpacing.space12),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: BorderSide(color: statusColor.withValues(alpha: 0.4)),
      ),
      child: Padding(
        padding: const EdgeInsetsDirectional.all(AppSpacing.space12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(
                  item.isCorrect ? Icons.check_circle : Icons.cancel,
                  color: statusColor,
                  size: 20,
                  semanticLabel: statusLabel,
                ),
                const SizedBox(width: AppSpacing.space8),
                Expanded(
                  child: Text(
                    'examMode.report.questionNumber'.tr(namedArgs: {'number': '${item.order}'}),
                    style: textTheme.labelMedium?.copyWith(color: colorScheme.onSurfaceVariant),
                  ),
                ),
                ExcludeSemantics(
                  child: Text(
                    statusLabel,
                    style: textTheme.labelMedium?.copyWith(
                      color: statusColor,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.space8),
            Text(item.prompt, style: textTheme.bodyLarge),
            const SizedBox(height: AppSpacing.space8),
            _AnswerLine(
              icon: Icons.person_outline,
              color: item.isCorrect ? colorScheme.onSurface : colorScheme.error,
              text: yourAnswer != null
                  ? 'examMode.report.yourAnswer'.tr(namedArgs: {'answer': _isolate(yourAnswer)})
                  : 'examMode.report.notAnswered'.tr(),
            ),
            if (showCorrectAnswer) ...[
              const SizedBox(height: AppSpacing.space4),
              _AnswerLine(
                icon: Icons.check,
                color: colorScheme.primary,
                text: 'examMode.report.correctAnswer'.tr(
                  namedArgs: {'answer': _isolate(item.correctAnswer)},
                ),
              ),
            ],
            if (item.isCorrect && item.gradedBy == ExamGradingMethod.ai) ...[
              const SizedBox(height: AppSpacing.space4),
              Text(
                'examMode.report.acceptedByMeaning'.tr(),
                style: textTheme.bodySmall?.copyWith(color: colorScheme.onSurfaceVariant),
              ),
            ],
            if (explanation != null) ...[
              const SizedBox(height: AppSpacing.space12),
              _Explanation(text: explanation),
            ],
            const SizedBox(height: AppSpacing.space8),
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: ExamStudyReferenceChip(
                materialId: item.citation.materialId,
                materialTitle: item.citation.materialTitle,
                reference: ExamStudyReference(
                  chunkId: item.citation.chunkId,
                  pageNumber: item.citation.pageNumber,
                  sectionTitle: item.citation.sectionTitle,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _AnswerLine extends StatelessWidget {
  const _AnswerLine({required this.icon, required this.color, required this.text});

  final IconData icon;
  final Color color;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsetsDirectional.only(top: 2),
          child: Icon(icon, size: 16, color: color),
        ),
        const SizedBox(width: AppSpacing.space8),
        Expanded(
          child: Text(text, style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: color)),
        ),
      ],
    );
  }
}

class _Explanation extends StatelessWidget {
  const _Explanation({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return Container(
      padding: const EdgeInsetsDirectional.all(AppSpacing.space12),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.lightbulb_outline, size: 18, color: colorScheme.onSurfaceVariant),
          const SizedBox(width: AppSpacing.space8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('examMode.report.explanation'.tr(), style: textTheme.labelMedium),
                const SizedBox(height: AppSpacing.space4),
                Text(text, style: textTheme.bodyMedium),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
