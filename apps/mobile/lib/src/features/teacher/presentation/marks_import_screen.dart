import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_exception.dart';
import '../../../core/files/file_exchange.dart';
import '../../../design/tokens/app_spacing_tokens.dart';
import '../application/mark_sheet_providers.dart';
import '../domain/marks_import.dart';
import 'widgets/mark_sheet_common.dart';

/// The biggest workbook the app uploads. The API takes about 2 MB of workbook (2.8 MB of base64),
/// so a bigger file is refused on the phone before it is read or sent.
const marksImportMaxBytes = 2 * 1024 * 1024;

const _xlsxMimeType =
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/// Import marks from Excel for one section + subject, one period at a time: get the template (share
/// it to Excel or WhatsApp, or save it), upload the filled-in .xlsx, check every change and every
/// problem, then confirm. The confirm saves exactly as typing the marks would, and returns the
/// refreshed sheet, which replaces [markSheetProvider]'s state; the route pops with the number of
/// marks saved.
///
/// Pushed from [MarkSheetScreen] only while the period is editable.
class MarksImportScreen extends ConsumerStatefulWidget {
  const MarksImportScreen({
    required this.sheetKey,
    required this.termId,
    required this.periodLabel,
    super.key,
  });

  final MarkSheetKey sheetKey;

  /// The period the template lists; null is the annual period (every assessment of the subject).
  final String? termId;
  final String periodLabel;

  @override
  ConsumerState<MarksImportScreen> createState() => _MarksImportScreenState();
}

class _MarksImportScreenState extends ConsumerState<MarksImportScreen> {
  MarksImportTemplate? _template;
  bool _templateBusy = false;

  /// Upload progress from 0 to 1 while a file is being sent; null otherwise.
  double? _uploadProgress;
  String? _uploadName;

  /// Why the last template download or upload failed, already in the app's language.
  String? _error;
  MarksImport? _preview;
  bool _confirming = false;

  MarkSheetKey get _key => widget.sheetKey;

  @override
  Widget build(BuildContext context) {
    final preview = _preview;
    return Scaffold(
      appBar: AppBar(
        title: Text(
          preview == null
              ? 'teacher.marks.import.title'.tr()
              : 'teacher.marks.import.preview.title'.tr(),
        ),
      ),
      body: preview == null ? _buildStart(context) : _buildPreview(preview),
      bottomNavigationBar: preview == null ? null : _buildActions(preview),
    );
  }

  // -------------------------------------------------------------------------
  // Steps 1-3: template, fill in, upload
  // -------------------------------------------------------------------------

  Widget _buildStart(BuildContext context) {
    final theme = Theme.of(context);
    final uploading = _uploadProgress != null;
    return ListView(
      padding: const EdgeInsets.all(AppSpacing.space16),
      children: [
        Text('teacher.marks.import.intro'.tr()),
        const SizedBox(height: AppSpacing.space16),
        _StepCard(
          title: 'teacher.marks.import.step1Title'.tr(),
          body: 'teacher.marks.import.step1Body'.tr(
            namedArgs: {'period': widget.periodLabel},
          ),
          children: [
            Wrap(
              spacing: AppSpacing.space8,
              runSpacing: AppSpacing.space8,
              children: [
                Builder(
                  builder: (buttonContext) => FilledButton.tonalIcon(
                    onPressed: _templateBusy || uploading
                        ? null
                        : () => _shareTemplate(_originOf(buttonContext)),
                    icon: const Icon(Icons.share_outlined),
                    label: Text('teacher.marks.import.share'.tr()),
                  ),
                ),
                OutlinedButton.icon(
                  onPressed: _templateBusy || uploading ? null : _saveTemplate,
                  icon: const Icon(Icons.download_outlined),
                  label: Text('teacher.marks.import.save'.tr()),
                ),
              ],
            ),
            if (_templateBusy) ...[
              const SizedBox(height: AppSpacing.space8),
              const LinearProgressIndicator(),
            ],
          ],
        ),
        const SizedBox(height: AppSpacing.space12),
        _StepCard(
          title: 'teacher.marks.import.step2Title'.tr(),
          body: 'teacher.marks.import.step2Body'.tr(),
        ),
        const SizedBox(height: AppSpacing.space12),
        _StepCard(
          title: 'teacher.marks.import.step3Title'.tr(),
          body: 'teacher.marks.import.step3Body'.tr(),
          children: [
            FilledButton.icon(
              onPressed: uploading || _templateBusy ? null : _pickAndUpload,
              icon: const Icon(Icons.upload_file_outlined),
              label: Text('teacher.marks.import.choose'.tr()),
            ),
            if (uploading) ...[
              const SizedBox(height: AppSpacing.space12),
              Text(
                'teacher.marks.import.uploading'.tr(
                  namedArgs: {'name': _isolate(_uploadName ?? '')},
                ),
                style: theme.textTheme.bodySmall,
              ),
              const SizedBox(height: AppSpacing.space4),
              LinearProgressIndicator(
                // Indeterminate once the bytes are sent and the server is reading the file.
                value: _uploadProgress! > 0 && _uploadProgress! < 1
                    ? _uploadProgress
                    : null,
              ),
            ],
          ],
        ),
        if (_error != null) ...[
          const SizedBox(height: AppSpacing.space12),
          _Notice(message: _error!, isError: true),
        ],
      ],
    );
  }

  static Rect? _originOf(BuildContext context) {
    final box = context.findRenderObject();
    if (box is! RenderBox || !box.hasSize) return null;
    return box.localToGlobal(Offset.zero) & box.size;
  }

  Future<MarksImportTemplate?> _loadTemplate() async {
    if (_template != null) return _template;
    setState(() {
      _templateBusy = true;
      _error = null;
    });
    try {
      final template = await ref
          .read(markSheetClientProvider)
          .downloadMarksImportTemplate(
            _key.sectionId,
            _key.subjectId,
            termId: widget.termId,
            lang: context.locale.languageCode == 'ar' ? 'ar' : 'en',
          );
      return _template = template;
    } on DioException catch (error) {
      if (mounted) {
        setState(
          () => _error = error.response == null
              ? 'teacher.marks.import.templateError'.tr()
              : marksImportErrorMessage(error),
        );
      }
      return null;
    } finally {
      if (mounted) setState(() => _templateBusy = false);
    }
  }

  Future<void> _shareTemplate(Rect? origin) async {
    final template = await _loadTemplate();
    if (template == null || !mounted) return;
    try {
      await ref
          .read(fileExchangeProvider)
          .shareFile(
            bytes: template.bytes,
            fileName: template.fileName,
            mimeType: _xlsxMimeType,
            origin: origin,
          );
    } on Exception {
      _snack('teacher.marks.errors.generic'.tr());
    }
  }

  Future<void> _saveTemplate() async {
    final template = await _loadTemplate();
    if (template == null || !mounted) return;
    try {
      final saved = await ref
          .read(fileExchangeProvider)
          .saveFile(
            bytes: template.bytes,
            fileName: template.fileName,
            mimeType: _xlsxMimeType,
          );
      if (saved) _snack('teacher.marks.import.templateSaved'.tr());
    } on Exception {
      _snack('teacher.marks.errors.generic'.tr());
    }
  }

  Future<void> _pickAndUpload() async {
    final picked = await ref
        .read(fileExchangeProvider)
        .pickDocument(extensions: const ['xlsx']);
    if (picked == null || !mounted) return;

    // Some pickers ignore the extension filter (a "Recent" list, a cloud provider).
    if (!picked.name.toLowerCase().endsWith('.xlsx')) {
      setState(() => _error = 'teacher.marks.import.notXlsx'.tr());
      return;
    }
    if (picked.sizeBytes > marksImportMaxBytes) {
      setState(() => _error = 'teacher.marks.import.tooLargeLocal'.tr());
      return;
    }

    setState(() {
      _error = null;
      _preview = null;
      _uploadName = picked.name;
      _uploadProgress = 0;
    });

    final Uint8List bytes;
    try {
      bytes = await picked.readBytes();
    } on Exception {
      _uploadFailed('teacher.marks.import.readError'.tr());
      return;
    }
    if (bytes.length > marksImportMaxBytes) {
      _uploadFailed('teacher.marks.import.tooLargeLocal'.tr());
      return;
    }

    try {
      final preview = await ref
          .read(markSheetClientProvider)
          .uploadMarksImport(
            _key.sectionId,
            _key.subjectId,
            fileName: picked.name,
            bytes: bytes,
            onSendProgress: (sent, total) {
              if (!mounted || total <= 0 || _uploadProgress == null) return;
              setState(() => _uploadProgress = sent / total);
            },
          );
      if (!mounted) return;
      setState(() {
        _uploadProgress = null;
        _preview = preview;
      });
    } on DioException catch (error) {
      _uploadFailed(marksImportErrorMessage(error));
    }
  }

  void _uploadFailed(String message) {
    if (!mounted) return;
    setState(() {
      _uploadProgress = null;
      _error = message;
    });
  }

  // -------------------------------------------------------------------------
  // Preview + confirm
  // -------------------------------------------------------------------------

  Widget _buildPreview(MarksImport preview) {
    final languageCode = context.locale.languageCode;
    final counts = preview.counts;

    final String? notice;
    var noticeIsError = false;
    if (preview.isConfirmed) {
      notice = 'teacher.marks.import.preview.confirmed'.tr();
    } else if (counts.errors > 0) {
      notice = 'teacher.marks.import.preview.issuesHint'.tr();
      noticeIsError = true;
    } else if (counts.changes == 0) {
      notice = 'teacher.marks.import.preview.nothingToSave'.tr();
    } else if (!preview.canConfirm) {
      notice = 'teacher.marks.import.preview.expired'.tr();
      noticeIsError = true;
    } else {
      notice = null;
    }

    return ListView(
      padding: const EdgeInsets.all(AppSpacing.space16),
      children: [
        Text(
          'teacher.marks.import.preview.file'.tr(
            namedArgs: {'name': _isolate(preview.fileName)},
          ),
          style: Theme.of(context).textTheme.bodySmall,
        ),
        const SizedBox(height: AppSpacing.space8),
        _CountsCard(counts: counts),
        if (notice != null) ...[
          const SizedBox(height: AppSpacing.space12),
          _Notice(message: notice, isError: noticeIsError),
        ],
        if (preview.issues.isNotEmpty) ...[
          const SizedBox(height: AppSpacing.space16),
          _Header(
            'teacher.marks.import.preview.issuesTitle'.tr(
              namedArgs: {'count': '${preview.issues.length}'},
            ),
          ),
          for (final issue in preview.issues)
            _IssueTile(issue: issue, languageCode: languageCode),
        ],
        if (preview.students.isNotEmpty) ...[
          const SizedBox(height: AppSpacing.space16),
          _Header(
            'teacher.marks.import.preview.changesTitle'.tr(
              namedArgs: {'count': '${counts.changes}'},
            ),
          ),
          for (final student in preview.students)
            _StudentChangesCard(student: student, preview: preview),
        ],
      ],
    );
  }

  Widget _buildActions(MarksImport preview) {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(
          AppSpacing.space16,
          AppSpacing.space8,
          AppSpacing.space16,
          AppSpacing.space8,
        ),
        child: Row(
          children: [
            Expanded(
              child: OutlinedButton(
                onPressed: _confirming ? null : _uploadAgain,
                child: Text('teacher.marks.import.preview.uploadAgain'.tr()),
              ),
            ),
            const SizedBox(width: AppSpacing.space12),
            Expanded(
              child: FilledButton(
                onPressed: preview.canConfirm && !_confirming
                    ? () => _confirm(preview)
                    : null,
                child: _confirming
                    ? const SizedBox.square(
                        dimension: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Text('teacher.marks.import.preview.confirm'.tr()),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Back to the start, then straight into the file picker.
  Future<void> _uploadAgain() async {
    setState(() {
      _preview = null;
      _error = null;
    });
    await _pickAndUpload();
  }

  Future<void> _confirm(MarksImport preview) async {
    setState(() => _confirming = true);
    final client = ref.read(markSheetClientProvider);
    try {
      final result = await client.confirmMarksImport(
        _key.sectionId,
        _key.subjectId,
        preview.id,
      );
      ref.read(markSheetProvider(_key).notifier).replace(result.sheet);
      if (!mounted) return;
      Navigator.of(context).pop(result.saved);
    } on DioException catch (error) {
      if (!mounted) return;
      setState(() => _confirming = false);
      final code = markErrorCode(error);
      if (code == 'MARKS_IMPORT_STALE' ||
          code == 'MARKS_IMPORT_EXPIRED' ||
          code == 'RESOURCE_NOT_FOUND') {
        await _offerUploadAgain(marksImportErrorMessage(error));
      } else if (code == 'MARKS_IMPORT_HAS_ERRORS') {
        _snack(marksImportErrorMessage(error));
        await _refreshPreview(preview.id);
      } else {
        _snack(marksImportErrorMessage(error));
      }
    }
  }

  Future<void> _refreshPreview(String importId) async {
    try {
      final fresh = await ref
          .read(markSheetClientProvider)
          .getMarksImport(_key.sectionId, _key.subjectId, importId);
      if (mounted) setState(() => _preview = fresh);
    } on DioException {
      // Keep the preview on screen; the snack bar already said why confirm failed.
    }
  }

  Future<void> _offerUploadAgain(String message) async {
    final again = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text('teacher.marks.import.errors.uploadAgainTitle'.tr()),
        content: Text(message),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(
              MaterialLocalizations.of(dialogContext).cancelButtonLabel,
            ),
          ),
          FilledButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text('teacher.marks.import.errors.uploadAgain'.tr()),
          ),
        ],
      ),
    );
    if (!mounted) return;
    if (again == true) {
      await _uploadAgain();
    } else {
      // The preview can no longer be saved: drop it, so the only way on is a fresh upload.
      setState(() {
        _preview = null;
        _error = message;
      });
    }
  }

  void _snack(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..clearSnackBars()
      ..showSnackBar(SnackBar(content: Text(message)));
  }
}

/// Friendly en/ar text for every failure of the import flow: its own problem codes first, then the
/// same 403/404/409 as saving marks ([markErrorMessage]).
String marksImportErrorMessage(Object error) {
  if (error is DioException && error.response == null) {
    return 'teacher.marks.import.errors.network'.tr();
  }
  final apiError = error is DioException ? error.apiError : null;
  final key = switch (apiError?.code) {
    'MARKS_IMPORT_INVALID_FILE' => 'invalidFile',
    'MARKS_IMPORT_WRONG_TEMPLATE' => 'wrongTemplate',
    'MARKS_IMPORT_TEMPLATE_OUTDATED' => 'templateOutdated',
    'MARKS_IMPORT_HAS_ERRORS' => 'hasErrors',
    'MARKS_IMPORT_STALE' => 'stale',
    'MARKS_IMPORT_EXPIRED' => 'expired',
    'IMPORT_FILE_TOO_LARGE' => 'tooLarge',
    'RESOURCE_NOT_FOUND' => 'notFound',
    // A proxy's 413 carries no problem body.
    null when apiError?.status == 413 => 'tooLarge',
    _ => null,
  };
  return key == null
      ? markErrorMessage(error)
      : 'teacher.marks.import.errors.$key'.tr();
}

/// Wraps [text] in a left-to-right isolate, so a file name, a cell ("D5") or a mark keeps its own
/// order inside Arabic text.
String _isolate(String text) => '\u2066$text\u2069';

// ---------------------------------------------------------------------------
// Widgets
// ---------------------------------------------------------------------------

class _StepCard extends StatelessWidget {
  const _StepCard({
    required this.title,
    required this.body,
    this.children = const [],
  });

  final String title;
  final String body;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.space16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(title, style: theme.textTheme.titleMedium),
            const SizedBox(height: AppSpacing.space4),
            Text(body, style: theme.textTheme.bodyMedium),
            if (children.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.space12),
              ...children,
            ],
          ],
        ),
      ),
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.message, required this.isError});

  final String message;
  final bool isError;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Card(
      margin: EdgeInsets.zero,
      color: isError ? scheme.errorContainer : scheme.secondaryContainer,
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.space12),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(
              isError ? Icons.error_outline : Icons.info_outline,
              color: isError
                  ? scheme.onErrorContainer
                  : scheme.onSecondaryContainer,
            ),
            const SizedBox(width: AppSpacing.space12),
            Expanded(
              child: Text(
                message,
                style: TextStyle(
                  color: isError
                      ? scheme.onErrorContainer
                      : scheme.onSecondaryContainer,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header(this.title);

  final String title;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: AppSpacing.space8),
    child: Text(title, style: Theme.of(context).textTheme.titleMedium),
  );
}

class _CountsCard extends StatelessWidget {
  const _CountsCard({required this.counts});

  final MarksImportCounts counts;

  @override
  Widget build(BuildContext context) {
    final error = Theme.of(context).colorScheme.error;
    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpacing.space8),
        child: Column(
          children: [
            _CountRow('teacher.marks.import.preview.rows'.tr(), counts.rows),
            _CountRow(
              'teacher.marks.import.preview.studentsWithChanges'.tr(),
              counts.studentsWithChanges,
            ),
            _CountRow(
              'teacher.marks.import.preview.changes'.tr(),
              counts.changes,
            ),
            _CountRow(
              'teacher.marks.import.preview.unchanged'.tr(),
              counts.unchanged,
            ),
            _CountRow(
              'teacher.marks.import.preview.errors'.tr(),
              counts.errors,
              color: counts.errors > 0 ? error : null,
            ),
          ],
        ),
      ),
    );
  }
}

class _CountRow extends StatelessWidget {
  const _CountRow(this.label, this.value, {this.color});

  final String label;
  final int value;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.space16,
        vertical: AppSpacing.space4,
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: theme.textTheme.bodyMedium?.copyWith(color: color),
            ),
          ),
          Text(
            '$value',
            style: theme.textTheme.titleSmall?.copyWith(color: color),
          ),
        ],
      ),
    );
  }
}

class _IssueTile extends StatelessWidget {
  const _IssueTile({required this.issue, required this.languageCode});

  final MarksImportIssue issue;
  final String languageCode;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final cell = issue.cell;
    final location = cell == null
        ? 'teacher.marks.import.preview.issueRow'.tr(
            namedArgs: {'row': '${issue.row}'},
          )
        : 'teacher.marks.import.preview.issueCell'.tr(
            namedArgs: {'row': '${issue.row}', 'cell': _isolate(cell)},
          );
    return Card(
      margin: const EdgeInsets.only(bottom: AppSpacing.space8),
      child: ListTile(
        leading: Icon(Icons.error_outline, color: scheme.error),
        title: Text(issue.message(languageCode)),
        subtitle: Text(location),
      ),
    );
  }
}

class _StudentChangesCard extends StatelessWidget {
  const _StudentChangesCard({required this.student, required this.preview});

  final MarksImportStudent student;
  final MarksImport preview;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      margin: const EdgeInsets.only(bottom: AppSpacing.space8),
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.space12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(student.name, style: theme.textTheme.titleSmall),
            Text(
              'teacher.marks.import.preview.studentMeta'.tr(
                namedArgs: {
                  'admission': _isolate(student.admissionNumber),
                  'row': '${student.row}',
                },
              ),
              style: theme.textTheme.bodySmall,
            ),
            const SizedBox(height: AppSpacing.space8),
            for (final change in student.changes)
              Padding(
                padding: const EdgeInsets.only(bottom: AppSpacing.space4),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        preview.assessment(change.assessmentId)?.name ??
                            change.cell,
                      ),
                    ),
                    const SizedBox(width: AppSpacing.space8),
                    MarkChangeText(change: change),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// "old → new", always laid out left to right (so "15 → 18" never reads "18 ← 15" in Arabic);
/// "—" when no mark was recorded before.
class MarkChangeText extends StatelessWidget {
  const MarkChangeText({required this.change, super.key});

  final MarksImportChange change;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final old = change.oldText;
    return Text.rich(
      TextSpan(
        children: [
          TextSpan(
            text: old == null || old.isEmpty ? '—' : old,
            style: TextStyle(color: theme.colorScheme.onSurfaceVariant),
          ),
          const TextSpan(text: '  →  '),
          TextSpan(
            text: change.newText,
            style: const TextStyle(fontWeight: FontWeight.w600),
          ),
        ],
      ),
      textDirection: TextDirection.ltr,
    );
  }
}
