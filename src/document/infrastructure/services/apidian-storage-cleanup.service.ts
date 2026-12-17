import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { promises as fs } from 'fs';
import * as path from 'path';

export interface CleanupTargetDirectory {
  key: 'xml' | 'zip' | 'public' | 'received';
  path: string;
  allowedExtensions: string[];
}

export interface DirectoryCleanupStats {
  key: string;
  path: string;
  exists: boolean;
  scanned: number;
  deleted: number;
  skipped: number;
  errors: number;
  bytesFreed: number;
}

export interface CleanupRunReport {
  dryRun: boolean;
  retentionDays: number;
  cutoffIso: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  totalScanned: number;
  totalDeleted: number;
  totalSkipped: number;
  totalErrors: number;
  bytesFreed: number;
  directories: DirectoryCleanupStats[];
}

export interface CleanupOptions {
  dryRun?: boolean;
  retentionDays?: number;
  now?: Date;
}

export interface CleanupStatus {
  enabled: boolean;
  isRunning: boolean;
  cron: string;
  timeZone: string;
  retentionDays: number;
  dryRun: boolean;
  targetDirectories: CleanupTargetDirectory[];
  lastRunReport: CleanupRunReport | null;
}

const SENSITIVE_EXTENSIONS = new Set(['.p12', '.pfx', '.pem', '.key', '.crt']);
const DAY_MS = 86_400_000;

/**
 * Servicio encargado de limpiar periódicamente los archivos temporales/generados
 * por APIDIAN (xml, zip y pdf) cuya antigüedad supere el período de retención.
 */
@Injectable()
export class ApidianStorageCleanupService {
  private readonly logger = new Logger(ApidianStorageCleanupService.name);
  private isRunning = false;
  private lastRunReport: CleanupRunReport | null = null;

  constructor(private readonly configService: ConfigService) {}

  isEnabled(): boolean {
    const raw = this.getEnv('APIDIAN_CLEANUP_ENABLED');
    return raw !== 'false';
  }

  getCronExpression(): string {
    return this.getEnv('APIDIAN_CLEANUP_CRON') || '0 3 * * *';
  }

  getTimeZone(): string {
    return this.getEnv('APIDIAN_CLEANUP_TZ') || 'America/Bogota';
  }

  getDefaultRetentionDays(): number {
    const raw = this.getEnv('APIDIAN_CLEANUP_RETENTION_DAYS');
    const parsed = raw ? parseInt(raw, 10) : 7;
    return Number.isFinite(parsed) && parsed >= 1 ? parsed : 7;
  }

  getDefaultDryRun(): boolean {
    return this.getEnv('APIDIAN_CLEANUP_DRY_RUN') === 'true';
  }

  getTargetDirectories(): CleanupTargetDirectory[] {
    const storageAppPath = this.resolveStorageAppPath();

    return [
      {
        key: 'xml',
        path:
          this.getEnv('APIDIAN_CLEANUP_XML_PATH') ||
          path.join(storageAppPath, 'xml'),
        allowedExtensions: ['.xml'],
      },
      {
        key: 'zip',
        path:
          this.getEnv('APIDIAN_CLEANUP_ZIP_PATH') ||
          path.join(storageAppPath, 'zip'),
        allowedExtensions: ['.zip'],
      },
      {
        key: 'public',
        path:
          this.getEnv('APIDIAN_CLEANUP_PUBLIC_PATH') ||
          path.join(storageAppPath, 'public'),
        allowedExtensions: ['.pdf', '.xml', '.zip'],
      },
      {
        key: 'received',
        path:
          this.getEnv('APIDIAN_CLEANUP_RECEIVED_PATH') ||
          path.resolve(storageAppPath, '..', 'received'),
        allowedExtensions: ['.pdf', '.xml', '.zip'],
      },
    ];
  }

  getStatus(): CleanupStatus {
    return {
      enabled: this.isEnabled(),
      isRunning: this.isRunning,
      cron: this.getCronExpression(),
      timeZone: this.getTimeZone(),
      retentionDays: this.getDefaultRetentionDays(),
      dryRun: this.getDefaultDryRun(),
      targetDirectories: this.getTargetDirectories(),
      lastRunReport: this.lastRunReport,
    };
  }

  async runCleanup(options?: CleanupOptions): Promise<CleanupRunReport> {
    if (this.isRunning) {
      throw new Error('Ya existe una limpieza de almacenamiento en ejecución');
    }

    this.isRunning = true;
    const startedDate = new Date();

    try {
      const retentionDays = this.normalizeRetentionDays(options?.retentionDays);
      const dryRun = options?.dryRun ?? this.getDefaultDryRun();
      const now = options?.now ?? startedDate;
      const cutoffMs = now.getTime() - retentionDays * DAY_MS;
      const cutoffIso = new Date(cutoffMs).toISOString();

      const targets = this.getTargetDirectories();
      const directories: DirectoryCleanupStats[] = [];

      for (const target of targets) {
        const stats = await this.cleanTargetDirectory(target, cutoffMs, dryRun);
        directories.push(stats);
      }

      const finishedDate = new Date();
      const report: CleanupRunReport = {
        dryRun,
        retentionDays,
        cutoffIso,
        startedAt: startedDate.toISOString(),
        finishedAt: finishedDate.toISOString(),
        durationMs: finishedDate.getTime() - startedDate.getTime(),
        totalScanned: directories.reduce((sum, d) => sum + d.scanned, 0),
        totalDeleted: directories.reduce((sum, d) => sum + d.deleted, 0),
        totalSkipped: directories.reduce((sum, d) => sum + d.skipped, 0),
        totalErrors: directories.reduce((sum, d) => sum + d.errors, 0),
        bytesFreed: directories.reduce((sum, d) => sum + d.bytesFreed, 0),
        directories,
      };

      this.lastRunReport = report;
      const freedMb = (report.bytesFreed / (1024 * 1024)).toFixed(2);
      this.logger.log(
        `Limpieza APIDIAN finalizada (dryRun=${report.dryRun}, retención=${report.retentionDays}d, corte=${report.cutoffIso}): ` +
          `escaneados=${report.totalScanned}, eliminados=${report.totalDeleted}, omitidos=${report.totalSkipped}, ` +
          `errores=${report.totalErrors}, liberados=${freedMb} MB (${report.durationMs} ms)`,
      );

      return report;
    } finally {
      this.isRunning = false;
    }
  }

  private async cleanTargetDirectory(
    target: CleanupTargetDirectory,
    cutoffMs: number,
    dryRun: boolean,
  ): Promise<DirectoryCleanupStats> {
    const stats: DirectoryCleanupStats = {
      key: target.key,
      path: target.path,
      exists: false,
      scanned: 0,
      deleted: 0,
      skipped: 0,
      errors: 0,
      bytesFreed: 0,
    };

    try {
      const rootStat = await fs.stat(target.path);
      if (!rootStat.isDirectory()) {
        this.logger.warn(
          `La ruta de limpieza ${target.key} no es un directorio: ${target.path}`,
        );
        return stats;
      }
      stats.exists = true;
    } catch {
      this.logger.warn(
        `Carpeta de limpieza ${target.key} no encontrada o no montada: ${target.path}`,
      );
      return stats;
    }

    const allowedSet = new Set(
      target.allowedExtensions.map((ext) => ext.toLowerCase()),
    );

    await this.walkAndClean(target.path, allowedSet, cutoffMs, dryRun, stats);
    return stats;
  }

  private async walkAndClean(
    currentDir: string,
    allowedExtensions: Set<string>,
    cutoffMs: number,
    dryRun: boolean,
    stats: DirectoryCleanupStats,
  ): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch (error: any) {
      this.logger.error(
        `Error leyendo directorio ${currentDir}: ${error.message}`,
      );
      stats.errors++;
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);

      if (entry.isSymbolicLink()) {
        stats.skipped++;
        continue;
      }

      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === 'certificates') {
          this.logger.warn(`Carpeta protegida omitida: ${fullPath}`);
          continue;
        }
        await this.walkAndClean(
          fullPath,
          allowedExtensions,
          cutoffMs,
          dryRun,
          stats,
        );
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      stats.scanned++;

      if (entry.name.startsWith('.')) {
        stats.skipped++;
        continue;
      }

      const ext = path.extname(entry.name).toLowerCase();
      if (SENSITIVE_EXTENSIONS.has(ext) || !allowedExtensions.has(ext)) {
        stats.skipped++;
        continue;
      }

      await this.processCandidateFile(fullPath, cutoffMs, dryRun, stats);
    }
  }

  private async processCandidateFile(
    fullPath: string,
    cutoffMs: number,
    dryRun: boolean,
    stats: DirectoryCleanupStats,
  ): Promise<void> {
    try {
      const fileStat = await fs.lstat(fullPath);
      if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
        stats.skipped++;
        return;
      }

      if (fileStat.mtimeMs >= cutoffMs) {
        stats.skipped++;
        return;
      }

      if (!dryRun) {
        await fs.unlink(fullPath);
      }

      stats.deleted++;
      stats.bytesFreed += fileStat.size;
    } catch (error: any) {
      if (error?.code === 'ENOENT') {
        stats.skipped++;
        return;
      }
      this.logger.error(
        `Error eliminando archivo ${fullPath}: ${error?.message || error}`,
      );
      stats.errors++;
    }
  }

  private resolveStorageAppPath(): string {
    const explicitAppPath = this.getEnv('APIDIAN_STORAGE_APP_PATH');
    if (explicitAppPath) {
      return path.resolve(explicitAppPath);
    }

    const storagePath = this.getEnv('STORAGE_PATH');
    if (storagePath) {
      const resolved = path.resolve(storagePath);
      if (path.basename(resolved).toLowerCase() === 'public') {
        return path.dirname(resolved);
      }
      return resolved;
    }

    if (this.getEnv('NODE_ENV') === 'development') {
      return path.resolve(process.cwd(), '../apidian/storage/app');
    }

    return '/root/apidian/storage/app';
  }

  private normalizeRetentionDays(retentionDays?: number): number {
    if (retentionDays === undefined) {
      return this.getDefaultRetentionDays();
    }
    if (!Number.isFinite(retentionDays) || retentionDays < 1) {
      throw new Error('retentionDays debe ser un número mayor o igual a 1');
    }
    return Math.floor(retentionDays);
  }

  private getEnv(key: string): string | undefined {
    return this.configService.get<string>(key) ?? process.env[key];
  }
}
