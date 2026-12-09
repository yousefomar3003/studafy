import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/features/ai/domain/exam.dart';

Map<String, Object?> _citation() => {
  'chunk_id': 'chunk-1',
  'material_id': 'material-1',
  'material_title': 'Cell Biology',
  'page_number': 4,
  'section_title': 'Osmosis',
};

Map<String, Object?> _mcqReview({
  String? submittedAnswer = 'b',
  bool isCorrect = false,
  Object? explanation = 'Water moves toward the higher solute concentration.',
}) => {
  'item_id': 'item-1',
  'order': 1,
  'type': 'mcq',
  'prompt': 'Which way does water move in osmosis?',
  'options': [
    {'id': 'a', 'text': 'Toward more solute'},
    {'id': 'b', 'text': 'Toward less solute'},
  ],
  'submitted_answer': submittedAnswer,
  'correct_option_id': 'a',
  'correct_answer': 'Toward more solute',
  'is_correct': isCorrect,
  'graded_by': 'exact',
  'explanation': explanation,
  'citation': _citation(),
};

Map<String, Object?> _shortReview({Object? gradedBy = 'ai', String? submittedAnswer}) => {
  'item_id': 'item-2',
  'order': 2,
  'type': 'short_answer',
  'prompt': 'Name the organelle that makes ATP.',
  'options': null,
  'submitted_answer': submittedAnswer,
  'correct_option_id': null,
  'correct_answer': 'Mitochondria',
  'is_correct': true,
  'graded_by': gradedBy,
  'explanation': null,
  'citation': _citation(),
};

Map<String, Object?> _report({List<Map<String, Object?>>? items}) => {
  'correct_count': 1,
  'total_items': 2,
  'percentage': 50,
  'topics': const <Object?>[],
  'items': ?items,
};

void main() {
  group('ExamReviewItem.fromJson', () {
    test('parses an MCQ review with its key, explanation and citation', () {
      final item = ExamReviewItem.fromJson(_mcqReview());

      expect(item.itemId, 'item-1');
      expect(item.order, 1);
      expect(item.type, ExamItemType.mcq);
      expect(item.options!.map((o) => o.id), ['a', 'b']);
      expect(item.submittedAnswer, 'b');
      expect(item.correctOptionId, 'a');
      expect(item.correctAnswer, 'Toward more solute');
      expect(item.isCorrect, isFalse);
      expect(item.gradedBy, ExamGradingMethod.exact);
      expect(item.explanation, 'Water moves toward the higher solute concentration.');
      expect(item.citation.pageNumber, 4);
      expect(item.citation.sectionTitle, 'Osmosis');
    });

    test('shows the chosen option text, not its id, as the MCQ answer', () {
      expect(ExamReviewItem.fromJson(_mcqReview()).submittedAnswerText, 'Toward less solute');
    });

    test('falls back to the raw id when the chosen option is missing', () {
      expect(ExamReviewItem.fromJson(_mcqReview(submittedAnswer: 'z')).submittedAnswerText, 'z');
    });

    test('has no answer text for an unanswered item', () {
      expect(
        ExamReviewItem.fromJson(_mcqReview(submittedAnswer: null)).submittedAnswerText,
        isNull,
      );
    });

    test('a short answer reads back as typed and keeps the AI grading method', () {
      final item = ExamReviewItem.fromJson(_shortReview(submittedAnswer: 'the mitochondrion'));

      expect(item.type, ExamItemType.shortAnswer);
      expect(item.options, isNull);
      expect(item.submittedAnswerText, 'the mitochondrion');
      expect(item.gradedBy, ExamGradingMethod.ai);
    });

    test('a null, blank or whitespace explanation is hidden as null', () {
      expect(ExamReviewItem.fromJson(_mcqReview(explanation: null)).explanation, isNull);
      expect(ExamReviewItem.fromJson(_mcqReview(explanation: '   ')).explanation, isNull);
      expect(ExamReviewItem.fromJson(_mcqReview(explanation: '  Why.  ')).explanation, 'Why.');
    });

    test('an unknown or missing grading method reads as exact', () {
      expect(
        ExamReviewItem.fromJson(_shortReview(gradedBy: null)).gradedBy,
        ExamGradingMethod.exact,
      );
      expect(
        ExamReviewItem.fromJson(_shortReview(gradedBy: 'human')).gradedBy,
        ExamGradingMethod.exact,
      );
    });
  });

  group('ExamReport.fromJson', () {
    test('parses the review items in order', () {
      final report = ExamReport.fromJson(_report(items: [_mcqReview(), _shortReview()]));

      expect(report.items.map((item) => item.order), [1, 2]);
    });

    test('an older server without items yields an empty review', () {
      final report = ExamReport.fromJson(_report());

      expect(report.items, isEmpty);
      expect(report.correctCount, 1);
    });
  });
}
