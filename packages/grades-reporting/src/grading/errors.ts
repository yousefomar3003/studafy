import type { ErrorCode } from "@studafy/constants";

/**
 * How the shared grading loaders report a missing section, grade program or subject configuration.
 *
 * The API installs a factory that builds its own coded HTTP error, so its error handler and the
 * savepoint batches that catch those errors keep working exactly as before. Without one (the
 * workers), a plain Error carrying the same status and code is thrown.
 */
export type GradingErrorFactory = (status: 404, code: ErrorCode, message: string) => Error;

const plainError: GradingErrorFactory = (status, code, message) =>
  Object.assign(new Error(message), { status, code });

let factory: GradingErrorFactory = plainError;

/** Install the error the loaders throw (the API calls this once, as its grading module loads). */
export function useGradingErrors(next: GradingErrorFactory): void {
  factory = next;
}

export function gradingError(status: 404, code: ErrorCode, message: string): Error {
  return factory(status, code, message);
}
