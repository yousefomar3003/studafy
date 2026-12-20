"""Per-site setup the Studafy API depends on, run with `bench --site <site> execute`.

`bench new-site` only creates an empty Frappe site. Before apps/api can use it, every school's site
also needs:

- `complete_setup` -- ERPNext's setup wizard finished: the school's Company (with its chart of
  accounts, fiscal year and currency), which every finance call and report is scoped to.
- `set_integration_key` -- the integration user apps/api authenticates as. apps/api holds ONE
  credential for every school's site (`ERPNEXT_API_KEY`, "<api_key>:<api_secret>", sent as
  `Authorization: token ...`; the Host header picks the site), so the same key and secret are set on
  each site.

Both are idempotent, so re-running a site's setup is safe. `load_finance_demo` is local-only sample
data (`bun run erpnext:site`); production sites never run it.

Run from the bench's `sites` directory as a module, not through `bench execute` (which swallows the
real exception and reports a misleading NameError instead):

    cd sites && ../env/bin/python -m erpnext_seed.provision <site> setup --company "..." ...

An operator runs it on a hosted bench; apps/api/scripts/init-local-erpnext.ts runs it locally. The integration credential is read from the
STUDAFY_ERPNEXT_API_KEY environment variable ("<api_key>:<api_secret>"), never from the command
line, so it does not land in shell history or the process list.
"""

import argparse
import hashlib
import hmac
import datetime
import os
import sys

import frappe

INTEGRATION_USER = "integration@studafy.app"
INTEGRATION_ROLES = (
    "System Manager",
    "Accounts Manager",
    "Accounts User",
    "Education Manager",
    "Academics User",
    "Purchase User",
    # Finance adds, renames and disables the school's Suppliers from Studafy (000309); in ERPNext
    # only the Purchase Master Manager may create or change a Supplier.
    "Purchase Master Manager",
    # Creating a Fee Category creates its Item (education's Fee Category.after_insert), and the fee
    # structure, the invoice lines and the Student AI line all name one; without this role ERPNext
    # refuses with "No permission for Item" and no school can set up its fees.
    "Item Manager",
)


def complete_setup(company_name, company_abbr, currency, country, timezone="Asia/Amman"):
    """Run ERPNext's setup wizard once, creating the school's Company. Returns the company name."""
    if frappe.is_setup_complete():
        existing = frappe.db.get_single_value("Global Defaults", "default_company")
        print(f"setup already complete (company: {existing})")
        return existing

    from frappe.desk.page.setup_wizard.setup_wizard import setup_complete

    year = datetime.date.today().year
    setup_complete(
        {
            "language": "English",
            "country": country,
            "timezone": timezone,
            "currency": currency,
            "full_name": "Studafy Administrator",
            "company_name": company_name,
            "company_abbr": company_abbr,
            "chart_of_accounts": "Standard",
            "fy_start_date": f"{year}-01-01",
            "fy_end_date": f"{year}-12-31",
            "setup_demo": 0,
        }
    )
    frappe.db.commit()
    print(f"setup complete (company: {company_name})")
    return company_name


def resolve_country(country_code):
    """ERPNext's Country record for an ISO 3166-1 alpha-2 code (Frappe stores `code` lowercase)."""
    code = (country_code or "").strip().lower()
    if len(code) != 2 or not code.isalpha():
        sys.exit(f"--country-code must be an ISO 3166-1 alpha-2 code, got {country_code!r}")
    name = frappe.db.get_value("Country", {"code": code}, "name")
    if not name:
        sys.exit(f"no Country with code {code.upper()!r} on this site")
    return name


def set_integration_key(api_key, api_secret):
    """Create or update the integration user and give it the shared Studafy API credential."""
    if frappe.db.exists("User", INTEGRATION_USER):
        user = frappe.get_doc("User", INTEGRATION_USER)
    else:
        user = frappe.get_doc(
            {
                "doctype": "User",
                "email": INTEGRATION_USER,
                "first_name": "Studafy Integration",
                "user_type": "System User",
                "send_welcome_email": 0,
            }
        )
        user.insert(ignore_permissions=True)

    present = {row.role for row in user.roles}
    for role in INTEGRATION_ROLES:
        if role not in present and frappe.db.exists("Role", role):
            user.append("roles", {"role": role})

    user.api_key = api_key
    user.api_secret = api_secret
    user.save(ignore_permissions=True)
    frappe.db.commit()
    print(f"integration key set on {INTEGRATION_USER}")


# The document events apps/api projects (ERPNEXT_DOC_EVENT_MAP in packages/constants/src/events.ts):
# `<doctype>-<action>`, where a submitted Sales Invoice that is a return is a credit note.
WEBHOOK_EVENTS = ("Sales Invoice", "Payment Entry", "Fee Schedule", "Fee Structure")

# The body apps/api's POST /erpnext/webhooks expects. The site has no notion of which Studafy school
# it belongs to, so the school id is baked into each site's template at setup and spliced in front
# of the document's own JSON. No method calls: webhooks render in Frappe's restricted Jinja sandbox,
# where `doc.as_dict()` and `dict.update()` are not callable.
WEBHOOK_TEMPLATE = (
    '{"event_id": "{{ doc.doctype }}:{{ doc.name }}:{{ doc.modified }}",'
    ' "doctype": "{{ doc.doctype }}",'
    ' "action": "{% if doc.is_return %}return{% else %}submitted{% endif %}",'
    ' "data": {"school_id": "__SCHOOL_ID__", {{ (doc | json)[1:] }}}'
)


def site_webhook_secret(master_secret, school_id):
    """This school's own webhook secret (QA-034), derived exactly as apps/api's siteWebhookSecret.

    The site stores only this value, never the master ERPNEXT_WEBHOOK_SECRET, so a secret read off
    one school's site cannot sign events for another school.
    """
    return hmac.new(
        master_secret.encode(), f"erpnext-webhook-site:v1:{school_id}".encode(), hashlib.sha256
    ).hexdigest()


def install_webhooks(school_id, api_url, secret):
    """One Frappe Webhook per projected doctype, posting to apps/api signed with this site's secret.

    Frappe signs each request body (base64 HMAC-SHA256 in X-Frappe-Webhook-Signature) with the
    per-site secret derived from `secret` (the master); every request names the school in
    X-Studafy-School, which tells apps/api which per-site secret to verify against (QA-034).
    Idempotent: an existing hook is updated in place.
    """
    url = api_url.rstrip("/") + "/erpnext/webhooks"
    site_secret = site_webhook_secret(secret, school_id)
    template = WEBHOOK_TEMPLATE.replace("__SCHOOL_ID__", school_id)
    for doctype in WEBHOOK_EVENTS:
        if not frappe.db.exists("DocType", doctype):
            continue
        name = f"Studafy {doctype}"
        if frappe.db.exists("Webhook", name):
            hook = frappe.get_doc("Webhook", name)
        else:
            hook = frappe.new_doc("Webhook")
            hook.set("__newname", name)  # Webhook names are set by hand ("Prompt")
        hook.update(
            {
                "webhook_doctype": doctype,
                "webhook_docevent": "on_submit",
                "enabled": 1,
                "request_url": url,
                "request_method": "POST",
                "request_structure": "JSON",
                "webhook_json": template,
                "enable_security": 1,
                "webhook_secret": site_secret,
            }
        )
        hook.set(
            "webhook_headers",
            [
                {"key": "Content-Type", "value": "application/json"},
                {"key": "X-Studafy-School", "value": school_id},
            ],
        )
        hook.save(ignore_permissions=True)
    frappe.db.commit()
    print(f"webhooks installed -> {url}")


def ensure_scholarship_award_doctype():
    """`Scholarship Award`, which apps/api's scholarships module records awards in.

    Neither ERPNext nor Frappe Education defines it, so each site gets it as a custom doctype: a
    record of the confirmed award (the Studafy student, the scholarship/discount, the school).
    Idempotent.
    """
    if frappe.db.exists("DocType", "Scholarship Award"):
        return
    frappe.get_doc(
        {
            "doctype": "DocType",
            "name": "Scholarship Award",
            "module": "Education",
            "custom": 1,
            "autoname": "hash",
            "track_changes": 1,
            "fields": [
                {"fieldname": "student", "label": "Student", "fieldtype": "Data", "reqd": 1, "in_list_view": 1},
                {"fieldname": "scholarship_discount", "label": "Scholarship / Discount", "fieldtype": "Data", "in_list_view": 1},
                {"fieldname": "award_status", "label": "Award Status", "fieldtype": "Data", "in_list_view": 1},
                {"fieldname": "custom_school_id", "label": "Studafy School", "fieldtype": "Data"},
            ],
            "permissions": [
                {"role": role, "read": 1, "write": 1, "create": 1, "delete": 1}
                for role in ("System Manager", "Accounts Manager", "Accounts User")
            ],
        }
    ).insert(ignore_permissions=True)
    frappe.db.commit()
    print("Scholarship Award doctype created")


def ensure_invoice_idempotency_field():
    """`custom_studafy_idempotency_key` on Sales Invoice (QA-022).

    apps/workers stamps every invoice it creates with its idempotency key and, before any POST,
    looks the key up here, so an invoice created by an attempt that timed out or crashed is adopted
    rather than created twice. `unique` makes a racing duplicate fail instead of billing twice;
    `no_copy` keeps the key off amended and duplicated invoices, which would otherwise collide with
    it. Idempotent.
    """
    from frappe.custom.doctype.custom_field.custom_field import create_custom_field

    if frappe.db.exists("Custom Field", {"dt": "Sales Invoice", "fieldname": "custom_studafy_idempotency_key"}):
        return
    create_custom_field(
        "Sales Invoice",
        {
            "fieldname": "custom_studafy_idempotency_key",
            "label": "Studafy Idempotency Key",
            "fieldtype": "Data",
            "unique": 1,
            "no_copy": 1,
            "read_only": 1,
            "insert_after": "customer",
        },
    )
    frappe.db.commit()
    print("Sales Invoice idempotency field created")


def ensure_late_fee_category():
    """The `Late fee` Fee Category (and, through education's after_insert, its Item).

    apps/workers' nightly late-fee run bills every late fee as one line of this item, on a separate
    Sales Invoice "Late fee / غرامة تأخير" (apps/workers/src/queues/billing/late-fees.ts). The run
    also creates it on first use; doing it here means the item exists, and can be priced or mapped
    to an income account, before a school turns late fees on. Idempotent.
    """
    if frappe.db.exists("Fee Category", "Late fee"):
        return
    frappe.get_doc(
        {
            "doctype": "Fee Category",
            "category_name": "Late fee",
            "description": "Late fee / غرامة تأخير",
        }
    ).insert(ignore_permissions=True)
    frappe.db.commit()
    print("Late fee category created")


DEMO_FAMILIES = (
    # (customer, student name, invoice amount, days ago issued, days until due, amount paid)
    #
    # The customer is the student's admission number in the Studafy demo seed
    # (db/seeds/mock-credentials.ts): Studafy names a student's ERPNext Customer after it
    # (buildStudentCustomerId), and that is how the invoice and payment webhooks find the student.
    # Adam and Mira Fares are siblings, so the Fares family has two children owing at once.
    ("STU-0001", "Yara Khalil", 1200, 95, 30, 1200),
    ("STU-0002", "Adam Fares", 1200, 95, 30, 600),
    ("STU-0003", "Nour Saleh", 1350, 70, 30, 0),
    ("STU-0004", "Zaid Mansour", 1350, 40, 30, 1350),
    ("STU-0001", "Yara Khalil", 450, 20, 30, 0),
    ("STU-0002", "Adam Fares", 450, 10, 45, 0),
    ("STU-0009", "Mira Fares", 1080, 50, 20, 0),
)


def load_finance_demo(company):
    """Local-only sample data: tuition invoices at different ages, some paid, some partly paid."""
    if frappe.db.exists("Sales Invoice", {"remarks": "Studafy local demo", "docstatus": 1}):
        print("finance demo already loaded")
        return

    from erpnext.accounts.doctype.payment_entry.payment_entry import get_payment_entry

    if not frappe.db.exists("Item", "Tuition Fee"):
        frappe.get_doc(
            {
                "doctype": "Item",
                "item_code": "Tuition Fee",
                "item_name": "Tuition Fee",
                "item_group": "Services",
                "stock_uom": "Nos",
                "is_stock_item": 0,
            }
        ).insert(ignore_permissions=True)

    today = datetime.date.today()
    for customer, student_name, amount, issued_ago, due_in, paid in DEMO_FAMILIES:
        if not frappe.db.exists("Customer", customer):
            frappe.get_doc(
                {
                    "doctype": "Customer",
                    "customer_name": student_name,
                    "customer_type": "Individual",
                    "customer_group": "Individual",
                    "territory": "All Territories",
                }
            ).insert(ignore_permissions=True, set_name=customer)

        posting = today - datetime.timedelta(days=issued_ago)
        invoice = frappe.get_doc(
            {
                "doctype": "Sales Invoice",
                "company": company,
                "customer": customer,
                "set_posting_time": 1,
                "posting_date": posting,
                "due_date": posting + datetime.timedelta(days=due_in),
                "remarks": "Studafy local demo",
                "items": [{"item_code": "Tuition Fee", "qty": 1, "rate": amount}],
            }
        )
        invoice.insert(ignore_permissions=True)
        invoice.submit()

        if paid:
            payment = get_payment_entry("Sales Invoice", invoice.name)
            payment.posting_date = posting + datetime.timedelta(days=min(due_in, issued_ago))
            payment.reference_no = f"DEMO-{invoice.name}"
            payment.reference_date = payment.posting_date
            payment.paid_amount = paid
            payment.received_amount = paid
            payment.references[0].allocated_amount = paid
            payment.insert(ignore_permissions=True)
            payment.submit()

    frappe.db.commit()
    print(f"finance demo loaded: {len(DEMO_FAMILIES)} invoices")


# Modes of payment Studafy records (apps/api/src/modules/finance/payments/service.ts) that move money
# through a bank. ERPNext refuses a Payment Entry, and a refund handed back, in a mode with no
# default account for the company ("Please set default Cash or Bank account in Mode of Payment"),
# and schools never log in to ERPNext to set one. A new site only maps Cash.
BANK_MODES = ("Cheque", "Wire Transfer", "Credit Card", "Bank Draft")


def ensure_bank_mode_accounts(company):
    """Give the bank modes of payment a default account: the company's default bank account, else a
    "Bank" ledger created under the company's bank group. Never replaces an account already set."""
    abbr = frappe.db.get_value("Company", company, "abbr")
    account = frappe.db.get_value("Company", company, "default_bank_account")
    if not account:
        account = frappe.db.get_value(
            "Account", {"company": company, "account_type": "Bank", "is_group": 0}, "name"
        )
    if not account:
        parent = frappe.db.get_value(
            "Account", {"company": company, "account_type": "Bank", "is_group": 1}, "name"
        ) or frappe.db.get_value(
            "Account", {"company": company, "account_name": "Bank Accounts", "is_group": 1}, "name"
        )
        if not parent:
            print(f"no bank account group in {company}; bank modes of payment left unset")
            return
        account = frappe.get_doc(
            {
                "doctype": "Account",
                "account_name": "Bank",
                "parent_account": parent,
                "company": company,
                "account_type": "Bank",
                "account_currency": frappe.db.get_value("Company", company, "default_currency"),
                "is_group": 0,
            }
        ).insert(ignore_permissions=True).name
        print(f"bank account created: {account}")
    for mode in BANK_MODES:
        if not frappe.db.exists("Mode of Payment", mode):
            continue
        doc = frappe.get_doc("Mode of Payment", mode)
        if any(row.company == company for row in doc.accounts):
            continue
        doc.append("accounts", {"company": company, "default_account": account})
        doc.save(ignore_permissions=True)
        print(f"mode of payment {mode} -> {account}")
    frappe.db.commit()


# The accounts a Studafy payroll run posts to (apps/api/src/modules/finance/payroll/ledger.ts,
# PAYROLL_ACCOUNT_NAMES: keep the names in step). (account name, root type, parent groups to try in
# order). None gets an account type: a Payable or Receivable account would need a party (an ERPNext
# Employee) on every journal line, and Studafy keeps staff in Studafy, not in ERPNext (no HRMS app).
PAYROLL_ACCOUNTS = (
    ("Salaries and Wages", "Expense", ("Indirect Expenses", "Expenses")),
    ("Employer Social Security", "Expense", ("Indirect Expenses", "Expenses")),
    ("Payroll Payable", "Liability", ("Accounts Payable", "Current Liabilities")),
    ("Social Security Payable", "Liability", ("Duties and Taxes", "Current Liabilities")),
    ("Payroll Deductions Payable", "Liability", ("Accounts Payable", "Current Liabilities")),
    ("Staff Salary Advances", "Asset", ("Loans and Advances (Assets)", "Current Assets")),
)


def ensure_payroll_accounts(company):
    """The ledger accounts payroll journals post to, each created under the first of its parent groups
    the company has. An account that already exists (the standard chart has a Payroll Payable) is
    left exactly as it is. Idempotent."""
    currency = frappe.db.get_value("Company", company, "default_currency")
    for account_name, root_type, parents in PAYROLL_ACCOUNTS:
        if frappe.db.exists(
            "Account", {"company": company, "account_name": account_name, "is_group": 0}
        ):
            continue
        parent = None
        for group in parents:
            parent = frappe.db.get_value(
                "Account",
                {"company": company, "account_name": group, "is_group": 1, "root_type": root_type},
                "name",
            )
            if parent:
                break
        if not parent:
            print(f"no {root_type} group for {account_name} in {company}; left for an accountant")
            continue
        name = frappe.get_doc(
            {
                "doctype": "Account",
                "account_name": account_name,
                "parent_account": parent,
                "company": company,
                "root_type": root_type,
                "account_currency": currency,
                "is_group": 0,
            }
        ).insert(ignore_permissions=True).name
        print(f"payroll account created: {name}")
    frappe.db.commit()


# Ledgers the bank reconciliation and petty cash screens post to (apps/api/src/modules/finance/
# banking and petty-cash): a bank charge or interest line on a statement that no payment explains,
# and the difference a petty cash count finds. A new site's chart of accounts has none of them, and
# schools never log in to ERPNext to add them. apps/api looks each up by account_name and creates a
# missing one itself, so this only saves the first use a round trip; keep the names in step.
BANKING_LEDGERS = (
    # (account_name, root_type, parent group account_name)
    ("Bank Charges", "Expense", "Indirect Expenses"),
    ("Interest Income", "Income", "Indirect Income"),
    ("Cash Over and Short", "Expense", "Indirect Expenses"),
)


def ensure_banking_ledgers(company):
    """Create the Bank Charges, Interest Income and Cash Over and Short ledgers under the company's
    indirect expense and income groups. Never touches a ledger that already exists."""
    for account_name, root_type, group_name in BANKING_LEDGERS:
        if frappe.db.exists("Account", {"company": company, "account_name": account_name}):
            continue
        parent = frappe.db.get_value(
            "Account",
            {"company": company, "account_name": group_name, "is_group": 1, "root_type": root_type},
            "name",
        ) or frappe.db.get_value(
            "Account", {"company": company, "root_type": root_type, "is_group": 1}, "name"
        )
        if not parent:
            print(f"no {root_type} group in {company}; {account_name} left unset")
            continue
        name = frappe.get_doc(
            {
                "doctype": "Account",
                "account_name": account_name,
                "parent_account": parent,
                "company": company,
                "root_type": root_type,
                "account_currency": frappe.db.get_value("Company", company, "default_currency"),
                "is_group": 0,
            }
        ).insert(ignore_permissions=True).name
        print(f"ledger created: {name}")
    frappe.db.commit()


# The Fee Category (and so the Item) every opening balance invoice bills under
# (apps/workers/src/queues/billing/opening-balance.ts OPENING_BALANCE_FEE_CATEGORY).
OPENING_BALANCE_FEE_CATEGORY = "Opening Balance"


def ensure_opening_balance_setup(company):
    """What opening balances need (apps/workers opening-balance.ts): a Temporary account to credit
    opening invoices to, and the "Opening Balance" fee category they bill under.

    ERPNext's standard charts already hold "Temporary Opening" (account_type Temporary) under
    "Temporary Accounts"; a company without one gets it. The fee category's Item is created by
    education's Fee Category.after_insert. Never changes an account or category already there.
    Idempotent.
    """
    if not frappe.db.exists(
        "Account", {"company": company, "account_type": "Temporary", "is_group": 0, "disabled": 0}
    ):
        parent = frappe.db.get_value(
            "Account",
            {"company": company, "account_name": "Temporary Accounts", "is_group": 1},
            "name",
        ) or frappe.db.get_value(
            "Account",
            {"company": company, "root_type": "Asset", "is_group": 1, "parent_account": ["in", ("", None)]},
            "name",
        )
        if not parent:
            print(f"no asset account group in {company}; opening balances cannot be posted")
        else:
            account = frappe.get_doc(
                {
                    "doctype": "Account",
                    "account_name": "Temporary Opening",
                    "parent_account": parent,
                    "company": company,
                    "account_type": "Temporary",
                    "account_currency": frappe.db.get_value("Company", company, "default_currency"),
                    "is_group": 0,
                }
            ).insert(ignore_permissions=True)
            print(f"temporary opening account created: {account.name}")
    if frappe.db.exists("DocType", "Fee Category") and not frappe.db.exists(
        "Fee Category", OPENING_BALANCE_FEE_CATEGORY
    ):
        frappe.get_doc(
            {
                "doctype": "Fee Category",
                "category_name": OPENING_BALANCE_FEE_CATEGORY,
                "description": "What a family owed before the school moved to Studafy",
            }
        ).insert(ignore_permissions=True)
        print(f"fee category created: {OPENING_BALANCE_FEE_CATEGORY}")
    frappe.db.commit()


def main(argv=None):
    parser = argparse.ArgumentParser(prog="python -m erpnext_seed.provision")
    parser.add_argument("site", help="the site hostname, e.g. <slug>.erpnext.studafy.com")
    parser.add_argument("step", choices=("setup", "demo", "fixtures"))
    parser.add_argument("--company", help="setup: the school's company name")
    parser.add_argument("--abbr", help="setup: a short company abbreviation, e.g. SDA")
    parser.add_argument("--currency", default="JOD")
    parser.add_argument("--country", default="Jordan", help="setup: ERPNext Country name")
    parser.add_argument(
        "--country-code", help="setup: ISO 3166-1 alpha-2 code, e.g. JO; takes priority over --country"
    )
    parser.add_argument("--school-id", help="setup: the Studafy school id, stamped on webhooks")
    parser.add_argument("--api-url", help="setup: apps/api's base URL the webhooks post to")
    args = parser.parse_args(argv)

    frappe.init(site=args.site, sites_path=".")
    frappe.connect()
    frappe.set_user("Administrator")
    try:
        if args.step == "setup":
            if not args.company or not args.abbr:
                parser.error("setup needs --company and --abbr")
            credential = os.environ.get("STUDAFY_ERPNEXT_API_KEY", "")
            api_key, _, api_secret = credential.partition(":")
            if not api_key or not api_secret:
                parser.error("STUDAFY_ERPNEXT_API_KEY must be set to <api_key>:<api_secret>")
            webhook_secret = os.environ.get("STUDAFY_ERPNEXT_WEBHOOK_SECRET", "")
            if not args.school_id or not args.api_url or not webhook_secret:
                parser.error(
                    "setup needs --school-id, --api-url and STUDAFY_ERPNEXT_WEBHOOK_SECRET "
                    "(the webhooks apps/api projects invoices and payments from)"
                )
            country = resolve_country(args.country_code) if args.country_code else args.country
            company = complete_setup(args.company, args.abbr, args.currency, country)
            set_integration_key(api_key, api_secret)
            ensure_scholarship_award_doctype()
            ensure_invoice_idempotency_field()
            ensure_late_fee_category()
            ensure_bank_mode_accounts(company)
            ensure_payroll_accounts(company)
            ensure_banking_ledgers(company)
            ensure_opening_balance_setup(company)
            install_webhooks(args.school_id, args.api_url, webhook_secret)
            print(f"STUDAFY_COMPANY={company}")
        elif args.step == "fixtures":
            from erpnext_seed.load_fixtures import load_fixtures

            load_fixtures()
            frappe.db.commit()
        else:
            load_finance_demo(frappe.db.get_single_value("Global Defaults", "default_company"))
    finally:
        frappe.destroy()


if __name__ == "__main__":
    sys.exit(main())
