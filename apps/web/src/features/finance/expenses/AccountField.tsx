import { Input, Select } from "@studafy/ui";

import { useTranslation } from "../../../lib/i18n";

import type { ExpenseAccountOptions } from "./queries";
import type { SelectOption } from "@studafy/ui";

type Account = ExpenseAccountOptions["expense_accounts"][number];

export interface AccountFieldProps {
  label: string;
  /** ERPNext's accounts, or undefined while they load or when ERPNext could not list them. */
  accounts: readonly Account[] | undefined;
  /** True when listing failed: the field falls back to typing the account's ERPNext name. */
  failed: boolean;
  value: string;
  onChange: (value: string) => void;
  helperText?: string;
  disabled?: boolean;
}

/**
 * An ERPNext account picked from the company's own chart of accounts. Account docnames carry the
 * company's abbreviation ("Rent - ABC"), which nobody types correctly from memory, so the list is
 * the normal path; typing the name is only the fallback when ERPNext cannot be asked.
 */
export function AccountField({
  label,
  accounts,
  failed,
  value,
  onChange,
  helperText,
  disabled,
}: AccountFieldProps) {
  const { t } = useTranslation();

  if (!accounts) {
    return (
      <Input
        label={label}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        maxLength={200}
        disabled={disabled || !failed}
        helperText={failed ? t("finance.expenses.new.accountsError") : helperText}
        required
      />
    );
  }

  const options: SelectOption<string>[] = [
    { value: "", label: t("finance.expenses.new.selectAccount") },
    ...accounts.map((account) => ({ value: account.name, label: account.account_name })),
  ];
  // A stored value no longer in the list (a renamed or disabled account) still shows as itself.
  if (value && !accounts.some((account) => account.name === value)) {
    options.push({ value, label: value });
  }

  return (
    <Select
      label={label}
      options={options}
      value={value}
      onChange={onChange}
      helperText={helperText}
      disabled={disabled}
    />
  );
}
