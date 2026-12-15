import 'dart:math' as math;

import 'package:intl/intl.dart';

/// e.g. `"125.000 JOD"` — the decimal string an amount was already formatted to, followed by its
/// currency code.
String moneyLabel(String amount, String currency) => '$amount $currency';

/// How a currency is named after an amount: its ISO code, except where the locale has its own
/// everyday symbol (Jordanian dinars read "د.أ" in Arabic).
String currencyLabel(String currency, String languageCode) => switch ((languageCode, currency)) {
      ('ar', 'JOD') => 'د.أ',
      _ => currency,
    };

/// An amount in [minor] units of [currency], at the currency's own precision ([minorUnit]: JOD has
/// three places), in [locale]'s number format — e.g. `"3,045.750 JOD"`, `"3,045.750 د.أ"`.
///
/// Formats from the integer minor units the API sends, never from a re-parsed decimal string, so no
/// client-side rounding can creep in.
String formatMoney(int minor, int minorUnit, String currency, String locale) {
  final digits = minorUnit < 0 ? 0 : minorUnit;
  final format = NumberFormat.decimalPatternDigits(locale: locale, decimalDigits: digits);
  final value = minor / math.pow(10, digits);
  final languageCode = locale.split(RegExp('[_-]')).first;
  return '${format.format(value)} ${currencyLabel(currency, languageCode)}';
}

/// Reads an integer the API sent as a JSON number; null when absent (an older server).
int? _intOrNull(Object? value) => value is num ? value.toInt() : null;

/// Reads a `YYYY-MM-DD` date; null when absent or malformed.
DateTime? _dateOrNull(Object? value) => value is String ? DateTime.tryParse(value) : null;

/// The decimal digits of a currency's minor unit from a decimal string such as `"125.000"`, for
/// rows from servers that predate `currency_minor_unit` on every object.
int _minorUnitOf(Object? explicit, String? decimal) {
  if (explicit is num) return explicit.toInt();
  final dot = decimal?.indexOf('.') ?? -1;
  return dot < 0 ? 0 : decimal!.length - dot - 1;
}

/// Money in minor units, carrying its currency and precision so it can be formatted anywhere.
class Money {
  const Money(this.minor, this.currency, this.minorUnit);

  final int minor;
  final String currency;
  final int minorUnit;

  bool get isZero => minor == 0;
  bool get isPositive => minor > 0;

  String format(String locale) => formatMoney(minor, minorUnit, currency, locale);
}

/// One currency's outstanding balance for a child or a household.
///
/// [outstandingAmount] is the decimal string the API already formatted to the currency's own
/// precision (e.g. `"125.000"` for JOD); it is shown verbatim so no client-side currency maths
/// is needed. [outstandingMinor] backs the "is anything actually owed?" check so that never
/// hinges on parsing the string.
class MoneyTotal {
  const MoneyTotal({
    required this.currency,
    required this.outstandingAmount,
    required this.outstandingMinor,
    this.totalMinor,
    this.paidMinor,
    this._minorUnit,
  });

  factory MoneyTotal.fromJson(Map<String, Object?> json) => MoneyTotal(
        currency: json['currency']! as String,
        outstandingAmount: json['outstanding_amount']! as String,
        outstandingMinor: (json['outstanding_amount_minor']! as num).toInt(),
        totalMinor: _intOrNull(json['total_amount_minor']),
        paidMinor: _intOrNull(json['paid_amount_minor']),
        minorUnit: _intOrNull(json['currency_minor_unit']),
      );

  final String currency;
  final String outstandingAmount;
  final int outstandingMinor;

  /// Billed and paid, in minor units; null on a total built without them.
  final int? totalMinor;
  final int? paidMinor;
  final int? _minorUnit;

  /// The currency's decimal places: as sent, else read off [outstandingAmount].
  int get minorUnit => _minorUnit ?? _minorUnitOf(null, outstandingAmount);

  bool get owesMoney => outstandingMinor > 0;

  String get label => moneyLabel(outstandingAmount, currency);
}

/// What a family reads off an invoice: paid, partly paid, overdue, or not yet due
/// (`payment_status` on the wire).
enum InvoicePaymentStatus {
  paid,
  partlyPaid,
  overdue,
  upcoming;

  /// Null for a value this build does not know, or none at all (an older server): the invoice then
  /// works its status out from its own amounts and due date.
  static InvoicePaymentStatus? fromWire(Object? value) => switch (value) {
        'paid' => InvoicePaymentStatus.paid,
        'partly_paid' => InvoicePaymentStatus.partlyPaid,
        'overdue' => InvoicePaymentStatus.overdue,
        'upcoming' => InvoicePaymentStatus.upcoming,
        _ => null,
      };
}

/// One line of an invoice: a fee (tuition, transport, books…) and what it costs.
class FamilyInvoiceLine {
  const FamilyInvoiceLine({
    required this.itemName,
    required this.category,
    required this.amountMinor,
    this.description,
    this.qty = 1,
  });

  factory FamilyInvoiceLine.fromJson(Map<String, Object?> json) {
    final name = (json['item_name'] as String?) ?? (json['item_code'] as String?) ?? '';
    return FamilyInvoiceLine(
      itemName: name,
      category: (json['category'] as String?) ?? name,
      description: json['description'] as String?,
      qty: (json['qty'] as num?) ?? 1,
      amountMinor: _intOrNull(json['amount_minor']) ?? 0,
    );
  }

  final String itemName;
  final String category;
  final String? description;
  final num qty;
  final int amountMinor;
}

/// One ERPNext Sales Invoice against a child, as `GET /api/finance/families/{familyId}` reports
/// it: its amounts, lines, plan, and what the family reads off it ([status]).
///
/// Every field added after the first release is optional on the wire: a server that predates it
/// sends none, and the invoice then falls back to what it can work out itself ([status] from
/// [outstandingMinor] and [dueDate]; no lines; no plan).
class FamilyInvoice {
  const FamilyInvoice({
    required this.erpnextDocname,
    required this.issuedDate,
    required this.dueDate,
    required this.totalAmount,
    required this.outstandingAmount,
    required this.outstandingMinor,
    required this.currency,
    required this.payOnlineUrl,
    this.id,
    this.totalMinor,
    this._minorUnit,
    this.paymentStatus,
    this.periodTitle,
    this.academicYearName,
    this.isOpening = false,
    this.isPreviousBalance = false,
    this.grossMinor,
    this.discountMinor = 0,
    this.overdueMinor,
    this.paidMinor,
    this.lines = const [],
    this.installments = const [],
    this.pdfUrl,
  });

  factory FamilyInvoice.fromJson(Map<String, Object?> json) {
    final totalAmount = json['total_amount']! as String;
    return FamilyInvoice(
      id: json['id'] as String?,
      erpnextDocname: json['erpnext_docname']! as String,
      issuedDate: DateTime.parse(json['issued_date']! as String),
      dueDate: json['due_date'] == null ? null : DateTime.parse(json['due_date']! as String),
      totalAmount: totalAmount,
      totalMinor: _intOrNull(json['total_amount_minor']),
      outstandingAmount: json['outstanding_amount']! as String,
      outstandingMinor: (json['outstanding_amount_minor']! as num).toInt(),
      currency: json['currency']! as String,
      minorUnit: _minorUnitOf(json['currency_minor_unit'], totalAmount),
      payOnlineUrl: json['pay_online_url'] as String?,
      paymentStatus: InvoicePaymentStatus.fromWire(json['payment_status']),
      periodTitle: json['period_title'] as String?,
      academicYearName: json['academic_year_name'] as String?,
      isOpening: json['is_opening'] as bool? ?? false,
      isPreviousBalance: json['is_previous_balance'] as bool? ?? false,
      grossMinor: _intOrNull(json['gross_amount_minor']),
      discountMinor: _intOrNull(json['discount_amount_minor']) ?? 0,
      overdueMinor: _intOrNull(json['overdue_amount_minor']),
      paidMinor: _intOrNull(json['paid_amount_minor']),
      lines: [
        for (final entry in (json['lines'] as List<Object?>?) ?? const [])
          if (entry is Map) FamilyInvoiceLine.fromJson(Map<String, Object?>.from(entry)),
      ],
      installments: [
        for (final entry in (json['installments'] as List<Object?>?) ?? const [])
          if (entry is Map) FamilyInstallment.fromJson(Map<String, Object?>.from(entry)),
      ],
      pdfUrl: json['pdf_url'] as String?,
    );
  }

  /// The invoice's Studafy id; null from servers that did not send it.
  final String? id;
  final String erpnextDocname;
  final DateTime issuedDate;
  final DateTime? dueDate;
  final String totalAmount;
  final String outstandingAmount;
  final int outstandingMinor;
  final String currency;

  /// The pay-online redirect target, carrying this invoice and its student as query context.
  /// Null when the invoice is already settled or the school has no payment redirect configured
  /// — see `buildPayOnlineUrl` in `finance/family/service.ts`.
  final String? payOnlineUrl;

  final int? totalMinor;
  final int? _minorUnit;
  final InvoicePaymentStatus? paymentStatus;

  /// The billing run's title ("2026-2027 Term 1"), when a batch raised the invoice.
  final String? periodTitle;
  final String? academicYearName;

  /// An opening balance carried from before Studafy.
  final bool isOpening;

  /// Counts toward the previous years' balance, not this year's fees.
  final bool isPreviousBalance;

  /// Billed before discounts; null from an older server.
  final int? grossMinor;

  /// Sibling discount and scholarships taken off this invoice.
  final int discountMinor;
  final int? overdueMinor;
  final int? paidMinor;
  final List<FamilyInvoiceLine> lines;

  /// The invoice's payment plan, earliest due first; empty when it is not on one.
  final List<FamilyInstallment> installments;

  /// The printable invoice on the Studafy API (a path relative to its origin, fetched with the
  /// guardian's bearer token, like a receipt). Null from an older server.
  final String? pdfUrl;

  int get minorUnit => _minorUnit ?? _minorUnitOf(null, totalAmount);

  bool get isSettled => outstandingMinor <= 0;

  bool get isOverdue => status == InvoicePaymentStatus.overdue;

  /// What the family reads off this invoice: the server's word for it, else worked out here.
  InvoicePaymentStatus get status {
    if (paymentStatus case final status?) return status;
    if (isSettled) return InvoicePaymentStatus.paid;
    if (dueDate != null && dueDate!.isBefore(DateTime.now())) return InvoicePaymentStatus.overdue;
    final total = totalMinor;
    return total != null && outstandingMinor < total
        ? InvoicePaymentStatus.partlyPaid
        : InvoicePaymentStatus.upcoming;
  }

  Money money(int minor) => Money(minor, currency, minorUnit);

  String get totalLabel => moneyLabel(totalAmount, currency);
  String get outstandingLabel => moneyLabel(outstandingAmount, currency);
}

/// A fee-schedule installment's payment state, mirroring the closed set
/// `finance/family/schemas.ts`'s `installmentSummarySchema` validates server-side.
enum InstallmentStatus {
  pending,
  partiallyPaid,
  paid,
  overdue;

  /// Falls back to [pending] for a wire value newer than this build recognises — this client is
  /// hand-parsed (the `Finance` OpenAPI tag is excluded from codegen, see
  /// `family_finance_client.dart`), so there is no generated `$unknown` case to lean on.
  static InstallmentStatus fromWire(String value) => switch (value) {
        'pending' => InstallmentStatus.pending,
        'partially_paid' => InstallmentStatus.partiallyPaid,
        'paid' => InstallmentStatus.paid,
        'overdue' => InstallmentStatus.overdue,
        _ => InstallmentStatus.pending,
      };
}

/// One fee-schedule installment against a child.
class FamilyInstallment {
  const FamilyInstallment({
    required this.erpnextFeeScheduleId,
    required this.dueDate,
    required this.totalAmount,
    required this.outstandingAmount,
    required this.currency,
    required this.status,
    this.totalMinor,
    this.paidMinor,
    this.outstandingMinor,
    this._minorUnit,
    this.invoiceDocname,
    this.sequence,
  });

  factory FamilyInstallment.fromJson(Map<String, Object?> json) {
    final totalAmount = json['total_amount']! as String;
    return FamilyInstallment(
      erpnextFeeScheduleId: json['erpnext_fee_schedule_id']! as String,
      dueDate: DateTime.parse(json['due_date']! as String),
      totalAmount: totalAmount,
      outstandingAmount: json['outstanding_amount']! as String,
      currency: json['currency']! as String,
      status: InstallmentStatus.fromWire(json['status']! as String),
      totalMinor: _intOrNull(json['total_amount_minor']),
      paidMinor: _intOrNull(json['paid_amount_minor']),
      outstandingMinor: _intOrNull(json['outstanding_amount_minor']),
      minorUnit: _minorUnitOf(json['currency_minor_unit'], totalAmount),
      invoiceDocname: json['invoice_docname'] as String?,
      sequence: _intOrNull(json['sequence']),
    );
  }

  final String erpnextFeeScheduleId;
  final DateTime dueDate;
  final String totalAmount;
  final String outstandingAmount;
  final String currency;
  final InstallmentStatus status;
  final int? totalMinor;
  final int? paidMinor;
  final int? outstandingMinor;
  final int? _minorUnit;

  /// The invoice this instalment belongs to, and its 1-based place in that invoice's plan; null
  /// for an older Fee Schedule row or from an older server.
  final String? invoiceDocname;
  final int? sequence;

  int get minorUnit => _minorUnit ?? _minorUnitOf(null, totalAmount);

  String get totalLabel => moneyLabel(totalAmount, currency);
  String get outstandingLabel => moneyLabel(outstandingAmount, currency);
}

/// A payment's confirmation state, mirroring `paymentSummarySchema`'s `status` enum.
enum ReceiptStatus {
  pending,
  confirmed,
  failed,

  /// Cancelled after it was confirmed: the money was handed back or the entry was a mistake.
  reversed;

  /// Falls back to [pending] for a wire value newer than this build recognises — see
  /// [InstallmentStatus.fromWire] for why this client needs its own fallback.
  static ReceiptStatus fromWire(String value) => switch (value) {
        'pending' => ReceiptStatus.pending,
        'confirmed' => ReceiptStatus.confirmed,
        'failed' => ReceiptStatus.failed,
        'reversed' => ReceiptStatus.reversed,
        _ => ReceiptStatus.pending,
      };
}

/// One payment record against a child — shown to parents as a receipt.
class FamilyReceipt {
  const FamilyReceipt({
    required this.id,
    required this.amount,
    required this.currency,
    required this.status,
    required this.receiptUrl,
    required this.paymentDate,
    this.amountMinor,
    this._minorUnit,
    this.invoiceDocname,
    this.paymentEntryName,
  });

  factory FamilyReceipt.fromJson(Map<String, Object?> json) {
    final amount = json['amount']! as String;
    return FamilyReceipt(
      id: json['id']! as String,
      amount: amount,
      currency: json['currency']! as String,
      status: ReceiptStatus.fromWire(json['status']! as String),
      receiptUrl: json['receipt_url'] as String?,
      paymentDate: DateTime.parse(json['payment_date']! as String),
      amountMinor: _intOrNull(json['amount_minor']),
      minorUnit: _minorUnitOf(json['currency_minor_unit'], amount),
      invoiceDocname: json['erpnext_invoice_id'] as String?,
      paymentEntryName: json['erpnext_payment_entry_id'] as String?,
    );
  }

  final int? amountMinor;
  final int? _minorUnit;

  /// The invoice this payment settled, and ERPNext's own name for the payment, when known.
  final String? invoiceDocname;
  final String? paymentEntryName;

  int get minorUnit => _minorUnit ?? _minorUnitOf(null, amount);

  final String id;
  final String amount;
  final String currency;
  final ReceiptStatus status;

  /// Where this payment's PDF receipt is served: the Studafy API's own receipt endpoint
  /// (`/api/finance/payments/{paymentId}/receipt`), a path relative to the API origin, present
  /// once the payment is confirmed. It needs the guardian's bearer token, which is why
  /// `receiptFileProvider` fetches it through the API's own interceptors rather than a bare client.
  final String? receiptUrl;
  final DateTime paymentDate;

  String get amountLabel => moneyLabel(amount, currency);
}

/// A child's "Student AI" line for one academic year, as `GET /api/finance/families/{familyId}`
/// reports it (`student_ai_lines`): included in the school fees, from [startMonth], stopped from
/// [stoppedFrom] once the seat was released or transferred. The API sends no price, total or amount
/// for it -- the school tells parents the price -- and the app shows none. It never carries what the
/// school pays for its licence or any revenue share either.
class FamilyStudentAiLine {
  const FamilyStudentAiLine({
    required this.academicYearName,
    required this.startMonth,
    required this.lateStart,
    required this.stoppedFrom,
  });

  factory FamilyStudentAiLine.fromJson(Map<String, Object?> json) => FamilyStudentAiLine(
        academicYearName: json['academic_year_name']! as String,
        startMonth: _month(json['start_month']! as String),
        lateStart: json['late_start'] as bool? ?? false,
        stoppedFrom: json['stopped_from'] == null ? null : _month(json['stopped_from']! as String),
      );

  /// `"2026-09"` → the first day of that month.
  static DateTime _month(String value) => DateTime.parse('$value-01');

  final String academicYearName;

  /// The first month it runs; shown when the child joined after the year began ([lateStart]).
  final DateTime startMonth;
  final bool lateStart;

  /// The first month it no longer runs, once the seat was released or transferred.
  final DateTime? stoppedFrom;
}

/// One currency's tuition picture for a child or the whole household, as
/// `tuition_summary` / `household_tuition_summary` report it: this year's fees before and after
/// discounts, what was paid and what is left, what is overdue, the next payment, and what is still
/// owed from earlier years ([previousBalanceMinor]).
class TuitionSummary {
  const TuitionSummary({
    required this.currency,
    required this.minorUnit,
    required this.grossMinor,
    required this.discountMinor,
    required this.netMinor,
    required this.paidMinor,
    required this.outstandingMinor,
    required this.previousBalanceMinor,
    required this.totalOutstandingMinor,
    required this.overdueMinor,
    this.nextDueDate,
    this.nextDueMinor,
  });

  factory TuitionSummary.fromJson(Map<String, Object?> json) {
    final outstanding = _intOrNull(json['outstanding_amount_minor']) ?? 0;
    final previous = _intOrNull(json['previous_balance_amount_minor']) ?? 0;
    final net = _intOrNull(json['net_amount_minor']) ?? 0;
    return TuitionSummary(
      currency: json['currency']! as String,
      minorUnit: _minorUnitOf(json['currency_minor_unit'], json['net_amount'] as String?),
      grossMinor: _intOrNull(json['gross_amount_minor']) ?? net,
      discountMinor: _intOrNull(json['discount_amount_minor']) ?? 0,
      netMinor: net,
      paidMinor: _intOrNull(json['paid_amount_minor']) ?? 0,
      outstandingMinor: outstanding,
      previousBalanceMinor: previous,
      totalOutstandingMinor:
          _intOrNull(json['total_outstanding_amount_minor']) ?? outstanding + previous,
      overdueMinor: _intOrNull(json['overdue_amount_minor']) ?? 0,
      nextDueDate: _dateOrNull(json['next_due_date']),
      nextDueMinor: _intOrNull(json['next_due_amount_minor']),
    );
  }

  /// What an older server's per-currency total still tells: billed, paid and outstanding, all
  /// counted as this year's, with no discounts, overdue or next payment known.
  factory TuitionSummary.fromTotal(MoneyTotal total) {
    final outstanding = total.outstandingMinor;
    final paid = total.paidMinor ?? 0;
    final net = total.totalMinor ?? outstanding + paid;
    return TuitionSummary(
      currency: total.currency,
      minorUnit: total.minorUnit,
      grossMinor: net,
      discountMinor: 0,
      netMinor: net,
      paidMinor: paid,
      outstandingMinor: outstanding,
      previousBalanceMinor: 0,
      totalOutstandingMinor: outstanding,
      overdueMinor: 0,
    );
  }

  final String currency;
  final int minorUnit;

  /// This year's fees before discounts, the discounts, and what that leaves ([netMinor]).
  final int grossMinor;
  final int discountMinor;
  final int netMinor;

  /// Paid toward, and still owed on, this year's fees.
  final int paidMinor;
  final int outstandingMinor;

  /// Still owed from earlier years (including an opening balance carried in).
  final int previousBalanceMinor;

  /// [outstandingMinor] plus [previousBalanceMinor].
  final int totalOutstandingMinor;
  final int overdueMinor;
  final DateTime? nextDueDate;
  final int? nextDueMinor;

  Money money(int minor) => Money(minor, currency, minorUnit);

  /// Share of this year's net fees already paid, 0..1.
  double get paidFraction => netMinor <= 0
      ? (outstandingMinor <= 0 ? 1 : 0)
      : (paidMinor / netMinor).clamp(0, 1).toDouble();

  bool get isSettled => totalOutstandingMinor <= 0;
}

/// This year's fees for one category (tuition, transport, books…) in one currency.
class FeeCategoryTotal {
  const FeeCategoryTotal({
    required this.category,
    required this.label,
    required this.currency,
    required this.minorUnit,
    required this.amountMinor,
  });

  factory FeeCategoryTotal.fromJson(Map<String, Object?> json) {
    final category = (json['category'] as String?) ?? '';
    return FeeCategoryTotal(
      category: category,
      label: (json['label'] as String?) ?? category,
      currency: json['currency']! as String,
      minorUnit: _minorUnitOf(json['currency_minor_unit'], json['amount'] as String?),
      amountMinor: _intOrNull(json['amount_minor']) ?? 0,
    );
  }

  final String category;
  final String label;
  final String currency;
  final int minorUnit;
  final int amountMinor;

  Money get money => Money(amountMinor, currency, minorUnit);
}

/// Where a child's discount comes from: a scholarship award or the school's sibling discount.
enum DiscountSourceKind { scholarship, sibling }

/// One discount a child receives, as `discount_sources` reports it: a percentage, or a fixed
/// [amountMinor] in [currency].
class DiscountSource {
  const DiscountSource({
    required this.kind,
    required this.name,
    this.percentage,
    this.amountMinor,
    this.currency,
    this.minorUnit = 0,
    this.feeCategory,
  });

  static DiscountSource? fromJson(Map<String, Object?> json) {
    final kind = switch (json['kind']) {
      'scholarship' => DiscountSourceKind.scholarship,
      'sibling' => DiscountSourceKind.sibling,
      _ => null,
    };
    if (kind == null) return null;
    final amount = json['amount'] as String?;
    return DiscountSource(
      kind: kind,
      name: (json['name'] as String?) ?? '',
      percentage: json['percentage'] as String?,
      amountMinor: amount == null ? null : _decimalToMinor(amount),
      currency: json['currency'] as String?,
      minorUnit: _minorUnitOf(json['currency_minor_unit'], amount),
      feeCategory: json['fee_category'] as String?,
    );
  }

  final DiscountSourceKind kind;
  final String name;

  /// e.g. `"10.00"`; null for a fixed-amount discount.
  final String? percentage;
  final int? amountMinor;
  final String? currency;
  final int minorUnit;
  final String? feeCategory;

  /// `"10.00"` → `"10"`, `"12.50"` → `"12.5"`.
  String? get percentageLabel {
    final value = percentage;
    if (value == null) return null;
    if (!value.contains('.')) return value;
    return value.replaceFirst(RegExp(r'\.?0+$'), '');
  }
}

/// `"304.575"` → 304575: the digits of a decimal string read as minor units at its own precision.
int? _decimalToMinor(String decimal) => int.tryParse(decimal.replaceFirst('.', ''));

/// The school's current academic year, the one "this year's fees" refers to.
class FamilyAcademicYear {
  const FamilyAcademicYear({required this.id, required this.name, this.nameAr});

  static FamilyAcademicYear? fromJson(Object? json) {
    if (json is! Map) return null;
    final id = json['id'];
    final name = json['name'];
    if (id is! String || name is! String) return null;
    return FamilyAcademicYear(id: id, name: name, nameAr: json['name_ar'] as String?);
  }

  final String id;
  final String name;
  final String? nameAr;

  String nameFor(String languageCode) =>
      languageCode == 'ar' && (nameAr?.isNotEmpty ?? false) ? nameAr! : name;
}

/// One linked child's full finance detail, as the family financial view scopes it.
class FamilyStudentFinance {
  const FamilyStudentFinance({
    required this.studentId,
    required this.invoices,
    required this.installments,
    required this.receipts,
    required this.totals,
    this.studentAiLines = const [],
    this.studentName,
    this._tuitionSummary,
    this.feeBreakdown = const [],
    this.discountSources = const [],
  });

  final String studentId;

  /// The child's name as the school records it; null from an older server.
  final String? studentName;
  final List<TuitionSummary>? _tuitionSummary;

  /// This year's fees by category, largest first; empty from an older server.
  final List<FeeCategoryTotal> feeBreakdown;
  final List<DiscountSource> discountSources;

  /// The child's tuition picture per currency: as the server sent it, else built from [totals].
  List<TuitionSummary> get tuitionSummary =>
      _tuitionSummary ?? [for (final total in totals) TuitionSummary.fromTotal(total)];

  /// Every payment-plan instalment of the child's invoices, earliest due first: the ones nested
  /// in each invoice, else the flat [installments] list an older server sends.
  List<FamilyInstallment> get timeline {
    final nested = [for (final invoice in invoices) ...invoice.installments];
    final rows = nested.isNotEmpty ? nested : installments;
    return [...rows]..sort((a, b) => a.dueDate.compareTo(b.dueDate));
  }

  final List<FamilyInvoice> invoices;
  final List<FamilyInstallment> installments;
  final List<FamilyReceipt> receipts;
  final List<MoneyTotal> totals;

  /// The child's Student AI line per academic year, newest first; empty when not opted in.
  final List<FamilyStudentAiLine> studentAiLines;

  bool get isEmpty =>
      invoices.isEmpty && installments.isEmpty && receipts.isEmpty && studentAiLines.isEmpty;
}

/// The parent-facing slice of `GET /api/finance/families/{familyId}`: read-only per
/// architecture — invoices, fee-schedule installments and payment receipts for every linked
/// child, plus the household total.
class FamilyFinanceView {
  const FamilyFinanceView({
    required this.sections,
    required this.householdTotals,
    required this.dataAsOf,
    this._householdSummary,
    this.currentYear,
  });

  final List<FamilyStudentFinance> sections;
  final List<MoneyTotal> householdTotals;
  final List<TuitionSummary>? _householdSummary;

  /// The school's current academic year; null from an older server or a school with none.
  final FamilyAcademicYear? currentYear;

  /// The household's tuition picture per currency: as sent, else built from [householdTotals].
  List<TuitionSummary> get householdSummary =>
      _householdSummary ?? [for (final total in householdTotals) TuitionSummary.fromTotal(total)];

  /// Most recent cache sync behind these figures; null when the household has no finance data.
  final DateTime? dataAsOf;

  /// [studentId]'s finance detail, or null when the view knows nothing about them (not linked,
  /// or linked but with no cached finance rows at all).
  FamilyStudentFinance? sectionFor(String studentId) {
    for (final section in sections) {
      if (section.studentId == studentId) return section;
    }
    return null;
  }

  /// The currencies [studentId] still owes on. Empty when the child is settled, or when the
  /// finance view knows nothing about them.
  List<MoneyTotal> amountsDueFor(String studentId) => [
        for (final total in sectionFor(studentId)?.totals ?? const <MoneyTotal>[])
          if (total.owesMoney) total,
      ];
}
