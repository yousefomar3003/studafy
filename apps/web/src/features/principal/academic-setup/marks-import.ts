import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";

import { gradingKeys } from "./queries";

import type { components } from "@studafy/api-client";

/**
 * Import marks from Excel: the template of a section's subject (one term or all of it), an upload
 * that returns the preview (every change and every cell error), and the confirm that saves the
 * preview's changes as if they had been typed. Nothing is cached: a preview is the server's.
 */

export type MarksImport = components["schemas"]["MarksImport"];
export type MarksImportIssue = MarksImport["issues"][number];
export type MarksImportStudent = MarksImport["students"][number];
export type ConfirmMarksImportResult = components["schemas"]["ConfirmMarksImportResult"];

export interface MarksImportTarget {
  sectionId: string;
  subjectId: string;
}

/** The file name the API gave the template, or a plain one. */
export function templateFileName(disposition: string | null): string {
  const match = disposition ? /filename="([^"]+)"/.exec(disposition) : null;
  return match?.[1] ?? "marks.xlsx";
}

/** The template, in the page's language, fetched with the session's token. */
export async function fetchMarksTemplate(
  target: MarksImportTarget,
  termId: string | null,
  lang: "en" | "ar",
): Promise<{ blob: Blob; fileName: string }> {
  const { data, response } = await api.GET(
    "/api/grading/sections/{sectionId}/subjects/{subjectId}/mark-imports/template",
    {
      params: {
        path: { sectionId: target.sectionId, subjectId: target.subjectId },
        query: { ...(termId ? { term_id: termId } : {}), lang },
      },
      parseAs: "blob",
    },
  );
  if (!data) throw new Error("Template unavailable");
  return {
    blob: data as unknown as Blob,
    fileName: templateFileName(response?.headers.get("Content-Disposition") ?? null),
  };
}

/** The file's bytes as base64, for the JSON upload. */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export function useUploadMarksImport() {
  return useMutation({
    mutationFn: async ({ target, file }: { target: MarksImportTarget; file: File }) => {
      const { data } = await api.POST(
        "/api/grading/sections/{sectionId}/subjects/{subjectId}/mark-imports",
        {
          params: { path: { sectionId: target.sectionId, subjectId: target.subjectId } },
          body: { file_name: file.name || "marks.xlsx", content_base64: await fileToBase64(file) },
        },
      );
      if (!data) throw new Error("Upload returned no data.");
      return data as MarksImport;
    },
  });
}

export function useConfirmMarksImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ target, importId }: { target: MarksImportTarget; importId: string }) => {
      const { data } = await api.POST(
        "/api/grading/sections/{sectionId}/subjects/{subjectId}/mark-imports/{importId}/confirm",
        {
          params: {
            path: { sectionId: target.sectionId, subjectId: target.subjectId, importId },
          },
        },
      );
      if (!data) throw new Error("Confirm returned no data.");
      return data as ConfirmMarksImportResult;
    },
    onSuccess: (_result, { target }) =>
      queryClient.invalidateQueries({
        queryKey: gradingKeys.markSheet(target.sectionId, target.subjectId),
      }),
  });
}
