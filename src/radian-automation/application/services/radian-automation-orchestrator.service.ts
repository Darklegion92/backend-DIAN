import { InjectQueue } from '@nestjs/bull';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bull';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Repository } from 'typeorm';
import { User } from '@/auth/domain/entities/user.entity';
import { ReceivedDocumentService } from '@/received-document/application/services/received-document.service';
import { BranchDocument } from '../../domain/entities/branch-document.entity';
import { CompanyBranch } from '../../domain/entities/company-branch.entity';
import { CompanyRadianConfig } from '../../domain/entities/company-radian-config.entity';
import { RadianAutomationBatch } from '../../domain/entities/radian-automation-batch.entity';
import { RadianReviewItem } from '../../domain/entities/radian-review-item.entity';
import {
  BranchConnectionMode,
  RadianBatchStatus,
  RadianEventApplyStatus,
  RadianReviewStatus,
  SingleEventStatus,
} from '../../domain/enums/radian-automation.enums';
import {
  BranchSyncResult,
  ParsedDianExcelRow,
  RadianUserSnapshot,
} from '../../domain/interfaces/branch-service-contract.interface';
import { BranchDocumentClientService } from '../../infrastructure/services/branch-document-client.service';
import { ExcelRadianParserService } from '../../infrastructure/services/excel-radian-parser.service';
import { RadianReportMailerService } from '../../infrastructure/services/radian-report-mailer.service';
import { parseCompanyCodes } from '../../domain/utils/company-code.util';
import { CompanyRadianConfigService } from './company-radian-config.service';
import { RadianCrossCheckService } from './radian-cross-check.service';

export interface StartBatchInput {
  companyId: number;
  dateFrom: string;
  dateTo: string;
  dryRun?: boolean;
}

@Injectable()
export class RadianAutomationOrchestratorService {
  private readonly logger = new Logger(RadianAutomationOrchestratorService.name);

  constructor(
    @InjectRepository(CompanyRadianConfig)
    private readonly configRepository: Repository<CompanyRadianConfig>,
    @InjectRepository(CompanyBranch)
    private readonly branchRepository: Repository<CompanyBranch>,
    @InjectRepository(RadianAutomationBatch)
    private readonly batchRepository: Repository<RadianAutomationBatch>,
    @InjectRepository(BranchDocument)
    private readonly branchDocumentRepository: Repository<BranchDocument>,
    @InjectRepository(RadianReviewItem)
    private readonly reviewItemRepository: Repository<RadianReviewItem>,
    @InjectQueue('radian_automation_queue')
    private readonly automationQueue: Queue,
    private readonly companyRadianConfigService: CompanyRadianConfigService,
    private readonly excelParser: ExcelRadianParserService,
    private readonly branchClient: BranchDocumentClientService,
    private readonly crossCheckService: RadianCrossCheckService,
    private readonly receivedDocumentService: ReceivedDocumentService,
    private readonly mailerService: RadianReportMailerService,
  ) {}

  private logBatchStep(
    batchId: string,
    message: string,
    level: 'log' | 'warn' | 'error' = 'log',
  ): void {
    const formatted = `[Lote ${batchId.slice(0, 8)}] ${message}`;
    if (level === 'warn') {
      this.logger.warn(formatted);
    } else if (level === 'error') {
      this.logger.error(formatted);
    } else {
      this.logger.log(formatted);
    }

    try {
      const logDir = path.resolve(process.cwd(), 'logs');
      fs.mkdirSync(logDir, { recursive: true });
      const logPath = path.join(logDir, 'radian-automation.log');
      fs.appendFileSync(
        logPath,
        `${new Date().toISOString()} [${level.toUpperCase()}] ${formatted}\n`,
        'utf8',
      );
    } catch {
      // No interrumpir el flujo si no se puede escribir el archivo de log
    }
  }

  private toUserSnapshot(user: User): RadianUserSnapshot {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      document_person_responsible: user.document_person_responsible,
      first_name_person_responsible: user.first_name_person_responsible,
      last_name_person_responsible: user.last_name_person_responsible,
      organization_department_person_responsible:
        user.organization_department_person_responsible,
      job_title_person_responsible: user.job_title_person_responsible,
    };
  }

  private validateResponsiblePerson(user: User, dryRun: boolean, autoApply: boolean): void {
    if (dryRun || !autoApply) {
      return;
    }
    if (
      !user.document_person_responsible ||
      !user.first_name_person_responsible ||
      !user.last_name_person_responsible ||
      !user.job_title_person_responsible ||
      !user.organization_department_person_responsible
    ) {
      throw new BadRequestException(
        'Debe configurar los datos del responsable RADIAN en su perfil de usuario antes de aplicar acuses automáticos',
      );
    }
  }

  private async enqueueOrRunInBackground(
    batchId: string,
    rows: ParsedDianExcelRow[],
    userSnapshot: RadianUserSnapshot,
  ): Promise<'queue' | 'in_process'> {
    const clientStatus = (this.automationQueue as any)?.client?.status;
    if (clientStatus === 'ready') {
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          this.automationQueue.add(
            'process_radian_batch',
            { batchId, rows, userSnapshot },
            {
              attempts: 1,
              removeOnComplete: true,
              removeOnFail: false,
            },
          ),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('Timeout encolando lote RADIAN en Redis')),
              2000,
            );
          }),
        ]);
        return 'queue';
      } catch (err: any) {
        this.logBatchStep(
          batchId,
          `No se pudo encolar en Bull/Redis (${err?.message || 'error desconocido'}). Ejecutando en segundo plano en memoria.`,
          'warn',
        );
      } finally {
        if (timer) clearTimeout(timer);
      }
    } else {
      this.logBatchStep(
        batchId,
        `Cola Redis no disponible (status=${String(clientStatus ?? 'unknown')}). Ejecutando en segundo plano en memoria.`,
        'warn',
      );
    }

    setImmediate(() => {
      this.processBatch(batchId, rows, userSnapshot).catch((err) => {
        this.logBatchStep(
          batchId,
          `Error no controlado en segundo plano: ${err?.message}`,
          'error',
        );
      });
    });
    return 'in_process';
  }

  async startAutomationBatch(
    input: StartBatchInput,
    file: Express.Multer.File,
    currentUser: User,
  ): Promise<RadianAutomationBatch & { notifyEmails?: string }> {
    if (!file || !file.buffer) {
      throw new BadRequestException('Debe adjuntar el archivo Excel');
    }

    if (input.dateFrom > input.dateTo) {
      throw new BadRequestException(
        'La fecha inicial (dateFrom) no puede ser mayor a la fecha final (dateTo)',
      );
    }

    const company = await this.companyRadianConfigService.resolveAuthorizedCompany(
      input.companyId,
      currentUser,
    );

    const config = await this.configRepository.findOne({
      where: { companyId: input.companyId },
    });

    if (!config || !config.isActive || !config.resultEmails?.trim()) {
      throw new BadRequestException(
        'La empresa no tiene configuración RADIAN activa o correo destino de resultados',
      );
    }

    const activeBranches = await this.branchRepository.find({
      where: { companyId: input.companyId, isActive: true },
    });

    if (activeBranches.length === 0) {
      throw new BadRequestException(
        'La empresa no tiene sucursales activas configuradas para consultar documentos',
      );
    }

    const dryRun = Boolean(input.dryRun);
    this.validateResponsiblePerson(currentUser, dryRun, Boolean(config.autoApplyEvents));

    const parseStartMs = Date.now();
    const parsed = await this.excelParser.parseBuffer(file.buffer, file.originalname);
    const parseMs = Date.now() - parseStartMs;
    if (parsed.totalRows === 0) {
      throw new BadRequestException('El archivo Excel no contiene filas válidas');
    }

    const processableRows = parsed.rows.filter(
      (r) => !this.crossCheckService.isCreditNoteType(r.documentType),
    );
    const omittedCreditNotes = parsed.rows.length - processableRows.length;
    if (processableRows.length === 0) {
      throw new BadRequestException(
        'El archivo Excel no contiene facturas válidas para procesar (solo notas crédito o filas vacías)',
      );
    }

    // Validar que el NIT Receptor de filas recibidas corresponda a la compañía
    const companyNit = this.crossCheckService.normalizeNit(company.identificationNumber);
    const foreignRow = processableRows.find(
      (r) =>
        r.isReceived &&
        r.receiverDocument &&
        r.receiverDocument !== companyNit,
    );
    if (foreignRow) {
      throw new BadRequestException(
        `El Excel contiene documentos cuyo NIT Receptor (${foreignRow.receiverDocument}) no corresponde a la empresa seleccionada (${companyNit})`,
      );
    }

    const batchId = randomUUID();
    const batch = this.batchRepository.create({
      id: batchId,
      companyId: Number(company.id),
      companyNit: company.identificationNumber,
      triggeredByUserId: currentUser.id,
      originalFilename: file.originalname,
      status: RadianBatchStatus.PENDING,
      dryRun,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      totalExcelRows: processableRows.length,
    });

    const saveStartMs = Date.now();
    const savedBatch = await this.batchRepository.save(batch);
    const saveMs = Date.now() - saveStartMs;

    const dispatchStartMs = Date.now();
    const dispatchMode = await this.enqueueOrRunInBackground(
      savedBatch.id,
      processableRows,
      this.toUserSnapshot(currentUser),
    );
    const dispatchMs = Date.now() - dispatchStartMs;

    this.logBatchStep(
      savedBatch.id,
      `[UPLOAD] Excel="${file.originalname}" (${processableRows.length} filas procesables, ${omittedCreditNotes} notas crédito omitidas) parse=${parseMs}ms saveDB=${saveMs}ms dispatch=${dispatchMode}(${dispatchMs}ms) rango=${input.dateFrom}..${input.dateTo} dryRun=${dryRun}`,
    );

    return Object.assign(savedBatch, { notifyEmails: config.resultEmails });
  }

  async processBatch(
    batchId: string,
    rows: ParsedDianExcelRow[],
    userSnapshot: RadianUserSnapshot,
  ): Promise<RadianAutomationBatch> {
    const batch = await this.batchRepository.findOne({ where: { id: batchId } });
    if (!batch) {
      throw new NotFoundException(`Lote ${batchId} no encontrado`);
    }

    const batchStartedMs = Date.now();
    try {
      batch.status = RadianBatchStatus.FETCHING_BRANCHES;
      batch.startedAt = new Date();
      await this.batchRepository.save(batch);

      const config = await this.configRepository.findOne({
        where: { companyId: batch.companyId },
      });
      const branches = await this.branchRepository.find({
        where: { companyId: batch.companyId, isActive: true },
        order: { id: 'ASC' },
      });

      const totalCompanyTargets = branches.reduce((acc, b) => {
        const codes = parseCompanyCodes(b.companyCode);
        return acc + Math.max(1, codes.length);
      }, 0);

      this.logBatchStep(
        batch.id,
        `[PHASE 1: FETCHING_BRANCHES] Iniciando consulta de ${branches.length} sucursal(es) activa(s) (${totalCompanyTargets} empresa(s) SysPlus) para NIT=${batch.companyNit} rango=${batch.dateFrom}..${batch.dateTo}`,
      );

      // Fase 1: Consultar todas las sucursales y todas las empresas SysPlus configuradas en cada sucursal
      const phase1StartMs = Date.now();
      const branchSyncResults: BranchSyncResult[] = [];
      const documentsToInsert: Partial<BranchDocument>[] = [];

      const fetchPromises = branches.map(async (branch) => {
        const endpointLabel =
          branch.connectionMode === BranchConnectionMode.TUNNEL
            ? 'TUNNEL'
            : branch.serviceUrl;
        const companyCodes = parseCompanyCodes(branch.companyCode);
        const targets: Array<string | null> =
          companyCodes.length > 0 ? companyCodes : [null];

        let anyTargetSucceeded = false;

        for (const targetCode of targets) {
          const started = Date.now();
          const displayBranchName =
            targetCode && targets.length > 1
              ? `${branch.name} (${targetCode})`
              : branch.name;

          this.logBatchStep(
            batch.id,
            `Consultando sucursal "${displayBranchName}" (${endpointLabel}, companyCode=${targetCode || '-'})...`,
          );

          try {
            const items = await this.branchClient.fetchAllDocuments(branch, {
              companyNit: batch.companyNit,
              ...(targetCode ? { companyCode: targetCode } : {}),
              dateFrom: batch.dateFrom,
              dateTo: batch.dateTo,
            });

            for (const item of items) {
              const prefix = (item.prefix || '').trim() || null;
              const rawNumber = (item.number || '').trim();
              const docNumber = rawNumber || (item.fullNumber || '').trim();
              const fullNumber = (item.fullNumber || `${prefix || ''}${docNumber}`).trim();
              const normalizedNumber = rawNumber
                ? this.crossCheckService.normalizeFullNumber(prefix, rawNumber)
                : this.crossCheckService.normalizeFullNumber(null, fullNumber);
              const otherTaxesAmount = BranchDocumentClientService.computeOtherTaxesAmount(
                item.otherTaxesAmount,
                item.taxesBreakdown,
              );

              documentsToInsert.push({
                batchId: batch.id,
                companyId: batch.companyId,
                branchId: Number(branch.id),
                branchName: displayBranchName,
                externalId: item.externalId || null,
                prefix,
                documentNumber: docNumber || fullNumber,
                fullNumber,
                normalizedNumber,
                supplierDocument: this.crossCheckService.normalizeNit(item.supplierDocument),
                supplierName: item.supplierName || null,
                issueDate: BranchDocumentClientService.normalizeIssueDate(item.issueDate),
                subtotalAmount:
                  item.subtotal !== undefined && item.subtotal !== null
                    ? Number(item.subtotal)
                    : null,
                taxAmount: Number(item.taxAmount || 0),
                otherTaxesAmount,
                taxesBreakdown: item.taxesBreakdown || null,
                retentionsBreakdown: item.retentionsBreakdown || null,
                totalAmount: Number(item.totalAmount || 0),
                paymentForm: item.paymentForm || null,
                cufe: item.cufe || null,
                rawPayload: item,
              });
            }

            anyTargetSucceeded = true;
            const branchDurationMs = Date.now() - started;
            this.logBatchStep(
              batch.id,
              `Sucursal "${displayBranchName}" OK: ${items.length} documentos en ${branchDurationMs}ms`,
            );

            branchSyncResults.push({
              branchId: Number(branch.id),
              branchName: displayBranchName,
              branchCode: branch.code,
              companyCode: targetCode,
              success: true,
              documentsCount: items.length,
              durationMs: branchDurationMs,
            });
          } catch (err: any) {
            const branchDurationMs = Date.now() - started;
            const errorMessage =
              err?.response?.data?.detail ||
              err?.response?.data?.message ||
              err?.message ||
              'Error consultando sucursal';
            this.logBatchStep(
              batch.id,
              `Error consultando sucursal ${displayBranchName} (${branchDurationMs}ms): ${errorMessage}`,
              'error',
            );
            branchSyncResults.push({
              branchId: Number(branch.id),
              branchName: displayBranchName,
              branchCode: branch.code,
              companyCode: targetCode,
              success: false,
              documentsCount: 0,
              errorMessage:
                typeof errorMessage === 'string'
                  ? errorMessage
                  : JSON.stringify(errorMessage),
              durationMs: branchDurationMs,
            });
          }
        }

        if (anyTargetSucceeded) {
          branch.lastSyncAt = new Date();
          await this.branchRepository.save(branch);
        }
      });

      await Promise.all(fetchPromises);

      // Persistir documentos de sucursales en chunks de 500
      const branchSaveStartMs = Date.now();
      const savedBranchDocs: BranchDocument[] = [];
      for (let i = 0; i < documentsToInsert.length; i += 500) {
        const chunk = documentsToInsert.slice(i, i + 500);
        const created = chunk.map((c) => this.branchDocumentRepository.create(c));
        const saved = await this.branchDocumentRepository.save(created);
        savedBranchDocs.push(...saved);
      }
      this.logBatchStep(
        batch.id,
        `[PHASE 1 DONE] ${savedBranchDocs.length} documentos guardados en DB (saveDB=${Date.now() - branchSaveStartMs}ms, totalPhase1=${Date.now() - phase1StartMs}ms)`,
      );

      batch.branchSyncSummary = branchSyncResults;
      batch.totalBranchDocuments = savedBranchDocs.length;
      batch.status = RadianBatchStatus.CROSS_CHECKING;
      await this.batchRepository.save(batch);

      // Fase 2: Cruce y revisión
      const phase2StartMs = Date.now();
      const tolerance = Number(config?.amountTolerance ?? 1.0);
      const reviewPayloads = this.crossCheckService.crossCheckRows(
        batch.id,
        batch.companyId,
        rows,
        savedBranchDocs,
        tolerance,
      );
      const crossCheckMs = Date.now() - phase2StartMs;

      const reviewSaveStartMs = Date.now();
      const savedItems: RadianReviewItem[] = [];
      for (let i = 0; i < reviewPayloads.length; i += 500) {
        const chunk = reviewPayloads.slice(i, i + 500);
        const entities = chunk.map((p) => this.reviewItemRepository.create(p));
        const saved = await this.reviewItemRepository.save(entities);
        savedItems.push(...saved);
      }
      this.logBatchStep(
        batch.id,
        `[PHASE 2: CROSS_CHECKING DONE] ${savedItems.length} filas procesadas (crossCheck=${crossCheckMs}ms, saveDB=${Date.now() - reviewSaveStartMs}ms)`,
      );

      // Fase 3: Aplicar 3 acuses a Facturas de Crédito MATCHED_OK y solo 1er acuse (030) a Facturas de Crédito que fallen validación
      batch.status = RadianBatchStatus.APPLYING_EVENTS;
      await this.batchRepository.save(batch);

      const phase3StartMs = Date.now();
      const shouldApply = !batch.dryRun && Boolean(config?.autoApplyEvents ?? true);
      const eligible3Count = savedItems.filter(
        (item) =>
          item.reviewStatus === RadianReviewStatus.MATCHED_OK &&
          item.isCredit &&
          item.radianStatus === RadianEventApplyStatus.PENDING,
      ).length;
      const eligible030OnlyCount = savedItems.filter(
        (item) =>
          this.isFailedValidationStatus(item.reviewStatus) &&
          item.isCredit &&
          item.radianStatus === RadianEventApplyStatus.PENDING,
      ).length;
      this.logBatchStep(
        batch.id,
        `[PHASE 3: APPLYING_EVENTS] shouldApply=${shouldApply} elegibles3Acuses=${eligible3Count} elegiblesSolo030=${eligible030OnlyCount}`,
      );
      await this.applyEventsForItems(
        savedItems,
        batch.companyNit,
        userSnapshot,
        shouldApply,
        batch.id,
      );
      this.logBatchStep(
        batch.id,
        `[PHASE 3 DONE] Duración eventos RADIAN=${Date.now() - phase3StartMs}ms`,
      );

      // Recalcular contadores finales
      this.recomputeBatchCounters(batch, savedItems);

      // Fase 4: Enviar correo consolidado (omitido en modo prueba)
      let emailError = false;
      if (batch.dryRun) {
        batch.emailSent = false;
        this.logBatchStep(
          batch.id,
          '[PHASE 4 SKIPPED] Modo prueba activo (dryRun=true): no se envía correo electrónico.',
        );
      } else {
        batch.status = RadianBatchStatus.SENDING_EMAIL;
        await this.batchRepository.save(batch);

        const companyDto = await this.companyRadianConfigService['companyService'].getCompanyByNit(
          batch.companyNit,
        );

        const phase4StartMs = Date.now();
        if (companyDto && config?.resultEmails) {
          this.logBatchStep(
            batch.id,
            `[PHASE 4: SENDING_EMAIL] Enviando reporte a ${config.resultEmails}...`,
          );
          const mailResult = await this.mailerService.sendBatchReportEmail(
            companyDto,
            config.resultEmails,
            batch,
            savedItems,
            savedBranchDocs,
          );
          batch.emailSent = mailResult.sent;
          batch.emailSentTo = mailResult.recipients || config.resultEmails;
          if (!mailResult.sent && mailResult.error) {
            emailError = true;
            batch.errorMessage = `Correo: ${mailResult.error}`;
            this.logBatchStep(
              batch.id,
              `[PHASE 4 ERROR] ${mailResult.error} (${Date.now() - phase4StartMs}ms)`,
              'warn',
            );
          } else {
            this.logBatchStep(
              batch.id,
              `[PHASE 4 DONE] Correo enviado=${mailResult.sent} (${Date.now() - phase4StartMs}ms)`,
            );
          }
        }
      }

      const hasBranchErrors = branchSyncResults.some((b) => !b.success);
      const hasEventErrors = batch.totalEventsFailed > 0;
      batch.status =
        hasBranchErrors || hasEventErrors || emailError
          ? RadianBatchStatus.COMPLETED_WITH_ERRORS
          : RadianBatchStatus.COMPLETED;
      batch.finishedAt = new Date();
      const finishedBatch = await this.batchRepository.save(batch);
      this.logBatchStep(
        batch.id,
        `[FINISHED] status=${finishedBatch.status} totalMs=${Date.now() - batchStartedMs}ms excel=${finishedBatch.totalExcelRows} branchDocs=${finishedBatch.totalBranchDocuments} ok=${finishedBatch.totalMatchedOk} discrep=${finishedBatch.totalDiscrepancies} notFound=${finishedBatch.totalNotFound} applied=${finishedBatch.totalEventsApplied} failed=${finishedBatch.totalEventsFailed}`,
      );
      return finishedBatch;
    } catch (error: any) {
      batch.status = RadianBatchStatus.FAILED;
      batch.errorMessage = error?.message || 'Error inesperado ejecutando el lote RADIAN';
      batch.finishedAt = new Date();
      await this.batchRepository.save(batch);
      this.logBatchStep(
        batchId,
        `[FAILED] totalMs=${Date.now() - batchStartedMs}ms error=${batch.errorMessage}`,
        'error',
      );
      return batch;
    }
  }

  private isFailedValidationStatus(status: RadianReviewStatus): boolean {
    return (
      status === RadianReviewStatus.DISCREPANCY ||
      status === RadianReviewStatus.NOT_FOUND_IN_BRANCHES ||
      status === RadianReviewStatus.DUPLICATE_IN_BRANCHES ||
      status === RadianReviewStatus.INVALID_EXCEL_ROW
    );
  }

  private async applyEventsForItems(
    items: RadianReviewItem[],
    companyNit: string,
    userSnapshot: RadianUserSnapshot,
    shouldApply: boolean,
    batchId?: string,
  ): Promise<void> {
    for (const item of items) {
      const isMatchedCredit = item.reviewStatus === RadianReviewStatus.MATCHED_OK;
      const isFailedCredit = this.isFailedValidationStatus(item.reviewStatus);

      if (
        (!isMatchedCredit && !isFailedCredit) ||
        !item.isCredit ||
        item.radianStatus !== RadianEventApplyStatus.PENDING
      ) {
        continue;
      }

      const onlyFirstEvent = isFailedCredit;

      if (!item.excelCufe) {
        item.radianStatus = RadianEventApplyStatus.SKIPPED_NO_CUFE;
        item.event030Status = SingleEventStatus.SKIPPED;
        item.event032Status = SingleEventStatus.SKIPPED;
        item.event033Status = SingleEventStatus.SKIPPED;
        item.radianErrorMessage = 'Documento sin CUFE para enviar eventos RADIAN';
        await this.reviewItemRepository.save(item);
        continue;
      }

      if (!shouldApply) {
        item.radianStatus = RadianEventApplyStatus.SKIPPED_DRY_RUN;
        item.event030Status = SingleEventStatus.SKIPPED;
        item.event032Status = SingleEventStatus.SKIPPED;
        item.event033Status = SingleEventStatus.SKIPPED;
        await this.reviewItemRepository.save(item);
        continue;
      }

      const existing = await this.receivedDocumentService.findByCufe(item.excelCufe);
      if (existing?.aceptacion) {
        item.radianStatus = RadianEventApplyStatus.SKIPPED_ALREADY_ACCEPTED;
        item.event030Status = SingleEventStatus.ALREADY_EXISTS;
        item.event032Status = SingleEventStatus.ALREADY_EXISTS;
        item.event033Status = SingleEventStatus.ALREADY_EXISTS;
        item.processedAt = new Date();
        await this.reviewItemRepository.save(item);
        continue;
      }

      if (onlyFirstEvent && existing?.acu_recibo) {
        item.radianStatus = RadianEventApplyStatus.APPLIED_030_ONLY;
        item.event030Status = SingleEventStatus.ALREADY_EXISTS;
        item.event032Status = SingleEventStatus.SKIPPED;
        item.event033Status = SingleEventStatus.SKIPPED;
        item.processedAt = new Date();
        await this.reviewItemRepository.save(item);
        continue;
      }

      const itemStartMs = Date.now();
      const applyResult = onlyFirstEvent
        ? await this.receivedDocumentService.applyFirstEventForCufe(
            item.excelCufe,
            userSnapshot as any,
            companyNit,
          )
        : await this.receivedDocumentService.applyThreeEventsForCufe(
            item.excelCufe,
            userSnapshot as any,
            companyNit,
          );
      if (batchId) {
        this.logBatchStep(
          batchId,
          `Eventos DIAN factura ${item.excelDocumentNumber || item.excelFolio || item.excelCufe.slice(0, 12)} (${onlyFirstEvent ? 'solo 030 por falla en validación' : '3 acuses'}): ${applyResult.overallStatus} (${Date.now() - itemStartMs}ms)`,
        );
      }

      item.event030Status = applyResult.event030;
      item.event032Status = applyResult.event032;
      item.event033Status = applyResult.event033;
      item.radianResponseLog = applyResult.responses;
      item.radianErrorMessage = applyResult.errorMessage || null;
      item.processedAt = new Date();

      switch (applyResult.overallStatus) {
        case 'APPLIED_ALL_3':
          item.radianStatus = RadianEventApplyStatus.APPLIED_ALL_3;
          break;
        case 'APPLIED_030_ONLY':
          item.radianStatus = RadianEventApplyStatus.APPLIED_030_ONLY;
          break;
        case 'SKIPPED_NOT_CREDIT':
          item.radianStatus = RadianEventApplyStatus.SKIPPED_NOT_CREDIT;
          break;
        case 'PARTIAL_ERROR':
          item.radianStatus = RadianEventApplyStatus.PARTIAL_ERROR;
          break;
        default:
          item.radianStatus = RadianEventApplyStatus.FAILED;
          break;
      }

      await this.reviewItemRepository.save(item);
    }
  }

  private recomputeBatchCounters(
    batch: RadianAutomationBatch,
    items: RadianReviewItem[],
  ): void {
    batch.totalInvoices = items.filter(
      (i) =>
        i.reviewStatus !== RadianReviewStatus.SKIPPED_NON_INVOICE &&
        i.reviewStatus !== RadianReviewStatus.SKIPPED_NOT_RECEIVED,
    ).length;
    batch.totalNonInvoices = items.filter(
      (i) =>
        i.reviewStatus === RadianReviewStatus.SKIPPED_NON_INVOICE ||
        i.reviewStatus === RadianReviewStatus.SKIPPED_NOT_RECEIVED,
    ).length;
    batch.totalInvalidRows = items.filter(
      (i) => i.reviewStatus === RadianReviewStatus.INVALID_EXCEL_ROW,
    ).length;
    batch.totalMatchedOk = items.filter(
      (i) => i.reviewStatus === RadianReviewStatus.MATCHED_OK,
    ).length;
    batch.totalDiscrepancies = items.filter(
      (i) => i.reviewStatus === RadianReviewStatus.DISCREPANCY,
    ).length;
    batch.totalNotFound = items.filter(
      (i) =>
        i.reviewStatus === RadianReviewStatus.NOT_FOUND_IN_BRANCHES ||
        i.reviewStatus === RadianReviewStatus.DUPLICATE_IN_BRANCHES,
    ).length;
    batch.totalCreditEligible = items.filter(
      (i) => i.reviewStatus === RadianReviewStatus.MATCHED_OK && i.isCredit,
    ).length;
    batch.totalNonCredit = items.filter(
      (i) => i.reviewStatus === RadianReviewStatus.MATCHED_OK && !i.isCredit,
    ).length;
    batch.totalEventsApplied = items.filter(
      (i) =>
        i.radianStatus === RadianEventApplyStatus.APPLIED_ALL_3 ||
        i.radianStatus === RadianEventApplyStatus.SKIPPED_ALREADY_ACCEPTED,
    ).length;
    batch.totalEventsFailed = items.filter(
      (i) =>
        i.radianStatus === RadianEventApplyStatus.FAILED ||
        i.radianStatus === RadianEventApplyStatus.PARTIAL_ERROR,
    ).length;
  }

  async listBatches(
    currentUser: User,
    companyId?: number,
    page = 1,
    limit = 10,
  ) {
    let targetCompanyId = companyId;
    if (targetCompanyId) {
      await this.companyRadianConfigService.resolveAuthorizedCompany(
        targetCompanyId,
        currentUser,
      );
    } else if (currentUser.role === 'USER' && currentUser.company_document) {
      const company = await this.companyRadianConfigService['companyService'].getCompanyByNit(
        currentUser.company_document,
      );
      if (company) {
        targetCompanyId = Number(company.id);
      }
    }

    const qb = this.batchRepository
      .createQueryBuilder('b')
      .orderBy('b.createdAt', 'DESC');

    if (targetCompanyId) {
      qb.where('b.companyId = :companyId', { companyId: targetCompanyId });
    } else if (currentUser.role !== 'ADMIN') {
      const nits = await this.companyRadianConfigService['companyService'].getAssignedCompanyNits(
        currentUser.id,
      );
      if (nits.length === 0) {
        return { items: [], total: 0, page, limit, totalPages: 0 };
      }
      qb.where('b.companyNit IN (:...nits)', { nits });
    }

    const [items, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getBatchById(batchId: string, currentUser: User): Promise<RadianAutomationBatch> {
    const batch = await this.batchRepository.findOne({ where: { id: batchId } });
    if (!batch) {
      throw new NotFoundException(`Lote ${batchId} no encontrado`);
    }
    await this.companyRadianConfigService.resolveAuthorizedCompany(
      batch.companyId,
      currentUser,
    );
    return batch;
  }

  async getBatchItems(
    batchId: string,
    currentUser: User,
    filters: {
      reviewStatus?: string;
      radianStatus?: string;
      branchId?: number;
      search?: string;
      page?: number;
      limit?: number;
    },
  ) {
    await this.getBatchById(batchId, currentUser);
    const page = filters.page || 1;
    const limit = filters.limit || 25;

    const qb = this.reviewItemRepository
      .createQueryBuilder('item')
      .where('item.batchId = :batchId', { batchId })
      .orderBy('item.excelRowNumber', 'ASC');

    if (filters.reviewStatus) {
      qb.andWhere('item.reviewStatus = :reviewStatus', {
        reviewStatus: filters.reviewStatus,
      });
    }
    if (filters.radianStatus) {
      qb.andWhere('item.radianStatus = :radianStatus', {
        radianStatus: filters.radianStatus,
      });
    }
    if (filters.branchId) {
      qb.andWhere('item.branchId = :branchId', { branchId: filters.branchId });
    }
    if (filters.search) {
      const s = `%${filters.search.trim()}%`;
      qb.andWhere(
        '(item.excelDocumentNumber LIKE :s OR item.excelSupplierDocument LIKE :s OR item.excelSupplierName LIKE :s OR item.excelCufe LIKE :s)',
        { s },
      );
    }

    const [items, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getBatchBranchDocuments(
    batchId: string,
    currentUser: User,
    filters: {
      branchId?: number;
      search?: string;
      page?: number;
      limit?: number;
    },
  ) {
    await this.getBatchById(batchId, currentUser);
    const page = filters.page || 1;
    const limit = filters.limit || 25;

    const qb = this.branchDocumentRepository
      .createQueryBuilder('doc')
      .where('doc.batchId = :batchId', { batchId })
      .orderBy('doc.id', 'ASC');

    if (filters.branchId) {
      qb.andWhere('doc.branchId = :branchId', { branchId: filters.branchId });
    }
    if (filters.search) {
      const s = `%${filters.search.trim()}%`;
      qb.andWhere(
        '(doc.fullNumber LIKE :s OR doc.supplierDocument LIKE :s OR doc.supplierName LIKE :s)',
        { s },
      );
    }

    const [items, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async exportBatchExcel(batchId: string, currentUser: User): Promise<{
    buffer: Buffer;
    filename: string;
  }> {
    const batch = await this.getBatchById(batchId, currentUser);
    const items = await this.reviewItemRepository.find({
      where: { batchId },
      order: { excelRowNumber: 'ASC' },
    });
    const branchDocs = await this.branchDocumentRepository.find({
      where: { batchId },
      order: { id: 'ASC' },
    });

    const buffer = await this.mailerService.generateBatchExcelReport(
      batch,
      items,
      branchDocs,
    );
    return {
      buffer,
      filename: `radian-resultado-${batch.companyNit}-${batch.id.slice(0, 8)}.xlsx`,
    };
  }

  async retryFailedEvents(
    batchId: string,
    currentUser: User,
  ): Promise<RadianAutomationBatch> {
    const batch = await this.getBatchById(batchId, currentUser);
    this.validateResponsiblePerson(currentUser, false, true);

    const items = await this.reviewItemRepository.find({
      where: { batchId },
      order: { excelRowNumber: 'ASC' },
    });

    const eligibleItems = items.filter(
      (item) =>
        (item.reviewStatus === RadianReviewStatus.MATCHED_OK ||
          this.isFailedValidationStatus(item.reviewStatus)) &&
        item.isCredit &&
        (item.radianStatus === RadianEventApplyStatus.FAILED ||
          item.radianStatus === RadianEventApplyStatus.PARTIAL_ERROR ||
          item.radianStatus === RadianEventApplyStatus.SKIPPED_DRY_RUN ||
          item.radianStatus === RadianEventApplyStatus.PENDING),
    );

    for (const item of eligibleItems) {
      item.radianStatus = RadianEventApplyStatus.PENDING;
    }

    batch.dryRun = false;
    batch.status = RadianBatchStatus.APPLYING_EVENTS;
    await this.batchRepository.save(batch);

    await this.applyEventsForItems(
      eligibleItems,
      batch.companyNit,
      this.toUserSnapshot(currentUser),
      true,
      batch.id,
    );

    const updatedItems = await this.reviewItemRepository.find({
      where: { batchId },
      order: { excelRowNumber: 'ASC' },
    });
    this.recomputeBatchCounters(batch, updatedItems);

    const hasBranchErrors = (batch.branchSyncSummary || []).some((b) => !b.success);
    batch.status =
      hasBranchErrors || batch.totalEventsFailed > 0
        ? RadianBatchStatus.COMPLETED_WITH_ERRORS
        : RadianBatchStatus.COMPLETED;
    batch.finishedAt = new Date();

    return this.batchRepository.save(batch);
  }
}
