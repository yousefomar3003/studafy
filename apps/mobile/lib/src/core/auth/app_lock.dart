import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:local_auth/local_auth.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// The biometric this device has set up, which names the lock in the UI ("Unlock with Face ID").
enum BiometricKind {
  faceId,
  touchId,
  fingerprint,

  /// Android's "strong"/"weak" classes say only that some biometric is enrolled, not which.
  biometrics;

  String get labelKey => 'shell.profile.appLock.methods.$name';
}

/// The device's own Face ID / fingerprint / passcode check. A seam so tests can fake it.
abstract interface class DeviceAuthenticator {
  /// The biometric enrolled on this device, or null when none is (no hardware, or not set up).
  Future<BiometricKind?> enrolledBiometric();

  /// Shows the system prompt; true when the person passed it. The prompt falls back to the
  /// device passcode, so someone whose face or finger stops being recognised is never locked out.
  Future<bool> authenticate(String reason);
}

class LocalDeviceAuthenticator implements DeviceAuthenticator {
  LocalDeviceAuthenticator([LocalAuthentication? auth])
    : _auth = auth ?? LocalAuthentication();

  final LocalAuthentication _auth;

  @override
  Future<BiometricKind?> enrolledBiometric() async {
    try {
      if (!await _auth.isDeviceSupported()) return null;
      final types = await _auth.getAvailableBiometrics();
      if (types.isEmpty) return null;
      final ios = defaultTargetPlatform == TargetPlatform.iOS;
      if (types.contains(BiometricType.face)) {
        return ios ? BiometricKind.faceId : BiometricKind.biometrics;
      }
      if (types.contains(BiometricType.fingerprint)) {
        return ios ? BiometricKind.touchId : BiometricKind.fingerprint;
      }
      return BiometricKind.biometrics;
    } on Exception {
      return null;
    }
  }

  @override
  Future<bool> authenticate(String reason) async {
    try {
      return await _auth.authenticate(
        localizedReason: reason,
        persistAcrossBackgrounding: true,
      );
    } on LocalAuthException {
      // Cancelled, locked out, no passcode set… The lock screen offers to try again or log out.
      return false;
    }
  }
}

final deviceAuthenticatorProvider = Provider<DeviceAuthenticator>(
  (ref) => LocalDeviceAuthenticator(),
);

final enrolledBiometricProvider = FutureProvider.autoDispose<BiometricKind?>(
  (ref) => ref.watch(deviceAuthenticatorProvider).enrolledBiometric(),
);

/// Plain SharedPreferences flag: a preference, not a secret. It is wiped with the app, exactly
/// like the session it guards (`SecureTokenStore.discardIfReinstalled`).
const _keyAppLock = 'security.app_lock_enabled';

Future<bool> readAppLockEnabled() async {
  final prefs = await SharedPreferences.getInstance();
  return prefs.getBool(_keyAppLock) ?? false;
}

/// Overridden in `bootstrapApp` with [readAppLockEnabled], so the very first frame of a cold start
/// is already behind the lock. Off by default, so widget tests that pump the app are unaffected.
final appLockInitialProvider = Provider<bool>((ref) => false);

/// "Unlock with Face ID / fingerprint" in Sign-in & security: when on, [AppLockGate] asks for it
/// every time the app is opened on this phone while signed in.
class AppLockEnabled extends Notifier<bool> {
  @override
  bool build() => ref.watch(appLockInitialProvider);

  Future<void> set(bool enabled) async {
    state = enabled;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_keyAppLock, enabled);
  }
}

final appLockEnabledProvider = NotifierProvider<AppLockEnabled, bool>(
  AppLockEnabled.new,
);
