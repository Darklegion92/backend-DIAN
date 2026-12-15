import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { promises as fs } from 'fs';
import * as path from 'path';
import { Document } from '@/document/domain/entities/document.entity';
import { CompanyWithCertificateDto } from '@/company/presentation/dtos/company-with-certificate.dto';

export interface GenerateAttachedDocumentParams {
  document: Document;
  company: CompanyWithCertificateDto | null;
  rptaXmlContent: string;
  basePath: string;
  rawXmlFileName?: string | null;
}

interface MunicipalityInfo {
  code: string;
  name: string;
  departmentCode: string;
  departmentName: string;
}

interface ResolutionInfo {
  resolution: string;
  prefix: string;
  from: string;
  to: string;
  dateFrom: string;
  dateTo: string;
}

interface TaxInfo {
  code: string;
  name: string;
}

interface DocumentTypeMeta {
  rootTag: 'Invoice' | 'CreditNote' | 'DebitNote';
  profileId: string;
  attachedProfileId: string;
  documentTypeLabel: string;
  schemeName: 'CUFE-SHA384' | 'CUDE-SHA384' | 'CUDS-SHA384';
  typeCode: string;
  lineTag: 'cac:InvoiceLine' | 'cac:CreditNoteLine' | 'cac:DebitNoteLine';
  quantityTag: 'cbc:InvoicedQuantity' | 'cbc:CreditedQuantity' | 'cbc:DebitedQuantity';
  totalTag: 'cac:LegalMonetaryTotal' | 'cac:RequestedMonetaryTotal';
}

interface ApplicationResponseData {
  xml: string;
  validationDate: string;
  validationTime: string;
  validationResultCode: string;
}

@Injectable()
export class AttachedDocumentXmlGeneratorService {
  private readonly logger = new Logger(AttachedDocumentXmlGeneratorService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /**
   * Generates a UBL 2.1 AttachedDocument XML embedding the document UBL XML
   * (either from disk if present or reconstructed from DB) and the DIAN ApplicationResponse.
   */
  async generateAttachedDocument(
    params: GenerateAttachedDocumentParams,
  ): Promise<string> {
    const { document, company, rptaXmlContent, basePath, rawXmlFileName } = params;
    const typeId = Number(document.typeDocumentId) || 1;
    const meta = this.getDocumentTypeMeta(typeId);
    const requestApi = this.parseJsonObject(document.requestApi);
    const clientData = this.parseJsonObject(document.client);
    const partyFromRequest =
      this.parseJsonObject(requestApi.customer) ||
      this.parseJsonObject(requestApi.seller);
    const customer = Object.keys(partyFromRequest).length > 0
      ? partyFromRequest
      : clientData;

    const issueDate = this.extractDate(
      requestApi.date as string,
      document.dateIssue,
    );
    const issueTime = this.normalizeTime(
      requestApi.time as string,
      document.dateIssue,
    );
    const uuid = document.cufe || '';
    const parentDocId = `${document.prefix || ''}${document.number || ''}`;

    const appResponse = this.extractOrBuildApplicationResponse(
      document,
      company,
      rptaXmlContent,
      meta,
      issueDate,
      issueTime,
    );

    const innerXml = await this.resolveInnerDocumentXml({
      document,
      company,
      requestApi,
      customer,
      meta,
      typeId,
      issueDate,
      issueTime,
      basePath,
      rawXmlFileName,
    });

    const senderName =
      company?.usuarioDian ||
      company?.mailFromName ||
      'EMPRESA EMISORA';
    const senderNit =
      company?.identificationNumber || document.identificationNumber || '';
    const senderDv = company?.dv || '';
    const senderTaxLevelCode = await this.getCodeById(
      'type_liabilities',
      company?.typeLiabilityId,
      'R-99-PN',
    );
    const senderSchemeName = await this.getCodeById(
      'type_document_identifications',
      company?.typeDocumentIdentificationId,
      '31',
    );

    const receiverName = String(customer.name || 'CONSUMIDOR FINAL');
    const receiverNit = String(
      customer.identification_number || document.customer || '222222222222',
    );
    const receiverDv = customer.dv != null ? String(customer.dv) : '';
    const receiverTaxLevelCode = await this.getCodeById(
      'type_liabilities',
      customer.type_liability_id,
      'R-99-PN',
    );
    const receiverSchemeName = await this.getCodeById(
      'type_document_identifications',
      customer.type_document_identification_id,
      '31',
    );

    const environmentId = String(
      company?.typeEnvironmentId || document.ambientId || 1,
    );

    return [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<AttachedDocument xmlns="urn:oasis:names:specification:ubl:schema:xsd:AttachedDocument-2" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ccts="urn:un:unece:uncefact:data:specification:CoreComponentTypeSchemaModule:2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2" xmlns:xades="http://uri.etsi.org/01903/v1.3.2#" xmlns:xades141="http://uri.etsi.org/01903/v1.4.1#">',
      '  <cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID>',
      '  <cbc:CustomizationID>Documentos adjuntos</cbc:CustomizationID>',
      `  <cbc:ProfileID>${this.escapeXml(meta.attachedProfileId)}</cbc:ProfileID>`,
      `  <cbc:ProfileExecutionID>${this.escapeXml(environmentId)}</cbc:ProfileExecutionID>`,
      `  <cbc:ID>ATT${this.escapeXml(String(document.id || parentDocId))}</cbc:ID>`,
      `  <cbc:IssueDate>${this.escapeXml(appResponse.validationDate)}</cbc:IssueDate>`,
      `  <cbc:IssueTime>${this.escapeXml(appResponse.validationTime)}</cbc:IssueTime>`,
      `  <cbc:DocumentType>${this.escapeXml(meta.documentTypeLabel)}</cbc:DocumentType>`,
      `  <cbc:ParentDocumentID>${this.escapeXml(parentDocId)}</cbc:ParentDocumentID>`,
      '  <cac:SenderParty>',
      '    <cac:PartyTaxScheme>',
      `      <cbc:RegistrationName>${this.escapeXml(senderName)}</cbc:RegistrationName>`,
      `      <cbc:CompanyID schemeAgencyID="195"${this.attrIf('schemeID', senderDv)} schemeName="${this.escapeXml(senderSchemeName)}">${this.escapeXml(senderNit)}</cbc:CompanyID>`,
      `      <cbc:TaxLevelCode>${this.escapeXml(senderTaxLevelCode)}</cbc:TaxLevelCode>`,
      '      <cac:TaxScheme>',
      '        <cbc:ID>01</cbc:ID>',
      '        <cbc:Name>IVA</cbc:Name>',
      '      </cac:TaxScheme>',
      '    </cac:PartyTaxScheme>',
      '  </cac:SenderParty>',
      '  <cac:ReceiverParty>',
      '    <cac:PartyTaxScheme>',
      `      <cbc:RegistrationName>${this.escapeXml(receiverName)}</cbc:RegistrationName>`,
      `      <cbc:CompanyID schemeAgencyID="195"${this.attrIf('schemeID', receiverDv)} schemeName="${this.escapeXml(receiverSchemeName)}">${this.escapeXml(receiverNit)}</cbc:CompanyID>`,
      `      <cbc:TaxLevelCode>${this.escapeXml(receiverTaxLevelCode)}</cbc:TaxLevelCode>`,
      '      <cac:TaxScheme>',
      '        <cbc:ID>01</cbc:ID>',
      '        <cbc:Name>IVA</cbc:Name>',
      '      </cac:TaxScheme>',
      '    </cac:PartyTaxScheme>',
      '  </cac:ReceiverParty>',
      '  <cac:Attachment>',
      '    <cac:ExternalReference>',
      '      <cbc:MimeCode>text/xml</cbc:MimeCode>',
      '      <cbc:EncodingCode>UTF-8</cbc:EncodingCode>',
      `      <cbc:Description><![CDATA[${this.safeCdata(innerXml)}]]></cbc:Description>`,
      '    </cac:ExternalReference>',
      '  </cac:Attachment>',
      '  <cac:ParentDocumentLineReference>',
      '    <cbc:LineID>1</cbc:LineID>',
      '    <cac:DocumentReference>',
      `      <cbc:ID>${this.escapeXml(parentDocId)}</cbc:ID>`,
      `      <cbc:UUID schemeName="${this.escapeXml(meta.schemeName)}">${this.escapeXml(uuid)}</cbc:UUID>`,
      `      <cbc:IssueDate>${this.escapeXml(appResponse.validationDate)}</cbc:IssueDate>`,
      '      <cbc:DocumentType>ApplicationResponse</cbc:DocumentType>',
      '      <cac:Attachment>',
      '        <cac:ExternalReference>',
      '          <cbc:MimeCode>text/xml</cbc:MimeCode>',
      '          <cbc:EncodingCode>UTF-8</cbc:EncodingCode>',
      `          <cbc:Description><![CDATA[${this.safeCdata(appResponse.xml)}]]></cbc:Description>`,
      '        </cac:ExternalReference>',
      '      </cac:Attachment>',
      '      <cac:ResultOfVerification>',
      '        <cbc:ValidatorID>Unidad Especial Dirección de Impuestos y Aduanas Nacionales</cbc:ValidatorID>',
      `        <cbc:ValidationResultCode>${this.escapeXml(appResponse.validationResultCode)}</cbc:ValidationResultCode>`,
      `        <cbc:ValidationDate>${this.escapeXml(appResponse.validationDate)}</cbc:ValidationDate>`,
      `        <cbc:ValidationTime>${this.escapeXml(appResponse.validationTime)}</cbc:ValidationTime>`,
      '      </cac:ResultOfVerification>',
      '    </cac:DocumentReference>',
      '  </cac:ParentDocumentLineReference>',
      '</AttachedDocument>',
    ].join('\n');
  }

  private async resolveInnerDocumentXml(params: {
    document: Document;
    company: CompanyWithCertificateDto | null;
    requestApi: Record<string, any>;
    customer: Record<string, any>;
    meta: DocumentTypeMeta;
    typeId: number;
    issueDate: string;
    issueTime: string;
    basePath: string;
    rawXmlFileName?: string | null;
  }): Promise<string> {
    const {
      document,
      company,
      requestApi,
      customer,
      meta,
      typeId,
      issueDate,
      issueTime,
      basePath,
      rawXmlFileName,
    } = params;

    const existingXml = await this.tryReadSignedXmlFromDisk(
      document,
      company,
      basePath,
      rawXmlFileName,
    );
    if (existingXml) {
      return existingXml;
    }

    return this.buildInnerUblXml({
      document,
      company,
      requestApi,
      customer,
      meta,
      typeId,
      issueDate,
      issueTime,
    });
  }

  private async tryReadSignedXmlFromDisk(
    document: Document,
    company: CompanyWithCertificateDto | null,
    basePath: string,
    rawXmlFileName?: string | null,
  ): Promise<string | null> {
    const candidates: string[] = [];

    if (document.xml) {
      candidates.push(
        path.join(basePath, String(document.identificationNumber), document.xml),
      );
    }

    if (company?.id && rawXmlFileName) {
      const cleanName = rawXmlFileName.endsWith('.xml')
        ? rawXmlFileName
        : `${rawXmlFileName}.xml`;
      candidates.push(
        path.resolve(basePath, '../xml', String(company.id), cleanName),
        path.resolve(basePath, '../../xml', String(company.id), cleanName),
      );
    }

    for (const filePath of candidates) {
      try {
        const content = await fs.readFile(filePath, 'utf8');
        if (this.isInnerDocumentXml(content)) {
          this.logger.log(`Usando XML firmado existente en disco: ${filePath}`);
          return content.trim();
        }
      } catch {
        // Archivo no encontrado en esta ruta candidata
      }
    }

    return null;
  }

  private isInnerDocumentXml(xml: string): boolean {
    if (!xml || xml.includes('<AttachedDocument') || xml.includes('<Envelope')) {
      return false;
    }
    return (
      xml.includes('<Invoice') ||
      xml.includes('<CreditNote') ||
      xml.includes('<DebitNote')
    );
  }

  private async buildInnerUblXml(params: {
    document: Document;
    company: CompanyWithCertificateDto | null;
    requestApi: Record<string, any>;
    customer: Record<string, any>;
    meta: DocumentTypeMeta;
    typeId: number;
    issueDate: string;
    issueTime: string;
  }): Promise<string> {
    const {
      document,
      company,
      requestApi,
      customer,
      meta,
      typeId,
      issueDate,
      issueTime,
    } = params;

    const parentDocId = `${document.prefix || ''}${document.number || ''}`;
    const uuid = document.cufe || '';
    const environmentId = String(
      company?.typeEnvironmentId || document.ambientId || 1,
    );
    const qrUrl =
      environmentId === '2'
        ? `https://catalogo-vpfe-hab.dian.gov.co/document/searchqr?documentkey=${uuid}`
        : `https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=${uuid}`;

    const resolution = await this.findResolution(
      company?.id,
      typeId,
      requestApi.resolution_number as string,
      document.prefix,
    );
    const softwareId = await this.findSoftwareIdentifier(company?.id, typeId);

    const customizationId = await this.getCodeById(
      'type_operations',
      requestApi.type_operation_id ?? company?.typeOperationId,
      typeId === 4 ? '20' : '10',
    );
    const currencyCode = await this.getCodeById(
      'type_currencies',
      requestApi.idcurrency ?? document.currencyId,
      'COP',
    );
    const typeDocCode = await this.getCodeById(
      'type_documents',
      typeId,
      meta.typeCode,
    );

    const supplierNit =
      company?.identificationNumber || document.identificationNumber || '';
    const supplierDv = company?.dv || '';
    const supplierName =
      company?.usuarioDian || company?.mailFromName || 'EMPRESA EMISORA';
    const supplierOrg = await this.getCodeById(
      'type_organizations',
      company?.typeOrganizationId,
      '1',
    );
    const supplierDocIdCode = await this.getCodeById(
      'type_document_identifications',
      company?.typeDocumentIdentificationId,
      '31',
    );
    const supplierLiability = await this.getCodeById(
      'type_liabilities',
      company?.typeLiabilityId,
      'R-99-PN',
    );
    const supplierMuni = await this.getMunicipalityInfo(company?.municipalityId);

    const customerNit = String(
      customer.identification_number || document.customer || '222222222222',
    );
    const customerDv = customer.dv != null ? String(customer.dv) : '';
    const customerName = String(customer.name || 'CONSUMIDOR FINAL');
    const customerOrg = await this.getCodeById(
      'type_organizations',
      customer.type_organization_id,
      '2',
    );
    const customerDocIdCode = await this.getCodeById(
      'type_document_identifications',
      customer.type_document_identification_id,
      '13',
    );
    const customerLiability = await this.getCodeById(
      'type_liabilities',
      customer.type_liability_id,
      'R-99-PN',
    );
    const customerMuni = await this.getMunicipalityInfo(customer.municipality_id);

    const lines = this.extractLines(requestApi, typeId);
    const taxTotals: any[] = Array.isArray(requestApi.tax_totals)
      ? requestApi.tax_totals
      : [];
    const withholdingTotals: any[] = Array.isArray(
      requestApi.with_holding_tax_total,
    )
      ? requestApi.with_holding_tax_total
      : [];
    const allowanceCharges: any[] = Array.isArray(requestApi.allowance_charges)
      ? requestApi.allowance_charges
      : [];
    const paymentForms = this.normalizePaymentForms(requestApi.payment_form);

    const monetary =
      this.parseJsonObject(requestApi.legal_monetary_totals) ||
      this.parseJsonObject(requestApi.requested_monetary_totals);
    const lineExtAmount = this.formatAmount(
      monetary.line_extension_amount ?? document.subtotal ?? 0,
    );
    const taxExclAmount = this.formatAmount(
      monetary.tax_exclusive_amount ?? document.subtotal ?? 0,
    );
    const taxInclAmount = this.formatAmount(
      monetary.tax_inclusive_amount ?? document.total ?? 0,
    );
    const allowanceTotal = this.formatAmount(
      monetary.allowance_total_amount ?? document.totalDiscount ?? 0,
    );
    const chargeTotal = this.formatAmount(monetary.charge_total_amount ?? 0);
    const prepaidTotal = this.formatAmount(monetary.prepaid_amount ?? 0);
    const payableAmount = this.formatAmount(
      monetary.payable_amount ?? document.total ?? 0,
    );

    const dueDate =
      paymentForms[0]?.payment_due_date ||
      issueDate;

    const paymentMeansXml = await this.buildPaymentMeansXml(
      paymentForms,
      dueDate,
    );
    const allowanceXml = this.buildAllowanceChargesXml(
      allowanceCharges,
      currencyCode,
    );
    const taxTotalXml = await this.buildGroupedTaxTotalsXml(
      taxTotals,
      currencyCode,
    );
    const withholdingXml = await this.buildGroupedTaxTotalsXml(
      withholdingTotals,
      currencyCode,
      'cac:WithholdingTaxTotal',
    );
    const linesXml = await this.buildLinesXml(lines, meta, currencyCode);

    const invoiceControlXml = resolution
      ? [
          '<sts:InvoiceControl>',
          `<sts:InvoiceAuthorization>${this.escapeXml(resolution.resolution)}</sts:InvoiceAuthorization>`,
          '<sts:AuthorizationPeriod>',
          `<cbc:StartDate>${this.escapeXml(resolution.dateFrom)}</cbc:StartDate>`,
          `<cbc:EndDate>${this.escapeXml(resolution.dateTo)}</cbc:EndDate>`,
          '</sts:AuthorizationPeriod>',
          '<sts:AuthorizedInvoices>',
          `<sts:Prefix>${this.escapeXml(resolution.prefix)}</sts:Prefix>`,
          `<sts:From>${this.escapeXml(resolution.from)}</sts:From>`,
          `<sts:To>${this.escapeXml(resolution.to)}</sts:To>`,
          '</sts:AuthorizedInvoices>',
          '</sts:InvoiceControl>',
        ].join('')
      : '';

    const billingRef = this.parseJsonObject(requestApi.billing_reference);
    const discrepancyXml =
      meta.rootTag !== 'Invoice' &&
      (requestApi.discrepancyresponsecode ||
        requestApi.discrepancyresponsedescription)
        ? [
            '<cac:DiscrepancyResponse>',
            `<cbc:ReferenceID>${this.escapeXml(String(billingRef.number || parentDocId))}</cbc:ReferenceID>`,
            `<cbc:ResponseCode>${this.escapeXml(String(requestApi.discrepancyresponsecode || '1'))}</cbc:ResponseCode>`,
            requestApi.discrepancyresponsedescription
              ? `<cbc:Description>${this.escapeXml(String(requestApi.discrepancyresponsedescription))}</cbc:Description>`
              : '',
            '</cac:DiscrepancyResponse>',
          ].join('')
        : '';

    const billingRefXml =
      meta.rootTag !== 'Invoice' && billingRef.number
        ? [
            '<cac:BillingReference>',
            '<cac:InvoiceDocumentReference>',
            `<cbc:ID>${this.escapeXml(String(billingRef.number))}</cbc:ID>`,
            `<cbc:UUID schemeName="CUFE-SHA384">${this.escapeXml(String(billingRef.uuid || ''))}</cbc:UUID>`,
            billingRef.issue_date
              ? `<cbc:IssueDate>${this.escapeXml(String(billingRef.issue_date))}</cbc:IssueDate>`
              : '',
            '</cac:InvoiceDocumentReference>',
            '</cac:BillingReference>',
          ].join('')
        : '';

    const rootNS = this.getRootNamespaces(meta.rootTag);
    const typeCodeElement =
      meta.rootTag === 'Invoice'
        ? `<cbc:InvoiceTypeCode>${this.escapeXml(typeDocCode)}</cbc:InvoiceTypeCode>`
        : meta.rootTag === 'CreditNote'
          ? `<cbc:CreditNoteTypeCode>${this.escapeXml(typeDocCode)}</cbc:CreditNoteTypeCode>`
          : '';
    const dueDateElement =
      meta.rootTag === 'Invoice'
        ? `<cbc:DueDate>${this.escapeXml(dueDate)}</cbc:DueDate>`
        : '';

    const notesXml = requestApi.notes
      ? `<cbc:Note>${this.escapeXml(String(requestApi.notes))}</cbc:Note>`
      : '';

    return [
      '<?xml version="1.0" encoding="utf-8"?>',
      `<${meta.rootTag} ${rootNS}>`,
      '<ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent><sts:DianExtensions>',
      invoiceControlXml,
      '<sts:InvoiceSource><cbc:IdentificationCode listAgencyID="6" listAgencyName="United Nations Economic Commission for Europe" listSchemeURI="urn:oasis:names:specification:ubl:codelist:gc:CountryIdentificationCode-2.1">CO</cbc:IdentificationCode></sts:InvoiceSource>',
      `<sts:SoftwareProvider><sts:ProviderID schemeAgencyID="195" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)"${this.attrIf('schemeID', supplierDv)} schemeName="${this.escapeXml(supplierDocIdCode)}">${this.escapeXml(supplierNit)}</sts:ProviderID><sts:SoftwareID schemeAgencyID="195" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)">${this.escapeXml(softwareId)}</sts:SoftwareID></sts:SoftwareProvider>`,
      '<sts:AuthorizationProvider><sts:AuthorizationProviderID schemeAgencyID="195" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)" schemeID="4" schemeName="31">800197268</sts:AuthorizationProviderID></sts:AuthorizationProvider>',
      `<sts:QRCode>${this.escapeXml(qrUrl)}</sts:QRCode>`,
      '</sts:DianExtensions></ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>',
      '<cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID>',
      `<cbc:CustomizationID>${this.escapeXml(customizationId)}</cbc:CustomizationID>`,
      `<cbc:ProfileID>${this.escapeXml(meta.profileId)}</cbc:ProfileID>`,
      `<cbc:ProfileExecutionID>${this.escapeXml(environmentId)}</cbc:ProfileExecutionID>`,
      `<cbc:ID>${this.escapeXml(parentDocId)}</cbc:ID>`,
      `<cbc:UUID schemeID="${this.escapeXml(environmentId)}" schemeName="${this.escapeXml(meta.schemeName)}">${this.escapeXml(uuid)}</cbc:UUID>`,
      `<cbc:IssueDate>${this.escapeXml(issueDate)}</cbc:IssueDate>`,
      `<cbc:IssueTime>${this.escapeXml(issueTime)}</cbc:IssueTime>`,
      dueDateElement,
      typeCodeElement,
      notesXml,
      `<cbc:DocumentCurrencyCode>${this.escapeXml(currencyCode)}</cbc:DocumentCurrencyCode>`,
      `<cbc:LineCountNumeric>${lines.length || 1}</cbc:LineCountNumeric>`,
      discrepancyXml,
      billingRefXml,
      this.buildPartyXml({
        tag: 'cac:AccountingSupplierParty',
        additionalAccountId: supplierOrg,
        nit: supplierNit,
        dv: supplierDv,
        docIdCode: supplierDocIdCode,
        name: supplierName,
        taxLevelCode: supplierLiability,
        address: company?.address || 'SIN DIRECCION',
        postalZone: '0',
        phone: company?.phone || '0000000',
        email: company?.userEmail || company?.mailFromAddress || '',
        merchantRegistration: company?.merchantRegistration || '00000-0',
        prefix: document.prefix || '',
        municipality: supplierMuni,
      }),
      this.buildPartyXml({
        tag: 'cac:AccountingCustomerParty',
        additionalAccountId: customerOrg,
        nit: customerNit,
        dv: customerDv,
        docIdCode: customerDocIdCode,
        name: customerName,
        taxLevelCode: customerLiability,
        address: String(customer.address || 'SIN DIRECCION'),
        postalZone: String(customer.postal_zone_code || '0'),
        phone: String(customer.phone || '0000000'),
        email: String(customer.email || ''),
        merchantRegistration: String(customer.merchant_registration || ''),
        prefix: '',
        municipality: customerMuni,
      }),
      paymentMeansXml,
      allowanceXml,
      taxTotalXml,
      withholdingXml,
      `<${meta.totalTag}>`,
      `<cbc:LineExtensionAmount currencyID="${this.escapeXml(currencyCode)}">${lineExtAmount}</cbc:LineExtensionAmount>`,
      `<cbc:TaxExclusiveAmount currencyID="${this.escapeXml(currencyCode)}">${taxExclAmount}</cbc:TaxExclusiveAmount>`,
      `<cbc:TaxInclusiveAmount currencyID="${this.escapeXml(currencyCode)}">${taxInclAmount}</cbc:TaxInclusiveAmount>`,
      `<cbc:AllowanceTotalAmount currencyID="${this.escapeXml(currencyCode)}">${allowanceTotal}</cbc:AllowanceTotalAmount>`,
      `<cbc:ChargeTotalAmount currencyID="${this.escapeXml(currencyCode)}">${chargeTotal}</cbc:ChargeTotalAmount>`,
      `<cbc:PrepaidAmount currencyID="${this.escapeXml(currencyCode)}">${prepaidTotal}</cbc:PrepaidAmount>`,
      `<cbc:PayableAmount currencyID="${this.escapeXml(currencyCode)}">${payableAmount}</cbc:PayableAmount>`,
      `</${meta.totalTag}>`,
      linesXml,
      `</${meta.rootTag}>`,
    ]
      .filter(Boolean)
      .join('');
  }

  private extractOrBuildApplicationResponse(
    document: Document,
    company: CompanyWithCertificateDto | null,
    rptaXmlContent: string,
    meta: DocumentTypeMeta,
    issueDate: string,
    issueTime: string,
  ): ApplicationResponseData {
    const base64 = this.extractXmlBase64Bytes(
      document.responseDian,
      rptaXmlContent,
    );

    if (base64) {
      try {
        const decoded = Buffer.from(base64, 'base64').toString('utf8').trim();
        if (decoded.includes('<ApplicationResponse')) {
          const valDate =
            this.extractXmlTag(decoded, 'cbc:IssueDate') ||
            this.extractXmlTag(decoded, 'IssueDate') ||
            issueDate;
          const valTime = this.normalizeTime(
            this.extractXmlTag(decoded, 'cbc:IssueTime') ||
              this.extractXmlTag(decoded, 'IssueTime') ||
              issueTime,
          );
          const resultCode =
            this.extractXmlTag(decoded, 'cbc:ResponseCode') ||
            this.extractXmlTag(decoded, 'ResponseCode') ||
            '02';
          return {
            xml: decoded,
            validationDate: valDate,
            validationTime: valTime,
            validationResultCode: resultCode,
          };
        }
      } catch (err) {
        this.logger.warn(
          `No se pudo decodificar XmlBase64Bytes para ${document.prefix}${document.number}: ${err.message}`,
        );
      }
    }

    const parentDocId = `${document.prefix || ''}${document.number || ''}`;
    const uuid = document.cufe || '';
    const companyNit =
      company?.identificationNumber || document.identificationNumber || '';
    const companyName =
      company?.usuarioDian || company?.mailFromName || 'EMPRESA EMISORA';
    const companyDv = company?.dv || '';

    const fallbackAppResponse = [
      '<?xml version="1.0" encoding="utf-8" standalone="no"?>',
      '<ApplicationResponse xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2" xmlns:sts="dian:gov:co:facturaelectronica:Structures-2-1" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2">',
      '  <cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID>',
      '  <cbc:CustomizationID>1</cbc:CustomizationID>',
      '  <cbc:ProfileID>DIAN 2.1</cbc:ProfileID>',
      `  <cbc:ProfileExecutionID>${this.escapeXml(String(company?.typeEnvironmentId || document.ambientId || 1))}</cbc:ProfileExecutionID>`,
      `  <cbc:ID>${this.escapeXml(parentDocId)}</cbc:ID>`,
      `  <cbc:UUID schemeName="${this.escapeXml(meta.schemeName)}">${this.escapeXml(uuid)}</cbc:UUID>`,
      `  <cbc:IssueDate>${this.escapeXml(issueDate)}</cbc:IssueDate>`,
      `  <cbc:IssueTime>${this.escapeXml(issueTime)}</cbc:IssueTime>`,
      '  <cac:SenderParty>',
      '    <cac:PartyTaxScheme>',
      '      <cbc:RegistrationName>Unidad Especial Dirección de Impuestos y Aduanas Nacionales</cbc:RegistrationName>',
      '      <cbc:CompanyID schemeID="4" schemeName="31">800197268</cbc:CompanyID>',
      '      <cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme>',
      '    </cac:PartyTaxScheme>',
      '  </cac:SenderParty>',
      '  <cac:ReceiverParty>',
      '    <cac:PartyTaxScheme>',
      `      <cbc:RegistrationName>${this.escapeXml(companyName)}</cbc:RegistrationName>`,
      `      <cbc:CompanyID${this.attrIf('schemeID', companyDv)} schemeName="31">${this.escapeXml(companyNit)}</cbc:CompanyID>`,
      '      <cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme>',
      '    </cac:PartyTaxScheme>',
      '  </cac:ReceiverParty>',
      '  <cac:DocumentResponse>',
      '    <cac:Response><cbc:ResponseCode>02</cbc:ResponseCode><cbc:Description>Documento validado por la DIAN</cbc:Description></cac:Response>',
      `    <cac:DocumentReference><cbc:ID>${this.escapeXml(parentDocId)}</cbc:ID><cbc:UUID schemeName="${this.escapeXml(meta.schemeName)}">${this.escapeXml(uuid)}</cbc:UUID></cac:DocumentReference>`,
      '  </cac:DocumentResponse>',
      '</ApplicationResponse>',
    ].join('\n');

    return {
      xml: fallbackAppResponse,
      validationDate: issueDate,
      validationTime: issueTime,
      validationResultCode: '02',
    };
  }

  private extractXmlBase64Bytes(
    responseDian: any,
    rptaXmlContent: string,
  ): string | null {
    const parsed = this.parseJsonObject(responseDian);
    const body = parsed?.Envelope?.Body;
    const candidates = [
      body?.SendBillSyncResponse?.SendBillSyncResult?.XmlBase64Bytes,
      body?.GetStatusResponse?.GetStatusResult?.XmlBase64Bytes,
      body?.GetStatusZipResponse?.GetStatusZipResult?.DianResponse
        ?.XmlBase64Bytes,
    ];

    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        return candidate.trim();
      }
    }

    if (rptaXmlContent) {
      const match = rptaXmlContent.match(
        /<XmlBase64Bytes[^>]*>([^<]+)<\/XmlBase64Bytes>/i,
      );
      if (match?.[1]?.trim()) {
        return match[1].trim();
      }
    }

    return null;
  }

  private buildPartyXml(params: {
    tag: 'cac:AccountingSupplierParty' | 'cac:AccountingCustomerParty';
    additionalAccountId: string;
    nit: string;
    dv: string;
    docIdCode: string;
    name: string;
    taxLevelCode: string;
    address: string;
    postalZone: string;
    phone: string;
    email: string;
    merchantRegistration: string;
    prefix: string;
    municipality: MunicipalityInfo;
  }): string {
    const {
      tag,
      additionalAccountId,
      nit,
      dv,
      docIdCode,
      name,
      taxLevelCode,
      address,
      postalZone,
      phone,
      email,
      merchantRegistration,
      prefix,
      municipality,
    } = params;

    const corporateSchemeXml =
      prefix || merchantRegistration
        ? [
            '<cac:CorporateRegistrationScheme>',
            prefix ? `<cbc:ID>${this.escapeXml(prefix)}</cbc:ID>` : '',
            `<cbc:Name>${this.escapeXml(merchantRegistration || name)}</cbc:Name>`,
            '</cac:CorporateRegistrationScheme>',
          ].join('')
        : '';

    const partyIdentificationXml =
      tag === 'cac:AccountingCustomerParty'
        ? `<cac:PartyIdentification><cbc:ID${this.attrIf('schemeID', dv)} schemeName="${this.escapeXml(docIdCode)}" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)" schemeAgencyID="195">${this.escapeXml(nit)}</cbc:ID></cac:PartyIdentification>`
        : '';

    return [
      `<${tag}>`,
      `<cbc:AdditionalAccountID>${this.escapeXml(additionalAccountId)}</cbc:AdditionalAccountID>`,
      '<cac:Party>',
      partyIdentificationXml,
      `<cac:PartyName><cbc:Name>${this.escapeXml(name)}</cbc:Name></cac:PartyName>`,
      '<cac:PhysicalLocation><cac:Address>',
      `<cbc:ID>${this.escapeXml(municipality.code)}</cbc:ID>`,
      `<cbc:CityName>${this.escapeXml(municipality.name)}</cbc:CityName>`,
      `<cbc:PostalZone>${this.escapeXml(postalZone)}</cbc:PostalZone>`,
      `<cbc:CountrySubentity>${this.escapeXml(municipality.departmentName)}</cbc:CountrySubentity>`,
      `<cbc:CountrySubentityCode>${this.escapeXml(municipality.departmentCode)}</cbc:CountrySubentityCode>`,
      `<cac:AddressLine><cbc:Line>${this.escapeXml(address)}</cbc:Line></cac:AddressLine>`,
      '<cac:Country><cbc:IdentificationCode>CO</cbc:IdentificationCode><cbc:Name languageID="es">Colombia</cbc:Name></cac:Country>',
      '</cac:Address></cac:PhysicalLocation>',
      '<cac:PartyTaxScheme>',
      `<cbc:RegistrationName>${this.escapeXml(name)}</cbc:RegistrationName>`,
      `<cbc:CompanyID${this.attrIf('schemeID', dv)} schemeName="${this.escapeXml(docIdCode)}" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)" schemeAgencyID="195">${this.escapeXml(nit)}</cbc:CompanyID>`,
      `<cbc:TaxLevelCode>${this.escapeXml(taxLevelCode)}</cbc:TaxLevelCode>`,
      '<cac:RegistrationAddress>',
      `<cbc:ID>${this.escapeXml(municipality.code)}</cbc:ID>`,
      `<cbc:CityName>${this.escapeXml(municipality.name)}</cbc:CityName>`,
      `<cbc:CountrySubentity>${this.escapeXml(municipality.departmentName)}</cbc:CountrySubentity>`,
      `<cbc:CountrySubentityCode>${this.escapeXml(municipality.departmentCode)}</cbc:CountrySubentityCode>`,
      `<cac:AddressLine><cbc:Line>${this.escapeXml(address)}</cbc:Line></cac:AddressLine>`,
      '<cac:Country><cbc:IdentificationCode>CO</cbc:IdentificationCode><cbc:Name languageID="es">Colombia</cbc:Name></cac:Country>',
      '</cac:RegistrationAddress>',
      '<cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme>',
      '</cac:PartyTaxScheme>',
      '<cac:PartyLegalEntity>',
      `<cbc:RegistrationName>${this.escapeXml(name)}</cbc:RegistrationName>`,
      `<cbc:CompanyID${this.attrIf('schemeID', dv)} schemeName="${this.escapeXml(docIdCode)}" schemeAgencyName="CO, DIAN (Dirección de Impuestos y Aduanas Nacionales)" schemeAgencyID="195">${this.escapeXml(nit)}</cbc:CompanyID>`,
      corporateSchemeXml,
      '</cac:PartyLegalEntity>',
      '<cac:Contact>',
      `<cbc:Telephone>${this.escapeXml(phone)}</cbc:Telephone>`,
      email ? `<cbc:ElectronicMail>${this.escapeXml(email)}</cbc:ElectronicMail>` : '',
      '</cac:Contact>',
      '</cac:Party>',
      `</${tag}>`,
    ].join('');
  }

  private async buildPaymentMeansXml(
    paymentForms: any[],
    defaultDueDate: string,
  ): Promise<string> {
    if (paymentForms.length === 0) {
      return [
        '<cac:PaymentMeans>',
        '<cbc:ID>1</cbc:ID>',
        '<cbc:PaymentMeansCode>10</cbc:PaymentMeansCode>',
        `<cbc:PaymentDueDate>${this.escapeXml(defaultDueDate)}</cbc:PaymentDueDate>`,
        '</cac:PaymentMeans>',
      ].join('');
    }

    const parts: string[] = [];
    for (const pf of paymentForms) {
      const formCode = await this.getCodeById(
        'payment_forms',
        pf.payment_form_id,
        '1',
      );
      const methodCode = await this.getCodeById(
        'payment_methods',
        pf.payment_method_id,
        '10',
      );
      const dueDate = pf.payment_due_date || defaultDueDate;
      parts.push(
        '<cac:PaymentMeans>',
        `<cbc:ID>${this.escapeXml(formCode)}</cbc:ID>`,
        `<cbc:PaymentMeansCode>${this.escapeXml(methodCode)}</cbc:PaymentMeansCode>`,
        `<cbc:PaymentDueDate>${this.escapeXml(String(dueDate))}</cbc:PaymentDueDate>`,
        '</cac:PaymentMeans>',
      );
    }

    return parts.join('');
  }

  private buildAllowanceChargesXml(
    allowanceCharges: any[],
    currencyCode: string,
  ): string {
    return allowanceCharges
      .map((ac, index) => {
        const indicator = Boolean(ac.charge_indicator) ? 'true' : 'false';
        const reason = String(ac.allowance_charge_reason || 'Descuento');
        const amount = this.formatAmount(ac.amount ?? 0);
        const baseAmount = this.formatAmount(ac.base_amount ?? 0);
        const multiplier =
          Number(ac.base_amount) > 0
            ? ((Number(ac.amount || 0) * 100) / Number(ac.base_amount)).toFixed(2)
            : '0.00';

        return [
          '<cac:AllowanceCharge>',
          `<cbc:ID>${index + 1}</cbc:ID>`,
          `<cbc:ChargeIndicator>${indicator}</cbc:ChargeIndicator>`,
          `<cbc:AllowanceChargeReason>${this.escapeXml(reason)}</cbc:AllowanceChargeReason>`,
          `<cbc:MultiplierFactorNumeric>${multiplier}</cbc:MultiplierFactorNumeric>`,
          `<cbc:Amount currencyID="${this.escapeXml(currencyCode)}">${amount}</cbc:Amount>`,
          `<cbc:BaseAmount currencyID="${this.escapeXml(currencyCode)}">${baseAmount}</cbc:BaseAmount>`,
          '</cac:AllowanceCharge>',
        ].join('');
      })
      .join('');
  }

  private async buildGroupedTaxTotalsXml(
    taxes: any[],
    currencyCode: string,
    tagName: 'cac:TaxTotal' | 'cac:WithholdingTaxTotal' = 'cac:TaxTotal',
  ): Promise<string> {
    if (!Array.isArray(taxes) || taxes.length === 0) {
      return '';
    }

    const grouped = new Map<string, any[]>();
    for (const tax of taxes) {
      const key = String(tax.tax_id ?? '1');
      if (!grouped.has(key)) {
        grouped.set(key, []);
      }
      grouped.get(key)!.push(tax);
    }

    const blocks: string[] = [];
    for (const [taxId, items] of grouped.entries()) {
      const taxInfo = await this.getTaxInfo(taxId);
      const totalTaxAmount = items.reduce(
        (sum, item) => sum + Number(item.tax_amount ?? 0),
        0,
      );

      const subtotalsXml: string[] = [];
      for (const item of items) {
        const taxable = this.formatAmount(item.taxable_amount ?? 0);
        const amount = this.formatAmount(item.tax_amount ?? 0);
        const percent = this.formatAmount(item.percent ?? 0);

        subtotalsXml.push(
          '<cac:TaxSubtotal>',
          `<cbc:TaxableAmount currencyID="${this.escapeXml(currencyCode)}">${taxable}</cbc:TaxableAmount>`,
          `<cbc:TaxAmount currencyID="${this.escapeXml(currencyCode)}">${amount}</cbc:TaxAmount>`,
          '<cac:TaxCategory>',
          `<cbc:Percent>${percent}</cbc:Percent>`,
          '<cac:TaxScheme>',
          `<cbc:ID>${this.escapeXml(taxInfo.code)}</cbc:ID>`,
          `<cbc:Name>${this.escapeXml(taxInfo.name)}</cbc:Name>`,
          '</cac:TaxScheme>',
          '</cac:TaxCategory>',
          '</cac:TaxSubtotal>',
        );
      }

      blocks.push(
        `<${tagName}>`,
        `<cbc:TaxAmount currencyID="${this.escapeXml(currencyCode)}">${this.formatAmount(totalTaxAmount)}</cbc:TaxAmount>`,
        ...subtotalsXml,
        `</${tagName}>`,
      );
    }

    return blocks.join('');
  }

  private async buildLinesXml(
    lines: any[],
    meta: DocumentTypeMeta,
    currencyCode: string,
  ): Promise<string> {
    const blocks: string[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const unitCode = await this.getCodeById(
        'unit_measures',
        line.unit_measure_id,
        '94',
      );
      const itemTypeCode = await this.getCodeById(
        'type_item_identifications',
        line.type_item_identification_id,
        '999',
      );
      const quantity = this.formatAmount(line.invoiced_quantity ?? 1);
      const baseQty = this.formatAmount(line.base_quantity ?? 1);
      const lineExt = this.formatAmount(line.line_extension_amount ?? 0);
      const priceAmount = this.formatAmount(line.price_amount ?? 0);
      const description = String(line.description || 'ITEM');
      const code = String(line.code || `ITEM-${i + 1}`);
      const freeOfCharge = Boolean(line.free_of_charge_indicator)
        ? 'true'
        : 'false';

      const lineTaxes = Array.isArray(line.tax_totals) ? line.tax_totals : [];
      const lineTaxXml = await this.buildGroupedTaxTotalsXml(
        lineTaxes,
        currencyCode,
      );
      const lineWithholdings = Array.isArray(line.with_holding_tax_total)
        ? line.with_holding_tax_total
        : [];
      const lineWithholdingXml = await this.buildGroupedTaxTotalsXml(
        lineWithholdings,
        currencyCode,
        'cac:WithholdingTaxTotal',
      );
      const lineAllowances = Array.isArray(line.allowance_charges)
        ? this.buildAllowanceChargesXml(line.allowance_charges, currencyCode)
        : '';

      blocks.push(
        `<${meta.lineTag}>`,
        `<cbc:ID>${i + 1}</cbc:ID>`,
        `<${meta.quantityTag} unitCode="${this.escapeXml(unitCode)}">${quantity}</${meta.quantityTag}>`,
        `<cbc:LineExtensionAmount currencyID="${this.escapeXml(currencyCode)}">${lineExt}</cbc:LineExtensionAmount>`,
        meta.rootTag === 'Invoice'
          ? `<cbc:FreeOfChargeIndicator>${freeOfCharge}</cbc:FreeOfChargeIndicator>`
          : '',
        lineAllowances,
        lineTaxXml,
        lineWithholdingXml,
        '<cac:Item>',
        `<cbc:Description>${this.escapeXml(description)}</cbc:Description>`,
        `<cac:SellersItemIdentification><cbc:ID>${this.escapeXml(code)}</cbc:ID></cac:SellersItemIdentification>`,
        `<cac:StandardItemIdentification><cbc:ID schemeID="${this.escapeXml(itemTypeCode)}">${this.escapeXml(code)}</cbc:ID></cac:StandardItemIdentification>`,
        '</cac:Item>',
        '<cac:Price>',
        `<cbc:PriceAmount currencyID="${this.escapeXml(currencyCode)}">${priceAmount}</cbc:PriceAmount>`,
        `<cbc:BaseQuantity unitCode="${this.escapeXml(unitCode)}">${baseQty}</cbc:BaseQuantity>`,
        '</cac:Price>',
        `</${meta.lineTag}>`,
      );
    }

    return blocks.join('');
  }

  private getDocumentTypeMeta(typeId: number): DocumentTypeMeta {
    switch (typeId) {
      case 4:
        return {
          rootTag: 'CreditNote',
          profileId: 'DIAN 2.1: Nota Crédito de Factura Electrónica de Venta',
          attachedProfileId: 'Factura Electrónica de Venta',
          documentTypeLabel: 'Contenedor de Factura Electrónica',
          schemeName: 'CUDE-SHA384',
          typeCode: '91',
          lineTag: 'cac:CreditNoteLine',
          quantityTag: 'cbc:CreditedQuantity',
          totalTag: 'cac:LegalMonetaryTotal',
        };
      case 5:
        return {
          rootTag: 'DebitNote',
          profileId: 'DIAN 2.1: Nota Débito de Factura Electrónica de Venta',
          attachedProfileId: 'Factura Electrónica de Venta',
          documentTypeLabel: 'Contenedor de Factura Electrónica',
          schemeName: 'CUDE-SHA384',
          typeCode: '92',
          lineTag: 'cac:DebitNoteLine',
          quantityTag: 'cbc:DebitedQuantity',
          totalTag: 'cac:RequestedMonetaryTotal',
        };
      case 11:
        return {
          rootTag: 'Invoice',
          profileId:
            'DIAN 2.1: documento soporte en adquisiciones efectuadas a no obligados a facturar.',
          attachedProfileId:
            'Documento Soporte en Adquisiciones Efectuadas a No Obligados a Facturar',
          documentTypeLabel: 'Contenedor de Documento Soporte',
          schemeName: 'CUDS-SHA384',
          typeCode: '05',
          lineTag: 'cac:InvoiceLine',
          quantityTag: 'cbc:InvoicedQuantity',
          totalTag: 'cac:LegalMonetaryTotal',
        };
      case 13:
        return {
          rootTag: 'CreditNote',
          profileId:
            'DIAN 2.1: Nota de ajuste al documento soporte en adquisiciones efectuadas a sujetos no obligados a expedir factura o documento equivalente',
          attachedProfileId: 'Nota de Ajuste al Documento Soporte',
          documentTypeLabel: 'Contenedor de Documento Soporte',
          schemeName: 'CUDS-SHA384',
          typeCode: '95',
          lineTag: 'cac:CreditNoteLine',
          quantityTag: 'cbc:CreditedQuantity',
          totalTag: 'cac:LegalMonetaryTotal',
        };
      default:
        return {
          rootTag: 'Invoice',
          profileId: 'DIAN 2.1: Factura Electrónica de Venta',
          attachedProfileId: 'Factura Electrónica de Venta',
          documentTypeLabel: 'Contenedor de Factura Electrónica',
          schemeName: 'CUFE-SHA384',
          typeCode: typeId === 2 ? '02' : typeId === 3 ? '03' : '01',
          lineTag: 'cac:InvoiceLine',
          quantityTag: 'cbc:InvoicedQuantity',
          totalTag: 'cac:LegalMonetaryTotal',
        };
    }
  }

  private getRootNamespaces(
    rootTag: 'Invoice' | 'CreditNote' | 'DebitNote',
  ): string {
    const schemaByRoot = {
      Invoice:
        'xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xsi:schemaLocation="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2 http://docs.oasis-open.org/ubl/os-UBL-2.1/xsd/maindoc/UBL-Invoice-2.1.xsd"',
      CreditNote:
        'xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2" xsi:schemaLocation="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2 http://docs.oasis-open.org/ubl/os-UBL-2.1/xsd/maindoc/UBL-CreditNote-2.1.xsd"',
      DebitNote:
        'xmlns="urn:oasis:names:specification:ubl:schema:xsd:DebitNote-2" xsi:schemaLocation="urn:oasis:names:specification:ubl:schema:xsd:DebitNote-2 http://docs.oasis-open.org/ubl/os-UBL-2.1/xsd/maindoc/UBL-DebitNote-2.1.xsd"',
    };

    return `${schemaByRoot[rootTag]} xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2" xmlns:sts="dian:gov:co:facturaelectronica:Structures-2-1" xmlns:xades="http://uri.etsi.org/01903/v1.3.2#" xmlns:xades141="http://uri.etsi.org/01903/v1.4.1#" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"`;
  }

  private extractLines(requestApi: Record<string, any>, typeId: number): any[] {
    if (typeId === 4 && Array.isArray(requestApi.credit_note_lines)) {
      return requestApi.credit_note_lines;
    }
    if (typeId === 5 && Array.isArray(requestApi.debit_note_lines)) {
      return requestApi.debit_note_lines;
    }
    if (Array.isArray(requestApi.invoice_lines)) {
      return requestApi.invoice_lines;
    }
    return [];
  }

  private normalizePaymentForms(paymentForm: unknown): any[] {
    if (Array.isArray(paymentForm)) {
      return paymentForm;
    }
    if (paymentForm && typeof paymentForm === 'object') {
      return [paymentForm];
    }
    return [];
  }

  private async getCodeById(
    tableName: string,
    id: unknown,
    fallback: string,
  ): Promise<string> {
    if (id === null || id === undefined || id === '') {
      return fallback;
    }
    try {
      const rows = await this.dataSource.query(
        'SELECT `code` FROM ?? WHERE `id` = ? LIMIT 1',
        [tableName, id],
      );
      const code = rows?.[0]?.code;
      return code != null && String(code).trim() !== ''
        ? String(code).trim()
        : fallback;
    } catch {
      return fallback;
    }
  }

  private async getTaxInfo(taxId: unknown): Promise<TaxInfo> {
    const fallback: TaxInfo = { code: '01', name: 'IVA' };
    if (taxId === null || taxId === undefined || taxId === '') {
      return fallback;
    }
    try {
      const rows = await this.dataSource.query(
        'SELECT `code`, `name` FROM `taxes` WHERE `id` = ? LIMIT 1',
        [taxId],
      );
      if (rows?.[0]?.code) {
        return {
          code: String(rows[0].code).trim(),
          name: String(rows[0].name || 'IVA').trim(),
        };
      }
    } catch {
      // Ignorar si falla la consulta y devolver valor por defecto
    }
    return fallback;
  }

  private async getMunicipalityInfo(
    municipalityId: unknown,
  ): Promise<MunicipalityInfo> {
    const fallback: MunicipalityInfo = {
      code: '11001',
      name: 'Bogotá',
      departmentCode: '11',
      departmentName: 'Bogotá D.C.',
    };
    if (!municipalityId) {
      return fallback;
    }
    try {
      const rows = await this.dataSource.query(
        'SELECT m.`code`, m.`name`, d.`code` AS `department_code`, d.`name` AS `department_name` FROM `municipalities` m LEFT JOIN `departments` d ON d.`id` = m.`department_id` WHERE m.`id` = ? LIMIT 1',
        [municipalityId],
      );
      if (rows?.[0]) {
        return {
          code: String(rows[0].code || fallback.code).trim(),
          name: String(rows[0].name || fallback.name).trim(),
          departmentCode: String(
            rows[0].department_code || fallback.departmentCode,
          ).trim(),
          departmentName: String(
            rows[0].department_name || fallback.departmentName,
          ).trim(),
        };
      }
    } catch {
      // Usar respaldo si falla consulta
    }
    return fallback;
  }

  private async findResolution(
    companyId: number | undefined,
    typeDocumentId: number,
    resolutionNumber?: string,
    prefix?: string,
  ): Promise<ResolutionInfo | null> {
    if (!companyId) {
      return null;
    }
    try {
      let rows: any[] = [];
      if (resolutionNumber && prefix) {
        rows = await this.dataSource.query(
          'SELECT `resolution`, `prefix`, `from`, `to`, `date_from`, `date_to` FROM `resolutions` WHERE `company_id` = ? AND `type_document_id` = ? AND `resolution` = ? AND `prefix` = ? LIMIT 1',
          [companyId, typeDocumentId, resolutionNumber, prefix],
        );
      }
      if (rows.length === 0 && prefix) {
        rows = await this.dataSource.query(
          'SELECT `resolution`, `prefix`, `from`, `to`, `date_from`, `date_to` FROM `resolutions` WHERE `company_id` = ? AND `type_document_id` = ? AND `prefix` = ? ORDER BY `id` DESC LIMIT 1',
          [companyId, typeDocumentId, prefix],
        );
      }
      if (rows.length === 0) {
        rows = await this.dataSource.query(
          'SELECT `resolution`, `prefix`, `from`, `to`, `date_from`, `date_to` FROM `resolutions` WHERE `company_id` = ? AND `type_document_id` = ? ORDER BY `id` DESC LIMIT 1',
          [companyId, typeDocumentId],
        );
      }

      const row = rows?.[0];
      if (!row || !row.resolution) {
        return null;
      }

      return {
        resolution: String(row.resolution),
        prefix: String(row.prefix || prefix || ''),
        from: String(row.from ?? '1'),
        to: String(row.to ?? '999999999'),
        dateFrom: this.extractDate(row.date_from),
        dateTo: this.extractDate(row.date_to),
      };
    } catch {
      return null;
    }
  }

  private async findSoftwareIdentifier(
    companyId: number | undefined,
    typeDocumentId: number,
  ): Promise<string> {
    if (!companyId) {
      return '';
    }
    try {
      const rows = await this.dataSource.query(
        'SELECT `identifier`, `identifier_eqdocs` FROM `software` WHERE `company_id` = ? LIMIT 1',
        [companyId],
      );
      if (rows?.[0]) {
        if (typeDocumentId === 11 || typeDocumentId === 13) {
          return String(rows[0].identifier_eqdocs || rows[0].identifier || '');
        }
        return String(rows[0].identifier || '');
      }
    } catch {
      // Ignorar si no existe fila en software
    }
    return '';
  }

  private parseJsonObject(value: unknown): Record<string, any> {
    if (!value) {
      return {};
    }
    if (typeof value === 'object') {
      return value as Record<string, any>;
    }
    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    }
    return {};
  }

  private extractXmlTag(xml: string, tagName: string): string | null {
    const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = xml.match(new RegExp(`<${escaped}[^>]*>([^<]+)</${escaped}>`, 'i'));
    return match?.[1]?.trim() || null;
  }

  private extractDate(raw?: unknown, fallbackDate?: Date): string {
    if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw.trim())) {
      return raw.trim().substring(0, 10);
    }
    if (raw instanceof Date && !isNaN(raw.getTime())) {
      return raw.toISOString().substring(0, 10);
    }
    if (fallbackDate) {
      const d = new Date(fallbackDate);
      if (!isNaN(d.getTime())) {
        return d.toISOString().substring(0, 10);
      }
    }
    return new Date().toISOString().substring(0, 10);
  }

  private normalizeTime(raw?: unknown, fallbackDate?: Date): string {
    if (typeof raw === 'string' && raw.trim()) {
      const trimmed = raw.trim();
      if (/^\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(trimmed)) {
        return trimmed;
      }
      if (/^\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
        return `${trimmed}-05:00`;
      }
      if (trimmed.length >= 8) {
        return `${trimmed.substring(0, 8)}-05:00`;
      }
    }
    if (fallbackDate) {
      const d = new Date(fallbackDate);
      if (!isNaN(d.getTime())) {
        return `${d.toISOString().substring(11, 19)}-05:00`;
      }
    }
    return '00:00:00-05:00';
  }

  private formatAmount(value: unknown): string {
    const num = Number(value);
    return Number.isFinite(num) ? num.toFixed(2) : '0.00';
  }

  private attrIf(name: string, value: string): string {
    return value ? ` ${name}="${this.escapeXml(value)}"` : '';
  }

  private safeCdata(content: string): string {
    return content.replace(/\]\]>/g, ']]]]><![CDATA[>');
  }

  private escapeXml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }
}
