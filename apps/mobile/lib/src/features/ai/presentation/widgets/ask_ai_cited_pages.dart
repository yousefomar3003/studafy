import 'dart:async';
import 'dart:math' as math;

import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/offline/attachment_image_cache.dart';
import '../../../../design/tokens/app_radius_tokens.dart';
import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../application/ask_ai_providers.dart';
import '../../domain/ask_ai_conversation.dart';
import '../../domain/ask_ai_page_image.dart';
import 'ask_ai_page_image_viewer.dart';

/// Pictures of the pages a finished Ask AI answer leans on, under its citation chips: at most
/// [askAiMaxCitedPageImages] cards, most-cited page first ([rankCitedPages]). Each card shows the
/// page and "From <title>, page N"; tapping it opens [AskAiPageImageViewer].
///
/// Purely additive: a page with no picture (a slide deck, an unrenderable document, a render that
/// failed, a material the student can no longer reach, no network) shows nothing at all, and the
/// answer reads exactly as it did without this widget. Works the same for a reopened conversation,
/// whose answers carry the same citations as a fresh one.
class AskAiCitedPages extends StatelessWidget {
  const AskAiCitedPages({required this.text, required this.citations, super.key});

  /// The answer text, whose `[n]` markers decide which page is cited most.
  final String text;
  final List<AskAiCitation> citations;

  @override
  Widget build(BuildContext context) {
    final pages = rankCitedPages(text, citations);
    if (pages.isEmpty) return const SizedBox.shrink();
    return Wrap(
      children: [
        for (final page in pages)
          AskAiCitedPageCard(key: ValueKey('${page.materialId}#${page.page}'), page: page),
      ],
    );
  }
}

/// One cited page: asks the server for its picture, polls while the render is queued, and shows
/// the card once there is something to show.
///
/// States, in order:
/// * asking for the first time: nothing (most pages are already rendered, so a skeleton would only
///   flash; and a page that turns out unavailable must not leave a gap behind);
/// * pending: a still skeleton the size of the card, while it asks again up to [maxPolls] times,
///   each a little later than the last; then it gives up quietly and shows nothing;
/// * ready: the page thumbnail and caption;
/// * unavailable, or any error (the request, or the picture's download): nothing.
class AskAiCitedPageCard extends ConsumerStatefulWidget {
  const AskAiCitedPageCard({required this.page, super.key});

  final AskAiCitedPage page;

  /// How many times a pending page is asked about again before the card gives up. With the
  /// server's 2-second hint and the growing wait, that is roughly half a minute.
  static const maxPolls = 5;

  /// The thumbnail's size: a portrait page's proportions, small enough that two sit side by side
  /// on the narrowest phone.
  static const thumbnailSize = Size(120, 160);

  @override
  ConsumerState<AskAiCitedPageCard> createState() => _AskAiCitedPageCardState();
}

enum _Phase { asking, pending, ready, hidden }

class _AskAiCitedPageCardState extends ConsumerState<AskAiCitedPageCard> {
  _Phase _phase = _Phase.asking;
  AskAiPageImageReady? _image;
  Timer? _poll;
  int _polls = 0;

  @override
  void initState() {
    super.initState();
    unawaited(_ask());
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _ask() async {
    final AskAiPageImage result;
    try {
      final studentId = ref.read(askAiStudentIdProvider);
      if (studentId == null) return _hide();
      result = await ref
          .read(askAiPageImageClientProvider)
          .get(studentId: studentId, materialId: widget.page.materialId, page: widget.page.page);
    } on Object {
      // Offline, a 5xx, a session that just ended: the picture is a nicety, so say nothing.
      return _hide();
    }
    if (!mounted) return;
    switch (result) {
      case final AskAiPageImageReady ready:
        setState(() {
          _phase = _Phase.ready;
          _image = ready;
        });
      case AskAiPageImagePending(:final retryAfter):
        if (_polls >= AskAiCitedPageCard.maxPolls) return _hide();
        _polls++;
        setState(() => _phase = _Phase.pending);
        // Back off a little each round: a busy worker queue gets more time, not more requests.
        final wait = retryAfter * math.min(_polls, 4);
        _poll = Timer(wait, () {
          if (mounted) unawaited(_ask());
        });
      case AskAiPageImageUnavailable():
        _hide();
    }
  }

  void _hide() {
    if (!mounted || _phase == _Phase.hidden) return;
    _poll?.cancel();
    setState(() => _phase = _Phase.hidden);
  }

  /// The picture itself failed to download or decode (an expired URL, a dropped connection):
  /// treated like any other failure. Deferred, as it is reported from inside a build.
  void _imageFailed() {
    WidgetsBinding.instance.addPostFrameCallback((_) => _hide());
  }

  @override
  Widget build(BuildContext context) {
    return switch (_phase) {
      _Phase.asking || _Phase.hidden => const SizedBox.shrink(),
      _Phase.pending => const _CardFrame(child: _Skeleton()),
      _Phase.ready => _ReadyCard(page: widget.page, image: _image!, onImageFailed: _imageFailed),
    };
  }
}

/// The padding and width every visible card shares, so a skeleton and the card that replaces it
/// take the same space.
class _CardFrame extends StatelessWidget {
  const _CardFrame({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsetsDirectional.only(top: AppSpacing.space12, end: AppSpacing.space8),
      child: SizedBox(width: AskAiCitedPageCard.thumbnailSize.width, child: child),
    );
  }
}

/// A still placeholder in the card's shape. Deliberately not animated: it is only up for a few
/// seconds, and a shimmer would keep every frame of the chat busy.
class _Skeleton extends StatelessWidget {
  const _Skeleton();

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final block = colorScheme.surfaceContainerHighest;
    return Semantics(
      label: 'askAi.pageImage.loading'.tr(),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            height: AskAiCitedPageCard.thumbnailSize.height,
            decoration: BoxDecoration(color: block, borderRadius: AppRadius.mdRadius),
          ),
          const SizedBox(height: AppSpacing.space8),
          FractionallySizedBox(
            widthFactor: 0.8,
            child: Container(
              height: 10,
              decoration: BoxDecoration(color: block, borderRadius: AppRadius.smRadius),
            ),
          ),
        ],
      ),
    );
  }
}

class _ReadyCard extends ConsumerWidget {
  const _ReadyCard({required this.page, required this.image, required this.onImageFailed});

  final AskAiCitedPage page;
  final AskAiPageImageReady image;
  final VoidCallback onImageFailed;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final caption = askAiPageCaption(
      title: image.materialTitle ?? page.materialTitle,
      page: image.page,
    );
    final provider = askAiPageImageProvider(ref, page: page, url: image.url);

    return _CardFrame(
      child: Semantics(
        button: true,
        label: caption,
        hint: 'askAi.pageImage.openHint'.tr(),
        excludeSemantics: true,
        child: InkWell(
          borderRadius: AppRadius.mdRadius,
          onTap: () =>
              openAskAiPageImageViewer(context, page: page, url: image.url, caption: caption),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              ClipRRect(
                borderRadius: AppRadius.mdRadius,
                child: DecoratedBox(
                  decoration: BoxDecoration(color: colorScheme.surfaceContainerHighest),
                  child: SizedBox.fromSize(
                    size: AskAiCitedPageCard.thumbnailSize,
                    child: Image(
                      // A fresh URL after a failure is a new load, not the failed one.
                      key: ValueKey(image.url),
                      image: ResizeImage.resizeIfNeeded(
                        (AskAiCitedPageCard.thumbnailSize.width *
                                MediaQuery.devicePixelRatioOf(context))
                            .ceil(),
                        null,
                        provider,
                      ),
                      // The top of the page: where its heading, and usually the point, is.
                      fit: BoxFit.cover,
                      alignment: Alignment.topCenter,
                      loadingBuilder: (context, child, progress) =>
                          progress == null ? child : const SizedBox.expand(),
                      errorBuilder: (context, _, _) {
                        onImageFailed();
                        return const SizedBox.expand();
                      },
                    ),
                  ),
                ),
              ),
              const SizedBox(height: AppSpacing.space4),
              Text(
                caption,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: theme.textTheme.labelSmall?.copyWith(color: colorScheme.onSurfaceVariant),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// "From <title>, page N" (or "From the study material, page N" when the title is unknown).
String askAiPageCaption({required String? title, required int page}) {
  final name = title == null || title.trim().isEmpty ? 'askAi.citation.fallback'.tr() : title;
  return 'askAi.pageImage.caption'.tr(namedArgs: {'title': name, 'page': '$page'});
}

/// The page picture behind a signed [url], cached on the device by material and page rather than
/// by the URL (which changes on every request). A material's file never changes under its id (a
/// replacement upload is a new material), so a cached page stays correct; the cache is wiped on
/// logout like every other school picture ([attachmentImageCacheProvider]).
AttachmentImageProvider askAiPageImageProvider(
  WidgetRef ref, {
  required AskAiCitedPage page,
  required String url,
}) {
  return AttachmentImageProvider(
    cache: ref.watch(attachmentImageCacheProvider),
    namespace: 'askAiPage',
    id: '${page.materialId}_${page.page}',
    url: url,
  );
}
