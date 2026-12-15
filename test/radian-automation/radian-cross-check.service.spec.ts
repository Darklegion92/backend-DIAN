import { BranchDocument } from '@/radian-automation/domain/entities/branch-document.entity';
import {
  MismatchField,
  RadianEventApplyStatus,
  RadianReviewStatus,
} from '@/radian-automation/domain/enums/radian-automation.enums';
import { ParsedDianExcelRow } from '@/radian-automation/domain/interfaces/branch-service-contract.interface';
import { RadianCrossCheckService } from '@/radian-automation/application/services/radian-cross-check.service';

describe('RadianCrossCheckService', () => {
  let service: RadianCrossCheckService;

  beforeEach(() => {
    service = new RadianCrossCheckService();
  });

  const makeRow = (overrides: Partial<ParsedDianExcelRow> = {}): ParsedDianExcelRow => ({
    excelRowNumber: 2,
    documentType: 'Factura electrónica',
    isInvoice: true,
    group: 'Recibido',
    isReceived: true,
    cufe: 'cufe-abc-1234567890',
    prefix: 'FE',
    folio: '197',
    documentNumber: 'FE197',
    normalizedNumber: 'FE197',
    paymentForm: '2',
    isCredit: true,
    issueDate: '2026-11-18',
    receptionDate: '2026-11-18T19:14:25',
    supplierDocument: '1092346826',
    supplierName: 'PROVEEDOR TEST',
    receiverDocument: '901429119',
    receiverName: 'EMPRESA TEST',
    ivaAmount: 152766.37,
    otherTaxesAmount: 0,
    taxesBreakdown: {
      ica: 0, ic: 0, inc: 0, timbre: 0, incBolsas: 0, inCarbono: 0,
      inCombustibles: 0, icDatos: 0, icl: 0, inpp: 0, ibua: 0, icui: 0,
    },
    retentionsBreakdown: { reteIva: 0, reteRenta: 0, reteIca: 0 },
    totalAmount: 956800.05,
    dianStatus: 'Aprobado con notificación',
    missingFields: [],
    ...overrides,
  });

  const makeBranchDoc = (overrides: Partial<BranchDocument> = {}): BranchDocument =>
    ({
      id: 10,
      batchId: 'batch-1',
      companyId: 1,
      branchId: 5,
      branchName: 'Sucursal Norte',
      prefix: 'FE',
      documentNumber: '197',
      fullNumber: 'FE197',
      normalizedNumber: 'FE197',
      supplierDocument: '1092346826',
      supplierName: 'PROVEEDOR TEST',
      issueDate: '2026-11-18',
      taxAmount: 152766.37,
      otherTaxesAmount: 0,
      taxesBreakdown: {},
      totalAmount: 956800.05,
      ...overrides,
    }) as BranchDocument;

  it('should approve MATCHED_OK and set PENDING for credit invoice with exact date and amounts', () => {
    const items = service.crossCheckRows(
      'batch-1',
      1,
      [makeRow()],
      [makeBranchDoc()],
      1.0,
    );

    expect(items).toHaveLength(1);
    expect(items[0].reviewStatus).toBe(RadianReviewStatus.MATCHED_OK);
    expect(items[0].radianStatus).toBe(RadianEventApplyStatus.PENDING);
    expect(items[0].mismatchFields).toEqual([]);
  });

  it('should approve MATCHED_OK when rounding difference in Total, IVA, and Other Taxes is within tolerance', () => {
    const row = makeRow({
      totalAmount: 956800.9,
      ivaAmount: 152766.8,
      otherTaxesAmount: 13824.5,
    });
    const doc = makeBranchDoc({
      totalAmount: 956800.05,
      taxAmount: 152766.37,
      otherTaxesAmount: 13824.0,
    });

    const items = service.crossCheckRows('batch-1', 1, [row], [doc], 1.0);

    expect(items[0].reviewStatus).toBe(RadianReviewStatus.MATCHED_OK);
    expect(items[0].radianStatus).toBe(RadianEventApplyStatus.PENDING);
    expect(items[0].amountDifference).toBe(0.85);
    expect(items[0].taxDifference).toBe(0.43);
    expect(items[0].otherTaxesDifference).toBe(0.5);
    expect(items[0].reviewNotes).toContain('tolerancia de redondeo');
  });

  it('should flag DISCREPANCY when monetary difference exceeds tolerance', () => {
    const row = makeRow({ totalAmount: 956805.0, otherTaxesAmount: 13830.0 });
    const doc = makeBranchDoc({ totalAmount: 956800.0, otherTaxesAmount: 13824.0 });

    const items = service.crossCheckRows('batch-1', 1, [row], [doc], 1.0);

    expect(items[0].reviewStatus).toBe(RadianReviewStatus.DISCREPANCY);
    expect(items[0].radianStatus).toBe(RadianEventApplyStatus.PENDING);
    expect(items[0].event030Status).toBe('PENDING');
    expect(items[0].event032Status).toBe('SKIPPED');
    expect(items[0].event033Status).toBe('SKIPPED');
    expect(items[0].mismatchFields).toEqual(
      expect.arrayContaining([MismatchField.TOTAL, MismatchField.OTHER_TAXES]),
    );
  });

  it('should approve MATCHED_OK when issueDate has same month and year even if day differs, and flag ISSUE_DATE when month or year differs', () => {
    const row = makeRow({ issueDate: '2026-11-18' });
    const sameMonthDoc = makeBranchDoc({ issueDate: '2026-11-25' });

    const okItems = service.crossCheckRows('batch-1', 1, [row], [sameMonthDoc], 1.0);
    expect(okItems[0].reviewStatus).toBe(RadianReviewStatus.MATCHED_OK);
    expect(okItems[0].mismatchFields).toEqual([]);
    expect(okItems[0].radianStatus).toBe(RadianEventApplyStatus.PENDING);

    const diffMonthDoc = makeBranchDoc({ issueDate: '2026-12-01' });
    const diffMonthItems = service.crossCheckRows('batch-1', 1, [row], [diffMonthDoc], 1.0);
    expect(diffMonthItems[0].reviewStatus).toBe(RadianReviewStatus.DISCREPANCY);
    expect(diffMonthItems[0].mismatchFields).toEqual([MismatchField.ISSUE_DATE]);
    expect(diffMonthItems[0].radianStatus).toBe(RadianEventApplyStatus.PENDING);

    const diffYearDoc = makeBranchDoc({ issueDate: '2025-11-18' });
    const diffYearItems = service.crossCheckRows('batch-1', 1, [row], [diffYearDoc], 1.0);
    expect(diffYearItems[0].reviewStatus).toBe(RadianReviewStatus.DISCREPANCY);
    expect(diffYearItems[0].mismatchFields).toEqual([MismatchField.ISSUE_DATE]);
  });

  it('should cross-check cash invoices (Forma de Pago = 1) as MATCHED_OK but mark SKIPPED_NOT_CREDIT', () => {
    const row = makeRow({ paymentForm: '1', isCredit: false });
    const items = service.crossCheckRows('batch-1', 1, [row], [makeBranchDoc()], 1.0);

    expect(items[0].reviewStatus).toBe(RadianReviewStatus.MATCHED_OK);
    expect(items[0].radianStatus).toBe(RadianEventApplyStatus.SKIPPED_NOT_CREDIT);
  });

  it('should flag DISCREPANCY or NOT_FOUND_IN_BRANCHES on cash invoices (Forma de Pago = 1) when validation fails', () => {
    const discrepancyCash = makeRow({
      paymentForm: '1',
      isCredit: false,
      totalAmount: 999999,
    });
    const missingCash = makeRow({
      folio: '9999',
      documentNumber: 'FE9999',
      normalizedNumber: 'FE9999',
      paymentForm: '1',
      isCredit: false,
    });

    const items = service.crossCheckRows(
      'batch-1',
      1,
      [discrepancyCash, missingCash],
      [makeBranchDoc()],
      1.0,
    );

    expect(items).toHaveLength(2);
    expect(items[0].reviewStatus).toBe(RadianReviewStatus.DISCREPANCY);
    expect(items[0].radianStatus).toBe(RadianEventApplyStatus.SKIPPED_REVIEW_FAILED);
    expect(items[1].reviewStatus).toBe(RadianReviewStatus.NOT_FOUND_IN_BRANCHES);
    expect(items[1].radianStatus).toBe(RadianEventApplyStatus.SKIPPED_REVIEW_FAILED);
  });

  it('should match invoices without prefix using only folio number (and match branch docs with leading zeros)', () => {
    const rowNoPrefix = makeRow({
      prefix: '',
      folio: '3600',
      documentNumber: '3600',
      normalizedNumber: '3600',
      missingFields: [],
    });
    const docInBranch = makeBranchDoc({
      prefix: null,
      documentNumber: '003600',
      fullNumber: '003600',
      normalizedNumber: '003600',
    });

    const items = service.crossCheckRows('batch-1', 1, [rowNoPrefix], [docInBranch], 1.0);

    expect(items).toHaveLength(1);
    expect(items[0].reviewStatus).toBe(RadianReviewStatus.MATCHED_OK);
    expect(items[0].radianStatus).toBe(RadianEventApplyStatus.PENDING);
  });

  it('should flag INVALID_EXCEL_ROW when FOLIO is missing, exclude credit notes completely, and skip other non-invoices', () => {
    const rows = [
      makeRow({ prefix: 'FE', folio: '', documentNumber: 'FE', missingFields: [MismatchField.FOLIO] }),
      makeRow({
        documentType: 'Nota de crédito electrónica',
        isInvoice: false,
        missingFields: [],
      }),
      makeRow({
        documentType: 'Nota de débito electrónica',
        isInvoice: false,
        missingFields: [],
      }),
    ];

    const items = service.crossCheckRows('batch-1', 1, rows, [], 1.0);

    expect(items).toHaveLength(2);
    expect(items[0].reviewStatus).toBe(RadianReviewStatus.INVALID_EXCEL_ROW);
    expect(items[0].mismatchFields).toEqual([MismatchField.FOLIO]);
    expect(items[0].radianStatus).toBe(RadianEventApplyStatus.PENDING);
    expect(items[0].event030Status).toBe('PENDING');
    expect(items[0].event032Status).toBe('SKIPPED');
    expect(items[0].event033Status).toBe('SKIPPED');

    expect(items[1].excelDocumentType).toBe('Nota de débito electrónica');
    expect(items[1].reviewStatus).toBe(RadianReviewStatus.SKIPPED_NON_INVOICE);
    expect(items[1].radianStatus).toBe(RadianEventApplyStatus.SKIPPED_NOT_INVOICE);
  });

  it('should compare non-IVA taxes strictly by their total sum while validating IVA independently', () => {
    const rowMatchedSum = makeRow({
      ivaAmount: 19000,
      otherTaxesAmount: 10000,
      taxesBreakdown: {
        ica: 0,
        ic: 0,
        inc: 0,
        timbre: 0,
        incBolsas: 0,
        inCarbono: 0,
        inCombustibles: 0,
        icDatos: 0,
        icl: 0,
        inpp: 5000,
        ibua: 3000,
        icui: 2000,
      },
      totalAmount: 129000,
    });
    const docMatchedSum = makeBranchDoc({
      taxAmount: 19000,
      otherTaxesAmount: undefined as any,
      taxesBreakdown: { inc: 10000 },
      totalAmount: 129000,
    });

    const okItems = service.crossCheckRows(
      'batch-1',
      1,
      [rowMatchedSum],
      [docMatchedSum],
      1.0,
    );
    expect(okItems[0].reviewStatus).toBe(RadianReviewStatus.MATCHED_OK);
    expect(okItems[0].otherTaxesDifference).toBe(0);

    // Aunque IVA + Otros sume igual (19000 vs 15000+4000), IVA se valida independiente (y crédito fallido queda PENDING para 1er acuse)
    const rowIvaMismatch = makeRow({
      ivaAmount: 19000,
      otherTaxesAmount: 0,
      totalAmount: 119000,
    });
    const docIvaMismatch = makeBranchDoc({
      taxAmount: 15000,
      otherTaxesAmount: 4000,
      taxesBreakdown: { inc: 4000 },
      totalAmount: 119000,
    });

    const failItems = service.crossCheckRows(
      'batch-1',
      1,
      [rowIvaMismatch],
      [docIvaMismatch],
      1.0,
    );
    expect(failItems[0].reviewStatus).toBe(RadianReviewStatus.DISCREPANCY);
    expect(failItems[0].mismatchFields).toEqual([
      MismatchField.IVA,
      MismatchField.OTHER_TAXES,
    ]);
    expect(failItems[0].radianStatus).toBe(RadianEventApplyStatus.PENDING);
    expect(failItems[0].event030Status).toBe('PENDING');
    expect(failItems[0].event032Status).toBe('SKIPPED');
    expect(failItems[0].event033Status).toBe('SKIPPED');
    expect(failItems[0].reviewNotes).toContain('Otros impuestos (suma sin IVA) fuera de tolerancia');
    expect(failItems[0].reviewNotes).not.toContain('[');
  });

  it('should mark failed-validation credit invoices as PENDING for 1st event (030) only and cash failures as SKIPPED_REVIEW_FAILED', () => {
    const creditNotFound = makeRow({
      folio: '8888',
      documentNumber: 'FE8888',
      normalizedNumber: 'FE8888',
      isCredit: true,
    });
    const cashNotFound = makeRow({
      folio: '8889',
      documentNumber: 'FE8889',
      normalizedNumber: 'FE8889',
      paymentForm: '1',
      isCredit: false,
    });

    const items = service.crossCheckRows(
      'batch-1',
      1,
      [creditNotFound, cashNotFound],
      [],
      1.0,
    );

    expect(items[0].reviewStatus).toBe(RadianReviewStatus.NOT_FOUND_IN_BRANCHES);
    expect(items[0].radianStatus).toBe(RadianEventApplyStatus.PENDING);
    expect(items[0].event030Status).toBe('PENDING');
    expect(items[0].event032Status).toBe('SKIPPED');
    expect(items[0].event033Status).toBe('SKIPPED');

    expect(items[1].reviewStatus).toBe(RadianReviewStatus.NOT_FOUND_IN_BRANCHES);
    expect(items[1].radianStatus).toBe(RadianEventApplyStatus.SKIPPED_REVIEW_FAILED);
  });
});
