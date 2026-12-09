import 'package:dio/dio.dart';

import '../../../core/api/api_exception.dart';
import '../domain/ask_ai_page_image.dart';

/// Client for the picture of a page an Ask AI answer cited
/// (`apps/api/src/modules/ai/routes/page-image-routes.ts`).
///
/// Hand-written for the same reason as `AskAiHistoryClient`: the `AI` tag is excluded from codegen.
/// Plain buffered JSON, so the shared `ErrorMappingInterceptor` turns a problem+json body into an
/// `ApiException` on the thrown [DioException].
class AskAiPageImageClient {
  AskAiPageImageClient(this._dio);

  final Dio _dio;

  /// The server's answer for page [page] of [materialId]. Asking for a page that is not rendered
  /// yet queues its render and comes back [AskAiPageImagePending]; ask again after its
  /// `retryAfter`.
  ///
  /// A 404 (the material is gone, no longer the student's to reach, or the page is no longer
  /// cited) is reported as [AskAiPageImageUnavailable]: from the card's point of view there is
  /// simply nothing to show. Anything else is thrown.
  Future<AskAiPageImage> get({
    required String studentId,
    required String materialId,
    required int page,
  }) async {
    final Response<Map<String, dynamic>> response;
    try {
      response = await _dio.get<Map<String, dynamic>>(
        '/api/ai/students/$studentId/materials/$materialId/pages/$page/image',
      );
    } on DioException catch (error) {
      if (error.apiError?.status == 404) return const AskAiPageImageUnavailable();
      rethrow;
    }
    return parse(response.data ?? const {});
  }

  /// Reads the `AskAiPageImage` body. An unknown `status`, or a `ready` body missing its URL, reads
  /// as unavailable rather than throwing: a newer server must not break an older app's answers.
  static AskAiPageImage parse(Map<String, dynamic> body) {
    switch (body['status']) {
      case 'ready':
        final url = body['url'];
        final expiresAt = DateTime.tryParse(body['expires_at'] as String? ?? '');
        final page = (body['page'] as num?)?.toInt();
        if (url is! String || url.isEmpty || expiresAt == null || page == null) {
          return const AskAiPageImageUnavailable();
        }
        return AskAiPageImageReady(
          url: url,
          expiresAt: expiresAt,
          page: page,
          materialTitle: body['material_title'] as String?,
        );
      case 'pending':
        final seconds = (body['retry_after_seconds'] as num?)?.toInt() ?? 2;
        return AskAiPageImagePending(retryAfter: Duration(seconds: seconds.clamp(1, 30)));
      default:
        return const AskAiPageImageUnavailable();
    }
  }
}
