import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as ExcelJS from 'exceljs';
import * as nodemailer from 'nodemailer';
import { CompanyWithCertificateDto } from '@/company/presentation/dtos/company-with-certificate.dto';
import { BranchDocument } from '../../domain/entities/branch-document.entity';
import { RadianAutomationBatch } from '../../domain/entities/radian-automation-batch.entity';
import { RadianReviewItem } from '../../domain/entities/radian-review-item.entity';
import {
  RadianEventApplyStatus,
  RadianReviewStatus,
} from '../../domain/enums/radian-automation.enums';

@Injectable()
export class RadianReportMailerService {
  private readonly logger = new Logger(RadianReportMailerService.name);

  constructor(private readonly configService: ConfigService) {}

  async generateBatchExcelReport(
    batch: RadianAutomationBatch,
    items: RadianReviewItem[],
    branchDocuments: BranchDocument[],
  ): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Sistema Automatización RADIAN';
    workbook.created = new Date();

    // Hoja 1: Resumen Ejecutivo
    const summarySheet = workbook.addWorksheet('Resumen Ejecutivo');
    summarySheet.columns = [
      { header: 'Indicador', key: 'label', width: 42 },
      { header: 'Valor', key: 'value', width: 45 },
    ];
    summarySheet.getRow(1).font = { bold: true };

    const totalApplied030Only = items.filter(
      (i) => i.radianStatus === RadianEventApplyStatus.APPLIED_030_ONLY,
    ).length;

    const summaryRows: Array<{ label: string; value: string | number }> = [
      { label: 'ID Lote', value: batch.id },
      { label: 'NIT Empresa', value: batch.companyNit },
      { label: 'Archivo Excel Procesado', value: batch.originalFilename },
      { label: 'Rango Fechas Sucursales', value: `${batch.dateFrom} a ${batch.dateTo}` },
      { label: 'Modo Solo Revisión (Dry Run)', value: batch.dryRun ? 'SÍ' : 'NO' },
      { label: 'Estado Lote', value: batch.status },
      { label: 'Total Filas Excel', value: batch.totalExcelRows },
      { label: 'Total Facturas Electrónicas', value: batch.totalInvoices },
      { label: 'Total No Facturas (Notas/Otros)', value: batch.totalNonInvoices },
      { label: 'Filas Inválidas (Falta Folio/NIT/Fecha/CUFE)', value: batch.totalInvalidRows },
      { label: 'Documentos Consultados Sucursales', value: batch.totalBranchDocuments },
      { label: 'Revisión OK (MATCHED_OK)', value: batch.totalMatchedOk },
      { label: 'Discrepancias (Fecha/Total/IVA/Otros Imp.)', value: batch.totalDiscrepancies },
      { label: 'No Encontradas en Sucursales', value: batch.totalNotFound },
      { label: 'Elegibles Crédito (Forma Pago = 2)', value: batch.totalCreditEligible },
      { label: 'Contado Omitidas (Forma Pago = 1)', value: batch.totalNonCredit },
      { label: '3 Acuses RADIAN Aplicados', value: batch.totalEventsApplied },
      { label: 'Solo 1er Acuse (030) Aplicado (Crédito con falla en validación)', value: totalApplied030Only },
      { label: 'Eventos RADIAN con Error', value: batch.totalEventsFailed },
    ];
    summaryRows.forEach((r) => summarySheet.addRow(r));

    if (Array.isArray(batch.branchSyncSummary) && batch.branchSyncSummary.length > 0) {
      summarySheet.addRow({});
      const headerRow = summarySheet.addRow({ label: 'Sucursal', value: 'Resultado Sincronización' });
      headerRow.font = { bold: true };
      for (const br of batch.branchSyncSummary) {
        summarySheet.addRow({
          label: `${br.branchName}${br.branchCode ? ` (${br.branchCode})` : ''}`,
          value: br.success
            ? `OK - ${br.documentsCount} documentos (${br.durationMs} ms)`
            : `ERROR - ${br.errorMessage}`,
        });
      }
    }

    // Hoja 2: Facturas Revisadas y Acuses
    const invoicesSheet = workbook.addWorksheet('Facturas Revisadas y Acuses');
    invoicesSheet.columns = [
      { header: 'Fila Excel', key: 'excelRowNumber', width: 12 },
      { header: 'Prefijo', key: 'excelPrefix', width: 12 },
      { header: 'Folio', key: 'excelFolio', width: 15 },
      { header: 'Número Completo', key: 'excelDocumentNumber', width: 18 },
      { header: 'NIT Emisor', key: 'excelSupplierDocument', width: 16 },
      { header: 'Nombre Emisor', key: 'excelSupplierName', width: 32 },
      { header: 'Forma Pago', key: 'paymentType', width: 14 },
      { header: 'Fecha Emisión Excel', key: 'excelIssueDate', width: 18 },
      { header: 'Fecha Emisión Sucursal', key: 'branchIssueDate', width: 18 },
      { header: 'Sucursal', key: 'branchName', width: 25 },
      { header: 'Total Excel', key: 'excelInvoiceAmount', width: 16 },
      { header: 'Total Sucursal', key: 'branchInvoiceAmount', width: 16 },
      { header: 'Dif. Total', key: 'amountDifference', width: 14 },
      { header: 'IVA Excel', key: 'excelTaxAmount', width: 16 },
      { header: 'IVA Sucursal', key: 'branchTaxAmount', width: 16 },
      { header: 'Dif. IVA', key: 'taxDifference', width: 14 },
      { header: 'Otros Imp. Excel', key: 'excelOtherTaxesAmount', width: 16 },
      { header: 'Otros Imp. Sucursal', key: 'branchOtherTaxesAmount', width: 18 },
      { header: 'Dif. Otros Imp.', key: 'otherTaxesDifference', width: 15 },
      { header: 'Estado Revisión', key: 'reviewStatus', width: 22 },
      { header: 'Campos con Error/Discrepancia', key: 'mismatchFields', width: 28 },
      { header: 'Notas Revisión', key: 'reviewNotes', width: 42 },
      { header: 'Estado RADIAN', key: 'radianStatus', width: 24 },
      { header: 'Acuse 030', key: 'event030Status', width: 15 },
      { header: 'Recibo 032', key: 'event032Status', width: 15 },
      { header: 'Aceptación 033', key: 'event033Status', width: 16 },
      { header: 'CUFE', key: 'excelCufe', width: 40 },
      { header: 'Error RADIAN', key: 'radianErrorMessage', width: 35 },
    ];
    invoicesSheet.getRow(1).font = { bold: true };

    // Hoja 3: No Aplicables y Errores Excel
    const skippedSheet = workbook.addWorksheet('No Aplicables y Errores Excel');
    skippedSheet.columns = [
      { header: 'Fila Excel', key: 'excelRowNumber', width: 12 },
      { header: 'Tipo Documento', key: 'excelDocumentType', width: 26 },
      { header: 'Grupo', key: 'excelGroup', width: 14 },
      { header: 'Prefijo', key: 'excelPrefix', width: 12 },
      { header: 'Folio', key: 'excelFolio', width: 15 },
      { header: 'NIT Emisor', key: 'excelSupplierDocument', width: 16 },
      { header: 'Nombre Emisor', key: 'excelSupplierName', width: 32 },
      { header: 'Total Excel', key: 'excelInvoiceAmount', width: 16 },
      { header: 'Estado Revisión', key: 'reviewStatus', width: 22 },
      { header: 'Campos Faltantes', key: 'mismatchFields', width: 26 },
      { header: 'Observación', key: 'reviewNotes', width: 45 },
    ];
    skippedSheet.getRow(1).font = { bold: true };

    for (const item of items) {
      const normalizedDocType = (item.excelDocumentType || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
      if (
        normalizedDocType.includes('nota de credito') ||
        normalizedDocType.includes('nota credito')
      ) {
        continue;
      }

      if (
        item.reviewStatus === RadianReviewStatus.SKIPPED_NON_INVOICE ||
        item.reviewStatus === RadianReviewStatus.SKIPPED_NOT_RECEIVED ||
        item.reviewStatus === RadianReviewStatus.INVALID_EXCEL_ROW
      ) {
        skippedSheet.addRow({
          excelRowNumber: item.excelRowNumber,
          excelDocumentType: item.excelDocumentType || '',
          excelGroup: item.excelGroup || '',
          excelPrefix: item.excelPrefix || '',
          excelFolio: item.excelFolio || '',
          excelSupplierDocument: item.excelSupplierDocument || '',
          excelSupplierName: item.excelSupplierName || '',
          excelInvoiceAmount: Number(item.excelInvoiceAmount || 0),
          reviewStatus: item.reviewStatus,
          mismatchFields: Array.isArray(item.mismatchFields)
            ? item.mismatchFields.join(', ')
            : '',
          reviewNotes: item.reviewNotes || '',
        });
        continue;
      }

      invoicesSheet.addRow({
        excelRowNumber: item.excelRowNumber,
        excelPrefix: item.excelPrefix || '',
        excelFolio: item.excelFolio || '',
        excelDocumentNumber: item.excelDocumentNumber || '',
        excelSupplierDocument: item.excelSupplierDocument || '',
        excelSupplierName: item.excelSupplierName || '',
        paymentType: item.isCredit ? 'Crédito (2)' : `Contado (${item.excelPaymentForm || '1'})`,
        excelIssueDate: item.excelIssueDate || '',
        branchIssueDate: item.branchIssueDate || '',
        branchName: item.branchName || '',
        excelInvoiceAmount: Number(item.excelInvoiceAmount || 0),
        branchInvoiceAmount:
          item.branchInvoiceAmount !== null ? Number(item.branchInvoiceAmount) : '',
        amountDifference:
          item.amountDifference !== null ? Number(item.amountDifference) : '',
        excelTaxAmount: Number(item.excelTaxAmount || 0),
        branchTaxAmount:
          item.branchTaxAmount !== null ? Number(item.branchTaxAmount) : '',
        taxDifference: item.taxDifference !== null ? Number(item.taxDifference) : '',
        excelOtherTaxesAmount: Number(item.excelOtherTaxesAmount || 0),
        branchOtherTaxesAmount:
          item.branchOtherTaxesAmount !== null
            ? Number(item.branchOtherTaxesAmount)
            : '',
        otherTaxesDifference:
          item.otherTaxesDifference !== null
            ? Number(item.otherTaxesDifference)
            : '',
        reviewStatus: item.reviewStatus,
        mismatchFields: Array.isArray(item.mismatchFields)
          ? item.mismatchFields.join(', ')
          : '',
        reviewNotes: item.reviewNotes || '',
        radianStatus: item.radianStatus,
        event030Status: item.event030Status || '',
        event032Status: item.event032Status || '',
        event033Status: item.event033Status || '',
        excelCufe: item.excelCufe || '',
        radianErrorMessage: item.radianErrorMessage || '',
      });
    }

    // Hoja 4: Documentos Consultados Sucursales
    const branchSheet = workbook.addWorksheet('Documentos Sucursales');
    branchSheet.columns = [
      { header: 'Sucursal', key: 'branchName', width: 26 },
      { header: 'ID Externo', key: 'externalId', width: 20 },
      { header: 'Prefijo', key: 'prefix', width: 12 },
      { header: 'Número', key: 'documentNumber', width: 16 },
      { header: 'Número Completo', key: 'fullNumber', width: 18 },
      { header: 'NIT Proveedor', key: 'supplierDocument', width: 16 },
      { header: 'Nombre Proveedor', key: 'supplierName', width: 32 },
      { header: 'Fecha Emisión', key: 'issueDate', width: 14 },
      { header: 'IVA', key: 'taxAmount', width: 15 },
      { header: 'Otros Impuestos', key: 'otherTaxesAmount', width: 16 },
      { header: 'Total', key: 'totalAmount', width: 16 },
      { header: 'Forma Pago', key: 'paymentForm', width: 12 },
    ];
    branchSheet.getRow(1).font = { bold: true };

    for (const doc of branchDocuments) {
      branchSheet.addRow({
        branchName: doc.branchName,
        externalId: doc.externalId || '',
        prefix: doc.prefix || '',
        documentNumber: doc.documentNumber,
        fullNumber: doc.fullNumber,
        supplierDocument: doc.supplierDocument,
        supplierName: doc.supplierName || '',
        issueDate: doc.issueDate || '',
        taxAmount: Number(doc.taxAmount || 0),
        otherTaxesAmount: Number(doc.otherTaxesAmount || 0),
        totalAmount: Number(doc.totalAmount || 0),
        paymentForm: doc.paymentForm || '',
      });
    }

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(arrayBuffer);
  }

  private buildHtmlBody(
    batch: RadianAutomationBatch,
    totalApplied030Only = 0,
  ): string {
    const branchesHtml = (batch.branchSyncSummary || [])
      .map(
        (b) => `
        <tr>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${b.branchName}</td>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${b.success ? 'OK' : 'ERROR'}</td>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${b.documentsCount}</td>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${b.errorMessage || '-'}</td>
        </tr>`,
      )
      .join('');

    return `
      <div style="font-family:Arial,sans-serif;color:#111827;max-width:760px;">
        <h2 style="color:#1e40af;margin-bottom:4px;">Resultado Automatización RADIAN</h2>
        <p style="margin-top:0;color:#4b5563;">
          Empresa NIT: <strong>${batch.companyNit}</strong> | Archivo: <strong>${batch.originalFilename}</strong><br/>
          Rango consultado en sucursales: <strong>${batch.dateFrom}</strong> a <strong>${batch.dateTo}</strong><br/>
          Estado del lote: <strong>${batch.status}</strong> ${batch.dryRun ? '(MODO PRUEBA - SIN ENVÍO DIAN)' : ''}
        </p>

        <table style="border-collapse:collapse;width:100%;margin:16px 0;font-size:14px;">
          <tr style="background:#f3f4f6;">
            <th style="text-align:left;padding:8px 10px;border:1px solid #e5e7eb;">Métrica</th>
            <th style="text-align:right;padding:8px 10px;border:1px solid #e5e7eb;">Cantidad</th>
          </tr>
          <tr><td style="padding:6px 10px;border:1px solid #e5e7eb;">Total filas Excel</td><td style="text-align:right;padding:6px 10px;border:1px solid #e5e7eb;">${batch.totalExcelRows}</td></tr>
          <tr><td style="padding:6px 10px;border:1px solid #e5e7eb;">Facturas electrónicas recibidas</td><td style="text-align:right;padding:6px 10px;border:1px solid #e5e7eb;">${batch.totalInvoices}</td></tr>
          <tr><td style="padding:6px 10px;border:1px solid #e5e7eb;">No aplicables (Notas crédito/otros)</td><td style="text-align:right;padding:6px 10px;border:1px solid #e5e7eb;">${batch.totalNonInvoices}</td></tr>
          <tr><td style="padding:6px 10px;border:1px solid #e5e7eb;">Errores de formato Excel (Folio/NIT/Fecha/CUFE)</td><td style="text-align:right;padding:6px 10px;border:1px solid #e5e7eb;">${batch.totalInvalidRows}</td></tr>
          <tr><td style="padding:6px 10px;border:1px solid #e5e7eb;">Documentos consultados en sucursales</td><td style="text-align:right;padding:6px 10px;border:1px solid #e5e7eb;">${batch.totalBranchDocuments}</td></tr>
          <tr><td style="padding:6px 10px;border:1px solid #e5e7eb;">Revisión aprobada (MATCHED_OK)</td><td style="text-align:right;padding:6px 10px;border:1px solid #e5e7eb;"><strong>${batch.totalMatchedOk}</strong></td></tr>
          <tr><td style="padding:6px 10px;border:1px solid #e5e7eb;">Discrepancias (Fecha/Total/IVA/Otros Imp.)</td><td style="text-align:right;padding:6px 10px;border:1px solid #e5e7eb;">${batch.totalDiscrepancies}</td></tr>
          <tr><td style="padding:6px 10px;border:1px solid #e5e7eb;">No encontradas en sucursales</td><td style="text-align:right;padding:6px 10px;border:1px solid #e5e7eb;">${batch.totalNotFound}</td></tr>
          <tr><td style="padding:6px 10px;border:1px solid #e5e7eb;">Contado omitidas (sin envío de acuses)</td><td style="text-align:right;padding:6px 10px;border:1px solid #e5e7eb;">${batch.totalNonCredit}</td></tr>
          <tr style="background:#ecfdf5;"><td style="padding:6px 10px;border:1px solid #e5e7eb;"><strong>Facturas crédito con 3 acuses RADIAN aplicados</strong></td><td style="text-align:right;padding:6px 10px;border:1px solid #e5e7eb;"><strong>${batch.totalEventsApplied}</strong></td></tr>
          <tr style="background:#eff6ff;"><td style="padding:6px 10px;border:1px solid #e5e7eb;"><strong>Solo 1er Acuse (030) aplicado (crédito con falla en validación)</strong></td><td style="text-align:right;padding:6px 10px;border:1px solid #e5e7eb;"><strong>${totalApplied030Only}</strong></td></tr>
          <tr style="background:#fef2f2;"><td style="padding:6px 10px;border:1px solid #e5e7eb;">Facturas con error al aplicar acuses</td><td style="text-align:right;padding:6px 10px;border:1px solid #e5e7eb;">${batch.totalEventsFailed}</td></tr>
        </table>

        ${
          branchesHtml
            ? `<h3 style="margin-bottom:6px;">Resumen por Sucursal</h3>
               <table style="border-collapse:collapse;width:100%;font-size:13px;">
                 <tr style="background:#f3f4f6;">
                   <th style="text-align:left;padding:6px 10px;border:1px solid #e5e7eb;">Sucursal</th>
                   <th style="text-align:left;padding:6px 10px;border:1px solid #e5e7eb;">Estado</th>
                   <th style="text-align:left;padding:6px 10px;border:1px solid #e5e7eb;">Documentos</th>
                   <th style="text-align:left;padding:6px 10px;border:1px solid #e5e7eb;">Detalle</th>
                 </tr>
                 ${branchesHtml}
               </table>`
            : ''
        }

        <p style="margin-top:16px;color:#4b5563;font-size:13px;">
          Adjunto encontrará el archivo Excel con el detalle completo de la revisión, impuestos comparados y estado de cada evento RADIAN (030, 032 y 033).
        </p>
      </div>
    `;
  }

  async sendBatchReportEmail(
    company: CompanyWithCertificateDto,
    resultEmails: string,
    batch: RadianAutomationBatch,
    items: RadianReviewItem[],
    branchDocuments: BranchDocument[],
  ): Promise<{ sent: boolean; recipients: string; error?: string }> {
    const recipients = (resultEmails || '')
      .split(',')
      .map((e) => e.trim())
      .filter(Boolean)
      .join(', ');

    if (!recipients) {
      return {
        sent: false,
        recipients: '',
        error: 'No hay correos destino configurados en la empresa',
      };
    }

    const host = company.mailHost || this.configService.get<string>('MAIL_HOST');
    const portStr = company.mailPort || this.configService.get<string>('MAIL_PORT') || '587';
    const port = Number(portStr) || 587;
    const user = company.mailUsername || this.configService.get<string>('MAIL_USERNAME');
    const pass = company.mailPassword || this.configService.get<string>('MAIL_PASSWORD');
    const encryption = (
      company.mailEncryption ||
      this.configService.get<string>('MAIL_ENCRYPTION') ||
      'tls'
    ).toLowerCase();
    const fromAddress =
      company.mailFromAddress ||
      this.configService.get<string>('MAIL_FROM_ADDRESS') ||
      user ||
      'noreply@facturador.local';
    const fromName =
      company.mailFromName ||
      this.configService.get<string>('MAIL_FROM_NAME') ||
      'Automatización RADIAN';

    if (!host || !user || !pass) {
      return {
        sent: false,
        recipients,
        error: 'Configuración SMTP incompleta en la empresa y variables de entorno',
      };
    }

    try {
      const excelBuffer = await this.generateBatchExcelReport(
        batch,
        items,
        branchDocuments,
      );
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465 || encryption === 'ssl',
        auth: { user, pass },
        tls: { rejectUnauthorized: false },
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 30000,
      });

      const totalApplied030Only = items.filter(
        (i) => i.radianStatus === RadianEventApplyStatus.APPLIED_030_ONLY,
      ).length;

      await transporter.sendMail({
        from: `"${fromName}" <${fromAddress}>`,
        to: recipients,
        subject: `[RADIAN] Resultado Automatización - NIT ${batch.companyNit} (${batch.dateFrom} a ${batch.dateTo})`,
        html: this.buildHtmlBody(batch, totalApplied030Only),
        attachments: [
          {
            filename: `radian-resultado-${batch.companyNit}-${batch.id.slice(0, 8)}.xlsx`,
            content: excelBuffer,
            contentType:
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          },
        ],
      });

      this.logger.log(`Reporte RADIAN enviado a ${recipients} (Lote ${batch.id})`);
      return { sent: true, recipients };
    } catch (error: any) {
      const msg = error?.message || 'Error enviando correo de reporte RADIAN';
      this.logger.error(`Error enviando correo RADIAN (Lote ${batch.id}): ${msg}`);
      return { sent: false, recipients, error: msg };
    }
  }
}
