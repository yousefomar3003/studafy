import 'dart:async';

import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../design/tokens/app_spacing_tokens.dart';
import 'app_lock.dart';
import 'auth_notifier.dart';
import 'auth_state.dart';

/// Covers the signed-in app until the person passes Face ID / fingerprint, when they turned
/// "Unlock with …" on in Sign-in & security ([appLockEnabledProvider]).
///
/// Locks at a cold start with a restored session, and again when the app comes back after being
/// in the background for [relockAfter] or longer. The system prompt opens by itself each time; the
/// lock screen's button opens it again after a cancel. Signing in never locks (the person just
/// proved who they are), and the lock lifts only by unlocking or once no account is signed in: a
/// "Log out" that hands over to another saved account keeps the lock up.
///
/// The app stays built underneath (pointer- and semantics-blocked), so unlocking shows exactly
/// where the person left off. Mount it inside `MaterialApp.builder`, around the router's child.
class AppLockGate extends ConsumerStatefulWidget {
  const AppLockGate({
    required this.child,
    this.relockAfter = const Duration(seconds: 30),
    super.key,
  });

  final Widget child;

  /// Long enough to pick a photo or file, or glance at another app, without being asked again.
  final Duration relockAfter;

  @override
  ConsumerState<AppLockGate> createState() => _AppLockGateState();
}

class _AppLockGateState extends ConsumerState<AppLockGate> {
  late final AppLifecycleListener _lifecycle;
  late bool _locked;
  bool _authenticating = false;
  DateTime? _backgroundedAt;

  bool get _lockApplies =>
      ref.read(appLockEnabledProvider) &&
      ref.read(authStatusProvider) != AuthStatus.unauthenticated;

  @override
  void initState() {
    super.initState();
    _locked = _lockApplies;
    _lifecycle = AppLifecycleListener(onHide: _onHide, onShow: _onShow);
    if (_locked) WidgetsBinding.instance.addPostFrameCallback((_) => _unlock());
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  void _onHide() {
    // The system prompt itself can background the app on some Android phones.
    if (_authenticating) return;
    _backgroundedAt ??= DateTime.now();
  }

  void _onShow() {
    final since = _backgroundedAt;
    _backgroundedAt = null;
    if (since == null || _locked || !_lockApplies) return;
    if (DateTime.now().difference(since) < widget.relockAfter) return;
    setState(() => _locked = true);
    unawaited(_unlock());
  }

  Future<void> _unlock() async {
    if (_authenticating || !mounted) return;
    _authenticating = true;
    try {
      final passed = await ref
          .read(deviceAuthenticatorProvider)
          .authenticate('shell.profile.appLock.unlockReason'.tr());
      if (passed && mounted) setState(() => _locked = false);
    } finally {
      _authenticating = false;
      _backgroundedAt = null;
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.listen<AuthStatus>(authStatusProvider, (_, next) {
      if (next == AuthStatus.unauthenticated && _locked) {
        setState(() => _locked = false);
      }
    });
    ref.listen<bool>(appLockEnabledProvider, (_, enabled) {
      if (!enabled && _locked) setState(() => _locked = false);
    });

    return Stack(
      fit: StackFit.expand,
      children: [
        IgnorePointer(
          ignoring: _locked,
          child: ExcludeSemantics(excluding: _locked, child: widget.child),
        ),
        if (_locked) _LockScreen(onUnlock: _unlock),
      ],
    );
  }
}

class _LockScreen extends ConsumerWidget {
  const _LockScreen({required this.onUnlock});

  final VoidCallback onUnlock;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final kind =
        ref.watch(enrolledBiometricProvider).value ?? BiometricKind.biometrics;
    final method = kind.labelKey.tr();

    return Material(
      key: const Key('appLockScreen'),
      color: colorScheme.surface,
      child: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(AppSpacing.space24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 400),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 72,
                    height: 72,
                    decoration: BoxDecoration(
                      color: colorScheme.primaryContainer,
                      shape: BoxShape.circle,
                    ),
                    child: Icon(
                      kind.icon,
                      size: 36,
                      color: colorScheme.primary,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.space24),
                  Text(
                    'shell.profile.appLock.locked.title'.tr(),
                    style: theme.textTheme.titleLarge,
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: AppSpacing.space8),
                  Text(
                    'shell.profile.appLock.locked.body'.tr(
                      namedArgs: {'method': method},
                    ),
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: colorScheme.onSurfaceVariant,
                    ),
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: AppSpacing.space32),
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton.icon(
                      key: const Key('appLockUnlock'),
                      onPressed: onUnlock,
                      icon: Icon(kind.icon),
                      label: Text(
                        'shell.profile.appLock.title'.tr(
                          namedArgs: {'method': method},
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.space8),
                  TextButton(
                    key: const Key('appLockLogout'),
                    onPressed: () =>
                        ref.read(authNotifierProvider.notifier).logout(),
                    child: Text('shell.profile.appLock.locked.logout'.tr()),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

extension BiometricKindIcon on BiometricKind {
  IconData get icon => switch (this) {
    BiometricKind.faceId => Icons.face_retouching_natural,
    BiometricKind.touchId || BiometricKind.fingerprint => Icons.fingerprint,
    BiometricKind.biometrics => Icons.lock_outline,
  };
}
