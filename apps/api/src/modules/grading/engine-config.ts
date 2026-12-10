import { useGradingErrors } from "@studafy/grades-reporting/grading/errors";

import { CodedHttpException } from "../../coded-http-exception";

/**
 * The grading engine's configuration loaders live in @studafy/grades-reporting, shared with the
 * progress report worker. Inside the API they throw the API's own coded error, which the error
 * handler and the savepoint batches (quick setup, curriculum templates) recognise.
 */
useGradingErrors((status, code, message) => new CodedHttpException(status, code, message));

export * from "@studafy/grades-reporting/grading/engine-config";
