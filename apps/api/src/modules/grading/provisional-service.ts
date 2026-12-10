// Installs the API's grading errors before the shared code below can throw one.
import "./engine-config";

/**
 * A family's term result: the finalized one, or before that the provisional result so far. Shared
 * with the progress report worker, so the PDF prints exactly what the apps show.
 */
export * from "@studafy/grades-reporting/grading/provisional";
