import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/features/parent/data/family_finance_client.dart';
import 'package:studafy_mobile/src/features/parent/domain/family_finance.dart';

import '../fixtures/family_finance_fixture.dart';
import '../support.dart';

void main() {
  group('formatMoney', () {
    test('formats minor units at the currency precision, named per language', () {
      expect(formatMoney(3045750, 3, 'JOD', 'en'), '3,045.750 JOD');
      expect(formatMoney(3045750, 3, 'JOD', 'ar'), '3,045.750 د.أ');
      expect(formatMoney(45000, 2, 'AED', 'en'), '450.00 AED');
      expect(formatMoney(45000, 2, 'AED', 'ar'), '450.00 AED');
      expect(formatMoney(0, 3, 'JOD', 'en'), '0.000 JOD');
    });
  });

  group('the full tuition view', () {
    late FamilyFinanceView view;

    setUp(() => view = FamilyFinanceClient.parse(realFamilyJson()));

    test('reads the household summary and the current year', () {
      final household = view.householdSummary.single;
      expect(household.currency, 'JOD');
      expect(household.minorUnit, 3);
      expect(household.grossMinor, 6091500);
      expect(household.discountMinor, 304575);
      expect(household.netMinor, 5786925);
      expect(household.paidMinor, 1200500);
      expect(household.outstandingMinor, 4586425);
      expect(household.totalOutstandingMinor, 4586425);
      expect(household.nextDueDate, DateTime(2027, 1, 31));
      expect(household.nextDueMinor, 2741175);
      expect(view.currentYear?.name, '2026-2027');
    });

    test("reads a child's summary, plan, lines and receipt", () {
      final omar = view.sectionFor(omarId)!;
      expect(omar.studentName, 'Omar Haddad');
      final summary = omar.tuitionSummary.single;
      expect(summary.paidMinor, 1200500);
      expect(summary.outstandingMinor, 1845250);
      expect(summary.nextDueDate, DateTime(2027, 2, 15));
      expect(summary.nextDueMinor, 830000);
      expect(summary.paidFraction, closeTo(0.394, 0.001));

      final invoice = omar.invoices.single;
      expect(invoice.status, InvoicePaymentStatus.partlyPaid);
      expect(invoice.periodTitle, '2026-2027 full year (wsf-test plan)');
      expect(invoice.pdfUrl, '/api/finance/invoices/${invoice.id}/pdf');
      expect(invoice.lines.map((line) => line.category), [
        'Tuition',
        'Transport wsf-test',
        'Books wsf-test',
        'Uniform wsf-test',
      ]);
      expect(invoice.lines.first.amountMinor, 2400000);

      expect(omar.timeline.map((row) => row.sequence), [1, 2, 3]);
      expect(omar.timeline.map((row) => row.status), [
        InstallmentStatus.paid,
        InstallmentStatus.partiallyPaid,
        InstallmentStatus.pending,
      ]);
      expect(omar.timeline[1].paidMinor, 185250);
      expect(omar.timeline[1].invoiceDocname, 'ACC-SINV-2026-00012');

      final receipt = omar.receipts.single;
      expect(receipt.amountMinor, 1200500);
      expect(receipt.invoiceDocname, 'ACC-SINV-2026-00012');
      expect(omar.feeBreakdown.first.label, 'Tuition');
    });

    test("reads a child's discount and its source", () {
      final lina = view.sectionFor(linaId)!;
      expect(lina.tuitionSummary.single.discountMinor, 304575);
      expect(lina.invoices.single.discountMinor, 304575);
      expect(lina.invoices.single.status, InvoicePaymentStatus.upcoming);
      final source = lina.discountSources.single;
      expect(source.kind, DiscountSourceKind.sibling);
      expect(source.percentageLabel, '10');
    });
  });

  group('an older server', () {
    test('without the tuition fields still yields a summary built from the totals', () {
      final view = FamilyFinanceClient.parse({
        'students': [
          {
            'student_id': 's-1',
            'invoices': [
              {
                'erpnext_docname': 'SI-1',
                'issued_date': '2026-01-01',
                'due_date': '2020-02-01',
                'total_amount': '100.000',
                'outstanding_amount': '40.000',
                'outstanding_amount_minor': 40000,
                'currency': 'JOD',
                'pay_online_url': null,
              },
            ],
            'installments': [
              {
                'erpnext_fee_schedule_id': 'FS-1',
                'due_date': '2026-02-01',
                'total_amount': '100.000',
                'outstanding_amount': '40.000',
                'currency': 'JOD',
                'status': 'partially_paid',
              },
            ],
            'payments': [
              {
                'id': 'p-1',
                'amount': '60.000',
                'currency': 'JOD',
                'status': 'reversed',
                'receipt_url': null,
                'payment_date': '2026-01-10',
              },
            ],
            'totals': [
              {
                'currency': 'JOD',
                'outstanding_amount': '40.000',
                'outstanding_amount_minor': 40000,
              },
            ],
          },
        ],
        'household_totals': [
          {'currency': 'JOD', 'outstanding_amount': '40.000', 'outstanding_amount_minor': 40000},
        ],
        'data_as_of': null,
      });

      final section = view.sectionFor('s-1')!;
      final summary = section.tuitionSummary.single;
      expect(summary.minorUnit, 3);
      expect(summary.outstandingMinor, 40000);
      expect(summary.totalOutstandingMinor, 40000);
      expect(summary.discountMinor, 0);
      expect(view.householdSummary.single.outstandingMinor, 40000);
      expect(view.currentYear, isNull);
      expect(section.studentName, isNull);
      expect(section.feeBreakdown, isEmpty);
      expect(section.discountSources, isEmpty);

      final invoice = section.invoices.single;
      expect(invoice.minorUnit, 3);
      expect(invoice.lines, isEmpty);
      expect(invoice.pdfUrl, isNull);
      expect(invoice.status, InvoicePaymentStatus.overdue);
      expect(section.timeline.single.erpnextFeeScheduleId, 'FS-1');
      expect(section.receipts.single.status, ReceiptStatus.reversed);
    });

    test('a hand-built invoice works out its own status', () {
      expect(
          familyInvoice(outstandingMinor: 0, totalMinor: 1000).status, InvoicePaymentStatus.paid);
      expect(familyInvoice(outstandingMinor: 500).status, InvoicePaymentStatus.upcoming);
      expect(
        familyInvoice(outstandingMinor: 500, dueDate: DateTime(2020)).status,
        InvoicePaymentStatus.overdue,
      );
    });

    test('ignores a discount kind it does not know', () {
      expect(DiscountSource.fromJson({'kind': 'loyalty', 'name': 'x'}), isNull);
    });
  });
}
