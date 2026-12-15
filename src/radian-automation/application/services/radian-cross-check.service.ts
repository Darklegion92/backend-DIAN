import { Injectable } from '@nestjs/common';
import { BranchDocument } from '../../domain/entities/branch-document.entity';
import { RadianReviewItem } from '../../domain/entities/radian-review-item.entity';
import {
  MismatchField,
  RadianEventApplyStatus,
  RadianReviewStatus,
  SingleEventStatus,
} from '../../domain/enums/radian-automation.enums';
import {
  ParsedDianExcelRow,
  TaxesBreakdown,
} from '../../domain/interfaces/branch-service-contract.interface';
import { BranchDocumentClientService } from '../../infrastructure/services/branch-document-client.service';

@Injectable()
export class RadianCrossCheckService {
  isCreditNoteType(docType?: string | null): boolean {
    const normalized = (docType || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    return (
      normalized.includes('nota de credito') ||
      normalized.includes('nota credito')
    );
  }

  normalizeNit(raw?: string | null): string {
    const trimmed = (raw || '').trim();
    if (!trimmed) return '';
    const beforeDash = trimmed.includes('-') ? trimmed.split('-')[0] : trimmed;
    return beforeDash.replace(/\D/g, '');
  }

  normalizeFullNumber(prefix?: string | null, number?: string | null): string {
    return `${prefix || ''}${number || ''}`.replace(/[\s\-_]/g, '').toUpperCase();
  }

  stripLeadingZeros(prefix?: string | null, number?: string | null): string {
    const cleanPrefix = (prefix || '').replace(/[\s\-_]/g, '').toUpperCase();
    const cleanNumber = (number || '')
      .replace(/[\s\-_]/g, '')
      .toUpperCase()
      .replace(/^0+(?=\d)/, '');
    return `${cleanPrefix}${cleanNumber}`;
  }

  private formatMissingFieldLabel(field: MismatchField): string {
    switch (field) {
      case MismatchField.PREFIX:
        return 'Error en campo Prefijo: valor vacío';
      case MismatchField.FOLIO:
        return 'Error en campo Número/Folio: valor vacío';
      case MismatchField.SUPPLIER_DOCUMENT:
        return 'Error en campo NIT Emisor: valor vacío';
      case MismatchField.ISSUE_DATE:
        return 'Error en campo Fecha Emisión: valor vacío o inválido';
      case MismatchField.CUFE:
        return 'Error en campo CUFE/CUDE: valor vacío';
      default:
        return `Campo obligatorio faltante: ${field}`;
    }
  }

  private getDifferingOtherTaxKeys(
    excelTaxes: Partial<TaxesBreakdown> | null,
    branchTaxes: Partial<TaxesBreakdown> | null,
    tolerance: number,
  ): string[] {
    if (!excelTaxes || !branchTaxes) {
      return [];
    }
    const labels: Array<{ key: keyof TaxesBreakdown; label: string }> = [
      { key: 'ica', label: 'ICA' },
      { key: 'ic', label: 'IC' },
      { key: 'inc', label: 'INC' },
      { key: 'timbre', label: 'Timbre' },
      { key: 'incBolsas', label: 'INC Bolsas' },
      { key: 'inCarbono', label: 'IN Carbono' },
      { key: 'inCombustibles', label: 'IN Combustibles' },
      { key: 'icDatos', label: 'IC Datos' },
      { key: 'icl', label: 'ICL' },
      { key: 'inpp', label: 'INPP' },
      { key: 'ibua', label: 'IBUA' },
      { key: 'icui', label: 'ICUI' },
    ];
    const diffs: string[] = [];
    for (const item of labels) {
      const a = Number(excelTaxes[item.key] || 0);
      const b = Number(branchTaxes[item.key] || 0);
      if (Math.abs(a - b) > tolerance) {
        diffs.push(`${item.label} (Excel=${a.toFixed(2)} vs Sucursal=${b.toFixed(2)})`);
      }
    }
    return diffs;
  }

  crossCheckRows(
    batchId: string,
    companyId: number,
    rows: ParsedDianExcelRow[],
    branchDocs: BranchDocument[],
    toleranceInput: number,
  ): Partial<RadianReviewItem>[] {
    const tolerance = Math.max(0, Number(toleranceInput ?? 1.0));

    // Indexar branchDocs por (supplierDocument, normalizedNumber) y variante sin ceros a la izquierda
    const primaryIndex = new Map<string, BranchDocument[]>();
    const noZeroIndex = new Map<string, BranchDocument[]>();

    for (const doc of branchDocs) {
      const nit = this.normalizeNit(doc.supplierDocument);
      const key1 = `${nit}::${doc.normalizedNumber}`;
      const list1 = primaryIndex.get(key1) || [];
      list1.push(doc);
      primaryIndex.set(key1, list1);

      const noZeroNum = this.stripLeadingZeros(doc.prefix, doc.documentNumber);
      const key2 = `${nit}::${noZeroNum}`;
      const list2 = noZeroIndex.get(key2) || [];
      list2.push(doc);
      noZeroIndex.set(key2, list2);
    }

    const items: Partial<RadianReviewItem>[] = [];

    for (const row of rows) {
      if (this.isCreditNoteType(row.documentType)) {
        continue;
      }

      const baseItem: Partial<RadianReviewItem> = {
        batchId,
        companyId,
        excelRowNumber: row.excelRowNumber,
        excelDocumentType: row.documentType || null,
        excelCufe: row.cufe || null,
        excelPrefix: row.prefix || null,
        excelFolio: row.folio || null,
        excelDocumentNumber: row.documentNumber || null,
        excelNormalizedNumber: row.normalizedNumber || null,
        excelPaymentForm: row.paymentForm || null,
        isCredit: row.isCredit,
        excelIssueDate: row.issueDate,
        excelReceptionDate: row.receptionDate ? new Date(row.receptionDate) : null,
        excelSupplierDocument: row.supplierDocument || null,
        excelSupplierName: row.supplierName || null,
        excelReceiverDocument: row.receiverDocument || null,
        excelReceiverName: row.receiverName || null,
        excelInvoiceAmount: row.totalAmount,
        excelTaxAmount: row.ivaAmount,
        excelOtherTaxesAmount: row.otherTaxesAmount,
        excelTaxesBreakdown: row.taxesBreakdown,
        excelRetentionsBreakdown: row.retentionsBreakdown,
        excelDianStatus: row.dianStatus || null,
        excelGroup: row.group || null,
      };

      // 1. No es Factura electrónica (ej. Nota de crédito electrónica)
      if (!row.isInvoice) {
        items.push({
          ...baseItem,
          reviewStatus: RadianReviewStatus.SKIPPED_NON_INVOICE,
          radianStatus: RadianEventApplyStatus.SKIPPED_NOT_INVOICE,
          reviewNotes: `Documento omitido: Tipo "${row.documentType}" no requiere acuses RADIAN`,
        });
        continue;
      }

      // 2. Grupo distinto de Recibido
      if (!row.isReceived) {
        items.push({
          ...baseItem,
          reviewStatus: RadianReviewStatus.SKIPPED_NOT_RECEIVED,
          radianStatus: RadianEventApplyStatus.SKIPPED_NOT_RECEIVED,
          reviewNotes: `Documento omitido: Grupo "${row.group}" no corresponde a Recibido`,
        });
        continue;
      }

      // 3. Campos obligatorios en Excel (Folio/Número, NIT Emisor, Fecha Emisión, CUFE — Prefijo es opcional)
      if (row.missingFields.length > 0) {
        items.push({
          ...baseItem,
          reviewStatus: RadianReviewStatus.INVALID_EXCEL_ROW,
          mismatchFields: row.missingFields,
          radianStatus: RadianEventApplyStatus.SKIPPED_REVIEW_FAILED,
          reviewNotes: row.missingFields
            .map((f) => this.formatMissingFieldLabel(f))
            .join('; '),
        });
        continue;
      }

      // 4. Buscar coincidencia en sucursales por NIT Emisor + Prefijo/Folio
      const keyPrimary = `${row.supplierDocument}::${row.normalizedNumber}`;
      const keyNoZero = `${row.supplierDocument}::${this.stripLeadingZeros(row.prefix, row.folio)}`;
      let candidates = primaryIndex.get(keyPrimary) || [];
      if (candidates.length === 0) {
        candidates = noZeroIndex.get(keyNoZero) || [];
      }

      if (candidates.length === 0) {
        items.push({
          ...baseItem,
          reviewStatus: RadianReviewStatus.NOT_FOUND_IN_BRANCHES,
          radianStatus: RadianEventApplyStatus.SKIPPED_REVIEW_FAILED,
          reviewNotes: `No se encontró el documento ${row.documentNumber} del emisor ${row.supplierDocument} en ninguna sucursal para el rango de fechas`,
        });
        continue;
      }

      // Si hay múltiples candidatos de sucursales distintas, verificar si son ambiguos
      if (candidates.length > 1) {
        // Si uno coincide exactamente en fecha + montos y otros no, o si son de la misma sucursal duplicados
        const exactCandidate = candidates.find((c) => {
          const bDate = BranchDocumentClientService.normalizeIssueDate(c.issueDate);
          return (
            bDate === row.issueDate &&
            Math.abs(row.totalAmount - Number(c.totalAmount)) <= tolerance &&
            Math.abs(row.ivaAmount - Number(c.taxAmount)) <= tolerance &&
            Math.abs(row.otherTaxesAmount - Number(c.otherTaxesAmount)) <= tolerance
          );
        });

        if (!exactCandidate) {
          const branchNames = Array.from(new Set(candidates.map((c) => c.branchName))).join(', ');
          items.push({
            ...baseItem,
            reviewStatus: RadianReviewStatus.DUPLICATE_IN_BRANCHES,
            radianStatus: RadianEventApplyStatus.SKIPPED_REVIEW_FAILED,
            reviewNotes: `Documento duplicado o ambiguo en sucursales (${branchNames}) sin coincidencia unívoca`,
          });
          continue;
        }
        candidates = [exactCandidate];
      }

      const branchDoc = candidates[0];
      const branchIssueDate = BranchDocumentClientService.normalizeIssueDate(
        branchDoc.issueDate,
      );
      const branchTotal = Number(branchDoc.totalAmount || 0);
      const branchIva = Number(branchDoc.taxAmount || 0);
      const branchOtherTaxes = BranchDocumentClientService.computeOtherTaxesAmount(
        branchDoc.otherTaxesAmount !== undefined && branchDoc.otherTaxesAmount !== null
          ? Number(branchDoc.otherTaxesAmount)
          : undefined,
        branchDoc.taxesBreakdown,
      );

      const amountDiff = Number((row.totalAmount - branchTotal).toFixed(2));
      const taxDiff = Number((row.ivaAmount - branchIva).toFixed(2));
      const otherTaxesDiff = Number((row.otherTaxesAmount - branchOtherTaxes).toFixed(2));

      const mismatchFields: MismatchField[] = [];
      const notes: string[] = [];

      // Validar Fecha Emisión exacta
      if (!branchIssueDate || row.issueDate !== branchIssueDate) {
        mismatchFields.push(MismatchField.ISSUE_DATE);
        notes.push(
          `Fecha Emisión no coincide (Excel=${row.issueDate} vs Sucursal=${branchIssueDate || 'N/A'})`,
        );
      }

      // Validar Total con tolerancia de redondeo
      if (Math.abs(amountDiff) > tolerance) {
        mismatchFields.push(MismatchField.TOTAL);
        notes.push(
          `Valor Total fuera de tolerancia (Excel=${row.totalAmount.toFixed(2)} vs Sucursal=${branchTotal.toFixed(2)}, Dif=${amountDiff.toFixed(2)})`,
        );
      }

      // Validar IVA con tolerancia de redondeo
      if (Math.abs(taxDiff) > tolerance) {
        mismatchFields.push(MismatchField.IVA);
        notes.push(
          `Valor IVA fuera de tolerancia (Excel=${row.ivaAmount.toFixed(2)} vs Sucursal=${branchIva.toFixed(2)}, Dif=${taxDiff.toFixed(2)})`,
        );
      }

      // Validar Otros Impuestos con tolerancia de redondeo
      if (Math.abs(otherTaxesDiff) > tolerance) {
        mismatchFields.push(MismatchField.OTHER_TAXES);
        const detailDiffs = this.getDifferingOtherTaxKeys(
          row.taxesBreakdown,
          branchDoc.taxesBreakdown,
          tolerance,
        );
        notes.push(
          `Otros impuestos fuera de tolerancia (Excel=${row.otherTaxesAmount.toFixed(2)} vs Sucursal=${branchOtherTaxes.toFixed(2)}, Dif=${otherTaxesDiff.toFixed(2)})${
            detailDiffs.length ? ` [${detailDiffs.join(', ')}]` : ''
          }`,
        );
      }

      const branchCrossFields: Partial<RadianReviewItem> = {
        branchDocumentId: Number(branchDoc.id) || null,
        branchId: Number(branchDoc.branchId),
        branchName: branchDoc.branchName,
        branchIssueDate,
        branchInvoiceAmount: branchTotal,
        branchTaxAmount: branchIva,
        branchOtherTaxesAmount: branchOtherTaxes,
        branchTaxesBreakdown: branchDoc.taxesBreakdown || null,
        amountDifference: amountDiff,
        taxDifference: taxDiff,
        otherTaxesDifference: otherTaxesDiff,
      };

      if (mismatchFields.length > 0) {
        items.push({
          ...baseItem,
          ...branchCrossFields,
          reviewStatus: RadianReviewStatus.DISCREPANCY,
          mismatchFields,
          radianStatus: RadianEventApplyStatus.SKIPPED_REVIEW_FAILED,
          reviewNotes: notes.join('; '),
        });
        continue;
      }

      // MATCHED_OK
      const hasRoundingDiff =
        Math.abs(amountDiff) > 0 ||
        Math.abs(taxDiff) > 0 ||
        Math.abs(otherTaxesDiff) > 0;

      const okNote = hasRoundingDiff
        ? `Aprobado dentro de tolerancia de redondeo (±${tolerance.toFixed(2)}): Dif Total=${amountDiff.toFixed(2)}, Dif IVA=${taxDiff.toFixed(2)}, Dif Otros Imp=${otherTaxesDiff.toFixed(2)}`
        : 'Revisión aprobada: coincidencia exacta de Fecha Emisión, Total, IVA y Otros Impuestos';

      if (!row.isCredit) {
        items.push({
          ...baseItem,
          ...branchCrossFields,
          reviewStatus: RadianReviewStatus.MATCHED_OK,
          mismatchFields: [],
          radianStatus: RadianEventApplyStatus.SKIPPED_NOT_CREDIT,
          event030Status: SingleEventStatus.SKIPPED,
          event032Status: SingleEventStatus.SKIPPED,
          event033Status: SingleEventStatus.SKIPPED,
          reviewNotes: `${okNote}. Factura de Contado (Forma de Pago=${row.paymentForm || '1'}): no requiere acuses RADIAN.`,
        });
        continue;
      }

      items.push({
        ...baseItem,
        ...branchCrossFields,
        reviewStatus: RadianReviewStatus.MATCHED_OK,
        mismatchFields: [],
        radianStatus: RadianEventApplyStatus.PENDING,
        event030Status: SingleEventStatus.PENDING,
        event032Status: SingleEventStatus.PENDING,
        event033Status: SingleEventStatus.PENDING,
        reviewNotes: `${okNote}. Factura a Crédito elegible para los 3 acuses RADIAN.`,
      });
    }

    return items;
  }
}
