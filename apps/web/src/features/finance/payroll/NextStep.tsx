import { Button } from "@studafy/ui";

import { LinkButton } from "../../../components/LinkButton";

import type { ReactNode } from "react";

interface NextStepProps {
  title: string;
  children: ReactNode;
  /** The next step: a link to another page, or a button on this one. */
  action?: { label: string; href: string } | { label: string; onClick: () => void };
  /** Primary by default; secondary when another button on the page is the main one. */
  emphasis?: "primary" | "secondary";
}

/**
 * An empty or not-yet-set-up state that says what to do next, with that step as its button, the
 * same on every payroll page and on the staff member's own payslips.
 */
export function NextStep({ title, children, action, emphasis = "primary" }: NextStepProps) {
  return (
    <section className="payroll__next-step" aria-label={title}>
      <div>
        <h2>{title}</h2>
        <p>{children}</p>
      </div>
      {action && "href" in action ? (
        <LinkButton href={action.href} variant={emphasis}>
          {action.label}
        </LinkButton>
      ) : action ? (
        <Button type="button" variant={emphasis} onClick={action.onClick}>
          {action.label}
        </Button>
      ) : null}
    </section>
  );
}
