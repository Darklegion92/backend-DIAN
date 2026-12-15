import { BadRequestException, Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { MismatchField } from '../../domain/enums/radian-automation.enums';
import {
  ExcelParseResult,
  ParsedDianExcelRow,
  RetentionsBreakdown,
  TaxesBreakdown,
} from '../../domain/interfaces/branch-service-contract.interface';

@Injectable()
export class ExcelRadianParserService {
  private normalizeHeader(header: string): string {
    return (header || '')
      .toString()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  private extractCellText(value: ExcelJS.CellValue): string {
    if (value === null || value === undefined) {
      return '';
    }
    if (value instanceof Date) {
      return this.formatDateToIso(value);
    }
    if (typeof value === 'object') {
      if ('result' in value && value.result !== undefined) {
        return this.extractCellText(value.result as ExcelJS.CellValue);
      }
      if ('richText' in value && Array.isArray(value.richText)) {
        return value.richText.map((r) => r.text).join('').trim();
      }
      if ('text' in value && typeof value.text === 'string') {
        return value.text.trim();
      }
    }
    return String(value).trim();
  }

  private formatDateToIso(date: Date): string {
    if (Number.isNaN(date.getTime())) {
      return '';
    }
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  parseDateValue(value: ExcelJS.CellValue): string | null {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    if (value instanceof Date) {
      const iso = this.formatDateToIso(value);
      return iso || null;
    }
    if (typeof value === 'number' && value > 20000) {
      // Excel serial date number (epoch 1899-12-30)
      const utcDays = Math.floor(value - 25569);
      const date = new Date(utcDays * 86400 * 1000);
      return this.formatDateToIso(date) || null;
    }

    const raw = this.extractCellText(value);
    if (!raw) {
      return null;
    }

    // DD-MM-YYYY or DD/MM/YYYY
    const ddmmyyyy = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[T\s].*)?$/);
    if (ddmmyyyy) {
      const day = ddmmyyyy[1].padStart(2, '0');
      const month = ddmmyyyy[2].padStart(2, '0');
      const year = ddmmyyyy[3];
      return `${year}-${month}-${day}`;
    }

    // YYYY-MM-DD or ISO
    const yyyymmdd = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
    if (yyyymmdd) {
      const year = yyyymmdd[1];
      const month = yyyymmdd[2].padStart(2, '0');
      const day = yyyymmdd[3].padStart(2, '0');
      return `${year}-${month}-${day}`;
    }

    return null;
  }

  private parseDateTimeValue(value: ExcelJS.CellValue): string | null {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : value.toISOString();
    }
    const raw = this.extractCellText(value);
    if (!raw) {
      return null;
    }
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
    return this.parseDateValue(raw);
  }

  parseMonetaryValue(value: ExcelJS.CellValue): number {
    if (value === null || value === undefined || value === '') {
      return 0;
    }
    if (typeof value === 'number') {
      return Number.isFinite(value) ? Number(value.toFixed(2)) : 0;
    }

    let cleaned = this.extractCellText(value).replace(/[$€£\s]/g, '');
    if (!cleaned) {
      return 0;
    }

    const hasComma = cleaned.includes(',');
    const hasDot = cleaned.includes('.');

    if (hasComma && hasDot) {
      const lastComma = cleaned.lastIndexOf(',');
      const lastDot = cleaned.lastIndexOf('.');
      if (lastComma > lastDot) {
        // 1.250.000,50 -> 1250000.50
        cleaned = cleaned.replace(/\./g, '').replace(',', '.');
      } else {
        // 1,250,000.50 -> 1250000.50
        cleaned = cleaned.replace(/,/g, '');
      }
    } else if (hasComma && !hasDot) {
      const parts = cleaned.split(',');
      if (parts.length === 2 && parts[1].length <= 2) {
        cleaned = cleaned.replace(',', '.');
      } else {
        cleaned = cleaned.replace(/,/g, '');
      }
    }

    const num = Number(cleaned);
    return Number.isFinite(num) ? Number(num.toFixed(2)) : 0;
  }

  normalizeNit(raw: string): string {
    const trimmed = (raw || '').trim();
    if (!trimmed) {
      return '';
    }
    const beforeDash = trimmed.includes('-') ? trimmed.split('-')[0] : trimmed;
    return beforeDash.replace(/\D/g, '');
  }

  normalizeDocumentNumber(prefix: string, folio: string): string {
    return `${prefix || ''}${folio || ''}`.replace(/[\s\-_]/g, '').toUpperCase();
  }

  stripLeadingZerosFromFolio(folio: string): string {
    const trimmed = (folio || '').trim();
    if (!trimmed) {
      return '';
    }
    return trimmed.replace(/^0+(?=\d)/, '');
  }

  private normalizeText(text: string): string {
    return (text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  private isInvoiceType(docType: string): boolean {
    const norm = this.normalizeText(docType);
    return norm === 'factura electronica' || norm.startsWith('factura electronica');
  }

  private isReceivedGroup(group: string): boolean {
    const norm = this.normalizeText(group);
    if (!norm) {
      // Si el Excel no trae columna Grupo, se asume Recibido
      return true;
    }
    return norm === 'recibido' || norm === 'recibidos';
  }

  private isCreditPaymentForm(paymentForm: string): boolean {
    const norm = this.normalizeText(paymentForm);
    return norm === '2' || norm === '02' || norm.includes('credito');
  }

  private parseCsvLines(buffer: Buffer): string[][] {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) {
      return [];
    }
    const firstLine = lines[0];
    const delimiter =
      (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length
        ? ';'
        : ',';

    return lines.map((line) => {
      const cells: string[] = [];
      let current = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            current += '"';
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === delimiter && !inQuotes) {
          cells.push(current.trim());
          current = '';
        } else {
          current += ch;
        }
      }
      cells.push(current.trim());
      return cells;
    });
  }

  async parseBuffer(buffer: Buffer, filename: string): Promise<ExcelParseResult> {
    const lowerName = (filename || '').toLowerCase();
    const rawRows: Array<{ rowNumber: number; values: ExcelJS.CellValue[] }> = [];

    if (lowerName.endsWith('.csv')) {
      const csvRows = this.parseCsvLines(buffer);
      csvRows.forEach((cols, idx) => {
        rawRows.push({ rowNumber: idx + 1, values: cols });
      });
    } else {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as any);
      const worksheet = workbook.worksheets[0];
      if (!worksheet) {
        throw new BadRequestException('El archivo Excel no contiene hojas de cálculo');
      }
      worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        const values = Array.isArray(row.values) ? row.values.slice(1) : [];
        rawRows.push({ rowNumber, values });
      });
    }

    if (rawRows.length < 2) {
      throw new BadRequestException(
        'El archivo no contiene encabezados o filas de documentos para procesar',
      );
    }

    const headerRow = rawRows[0];
    const headerIndexMap = new Map<string, number>();
    headerRow.values.forEach((cellVal, idx) => {
      const normalized = this.normalizeHeader(this.extractCellText(cellVal));
      if (normalized && !headerIndexMap.has(normalized)) {
        headerIndexMap.set(normalized, idx);
      }
    });

    const findCol = (aliases: string[]): number => {
      for (const alias of aliases) {
        const idx = headerIndexMap.get(alias);
        if (idx !== undefined) {
          return idx;
        }
      }
      return -1;
    };

    const col = {
      documentType: findCol(['tipo_de_documento', 'tipo_documento']),
      cufe: findCol(['cufe_cude', 'cufe', 'cude', 'uuid']),
      folio: findCol(['folio', 'numero', 'numero_factura', 'factura']),
      prefix: findCol(['prefijo', 'prefix']),
      paymentForm: findCol(['forma_de_pago', 'forma_pago', 'tipo_pago']),
      issueDate: findCol(['fecha_emision', 'fecha_de_emision', 'fecha']),
      receptionDate: findCol(['fecha_recepcion', 'fecha_de_recepcion']),
      supplierDocument: findCol([
        'nit_emisor',
        'documento_emisor',
        'nit_proveedor',
        'documento_cliente',
        'nit',
      ]),
      supplierName: findCol(['nombre_emisor', 'razon_social_emisor', 'emisor']),
      receiverDocument: findCol(['nit_receptor', 'documento_receptor']),
      receiverName: findCol(['nombre_receptor', 'receptor']),
      iva: findCol(['iva', 'valor_iva', 'total_iva']),
      ica: findCol(['ica']),
      ic: findCol(['ic']),
      inc: findCol(['inc']),
      timbre: findCol(['timbre']),
      incBolsas: findCol(['inc_bolsas']),
      inCarbono: findCol(['in_carbono']),
      inCombustibles: findCol(['in_combustibles']),
      icDatos: findCol(['ic_datos']),
      icl: findCol(['icl']),
      inpp: findCol(['inpp']),
      ibua: findCol(['ibua']),
      icui: findCol(['icui']),
      reteIva: findCol(['rete_iva']),
      reteRenta: findCol(['rete_renta']),
      reteIca: findCol(['rete_ica']),
      total: findCol(['total', 'valor_factura', 'valor_total']),
      status: findCol(['estado']),
      group: findCol(['grupo']),
    };

    if (col.folio === -1 || col.supplierDocument === -1 || col.total === -1) {
      throw new BadRequestException(
        'El Excel no tiene las columnas requeridas del formato DIAN (Folio/Número, NIT Emisor, Total)',
      );
    }

    const getCell = (values: ExcelJS.CellValue[], index: number): ExcelJS.CellValue =>
      index >= 0 && index < values.length ? values[index] : '';

    const parsedRows: ParsedDianExcelRow[] = [];

    for (let i = 1; i < rawRows.length; i++) {
      const { rowNumber, values } = rawRows[i];
      const hasAnyContent = values.some((v) => this.extractCellText(v) !== '');
      if (!hasAnyContent) {
        continue;
      }

      const documentType =
        col.documentType >= 0
          ? this.extractCellText(getCell(values, col.documentType))
          : 'Factura electrónica';
      const group =
        col.group >= 0 ? this.extractCellText(getCell(values, col.group)) : 'Recibido';
      const cufe = this.extractCellText(getCell(values, col.cufe));
      const folio = this.stripLeadingZerosFromFolio(
        this.extractCellText(getCell(values, col.folio)),
      );
      const prefix = this.extractCellText(getCell(values, col.prefix)).trim();
      const paymentForm = this.extractCellText(getCell(values, col.paymentForm));
      const issueDate = this.parseDateValue(getCell(values, col.issueDate));
      const receptionDate = this.parseDateTimeValue(getCell(values, col.receptionDate));
      const supplierDocument = this.normalizeNit(
        this.extractCellText(getCell(values, col.supplierDocument)),
      );
      const supplierName = this.extractCellText(getCell(values, col.supplierName));
      const receiverDocument = this.normalizeNit(
        this.extractCellText(getCell(values, col.receiverDocument)),
      );
      const receiverName = this.extractCellText(getCell(values, col.receiverName));

      const ivaAmount = this.parseMonetaryValue(getCell(values, col.iva));
      const taxesBreakdown: TaxesBreakdown = {
        ica: this.parseMonetaryValue(getCell(values, col.ica)),
        ic: this.parseMonetaryValue(getCell(values, col.ic)),
        inc: this.parseMonetaryValue(getCell(values, col.inc)),
        timbre: this.parseMonetaryValue(getCell(values, col.timbre)),
        incBolsas: this.parseMonetaryValue(getCell(values, col.incBolsas)),
        inCarbono: this.parseMonetaryValue(getCell(values, col.inCarbono)),
        inCombustibles: this.parseMonetaryValue(getCell(values, col.inCombustibles)),
        icDatos: this.parseMonetaryValue(getCell(values, col.icDatos)),
        icl: this.parseMonetaryValue(getCell(values, col.icl)),
        inpp: this.parseMonetaryValue(getCell(values, col.inpp)),
        ibua: this.parseMonetaryValue(getCell(values, col.ibua)),
        icui: this.parseMonetaryValue(getCell(values, col.icui)),
      };

      const otherTaxesAmount = Number(
        Object.values(taxesBreakdown)
          .reduce((acc, v) => acc + v, 0)
          .toFixed(2),
      );

      const retentionsBreakdown: RetentionsBreakdown = {
        reteIva: this.parseMonetaryValue(getCell(values, col.reteIva)),
        reteRenta: this.parseMonetaryValue(getCell(values, col.reteRenta)),
        reteIca: this.parseMonetaryValue(getCell(values, col.reteIca)),
      };

      const totalAmount = this.parseMonetaryValue(getCell(values, col.total));
      const dianStatus = this.extractCellText(getCell(values, col.status));

      const isInvoice = this.isInvoiceType(documentType);
      const isReceived = this.isReceivedGroup(group);
      const isCredit = this.isCreditPaymentForm(paymentForm);

      const missingFields: MismatchField[] = [];
      if (isInvoice && isReceived) {
        if (!folio) {
          missingFields.push(MismatchField.FOLIO);
        }
        if (!supplierDocument) {
          missingFields.push(MismatchField.SUPPLIER_DOCUMENT);
        }
        if (!issueDate) {
          missingFields.push(MismatchField.ISSUE_DATE);
        }
        if (!cufe) {
          missingFields.push(MismatchField.CUFE);
        }
      }

      const documentNumber = prefix ? `${prefix}${folio}` : folio;

      parsedRows.push({
        excelRowNumber: rowNumber,
        documentType,
        isInvoice,
        group,
        isReceived,
        cufe,
        prefix,
        folio,
        documentNumber,
        normalizedNumber: this.normalizeDocumentNumber(prefix, folio),
        paymentForm,
        isCredit,
        issueDate,
        receptionDate,
        supplierDocument,
        supplierName,
        receiverDocument,
        receiverName,
        ivaAmount,
        otherTaxesAmount,
        taxesBreakdown,
        retentionsBreakdown,
        totalAmount,
        dianStatus,
        missingFields,
      });
    }

    return {
      rows: parsedRows,
      totalRows: parsedRows.length,
    };
  }
}
