import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../../core/router/route_paths.dart';
import '../../../../design/kit/app_empty_state.dart';
import '../../../../design/kit/app_tone.dart';

/// Shown in place of results, report cards or certificates while the school's financial hold
/// keeps them back (see `isFinancialHoldError`): a calm explanation that points to the school's
/// finance office rather than a "try again" that would never work.
///
/// A parent also gets "View fees", which opens that child's fees ([RoutePaths.parentChildFees]);
/// pass [feesStudentId] only for a parent. A student has no fees screen, so none is offered.
class FinancialHoldNotice extends StatelessWidget {
  const FinancialHoldNotice({
    this.feesStudentId,
    this.compact = false,
    super.key,
  });

  /// The child whose fees "View fees" opens; null hides the button.
  final String? feesStudentId;

  /// One line inside a section, rather than the whole screen's message.
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final studentId = feesStudentId;
    Widget? action;
    if (studentId != null) {
      void open() => context.push(RoutePaths.parentChildFeesFor(studentId));
      final label = Text('academicResults.financialHold.viewFees'.tr());
      action = compact
          ? TextButton(
              key: const Key('financialHoldViewFees'),
              onPressed: open,
              child: label,
            )
          : FilledButton(
              key: const Key('financialHoldViewFees'),
              onPressed: open,
              child: label,
            );
    }
    return AppEmptyState(
      key: const Key('financialHoldNotice'),
      icon: Icons.lock_clock_outlined,
      accent: AppTone.warning.accent,
      compact: compact,
      title: compact ? null : 'academicResults.financialHold.title'.tr(),
      message: 'academicResults.financialHold.message'.tr(),
      action: action,
    );
  }
}
