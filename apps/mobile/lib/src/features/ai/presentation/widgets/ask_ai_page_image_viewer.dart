import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../domain/ask_ai_page_image.dart';
import 'ask_ai_cited_pages.dart';

/// Opens one cited page full screen.
Future<void> openAskAiPageImageViewer(
  BuildContext context, {
  required AskAiCitedPage page,
  required String url,
  required String caption,
}) {
  return Navigator.of(context).push(
    MaterialPageRoute<void>(
      fullscreenDialog: true,
      builder: (_) => AskAiPageImageViewer(page: page, url: url, caption: caption),
    ),
  );
}

/// A cited page, full screen on black, pinch to zoom ([InteractiveViewer]) — the same viewer
/// shape as the chat's `ChatImageViewer`. The caption sits in the app bar.
///
/// The picture is the one the card already downloaded (same cache key), so it opens instantly
/// and still opens after the card's signed URL has expired. It is decoded at full resolution here:
/// zooming in is the point.
///
/// No screenshot protection: the full material it comes from is viewable without any
/// (`MaterialViewerScreen`), and this shows one page of it.
class AskAiPageImageViewer extends ConsumerWidget {
  const AskAiPageImageViewer({
    required this.page,
    required this.url,
    required this.caption,
    super.key,
  });

  final AskAiCitedPage page;
  final String url;
  final String caption;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        leading: IconButton(
          tooltip: 'askAi.pageImage.close'.tr(),
          icon: const Icon(Icons.close),
          onPressed: () => Navigator.of(context).maybePop(),
        ),
        title: Text(caption, maxLines: 1, overflow: TextOverflow.ellipsis),
      ),
      body: Semantics(
        image: true,
        label: caption,
        child: InteractiveViewer(
          maxScale: 5,
          child: Center(
            child: Image(
              image: askAiPageImageProvider(ref, page: page, url: url),
              fit: BoxFit.contain,
              loadingBuilder: (context, child, progress) => progress == null
                  ? child
                  : const Center(child: CircularProgressIndicator(color: Colors.white)),
              errorBuilder: (context, _, _) => Center(
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Text(
                    'askAi.pageImage.error'.tr(),
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: Colors.white70),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
