import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../auth/auth_notifier.dart';
import '../di/app_providers.dart';
import '../monitoring/monitoring_providers.dart';
import 'push_service.dart';

/// Background message handler — must be a top-level function.
@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  // Background messages are displayed by the OS automatically when the
  // notification payload is present (which the workers always include).
  // No app-side action needed here — tap handling is wired separately.
}

/// Creates and configures the [PushService] with the current session's auth
/// token and the API base URL. Disposed when the provider container tears down.
///
/// Always a real [FirebasePushService] here — the seam tests use is overriding this whole
/// provider (`pumpStudafyApp`'s `pushServiceProvider.overrideWithValue(FakePushService())`), not a
/// runtime branch on environment, since [FirebasePushService] still needs a real
/// `Firebase.initializeApp()` once its `initialize()` is reached — impossible in a widget test.
final pushServiceProvider = Provider<PushService>((ref) {
  final networkConfig = ref.watch(networkConfigProvider);
  final session = ref.watch(authSessionProvider);

  final service = FirebasePushService(
    apiBaseUrl: networkConfig.apiBaseUrl,
    getToken: () => session.tokenProvider,
    // Failures to get or register this phone's push token happen in the background on a release
    // build, where nobody sees a debug log; without this a phone that never registered just never
    // gets notifications. Read lazily: the reporter is only needed once something fails.
    onError: (error, stack, reason) =>
        ref.read(crashReporterProvider).recordError(error, stack, reason: reason),
  );

  ref.onDispose(service.dispose);
  return service;
});

/// Where push setup stands for this app session.
enum PushSetup {
  /// Not started: the user isn't signed in yet.
  idle,

  /// Initializing, or waiting on the OS permission prompt.
  inProgress,

  /// The OS permission prompt is unanswered. The shell explains what notifications are for and
  /// offers to continue to the prompt ([PushSetupNotifier.requestPermission]).
  needsPermission,

  /// Finished: registered, or permission refused or unavailable.
  done,
}

/// Drives push setup once the user is signed in: registers straight away when permission is
/// already granted. Otherwise, on Android the system notification prompt is shown right away, so a
/// new install asks for notifications as soon as someone signs in; on iOS it holds at
/// [PushSetup.needsPermission] until the user has read the banner's explanation (App Review 5.1.1).
class PushSetupNotifier extends Notifier<PushSetup> {
  @override
  PushSetup build() => PushSetup.idle;

  /// Initialize push and register if permission is already granted. No-op after the first call.
  Future<void> initialize() async {
    if (state != PushSetup.idle) return;
    state = PushSetup.inProgress;
    try {
      final service = ref.read(pushServiceProvider);
      final token = await service.initialize();
      state = token == null && await service.canRequestPermission()
          ? PushSetup.needsPermission
          : PushSetup.done;
    } catch (_) {
      state = PushSetup.done;
    }
    // Android's own dialog ("Allow Studafy to send you notifications?") is the explanation there;
    // waiting for a tap on the banner meant most new installs were never asked at all.
    if (state == PushSetup.needsPermission && defaultTargetPlatform == TargetPlatform.android) {
      await requestPermission();
    }
  }

  /// Someone signed in, or switched account. The first time this run, sets push up as
  /// [initialize] does; after that, registers this device's token for the account now active, which
  /// takes it from the previous one (the API's `claim_device_token`), so notifications follow the
  /// active account.
  Future<void> accountChanged() async {
    if (state != PushSetup.done) return initialize();
    try {
      await ref.read(pushServiceProvider).registerIfAuthenticated();
    } catch (_) {
      // Push is best-effort, as in [initialize].
    }
  }

  /// Show the OS permission prompt, then register if granted.
  Future<void> requestPermission() async {
    if (state != PushSetup.needsPermission) return;
    state = PushSetup.inProgress;
    try {
      await ref.read(pushServiceProvider).requestPermission();
    } catch (_) {
      // Push is best-effort; a failure here leaves the app usable without it.
    } finally {
      state = PushSetup.done;
    }
  }
}

final pushSetupProvider = NotifierProvider<PushSetupNotifier, PushSetup>(PushSetupNotifier.new);
