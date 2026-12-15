/// A member of staff's own payslips (`GET /api/me/payslips`, `GET /api/me/payslips/{payslipId}`;
/// OpenAPI tag "Finance", `apps/api/src/modules/finance/payroll/schemas.ts`
/// `FinancePayrollOwnPayslipSummary` and `FinancePayrollOwnPayslip`).
///
/// Hand-written, as `features/parent/domain/family_finance.dart` is: the whole `Finance` tag is
/// excluded from codegen. The API only ever sends the caller's own payslips, and only for months
/// finance has approved or paid; a draft never reaches this model.
///
/// Amounts arrive as integer minor units with the run's currency and its precision
/// (`currency_minor_unit`: JOD has three places), so each one is carried as a [Money] and formatted
/// with the same `formatMoney` the fee screens use, never re-parsed or rounded here.
library;

import '../../parent/domain/family_finance.dart' show Money;

/// Where a payroll month stands for the person paid: approved (owed, posted to the ledger) or paid
/// (the transfer was made). Anything else the API might add later reads as [approved], the
/// conservative "not yet confirmed paid".
enum PayslipStatus {
  approved,
  paid;

  static PayslipStatus parse(Object? raw) =>
      raw == 'paid' ? PayslipStatus.paid : PayslipStatus.approved;
}

/// One row of the list: the month and its totals.
class OwnPayslipSummary {
  const OwnPayslipSummary({
    required this.id,
    required this.period,
    required this.status,
    required this.gross,
    required this.deductions,
    required this.net,
    required this.paidOn,
  });

  factory OwnPayslipSummary.fromJson(Map<String, Object?> json) {
    Money money(String key) => _money(json, key);
    return OwnPayslipSummary(
      id: json['id']! as String,
      period: json['period']! as String,
      status: PayslipStatus.parse(json['status']),
      gross: money('gross_minor'),
      deductions: money('deductions_minor'),
      net: money('net_minor'),
      paidOn: _date(json['paid_on']),
    );
  }

  final String id;

  /// The payroll month as `YYYY-MM`.
  final String period;
  final PayslipStatus status;
  final Money gross;
  final Money deductions;
  final Money net;

  /// The day the salaries left the bank; null until the month is paid.
  final DateTime? paidOn;
}

/// One earning, deduction or employer contribution on a payslip.
class PayslipItem {
  const PayslipItem({
    required this.code,
    required this.label,
    required this.amount,
  });

  factory PayslipItem.fromJson(
    Map<String, Object?> json,
    String currency,
    int minorUnit,
  ) => PayslipItem(
    code: json['code']! as String,
    label: json['label'] as String?,
    amount: Money((json['amount_minor']! as num).toInt(), currency, minorUnit),
  );

  /// `basic`, `housing`, `statutory`, `income_tax`… — named in the reader's language when [label]
  /// is null.
  final String code;

  /// What the school called the item (a custom allowance, an adjustment's description); null means
  /// the item is named by its [code].
  final String? label;
  final Money amount;
}

/// One payslip in full: who, which month, how the pay was worked out, and what the school paid on
/// top of it (employer contributions, which are not taken from the pay).
class OwnPayslip {
  const OwnPayslip({
    required this.id,
    required this.period,
    required this.status,
    required this.paidOn,
    required this.staffName,
    required this.employeeNumber,
    required this.daysInPeriod,
    required this.daysPaid,
    required this.earnings,
    required this.deductions,
    required this.employerContributions,
    required this.gross,
    required this.totalDeductions,
    required this.net,
    required this.employerTotal,
  });

  factory OwnPayslip.fromJson(Map<String, Object?> json) {
    final currency = json['currency']! as String;
    final minorUnit = (json['currency_minor_unit']! as num).toInt();
    List<PayslipItem> items(String key) => [
      for (final entry in (json[key] as List<Object?>?) ?? const <Object?>[])
        if (entry is Map)
          PayslipItem.fromJson(
            Map<String, Object?>.from(entry),
            currency,
            minorUnit,
          ),
    ];
    Money money(String key) => _money(json, key);

    return OwnPayslip(
      id: json['id']! as String,
      period: json['period']! as String,
      status: PayslipStatus.parse(json['status']),
      paidOn: _date(json['paid_on']),
      staffName: json['staff_name'] as String? ?? '',
      employeeNumber: json['employee_number'] as String? ?? '',
      daysInPeriod: (json['days_in_period'] as num?)?.toInt() ?? 0,
      daysPaid: (json['days_paid'] as num?)?.toInt() ?? 0,
      earnings: items('earnings'),
      deductions: items('deductions'),
      employerContributions: items('employer_contributions'),
      gross: money('gross_minor'),
      totalDeductions: money('deductions_minor'),
      net: money('net_minor'),
      employerTotal: money('employer_minor'),
    );
  }

  final String id;

  /// The payroll month as `YYYY-MM`.
  final String period;
  final PayslipStatus status;
  final DateTime? paidOn;
  final String staffName;
  final String employeeNumber;
  final int daysInPeriod;
  final int daysPaid;
  final List<PayslipItem> earnings;
  final List<PayslipItem> deductions;
  final List<PayslipItem> employerContributions;
  final Money gross;
  final Money totalDeductions;
  final Money net;
  final Money employerTotal;

  /// Paid for part of the month only (joined or left during it, or days adjusted).
  bool get partMonth => daysPaid != daysInPeriod;
}

/// `YYYY-MM` as the first day of that month, for formatting its name; null when malformed.
DateTime? payslipMonth(String period) {
  final parts = period.split('-');
  if (parts.length != 2) return null;
  final year = int.tryParse(parts[0]);
  final month = int.tryParse(parts[1]);
  if (year == null || month == null || month < 1 || month > 12) return null;
  return DateTime(year, month);
}

Money _money(Map<String, Object?> json, String key) => Money(
  (json[key] as num?)?.toInt() ?? 0,
  json['currency']! as String,
  (json['currency_minor_unit']! as num).toInt(),
);

DateTime? _date(Object? value) =>
    value is String ? DateTime.tryParse(value) : null;
