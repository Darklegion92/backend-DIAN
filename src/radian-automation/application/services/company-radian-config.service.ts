import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { User } from '@/auth/domain/entities/user.entity';
import { Role } from '@/auth/domain/enums/role.enum';
import { CompanyService } from '@/company/application/services/company.service';
import { CompanyWithCertificateDto } from '@/company/presentation/dtos/company-with-certificate.dto';
import { CompanyBranch } from '../../domain/entities/company-branch.entity';
import { CompanyRadianConfig } from '../../domain/entities/company-radian-config.entity';
import {
  BranchAuthType,
  BranchConnectionMode,
} from '../../domain/enums/radian-automation.enums';
import {
  BranchCredentialsPayload,
  MaskedBranchCredentials,
} from '../../domain/interfaces/branch-service-contract.interface';
import { BranchDocumentClientService } from '../../infrastructure/services/branch-document-client.service';
import { BranchTunnelService } from '../../infrastructure/services/branch-tunnel.service';
import { CredentialsCryptoService } from '../../infrastructure/services/credentials-crypto.service';
import {
  parseCompanyCodes,
  serializeCompanyCodes,
  validateAndNormalizeCompanyCodes,
} from '../../domain/utils/company-code.util';

export interface UpsertRadianConfigInput {
  resultEmails: string;
  amountTolerance?: number;
  autoApplyEvents?: boolean;
  isActive?: boolean;
}

export interface CreateBranchInput {
  connectionMode?: BranchConnectionMode;
  name: string;
  code?: string;
  companyCode?: string;
  companyCodes?: string[];
  serviceUrl?: string;
  authType?: BranchAuthType;
  authLoginUrl?: string;
  credentials?: BranchCredentialsPayload;
  isActive?: boolean;
}

export interface UpdateBranchInput {
  connectionMode?: BranchConnectionMode;
  name?: string;
  code?: string;
  companyCode?: string;
  companyCodes?: string[];
  serviceUrl?: string;
  authType?: BranchAuthType;
  authLoginUrl?: string;
  credentials?: BranchCredentialsPayload;
  isActive?: boolean;
}

export interface SafeBranchDto {
  id: number;
  companyId: number;
  connectionMode: BranchConnectionMode;
  name: string;
  code: string | null;
  companyCode: string | null;
  companyCodes: string[];
  serviceUrl: string;
  authType: BranchAuthType;
  authLoginUrl: string | null;
  credentialsMasked: MaskedBranchCredentials;
  hasTunnelToken: boolean;
  tunnelOnline: boolean;
  tunnelConnectedAt: Date | null;
  tunnelClientVersion: string | null;
  tunnelToken?: string;
  tunnelWsUrl?: string;
  isActive: boolean;
  lastSyncAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class CompanyRadianConfigService {
  constructor(
    @InjectRepository(CompanyRadianConfig)
    private readonly configRepository: Repository<CompanyRadianConfig>,
    @InjectRepository(CompanyBranch)
    private readonly branchRepository: Repository<CompanyBranch>,
    private readonly companyService: CompanyService,
    private readonly cryptoService: CredentialsCryptoService,
    private readonly branchClient: BranchDocumentClientService,
    @Optional()
    private readonly tunnelService?: BranchTunnelService,
  ) {}

  async resolveAuthorizedCompany(
    companyId: number,
    currentUser: User,
  ): Promise<CompanyWithCertificateDto> {
    if (currentUser.role === Role.USER) {
      if (!currentUser.company_document) {
        throw new ForbiddenException('Usuario sin empresa asignada');
      }
      const company = await this.companyService.getCompanyByNit(
        currentUser.company_document,
      );
      if (!company || Number(company.id) !== Number(companyId)) {
        throw new ForbiddenException('No tiene permisos para acceder a esta empresa');
      }
      return company;
    }

    const company = await this.companyService.getCompanyWithCertificateById(
      companyId,
      currentUser,
    );

    if (!company) {
      throw new NotFoundException(
        `No se encontró la empresa ${companyId} o no tiene permisos para acceder a ella`,
      );
    }
    return company;
  }

  async getConfig(
    companyId: number,
    currentUser: User,
  ): Promise<CompanyRadianConfig | null> {
    await this.resolveAuthorizedCompany(companyId, currentUser);
    return this.configRepository.findOne({ where: { companyId } });
  }

  async upsertConfig(
    companyId: number,
    input: UpsertRadianConfigInput,
    currentUser: User,
  ): Promise<CompanyRadianConfig> {
    await this.resolveAuthorizedCompany(companyId, currentUser);

    const normalizedEmails = (input.resultEmails || '')
      .split(',')
      .map((e) => e.trim())
      .filter(Boolean);

    if (normalizedEmails.length === 0) {
      throw new BadRequestException(
        'Debe especificar al menos un correo electrónico válido para resultados',
      );
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    for (const email of normalizedEmails) {
      if (!emailRegex.test(email)) {
        throw new BadRequestException(`Correo electrónico inválido: ${email}`);
      }
    }

    let config = await this.configRepository.findOne({ where: { companyId } });
    if (!config) {
      config = this.configRepository.create({
        companyId,
        resultEmails: normalizedEmails.join(', '),
        amountTolerance: input.amountTolerance ?? 1.0,
        autoApplyEvents: input.autoApplyEvents ?? true,
        isActive: input.isActive ?? true,
      });
    } else {
      config.resultEmails = normalizedEmails.join(', ');
      if (input.amountTolerance !== undefined) {
        config.amountTolerance = input.amountTolerance;
      }
      if (input.autoApplyEvents !== undefined) {
        config.autoApplyEvents = input.autoApplyEvents;
      }
      if (input.isActive !== undefined) {
        config.isActive = input.isActive;
      }
    }

    return this.configRepository.save(config);
  }

  private toSafeBranchDto(
    branch: CompanyBranch,
    extras?: { tunnelToken?: string; requestHost?: string | null },
  ): SafeBranchDto {
    let masked: MaskedBranchCredentials = {
      hasPassword: false,
      hasToken: false,
      hasApiKey: false,
    };
    try {
      const decrypted = this.cryptoService.decrypt(branch.credentialsEncrypted);
      masked = this.cryptoService.maskCredentials(decrypted);
    } catch {
      masked = { hasPassword: true, hasToken: false, hasApiKey: false };
    }

    const mode = branch.connectionMode || BranchConnectionMode.HTTP;
    const liveInfo = this.tunnelService?.getConnectionInfo(Number(branch.id));

    return {
      id: Number(branch.id),
      companyId: Number(branch.companyId),
      connectionMode: mode,
      name: branch.name,
      code: branch.code,
      companyCode: branch.companyCode ?? null,
      companyCodes: parseCompanyCodes(branch.companyCode),
      serviceUrl: branch.serviceUrl,
      authType: branch.authType,
      authLoginUrl: branch.authLoginUrl,
      credentialsMasked: masked,
      hasTunnelToken: Boolean(branch.tunnelTokenHash),
      tunnelOnline: Boolean(mode === BranchConnectionMode.TUNNEL && liveInfo?.online),
      tunnelConnectedAt: liveInfo?.connectedAt ?? branch.tunnelConnectedAt ?? null,
      tunnelClientVersion: liveInfo?.clientVersion ?? null,
      ...(extras?.tunnelToken ? { tunnelToken: extras.tunnelToken } : {}),
      ...(mode === BranchConnectionMode.TUNNEL
        ? { tunnelWsUrl: BranchTunnelService.resolveTunnelWsUrl(extras?.requestHost) }
        : {}),
      isActive: Boolean(branch.isActive),
      lastSyncAt: branch.lastSyncAt,
      createdAt: branch.createdAt,
      updatedAt: branch.updatedAt,
    };
  }

  async listBranches(
    companyId: number,
    currentUser: User,
    requestHost?: string | null,
  ): Promise<SafeBranchDto[]> {
    await this.resolveAuthorizedCompany(companyId, currentUser);
    const branches = await this.branchRepository.find({
      where: { companyId },
      order: { id: 'ASC' },
    });
    return branches.map((b) => this.toSafeBranchDto(b, { requestHost }));
  }

  async createBranch(
    companyId: number,
    input: CreateBranchInput,
    currentUser: User,
    requestHost?: string | null,
  ): Promise<SafeBranchDto> {
    await this.resolveAuthorizedCompany(companyId, currentUser);

    const mode = input.connectionMode ?? BranchConnectionMode.HTTP;
    const normalizedCodes = validateAndNormalizeCompanyCodes(
      input.companyCodes !== undefined ? input.companyCodes : input.companyCode,
    );
    const serializedCompanyCode = serializeCompanyCodes(normalizedCodes);

    if (mode === BranchConnectionMode.TUNNEL) {
      const tunnelToken = randomBytes(32).toString('base64url');
      const tunnelTokenHash = BranchTunnelService.hashToken(tunnelToken);
      const encrypted = this.cryptoService.encrypt({ tunnelToken });

      const branch = this.branchRepository.create({
        companyId,
        connectionMode: BranchConnectionMode.TUNNEL,
        name: input.name.trim(),
        code: input.code?.trim() || null,
        companyCode: serializedCompanyCode,
        tunnelTokenHash,
        tunnelConnectedAt: null,
        serviceUrl: input.serviceUrl?.trim() || '',
        authType: input.authType ?? BranchAuthType.API_KEY,
        authLoginUrl: null,
        credentialsEncrypted: encrypted,
        isActive: input.isActive ?? true,
      });

      const saved = await this.branchRepository.save(branch);
      return this.toSafeBranchDto(saved, { tunnelToken, requestHost });
    }

    if (!input.serviceUrl?.trim()) {
      throw new BadRequestException('La URL base del servicio es obligatoria en modo HTTP');
    }

    const authType = input.authType ?? BranchAuthType.API_KEY;
    if (authType === BranchAuthType.LOGIN_TOKEN && !input.authLoginUrl) {
      throw new BadRequestException(
        'Para autenticación LOGIN_TOKEN debe indicar authLoginUrl',
      );
    }

    const encrypted = this.cryptoService.encrypt(input.credentials || {});
    const branch = this.branchRepository.create({
      companyId,
      connectionMode: BranchConnectionMode.HTTP,
      name: input.name.trim(),
      code: input.code?.trim() || null,
      companyCode: serializedCompanyCode,
      tunnelTokenHash: null,
      tunnelConnectedAt: null,
      serviceUrl: input.serviceUrl.trim(),
      authType,
      authLoginUrl: input.authLoginUrl?.trim() || null,
      credentialsEncrypted: encrypted,
      isActive: input.isActive ?? true,
    });

    const saved = await this.branchRepository.save(branch);
    return this.toSafeBranchDto(saved, { requestHost });
  }

  async updateBranch(
    companyId: number,
    branchId: number,
    input: UpdateBranchInput,
    currentUser: User,
    requestHost?: string | null,
  ): Promise<SafeBranchDto> {
    await this.resolveAuthorizedCompany(companyId, currentUser);
    const branch = await this.branchRepository.findOne({
      where: { id: branchId, companyId },
    });
    if (!branch) {
      throw new NotFoundException(`Sucursal ${branchId} no encontrada`);
    }

    const previousMode = branch.connectionMode || BranchConnectionMode.HTTP;
    if (input.connectionMode !== undefined) {
      branch.connectionMode = input.connectionMode;
    }

    if (input.name !== undefined) branch.name = input.name.trim();
    if (input.code !== undefined) branch.code = input.code ? input.code.trim() : null;
    if (input.companyCodes !== undefined || input.companyCode !== undefined) {
      const normalizedCodes = validateAndNormalizeCompanyCodes(
        input.companyCodes !== undefined ? input.companyCodes : input.companyCode,
      );
      branch.companyCode = serializeCompanyCodes(normalizedCodes);
    }
    if (input.serviceUrl !== undefined) branch.serviceUrl = input.serviceUrl.trim();
    if (input.authType !== undefined) branch.authType = input.authType;
    if (input.authLoginUrl !== undefined) {
      branch.authLoginUrl = input.authLoginUrl ? input.authLoginUrl.trim() : null;
    }
    if (input.isActive !== undefined) branch.isActive = input.isActive;

    let generatedTunnelToken: string | undefined;
    const effectiveMode = branch.connectionMode || BranchConnectionMode.HTTP;

    if (effectiveMode === BranchConnectionMode.TUNNEL) {
      if (!branch.tunnelTokenHash) {
        generatedTunnelToken = randomBytes(32).toString('base64url');
        branch.tunnelTokenHash = BranchTunnelService.hashToken(generatedTunnelToken);
        branch.credentialsEncrypted = this.cryptoService.encrypt({
          tunnelToken: generatedTunnelToken,
        });
      }
      if (!branch.isActive) {
        this.tunnelService?.disconnectBranch(Number(branch.id), 'Sucursal desactivada');
      }
    } else {
      if (previousMode === BranchConnectionMode.TUNNEL) {
        this.tunnelService?.disconnectBranch(Number(branch.id), 'Modo cambiado a HTTP directo');
      }
      if (!branch.serviceUrl?.trim()) {
        throw new BadRequestException('La URL base del servicio es obligatoria en modo HTTP');
      }
      if (branch.authType === BranchAuthType.LOGIN_TOKEN && !branch.authLoginUrl) {
        throw new BadRequestException(
          'Para autenticación LOGIN_TOKEN debe indicar authLoginUrl',
        );
      }

      if (input.credentials) {
        let existing: BranchCredentialsPayload = {};
        try {
          existing = this.cryptoService.decrypt(branch.credentialsEncrypted);
        } catch {
          existing = {};
        }
        const merged: BranchCredentialsPayload = {
          username: input.credentials.username?.trim() || existing.username,
          password: input.credentials.password?.trim() || existing.password,
          token: input.credentials.token?.trim() || existing.token,
          apiKey: input.credentials.apiKey?.trim() || existing.apiKey,
          headerName: input.credentials.headerName?.trim() || existing.headerName,
        };
        branch.credentialsEncrypted = this.cryptoService.encrypt(merged);
      }
    }

    const saved = await this.branchRepository.save(branch);
    return this.toSafeBranchDto(saved, {
      tunnelToken: generatedTunnelToken,
      requestHost,
    });
  }

  async rotateTunnelToken(
    companyId: number,
    branchId: number,
    currentUser: User,
    requestHost?: string | null,
  ): Promise<{ branch: SafeBranchDto; tunnelToken: string; tunnelWsUrl: string }> {
    await this.resolveAuthorizedCompany(companyId, currentUser);
    const branch = await this.branchRepository.findOne({
      where: { id: branchId, companyId },
    });
    if (!branch) {
      throw new NotFoundException(`Sucursal ${branchId} no encontrada`);
    }

    const tunnelToken = randomBytes(32).toString('base64url');
    branch.connectionMode = BranchConnectionMode.TUNNEL;
    branch.tunnelTokenHash = BranchTunnelService.hashToken(tunnelToken);
    branch.tunnelConnectedAt = null;
    branch.credentialsEncrypted = this.cryptoService.encrypt({ tunnelToken });

    const saved = await this.branchRepository.save(branch);
    this.tunnelService?.disconnectBranch(Number(saved.id), 'Token de túnel regenerado');

    const tunnelWsUrl = BranchTunnelService.resolveTunnelWsUrl(requestHost);
    return {
      branch: this.toSafeBranchDto(saved, { tunnelToken, requestHost }),
      tunnelToken,
      tunnelWsUrl,
    };
  }

  async deleteBranch(
    companyId: number,
    branchId: number,
    currentUser: User,
  ): Promise<{ success: boolean; message: string }> {
    await this.resolveAuthorizedCompany(companyId, currentUser);
    const branch = await this.branchRepository.findOne({
      where: { id: branchId, companyId },
    });
    if (!branch) {
      throw new NotFoundException(`Sucursal ${branchId} no encontrada`);
    }

    this.tunnelService?.disconnectBranch(Number(branchId), 'Sucursal eliminada');
    await this.branchRepository.delete({ id: branchId, companyId });
    return { success: true, message: 'Sucursal eliminada correctamente' };
  }

  async testBranchConnection(
    companyId: number,
    branchId: number,
    currentUser: User,
  ) {
    await this.resolveAuthorizedCompany(companyId, currentUser);
    const branch = await this.branchRepository.findOne({
      where: { id: branchId, companyId },
    });
    if (!branch) {
      throw new NotFoundException(`Sucursal ${branchId} no encontrada`);
    }

    const codes = parseCompanyCodes(branch.companyCode);
    if (codes.length <= 1) {
      return this.branchClient.testConnection(branch, codes[0]);
    }

    const totalStarted = Date.now();
    const companyResults: Array<{
      companyCode: string;
      success: boolean;
      message: string;
      latencyMs: number;
    }> = [];

    for (const code of codes) {
      const res = await this.branchClient.testConnection(branch, code);
      companyResults.push({
        companyCode: code,
        success: res.success,
        message: res.message,
        latencyMs: res.latencyMs,
      });
    }

    const allOk = companyResults.every((r) => r.success);
    const summaryParts = companyResults.map((r) =>
      r.success ? `${r.companyCode}: OK (${r.latencyMs} ms)` : `${r.companyCode}: ${r.message}`,
    );

    return {
      success: allOk,
      status: allOk ? 'ok' : 'error',
      message: allOk
        ? `Conexión exitosa con ${codes.length} empresas SysPlus (${summaryParts.join(' | ')})`
        : `Resultado empresas SysPlus — ${summaryParts.join(' | ')}`,
      latencyMs: Date.now() - totalStarted,
      companyResults,
    };
  }
}
