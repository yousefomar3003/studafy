import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";
import {
  APPROVED_TIMETABLE_KEY_ROOT,
  CLASSES_KEY_ROOT,
  COURSES_KEY,
  ENROLLMENT_COUNTS_KEY_ROOT,
  SUBJECTS_KEY,
  TEACHER_CONTACTS_KEY,
} from "../school/queries";

import type { Class, TeacherContact } from "../../admin/timetable/queries";
import type { Course, Subject } from "../school/queries";
import type { components } from "@studafy/api-client";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

export type CreateClassInput = components["schemas"]["CreateClassBody"];
export type UpdateClassInput = components["schemas"]["UpdateClassBody"];
export type CreateSubjectInput = components["schemas"]["CreateSubjectBody"];
export type CreateCourseInput = components["schemas"]["CreateCourseBody"];
export type CreateTeacherInput = components["schemas"]["CreateTeacherBody"];
export type GenerateClassesResult = components["schemas"]["GenerateClassesResult"];
export type CopyClassesResult = components["schemas"]["CopyClassesFromTermResult"];
/** Language of the names the API writes into new class codes: the user's own. */
export type NameLocale = "en" | "ar";

/**
 * Everything keyed on classes: the principal's per-term lists, the timetable builder's class
 * palette, a section's class list, and every timetable slot (which carries its class's code and
 * section). Moving a class into a section enrols that section's students, so enrolment counts move too.
 */
const CLASS_KEY_ROOTS: readonly QueryKey[] = [
  CLASSES_KEY_ROOT,
  ["timetable", "classes"],
  ["sections", "classes"],
  ["timetable", "slots"],
  APPROVED_TIMETABLE_KEY_ROOT,
  ENROLLMENT_COUNTS_KEY_ROOT,
];

function invalidateClasses(queryClient: QueryClient) {
  return Promise.all(
    CLASS_KEY_ROOTS.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}

// ---------------------------------------------------------------------------
// Classes
// ---------------------------------------------------------------------------

/** 409 on a code already used in the school; 404 when the section isn't in the class's year. */
export function useCreateClass() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateClassInput): Promise<Class> => {
      const { data } = await api.POST("/api/academics/classes", { body });
      if (!data) throw new Error("Class creation returned no data.");
      return data as Class;
    },
    onSuccess: () => invalidateClasses(queryClient),
  });
}

/** Course, year and term are fixed once a class exists; the body carries only what changed. */
export function useUpdateClass() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      classId,
      body,
    }: {
      classId: string;
      body: UpdateClassInput;
    }): Promise<Class> => {
      const { data } = await api.PATCH("/api/academics/classes/{classId}", {
        params: { path: { classId } },
        body,
      });
      if (!data) throw new Error("Class update returned no data.");
      return data as Class;
    },
    onSuccess: () => invalidateClasses(queryClient),
  });
}

/** Hard-deletes a class without enrolments; one with enrolments is cancelled instead. */
export function useDeleteClass() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (classId: string): Promise<void> => {
      await api.DELETE("/api/academics/classes/{classId}", { params: { path: { classId } } });
    },
    onSuccess: () => invalidateClasses(queryClient),
  });
}

// ---------------------------------------------------------------------------
// Bulk set-up for a term: from teacher assignments, or copied from another term
// ---------------------------------------------------------------------------

export interface GenerateClassesInput {
  termId: string;
  locale: NameLocale;
}

function postGenerateClasses(input: GenerateClassesInput, dryRun: boolean) {
  return api.POST("/api/academics/classes/generate", {
    body: { term_id: input.termId, locale: input.locale, dry_run: dryRun },
  });
}

/** What generating the term's classes would create, worked out by the API without writing
 * anything (`dry_run`). Disabled while `input` is null (dialog closed). */
export function useGenerateClassesPreview(input: GenerateClassesInput | null) {
  return useQuery({
    queryKey: ["classes-generate-preview", input?.termId, input?.locale],
    enabled: input !== null,
    staleTime: 0,
    gcTime: 0,
    queryFn: async (): Promise<GenerateClassesResult> => {
      const { data } = await postGenerateClasses(input!, true);
      if (!data) throw new Error("Class preview returned no data.");
      return data as GenerateClassesResult;
    },
  });
}

/** Creates a class for every section subject with a teacher and no class yet this term. */
export function useGenerateClasses() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: GenerateClassesInput): Promise<GenerateClassesResult> => {
      const { data } = await postGenerateClasses(input, false);
      if (!data) throw new Error("Class generation returned no data.");
      return data as GenerateClassesResult;
    },
    // New courses may have been added to the catalog too.
    onSuccess: () =>
      Promise.all([
        invalidateClasses(queryClient),
        queryClient.invalidateQueries({ queryKey: COURSES_KEY }),
      ]),
  });
}

export interface CopyClassesInput {
  sourceTermId: string;
  targetTermId: string;
  locale: NameLocale;
}

function postCopyClasses(input: CopyClassesInput, dryRun: boolean) {
  return api.POST("/api/academics/classes/copy-from-term", {
    body: {
      source_term_id: input.sourceTermId,
      target_term_id: input.targetTermId,
      locale: input.locale,
      dry_run: dryRun,
    },
  });
}

/** What copying another term's classes would create (`dry_run`). Disabled while `input` is null. */
export function useCopyClassesPreview(input: CopyClassesInput | null) {
  return useQuery({
    queryKey: ["classes-copy-preview", input?.sourceTermId, input?.targetTermId, input?.locale],
    enabled: input !== null,
    staleTime: 0,
    gcTime: 0,
    queryFn: async (): Promise<CopyClassesResult> => {
      const { data } = await postCopyClasses(input!, true);
      if (!data) throw new Error("Class copy preview returned no data.");
      return data as CopyClassesResult;
    },
  });
}

/** Copies another term's classes into the target term. */
export function useCopyClasses() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CopyClassesInput): Promise<CopyClassesResult> => {
      const { data } = await postCopyClasses(input, false);
      if (!data) throw new Error("Class copy returned no data.");
      return data as CopyClassesResult;
    },
    onSuccess: () => invalidateClasses(queryClient),
  });
}

// ---------------------------------------------------------------------------
// Course catalog
// ---------------------------------------------------------------------------

export function useCreateSubject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateSubjectInput): Promise<Subject> => {
      const { data } = await api.POST("/api/academics/subjects", { body });
      if (!data) throw new Error("Subject creation returned no data.");
      return data as Subject;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SUBJECTS_KEY }),
  });
}

export function useCreateCourse() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      subjectId,
      body,
    }: {
      subjectId: string;
      body: CreateCourseInput;
    }): Promise<Course> => {
      const { data } = await api.POST("/api/academics/subjects/{subjectId}/courses", {
        params: { path: { subjectId } },
        body,
      });
      if (!data) throw new Error("Course creation returned no data.");
      return data as Course;
    },
    onSuccess: (course) => {
      // Add it to the cached catalog right away so a form can select it before the refetch lands.
      queryClient.setQueryData<Course[]>(COURSES_KEY, (courses) =>
        courses && !courses.some((existing) => existing.id === course.id)
          ? [...courses, course]
          : courses,
      );
      return queryClient.invalidateQueries({ queryKey: COURSES_KEY });
    },
  });
}

/** `POST /api/teachers`: a teacher with a linked account and the INSTRUCTOR role (teacher:create). */
export function useCreateTeacher() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateTeacherInput): Promise<TeacherContact> => {
      const { data } = await api.POST("/api/teachers", { body });
      if (!data) throw new Error("Teacher creation returned no data.");
      return {
        id: data.id,
        user_id: data.user_id,
        employee_number: data.employee_number,
        display_name: body.display_name ?? data.employee_number,
      };
    },
    onSuccess: (teacher) => {
      // Add it to the cached list right away so a form can select it before the refetch lands.
      queryClient.setQueryData<TeacherContact[]>(TEACHER_CONTACTS_KEY, (teachers) =>
        teachers && !teachers.some((existing) => existing.id === teacher.id)
          ? [...teachers, teacher]
          : teachers,
      );
      return queryClient.invalidateQueries({ queryKey: TEACHER_CONTACTS_KEY });
    },
  });
}
