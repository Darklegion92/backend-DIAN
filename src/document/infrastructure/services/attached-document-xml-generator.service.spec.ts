import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AttachedDocumentXmlGeneratorService } from './attached-document-xml-generator.service';
import { Document } from '@/document/domain/entities/document.entity';
import { CompanyWithCertificateDto } from '@/company/presentation/dtos/company-with-certificate.dto';

describe('AttachedDocumentXmlGeneratorService', () => {
  const sampleAppResponse = `<?xml version="1.0" encoding="utf-8" standalone="no"?>
<ApplicationResponse xmlns="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">
  <cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID>
  <cbc:ID>17456734</cbc:ID>
  <cbc:UUID schemeName="CUDE-SHA384">b806c93e75f1be5e718b170f0f3a1c056123c5b8f8ac2a277854ca7b5891cc9199e52a7b9ba7b0953923a4728b3e3122</cbc:UUID>
  <cbc:IssueDate>2026-02-13</cbc:IssueDate>
  <cbc:IssueTime>17:08:54-05:00</cbc:IssueTime>
  <cac:DocumentResponse>
    <cac:Response>
      <cbc:ResponseCode>02</cbc:ResponseCode>
      <cbc:Description>Documento validado por la DIAN</cbc:Description>
    </cac:Response>
  </cac:DocumentResponse>
</ApplicationResponse>`;

  const sampleAppResponseB64 = Buffer.from(sampleAppResponse, 'utf8').toString('base64');

  const createMockDataSource = () => ({
    query: jest.fn(async (sql: string, params: any[]) => {
      if (sql.includes('FROM `resolutions`')) {
        return [
          {
            resolution: '18764100539385',
            prefix: 'FEP',
            from: 10418,
            to: 1000000,
            date_from: '2025-10-24',
            date_to: '2026-10-24',
          },
        ];
      }
      if (sql.includes('FROM `software`')) {
        return [{ identifier: '554fe2c8-593f-4daf-b3d3-1f12a6b4f4e0', identifier_eqdocs: null }];
      }
      if (sql.includes('FROM `municipalities`')) {
        return [
          {
            code: '54001',
            name: 'Cúcuta',
            department_code: '54',
            department_name: 'Norte de Santander',
          },
        ];
      }
      if (sql.includes('FROM `taxes`')) {
        if (String(params[0]) === '5') {
          return [{ code: '05', name: 'ReteIVA' }];
        }
        return [{ code: '01', name: 'IVA' }];
      }
      if (sql.includes('FROM ??')) {
        const [table, id] = params;
        if (table === 'type_liabilities') return [{ code: 'O-48' }];
        if (table === 'type_document_identifications') return [{ code: id === 6 ? '31' : '13' }];
        if (table === 'type_organizations') return [{ code: '1' }];
        if (table === 'type_operations') return [{ code: '10' }];
        if (table === 'type_currencies') return [{ code: 'COP' }];
        if (table === 'type_documents') return [{ code: '01' }];
        if (table === 'payment_forms') return [{ code: '2' }];
        if (table === 'payment_methods') return [{ code: '19' }];
        if (table === 'unit_measures') return [{ code: '70' }];
        if (table === 'type_item_identifications') return [{ code: '999' }];
      }
      return [];
    }),
  });

  const baseCompany: CompanyWithCertificateDto = {
    id: 30,
    identificationNumber: '901317614',
    dv: '2',
    typeDocumentIdentificationId: 6,
    typeOrganizationId: 1,
    languageId: 79,
    taxId: 1,
    typeOperationId: 10,
    typeRegimeId: 1,
    typeLiabilityId: 14,
    municipalityId: 801,
    typeEnvironmentId: 1,
    payrollTypeEnvironmentId: 1,
    eqdocsTypeEnvironmentId: 2,
    address: 'AV 10 14 62 BRR PIZZARREAL',
    phone: '3108862124',
    merchantRegistration: '356540',
    state: true,
    allowSellerLogin: false,
    imapServer: '',
    imapPort: '',
    imapUser: '',
    imapEncryption: '',
    imapPassword: '',
    soltecUserId: '',
    createdAt: new Date('2025-09-12T05:21:51Z'),
    updatedAt: new Date('2026-02-23T10:03:47Z'),
    certificateExpirationDate: new Date('2027-01-01T00:00:00Z'),
    certificateId: 1,
    certificateName: 'cert.p12',
    tokenDian: 'f0a4ac84',
    usuarioDian: 'JM DEL NORTE S.A.S',
    userEmail: 'jmdelnortesas@gmail.com',
    mailHost: 'smtp-relay.brevo.com',
    mailPort: '587',
    mailUsername: 'user',
    mailPassword: 'pwd',
    mailEncryption: 'tls',
    mailFromAddress: 'facturacion@tecnologiaydesarrollo.net',
    mailFromName: 'Facturación Electrónica JM',
  };

  const buildSampleDocument = (): Document =>
    ({
      id: 173946,
      identificationNumber: '901317614',
      stateDocumentId: 1,
      typeDocumentId: 1,
      customer: '900341086',
      prefix: 'FEP',
      number: '11521',
      xml: 'FES-FEP11521.xml',
      cufe: '225331fd2c7f6788b4a3696b873e5f007f0a9520d186fe42603bd020ecfe264f6e19b39110f3671a1078caa43110695f',
      clientId: '900341086',
      client: {
        identification_number: '900341086',
        dv: '0',
        name: 'COMERCIAL NUTRESA S.A.S.',
        phone: '4443707',
        email: 'recepcion_fe@comercialnutresa.com.co',
        merchant_registration: '999999',
        type_document_identification_id: 6,
        type_organization_id: 1,
        municipality_id: 780,
        type_liability_id: 117,
        postal_zone_code: '541017',
        address: 'CLL 17N  5 101 ZONA INDUSTRIAL',
      },
      currencyId: 35,
      dateIssue: new Date('2026-02-13T17:08:54Z'),
      sale: 357000,
      totalDiscount: 0,
      totalTax: 57000,
      subtotal: 300000,
      total: 357000,
      versionUblId: 2,
      ambientId: 1,
      requestApi: {
        number: 11521,
        prefix: 'FEP',
        type_document_id: 1,
        date: '2026-02-13',
        time: '17:03:41',
        resolution_number: '18764100539385',
        notes: 'CORRESPONDIENTE MES DE ENERO/26',
        customer: {
          identification_number: '900341086',
          dv: '0',
          name: 'COMERCIAL NUTRESA S.A.S.',
          phone: '4443707',
          email: 'recepcion_fe@comercialnutresa.com.co',
          merchant_registration: '999999',
          type_document_identification_id: 6,
          type_organization_id: 1,
          municipality_id: 780,
          type_liability_id: 117,
          postal_zone_code: '541017',
          address: 'CLL 17N  5 101 ZONA INDUSTRIAL',
        },
        legal_monetary_totals: {
          line_extension_amount: 300000,
          tax_exclusive_amount: 300000,
          tax_inclusive_amount: 357000,
          payable_amount: 357000,
          allowance_total_amount: 0,
          charge_total_amount: 0,
        },
        invoice_lines: [
          {
            unit_measure_id: 70,
            invoiced_quantity: 1,
            line_extension_amount: 300000,
            tax_totals: [
              {
                tax_id: 1,
                tax_amount: 57000,
                percent: 19,
                taxable_amount: 300000,
                unit_measure_id: 70,
              },
            ],
            description: 'CAJERO VENDEDOR SALSA NAPOLITANA',
            code: '5.101',
            type_item_identification_id: 4,
            price_amount: 300000,
            base_quantity: 1,
            free_of_charge_indicator: false,
          },
        ],
        payment_form: [
          {
            payment_form_id: 2,
            payment_method_id: 19,
            payment_due_date: '2026-03-15',
            duration_measure: 30,
          },
        ],
        tax_totals: [
          {
            tax_id: 1,
            tax_amount: 57000,
            percent: 19,
            taxable_amount: 300000,
            unit_measure_id: 70,
          },
        ],
        with_holding_tax_total: [
          {
            tax_id: 5,
            tax_amount: 8550,
            percent: 15,
            taxable_amount: 57000,
            unit_measure_id: 70,
          },
        ],
      },
      responseDian: {
        Envelope: {
          Body: {
            SendBillSyncResponse: {
              SendBillSyncResult: {
                IsValid: 'true',
                StatusCode: '00',
                XmlBase64Bytes: sampleAppResponseB64,
                XmlFileName: 'fv09013176140002600311610',
              },
            },
          },
        },
      },
    }) as unknown as Document;

  it('genera AttachedDocument UBL 2.1 reconstruyendo Invoice y decodificando ApplicationResponse', async () => {
    const mockDataSource = createMockDataSource();
    const service = new AttachedDocumentXmlGeneratorService(mockDataSource as any);
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'attached-doc-test-'));

    try {
      const doc = buildSampleDocument();
      const xml = await service.generateAttachedDocument({
        document: doc,
        company: baseCompany,
        rptaXmlContent: '<Envelope><XmlFileName>fv09013176140002600311610</XmlFileName></Envelope>',
        basePath: tmpBase,
        rawXmlFileName: 'fv09013176140002600311610',
      });

      expect(xml).toContain('<AttachedDocument xmlns="urn:oasis:names:specification:ubl:schema:xsd:AttachedDocument-2"');
      expect(xml).toContain('<cbc:ParentDocumentID>FEP11521</cbc:ParentDocumentID>');
      expect(xml).toContain('<cbc:RegistrationName>JM DEL NORTE S.A.S</cbc:RegistrationName>');
      expect(xml).toContain('901317614</cbc:CompanyID>');
      expect(xml).toContain('<cbc:RegistrationName>COMERCIAL NUTRESA S.A.S.</cbc:RegistrationName>');
      expect(xml).toContain('900341086</cbc:CompanyID>');
      expect(xml).toContain('<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"');
      expect(xml).toContain('<sts:InvoiceAuthorization>18764100539385</sts:InvoiceAuthorization>');
      expect(xml).toContain('<cbc:Description>CAJERO VENDEDOR SALSA NAPOLITANA</cbc:Description>');
      expect(xml).toContain('<cac:WithholdingTaxTotal>');
      expect(xml).toContain(doc.cufe);
      expect(xml).toContain('https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=' + doc.cufe);
      expect(xml).toContain('<ApplicationResponse ');
      expect(xml).toContain('<cbc:ID>17456734</cbc:ID>');
      expect(xml).toContain('<cbc:ValidationDate>2026-02-13</cbc:ValidationDate>');
      expect(xml).toContain('<cbc:ValidationTime>17:08:54-05:00</cbc:ValidationTime>');
    } finally {
      await fs.rm(tmpBase, { recursive: true, force: true });
    }
  });

  it('embebe el XML firmado existente en disco cuando FES-FEP11521.xml está disponible', async () => {
    const mockDataSource = createMockDataSource();
    const service = new AttachedDocumentXmlGeneratorService(mockDataSource as any);
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'attached-doc-disk-'));

    try {
      const companyDir = path.join(tmpBase, '901317614');
      await fs.mkdir(companyDir, { recursive: true });
      const signedInvoice = '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><cbc:ID>FEP11521</cbc:ID><ds:Signature>FIRMA_REAL</ds:Signature></Invoice>';
      await fs.writeFile(path.join(companyDir, 'FES-FEP11521.xml'), signedInvoice, 'utf8');

      const doc = buildSampleDocument();
      const xml = await service.generateAttachedDocument({
        document: doc,
        company: baseCompany,
        rptaXmlContent: '',
        basePath: tmpBase,
        rawXmlFileName: 'fv09013176140002600311610',
      });

      expect(xml).toContain('<ds:Signature>FIRMA_REAL</ds:Signature>');
      expect(xml).toContain('<ApplicationResponse ');
      expect(xml).not.toContain('CAJERO VENDEDOR SALSA NAPOLITANA');
    } finally {
      await fs.rm(tmpBase, { recursive: true, force: true });
    }
  });
});
