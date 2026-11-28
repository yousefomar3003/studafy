import 'package:easy_localization/easy_localization.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'core/auth/app_lock_gate.dart';
import 'core/auth/auth_notifier.dart';
import 'core/auth/auth_state.dart';
import 'core/di/app_providers.dart';
import 'core/localization/locale_rebuild_scope.dart';
import 'core/localization/notification_language_sync.dart';
import 'core/monitoring/monitoring_providers.dart';
import 'core/offline/offline_providers.dart';
import 'core/auth/saved_account.dart';
import 'core/push/push_providers.dart';
import 'core/push/push_service.dart';
import 'design/theme/app_theme.dart';
import 'design/widgets/keyboard_dismiss_scope.dart';
import 'features/launch/presentation/launch_gate.dart';
import 'features/shell/application/shell_providers.dart';
import 'core/features/features_providers.dart';

class StudafyApp extends ConsumerStatefulWidget {
  const StudafyApp({super.key});

  @override
  ConsumerState<StudafyApp> createState() => _StudafyAppState();
}

class _StudafyAppState extends ConsumerState<StudafyApp> {
  StreamSubscription<PushTap>? _tapSub;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _subscribeToPushTaps();
    // Deferred to a microtask: `_initPushOnAuth` writes `pushSetupProvider`'s
    // state, and Riverpod disallows modifying a provider from inside a widget life-cycle method
    // (didChangeDependencies included) — "Tried to modify a provider while the widget tree was
    // building." A microtask runs once this frame's build has finished, which is Riverpod's own
    // recommended fix for exactly this shape of mount-time kickoff.
    Future.microtask(_initPushOnAuth);
    // Activates the auth-status listener that keeps the crash reporter's identified user in
    // sync — see `crashReportingUserSyncProvider`. Reading it is idempotent.
    ref.read(crashReportingUserSyncProvider);
    // Opens the offline cache now, so a launch with no active session wipes what a previous
    // account left there (QA-080) instead of waiting for the next screen that uses it.
    ref.read(offlineDatabaseProvider);
  }

  @override
  void dispose() {
    _tapSub?.cancel();
    super.dispose();
  }

  /// Subscribe to notification taps for deep-link navigation.
  void _subscribeToPushTaps() {
    if (_tapSub != null) return;

    final pushService = ref.read(pushServiceProvider);
    _tapSub = pushService.onNotificationTap.listen(_openTap);
  }

  /// Opens a tapped notification. On a phone with several signed-in accounts, a notice for one of
  /// the others first switches to that account (setting the current one aside), then opens it.
  Future<void> _openTap(PushTap tap) async {
    if (!mounted) return;
    final userId = tap.userId;
    final activeUserId = ref.read(authSessionProvider).userId;
    if (userId != null && activeUserId != null && userId != activeUserId) {
      final saved = await ref.read(savedAccountsProvider.notifier).find(userId);
      if (saved != null) {
        final profile = ref.read(accountProfileProvider).value;
        final switched = await ref
            .read(authNotifierProvider.notifier)
            .switchTo(
              userId,
              current: AccountLabel(
                displayName: profile?.displayName,
                schoolName: profile?.school.name,
                memberIds: profile?.memberIds ?? const [],
              ),
            );
        // The account could no longer be opened: the app is on the login screen now.
        if (!switched || !mounted) return;
        // Let the shell rebuild for the newly active account before opening the notice.
        await Future<void>.delayed(Duration.zero);
        if (!mounted) return;
      }
    }
    _router.push(tap.route);
  }

  GoRouter get _router => ref.read(routerProvider);

  /// Initialize push if the session is already authenticated when the app mounts (a restored
  /// session). A sign-in during this run is handled by the listener in [build].
  /// [PushSetupNotifier.initialize] is a no-op after its first call.
  void _initPushOnAuth() {
    // Runs after a microtask hop (see the call site in didChangeDependencies) — the widget can
    // have been disposed by then (a fast navigation away, or a test tearing down immediately).
    if (!mounted) return;
    if (ref.read(authStatusProvider) == AuthStatus.authenticated) {
      ref.read(pushSetupProvider.notifier).initialize();
    }
  }

  /// Save the app's language as the signed-in person's notification language, after this frame
  /// (it calls the API). Repeats are not sent ([NotificationLanguageSync]).
  void _syncNotificationLanguage() {
    final languageCode = context.locale.languageCode;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(
        ref
            .read(notificationLanguageSyncProvider)
            .sync(userId: ref.read(authSessionProvider).userId, languageCode: languageCode),
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    final router = ref.watch(routerProvider);
    // Keeps the paid-feature verdicts current: app resume, entitlement events, reconnects.
    ref.watch(featuresAutoRefreshProvider);
    ref.listen<AuthStatus>(authStatusProvider, (_, next) {
      if (next == AuthStatus.authenticated) {
        ref.read(pushSetupProvider.notifier).accountChanged();
        _syncNotificationLanguage();
      }
    });
    // This rebuilds when the app's language changes: notifications follow it.
    if (ref.read(authStatusProvider) == AuthStatus.authenticated) _syncNotificationLanguage();

    return MaterialApp.router(
      debugShowCheckedModeBanner: false,
      title: 'Studafy',
      theme: AppTheme.light,
      // Always light, whatever the device's appearance setting.
      themeMode: ThemeMode.light,
      routerConfig: router,
      // Setting `locale` to an Arabic value is the entire RTL switch: `WidgetsApp` resolves
      // `Directionality` from the active locale via `GlobalWidgetsLocalizations`, so the tree
      // rebuilds right-to-left with no manual `Directionality` override anywhere below this.
      locale: context.locale,
      supportedLocales: context.supportedLocales,
      localizationsDelegates: context.localizationDelegates,
      builder: (context, child) => KeyboardDismissScope(
        child: LocaleRebuildScope(
          child: LaunchGate(child: AppLockGate(child: child!)),
        ),
      ),
    );
  }
}
