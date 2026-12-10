import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/api/api_exception.dart';
import 'package:studafy_mobile/src/core/api/error_mapping_interceptor.dart';
import 'package:studafy_mobile/src/features/teacher/data/mark_sheet_client.dart';

import '../mark_sheet_fixtures.dart';
import '../marks_import_fixtures.dart';

/// One canned answer: a status, a body (JSON, or raw bytes) and extra headers.
typedef _Reply = ({int status, Object body, Map<String, List<String>> headers});

/// Answers each request with the next queued [_Reply] and records what was sent.
class _Adapter implements HttpClientAdapter {
  final replies = <_Reply>[];
  final requests = <RequestOptions>[];

  void reply(
    int status,
    Object body, {
    Map<String, List<String>> headers = const {},
  }) => replies.add((status: status, body: body, headers: headers));

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    final next = replies.removeAt(0);
    final bytes = next.body is List<int>
        ? next.body as List<int>
        : utf8.encode(jsonEncode(next.body));
    final contentType = next.body is List<int>
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : next.status < 300
        ? Headers.jsonContentType
        : 'application/problem+json';
    return ResponseBody.fromBytes(
      bytes,
      next.status,
      headers: {
        Headers.contentTypeHeader: [contentType],
        ...next.headers,
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

(MarkSheetClient, _Adapter) _client() {
  final adapter = _Adapter();
  final dio = Dio(BaseOptions(baseUrl: 'https://api.test'))
    ..httpClientAdapter = adapter
    ..interceptors.add(ErrorMappingInterceptor());
  return (MarkSheetClient(dio), adapter);
}

Map<String, Object?> _problem(int status, String code) => {
  'type': 'about:blank',
  'title': code,
  'status': status,
  'code': code,
};

const _base = '/api/grading/sections/sec-1/subjects/sub-math/mark-imports';

void main() {
  group('MarkSheetClient marks import', () {
    test(
      'downloads the template for the term, in the language, with its file name',
      () async {
        final (client, adapter) = _client();
        adapter.reply(
          200,
          [0x50, 0x4b, 0x03, 0x04],
          headers: {
            'content-disposition': [
              'attachment; filename="marks-7A-math-term-1.xlsx"',
            ],
          },
        );

        final template = await client.downloadMarksImportTemplate(
          'sec-1',
          'sub-math',
          termId: 't1',
          lang: 'ar',
        );

        final request = adapter.requests.single;
        expect(request.method, 'GET');
        expect(request.path, '$_base/template');
        expect(request.queryParameters, {'term_id': 't1', 'lang': 'ar'});
        expect(request.responseType, ResponseType.bytes);
        expect(template.bytes, [0x50, 0x4b, 0x03, 0x04]);
        expect(template.fileName, 'marks-7A-math-term-1.xlsx');
      },
    );

    test(
      'the annual template sends no term, and falls back to a plain name',
      () async {
        final (client, adapter) = _client();
        adapter.reply(200, [1, 2, 3]);

        final template = await client.downloadMarksImportTemplate(
          'sec-1',
          'sub-math',
          termId: null,
          lang: 'en',
        );

        expect(adapter.requests.single.queryParameters, {'lang': 'en'});
        expect(template.fileName, 'marks.xlsx');
      },
    );

    test('a template error carries its problem code', () async {
      final (client, adapter) = _client();
      adapter.reply(403, _problem(403, 'AUTHZ_FORBIDDEN'));

      await expectLater(
        client.downloadMarksImportTemplate(
          'sec-1',
          'sub-math',
          termId: 't1',
          lang: 'en',
        ),
        throwsA(
          isA<DioException>().having(
            (error) => error.apiError?.code,
            'code',
            'AUTHZ_FORBIDDEN',
          ),
        ),
      );
    });

    test('uploads the file as base64 and reads the preview', () async {
      final (client, adapter) = _client();
      adapter.reply(201, marksImportJson());
      final bytes = Uint8List.fromList(utf8.encode('PK fake workbook'));

      final preview = await client.uploadMarksImport(
        'sec-1',
        'sub-math',
        fileName: 'marks.xlsx',
        bytes: bytes,
      );

      final request = adapter.requests.single;
      expect(request.method, 'POST');
      expect(request.path, _base);
      expect(request.data, {
        'file_name': 'marks.xlsx',
        'content_base64': base64Encode(bytes),
      });

      expect(preview.id, 'imp-1');
      expect(preview.canConfirm, isTrue);
      expect(preview.termId, 't1');
      expect(preview.expiresAt, DateTime.utc(2026, 12, 11, 8));
      expect(preview.counts.changes, 2);
      expect(preview.counts.unchanged, 3);
      expect(preview.assessment('a-mid')?.column, 'D');
      final omar = preview.students.single;
      expect(omar.name, 'Omar Saleh');
      expect(omar.row, 3);
      expect(omar.changes.first.oldText, isNull);
      expect(omar.changes.first.newText, '64');
      expect(omar.changes.first.newScore, 64);
      expect(omar.changes.last.newStatus, 'absent');
    });

    test('reads issues with both languages', () async {
      final (client, adapter) = _client();
      adapter.reply(201, marksImportJson(withIssues: true));

      final preview = await client.uploadMarksImport(
        'sec-1',
        'sub-math',
        fileName: 'marks.xlsx',
        bytes: Uint8List(4),
      );

      expect(preview.canConfirm, isFalse);
      final issue = preview.issues.first;
      expect(issue.code, 'score_above_max');
      expect(issue.cell, 'D3');
      expect(issue.row, 3);
      expect(issue.message('en'), 'Score 120 is above the maximum of 100.');
      expect(issue.message('ar'), 'الدرجة 120 أعلى من الحد الأقصى 100.');
    });

    test('gets the preview again by id', () async {
      final (client, adapter) = _client();
      adapter.reply(200, marksImportJson());

      final preview = await client.getMarksImport('sec-1', 'sub-math', 'imp-1');

      expect(adapter.requests.single.method, 'GET');
      expect(adapter.requests.single.path, '$_base/imp-1');
      expect(preview.id, 'imp-1');
    });

    test(
      'confirms and returns what was saved with the refreshed sheet',
      () async {
        final (client, adapter) = _client();
        adapter.reply(200, {
          'saved': 2,
          'import': marksImportJson(status: 'confirmed', savedCount: 2),
          'sheet': markSheetJson(),
        });

        final result = await client.confirmMarksImport(
          'sec-1',
          'sub-math',
          'imp-1',
        );

        expect(adapter.requests.single.method, 'POST');
        expect(adapter.requests.single.path, '$_base/imp-1/confirm');
        expect(result.saved, 2);
        expect(result.marksImport.isConfirmed, isTrue);
        expect(result.marksImport.savedCount, 2);
        expect(result.sheet.subjectName, 'Mathematics');
      },
    );

    for (final (status, code) in [
      (400, 'MARKS_IMPORT_INVALID_FILE'),
      (400, 'MARKS_IMPORT_WRONG_TEMPLATE'),
      (409, 'MARKS_IMPORT_TEMPLATE_OUTDATED'),
      (413, 'IMPORT_FILE_TOO_LARGE'),
    ]) {
      test('an upload refused with $code throws it', () async {
        final (client, adapter) = _client();
        adapter.reply(status, _problem(status, code));

        await expectLater(
          client.uploadMarksImport(
            'sec-1',
            'sub-math',
            fileName: 'marks.xlsx',
            bytes: Uint8List(4),
          ),
          throwsA(
            isA<DioException>()
                .having((error) => error.apiError?.code, 'code', code)
                .having((error) => error.apiError?.status, 'status', status),
          ),
        );
      });
    }

    for (final code in [
      'MARKS_IMPORT_HAS_ERRORS',
      'MARKS_IMPORT_STALE',
      'MARKS_IMPORT_EXPIRED',
      'MARKS_LOCKED',
    ]) {
      test('a confirm refused with $code throws it', () async {
        final (client, adapter) = _client();
        adapter.reply(409, _problem(409, code));

        await expectLater(
          client.confirmMarksImport('sec-1', 'sub-math', 'imp-1'),
          throwsA(
            isA<DioException>().having(
              (error) => error.apiError?.code,
              'code',
              code,
            ),
          ),
        );
      });
    }

    test('only the uploader can read a preview: 404 for anyone else', () async {
      final (client, adapter) = _client();
      adapter.reply(404, _problem(404, 'RESOURCE_NOT_FOUND'));

      await expectLater(
        client.getMarksImport('sec-1', 'sub-math', 'imp-1'),
        throwsA(
          isA<DioException>().having(
            (error) => error.apiError?.code,
            'code',
            'RESOURCE_NOT_FOUND',
          ),
        ),
      );
    });
  });
}
