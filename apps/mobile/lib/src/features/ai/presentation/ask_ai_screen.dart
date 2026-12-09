import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../design/tokens/app_radius_tokens.dart';
import '../../../design/tokens/app_spacing_tokens.dart';
import '../application/ask_ai_controller.dart';
import '../application/ask_ai_providers.dart';
import '../domain/ai_content_report.dart';
import '../domain/ask_ai_conversation.dart';
import 'widgets/ai_report_button.dart';
import 'widgets/ask_ai_composer.dart';
import 'widgets/ask_ai_history_sheet.dart';
import 'widgets/ask_ai_turn_view.dart';
import '../../../core/features/feature_gate.dart';

/// How close (logical pixels) to the newest message the student must be for a streamed answer
/// to keep the view following it.
@visibleForTesting
const double askAiFollowThreshold = 80;

/// Ask AI: a streaming chat grounded in the school's study materials. The student asks a
/// question, the answer streams in token by token with tappable citation chips, and grounding
/// refusals / quota limits / moderation blocks each render as their own distinct state.
///
/// Route-only (`/me/ask-ai`), like the other self-scoped student screens. Needs the signed-in
/// student's id (their student record id — see [askAiStudentIdProvider]); with no session it shows the
/// signed-out state instead of a dead input.
class AskAiScreen extends ConsumerStatefulWidget {
  const AskAiScreen({this.initialMaterial, super.key});

  /// The material to ask about when the screen opens from a material's page; the student can
  /// remove it or pick another from the composer.
  final AskAiMaterialScope? initialMaterial;

  @override
  ConsumerState<AskAiScreen> createState() => _AskAiScreenState();
}

class _AskAiScreenState extends ConsumerState<AskAiScreen> {
  AskAiController? _controller;
  String? _studentId;
  final _scrollController = ScrollController();

  /// True while a chat picked from history is being fetched.
  bool _openingChat = false;

  /// True while the student is reading earlier messages, away from the newest one.
  bool _awayFromLatest = false;

  /// True while the list is animating down to the newest message (a new question, or the
  /// "Jump to latest" button), so content arriving mid-animation keeps following.
  bool _scrollingToLatest = false;

  int _turnCount = 0;

  @override
  void initState() {
    super.initState();
    _scrollController.addListener(_onScroll);
    final studentId = _studentId = ref.read(askAiStudentIdProvider);
    if (studentId != null) {
      _controller = AskAiController(client: ref.read(askAiClientProvider), studentId: studentId)
        ..materialScope = widget.initialMaterial
        ..addListener(_onChange);
    }
  }

  bool get _isNearLatest {
    if (!_scrollController.hasClients) return true;
    return _scrollController.position.extentAfter <= askAiFollowThreshold;
  }

  /// True while the student's finger (or the fling it left behind) is moving the list; the
  /// answer never pulls the list out from under them.
  bool get _studentScrolling =>
      _scrollController.hasClients && _scrollController.position.isScrollingNotifier.value;

  void _onChange() {
    if (!mounted) return;
    final turnCount = _controller?.state.turns.length ?? 0;
    // A new question (or a different chat) always goes to the newest message; a streamed piece
    // of an answer follows only if the student was already there, measured before it lays out.
    final newTurns = turnCount != _turnCount;
    _turnCount = turnCount;
    final wasNearLatest = _isNearLatest;
    setState(() {});
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_scrollController.hasClients) return;
      if (newTurns) {
        _scrollToLatest();
      } else if (_scrollingToLatest || (wasNearLatest && !_studentScrolling)) {
        _scrollController.jumpTo(_scrollController.position.maxScrollExtent);
      }
      _updateAwayFromLatest();
    });
  }

  void _onScroll() => _updateAwayFromLatest();

  void _updateAwayFromLatest() {
    final away = !_scrollingToLatest && !_isNearLatest;
    if (away != _awayFromLatest && mounted) setState(() => _awayFromLatest = away);
  }

  /// Animates to the newest message and resumes following the answer as it streams.
  Future<void> _scrollToLatest() async {
    if (!_scrollController.hasClients) return;
    setState(() {
      _scrollingToLatest = true;
      _awayFromLatest = false;
    });
    final position = _scrollController.position;
    final target = position.maxScrollExtent;
    if (MediaQuery.disableAnimationsOf(context)) {
      position.jumpTo(target);
    } else {
      await position.animateTo(target, duration: const Duration(milliseconds: 250), curve: Curves.easeOut);
    }
    if (!mounted) return;
    _scrollingToLatest = false;
    // The answer may have grown while the animation ran; land on its true end — unless the
    // student grabbed the list mid-way, in which case it stays where they put it.
    if (_scrollController.hasClients && _scrollController.position.pixels >= target - 1) {
      _scrollController.jumpTo(_scrollController.position.maxScrollExtent);
    }
    _updateAwayFromLatest();
  }

  @override
  void dispose() {
    _controller?.removeListener(_onChange);
    _controller?.dispose();
    _scrollController
      ..removeListener(_onScroll)
      ..dispose();
    super.dispose();
  }

  Future<void> _openHistory() async {
    final controller = _controller;
    final studentId = _studentId;
    if (controller == null || studentId == null) return;

    final choice = await showAskAiHistorySheet(
      context,
      studentId: studentId,
      currentConversationId: controller.state.conversationId,
    );
    if (!mounted || choice == null) return;

    switch (choice) {
      case AskAiNewChatChoice():
        controller.startNewChat();
      case AskAiOpenChatChoice(:final conversationId):
        if (conversationId == controller.state.conversationId) return;
        setState(() => _openingChat = true);
        try {
          final conversation = await ref
              .read(askAiHistoryClientProvider)
              .get(studentId: studentId, conversationId: conversationId);
          if (!mounted) return;
          controller.restore(conversation);
        } catch (_) {
          if (!mounted) return;
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(SnackBar(content: Text('askAi.history.openError'.tr())));
        } finally {
          if (mounted) setState(() => _openingChat = false);
        }
    }
  }

  Future<void> _reportAnswer(String messageId) => showAiReportFlow(context, ref, AiReportTarget.askAnswer(messageId));

  @override
  Widget build(BuildContext context) {
    final controller = _controller;

    return Scaffold(
      appBar: AppBar(
        title: Text('askAi.title'.tr()),
        actions: controller == null
            ? null
            : [
                IconButton(
                  onPressed: _openingChat ? null : _openHistory,
                  icon: const Icon(Icons.history_rounded),
                  tooltip: 'askAi.history.title'.tr(),
                ),
                IconButton(
                  // Nothing to leave on an empty chat.
                  onPressed: _openingChat || controller.state.isEmpty
                      ? null
                      : controller.startNewChat,
                  icon: const Icon(Icons.add_comment_outlined),
                  tooltip: 'askAi.history.newChat'.tr(),
                ),
                const SizedBox(width: AppSpacing.space4),
              ],
        bottom: _openingChat
            ? const PreferredSize(
                preferredSize: Size.fromHeight(2),
                child: LinearProgressIndicator(minHeight: 2),
              )
            : null,
      ),
      body: controller == null
          ? const _SignedOutNotice()
          : Column(
              children: [
                Expanded(
                  child: Stack(
                    children: [
                      Positioned.fill(
                        child: _Conversation(
                          state: controller.state,
                          scrollController: _scrollController,
                          onReport: _reportAnswer,
                          onRetryTurn: controller.retryLastFailed,
                          onSuggestion: controller.send,
                          materialScope: controller.materialScope,
                        ),
                      ),
                      if (_awayFromLatest && !controller.state.isEmpty)
                        PositionedDirectional(
                          start: 0,
                          end: 0,
                          bottom: AppSpacing.space12,
                          child: Center(child: _JumpToLatestButton(onPressed: _scrollToLatest)),
                        ),
                    ],
                  ),
                ),
                if (controller.state.sendError != null)
                  _SendErrorBanner(
                    error: controller.state.sendError!,
                    guidance: controller.state.inputBlockedGuidance,
                    canRetry: controller.retryableQuestion != null,
                    onRetry: controller.retryLastFailed,
                    onDismiss: controller.dismissSendError,
                  ),
                AskAiComposer(
                  streaming: controller.state.isStreaming,
                  onSend: controller.send,
                  onStop: controller.stop,
                  materialScope: controller.materialScope,
                  onMaterialScopeChanged: (scope) => controller.materialScope = scope,
                ),
              ],
            ),
    );
  }
}

class _Conversation extends StatelessWidget {
  const _Conversation({
    required this.state,
    required this.scrollController,
    required this.onReport,
    required this.onRetryTurn,
    required this.onSuggestion,
    required this.materialScope,
  });

  final AskAiConversation state;
  final ScrollController scrollController;
  final ValueChanged<String> onReport;
  final VoidCallback onRetryTurn;
  final ValueChanged<String> onSuggestion;
  final AskAiMaterialScope? materialScope;

  @override
  Widget build(BuildContext context) {
    if (state.isEmpty) return _EmptyState(onSuggestion: onSuggestion, materialScope: materialScope);

    return ListView.separated(
      controller: scrollController,
      padding: const EdgeInsets.fromLTRB(
        AppSpacing.space16,
        AppSpacing.space16,
        AppSpacing.space16,
        AppSpacing.space24,
      ),
      itemCount: state.turns.length,
      separatorBuilder: (_, _) => const SizedBox(height: AppSpacing.space24),
      itemBuilder: (context, index) =>
          AskAiTurnView(turn: state.turns[index], onReport: onReport, onRetry: onRetryTurn),
    );
  }
}

/// Shown while the student is reading earlier messages: takes them back to the newest one and
/// resumes following the answer as it streams.
class _JumpToLatestButton extends StatelessWidget {
  const _JumpToLatestButton({required this.onPressed});

  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: 'askAi.jumpToLatest.tooltip'.tr(),
      child: FilledButton.icon(
        key: const Key('askAiJumpToLatest'),
        onPressed: onPressed,
        style: FilledButton.styleFrom(
          elevation: 2,
          shape: const RoundedRectangleBorder(borderRadius: AppRadius.fullRadius),
          padding: const EdgeInsetsDirectional.fromSTEB(
            AppSpacing.space12,
            AppSpacing.space8,
            AppSpacing.space16,
            AppSpacing.space8,
          ),
        ),
        icon: const Icon(Icons.arrow_downward_rounded, size: 18),
        label: Text('askAi.jumpToLatest.label'.tr()),
      ),
    );
  }
}

/// Starter prompts on the empty screen; tapping one sends it as the first question.
const _suggestionKeys = [
  'askAi.empty.suggestions.summarize',
  'askAi.empty.suggestions.explain',
  'askAi.empty.suggestions.review',
];

class _EmptyState extends StatelessWidget {
  const _EmptyState({required this.onSuggestion, required this.materialScope});

  final ValueChanged<String> onSuggestion;
  final AskAiMaterialScope? materialScope;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    return LayoutBuilder(
      // Scrolls rather than overflows when the keyboard is up on a short screen.
      builder: (context, constraints) => SingleChildScrollView(
        padding: const EdgeInsets.symmetric(horizontal: AppSpacing.space24, vertical: AppSpacing.space32),
        child: ConstrainedBox(
          constraints: BoxConstraints(minHeight: constraints.maxHeight - AppSpacing.space64),
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 64,
                    height: 64,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      gradient: LinearGradient(
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                        colors: [colorScheme.primaryContainer, colorScheme.surface],
                      ),
                      border: Border.all(color: colorScheme.primaryContainer),
                    ),
                    child: Icon(Icons.auto_awesome, size: 30, color: colorScheme.primary),
                  ),
                  const SizedBox(height: AppSpacing.space20),
                  Text('askAi.empty.title'.tr(), style: theme.textTheme.titleLarge, textAlign: TextAlign.center),
                  const SizedBox(height: AppSpacing.space8),
                  Text(
                    materialScope == null
                        ? 'askAi.empty.hint'.tr()
                        : 'askAi.empty.scopedHint'.tr(namedArgs: {'title': materialScope!.title}),
                    style: theme.textTheme.bodyMedium?.copyWith(color: colorScheme.onSurfaceVariant),
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: AppSpacing.space32),
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: Text(
                      'askAi.empty.suggestionsHeading'.tr(),
                      style: theme.textTheme.labelMedium?.copyWith(color: colorScheme.onSurfaceVariant),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.space8),
                  for (final key in _suggestionKeys) ...[
                    _SuggestionTile(label: key.tr(), onTap: () => onSuggestion(key.tr())),
                    const SizedBox(height: AppSpacing.space8),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _SuggestionTile extends StatelessWidget {
  const _SuggestionTile({required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    return Material(
      color: colorScheme.surface,
      shape: RoundedRectangleBorder(
        borderRadius: AppRadius.lgRadius,
        side: BorderSide(color: colorScheme.outlineVariant),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: AppSpacing.space16, vertical: AppSpacing.space12),
          child: Row(
            children: [
              Expanded(child: Text(label, style: theme.textTheme.bodyMedium)),
              const SizedBox(width: AppSpacing.space8),
              Icon(Icons.arrow_forward_rounded, size: 18, color: colorScheme.primary),
            ],
          ),
        ),
      ),
    );
  }
}

class _SignedOutNotice extends StatelessWidget {
  const _SignedOutNotice();

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.space32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.lock_outline, size: 32, color: colorScheme.onSurfaceVariant),
            const SizedBox(height: AppSpacing.space12),
            Text(
              'askAi.signedOut'.tr(),
              textAlign: TextAlign.center,
              style: TextStyle(color: colorScheme.onSurfaceVariant),
            ),
          ],
        ),
      ),
    );
  }
}

/// The pre-stream failure banner: quota spent, add-on inactive, AI switched off, question
/// blocked, etc. — each with its own line, and a retry only for the transient ones.
class _SendErrorBanner extends StatelessWidget {
  const _SendErrorBanner({
    required this.error,
    required this.guidance,
    required this.canRetry,
    required this.onRetry,
    required this.onDismiss,
  });

  final AskAiSendError error;
  final String? guidance;
  final bool canRetry;
  final VoidCallback onRetry;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final message = error == AskAiSendError.questionBlocked && (guidance?.isNotEmpty ?? false)
        ? guidance!
        : error == AskAiSendError.featureLimitReached
        ? featureLimitReachedMessage(context)
        : _messageKeyFor(error).tr();

    return Material(
      color: colorScheme.errorContainer,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(AppSpacing.space16, AppSpacing.space8, AppSpacing.space8, AppSpacing.space8),
        child: Row(
          children: [
            Icon(Icons.info_outline, size: 18, color: colorScheme.onErrorContainer),
            const SizedBox(width: AppSpacing.space8),
            Expanded(
              child: Text(message, style: TextStyle(color: colorScheme.onErrorContainer)),
            ),
            if (canRetry) TextButton(onPressed: onRetry, child: Text('askAi.sendError.retry'.tr())),
            IconButton(
              onPressed: onDismiss,
              icon: const Icon(Icons.close, size: 18),
              tooltip: 'askAi.sendError.dismiss'.tr(),
            ),
          ],
        ),
      ),
    );
  }

  String _messageKeyFor(AskAiSendError error) => switch (error) {
    AskAiSendError.quotaExceeded => 'askAi.sendError.quotaExceeded',
    AskAiSendError.subscriptionInactive => 'askAi.sendError.subscriptionInactive',
    AskAiSendError.featureLimitReached => 'features.errors.limitReached',
    AskAiSendError.schoolInactive => 'askAi.sendError.schoolInactive',
    AskAiSendError.llmDisabled => 'askAi.sendError.llmDisabled',
    AskAiSendError.temporarilyUnavailable => 'askAi.sendError.temporarilyUnavailable',
    AskAiSendError.questionBlocked => 'askAi.sendError.questionBlocked',
    AskAiSendError.notAllowed => 'askAi.sendError.notAllowed',
    AskAiSendError.network => 'askAi.sendError.network',
    AskAiSendError.unknown => 'askAi.sendError.unknown',
  };
}
