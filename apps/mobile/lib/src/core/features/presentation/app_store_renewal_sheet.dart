import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../design/tokens/app_radius_tokens.dart';
import '../../../design/tokens/app_spacing_tokens.dart';

/// Whether the person has accepted that they must turn App Store renewal off themselves, for one
/// feature's personal subscription. Keyed by that subscription's end date, so a later subscription
/// asks again. Not a secret: plain SharedPreferences, wiped with the app (and then asked again).
abstract final class AppStoreRenewalAck {
  static String _key(String featureKey, DateTime? endsAt) =>
      'features.appStoreRenewalAck.$featureKey.'
      '${endsAt?.toUtc().toIso8601String() ?? 'none'}';

  static Future<bool> isAccepted(String featureKey, DateTime? endsAt) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      return prefs.getBool(_key(featureKey, endsAt)) ?? false;
    } on Object {
      return false;
    }
  }

  static Future<void> accept(String featureKey, DateTime? endsAt) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_key(featureKey, endsAt), true);
    } on Object {
      // Kept in memory by the banner for this run; a relaunch only asks once more.
    }
  }
}

/// The App Store renewal the person must turn off themselves (Apple doesn't let Studafy): why, the
/// steps in Settings, and a checkbox they tick before Accept. Resolves true when accepted, null
/// when dismissed (the banner then keeps saying "action needed").
Future<bool?> showAppStoreRenewalSheet(
  BuildContext context, {
  required DateTime? endsAt,
}) {
  return showModalBottomSheet<bool>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (_) => AppStoreRenewalSheet(endsAt: endsAt),
  );
}

class AppStoreRenewalSheet extends StatefulWidget {
  const AppStoreRenewalSheet({super.key, required this.endsAt});

  final DateTime? endsAt;

  @override
  State<AppStoreRenewalSheet> createState() => _AppStoreRenewalSheetState();
}

class _AppStoreRenewalSheetState extends State<AppStoreRenewalSheet> {
  bool _understood = false;

  static const _steps = [
    'features.covered.appStoreSheet.step1',
    'features.covered.appStoreSheet.step2',
    'features.covered.appStoreSheet.step3',
    'features.covered.appStoreSheet.step4',
    'features.covered.appStoreSheet.step5',
  ];

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final textTheme = theme.textTheme;
    final endsAt = widget.endsAt;
    final body = endsAt != null
        ? 'features.covered.appStoreSheet.body'.tr(
            namedArgs: {
              'date': DateFormat.yMMMd(
                context.locale.toString(),
              ).format(endsAt.toLocal()),
            },
          )
        : 'features.covered.appStoreSheet.bodyNoDate'.tr();

    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(
          AppSpacing.space24,
          0,
          AppSpacing.space24,
          AppSpacing.space24,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: CircleAvatar(
                radius: 28,
                backgroundColor: colorScheme.primaryContainer,
                child: Icon(
                  Icons.event_repeat,
                  size: 28,
                  color: colorScheme.onPrimaryContainer,
                ),
              ),
            ),
            const SizedBox(height: AppSpacing.space16),
            Text(
              'features.covered.appStoreSheet.title'.tr(),
              textAlign: TextAlign.center,
              style: textTheme.titleLarge,
            ),
            const SizedBox(height: AppSpacing.space8),
            Text(
              body,
              textAlign: TextAlign.center,
              style: textTheme.bodyMedium?.copyWith(
                color: colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: AppSpacing.space20),
            Container(
              padding: const EdgeInsets.all(AppSpacing.space16),
              decoration: BoxDecoration(
                color: colorScheme.surfaceContainerHighest,
                borderRadius: AppRadius.lgRadius,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (var i = 0; i < _steps.length; i++) ...[
                    if (i > 0) const SizedBox(height: AppSpacing.space12),
                    _Step(number: i + 1, text: _steps[i].tr()),
                  ],
                ],
              ),
            ),
            const SizedBox(height: AppSpacing.space12),
            CheckboxListTile(
              key: const Key('appStoreRenewalUnderstood'),
              value: _understood,
              onChanged: (value) =>
                  setState(() => _understood = value ?? false),
              controlAffinity: ListTileControlAffinity.leading,
              contentPadding: EdgeInsets.zero,
              title: Text(
                'features.covered.appStoreSheet.confirm'.tr(),
                style: textTheme.bodyMedium,
              ),
            ),
            const SizedBox(height: AppSpacing.space8),
            FilledButton(
              key: const Key('appStoreRenewalAccept'),
              onPressed: _understood
                  ? () => Navigator.of(context).pop(true)
                  : null,
              child: Text('features.covered.appStoreSheet.accept'.tr()),
            ),
          ],
        ),
      ),
    );
  }
}

class _Step extends StatelessWidget {
  const _Step({required this.number, required this.text});

  final int number;
  final String text;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CircleAvatar(
          radius: 12,
          backgroundColor: colorScheme.primary,
          child: Text(
            '$number',
            style: textTheme.labelMedium?.copyWith(
              color: colorScheme.onPrimary,
            ),
          ),
        ),
        const SizedBox(width: AppSpacing.space12),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text(text, style: textTheme.bodyMedium),
          ),
        ),
      ],
    );
  }
}
