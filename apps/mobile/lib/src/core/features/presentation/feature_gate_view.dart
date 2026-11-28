import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../design/theme/app_semantic_colors.dart';
import '../../../design/tokens/app_radius_tokens.dart';
import '../../../design/tokens/app_spacing_tokens.dart';
import '../feature_gate.dart';
import '../features_providers.dart';
import 'app_store_renewal_sheet.dart';

/// Gates a paid screen on one feature (`docs/billing/feature-licensing.md`, session 6): the screen
/// itself when the person is covered, otherwise the notice for why not -- ask the school for a seat,
/// the school is inactive, Studafy paused it, or [whenPurchasable] (the existing store paywall).
/// A screen with no paywall of its own passes none and gets a plain "not included" notice.
///
/// While the feature list loads, a spinner; if it cannot load, the screen anyway -- the API refuses
/// what the person does not hold, so a failed read never locks out someone who has access.
class FeatureGate extends ConsumerWidget {
  const FeatureGate({
    super.key,
    required this.featureKey,
    required this.child,
    this.whenPurchasable,
  });

  final String featureKey;
  final Widget child;
  final WidgetBuilder? whenPurchasable;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final gate = ref.watch(featureGateProvider(featureKey));
    return gate.when(
      loading: () =>
          const Scaffold(body: Center(child: CircularProgressIndicator())),
      error: (_, _) => child,
      data: (state) => switch (state) {
        FeatureCovered() => child,
        FeaturePurchasable() when whenPurchasable != null => Scaffold(
          appBar: AppBar(),
          body: whenPurchasable!(context),
        ),
        _ => Scaffold(
          appBar: AppBar(),
          body: ListView(
            padding: const EdgeInsets.all(AppSpacing.space16),
            children: [FeatureGateNotice(state: state)],
          ),
        ),
      },
    );
  }
}

/// The card for a feature the person cannot use right now. Never a purchase control: buying lives
/// in the store module's own card, which a screen shows only for [FeaturePurchasable].
class FeatureGateNotice extends StatelessWidget {
  const FeatureGateNotice({super.key, required this.state});

  final FeatureGateState state;

  @override
  Widget build(BuildContext context) {
    final (icon, title, body) = switch (state) {
      FeatureAskSchool(:final schoolName, awaitingPayment: true) => (
        Icons.hourglass_top_outlined,
        'features.askSchool.awaitingPaymentTitle'.tr(),
        'features.askSchool.awaitingPayment'.tr(
          namedArgs: {'school': schoolName},
        ),
      ),
      FeatureAskSchool(:final schoolName, :final hasSeat) => (
        Icons.school_outlined,
        'features.askSchool.title'.tr(),
        (hasSeat
                ? 'features.askSchool.bodyOtherTier'
                : 'features.askSchool.body')
            .tr(namedArgs: {'school': schoolName}),
      ),
      FeatureSchoolInactive() => (
        Icons.domain_disabled_outlined,
        'features.schoolInactive.title'.tr(),
        'features.schoolInactive.body'.tr(),
      ),
      FeatureUnavailable() => (
        Icons.pause_circle_outline,
        'features.unavailable.title'.tr(),
        'features.unavailable.body'.tr(),
      ),
      FeaturePurchasable(:final expiredOn) => (
        Icons.lock_outline,
        'features.notIncluded.title'.tr(),
        expiredOn != null
            ? 'features.notIncluded.expired'.tr(
                namedArgs: {
                  'date': DateFormat.yMMMd(
                    context.locale.toString(),
                  ).format(expiredOn),
                },
              )
            : 'features.notIncluded.body'.tr(),
      ),
      FeatureCovered() => (Icons.check_circle_outline, '', ''),
    };
    return _NoticeCard(icon: icon, title: title, body: body);
  }
}

/// What a covered feature's screen says about who provides it and how much is left: "Provided by
/// (the school)", the personal subscription that will not renew, and this month's usage or the
/// limit reached. Nothing for a personally covered feature with nothing to count.
///
/// Where the App Store must be told by the person themselves (Studafy cannot stop it), an
/// "action needed" row opens [showAppStoreRenewalSheet] -- once by itself per app run until they
/// tick the checkbox and accept; after that the row only confirms it and reopens the steps.
class FeatureCoverageBanner extends ConsumerStatefulWidget {
  const FeatureCoverageBanner({
    super.key,
    required this.featureKey,
    this.unitKey,
  });

  final String featureKey;

  /// The translation key of the feature's unit (`features.units.messages`...), for usage lines.
  final String? unitKey;

  @override
  ConsumerState<FeatureCoverageBanner> createState() =>
      _FeatureCoverageBannerState();
}

class _FeatureCoverageBannerState extends ConsumerState<FeatureCoverageBanner> {
  /// Sheets already opened by themselves this run, so switching tabs does not reopen one.
  static final _promptedThisRun = <String>{};

  /// The subscription end the acceptance was read for, and whether it was accepted.
  bool _ackRead = false;
  DateTime? _ackFor;
  bool? _accepted;
  bool _sheetOpen = false;

  String get _promptKey => '${widget.featureKey}.${_ackFor ?? 'none'}';

  Future<void> _loadAck(DateTime? endsAt) async {
    final accepted = await AppStoreRenewalAck.isAccepted(
      widget.featureKey,
      endsAt,
    );
    if (!mounted || _ackFor != endsAt) return;
    setState(() => _accepted = accepted);
    if (!accepted && _promptedThisRun.add(_promptKey)) _openSheet();
  }

  Future<void> _openSheet() async {
    if (_sheetOpen) return;
    _sheetOpen = true;
    final endsAt = _ackFor;
    final accepted = await showAppStoreRenewalSheet(context, endsAt: endsAt);
    _sheetOpen = false;
    if (accepted != true) return;
    await AppStoreRenewalAck.accept(widget.featureKey, endsAt);
    if (mounted && _ackFor == endsAt) setState(() => _accepted = true);
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(featureGateProvider(widget.featureKey)).value;
    if (state is! FeatureCovered) return const SizedBox.shrink();

    final endsAt = state.personalEndsAt;
    if (state.mustTurnOffAppStoreRenewal && (!_ackRead || _ackFor != endsAt)) {
      _ackRead = true;
      _ackFor = endsAt;
      _accepted = null;
      WidgetsBinding.instance.addPostFrameCallback((_) => _loadAck(endsAt));
    }

    final date = DateFormat.yMMMd(context.locale.toString());
    final unitKey = widget.unitKey;
    final bySchool =
        state.coverage == FeatureCoverage.school ||
        state.coverage == FeatureCoverage.both;
    final details = <String>[
      if (state.coverage == FeatureCoverage.both)
        state.personalEndsAt != null
            ? 'features.covered.bothRenewal'.tr(
                namedArgs: {
                  'date': date.format(state.personalEndsAt!.toLocal()),
                },
              )
            : 'features.covered.bothRenewalNoDate'.tr(),
      if (state.limitReached)
        'features.limit.reached'.tr(
          namedArgs: {'date': date.format(state.resetsOn)},
        )
      else if (state.limit != null && unitKey != null)
        'features.limit.usage'.tr(
          namedArgs: {
            'used': '${state.used}',
            'limit': '${state.limit}',
            'unit': unitKey.tr(),
          },
        ),
    ];
    if (!bySchool && details.isEmpty) return const SizedBox.shrink();

    final String? title = state.limitReached
        ? 'features.limit.title'.tr()
        : bySchool
        ? 'features.covered.bySchool'.tr(
            namedArgs: {'school': state.schoolName},
          )
        : null;
    if (state.limitReached && bySchool) {
      details.insert(
        0,
        'features.covered.bySchool'.tr(namedArgs: {'school': state.schoolName}),
      );
    }

    return _NoticeCard(
      icon: state.limitReached
          ? Icons.hourglass_bottom
          : Icons.verified_outlined,
      title: title,
      body: details.join('\n'),
      footer: state.mustTurnOffAppStoreRenewal
          ? _RenewalActionRow(accepted: _accepted ?? false, onTap: _openSheet)
          : null,
    );
  }
}

/// "Action needed: turn off App Store renewal" until accepted, then a quiet confirmation; both
/// open the steps.
class _RenewalActionRow extends StatelessWidget {
  const _RenewalActionRow({required this.accepted, required this.onTap});

  final bool accepted;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final semantic = theme.extension<AppSemanticColors>();
    final background = accepted
        ? colorScheme.surface
        : semantic?.warningContainer ?? colorScheme.tertiaryContainer;
    final foreground = accepted
        ? colorScheme.onSurfaceVariant
        : semantic?.onWarningContainer ?? colorScheme.onTertiaryContainer;
    return Material(
      color: background,
      borderRadius: AppRadius.mdRadius,
      child: InkWell(
        key: const Key('appStoreRenewalAction'),
        borderRadius: AppRadius.mdRadius,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: AppSpacing.space12,
            vertical: AppSpacing.space12,
          ),
          child: Row(
            children: [
              Icon(
                accepted ? Icons.check_circle_outline : Icons.error_outline,
                size: 20,
                color: foreground,
              ),
              const SizedBox(width: AppSpacing.space8),
              Expanded(
                child: Text(
                  accepted
                      ? 'features.covered.appStoreAccepted'.tr()
                      : 'features.covered.appStoreActionNeeded'.tr(),
                  style: theme.textTheme.labelLarge?.copyWith(
                    color: foreground,
                  ),
                ),
              ),
              Icon(Icons.chevron_right, size: 20, color: foreground),
            ],
          ),
        ),
      ),
    );
  }
}

class _NoticeCard extends StatelessWidget {
  const _NoticeCard({
    required this.icon,
    required this.body,
    this.title,
    this.footer,
  });

  final IconData icon;
  final String? title;
  final String body;
  final Widget? footer;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final hasTitle = title != null && title!.isNotEmpty;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(AppSpacing.space16),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerHighest,
        borderRadius: AppRadius.lgRadius,
        border: Border.all(color: colorScheme.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              CircleAvatar(
                radius: 18,
                backgroundColor: colorScheme.primaryContainer,
                child: Icon(
                  icon,
                  size: 20,
                  color: colorScheme.onPrimaryContainer,
                ),
              ),
              const SizedBox(width: AppSpacing.space12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (hasTitle) ...[
                      Text(title!, style: textTheme.titleSmall),
                      if (body.isNotEmpty)
                        const SizedBox(height: AppSpacing.space4),
                    ],
                    if (body.isNotEmpty)
                      Text(
                        body,
                        style: hasTitle
                            ? textTheme.bodySmall?.copyWith(
                                color: colorScheme.onSurfaceVariant,
                              )
                            : textTheme.bodyMedium,
                      ),
                  ],
                ),
              ),
            ],
          ),
          if (footer != null) ...[
            const SizedBox(height: AppSpacing.space12),
            footer!,
          ],
        ],
      ),
    );
  }
}
