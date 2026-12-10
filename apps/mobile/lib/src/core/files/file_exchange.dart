import 'dart:typed_data';
import 'dart:ui' show Rect;

import 'package:file_picker/file_picker.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:share_plus/share_plus.dart';

/// A document the user picked: its name, its size in bytes, and a way to read it. The size comes
/// first so a caller can refuse a file that is too big before reading it into memory.
typedef PickedDocument = ({
  String name,
  int sizeBytes,
  Future<Uint8List> Function() readBytes,
});

/// Moves a document between the app and the rest of the phone: picks one to upload, hands one to
/// the platform share sheet (Excel, WhatsApp, mail, Files…), or saves one where the user chooses.
///
/// A seam rather than direct plugin calls so widget tests can override [fileExchangeProvider].
abstract interface class FileExchange {
  /// Opens the system picker limited to [extensions] (without the dot). Null when the user
  /// cancels, or when the picked file's size cannot be read.
  Future<PickedDocument?> pickDocument({required List<String> extensions});

  /// Opens the platform share sheet with one file. [origin] anchors the popover on iPad.
  Future<void> shareFile({
    required Uint8List bytes,
    required String fileName,
    required String mimeType,
    Rect? origin,
  });

  /// Asks the user where to save the file (Files on iOS, the storage picker on Android) and writes
  /// it there. False when the user cancels.
  Future<bool> saveFile({
    required Uint8List bytes,
    required String fileName,
    required String mimeType,
  });
}

final fileExchangeProvider = Provider<FileExchange>(
  (ref) => const DeviceFileExchange(),
);

/// [FileExchange] backed by `file_picker` (pick and save) and `share_plus` (share sheet).
class DeviceFileExchange implements FileExchange {
  const DeviceFileExchange();

  @override
  Future<PickedDocument?> pickDocument({
    required List<String> extensions,
  }) async {
    final file = await FilePicker.pickFile(
      type: FileType.custom,
      allowedExtensions: extensions,
    );
    if (file == null) return null;
    final size = file.lengthSync() ?? await file.length();
    if (size == null) return null;
    return (name: file.name, sizeBytes: size, readBytes: file.readAsBytes);
  }

  @override
  Future<void> shareFile({
    required Uint8List bytes,
    required String fileName,
    required String mimeType,
    Rect? origin,
  }) async {
    await SharePlus.instance.share(
      ShareParams(
        files: [XFile.fromData(bytes, name: fileName, mimeType: mimeType)],
        fileNameOverrides: [fileName],
        sharePositionOrigin: origin,
      ),
    );
  }

  @override
  Future<bool> saveFile({
    required Uint8List bytes,
    required String fileName,
    required String mimeType,
  }) async {
    final saved = await FilePicker.saveFile(
      fileName: fileName,
      bytes: bytes,
      mimeType: mimeType,
      type: FileType.custom,
      allowedExtensions: [fileName.split('.').last],
    );
    return saved != null;
  }
}
