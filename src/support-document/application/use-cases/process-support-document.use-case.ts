import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { DocumentProcessorPort } from '@/document/application/ports/input/document-processor.port';
import { SendDocumentElectronicDto } from '@/document/presentation/dtos/document.dto';
import { SendDocumentElectronicResponse } from '@/document/domain/interfaces/document.interface';
import { SupportDocumentRequestDto } from '@/support-document/domain/interfaces/support-document.interface';
import {
  AllowanceChargeDto,
  EmailCcDto,
  LegalMonetaryTotalsDto,
  LineDto,
  PaymentFormDto,
  SellerOrCustomerDto,
  TaxTotalDto,
} from '@/common/domain/interfaces/document-common.interface';
import { DatabaseUtilsService } from '@/common/infrastructure/services/database-utils.service';
import { GenerateDataService } from '@/common/infrastructure/services/generate-data.service';
import { HttpService } from '@nestjs/axios';
import { CompanyService } from '@/company/application/services/company.service';
import { CompanyWithCertificateDto } from '@/company/presentation/dtos/company-with-certificate.dto';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

const ALREADY_SENT_MESSAGE =
  'Este documento ya fue enviado anteriormente, se registra en la base de datos.';
const WITHHOLDING_TAX_IDS = [5, 6, 7];

/**
 * Caso de uso para procesar documentos soporte (Tipo 11)
 * Implementa la interfaz DocumentProcessorPort
 */
@Injectable()
export class ProcessSupportDocumentUseCase implements DocumentProcessorPort {
  private readonly logger = new Logger(ProcessSupportDocumentUseCase.name);
  private readonly externalApiUrl: string;
  private readonly externalApiTimeoutMs: number;

  constructor(
    private readonly generateDataService: GenerateDataService,
    private readonly databaseUtils: DatabaseUtilsService,
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
    private readonly companyService: CompanyService,
  ) {
    this.externalApiUrl = this.configService.get<string>('EXTERNAL_SERVER_URL');
    if (!this.externalApiUrl) {
      throw new Error(
        'EXTERNAL_SERVER_URL no está configurada en las variables de entorno',
      );
    }
    const configuredTimeout = Number(
      this.configService.get<string>('EXTERNAL_SERVER_TIMEOUT_MS'),
    );
    this.externalApiTimeoutMs =
      Number.isFinite(configuredTimeout) && configuredTimeout > 0
        ? configuredTimeout
        : 120000;
  }

  /**
   * Procesa un documento soporte
   */
  async process(
    dto: SendDocumentElectronicDto,
  ): Promise<SendDocumentElectronicResponse> {
    this.logger.log('Iniciando procesamiento de documento soporte');
    this.logger.debug('Datos del documento soporte:', {
      number: dto.number,
      nit: dto.nit,
      resolutionNumber: dto.resolutionNumber,
    });

    let transformedData: SupportDocumentRequestDto | undefined;

    try {
      const company: CompanyWithCertificateDto =
        await this.companyService.getCompanyByNit(dto.nit);

      transformedData = await this.transformSupportDocumentData(
        dto,
        company.tokenDian,
      );

      const dianResponse = await this.sendSupportDocumentToDian(
        transformedData,
        company.tokenDian,
      );

      const sendBillSyncResult =
        dianResponse?.ResponseDian?.Envelope?.Body?.SendBillSyncResponse
          ?.SendBillSyncResult;

      if (sendBillSyncResult?.IsValid === 'true') {
        const cuds =
          dianResponse?.cuds ||
          dianResponse?.cufe ||
          sendBillSyncResult?.XmlDocumentKey ||
          '';

        const pdfDocument = await this.generateSupportDocumentPdf(
          dto.nit,
          dianResponse.urlinvoicepdf,
          `${transformedData.prefix}${transformedData.number}.pdf`,
          company.tokenDian,
        );

        this.logger.log('Documento soporte procesado exitosamente');
        this.logger.debug('CUDS generado:', cuds);

        return {
          success: true,
          message: 'Documento soporte procesado correctamente',
          data: {
            cufe: cuds,
            date: this.generateDataService.formatDateAndTime(new Date()),
            document: pdfDocument,
          },
        };
      }

      if (dianResponse?.message === ALREADY_SENT_MESSAGE) {
        return {
          success: true,
          message: 'Documento soporte procesado correctamente',
          data: {
            cufe: dianResponse?.cuds || dianResponse?.cufe || '',
            date: this.generateDataService.formatDateAndTime(new Date()),
            document: '',
          },
        };
      }

      const errorMessage = sendBillSyncResult?.ErrorMessage;
      if (errorMessage?.string) {
        const formattedMessage = Array.isArray(errorMessage.string)
          ? errorMessage.string.join(', ')
          : this.serializeForLog(errorMessage.string);
        return {
          success: false,
          message: formattedMessage,
          data: {
            cufe: '',
            date: '',
            document: '',
          },
        };
      }

      if (Array.isArray(errorMessage?.strings)) {
        return {
          success: false,
          message: errorMessage.strings.join(', '),
          data: {
            cufe: '',
            date: '',
            document: '',
          },
        };
      }

      return {
        success: false,
        message: dianResponse?.message || 'Error al comunicarse con la DIAN',
        data: {
          cufe: '',
          date: '',
          document: '',
        },
      };
    } catch (error) {
      const baseMessage = error?.message || 'Error desconocido';
      const errorDetail = this.extractErrorDetail(error);
      const serializedTransformedData = this.serializeForLog(transformedData);

      this.logger.error('Error al procesar documento soporte', {
        message: baseMessage,
        detail: errorDetail || undefined,
        transformedData: serializedTransformedData || undefined,
        stack: error?.stack,
      });

      const detailPart =
        errorDetail && errorDetail !== baseMessage
          ? ` - Detalle: ${errorDetail}`
          : '';
      const payloadPart = serializedTransformedData
        ? ` - Objeto enviado: ${serializedTransformedData}`
        : '';

      return {
        success: false,
        message: `Error al procesar documento soporte: ${baseMessage}${detailPart}${payloadPart}`,
        data: {
          cufe: '',
          date: '',
          document: '',
        },
      };
    }
  }

  /**
   * Transforma los datos pipe-delimited al payload requerido por APIDIAN /support-document
   */
  private async transformSupportDocumentData(
    dto: SendDocumentElectronicDto,
    tokenDian: string,
  ): Promise<SupportDocumentRequestDto> {
    const dataHead: string[] = (dto.header || '').split('|');
    const prefix: string = (dataHead[3] || '').split('-')[0];

    const dateTimeTokens = (dataHead[4] || '').trim().split(/\s+/);
    const date = dateTimeTokens[0] || '';
    const time = dateTimeTokens[1] || '00:00:00';

    const trmParts: string[] = (dto.trm || '').split('|');
    const notes = trmParts[3]?.trim() || dataHead[23]?.trim() || '';

    const dataSeller: string[] = (dto.customer || '').split('|');
    const seller: SellerOrCustomerDto =
      await this.generateDataService.getSellerOrCustomerData(
        dataSeller,
        tokenDian,
      );

    let emailCcList: EmailCcDto[] | undefined;
    if (seller.email && seller.email.includes(';')) {
      const dataEmail = seller.email
        .split(';')
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      if (dataEmail.length > 0) {
        seller.email = dataEmail[0];
        if (dataEmail.length > 1) {
          emailCcList = dataEmail.slice(1).map((email) => ({ email }));
        }
      }
    }

    if (
      !seller.postal_zone_code ||
      !/^\d+$/.test(String(seller.postal_zone_code).trim())
    ) {
      seller.postal_zone_code = '000000';
    }

    if (seller.phone && seller.phone.length > 20) {
      seller.phone = seller.phone.slice(0, 20);
    }

    const dataTaxTotals: string[] = (dto.taxes || '')
      .split('%02G')
      .filter((segment) => segment.trim().length > 0);

    const rawTaxTotals: TaxTotalDto[] =
      dataTaxTotals.length > 0
        ? await this.generateDataService.getTaxTotalsData(dataTaxTotals)
        : [];
    const validTaxTotals: TaxTotalDto[] = rawTaxTotals.filter(
      (tax) =>
        tax.tax_id !== null &&
        tax.tax_id !== undefined &&
        Number.isFinite(tax.tax_id) &&
        !WITHHOLDING_TAX_IDS.includes(tax.tax_id),
    );

    const withHoldingTaxTotal =
      await this.extractWithholdingTaxTotals(dataTaxTotals);

    const dataInvoiceLines: string[] = (dto.detail || '')
      .split('¬03')
      .filter((line) => line.trim().length > 0);
    const invoiceLines: LineDto[] = await this.getSupportDocumentLinesData(
      dataInvoiceLines,
      date,
    );

    const paymentForm = await this.buildPaymentForm(dto.payment, date);
    const legalMonetaryTotals = this.buildLegalMonetaryTotals(
      dataHead,
      validTaxTotals,
    );

    const transformedData: SupportDocumentRequestDto = {
      number: Number(dto.number),
      type_document_id: 11,
      date,
      time,
      notes,
      sendmail: false,
      resolution_number: dto.resolutionNumber,
      prefix,
      seller,
      payment_form: [paymentForm],
      legal_monetary_totals: legalMonetaryTotals,
      invoice_lines: invoiceLines,
    };

    if (emailCcList && emailCcList.length > 0) {
      transformedData.email_cc_list = emailCcList;
    }

    if (validTaxTotals.length > 0) {
      transformedData.tax_totals = validTaxTotals;
    }

    if (withHoldingTaxTotal.length > 0) {
      transformedData.with_holding_tax_total = withHoldingTaxTotal;
    }

    return transformedData;
  }

  private async extractWithholdingTaxTotals(
    dataTaxTotals: string[],
  ): Promise<TaxTotalDto[]> {
    const withholdingTaxes: TaxTotalDto[] = [];

    for (const tax of dataTaxTotals) {
      const dataTax = tax.split('|');
      const taxId = await this.databaseUtils.findIdByCode(dataTax[2], 'taxes');

      if (WITHHOLDING_TAX_IDS.includes(taxId)) {
        const taxAmount = Number(dataTax[7] || 0);
        const percent = Number(dataTax[4] || 0);
        const taxableAmount = Number(dataTax[1] || 0);

        if (
          Number.isFinite(taxAmount) &&
          Number.isFinite(taxableAmount) &&
          (taxAmount > 0 || taxableAmount > 0)
        ) {
          withholdingTaxes.push({
            tax_id: taxId,
            tax_amount: taxAmount,
            percent: Number.isFinite(percent) ? percent : 0,
            taxable_amount: taxableAmount,
          });
        }
      }
    }

    return withholdingTaxes;
  }

  private async getSupportDocumentLinesData(
    dataInvoiceLines: string[],
    date: string,
  ): Promise<LineDto[]> {
    const invoiceLines: LineDto[] = [];

    for (const line of dataInvoiceLines) {
      const dataLine: string[] = line.split('|');

      const unitMeasureId: number =
        (await this.databaseUtils.findIdByCode(
          dataLine[3],
          'unit_measures',
        )) || 70;

      const parsedQuantity = this.parseNumeric(dataLine[4]);
      const invoicedQuantity = parsedQuantity ?? 0;
      const lineExtensionAmount = this.parseNumeric(dataLine[27]) ?? 0;
      const parsedUnitPrice = this.parseNumeric(dataLine[28]);
      const priceAmount =
        parsedUnitPrice !== null &&
        (parsedUnitPrice > 0 || lineExtensionAmount === 0)
          ? parsedUnitPrice
          : invoicedQuantity > 0
            ? Number((lineExtensionAmount / invoicedQuantity).toFixed(2))
            : 0;
      const parsedTypeGen = this.parseNumeric(dataLine[41]);
      const typeGenerationTransmitionId =
        parsedTypeGen === 1 || parsedTypeGen === 2 ? parsedTypeGen : 1;

      const description =
        (dataLine[9] || '').trim() ||
        (dataLine[1] || '').trim() ||
        'Producto/Servicio';
      const code =
        (dataLine[7] || '').trim() || (dataLine[2] || '').trim() || '1';

      const typeItemIdentificationId: number =
        (await this.databaseUtils.findIdByCode(
          dataLine[11],
          'type_item_identifications',
        )) ||
        (await this.databaseUtils.findIdByCode(
          dataLine[14],
          'type_item_identifications',
        )) ||
        4;

      const taxTotals: TaxTotalDto[] = [];
      const allowanceCharges: AllowanceChargeDto[] = [];
      let freeOfChargeIndicator = false;
      let referencePriceId: number | undefined;
      let lineBaseQuantity =
        invoicedQuantity > 0
          ? invoicedQuantity
          : (this.parseNumeric(dataLine[2]) ?? 1);

      if (dataLine[45] === 'DESCUENTO ITEM') {
        const discountId = await this.databaseUtils.findIdByCode(
          dataLine[44],
          'discounts',
        );
        allowanceCharges.push({
          charge_indicator: false,
          allowance_charge_reason: dataLine[45],
          amount: Number(dataLine[47] || 0),
          base_amount: Number(dataLine[48] || 0),
          discount_id: discountId,
        });
      } else if (dataLine[45]) {
        const taxId = await this.databaseUtils.findIdByCode(
          dataLine[45],
          'taxes',
        );
        if (
          taxId !== null &&
          taxId !== undefined &&
          !WITHHOLDING_TAX_IDS.includes(taxId)
        ) {
          taxTotals.push({
            tax_id: taxId,
            tax_amount: Number(dataLine[50] || 0),
            percent: Number(dataLine[47] || 0),
            taxable_amount: Number(dataLine[44] || 0),
          });
        }
      }

      if (dataLine.length > 59) {
        if (dataLine[58] === '02') {
          taxTotals.push({
            tax_id: 15,
            tax_amount: Number(dataLine[63] || 0),
            percent: Number(dataLine[60] || 0),
            taxable_amount: Number(dataLine[57] || 0),
            tax_name: 'Impuesto al tabaco',
          });
        }

        if (dataLine[58] === '22') {
          taxTotals.push({
            tax_id: 10,
            tax_amount: Number(dataLine[63] || 0),
            percent: 0,
            taxable_amount: 0,
            base_unit_measure: 1,
            per_unit_amount: Number(dataLine[62] || 0),
            unit_measure_id: 70,
          });

          allowanceCharges.push({
            charge_indicator: false,
            allowance_charge_reason: 'DESCUENTO GENERAL',
            amount: 0,
            base_amount: priceAmount,
          });

          freeOfChargeIndicator = true;
          referencePriceId = 3;
          lineBaseQuantity = 1;
        }
      }

      const invoiceLine: LineDto = {
        unit_measure_id: unitMeasureId,
        invoiced_quantity: invoicedQuantity,
        line_extension_amount: lineExtensionAmount,
        description,
        code,
        type_item_identification_id: typeItemIdentificationId,
        price_amount: priceAmount,
        base_quantity: lineBaseQuantity,
        free_of_charge_indicator: freeOfChargeIndicator,
        type_generation_transmition_id: typeGenerationTransmitionId,
        start_date: date,
      };

      if (referencePriceId !== undefined) {
        invoiceLine.reference_price_id = referencePriceId;
      }

      if (taxTotals.length > 0) {
        invoiceLine.tax_totals = taxTotals;
      }

      if (allowanceCharges.length > 0) {
        invoiceLine.allowance_charges = allowanceCharges;
      }

      invoiceLines.push(invoiceLine);
    }

    return invoiceLines;
  }

  private async buildPaymentForm(
    payment: string | undefined,
    date: string,
  ): Promise<PaymentFormDto> {
    const rawPaymentForm: PaymentFormDto =
      payment && payment.trim().length > 0
        ? await this.generateDataService.getPaymentFormData(payment.split('|'))
        : {};

    const paymentFormId = rawPaymentForm.payment_form_id || 1;
    const paymentMethodId = rawPaymentForm.payment_method_id || 10;
    const durationMeasure =
      typeof rawPaymentForm.duration_measure === 'number' &&
      Number.isFinite(rawPaymentForm.duration_measure)
        ? rawPaymentForm.duration_measure
        : 0;

    let paymentDueDate = (rawPaymentForm.payment_due_date || '').trim();
    const isValidDateFormat = /^\d{4}-\d{2}-\d{2}$/.test(paymentDueDate);
    if (!isValidDateFormat || (date && paymentDueDate < date)) {
      paymentDueDate = date;
    }

    return {
      payment_form_id: paymentFormId,
      payment_method_id: paymentMethodId,
      payment_due_date: paymentDueDate,
      duration_measure: durationMeasure,
    };
  }

  private buildLegalMonetaryTotals(
    dataHead: string[],
    validTaxTotals: TaxTotalDto[],
  ): LegalMonetaryTotalsDto {
    const head9 = this.parseNumeric(dataHead[9]);
    const head10 = this.parseNumeric(dataHead[10]);
    const head18 = this.parseNumeric(dataHead[18]);
    const head19 = this.parseNumeric(dataHead[19]);

    if (head18 !== null && head19 !== null && (head18 > 0 || head19 > 0)) {
      return {
        line_extension_amount: head18,
        tax_exclusive_amount: head18,
        tax_inclusive_amount: head19,
        payable_amount: head10 ?? head19,
      };
    }

    const baseAmount = head9 ?? 0;
    const totalAmount = head10 ?? baseAmount;
    const legalMonetaryTotals: LegalMonetaryTotalsDto = {
      line_extension_amount: baseAmount,
      tax_exclusive_amount: baseAmount,
      tax_inclusive_amount: totalAmount,
      payable_amount: totalAmount,
    };

    if (
      validTaxTotals.length > 0 &&
      legalMonetaryTotals.payable_amount ===
        legalMonetaryTotals.tax_exclusive_amount
    ) {
      const taxAmount = validTaxTotals.reduce(
        (sum, taxTotal) => sum + Number(taxTotal.tax_amount || 0),
        0,
      );
      if (taxAmount > 0) {
        const taxExclusiveAmount = Number(
          (legalMonetaryTotals.payable_amount - taxAmount).toFixed(2),
        );
        legalMonetaryTotals.tax_exclusive_amount = taxExclusiveAmount;
        legalMonetaryTotals.line_extension_amount = taxExclusiveAmount;
      }
    }

    return legalMonetaryTotals;
  }

  /**
   * Envía el documento soporte al servicio externo APIDIAN
   * Firma pública mantenida por compatibilidad con EnviarHandler (SOAP)
   */
  public async sendSupportDocumentToDian(
    transformedData: SupportDocumentRequestDto,
    token: string,
  ): Promise<any> {
    try {
      this.logger.log('Enviando documento soporte al servicio PHP');
      this.logger.debug(
        'URL del servicio externo:',
        `${this.externalApiUrl}/support-document`,
      );

      const response = await firstValueFrom(
        this.httpService.post<any>(
          `${this.externalApiUrl}/support-document`,
          transformedData,
          {
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              Authorization: `Bearer ${token}`,
            },
            timeout: this.externalApiTimeoutMs,
          },
        ),
      );

      this.logger.log('Respuesta exitosa del servicio DIAN', response.data);
      return response.data;
    } catch (error) {
      this.logger.error(
        'Error al consumir el servicio externo de documento soporte',
        { error },
      );

      if (error.response) {
        const status = error.response.status;
        const message =
          error.response.data?.message || 'Error en el servicio externo';

        this.logger.error(`Error HTTP ${status}: ${message}`);

        switch (status) {
          case 400:
            throw new HttpException(
              {
                message: 'Datos de documento soporte inválidos',
                details: error.response.data,
              },
              HttpStatus.BAD_REQUEST,
            );
          case 401:
            throw new HttpException(
              {
                message: 'Error de autenticación con la DIAN',
                details: 'Verifica las credenciales de la DIAN',
              },
              HttpStatus.UNAUTHORIZED,
            );
          case 408:
            throw new HttpException(
              {
                message: 'Timeout en el servicio externo',
                details: 'El servicio externo tardó demasiado en responder',
              },
              HttpStatus.REQUEST_TIMEOUT,
            );
          case 422: {
            let errorMessage = 'Error de validación de documento soporte';
            if (error.response.data && error.response.data.errors) {
              const errorsArray = Object.values(
                error.response.data.errors,
              ).flat();
              if (errorsArray.length > 0) {
                errorMessage = errorsArray.join(', ');
              }
            }
            throw new HttpException(
              {
                message: errorMessage,
                details: error.response.data,
              },
              HttpStatus.UNPROCESSABLE_ENTITY,
            );
          }
          case 500:
            throw new HttpException(
              {
                message: 'Error interno del servicio externo',
                details: error.response.data,
              },
              HttpStatus.INTERNAL_SERVER_ERROR,
            );
          case 503:
            throw new HttpException(
              {
                message: 'Servicio de la DIAN no disponible',
                details:
                  'El servicio de la DIAN está temporalmente fuera de servicio',
              },
              HttpStatus.SERVICE_UNAVAILABLE,
            );
          default:
            throw new HttpException(
              {
                message: `Error del servicio externo: ${message}`,
                details: error.response.data,
              },
              HttpStatus.BAD_GATEWAY,
            );
        }
      } else if (error.code === 'ECONNREFUSED') {
        throw new HttpException(
          {
            message: 'No se puede conectar al servicio externo',
            details: `Verifica que el servicio esté ejecutándose en: ${this.externalApiUrl}`,
          },
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      } else if (
        error.code === 'ETIMEDOUT' ||
        error.code === 'ECONNABORTED' ||
        (typeof error.message === 'string' &&
          error.message.toLowerCase().includes('timeout'))
      ) {
        throw new HttpException(
          {
            message: 'Timeout de conexión al servicio externo',
            details:
              error.message ||
              'El servicio externo no respondió en el tiempo esperado',
          },
          HttpStatus.REQUEST_TIMEOUT,
        );
      } else {
        throw new HttpException(
          {
            message: 'Error desconocido al comunicarse con el servicio externo',
            details: error.message,
          },
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
    }
  }

  /**
   * Obtiene el PDF del documento soporte en base64 desde APIDIAN
   */
  private async generateSupportDocumentPdf(
    companyDocument: string,
    urlinvoicepdf: string,
    name: string,
    token?: string,
  ): Promise<string> {
    try {
      const documentName = this.generateDataService.buildDocumentName(
        'support-document',
        urlinvoicepdf,
        name,
      );
      const baseExternalUrl = this.externalApiUrl.replace(/\/ubl2\.1\/?$/, '');
      const pdfUrl = `${baseExternalUrl}/invoice/${companyDocument}/${documentName}`;

      this.logger.debug('Solicitando PDF desde:', pdfUrl);

      const headers: Record<string, string> = {
        'Content-Type': 'application/json; utf-8',
        Accept: 'application/json',
      };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const response = await firstValueFrom(
        this.httpService.get(pdfUrl, {
          headers,
          responseType: 'arraybuffer',
          timeout: 30000,
        }),
      );

      const buffer = Buffer.from(response.data);
      const base64Pdf = buffer.toString('base64');

      this.logger.log('PDF obtenido exitosamente');
      return base64Pdf;
    } catch (error) {
      this.logger.error('Error al obtener PDF:', error);
      return '';
    }
  }

  private parseNumeric(value: string | undefined): number | null {
    if (value === undefined || value === null) {
      return null;
    }
    const trimmed = value.trim();
    if (trimmed === '') {
      return null;
    }
    const numeric = Number(trimmed);
    return Number.isFinite(numeric) ? numeric : null;
  }

  private serializeForLog(value: unknown): string {
    if (value === null || value === undefined) {
      return '';
    }
    if (typeof value === 'string') {
      return value;
    }
    try {
      return JSON.stringify(value);
    } catch {
      return '[objeto no serializable]';
    }
  }

  private extractErrorDetail(error: unknown): string {
    if (!(error instanceof HttpException)) {
      return '';
    }
    const response = error.getResponse();
    if (!response || typeof response !== 'object' || !('details' in response)) {
      return '';
    }
    const details = (response as { details?: unknown }).details;
    if (details === null || details === undefined) {
      return '';
    }

    const normalizeAndCap = (text: string, maxLength: number): string => {
      const normalized = text.replace(/[\r\n\t]+/g, ' ').trim();
      return normalized.length > maxLength
        ? `${normalized.slice(0, maxLength)}...`
        : normalized;
    };

    if (typeof details === 'string') {
      return normalizeAndCap(details, 500);
    }

    if (typeof details === 'object') {
      const detailsRecord = details as Record<string, unknown>;
      const diagnosticKeys = ['message', 'exception', 'file', 'line', 'errors'];
      const compact: Record<string, unknown> = {};

      for (const key of diagnosticKeys) {
        if (
          key in detailsRecord &&
          detailsRecord[key] !== undefined &&
          detailsRecord[key] !== null
        ) {
          compact[key] = detailsRecord[key];
        }
      }

      const compactKeys = Object.keys(compact);
      if (compactKeys.length > 0) {
        if (
          compactKeys.length === 1 &&
          compactKeys[0] === 'message' &&
          typeof compact.message === 'string' &&
          compact.message.trim().length > 0
        ) {
          return normalizeAndCap(compact.message, 500);
        }
        return normalizeAndCap(this.serializeForLog(compact), 1000);
      }

      return normalizeAndCap(this.serializeForLog(details), 1000);
    }

    return '';
  }
}
