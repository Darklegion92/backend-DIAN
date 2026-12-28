import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { of, throwError } from 'rxjs';
import { ProcessSupportDocumentUseCase } from '@/support-document/application/use-cases/process-support-document.use-case';
import { GenerateDataService } from '@/common/infrastructure/services/generate-data.service';
import { DatabaseUtilsService } from '@/common/infrastructure/services/database-utils.service';
import { CompanyService } from '@/company/application/services/company.service';
import { SendDocumentElectronicDto } from '@/document/presentation/dtos/document.dto';

function buildPipeArray(length: number, entries: Record<number, string>): string {
  const parts = Array.from({ length }, () => '');
  for (const [index, value] of Object.entries(entries)) {
    parts[Number(index)] = value;
  }
  return parts.join('|');
}

describe('ProcessSupportDocumentUseCase', () => {
  let useCase: ProcessSupportDocumentUseCase;
  let generateDataService: {
    getSellerOrCustomerData: jest.Mock;
    getTaxTotalsData: jest.Mock;
    getPaymentFormData: jest.Mock;
    formatDateAndTime: jest.Mock;
    buildDocumentName: jest.Mock;
  };
  let databaseUtils: { findIdByCode: jest.Mock };
  let configService: { get: jest.Mock };
  let httpService: { post: jest.Mock; get: jest.Mock };
  let companyService: { getCompanyByNit: jest.Mock };

  const baseHeader21 = buildPipeArray(25, {
    3: 'DS-501',
    4: '2026-12-23 09:15:30',
    9: '119000',
    10: '119000',
    23: 'Compra servicio soporte',
  });

  const baseLineWithTax = buildPipeArray(55, {
    2: '2',
    3: '94',
    4: '2',
    7: 'SERV-01',
    9: 'Servicio de mantenimiento',
    11: '999',
    26: '100000',
    27: '100000',
    28: '50000',
    41: '1',
    44: '100000',
    45: '01',
    47: '19',
    50: '19000',
  });

  const baseDto = {
    nit: '901234567',
    number: '501',
    resolutionNumber: '18764000099',
    typeDocumentId: 11,
    header: baseHeader21,
    customer: 'SELLER|Proveedor SA',
    taxes: 'T|100000|01|X|19|X|X|19000%02GT|100000|06|X|4|X|X|4000',
    detail: baseLineWithTax,
    payment: 'P|X|X|X|2026-12-20|10|1|X|X|0',
    trm: 'TRM|1|COP|Nota desde TRM',
  } as unknown as SendDocumentElectronicDto;

  beforeEach(() => {
    generateDataService = {
      getSellerOrCustomerData: jest.fn().mockResolvedValue({
        identification_number: '800123456',
        dv: '7',
        name: 'Proveedor Test',
        phone: '300123456789012345678999',
        address: 'Calle 10 # 20-30',
        email: 'proveedor@example.com; copia@example.com',
        merchant_registration: '00000-0',
        type_document_identification_id: 6,
        type_organization_id: 1,
        municipality_id: 149,
        type_liability_id: 117,
        type_regime_id: 2,
        postal_zone_code: 'ABC',
      }),
      getTaxTotalsData: jest.fn().mockResolvedValue([
        {
          tax_id: 1,
          tax_amount: 19000,
          percent: 19,
          taxable_amount: 100000,
        },
        {
          tax_id: 6,
          tax_amount: 4000,
          percent: 4,
          taxable_amount: 100000,
        },
      ]),
      getPaymentFormData: jest.fn().mockResolvedValue({
        payment_form_id: 1,
        payment_method_id: 10,
        payment_due_date: '2026-12-20',
        duration_measure: 0,
      }),
      formatDateAndTime: jest.fn().mockReturnValue('2026-12-28 10:00:00'),
      buildDocumentName: jest.fn(
        (_type: string, urlinvoicepdf: string, name?: string) =>
          urlinvoicepdf || `DSS-${name}`,
      ),
    };

    databaseUtils = {
      findIdByCode: jest.fn(async (code: string, table: string) => {
        if (table === 'unit_measures' && code === '94') return 70;
        if (table === 'type_item_identifications' && code === '999') return 4;
        if (table === 'taxes' && code === '01') return 1;
        if (table === 'taxes' && code === '06') return 6;
        return null;
      }),
    };

    configService = {
      get: jest.fn((key: string) =>
        key === 'EXTERNAL_SERVER_URL'
          ? 'http://apidian.local/api/ubl2.1'
          : undefined,
      ),
    };

    httpService = {
      post: jest.fn(),
      get: jest.fn().mockReturnValue(of({ data: Buffer.from('PDF-CONTENT') })),
    };

    companyService = {
      getCompanyByNit: jest.fn().mockResolvedValue({
        tokenDian: 'real-company-token',
      }),
    };

    useCase = new ProcessSupportDocumentUseCase(
      generateDataService as unknown as GenerateDataService,
      databaseUtils as unknown as DatabaseUtilsService,
      configService as unknown as ConfigService,
      httpService as unknown as HttpService,
      companyService as unknown as CompanyService,
    );
  });

  it('transforma correctamente CADENA_FACTELECTRONICA21 y envía con tokenDian real, retornando CUDS y PDF', async () => {
    httpService.post.mockReturnValue(
      of({
        data: {
          cuds: 'CUDS-999888',
          urlinvoicepdf: 'DSS-DS501.pdf',
          ResponseDian: {
            Envelope: {
              Body: {
                SendBillSyncResponse: {
                  SendBillSyncResult: {
                    IsValid: 'true',
                  },
                },
              },
            },
          },
        },
      }),
    );

    const result = await useCase.process(baseDto);

    expect(result.success).toBe(true);
    expect(result.message).toBe('Documento soporte procesado correctamente');
    expect(result.data.cufe).toBe('CUDS-999888');
    expect(result.data.date).toBe('2026-12-28 10:00:00');
    expect(result.data.document).toBe(Buffer.from('PDF-CONTENT').toString('base64'));

    expect(httpService.post).toHaveBeenCalledTimes(1);
    const [url, payload, options] = httpService.post.mock.calls[0];
    expect(url).toBe('http://apidian.local/api/ubl2.1/support-document');
    expect(options.headers.Authorization).toBe('Bearer real-company-token');
    expect(options.timeout).toBe(120000);

    expect(payload.type_document_id).toBe(11);
    expect(payload.number).toBe(501);
    expect(payload.prefix).toBe('DS');
    expect(payload.date).toBe('2026-12-23');
    expect(payload.time).toBe('09:15:30');
    expect(payload.notes).toBe('Nota desde TRM');
    expect(payload.sendmail).toBe(false);
    expect(payload.resolution_number).toBe('18764000099');
    expect(payload.seller.email).toBe('proveedor@example.com');
    expect(payload.email_cc_list).toEqual([{ email: 'copia@example.com' }]);
    expect(payload.seller.postal_zone_code).toBe('000000');
    expect(payload.seller.phone).toHaveLength(20);
    expect(payload.payment_form).toEqual([
      {
        payment_form_id: 1,
        payment_method_id: 10,
        payment_due_date: '2026-12-23',
        duration_measure: 0,
      },
    ]);
    expect(payload.legal_monetary_totals).toEqual({
      line_extension_amount: 100000,
      tax_exclusive_amount: 100000,
      tax_inclusive_amount: 119000,
      payable_amount: 119000,
    });
    expect(payload.tax_totals).toEqual([
      {
        tax_id: 1,
        tax_amount: 19000,
        percent: 19,
        taxable_amount: 100000,
      },
    ]);
    expect(payload.with_holding_tax_total).toEqual([
      {
        tax_id: 6,
        tax_amount: 4000,
        percent: 4,
        taxable_amount: 100000,
      },
    ]);
    expect(payload.invoice_lines).toEqual([
      {
        unit_measure_id: 70,
        invoiced_quantity: 2,
        line_extension_amount: 100000,
        description: 'Servicio de mantenimiento',
        code: 'SERV-01',
        type_item_identification_id: 4,
        price_amount: 50000,
        base_quantity: 2,
        free_of_charge_indicator: false,
        type_generation_transmition_id: 1,
        start_date: '2026-12-23',
        tax_totals: [
          {
            tax_id: 1,
            tax_amount: 19000,
            percent: 19,
            taxable_amount: 100000,
          },
        ],
      },
    ]);

    expect(httpService.get).toHaveBeenCalledWith(
      'http://apidian.local/api/invoice/901234567/DSS-DS501.pdf',
      expect.objectContaining({
        responseType: 'arraybuffer',
        timeout: 30000,
        headers: expect.objectContaining({
          Authorization: 'Bearer real-company-token',
        }),
      }),
    );
  });

  it('soporta formato extendido (dataHead[18]/[19]) y múltiples líneas incluyendo línea sin impuestos', async () => {
    const extendedHeader = buildPipeArray(25, {
      3: 'DSA-12',
      4: '2026-12-28 11:00:00',
      10: '150000',
      18: '131000',
      19: '150000',
    });

    const lineWithoutTax = buildPipeArray(55, {
      2: '',
      3: '94',
      4: '3',
      7: 'PROD-02',
      9: 'Insumo exento',
      11: '999',
      26: '31000',
      27: '31000',
      28: '',
      45: '',
    });

    const dto = {
      ...baseDto,
      number: '12',
      header: extendedHeader,
      detail: `${baseLineWithTax}|0.00¬03${lineWithoutTax}`,
      taxes: '',
      trm: '',
    } as unknown as SendDocumentElectronicDto;

    httpService.post.mockReturnValue(
      of({
        data: {
          cufe: 'CUFE-FALLBACK',
          urlinvoicepdf: 'DSS-DSA12.pdf',
          ResponseDian: {
            Envelope: {
              Body: {
                SendBillSyncResponse: {
                  SendBillSyncResult: { IsValid: 'true' },
                },
              },
            },
          },
        },
      }),
    );

    const result = await useCase.process(dto);

    expect(result.success).toBe(true);
    expect(result.data.cufe).toBe('CUFE-FALLBACK');

    const payload = httpService.post.mock.calls[0][1];
    expect(payload.legal_monetary_totals).toEqual({
      line_extension_amount: 131000,
      tax_exclusive_amount: 131000,
      tax_inclusive_amount: 150000,
      payable_amount: 150000,
    });
    expect(payload.tax_totals).toBeUndefined();
    expect(payload.with_holding_tax_total).toBeUndefined();
    expect(payload.invoice_lines).toHaveLength(2);
    expect(payload.invoice_lines[1]).toEqual({
      unit_measure_id: 70,
      invoiced_quantity: 3,
      line_extension_amount: 31000,
      description: 'Insumo exento',
      code: 'PROD-02',
      type_item_identification_id: 4,
      price_amount: Number((31000 / 3).toFixed(2)),
      base_quantity: 3,
      free_of_charge_indicator: false,
      type_generation_transmition_id: 1,
      start_date: '2026-12-28',
    });
    expect(payload.invoice_lines[1].tax_totals).toBeUndefined();
  });

  it('maneja documento ya enviado anteriormente como éxito', async () => {
    httpService.post.mockReturnValue(
      of({
        data: {
          success: false,
          message:
            'Este documento ya fue enviado anteriormente, se registra en la base de datos.',
          cufe: 'CUDS-EXISTENTE',
        },
      }),
    );

    const result = await useCase.process(baseDto);

    expect(result).toEqual({
      success: true,
      message: 'Documento soporte procesado correctamente',
      data: {
        cufe: 'CUDS-EXISTENTE',
        date: '2026-12-28 10:00:00',
        document: '',
      },
    });
  });

  it('formatea rechazos DIAN con ErrorMessage.string como array u objeto sin [object Object]', async () => {
    httpService.post.mockReturnValueOnce(
      of({
        data: {
          ResponseDian: {
            Envelope: {
              Body: {
                SendBillSyncResponse: {
                  SendBillSyncResult: {
                    IsValid: 'false',
                    ErrorMessage: {
                      string: ['Regla DSA01', 'Regla DSA02'],
                    },
                  },
                },
              },
            },
          },
        },
      }),
    );

    const arrayResult = await useCase.process(baseDto);
    expect(arrayResult.success).toBe(false);
    expect(arrayResult.message).toBe('Regla DSA01, Regla DSA02');

    httpService.post.mockReturnValueOnce(
      of({
        data: {
          ResponseDian: {
            Envelope: {
              Body: {
                SendBillSyncResponse: {
                  SendBillSyncResult: {
                    IsValid: 'false',
                    ErrorMessage: {
                      string: { code: 'DSA99', text: 'Rechazo' },
                    },
                  },
                },
              },
            },
          },
        },
      }),
    );

    const objectResult = await useCase.process(baseDto);
    expect(objectResult.success).toBe(false);
    expect(objectResult.message).not.toContain('[object Object]');
    expect(objectResult.message).toContain('"code":"DSA99"');
  });

  it('serializa error HTTP 500 (sin trace ni [object Object] ni tab) y timeout ECONNABORTED', async () => {
    httpService.post.mockReturnValueOnce(
      throwError(() => ({
        response: {
          status: 500,
          data: {
            message: 'Undefined index start_date',
            exception: 'ErrorException',
            trace: ['huge-laravel-trace'],
          },
        },
      })),
    );

    const http500Result = await useCase.process(baseDto);
    expect(http500Result.success).toBe(false);
    expect(http500Result.message).not.toContain('[object Object]');
    expect(http500Result.message).not.toContain('\t');
    expect(http500Result.message).not.toContain('huge-laravel-trace');
    expect(http500Result.message).toContain(
      'Error al procesar documento soporte: Error interno del servicio externo',
    );
    expect(http500Result.message).toContain('Undefined index start_date');
    expect(http500Result.message).toContain('ErrorException');
    expect(http500Result.message).toContain('"type_document_id":11');

    httpService.post.mockReturnValueOnce(
      throwError(() => ({
        code: 'ECONNABORTED',
        message: 'timeout of 120000ms exceeded',
      })),
    );

    const timeoutResult = await useCase.process(baseDto);
    expect(timeoutResult.success).toBe(false);
    expect(timeoutResult.message).toContain(
      'Timeout de conexión al servicio externo',
    );
    expect(timeoutResult.message).toContain('timeout of 120000ms exceeded');
  });

  it('mapea correctamente el payload real FCNO-701 usando precio unitario en dataLine[28] y base_quantity 1 (regla DSAV06)', async () => {
    const fcno701Dto = {
      header:
        '02|05|FCNO701|FCNO-701|2026-12-23 10:03:57|2026-11-30|COP|0|0|929780.00|929780.00|2||||0|11|0.00|929780.00|929780.00|0|2|',
      detail:
        '03|1|47.60|94|47.60|||2400117||QUESO SEMIDURO||999|||999||||||||0||||847280.00|847280.00|17800.00|1|||||94||||||2026-11-30|1||$$03C|847280.00|01||0.00|94||0.00||||||$$03D|01|0.00|||||0.00¬03|1|6.60|94|6.60|||422||CALLO DE RES||999|||999||||||||0||||82500.00|82500.00|12500.00|2|||||94||||||2026-11-30|1||$$03C|82500.00|01||0.00|94||0.00||||||$$03D|01|0.00|||||0.00',
      taxes: '02G|929780.00|01||0.00|94||0.00|0.00|||||%%02H|01|0.00|||||0.00',
      discount: '02C|',
      payment: '02J||||2026-12-23|1|2|||0||||||',
      customer:
        '01|JULIO BERNAL LEIDY KARINA|1|LEIDY KARINA|JULIO BERNAL|1004845358|31|elcopionpaper@gmail.com|3224297299|NO|    |JULIO BERNAL LEIDY KARINA|||3|||||%01A|0|elcopionpaper@gmail.com|2026-11-30 10:03:57|DOCUMENTO SOPORTE EN COMPRAS A NO OBLIGADOS A FACTURAR|1004845358|3224297299|||||%01B|01|||||%01F|R-99-PN|05|||||%%01C|||||||CÚCUTA |54||Norte de Santander||AV 7 9 905 BARRIO DOÑA NIDIA|||es|54001||||CO|||||54001|||||%01C1|||||||%01D|||||||CÚCUTA |54||Norte de Santander||AV 7 9 905 BARRIO DOÑA NIDIA|||es|54001||||CO|||||54001|||||%01D1|||||||',
      advance: '02A|',
      authorized: '02B|',
      delivery: '02F|',
      paymentCondition: '02D|%%02E|',
      trm: '02L|%%02M|%%02I|',
      order: '02K|%%02N|',
      extra: '',
      resolutionNumber: '18764119440626',
      typeDocumentId: 11,
      nit: '1093770325',
      number: '701',
    } as unknown as SendDocumentElectronicDto;

    httpService.post.mockReturnValueOnce(
      of({
        data: {
          cuds: 'CUDS-FCNO701',
          urlinvoicepdf: 'DSS-FCNO701.pdf',
          ResponseDian: {
            Envelope: {
              Body: {
                SendBillSyncResponse: {
                  SendBillSyncResult: { IsValid: 'true' },
                },
              },
            },
          },
        },
      }),
    );

    const result = await useCase.process(fcno701Dto);

    expect(result.success).toBe(true);
    const payload = httpService.post.mock.calls[0][1];
    expect(payload.invoice_lines).toHaveLength(2);

    expect(payload.invoice_lines[0]).toMatchObject({
      code: '2400117',
      description: 'QUESO SEMIDURO',
      invoiced_quantity: 47.6,
      price_amount: 17800,
      line_extension_amount: 847280,
      base_quantity: 47.6,
      type_generation_transmition_id: 1,
      start_date: '2026-12-23',
    });
    expect(payload.invoice_lines[0].base_quantity).toBe(
      payload.invoice_lines[0].invoiced_quantity,
    );
    expect(
      payload.invoice_lines[0].base_quantity *
        payload.invoice_lines[0].price_amount,
    ).toBeCloseTo(payload.invoice_lines[0].line_extension_amount, 2);

    expect(payload.invoice_lines[1]).toMatchObject({
      code: '422',
      description: 'CALLO DE RES',
      invoiced_quantity: 6.6,
      price_amount: 12500,
      line_extension_amount: 82500,
      base_quantity: 6.6,
      type_generation_transmition_id: 1,
      start_date: '2026-12-23',
    });
    expect(payload.invoice_lines[1].base_quantity).toBe(
      payload.invoice_lines[1].invoiced_quantity,
    );
    expect(
      payload.invoice_lines[1].base_quantity *
        payload.invoice_lines[1].price_amount,
    ).toBeCloseTo(payload.invoice_lines[1].line_extension_amount, 2);
  });

  it('mantiene compatibilidad con sendSupportDocumentToDian para SOAP y aplana errores 422', async () => {
    httpService.post.mockReturnValueOnce(
      throwError(() => ({
        response: {
          status: 422,
          data: {
            message: 'The given data was invalid.',
            errors: {
              'invoice_lines.0.start_date': ['The start date is required.'],
              'seller.postal_zone_code': ['Must be numeric.'],
            },
          },
        },
      })),
    );

    await expect(
      useCase.sendSupportDocumentToDian(
        {
          number: 1,
          type_document_id: 11,
          date: '2026-12-28',
          time: '10:00:00',
          sendmail: true,
          resolution_number: '18764000099',
          prefix: 'DS',
          seller: {
            identification_number: '800123456',
            name: 'Proveedor',
            phone: '3001234567',
            address: 'Calle 1',
            email: 'p@example.com',
            merchant_registration: '00000-0',
          },
          payment_form: [{ payment_form_id: 1, payment_method_id: 10 }],
          legal_monetary_totals: {
            line_extension_amount: 100,
            tax_exclusive_amount: 100,
            tax_inclusive_amount: 100,
            payable_amount: 100,
          },
          invoice_lines: [],
        },
        'soap-token',
      ),
    ).rejects.toThrow(
      new HttpException(
        {
          message: 'The start date is required., Must be numeric.',
          details: {
            message: 'The given data was invalid.',
            errors: {
              'invoice_lines.0.start_date': ['The start date is required.'],
              'seller.postal_zone_code': ['Must be numeric.'],
            },
          },
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      ),
    );
  });
});
