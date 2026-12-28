import { Button, Card } from "@studafy/ui";
import { useQuery } from "@tanstack/react-query";
import { useState, type ComponentProps, type PropsWithChildren } from "react";

import { Loading } from "../../../components/Loading";
import { api } from "../../../lib/api";
import { useSessionStore } from "../../../lib/auth";
import { useFormatters, useTranslation } from "../../../lib/i18n";
import { LegalAcceptanceScreen } from "../legal/LegalAcceptanceScreen";

import { StoreSubscriptionWarning } from "./StoreSubscriptionWarning";

import "./account-gate.css";

/**
 * Wraps each authenticated layout inside `RequireAuth` (app/routes.tsx). Holds back the guarded content while the signed-in account has a deletion scheduled (its 14-day
 * grace period). The API confines such a session to reading its profile, cancelling the deletion
 * and logging out, so the page offers exactly those two actions instead of a portal whose every
 * request would be refused. Mirrors the mobile app's DeletionPendingScreen.
 *
 * It also holds the content back until the user accepts the current Terms of Service and Privacy
 * Policy (LegalAcceptanceScreen), the same way and for the same reason: the API refuses the session
 * everything else until then.
 *
 * Shares the `account-profile` query key with the home header, so the profile is fetched once.
 * A failed profile load lets the content through: the API still enforces the restriction. It must
 * then stay through. The header inside asks for the same profile again, which puts the query back to
 * pending; showing the loader for that would unmount the header, fail, mount it again, and so on,
 * refetching the whole portal in a tight loop.
 *
 * Cancelling reloads the page: that restores the session from the refresh cookie, which mints an
 * access token without the `deletion_pending` claim.
 */
export function DeletionPendingGate({ children }: PropsWithChildren) {
  const profile = useQuery({
    queryKey: ["account-profile"],
    queryFn: async () => {
      const { data } = await api.GET("/api/account/profile");
      return data ?? null;
    },
    staleTime: 5 * 60_000,
  });

  // Survives the refetch, unlike `isError`.
  const hasFailed = profile.errorUpdateCount > 0;
  if (profile.isPending && !hasFailed) return <Loading />;
  const scheduledFor = profile.data?.deletion_scheduled_for;
  if (scheduledFor) {
    return (
      <div className="account-gate">
        <DeletionPending
          scheduledFor={scheduledFor}
          storeSubscriptions={profile.data?.active_store_subscriptions}
        />
      </div>
    );
  }
  // Next, the legal documents (000188): until the user accepts the current versions, the API
  // allows only accepting, deleting the account and signing out.
  const legal = profile.data?.legal_acceptance;
  if (legal?.required) {
    return (
      <div className="account-gate">
        <LegalAcceptanceScreen versions={legal} isUpdate={legal.accepted_at !== null} />
      </div>
    );
  }
  return <>{children}</>;
}

function DeletionPending({
  scheduledFor,
  storeSubscriptions,
}: {
  scheduledFor: string;
  storeSubscriptions: ComponentProps<typeof StoreSubscriptionWarning>["subscriptions"];
}) {
  const { t } = useTranslation();
  const { formatDate } = useFormatters();
  const store = useSessionStore();
  const [cancelling, setCancelling] = useState(false);
  const [failed, setFailed] = useState(false);

  async function cancel() {
    setCancelling(true);
    setFailed(false);
    const { error } = await api.DELETE("/api/account/deletion");
    if (error) {
      setCancelling(false);
      setFailed(true);
      return;
    }
    window.location.reload();
  }

  return (
    <Card as="section" aria-labelledby="deletion-pending-heading">
      <Card.Header>
        <h1 id="deletion-pending-heading">{t("accountDeletion.pendingGateTitle")}</h1>
      </Card.Header>
      <Card.Body>
        <p role="status">
          {t("accountDeletion.pendingGateBody", { date: formatDate(new Date(scheduledFor)) })}
        </p>
        {failed ? <p role="alert">{t("accountDeletion.pendingGateFailed")}</p> : null}
        <StoreSubscriptionWarning subscriptions={storeSubscriptions} />
        <div className="account-gate__actions">
          <Button type="button" onClick={() => void cancel()} disabled={cancelling}>
            {t("accountDeletion.pendingGateCancel")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void store.logout()}
            disabled={cancelling}
          >
            {t("accountDeletion.pendingGateSignOut")}
          </Button>
        </div>
      </Card.Body>
    </Card>
  );
}
