import { ConfigService } from '@nestjs/config';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ApidianStorageCleanupService } from './apidian-storage-cleanup.service';

describe('ApidianStorageCleanupService', () => {
  const now = new Date('2026-12-17T08:00:00.000Z');
  const tenDaysAgo = new Date(now.getTime() - 10 * 86_400_000);
  const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);

  let tmpRoot: string;
  let storageAppPath: string;
  let receivedPath: string;

  const createService = (envOverrides: Record<string, string> = {}) => {
    const env: Record<string, string> = {
      APIDIAN_STORAGE_APP_PATH: storageAppPath,
      APIDIAN_CLEANUP_RECEIVED_PATH: receivedPath,
      ...envOverrides,
    };
    const configService = {
      get: jest.fn((key: string) => env[key]),
    } as unknown as ConfigService;
    return new ApidianStorageCleanupService(configService);
  };

  const createDatedFile = async (
    filePath: string,
    content: string,
    mtime: Date,
  ) => {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, content, 'utf8');
    await fs.utimes(filePath, mtime, mtime);
  };

  const fileExists = async (filePath: string): Promise<boolean> => {
    try {
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  };

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apidian-cleanup-test-'));
    storageAppPath = path.join(tmpRoot, 'storage', 'app');
    receivedPath = path.join(tmpRoot, 'storage', 'received');
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('elimina archivos xml, zip y pdf con más de 7 días y preserva recientes, logos, ocultos y certificates', async () => {
    // Archivos antiguos (> 7 días) que SÍ deben eliminarse
    const oldXmlInXml = path.join(storageAppPath, 'xml', '30', 'fv09013176140001.xml');
    const oldZipInZip = path.join(storageAppPath, 'zip', '30', 'z09013176140001.zip');
    const oldPdfInPublic = path.join(storageAppPath, 'public', '901317614', 'FES-FEP11521.pdf');
    const oldXmlInPublic = path.join(storageAppPath, 'public', '901317614', 'RptaFE-FEP11521.xml');
    const oldZipInPublic = path.join(storageAppPath, 'public', '901317614', 'ad09013176140001.zip');
    const oldXmlInReceived = path.join(receivedPath, '901317614', 'ad0800197268.xml');
    const oldPdfInReceivedTemp = path.join(receivedPath, 'temp', '901317614', 'adjunto.pdf');

    // Archivos recientes (< 7 días) que deben conservarse
    const freshXmlInXml = path.join(storageAppPath, 'xml', '30', 'fv09013176140002.xml');
    const freshZipInZip = path.join(storageAppPath, 'zip', '30', 'z09013176140002.zip');
    const freshPdfInPublic = path.join(storageAppPath, 'public', '901317614', 'FES-FEP11522.pdf');
    const freshXmlInReceived = path.join(receivedPath, '901317614', 'ad0800197269.xml');

    // Archivos protegidos aunque tengan > 7 días
    const companyLogoJpg = path.join(storageAppPath, 'public', '901317614', '9013176142.jpg');
    const companyLogoPng = path.join(storageAppPath, 'public', '901317614', 'logo.png');
    const hiddenGitignore = path.join(storageAppPath, 'public', '.gitignore');
    const wrongExtInXml = path.join(storageAppPath, 'xml', '30', 'nota.pdf');
    const certInProtectedDir = path.join(storageAppPath, 'public', 'certificates', 'empresa.p12');
    const p12InPublic = path.join(storageAppPath, 'public', '901317614', 'respaldo.p12');

    await createDatedFile(oldXmlInXml, '<Invoice/>', tenDaysAgo);
    await createDatedFile(oldZipInZip, 'zip-data', tenDaysAgo);
    await createDatedFile(oldPdfInPublic, 'pdf-data', tenDaysAgo);
    await createDatedFile(oldXmlInPublic, '<Rpta/>', tenDaysAgo);
    await createDatedFile(oldZipInPublic, 'ad-zip', tenDaysAgo);
    await createDatedFile(oldXmlInReceived, '<AttachedDocument/>', tenDaysAgo);
    await createDatedFile(oldPdfInReceivedTemp, 'pdf-temp', tenDaysAgo);

    await createDatedFile(freshXmlInXml, '<Invoice/>', twoDaysAgo);
    await createDatedFile(freshZipInZip, 'zip-data', twoDaysAgo);
    await createDatedFile(freshPdfInPublic, 'pdf-data', twoDaysAgo);
    await createDatedFile(freshXmlInReceived, '<AttachedDocument/>', twoDaysAgo);

    await createDatedFile(companyLogoJpg, 'jpg-bytes', tenDaysAgo);
    await createDatedFile(companyLogoPng, 'png-bytes', tenDaysAgo);
    await createDatedFile(hiddenGitignore, '*', tenDaysAgo);
    await createDatedFile(wrongExtInXml, 'pdf-in-xml', tenDaysAgo);
    await createDatedFile(certInProtectedDir, 'cert-bytes', tenDaysAgo);
    await createDatedFile(p12InPublic, 'p12-bytes', tenDaysAgo);

    const service = createService();
    const report = await service.runCleanup({ now });

    expect(report.dryRun).toBe(false);
    expect(report.retentionDays).toBe(7);
    expect(report.totalDeleted).toBe(7);
    expect(report.totalErrors).toBe(0);
    expect(report.bytesFreed).toBeGreaterThan(0);

    // Eliminados
    expect(await fileExists(oldXmlInXml)).toBe(false);
    expect(await fileExists(oldZipInZip)).toBe(false);
    expect(await fileExists(oldPdfInPublic)).toBe(false);
    expect(await fileExists(oldXmlInPublic)).toBe(false);
    expect(await fileExists(oldZipInPublic)).toBe(false);
    expect(await fileExists(oldXmlInReceived)).toBe(false);
    expect(await fileExists(oldPdfInReceivedTemp)).toBe(false);

    // Recientes conservados
    expect(await fileExists(freshXmlInXml)).toBe(true);
    expect(await fileExists(freshZipInZip)).toBe(true);
    expect(await fileExists(freshPdfInPublic)).toBe(true);
    expect(await fileExists(freshXmlInReceived)).toBe(true);

    // Protegidos conservados
    expect(await fileExists(companyLogoJpg)).toBe(true);
    expect(await fileExists(companyLogoPng)).toBe(true);
    expect(await fileExists(hiddenGitignore)).toBe(true);
    expect(await fileExists(wrongExtInXml)).toBe(true);
    expect(await fileExists(certInProtectedDir)).toBe(true);
    expect(await fileExists(p12InPublic)).toBe(true);

    // Directorios conservados
    expect(await fileExists(path.join(storageAppPath, 'public', '901317614'))).toBe(true);
    expect(await fileExists(path.join(storageAppPath, 'xml', '30'))).toBe(true);
  });

  it('en modo dryRun reporta archivos elegibles sin eliminar nada en disco', async () => {
    const oldPdf = path.join(storageAppPath, 'public', '901317614', 'FES-FEP11524.pdf');
    await createDatedFile(oldPdf, '1234567890', tenDaysAgo);

    const service = createService();
    const report = await service.runCleanup({ dryRun: true, now });

    expect(report.dryRun).toBe(true);
    expect(report.totalDeleted).toBe(1);
    expect(report.bytesFreed).toBe(10);
    expect(await fileExists(oldPdf)).toBe(true);
  });

  it('maneja carpetas inexistentes sin lanzar errores', async () => {
    const service = createService({
      APIDIAN_STORAGE_APP_PATH: path.join(tmpRoot, 'no-existe', 'app'),
      APIDIAN_CLEANUP_RECEIVED_PATH: path.join(tmpRoot, 'no-existe', 'received'),
    });

    const report = await service.runCleanup({ now });

    expect(report.totalScanned).toBe(0);
    expect(report.totalDeleted).toBe(0);
    expect(report.totalErrors).toBe(0);
    expect(report.directories.every((d) => !d.exists)).toBe(true);
  });
});
