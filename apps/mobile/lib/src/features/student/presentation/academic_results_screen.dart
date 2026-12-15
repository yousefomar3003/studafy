import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../design/layout/bottom_inset_padding.dart';
import '../../../design/tokens/app_spacing_tokens.dart';
import '../../remedial_plans/application/remedial_plans_providers.dart';
import '../../remedial_plans/presentation/widgets/remedial_plans_section.dart';
import '../../shell/application/shell_providers.dart';
import '../../shell/domain/app_role.dart';
import '../application/academic_equivalency_providers.dart';
import '../application/academic_results_providers.dart';
import '../application/exam_entries_providers.dart';
import '../application/diploma_providers.dart';
import '../application/external_exam_results_providers.dart';
import '../application/predicted_grades_providers.dart';
import '../application/graduation_requirements_providers.dart';
import '../application/transcript_providers.dart';
import '../application/student_context_providers.dart';
import '../domain/academic_results.dart';
import '../domain/financial_hold.dart';
import 'certificate_detail_screen.dart';
import 'widgets/academic_result_widgets.dart';
import 'widgets/exam_entries_section.dart';
import 'widgets/financial_hold_notice.dart';
import 'widgets/diploma_widgets.dart';
import 'widgets/equivalency_section.dart';
import 'widgets/graduation_requirements_section.dart';
import 'widgets/multi_year_section.dart';
import 'widgets/test_scores_section.dart';
import 'widgets/predicted_grades_section.dart';
import 'widgets/transcripts_section.dart';

/// A student's official, finalized results — by academic year, each term report and the annual
/// result with its overall standing (promoted / supplementary / retained / incomplete) and subject
/// table — followed by their certificates and report cards, each opening
/// [CertificateDetailScreen], their transcripts, their exam entries (shown only when they have
/// some), their test scores (external exams) and, when the school shows them, their graduation
/// requirements, their estimated Tawjihi equivalency (an estimate the school confirms, not an
/// official conversion) and their multi-year result.
///
/// Shared by both audiences: the student opens it with no [studentId] (resolved from
/// `currentStudentIdProvider`, i.e. `GET /api/students/me`); a parent opens it for the child
/// selected on the Children tab. The API only serves a student their own results and a parent
/// their linked children's.
///
/// While the school's financial hold keeps the child's report cards back (403
/// `FINANCIAL_HOLD_REPORT_CARDS`), results and certificates show [FinancialHoldNotice] instead of
/// an error, with "View fees" for a parent.
class AcademicResultsScreen extends ConsumerWidget {
  const AcademicResultsScreen({this.studentId, this.studentName, super.key});

  /// Whose results to show. Null = the signed-in student.
  final String? studentId;

  /// Shown under the title (a parent's child name).
  final String? studentName;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final id = studentId ?? ref.watch(currentStudentIdProvider);

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('academicResults.title'.tr()),
            if (studentName != null)
              Text(studentName!, style: Theme.of(context).textTheme.bodySmall),
          ],
        ),
      ),
      body: id == null
          ? (studentId == null &&
                    ref.watch(currentStudentSelfProvider).isLoading
                ? const Center(child: CircularProgressIndicator())
                : _Message(
                    icon: Icons.info_outline,
                    message: 'academicResults.unavailable'.tr(),
                  ))
          : _ResultsBody(studentId: id),
    );
  }
}

class _ResultsBody extends ConsumerWidget {
  const _ResultsBody({required this.studentId});

  final String studentId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final results = ref.watch(studentResultsProvider(studentId));
    final certificates = ref.watch(studentCertificatesProvider(studentId));

    return RefreshIndicator(
      onRefresh: () async {
        ref
          ..invalidate(studentResultsProvider(studentId))
          ..invalidate(studentCertificatesProvider(studentId))
          ..invalidate(studentTranscriptsProvider(studentId))
          ..invalidate(studentExamEntriesProvider(studentId))
          ..invalidate(studentExternalExamResultsProvider(studentId))
          ..invalidate(studentPredictedGradesProvider(studentId))
          ..invalidate(studentDiplomaPredictionProvider(studentId))
          ..invalidate(studentRemedialPlansProvider(studentId))
          ..invalidate(studentGraduationChecklistProvider(studentId))
          ..invalidate(studentEquivalencyProvider(studentId))
          ..invalidate(studentMultiYearResultsProvider(studentId));
        await ref.read(studentResultsProvider(studentId).future);
      },
      child: results.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, _) => isFinancialHoldError(error)
            ? ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.all(AppSpacing.space24),
                children: [
                  FinancialHoldNotice(
                    feesStudentId: _feesStudentId(ref, studentId),
                  ),
                ],
              )
            : _Message(
                icon: Icons.error_outline,
                message: 'academicResults.error'.tr(),
                onRetry: () => ref.invalidate(studentResultsProvider(studentId)),
              ),
        data: (list) {
          final termNames = {
            for (final result in list)
              if (result.termId != null && result.termName != null)
                result.termId!: result.termName!,
          };
          return ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.all(
              AppSpacing.space16,
            ).withBottomInset(context),
            children: [
              if (list.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(
                    vertical: AppSpacing.space24,
                  ),
                  child: Text(
                    'academicResults.empty'.tr(),
                    textAlign: TextAlign.center,
                  ),
                ),
              for (final year in groupResultsByYear(list)) ...[
                Padding(
                  padding: const EdgeInsets.only(bottom: AppSpacing.space8),
                  child: Text(
                    year.yearName,
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                ),
                for (final result in year.results)
                  _ResultCard(result: result, termNames: termNames),
                const SizedBox(height: AppSpacing.space8),
              ],
              PredictedGradesSection(studentId: studentId),
              DiplomaPredictionSection(studentId: studentId),
              RemedialPlansSection(studentId: studentId),
              const SizedBox(height: AppSpacing.space8),
              Text(
                'academicResults.certificates'.tr(),
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: AppSpacing.space8),
              ...certificates.when(
                loading: () => const [
                  Padding(
                    padding: EdgeInsets.all(AppSpacing.space16),
                    child: Center(child: CircularProgressIndicator()),
                  ),
                ],
                error: (error, _) => [
                  if (isFinancialHoldError(error))
                    FinancialHoldNotice(
                      compact: true,
                      feesStudentId: _feesStudentId(ref, studentId),
                    )
                  else
                    Text('academicResults.certificatesError'.tr()),
                ],
                data: (docs) => docs.isEmpty
                    ? [Text('academicResults.certificatesEmpty'.tr())]
                    : [
                        for (final doc in docs)
                          _CertificateTile(
                            certificate: doc,
                            studentId: studentId,
                          ),
                      ],
              ),
              const SizedBox(height: AppSpacing.space16),
              TranscriptsSection(studentId: studentId),
              const SizedBox(height: AppSpacing.space16),
              ExamEntriesSection(studentId: studentId),
              TestScoresSection(studentId: studentId),
              GraduationRequirementsSection(studentId: studentId),
              EquivalencySection(studentId: studentId),
              MultiYearSection(studentId: studentId),
            ],
          );
        },
      ),
    );
  }
}

/// The child whose fees a held parent can open: [studentId] when the reader is a parent, else
/// null (a student has no fees screen). Read only once a hold is shown.
String? _feesStudentId(WidgetRef ref, String studentId) =>
    ref.watch(sessionRolesProvider).contains(AppRole.parent.claim)
    ? studentId
    : null;

class _ResultCard extends StatelessWidget {
  const _ResultCard({required this.result, required this.termNames});

  final FinalizedResult result;
  final Map<String, String> termNames;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final finalizedAt = result.finalizedAt;
    return Card(
      margin: const EdgeInsets.only(bottom: AppSpacing.space12),
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.space16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              result.termName ?? 'academicResults.annual'.tr(),
              style: theme.textTheme.titleMedium,
            ),
            const SizedBox(height: AppSpacing.space4),
            Text(
              [
                'academicResults.sectionLine'.tr(
                  namedArgs: {
                    'grade': result.gradeLevelName,
                    'section': result.sectionName,
                  },
                ),
                if (finalizedAt != null)
                  'academicResults.finalizedOn'.tr(
                    namedArgs: {
                      'date': DateFormat.yMMMd(
                        context.locale.toString(),
                      ).format(finalizedAt.toLocal()),
                    },
                  ),
                if (result.version > 1)
                  'academicResults.version'.tr(
                    namedArgs: {'version': '${result.version}'},
                  ),
              ].join(' · '),
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: AppSpacing.space12),
            OverallResultSummary(overall: result.overall),
            if (result.subjects.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.space12),
              Theme(
                data: theme.copyWith(dividerColor: Colors.transparent),
                child: ExpansionTile(
                  tilePadding: EdgeInsets.zero,
                  childrenPadding: EdgeInsets.zero,
                  initiallyExpanded: true,
                  title: Text(
                    'academicResults.subjects'.tr(),
                    style: theme.textTheme.titleSmall,
                  ),
                  children: [
                    SubjectResultsTable(
                      subjects: result.subjects,
                      termNames: result.isAnnual ? termNames : const {},
                    ),
                  ],
                ),
              ),
            ],
            ReportNotesSection(
              report: result.report,
              subjects: result.subjects,
            ),
          ],
        ),
      ),
    );
  }
}

class _CertificateTile extends StatelessWidget {
  const _CertificateTile({required this.certificate, required this.studentId});

  final AcademicCertificate certificate;
  final String studentId;

  @override
  Widget build(BuildContext context) {
    final content = certificate.content;
    final issuedAt = certificate.issuedAt;
    final title = [
      certificateKindLabel(certificate.kind),
      content.academicYearName,
      ?content.termName,
    ].where((part) => part.isNotEmpty).join(' · ');

    return Card(
      margin: const EdgeInsets.only(bottom: AppSpacing.space8),
      child: ListTile(
        leading: Icon(
          certificate.isTermReport
              ? Icons.description_outlined
              : Icons.workspace_premium_outlined,
        ),
        title: Text(title),
        subtitle: Text(
          [
            'academicResults.serial'.tr(
              namedArgs: {'serial': certificate.serialNumber},
            ),
            if (issuedAt != null)
              'academicResults.issuedOn'.tr(
                namedArgs: {
                  'date': DateFormat.yMMMd(
                    context.locale.toString(),
                  ).format(issuedAt.toLocal()),
                },
              ),
          ].join('\n'),
        ),
        isThreeLine: issuedAt != null,
        trailing: CertificateStatusPill(status: certificate.status),
        onTap: () => Navigator.of(context).push(
          MaterialPageRoute<void>(
            builder: (_) => CertificateDetailScreen(
              certificateId: certificate.id,
              studentId: studentId,
            ),
          ),
        ),
      ),
    );
  }
}

class _Message extends StatelessWidget {
  const _Message({required this.icon, required this.message, this.onRetry});

  final IconData icon;
  final String message;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(AppSpacing.space32),
      children: [
        Icon(icon, size: 32, color: theme.colorScheme.onSurfaceVariant),
        const SizedBox(height: AppSpacing.space12),
        Text(
          message,
          textAlign: TextAlign.center,
          style: theme.textTheme.bodyMedium?.copyWith(
            color: theme.colorScheme.onSurfaceVariant,
          ),
        ),
        if (onRetry != null) ...[
          const SizedBox(height: AppSpacing.space12),
          Center(
            child: OutlinedButton(
              onPressed: onRetry,
              child: Text('academicResults.retry'.tr()),
            ),
          ),
        ],
      ],
    );
  }
}
