/// The picture of a page an Ask AI answer cited, as
/// `GET /api/ai/students/{studentId}/materials/{materialId}/pages/{page}/image` reports it
/// (`apps/api/src/modules/ai/routes/page-image-routes.ts`), and the rule that picks which cited
/// pages are worth showing under an answer.
library;

import 'ask_ai_conversation.dart';

/// What the server has for one cited page. Sealed so the card's `switch` stays exhaustive.
sealed class AskAiPageImage {
  const AskAiPageImage();
}

/// The page is rendered (or the material is itself a picture): [url] is a short-lived signed GET
/// URL, good until [expiresAt].
class AskAiPageImageReady extends AskAiPageImage {
  const AskAiPageImageReady({
    required this.url,
    required this.expiresAt,
    required this.page,
    this.materialTitle,
  });

  final String url;
  final DateTime expiresAt;
  final int page;
  final String? materialTitle;
}

/// A render was queued (or is running); ask again after [retryAfter].
class AskAiPageImagePending extends AskAiPageImage {
  const AskAiPageImagePending({required this.retryAfter});

  final Duration retryAfter;
}

/// There is no picture for this page and asking again won't produce one: a slide deck or document
/// type the server can't render, a page out of range, a page that is no longer cited, or a
/// material the student can no longer reach (the endpoint's 404 lands here too).
class AskAiPageImageUnavailable extends AskAiPageImage {
  const AskAiPageImageUnavailable();
}

/// One page of one material that an answer cited, ready to ask the server for its picture.
class AskAiCitedPage {
  const AskAiCitedPage({required this.materialId, required this.page, this.materialTitle});

  final String materialId;
  final int page;
  final String? materialTitle;

  @override
  bool operator ==(Object other) =>
      other is AskAiCitedPage && other.materialId == materialId && other.page == page;

  @override
  int get hashCode => Object.hash(materialId, page);
}

/// The most a single answer shows: more would push the answer itself off the screen, and the
/// citation chips above still reach every source.
const askAiMaxCitedPageImages = 2;

/// The pages under [citations] worth a picture, most-cited first, at most [max].
///
/// A page counts once however many of its chunks were cited; its weight is how many `[n]` markers
/// in [text] point at any of them, so the page the answer leans on most comes first. Ties keep the
/// order the answer first mentions them in. Citations without a page (an unpaginated document)
/// never qualify.
List<AskAiCitedPage> rankCitedPages(
  String text,
  List<AskAiCitation> citations, {
  int max = askAiMaxCitedPageImages,
}) {
  if (max <= 0 || citations.isEmpty) return const [];

  // How often, and how early, each `[n]` appears. Same marker shape the server parses
  // (`parseCitationOrders` in apps/api/src/modules/ai/ask/citations.ts).
  final mentions = <int, int>{};
  final firstSeen = <int, int>{};
  for (final match in RegExp(r'\[(\d+)\]').allMatches(text)) {
    final order = int.parse(match.group(1)!);
    mentions[order] = (mentions[order] ?? 0) + 1;
    firstSeen.putIfAbsent(order, () => match.start);
  }

  final weight = <AskAiCitedPage, int>{};
  final earliest = <AskAiCitedPage, int>{};
  final pages = <AskAiCitedPage>[];
  for (final citation in citations) {
    final page = citation.pageNumber;
    if (page == null || page < 1) continue;
    final key = AskAiCitedPage(
      materialId: citation.materialId,
      page: page,
      materialTitle: citation.materialTitle,
    );
    if (!weight.containsKey(key)) pages.add(key);
    weight[key] = (weight[key] ?? 0) + (mentions[citation.order] ?? 0);
    // A citation the text never mentions (should not happen: the server only keeps cited ones)
    // sorts after every mentioned one.
    final at = firstSeen[citation.order] ?? text.length + citation.order;
    earliest[key] = earliest[key] == null || at < earliest[key]! ? at : earliest[key]!;
  }

  pages.sort((a, b) {
    final byWeight = weight[b]!.compareTo(weight[a]!);
    return byWeight != 0 ? byWeight : earliest[a]!.compareTo(earliest[b]!);
  });
  return pages.take(max).toList(growable: false);
}
