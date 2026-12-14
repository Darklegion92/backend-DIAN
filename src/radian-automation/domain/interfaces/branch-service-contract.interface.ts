import { MismatchField } from '../enums/radian-automation.enums';

export interface TaxesBreakdown {
  ica: number;
  ic: number;
  inc: number;
  timbre: number;
  incBolsas: number;
  inCarbono: number;
  inCombustibles: number;
  icDatos: number;
  icl: number;
  inpp: number;
  ibua: number;
  icui: number;
}

export interface RetentionsBreakdown {
  reteIva: number;
  reteRenta: number;
  reteIca: number;
}

export interface BranchCredentialsPayload {
  username?: string;
  password?: string;
  token?: string;
  apiKey?: string;
  headerName?: string;
  tunnelToken?: string;
}

export interface MaskedBranchCredentials {
  username?: string;
  hasPassword: boolean;
  hasToken: boolean;
  hasApiKey: boolean;
  hasTunnelToken?: boolean;
  headerName?: string;
}

export interface BranchHealthResponse {
  success: boolean;
  status: string;
  branchCode?: string;
  branchName?: string;
}

export interface BranchDocumentItem {
  externalId?: string;
  prefix?: string | null;
  number?: string | null;
  fullNumber?: string | null;
  supplierDocument: string;
  supplierName?: string | null;
  issueDate?: string | null;
  subtotal?: number | null;
  taxAmount: number;
  otherTaxesAmount?: number;
  taxesBreakdown?: Partial<TaxesBreakdown> | null;
  retentionsBreakdown?: Partial<RetentionsBreakdown> | null;
  totalAmount: number;
  paymentForm?: string | null;
  cufe?: string | null;
}

export interface BranchDocumentsResponse {
  success: boolean;
  branchCode?: string;
  branchName?: string;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  data: BranchDocumentItem[];
}

export interface BranchQueryParams {
  companyNit: string;
  companyCode?: string | null;
  dateFrom: string;
  dateTo: string;
}

export interface ParsedDianExcelRow {
  excelRowNumber: number;
  documentType: string;
  isInvoice: boolean;
  group: string;
  isReceived: boolean;
  cufe: string;
  prefix: string;
  folio: string;
  documentNumber: string;
  normalizedNumber: string;
  paymentForm: string;
  isCredit: boolean;
  issueDate: string | null;
  receptionDate: string | null;
  supplierDocument: string;
  supplierName: string;
  receiverDocument: string;
  receiverName: string;
  ivaAmount: number;
  otherTaxesAmount: number;
  taxesBreakdown: TaxesBreakdown;
  retentionsBreakdown: RetentionsBreakdown;
  totalAmount: number;
  dianStatus: string;
  missingFields: MismatchField[];
}

export interface ExcelParseResult {
  rows: ParsedDianExcelRow[];
  totalRows: number;
}

export interface BranchSyncResult {
  branchId: number;
  branchName: string;
  branchCode: string | null;
  companyCode?: string | null;
  success: boolean;
  documentsCount: number;
  errorMessage?: string;
  durationMs: number;
}

export interface RadianUserSnapshot {
  id: string;
  name: string;
  email: string;
  document_person_responsible: string;
  first_name_person_responsible: string;
  last_name_person_responsible: string;
  organization_department_person_responsible: string;
  job_title_person_responsible: string;
}
