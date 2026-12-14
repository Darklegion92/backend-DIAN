import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { RadianAutomationOrchestratorService } from '../../application/services/radian-automation-orchestrator.service';
import {
  ParsedDianExcelRow,
  RadianUserSnapshot,
} from '../../domain/interfaces/branch-service-contract.interface';

export interface ProcessRadianBatchJobData {
  batchId: string;
  rows: ParsedDianExcelRow[];
  userSnapshot: RadianUserSnapshot;
}

@Processor('radian_automation_queue')
export class RadianAutomationProcessor {
  private readonly logger = new Logger(RadianAutomationProcessor.name);

  constructor(
    private readonly orchestratorService: RadianAutomationOrchestratorService,
  ) {}

  @Process('process_radian_batch')
  async handleProcessBatch(job: Job<ProcessRadianBatchJobData>) {
    const { batchId, rows, userSnapshot } = job.data;
    this.logger.log(`Iniciando ejecución asíncrona de lote RADIAN ${batchId} (Job ${job.id})`);
    await this.orchestratorService.processBatch(batchId, rows, userSnapshot);
    this.logger.log(`Finalizó ejecución de lote RADIAN ${batchId} (Job ${job.id})`);
  }
}
