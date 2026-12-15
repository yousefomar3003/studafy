import 'dart:convert';
import 'dart:io';

/// `GET /api/finance/families/{familyId}` exactly as a local API answered it for a parent of two
/// children billed through the real batch flow (`family_finance_tuition.json`): Omar on a
/// three-instalment plan with one partial payment, Lina on a single due date with the sibling
/// discount.
Map<String, Object?> realFamilyJson() => json.decode(
        File('test/features/parent/fixtures/family_finance_tuition.json').readAsStringSync())
    as Map<String, Object?>;

const omarId = '5f000000-0000-4000-8000-00000000fa01';
const linaId = '5f000000-0000-4000-8000-00000000fb01';
