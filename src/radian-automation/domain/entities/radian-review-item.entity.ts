import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  MismatchField,
  RadianEventApplyStatus,
  RadianReviewStatus,
  SingleEventStatus,
} from '../enums/radian-automation.enums';
import {
  TaxesBreakdown,
  RetentionsBreakdown,
} from '../interfaces/branch-service-contract.interface';

@Entity('radian_review_items')
export class RadianReviewItem {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: number;

  @Column({ name: 'batch_id', type: 'varchar', length: 36 })
  batchId: string;

  @Column({ name: 'company_id', type: 'bigint', unsigned: true })
  companyId: number;

  @Column({ name: 'excel_row_number', type: 'int' })
  excelRowNumber: number;

  @Column({ name: 'excel_document_type', type: 'varchar', length: 100, nullable: true })
  excelDocumentType: string | null;

  @Column({ name: 'excel_cufe', type: 'varchar', length: 255, nullable: true })
  excelCufe: string | null;

  @Column({ name: 'excel_prefix', type: 'varchar', length: 50, nullable: true })
  excelPrefix: string | null;

  @Column({ name: 'excel_folio', type: 'varchar', length: 100, nullable: true })
  excelFolio: string | null;

  @Column({ name: 'excel_document_number', type: 'varchar', length: 150, nullable: true })
  excelDocumentNumber: string | null;

  @Column({ name: 'excel_normalized_number', type: 'varchar', length: 150, nullable: true })
  excelNormalizedNumber: string | null;

  @Column({ name: 'excel_payment_form', type: 'varchar', length: 50, nullable: true })
  excelPaymentForm: string | null;

  @Column({ name: 'is_credit', type: 'tinyint', width: 1, default: 0 })
  isCredit: boolean;

  @Column({ name: 'excel_issue_date', type: 'date', nullable: true })
  excelIssueDate: string | null;

  @Column({ name: 'excel_reception_date', type: 'datetime', nullable: true })
  excelReceptionDate: Date | null;

  @Column({ name: 'excel_supplier_document', type: 'varchar', length: 50, nullable: true })
  excelSupplierDocument: string | null;

  @Column({ name: 'excel_supplier_name', type: 'varchar', length: 255, nullable: true })
  excelSupplierName: string | null;

  @Column({ name: 'excel_receiver_document', type: 'varchar', length: 50, nullable: true })
  excelReceiverDocument: string | null;

  @Column({ name: 'excel_receiver_name', type: 'varchar', length: 255, nullable: true })
  excelReceiverName: string | null;

  @Column({ name: 'excel_invoice_amount', type: 'decimal', precision: 15, scale: 2, default: 0 })
  excelInvoiceAmount: number;

  @Column({ name: 'excel_tax_amount', type: 'decimal', precision: 15, scale: 2, default: 0 })
  excelTaxAmount: number;

  @Column({ name: 'excel_other_taxes_amount', type: 'decimal', precision: 15, scale: 2, default: 0 })
  excelOtherTaxesAmount: number;

  @Column({ name: 'excel_taxes_breakdown', type: 'json', nullable: true })
  excelTaxesBreakdown: Partial<TaxesBreakdown> | null;

  @Column({ name: 'excel_retentions_breakdown', type: 'json', nullable: true })
  excelRetentionsBreakdown: Partial<RetentionsBreakdown> | null;

  @Column({ name: 'excel_dian_status', type: 'varchar', length: 100, nullable: true })
  excelDianStatus: string | null;

  @Column({ name: 'excel_group', type: 'varchar', length: 50, nullable: true })
  excelGroup: string | null;

  @Column({ name: 'branch_document_id', type: 'bigint', unsigned: true, nullable: true })
  branchDocumentId: number | null;

  @Column({ name: 'branch_id', type: 'bigint', unsigned: true, nullable: true })
  branchId: number | null;

  @Column({ name: 'branch_name', type: 'varchar', length: 150, nullable: true })
  branchName: string | null;

  @Column({ name: 'branch_issue_date', type: 'date', nullable: true })
  branchIssueDate: string | null;

  @Column({ name: 'branch_invoice_amount', type: 'decimal', precision: 15, scale: 2, nullable: true })
  branchInvoiceAmount: number | null;

  @Column({ name: 'branch_tax_amount', type: 'decimal', precision: 15, scale: 2, nullable: true })
  branchTaxAmount: number | null;

  @Column({ name: 'branch_other_taxes_amount', type: 'decimal', precision: 15, scale: 2, nullable: true })
  branchOtherTaxesAmount: number | null;

  @Column({ name: 'branch_taxes_breakdown', type: 'json', nullable: true })
  branchTaxesBreakdown: Partial<TaxesBreakdown> | null;

  @Column({ name: 'amount_difference', type: 'decimal', precision: 15, scale: 2, nullable: true })
  amountDifference: number | null;

  @Column({ name: 'tax_difference', type: 'decimal', precision: 15, scale: 2, nullable: true })
  taxDifference: number | null;

  @Column({ name: 'other_taxes_difference', type: 'decimal', precision: 15, scale: 2, nullable: true })
  otherTaxesDifference: number | null;

  @Column({
    name: 'review_status',
    type: 'enum',
    enum: RadianReviewStatus,
  })
  reviewStatus: RadianReviewStatus;

  @Column({ name: 'mismatch_fields', type: 'json', nullable: true })
  mismatchFields: MismatchField[] | null;

  @Column({ name: 'review_notes', type: 'text', nullable: true })
  reviewNotes: string | null;

  @Column({
    name: 'radian_status',
    type: 'enum',
    enum: RadianEventApplyStatus,
    default: RadianEventApplyStatus.PENDING,
  })
  radianStatus: RadianEventApplyStatus;

  @Column({ name: 'event_030_status', type: 'varchar', length: 30, nullable: true })
  event030Status: SingleEventStatus | string | null;

  @Column({ name: 'event_032_status', type: 'varchar', length: 30, nullable: true })
  event032Status: SingleEventStatus | string | null;

  @Column({ name: 'event_033_status', type: 'varchar', length: 30, nullable: true })
  event033Status: SingleEventStatus | string | null;

  @Column({ name: 'radian_response_log', type: 'json', nullable: true })
  radianResponseLog: any;

  @Column({ name: 'radian_error_message', type: 'text', nullable: true })
  radianErrorMessage: string | null;

  @Column({ name: 'processed_at', type: 'datetime', nullable: true })
  processedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt: Date;
}
