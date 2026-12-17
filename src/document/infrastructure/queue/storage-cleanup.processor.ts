import { InjectQueue, Process, Processor } from '@nestjs/bull';
import { Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bull';
import {
  ApidianStorageCleanupService,
  CleanupRunReport,
} from '../services/apidian-storage-cleanup.service';

export const STORAGE_CLEANUP_QUEUE = 'storage_cleanup_queue';
export const STORAGE_CLEANUP_JOB = 'cleanup_apidian_storage';

/**
 * Procesador Bull que programa y ejecuta diariamente la limpieza de archivos
 * temporales/generados por APIDIAN (xml, zip, pdf).
 */
@Processor(STORAGE_CLEANUP_QUEUE)
export class StorageCleanupProcessor implements OnModuleInit {
  private readonly logger = new Logger(StorageCleanupProcessor.name);

  constructor(
    @InjectQueue(STORAGE_CLEANUP_QUEUE)
    private readonly cleanupQueue: Queue,
    private readonly cleanupService: ApidianStorageCleanupService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.syncRepeatableJob();
    } catch (error: any) {
      this.logger.error(
        `No se pudo sincronizar la tarea diaria de limpieza APIDIAN en Redis: ${error?.message || error}`,
        error?.stack,
      );
    }
  }

  async syncRepeatableJob(): Promise<void> {
    const existingJobs = await this.cleanupQueue.getRepeatableJobs();
    const cleanupRepeatables = existingJobs.filter(
      (job) => job.name === STORAGE_CLEANUP_JOB,
    );

    if (!this.cleanupService.isEnabled()) {
      for (const job of cleanupRepeatables) {
        await this.cleanupQueue.removeRepeatableByKey(job.key);
      }
      this.logger.log(
        'Tarea diaria de limpieza APIDIAN deshabilitada (APIDIAN_CLEANUP_ENABLED=false)',
      );
      return;
    }

    const cron = this.cleanupService.getCronExpression();
    const tz = this.cleanupService.getTimeZone();

    let alreadyConfigured = false;
    for (const job of cleanupRepeatables) {
      if (job.cron === cron && job.tz === tz && !alreadyConfigured) {
        alreadyConfigured = true;
        continue;
      }
      await this.cleanupQueue.removeRepeatableByKey(job.key);
    }

    if (!alreadyConfigured) {
      await this.cleanupQueue.add(
        STORAGE_CLEANUP_JOB,
        {},
        {
          repeat: { cron, tz },
          removeOnComplete: 10,
          removeOnFail: 20,
        },
      );
    }

    this.logger.log(
      `Tarea diaria de limpieza APIDIAN programada: cron="${cron}", tz="${tz}", retención=${this.cleanupService.getDefaultRetentionDays()}d, dryRun=${this.cleanupService.getDefaultDryRun()}`,
    );
  }

  @Process(STORAGE_CLEANUP_JOB)
  async handleCleanup(job: Job): Promise<CleanupRunReport> {
    this.logger.log(
      `Ejecutando limpieza programada de almacenamiento APIDIAN (Job ID: ${job.id})`,
    );
    try {
      return await this.cleanupService.runCleanup();
    } catch (error: any) {
      this.logger.error(
        `Error en limpieza programada de almacenamiento APIDIAN (Job ID: ${job.id}): ${error?.message || error}`,
        error?.stack,
      );
      throw error;
    }
  }
}
