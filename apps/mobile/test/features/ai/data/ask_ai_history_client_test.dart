import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/features/ai/data/ask_ai_history_client.dart';
import 'package:studafy_mobile/src/features/ai/domain/ask_ai_conversation.dart';

/// Answers every request with [body].
class _JsonAdapter implements HttpClientAdapter {
  _JsonAdapter(this.body);

  final Map<String, dynamic> body;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    return ResponseBody.fromString(
      jsonEncode(body),
      200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  test('a reopened turn is unescaped, so its formulas read as written', () async {
    // What the API returns for a turn it stored through `sanitizePlainText`.
    final dio = Dio(BaseOptions(baseUrl: 'https://api.test'))
      ..httpClientAdapter = _JsonAdapter({
        'id': 'c1',
        'messages': [
          {
            'id': 'm1',
            'question': 'Is 2 &lt; 3?',
            'answer': r'Yes: $2 &lt; 3$ and $\begin{aligned} a &amp;= b \end{aligned}$ [1]',
            'citations': <Object>[],
          },
        ],
      });

    final conversation = await AskAiHistoryClient(dio).get(studentId: 's1', conversationId: 'c1');
    final turn = conversation.turns.single;

    expect(turn.question, 'Is 2 < 3?');
    expect((turn.answer as AskAiAnswerComplete).text, r'Yes: $2 < 3$ and $\begin{aligned} a &= b \end{aligned}$ [1]');
  });
}
