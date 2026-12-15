import * as ExcelJS from 'exceljs';
import { MismatchField } from '@/radian-automation/domain/enums/radian-automation.enums';
import { ExcelRadianParserService } from '@/radian-automation/infrastructure/services/excel-radian-parser.service';

describe('ExcelRadianParserService', () => {
  let parser: ExcelRadianParserService;

  beforeEach(() => {
    parser = new ExcelRadianParserService();
  });

  async function buildDianExcelBuffer(rows: any[][]): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Rp_Doc_20261210_2013');
    const headers = [
      'Tipo de documento',
      'CUFE/CUDE',
      'Folio',
      'Prefijo',
      'Divisa',
      'Forma de Pago',
      'Medio de Pago',
      'Fecha Emisión',
      'Fecha Recepción',
      'NIT Emisor',
      'Nombre Emisor',
      'NIT Receptor',
      'Nombre Receptor',
      'IVA',
      'ICA',
      'IC',
      'INC',
      'Timbre',
      'INC Bolsas',
      'IN Carbono',
      'IN Combustibles',
      'IC Datos',
      'ICL',
      'INPP',
      'IBUA',
      'ICUI',
      'Rete IVA',
      'Rete Renta',
      'Rete ICA',
      'Total',
      'Estado',
      'Grupo',
    ];
    sheet.addRow(headers);
    rows.forEach((r) => sheet.addRow(r));
    const buf = await workbook.xlsx.writeBuffer();
    return Buffer.from(buf);
  }

  it('should parse 32-column DIAN Excel, allow missing prefix, strip leading zeros in folio, and flag missing folio', async () => {
    const buffer = await buildDianExcelBuffer([
      // 1. Factura electrónica crédito con prefijo alfanumérico, folio con ceros a la izquierda y INPP adicional
      [
        'Factura electrónica',
        '66a8d4d810cf66f6dcf22959d6cca65c7adacf7e8f355aa0034786c44d139b5c',
        '000600980074',
        'FE',
        'COP',
        '2',
        'ZZZ',
        '18-11-2026',
        '2026-11-18T20:08:28',
        '860074450',
        'QUALA S.A.',
        '901429119',
        'AUTO SERVICIO TODO EN UNO CUCUTA SAS',
        3435.6,
        0, 0, 0, 0, 0, 0, 0, 0, 0,
        13824, // INPP
        0, 0,
        0, 0, 0,
        99987.6,
        'Aprobado con notificación',
        'Recibido',
      ],
      // 2. Factura electrónica con prefijo numérico (313) y ICUI
      [
        'Factura electrónica',
        '4f9825111f842922dda246b70e19c0b00eca0f2387b2a58c58482ab45428363b',
        '19788',
        313,
        'COP',
        '2',
        '47',
        '18-11-2026',
        '2026-11-18T17:08:37',
        '807003847',
        'INVERSIONES LA PRADERA SAS',
        '901429119',
        'AUTO SERVICIO TODO EN UNO CUCUTA SAS',
        36599.58,
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        32166.18, // ICUI
        0, 0, 0,
        261395.02,
        'Aprobado con notificación',
        'Recibido',
      ],
      // 3. Factura electrónica SIN prefijo y folio con 0 a la izquierda -> válida, sin prefijo, folio sin ceros a la izquierda
      [
        'Factura electrónica',
        'a837127c4daaca4ebd552e0729b8f9a6e9b459d55cdb0bcb1291e2f07ebfa2135',
        '003600',
        '',
        'COP',
        '1',
        '47',
        '18-11-2026',
        '2026-11-18T17:15:56',
        '1093739342',
        'JOSE CAMPOS',
        '901429119',
        'AUTO SERVICIO TODO EN UNO CUCUTA SAS',
        26600,
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        166600,
        'Aprobado con notificación',
        'Recibido',
      ],
      // 4. Factura electrónica SIN folio -> debe marcar MismatchField.FOLIO
      [
        'Factura electrónica',
        'b837127c4daaca4ebd552e0729b8f9a6e9b459d55cdb0bcb1291e2f07ebfa2135',
        '',
        'FE',
        'COP',
        '2',
        '10',
        '18-11-2026',
        '2026-11-18T17:15:56',
        '1093739342',
        'JOSE CAMPOS',
        '901429119',
        'AUTO SERVICIO TODO EN UNO CUCUTA SAS',
        0,
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        100000,
        'Aprobado con notificación',
        'Recibido',
      ],
      // 5. Nota de crédito electrónica
      [
        'Nota de crédito electrónica',
        'db7c3b1391268eac78b63d8bbc793a168951986539b297e940d2b24ed9e41361',
        '189102',
        'NF',
        'COP',
        '1',
        'ZZZ',
        '18-11-2026',
        '2026-11-18T19:09:22',
        '860074450',
        'QUALA S.A.',
        '901429119',
        'AUTO SERVICIO TODO EN UNO CUCUTA SAS',
        0,
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        62923.12,
        'Aprobado con notificación',
        'Recibido',
      ],
    ]);

    const result = await parser.parseBuffer(buffer, 'Rp_Doc_20261210_2013.xlsx');

    expect(result.totalRows).toBe(5);

    const row1 = result.rows[0];
    expect(row1.isInvoice).toBe(true);
    expect(row1.isCredit).toBe(true);
    expect(row1.issueDate).toBe('2026-11-18');
    expect(row1.prefix).toBe('FE');
    expect(row1.folio).toBe('600980074');
    expect(row1.documentNumber).toBe('FE600980074');
    expect(row1.normalizedNumber).toBe('FE600980074');
    expect(row1.ivaAmount).toBe(3435.6);
    expect(row1.otherTaxesAmount).toBe(13824);
    expect(row1.taxesBreakdown.inpp).toBe(13824);
    expect(row1.totalAmount).toBe(99987.6);
    expect(row1.missingFields).toEqual([]);

    const row2 = result.rows[1];
    expect(row2.prefix).toBe('313');
    expect(row2.documentNumber).toBe('31319788');
    expect(row2.otherTaxesAmount).toBe(32166.18);
    expect(row2.taxesBreakdown.icui).toBe(32166.18);

    const row3 = result.rows[2];
    expect(row3.isCredit).toBe(false);
    expect(row3.prefix).toBe('');
    expect(row3.folio).toBe('3600');
    expect(row3.documentNumber).toBe('3600');
    expect(row3.normalizedNumber).toBe('3600');
    expect(row3.missingFields).toEqual([]);

    const row4 = result.rows[3];
    expect(row4.missingFields).toContain(MismatchField.FOLIO);

    const row5 = result.rows[4];
    expect(row5.isInvoice).toBe(false);
    expect(row5.missingFields).toEqual([]);
  });
});
