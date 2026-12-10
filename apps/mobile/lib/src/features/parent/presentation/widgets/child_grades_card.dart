import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';

import '../../../../core/api/generated/models/child_comparison_item.dart';
import '../../../../core/api/generated/models/grade_source.dart';
import '../../../../core/api/generated/models/grade_trend_point.dart';
import '../../../../core/grading/grade_display.dart';
import '../../../../design/kit/kit.dart';
import '../../../../design/tokens/app_radius_tokens.dart';
import '../../../../design/tokens/app_spacing_tokens.dart';
import 'parent_section_card.dart';

/// The selected child's latest term grades.
///
/// Under the academic setup (plan item 12) it shows the server's term result exactly as sent
/// (`grade.display`: "14.958 / 20", "82.5%", "3.25 / 4"), tinted by its tone (a failing result is
/// red), with the setup's letter and "so far" while provisional; before the term is finalized it
/// says so. For the older gradebook (or a server from before plan item 12) it shows the
/// term-average percentage and GPA as stat tiles. Either way, when the trend carries two
/// comparable terms, a pill says how the latest compares with the one before.
class ChildGradesCard extends StatelessWidget {
  const ChildGradesCard({required this.child, super.key});

  final ChildComparisonItem child;

  @override
  Widget build(BuildContext context) {
    final grade = child.grade;
    final display = grade.display;
    if (display != null) return _card(_ResultTile(display: display));

    final average = grade.termAveragePercentage;
    final gpa = grade.termGpa;

    if (average == null && gpa == null) {
      return ParentSectionCard(
        titleKey: 'parent.grades.title',
        icon: Icons.school_outlined,
        accent: AppAccent.blue,
        child: ParentCardMessage(
          messageKey: grade.source == GradeSource.academicSetup
              ? 'gradeDisplay.notFinalized'
              : 'parent.grades.empty',
          icon: Icons.info_outline,
        ),
      );
    }

    final tiles = [
      if (average != null)
        AppStatTile(
          value: '${average.round()}%',
          label: 'parent.grades.termAverage'.tr(),
          icon: Icons.percent,
          accent: AppAccent.blue,
        ),
      if (gpa != null)
        AppStatTile(
          value: gpa.toStringAsFixed(2),
          label: 'parent.grades.gpa'.tr(),
          icon: Icons.star_outline_rounded,
          accent: AppAccent.violet,
        ),
    ];

    return _card(
      Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (var i = 0; i < tiles.length; i++) ...[
            if (i > 0) const SizedBox(width: AppSpacing.space12),
            Expanded(child: tiles[i]),
          ],
        ],
      ),
    );
  }

  Widget _card(Widget headline) => ParentSectionCard(
    titleKey: 'parent.grades.title',
    icon: Icons.school_outlined,
    accent: AppAccent.blue,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        headline,
        if (childGradeTrend(child.gradeTrend) case final trend?) ...[
          const SizedBox(height: AppSpacing.space12),
          AppStatusPill(label: trend.label, tone: trend.tone, icon: trend.icon),
        ],
      ],
    ),
  );
}

/// The term result as the server sent it, on its tone's tint: the text large (left to right in
/// Arabic too), then "Term result", the setup's letter and "so far" while provisional.
class _ResultTile extends StatelessWidget {
  const _ResultTile({required this.display});

  final GradeDisplay display;

  @override
  Widget build(BuildContext context) {
    final tone = display.appTone;
    final colors = (tone == AppTone.neutral ? AppTone.brand : tone).colorsOf(
      context,
    );
    final textTheme = Theme.of(context).textTheme;
    final letter = display.separateLabel;

    return Semantics(
      container: true,
      child: DecoratedBox(
        key: const ValueKey('child-grades-result'),
        decoration: BoxDecoration(
          color: colors.container,
          borderRadius: AppRadius.lgRadius,
        ),
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.space12),
          child: Row(
            children: [
              Icon(Icons.school_outlined, size: 20, color: colors.onContainer),
              const SizedBox(width: AppSpacing.space12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    GradeDisplayText(
                      display: display,
                      style: textTheme.headlineSmall?.copyWith(
                        color: colors.onContainer,
                        fontWeight: FontWeight.w700,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                    Wrap(
                      spacing: AppSpacing.space8,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          'parent.grades.termResult'.tr(),
                          style: textTheme.bodySmall?.copyWith(
                            color: colors.onContainer,
                          ),
                        ),
                        if (letter != null)
                          Text(
                            letter,
                            key: const ValueKey('child-grades-letter'),
                            style: textTheme.labelLarge?.copyWith(
                              color: colors.onContainer,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        if (display.provisional)
                          GradeProvisionalNote(color: colors.onContainer),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// How the latest term compares with the one before, or null when the trend has fewer than two
/// comparable terms.
///
/// When both terms carry the server's display (academic setup), the direction comes from the
/// percentages the server rounded and the wording carries no device-made point count. Otherwise
/// (older gradebook) it is the point change between the two term averages.
({String label, AppTone tone, IconData icon})? childGradeTrend(
  List<GradeTrendPoint> trend,
) {
  final displayed = [for (final point in trend) ?point.display?.percentage];
  if (displayed.length >= 2) {
    final previous = displayed[displayed.length - 2];
    final latest = displayed.last;
    if (latest > previous) {
      return _trendUp('parent.grades.trendUpPlain'.tr());
    }
    if (latest < previous) {
      return _trendDown('parent.grades.trendDownPlain'.tr());
    }
    return _trendFlat();
  }

  final averaged = [
    for (final point in trend)
      if (point.termAveragePercentage != null) point.termAveragePercentage!,
  ];
  if (averaged.length < 2) return null;

  final delta = (averaged.last - averaged[averaged.length - 2]).round();
  if (delta > 0) {
    return _trendUp(
      'parent.grades.trendUp'.tr(namedArgs: {'points': delta.toString()}),
    );
  }
  if (delta < 0) {
    return _trendDown(
      'parent.grades.trendDown'.tr(namedArgs: {'points': (-delta).toString()}),
    );
  }
  return _trendFlat();
}

({String label, AppTone tone, IconData icon}) _trendUp(String label) =>
    (label: label, tone: AppTone.success, icon: Icons.trending_up);

({String label, AppTone tone, IconData icon}) _trendDown(String label) =>
    (label: label, tone: AppTone.danger, icon: Icons.trending_down);

({String label, AppTone tone, IconData icon}) _trendFlat() => (
  label: 'parent.grades.trendFlat'.tr(),
  tone: AppTone.neutral,
  icon: Icons.trending_flat,
);
