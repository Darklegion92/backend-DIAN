import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';
import {
  TaxesBreakdown,
  RetentionsBreakdown,
} from '../interfaces/branch-service-contract.interface';

@Entity('branch_documents')
export class BranchDocument {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: number;

  @Column({ name: 'batch_id', type: 'varchar', length: 36 })
  batchId: string;

  @Column({ name: 'company_id', type: 'bigint', unsigned: true })
  companyId: number;

  @Column({ name: 'branch_id', type: 'bigint', unsigned: true })
  branchId: number;

  @Column({ name: 'branch_name', type: 'varchar', length: 150 })
  branchName: string;

  @Column({ name: 'external_id', type: 'varchar', length: 100, nullable: true })
  externalId: string | null;

  @Column({ name: 'prefix', type: 'varchar', length: 30, nullable: true })
  prefix: string | null;

  @Column({ name: 'document_number', type: 'varchar', length: 100 })
  documentNumber: string;

  @Column({ name: 'full_number', type: 'varchar', length: 130 })
  fullNumber: string;

  @Column({ name: 'normalized_number', type: 'varchar', length: 130 })
  normalizedNumber: string;

  @Column({ name: 'supplier_document', type: 'varchar', length: 50 })
  supplierDocument: string;

  @Column({ name: 'supplier_name', type: 'varchar', length: 255, nullable: true })
  supplierName: string | null;

  @Column({ name: 'issue_date', type: 'date', nullable: true })
  issueDate: string | null;

  @Column({ name: 'subtotal_amount', type: 'decimal', precision: 15, scale: 2, nullable: true })
  subtotalAmount: number | null;

  @Column({ name: 'tax_amount', type: 'decimal', precision: 15, scale: 2, default: 0 })
  taxAmount: number;

  @Column({ name: 'other_taxes_amount', type: 'decimal', precision: 15, scale: 2, default: 0 })
  otherTaxesAmount: number;

  @Column({ name: 'taxes_breakdown', type: 'json', nullable: true })
  taxesBreakdown: Partial<TaxesBreakdown> | null;

  @Column({ name: 'retentions_breakdown', type: 'json', nullable: true })
  retentionsBreakdown: Partial<RetentionsBreakdown> | null;

  @Column({ name: 'total_amount', type: 'decimal', precision: 15, scale: 2, default: 0 })
  totalAmount: number;

  @Column({ name: 'payment_form', type: 'varchar', length: 50, nullable: true })
  paymentForm: string | null;

  @Column({ name: 'cufe', type: 'varchar', length: 255, nullable: true })
  cufe: string | null;

  @Column({ name: 'raw_payload', type: 'json', nullable: true })
  rawPayload: any;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt: Date;
}
