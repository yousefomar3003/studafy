import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/api/error_mapping_interceptor.dart';
import 'package:studafy_mobile/src/features/ai/data/ask_ai_page_image_client.dart';
import 'package:studafy_mobile/src/features/ai/domain/ask_ai_page_image.dart';

/// Answers every request with [status] and [body] (problem+json when it is an error).
class _Adapter implements HttpClientAdapter {
  _Adapter(this.status, this.body);

  final int status;
  final Map<String, dynamic> body;
  final requests = <RequestOptions>[];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    return ResponseBody.fromString(
      jsonEncode(body),
      status,
      headers: {
        Headers.contentTypeHeader: [
          status < 300 ? Headers.jsonContentType : 'application/problem+json',
        ],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

(AskAiPageImageClient, _Adapter) _client(int status, Map<String, dynamic> body) {
  final adapter = _Adapter(status, body);
  final dio = Dio()
    ..httpClientAdapter = adapter
    ..interceptors.add(ErrorMappingInterceptor());
  return (AskAiPageImageClient(dio), adapter);
}

void main() {
  test('asks for the page under the student and material, and reads a ready picture', () async {
    final (client, adapter) = _client(200, {
      'status': 'ready',
      'url': 'https://storage.example/page-3.jpg?sig=1',
      'expires_at': '2026-12-09T10:05:00.000Z',
      'material_title': 'Biology Unit 3',
      'page': 3,
    });

    final result = await client.get(studentId: 's1', materialId: 'm1', page: 3);

    expect(adapter.requests.single.path, '/api/ai/students/s1/materials/m1/pages/3/image');
    expect(result, isA<AskAiPageImageReady>());
    final ready = result as AskAiPageImageReady;
    expect(ready.url, 'https://storage.example/page-3.jpg?sig=1');
    expect(ready.page, 3);
    expect(ready.materialTitle, 'Biology Unit 3');
    expect(ready.expiresAt, DateTime.utc(2026, 12, 9, 10, 5));
  });

  test('reads pending with its retry hint', () async {
    final (client, _) = _client(200, {'status': 'pending', 'retry_after_seconds': 2});

    final result = await client.get(studentId: 's1', materialId: 'm1', page: 3);

    expect(result, isA<AskAiPageImagePending>());
    expect((result as AskAiPageImagePending).retryAfter, const Duration(seconds: 2));
  });

  test('reads unavailable, and treats a 404 the same way', () async {
    final (unavailable, _) = _client(200, {'status': 'unavailable'});
    expect(
      await unavailable.get(studentId: 's1', materialId: 'm1', page: 3),
      isA<AskAiPageImageUnavailable>(),
    );

    final (gone, _) = _client(404, {
      'status': 404,
      'title': 'Not found',
      'code': 'RESOURCE_NOT_FOUND',
    });
    expect(
      await gone.get(studentId: 's1', materialId: 'm1', page: 3),
      isA<AskAiPageImageUnavailable>(),
    );
  });

  test('other errors are thrown for the caller to swallow', () async {
    final (client, _) = _client(403, {'status': 403, 'title': 'Forbidden', 'code': 'FORBIDDEN'});

    expect(client.get(studentId: 's1', materialId: 'm1', page: 3), throwsA(isA<DioException>()));
  });

  test('an unknown status or a ready body without a URL reads as unavailable', () {
    expect(AskAiPageImageClient.parse({'status': 'later'}), isA<AskAiPageImageUnavailable>());
    expect(
      AskAiPageImageClient.parse({'status': 'ready', 'page': 3, 'expires_at': 'x'}),
      isA<AskAiPageImageUnavailable>(),
    );
  });
}
