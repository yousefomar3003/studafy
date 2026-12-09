import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/features/ai/domain/ask_ai_conversation.dart';
import 'package:studafy_mobile/src/features/ai/domain/ask_ai_page_image.dart';

AskAiCitation _citation(int order, String materialId, int? page, {String? title}) => AskAiCitation(
  order: order,
  chunkId: 'c$order',
  materialId: materialId,
  materialTitle: title,
  pageNumber: page,
);

void main() {
  test('the most-cited page comes first, and at most two are kept', () {
    final pages = rankCitedPages('A [1]. B [2]. C [2]. D [3] [3] [3].', [
      _citation(1, 'm1', 4),
      _citation(2, 'm1', 9),
      _citation(3, 'm2', 1),
    ]);

    expect(pages, const [
      AskAiCitedPage(materialId: 'm2', page: 1),
      AskAiCitedPage(materialId: 'm1', page: 9),
    ]);
  });

  test('chunks on the same page count together, so the page shows once', () {
    final pages = rankCitedPages('A [1]. B [2]. C [3]. D [3].', [
      _citation(1, 'm1', 4, title: 'Unit 1'),
      _citation(2, 'm1', 4, title: 'Unit 1'),
      _citation(3, 'm1', 7, title: 'Unit 1'),
    ]);

    expect(pages, const [
      AskAiCitedPage(materialId: 'm1', page: 4),
      AskAiCitedPage(materialId: 'm1', page: 7),
    ]);
    expect(pages.first.materialTitle, 'Unit 1');
  });

  test('ties keep the order the answer mentions them in', () {
    final pages = rankCitedPages('First [2], then [1].', [
      _citation(1, 'm1', 4),
      _citation(2, 'm2', 8),
    ]);

    expect(pages.map((p) => p.materialId), ['m2', 'm1']);
  });

  test('citations without a page never qualify', () {
    expect(
      rankCitedPages('A [1] [1]. B [2].', [_citation(1, 'm1', null), _citation(2, 'm2', 3)]),
      const [AskAiCitedPage(materialId: 'm2', page: 3)],
    );
    expect(rankCitedPages('A [1].', [_citation(1, 'm1', null)]), isEmpty);
    expect(rankCitedPages('No citations.', const []), isEmpty);
  });
}
