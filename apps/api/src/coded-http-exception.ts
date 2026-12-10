import { HTTPException } from "hono/http-exception";

import type { ErrorCode } from "@studafy/constants";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export interface CodedHttpExceptionOptions {
  /**
   * Answer with the code's catalog message (apps/api/src/locales, in the caller's Accept-Language)
   * instead of `message`, which then stays in the logs only. For refusals an end user reads as is,
   * such as "not a school day".
   */
  localized?: boolean;
}

/** An authored, client-safe HTTP failure carrying a canonical machine-readable error code. */
export class CodedHttpException extends HTTPException {
  readonly code: ErrorCode;
  readonly localized: boolean;

  constructor(
    status: ContentfulStatusCode,
    code: ErrorCode,
    message: string,
    options: CodedHttpExceptionOptions = {},
  ) {
    super(status, { message });
    this.code = code;
    this.localized = options.localized ?? false;
  }
}
