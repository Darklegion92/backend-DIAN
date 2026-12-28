import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { ProcessInvoiceUseCase } from '@/invoice/application/use-cases/process-invoice.use-case';
import { GenerateDataService } from '@/common/infrastructure/services/generate-data.service';
import { DatabaseUtilsService } from '@/common/infrastructure/services/database-utils.service';
import { CompanyService } from '@/company/application/services/company.service';
import { SendDocumentElectronicDto } from '@/document/presentation/dtos/document.dto';

describe('ProcessInvoiceUseCase', () => {
  let useCase: ProcessInvoiceUseCase;
  let companyService: { getCompanyByNit: jest.Mock };

  const baseDto = {
    nit: '901234567',
    number: '1234',
    resolutionNumber: '18764000001',
    typeDocumentId: 1,
    header: 'H|1|2|FE-1234|2026-12-28 10:00:00',
    customer: 'C',
    taxes: 'T',
    detail: 'D',
    payment: 'P',
  } as unknown as SendDocumentElectronicDto;

  const mockTransformedData = {
    number: 1234,
    type_document_id: 1,
    date: '2026-12-28',
    time: '10:00:00',
    resolution_number: '18764000001',
    prefix: 'FE',
    notes: 'Factura de prueba',
    customer: {
      identification_number: '222222222222',
      name: 'Cliente Prueba',
      email: 'cliente@example.com',
    },
    legal_monetary_totals: {
      line_extension_amount: 1000,
      tax_exclusive_amount: 1000,
      tax_inclusive_amount: 1190,
      payable_amount: 1190,
    },
    invoice_lines: [
      {
        code: 'ITEM1',
        description: 'Producto prueba',
        invoiced_quantity: 1,
        line_extension_amount: 1000,
      },
    ],
  };

  beforeEach(() => {
    const generateDataService = {
      formatDateAndTime: jest.fn().mockReturnValue('2026-12-28 10:00:00'),
    } as unknown as GenerateDataService;

    const databaseUtils = {} as unknown as DatabaseUtilsService;

    const configService = {
      get: jest.fn((key: string) =>
        key === 'EXTERNAL_SERVER_URL' ? 'http://apidian.local/api/ubl2.1' : undefined,
      ),
    } as unknown as ConfigService;

    const httpService = {} as unknown as HttpService;

    companyService = {
      getCompanyByNit: jest.fn().mockResolvedValue({
        tokenDian: 'test-token-dian',
      }),
    };

    useCase = new ProcessInvoiceUseCase(
      generateDataService,
      databaseUtils,
      configService,
      httpService,
      companyService as unknown as CompanyService,
    );
  });

  it('serializa transformedData y detalle conciso en error HTTP 500 sin [object Object] ni tabulador ni trace', async () => {
    jest
      .spyOn(useCase as any, 'transformInvoiceData')
      .mockResolvedValue(mockTransformedData);

    jest.spyOn(useCase, 'sendInvoiceToDian').mockRejectedValue(
      new HttpException(
        {
          message: 'Error interno del servicio externo',
          details: {
            message: 'Undefined array key 1',
            exception: 'ErrorException',
            trace: ['huge-trace'],
          },
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      ),
    );

    const result = await useCase.process(baseDto);

    expect(result.success).toBe(false);
    expect(result.message).not.toContain('[object Object]');
    expect(result.message).not.toContain('\t');
    expect(result.message).toContain(
      'Error al procesar factura electrónica: Error interno del servicio externo',
    );
    expect(result.message).toContain('Undefined array key 1');
    expect(result.message).toContain('ErrorException');
    expect(result.message).not.toContain('huge-trace');
    expect(result.message).toContain(JSON.stringify(mockTransformedData));
  });

  it('serializa transformedData en error genérico sin detalles HttpException', async () => {
    jest
      .spyOn(useCase as any, 'transformInvoiceData')
      .mockResolvedValue(mockTransformedData);

    jest
      .spyOn(useCase, 'sendInvoiceToDian')
      .mockRejectedValue(new Error('Fallo inesperado de red'));

    const result = await useCase.process(baseDto);

    expect(result.success).toBe(false);
    expect(result.message).not.toContain('[object Object]');
    expect(result.message).not.toContain('\t');
    expect(result.message).toContain(
      'Error al procesar factura electrónica: Fallo inesperado de red',
    );
    expect(result.message).toContain(JSON.stringify(mockTransformedData));
  });

  it('maneja transformedData con referencias circulares sin lanzar excepción', async () => {
    const circular: Record<string, unknown> = {
      prefix: 'FE',
      number: 1234,
    };
    circular.self = circular;

    jest
      .spyOn(useCase as any, 'transformInvoiceData')
      .mockResolvedValue(circular);

    jest
      .spyOn(useCase, 'sendInvoiceToDian')
      .mockRejectedValue(new Error('Error al enviar'));

    const result = await useCase.process(baseDto);

    expect(result.success).toBe(false);
    expect(result.message).not.toContain('[object Object]');
    expect(result.message).not.toContain('\t');
    expect(result.message).toContain('[objeto no serializable]');
  });

  it('serializa errorMessage.string cuando la DIAN devuelve un objeto o array', async () => {
    jest
      .spyOn(useCase as any, 'transformInvoiceData')
      .mockResolvedValue(mockTransformedData);

    jest.spyOn(useCase, 'sendInvoiceToDian').mockResolvedValue({
      ResponseDian: {
        Envelope: {
          Body: {
            SendBillSyncResponse: {
              SendBillSyncResult: {
                IsValid: 'false',
                ErrorMessage: {
                  string: ['Regla FAK24', 'Regla FAK25'],
                },
              },
            },
          },
        },
      },
    } as any);

    const result = await useCase.process(baseDto);

    expect(result.success).toBe(false);
    expect(result.message).toBe('Regla FAK24, Regla FAK25');
  });
});
