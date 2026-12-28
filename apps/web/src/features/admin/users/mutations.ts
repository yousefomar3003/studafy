import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "../../../lib/api";
import { invalidateLinkViews } from "../people-links/queries";

import { USERS_LIST_KEY } from "./queries";

import type { UserWithRoles } from "./queries";
import type { CreateUserValues } from "./schema";
import type { components } from "@studafy/api-client";
import type { AssignableRole, Role } from "@studafy/constants";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

interface UsersListResult {
  users: UserWithRoles[];
  next_cursor: string | null;
}

type Snapshot = [QueryKey, UsersListResult | undefined][];

/**
 * Optimistic-update plumbing shared by every mutation below.
 *
 * A user can appear on any cached filter/cursor combination, so `snapshotUserLists` /
 * `restoreUserLists` operate on every query keyed under `USERS_LIST_KEY` at once (TanStack's
 * multi-query rollback pattern), not just the page currently on screen. `onMutate` snapshots before
 * writing the optimistic patch and returns it as mutation context; `onError` restores it verbatim;
 * `onSettled` invalidates so the next render reconciles with the server regardless of outcome.
 */
function snapshotUserLists(queryClient: QueryClient): Snapshot {
  return queryClient.getQueriesData<UsersListResult>({ queryKey: USERS_LIST_KEY });
}

function restoreUserLists(queryClient: QueryClient, snapshot: Snapshot): void {
  for (const [key, data] of snapshot) {
    queryClient.setQueryData(key, data);
  }
}

function patchUserInLists(
  queryClient: QueryClient,
  userId: string,
  patch: (user: UserWithRoles) => UserWithRoles,
): void {
  queryClient.setQueriesData<UsersListResult>({ queryKey: USERS_LIST_KEY }, (data) => {
    if (!data) return data;
    return { ...data, users: data.users.map((user) => (user.id === userId ? patch(user) : user)) };
  });
}

function invalidateUserLists(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: USERS_LIST_KEY });
}

/**
 * After a profile or status change: every other screen that lists accounts by their user — School
 * members and its counts (`["users", …]`), Staff accounts (`["invitations", …]`), Parents
 * (`["parents", …]`) and Teachers.
 */
function invalidateAccountViews(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ["users"] });
  void queryClient.invalidateQueries({ queryKey: ["invitations"] });
  void queryClient.invalidateQueries({ queryKey: ["parents"] });
  void queryClient.invalidateQueries({ queryKey: ["admin", "teachers"] });
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

/**
 * A locally-generated id for the optimistic row, replaced by the real one once the server responds
 * (or removed on rollback). Prefixed so it can never collide with a real UUID.
 */
function tempId(): string {
  return `optimistic-${crypto.randomUUID()}`;
}

export type CreateUserChild = components["schemas"]["CreateUserChild"];

export function useCreateUser() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (
      values: CreateUserValues & {
        children?: CreateUserChild[];
        records?: components["schemas"]["RecordAnswerInput"][];
      },
    ) => {
      const { data } = await api.POST("/api/users", { body: values });
      if (!data) throw new Error("User creation returned no data.");
      return data;
    },
    onMutate: async (values) => {
      await queryClient.cancelQueries({ queryKey: USERS_LIST_KEY });
      const snapshot = snapshotUserLists(queryClient);

      // New users sort first (the list orders by created_at DESC), so the optimistic row only
      // belongs on whichever cached page has no cursor — i.e. the first page of each filter set.
      const optimistic: UserWithRoles = {
        id: tempId(),
        school_id: "",
        email: values.email,
        display_name: values.display_name ?? null,
        phone: null,
        status: "invited",
        roles: [values.role as Role],
        email_verified_at: null,
        last_login_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      queryClient.setQueriesData<UsersListResult>(
        { queryKey: USERS_LIST_KEY, predicate: (query) => query.queryKey.at(-1) === undefined },
        (data) => (data ? { ...data, users: [optimistic, ...data.users] } : data),
      );

      return { snapshot };
    },
    onError: (_error, _values, context) => {
      if (context) restoreUserLists(queryClient, context.snapshot);
    },
    onSettled: (_data, _error, values) => {
      invalidateUserLists(queryClient);
      if (values.children?.length) {
        invalidateLinkViews(queryClient);
        // Each child's Guardians tab now lists the new parent.
        void queryClient.invalidateQueries({ queryKey: ["students", "detail"] });
      }
    },
  });
}

// ---------------------------------------------------------------------------
// Update profile (display name)
// ---------------------------------------------------------------------------

export interface UpdateUserVariables {
  userId: string;
  display_name?: string;
  /** Null removes the phone; omitted leaves it as it is. */
  phone?: string | null;
}

export function useUpdateUser() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ userId, ...body }: UpdateUserVariables) => {
      const { data } = await api.PATCH("/api/users/{userId}", {
        params: { path: { userId } },
        body,
      });
      return data;
    },
    onMutate: async ({ userId, ...changes }) => {
      await queryClient.cancelQueries({ queryKey: USERS_LIST_KEY });
      const snapshot = snapshotUserLists(queryClient);
      patchUserInLists(queryClient, userId, (user) => ({ ...user, ...changes }));
      return { snapshot };
    },
    onError: (_error, _vars, context) => {
      if (context) restoreUserLists(queryClient, context.snapshot);
    },
    onSettled: () => {
      invalidateUserLists(queryClient);
      invalidateAccountViews(queryClient);
    },
  });
}

// ---------------------------------------------------------------------------
// Role assignment
// ---------------------------------------------------------------------------

export interface UpdateUserRoleVariables {
  userId: string;
  role: AssignableRole;
}

export function useUpdateUserRole() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ userId, role }: UpdateUserRoleVariables) => {
      const { data } = await api.PATCH("/api/users/{userId}/role", {
        params: { path: { userId } },
        body: { role },
      });
      return data;
    },
    onMutate: async ({ userId, role }) => {
      await queryClient.cancelQueries({ queryKey: USERS_LIST_KEY });
      const snapshot = snapshotUserLists(queryClient);
      patchUserInLists(queryClient, userId, (user) => ({ ...user, roles: [role] }));
      return { snapshot };
    },
    onError: (_error, _vars, context) => {
      if (context) restoreUserLists(queryClient, context.snapshot);
    },
    onSettled: () => invalidateUserLists(queryClient),
  });
}

// ---------------------------------------------------------------------------
// Deactivate
// ---------------------------------------------------------------------------

export function useDeactivateUser() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (userId: string) => {
      const { data } = await api.PATCH("/api/users/{userId}/deactivate", {
        params: { path: { userId } },
      });
      if (!data) throw new Error("Deactivation returned no data.");
      return data;
    },
    onMutate: async (userId) => {
      await queryClient.cancelQueries({ queryKey: USERS_LIST_KEY });
      const snapshot = snapshotUserLists(queryClient);
      patchUserInLists(queryClient, userId, (user) => ({ ...user, status: "suspended" }));
      return { snapshot };
    },
    onError: (_error, _userId, context) => {
      if (context) restoreUserLists(queryClient, context.snapshot);
    },
    onSettled: () => {
      invalidateUserLists(queryClient);
      invalidateAccountViews(queryClient);
    },
  });
}

// ---------------------------------------------------------------------------
// Reactivate
// ---------------------------------------------------------------------------

/**
 * Undoes a deactivation: `PATCH /api/users/{userId}` with `status: "active"` (`user:update`). The
 * sessions the deactivation ended stay ended; the user signs in again.
 */
export function useReactivateUser() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (userId: string) => {
      const { data } = await api.PATCH("/api/users/{userId}", {
        params: { path: { userId } },
        body: { status: "active" },
      });
      if (!data) throw new Error("Reactivation returned no data.");
      return data;
    },
    onMutate: async (userId) => {
      await queryClient.cancelQueries({ queryKey: USERS_LIST_KEY });
      const snapshot = snapshotUserLists(queryClient);
      patchUserInLists(queryClient, userId, (user) => ({ ...user, status: "active" }));
      return { snapshot };
    },
    onError: (_error, _userId, context) => {
      if (context) restoreUserLists(queryClient, context.snapshot);
    },
    onSettled: () => {
      invalidateUserLists(queryClient);
      invalidateAccountViews(queryClient);
    },
  });
}
