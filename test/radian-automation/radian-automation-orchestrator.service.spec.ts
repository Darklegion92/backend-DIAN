import { RadianAutomationOrchestratorService } from '@/radian-automation/application/services/radian-automation-orchestrator.service';
import { RadianCrossCheckService } from '@/radian-automation/application/services/radian-cross-check.service';
import {
  BranchAuthType,
  RadianBatchStatus,
  RadianEventApplyStatus,
} from '@/radian-automation/domain/enums/radian-automation.enums';
import {
  ParsedDianExcelRow,
  RadianUserSnapshot,
} from '@/radian-automation/domain/interfaces/branch-service-contract.interface';

describe('RadianAutomationOrchestratorService', () => {
  const createMockRepo = () => {
    const store: any[] = [];
    return {
      store,
      create: jest.fn((data) => (Array.isArray(data) ? data : { ...data })),
      save: jest.fn(async (entity) => {
        if (Array.isArray(entity)) {
          return entity.map((e, i) => ({ id: i + 1, ...e }));
        }
        return entity;
      }),
      findOne: jest.fn(),
      find: jest.fn(),
    };
  };

  const makeRow = (overrides: Partial<ParsedDianExcelRow>): ParsedDianExcelRow => ({
    excelRowNumber: 2,
    documentType: 'Factura electrónica',
    isInvoice: true,
    group: 'Recibido',
    isReceived: true,
    cufe: 'cufe-credit-1',
    prefix: 'FE',
    folio: '197',
    documentNumber: 'FE197',
    normalizedNumber: 'FE197',
    paymentForm: '2',
    isCredit: true,
    issueDate: '2026-11-18',
    receptionDate: '2026-11-18T19:00:00',
    supplierDocument: '1092346826',
    supplierName: 'PROVEEDOR',
    receiverDocument: '901429119',
    receiverName: 'EMPRESA',
    ivaAmount: 19000,
    otherTaxesAmount: 0,
    taxesBreakdown: {
      ica: 0, ic: 0, inc: 0, timbre: 0, incBolsas: 0, inCarbono: 0,
      inCombustibles: 0, icDatos: 0, icl: 0, inpp: 0, ibua: 0, icui: 0,
    },
    retentionsBreakdown: { reteIva: 0, reteRenta: 0, reteIca: 0 },
    totalAmount: 119000,
    dianStatus: 'Aprobado con notificación',
    missingFields: [],
    ...overrides,
  });

  it('should query branches with user date range and apply 3 events ONLY to MATCHED_OK credit invoices', async () => {
    const configRepo = createMockRepo();
    const branchRepo = createMockRepo();
    const batchRepo = createMockRepo();
    const branchDocRepo = createMockRepo();
    const reviewItemRepo = createMockRepo();

    const batch = {
      id: 'batch-123',
      companyId: 1,
      companyNit: '901429119',
      triggeredByUserId: 'user-1',
      originalFilename: 'Rp_Doc.xlsx',
      status: RadianBatchStatus.PENDING,
      dryRun: false,
      dateFrom: '2026-11-18',
      dateTo: '2026-11-18',
    };

    batchRepo.findOne.mockResolvedValue(batch);
    configRepo.findOne.mockResolvedValue({
      companyId: 1,
      resultEmails: 'reporte@empresa.com',
      amountTolerance: 1.0,
      autoApplyEvents: true,
      isActive: true,
    });
    branchRepo.find.mockResolvedValue([
      {
        id: 1,
        companyId: 1,
        name: 'Sucursal 1',
        code: 'S1',
        companyCode: '002',
        serviceUrl: 'https://s1.test',
        authType: BranchAuthType.BEARER,
        isActive: true,
      },
      {
        id: 2,
        companyId: 1,
        name: 'Sucursal 2 (con falla)',
        code: 'S2',
        companyCode: '003',
        serviceUrl: 'https://s2.test',
        authType: BranchAuthType.BEARER,
        isActive: true,
      },
    ]);

    const branchClient = {
      fetchAllDocuments: jest.fn(async (branch) => {
        if (branch.id === 2) {
          throw new Error('Timeout sucursal 2');
        }
        return [
          {
            prefix: 'FE',
            number: '197',
            supplierDocument: '1092346826',
            issueDate: '2026-11-18',
            taxAmount: 19000,
            otherTaxesAmount: 0,
            totalAmount: 119000,
          },
          {
            prefix: 'FE',
            number: '198',
            supplierDocument: '1092346826',
            issueDate: '2026-11-18',
            taxAmount: 19000,
            otherTaxesAmount: 0,
            totalAmount: 119000,
          },
          {
            prefix: 'FE',
            number: '199',
            supplierDocument: '1092346826',
            issueDate: '2026-11-18',
            taxAmount: 19000,
            otherTaxesAmount: 0,
            totalAmount: 119000,
          },
        ];
      }),
    } as any;

    const receivedDocumentService = {
      findByCufe: jest.fn().mockResolvedValue(null),
      applyThreeEventsForCufe: jest.fn().mockResolvedValue({
        event030: 'APPLIED',
        event032: 'APPLIED',
        event033: 'APPLIED',
        isNotCredit: false,
        overallStatus: 'APPLIED_ALL_3',
        responses: {},
      }),
      applyFirstEventForCufe: jest.fn().mockResolvedValue({
        event030: 'APPLIED',
        event032: 'SKIPPED',
        event033: 'SKIPPED',
        isNotCredit: false,
        overallStatus: 'APPLIED_030_ONLY',
        responses: {},
      }),
    } as any;

    const mailerService = {
      sendBatchReportEmail: jest.fn().mockResolvedValue({
        sent: true,
        recipients: 'reporte@empresa.com',
      }),
    } as any;

    const companyRadianConfigService = {
      companyService: {
        getCompanyByNit: jest.fn().mockResolvedValue({
          id: 1,
          identificationNumber: '901429119',
        }),
      },
    } as any;

    const orchestrator = new RadianAutomationOrchestratorService(
      configRepo as any,
      branchRepo as any,
      batchRepo as any,
      branchDocRepo as any,
      reviewItemRepo as any,
      { add: jest.fn() } as any,
      companyRadianConfigService,
      {} as any,
      branchClient,
      new RadianCrossCheckService(),
      receivedDocumentService,
      mailerService,
    );

    const rows: ParsedDianExcelRow[] = [
      // Crédito + MATCHED_OK -> DEBE aplicar los 3 acuses
      makeRow({ excelRowNumber: 2, folio: '197', cufe: 'cufe-credit-197', isCredit: true }),
      // Contado + MATCHED_OK -> NO debe aplicar acuses
      makeRow({
        excelRowNumber: 3,
        folio: '198',
        cufe: 'cufe-cash-198',
        paymentForm: '1',
        isCredit: false,
      }),
      // Crédito pero con discrepancia de monto -> NO debe aplicar acuses
      makeRow({
        excelRowNumber: 4,
        folio: '199',
        cufe: 'cufe-bad-199',
        isCredit: true,
        totalAmount: 250000,
      }),
    ];

    const userSnapshot: RadianUserSnapshot = {
      id: 'user-1',
      name: 'Admin',
      email: 'admin@test.com',
      document_person_responsible: '123456',
      first_name_person_responsible: 'Juan',
      last_name_person_responsible: 'Perez',
      organization_department_person_responsible: 'Contabilidad',
      job_title_person_responsible: 'Contador',
    };

    const result = await orchestrator.processBatch('batch-123', rows, userSnapshot);

    // Verificar que las sucursales recibieron el rango exacto y el companyCode configurado en cada sucursal
    expect(branchClient.fetchAllDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1 }),
      {
        companyNit: '901429119',
        companyCode: '002',
        dateFrom: '2026-11-18',
        dateTo: '2026-11-18',
      },
    );
    expect(branchClient.fetchAllDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ id: 2 }),
      {
        companyNit: '901429119',
        companyCode: '003',
        dateFrom: '2026-11-18',
        dateTo: '2026-11-18',
      },
    );

    // Solo 1 factura de crédito aprobada disparó applyThreeEventsForCufe
    expect(receivedDocumentService.applyThreeEventsForCufe).toHaveBeenCalledTimes(1);
    expect(receivedDocumentService.applyThreeEventsForCufe).toHaveBeenCalledWith(
      'cufe-credit-197',
      userSnapshot,
      '901429119',
    );

    // La factura de crédito con discrepancia disparó únicamente el 1er acuse (030)
    expect(receivedDocumentService.applyFirstEventForCufe).toHaveBeenCalledTimes(1);
    expect(receivedDocumentService.applyFirstEventForCufe).toHaveBeenCalledWith(
      'cufe-bad-199',
      userSnapshot,
      '901429119',
    );

    expect(mailerService.sendBatchReportEmail).toHaveBeenCalledTimes(1);
    expect(result.status).toBe(RadianBatchStatus.COMPLETED_WITH_ERRORS); // por fallo de Sucursal 2
    expect(result.totalMatchedOk).toBe(2);
    expect(result.totalNonCredit).toBe(1);
    expect(result.totalDiscrepancies).toBe(1);
    expect(result.totalEventsApplied).toBe(1);
    expect(result.emailSent).toBe(true);
  });

  it('should skip DIAN events and email sending when dryRun (Modo Prueba) is enabled', async () => {
    const configRepo = createMockRepo();
    const branchRepo = createMockRepo();
    const batchRepo = createMockRepo();
    const branchDocRepo = createMockRepo();
    const reviewItemRepo = createMockRepo();

    const batch = {
      id: 'batch-dry-run',
      companyId: 1,
      companyNit: '901429119',
      triggeredByUserId: 'user-1',
      originalFilename: 'Rp_Doc.xlsx',
      status: RadianBatchStatus.PENDING,
      dryRun: true,
      dateFrom: '2026-11-18',
      dateTo: '2026-11-18',
    };

    batchRepo.findOne.mockResolvedValue(batch);
    configRepo.findOne.mockResolvedValue({
      companyId: 1,
      resultEmails: 'reporte@empresa.com',
      amountTolerance: 1.0,
      autoApplyEvents: true,
      isActive: true,
    });
    branchRepo.find.mockResolvedValue([
      {
        id: 1,
        companyId: 1,
        name: 'Sucursal 1',
        code: 'S1',
        companyCode: '002',
        serviceUrl: 'https://s1.test',
        authType: BranchAuthType.BEARER,
        isActive: true,
      },
    ]);

    const branchClient = {
      fetchAllDocuments: jest.fn(async () => [
        {
          prefix: 'FE',
          number: '197',
          supplierDocument: '1092346826',
          issueDate: '2026-11-18',
          taxAmount: 19000,
          otherTaxesAmount: 0,
          totalAmount: 119000,
        },
      ]),
    } as any;

    const receivedDocumentService = {
      findByCufe: jest.fn().mockResolvedValue(null),
      applyThreeEventsForCufe: jest.fn(),
      applyFirstEventForCufe: jest.fn(),
    } as any;

    const mailerService = {
      sendBatchReportEmail: jest.fn(),
    } as any;

    const companyRadianConfigService = {
      companyService: {
        getCompanyByNit: jest.fn().mockResolvedValue({
          id: 1,
          identificationNumber: '901429119',
        }),
      },
    } as any;

    const orchestrator = new RadianAutomationOrchestratorService(
      configRepo as any,
      branchRepo as any,
      batchRepo as any,
      branchDocRepo as any,
      reviewItemRepo as any,
      { add: jest.fn() } as any,
      companyRadianConfigService,
      {} as any,
      branchClient,
      new RadianCrossCheckService(),
      receivedDocumentService,
      mailerService,
    );

    const rows: ParsedDianExcelRow[] = [
      makeRow({ excelRowNumber: 2, folio: '197', cufe: 'cufe-credit-197', isCredit: true }),
    ];

    const userSnapshot: RadianUserSnapshot = {
      id: 'user-1',
      name: 'Admin',
      email: 'admin@test.com',
      document_person_responsible: '123456',
      first_name_person_responsible: 'Juan',
      last_name_person_responsible: 'Perez',
      organization_department_person_responsible: 'Contabilidad',
      job_title_person_responsible: 'Contador',
    };

    const result = await orchestrator.processBatch('batch-dry-run', rows, userSnapshot);

    expect(receivedDocumentService.applyThreeEventsForCufe).not.toHaveBeenCalled();
    expect(receivedDocumentService.applyFirstEventForCufe).not.toHaveBeenCalled();
    expect(mailerService.sendBatchReportEmail).not.toHaveBeenCalled();
    expect(result.emailSent).toBe(false);
    expect(result.status).toBe(RadianBatchStatus.COMPLETED);
    expect(result.totalMatchedOk).toBe(1);
  });

  it('should query all configured SysPlus company codes for a single branch', async () => {
    const configRepo = createMockRepo();
    const branchRepo = createMockRepo();
    const batchRepo = createMockRepo();
    const branchDocRepo = createMockRepo();
    const reviewItemRepo = createMockRepo();

    const batch = {
      id: 'batch-multi-company',
      companyId: 1,
      companyNit: '901429119',
      triggeredByUserId: 'user-1',
      originalFilename: 'Rp_Doc.xlsx',
      status: RadianBatchStatus.PENDING,
      dryRun: true,
      dateFrom: '2026-11-18',
      dateTo: '2026-11-18',
    };

    batchRepo.findOne.mockResolvedValue(batch);
    configRepo.findOne.mockResolvedValue({
      companyId: 1,
      resultEmails: 'reporte@empresa.com',
      amountTolerance: 1.0,
      autoApplyEvents: true,
      isActive: true,
    });
    branchRepo.find.mockResolvedValue([
      {
        id: 10,
        companyId: 1,
        name: 'Servidor Principal',
        code: 'SRV1',
        companyCode: '001,002',
        serviceUrl: 'https://srv1.test',
        authType: BranchAuthType.BEARER,
        isActive: true,
      },
    ]);

    const branchClient = {
      fetchAllDocuments: jest.fn(async (_branch, params) => {
        if (params.companyCode === '001') {
          return [
            {
              prefix: 'FE',
              number: '301',
              supplierDocument: '1092346826',
              issueDate: '2026-11-18',
              taxAmount: 19000,
              otherTaxesAmount: 0,
              totalAmount: 119000,
            },
          ];
        }
        if (params.companyCode === '002') {
          return [
            {
              prefix: 'FE',
              number: '302',
              supplierDocument: '1092346826',
              issueDate: '2026-11-18',
              taxAmount: 19000,
              otherTaxesAmount: 0,
              totalAmount: 119000,
            },
          ];
        }
        return [];
      }),
    } as any;

    const receivedDocumentService = {
      findByCufe: jest.fn().mockResolvedValue(null),
      applyThreeEventsForCufe: jest.fn(),
      applyFirstEventForCufe: jest.fn(),
    } as any;

    const mailerService = {
      sendBatchReportEmail: jest.fn(),
    } as any;

    const companyRadianConfigService = {
      companyService: {
        getCompanyByNit: jest.fn().mockResolvedValue({
          id: 1,
          identificationNumber: '901429119',
        }),
      },
    } as any;

    const orchestrator = new RadianAutomationOrchestratorService(
      configRepo as any,
      branchRepo as any,
      batchRepo as any,
      branchDocRepo as any,
      reviewItemRepo as any,
      { add: jest.fn() } as any,
      companyRadianConfigService,
      {} as any,
      branchClient,
      new RadianCrossCheckService(),
      receivedDocumentService,
      mailerService,
    );

    const rows: ParsedDianExcelRow[] = [
      makeRow({ excelRowNumber: 2, folio: '301', cufe: 'cufe-301', isCredit: true }),
      makeRow({ excelRowNumber: 3, folio: '302', cufe: 'cufe-302', isCredit: true }),
    ];

    const userSnapshot: RadianUserSnapshot = {
      id: 'user-1',
      name: 'Admin',
      email: 'admin@test.com',
      document_person_responsible: '123456',
      first_name_person_responsible: 'Juan',
      last_name_person_responsible: 'Perez',
      organization_department_person_responsible: 'Contabilidad',
      job_title_person_responsible: 'Contador',
    };

    const result = await orchestrator.processBatch('batch-multi-company', rows, userSnapshot);

    expect(branchClient.fetchAllDocuments).toHaveBeenCalledTimes(2);
    expect(branchClient.fetchAllDocuments).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 10 }),
      expect.objectContaining({ companyCode: '001' }),
    );
    expect(branchClient.fetchAllDocuments).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: 10 }),
      expect.objectContaining({ companyCode: '002' }),
    );
    expect(result.totalBranchDocuments).toBe(2);
    expect(result.totalMatchedOk).toBe(2);
    expect(result.branchSyncSummary).toEqual([
      expect.objectContaining({
        branchId: 10,
        branchName: 'Servidor Principal (001)',
        companyCode: '001',
        success: true,
        documentsCount: 1,
      }),
      expect.objectContaining({
        branchId: 10,
        branchName: 'Servidor Principal (002)',
        companyCode: '002',
        success: true,
        documentsCount: 1,
      }),
    ]);
  });
});
