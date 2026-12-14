import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '@/auth/domain/entities/user.entity';
import { Role } from '@/auth/domain/enums/role.enum';
import { CompanyService } from '@/company/application/services/company.service';
import { CompanyWithCertificateDto } from '@/company/presentation/dtos/company-with-certificate.dto';
import { CompanyBranch } from '../../domain/entities/company-branch.entity';
import { CompanyRadianConfig } from '../../domain/entities/company-radian-config.entity';
import { BranchAuthType } from '../../domain/enums/radian-automation.enums';
import {
  BranchCredentialsPayload,
  MaskedBranchCredentials,
} from '../../domain/interfaces/branch-service-contract.interface';
import { BranchDocumentClientService } from '../../infrastructure/services/branch-document-client.service';
import { CredentialsCryptoService } from '../../infrastructure/services/credentials-crypto.service';

export interface UpsertRadianConfigInput {
  resultEmails: string;
  amountTolerance?: number;
  autoApplyEvents?: boolean;
  isActive?: boolean;
}

export interface CreateBranchInput {
  name: string;
  code?: string;
  companyCode?: string;
  serviceUrl: string;
  authType: BranchAuthType;
  authLoginUrl?: string;
  credentials: BranchCredentialsPayload;
  isActive?: boolean;
}

export interface UpdateBranchInput {
  name?: string;
  code?: string;
  companyCode?: string;
  serviceUrl?: string;
  authType?: BranchAuthType;
  authLoginUrl?: string;
  credentials?: BranchCredentialsPayload;
  isActive?: boolean;
}

export interface SafeBranchDto {
  id: number;
  companyId: number;
  name: string;
  code: string | null;
  companyCode: string | null;
  serviceUrl: string;
  authType: BranchAuthType;
  authLoginUrl: string | null;
  credentialsMasked: MaskedBranchCredentials;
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

  private toSafeBranchDto(branch: CompanyBranch): SafeBranchDto {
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

    return {
      id: Number(branch.id),
      companyId: Number(branch.companyId),
      name: branch.name,
      code: branch.code,
      companyCode: branch.companyCode ?? null,
      serviceUrl: branch.serviceUrl,
      authType: branch.authType,
      authLoginUrl: branch.authLoginUrl,
      credentialsMasked: masked,
      isActive: Boolean(branch.isActive),
      lastSyncAt: branch.lastSyncAt,
      createdAt: branch.createdAt,
      updatedAt: branch.updatedAt,
    };
  }

  async listBranches(companyId: number, currentUser: User): Promise<SafeBranchDto[]> {
    await this.resolveAuthorizedCompany(companyId, currentUser);
    const branches = await this.branchRepository.find({
      where: { companyId },
      order: { id: 'ASC' },
    });
    return branches.map((b) => this.toSafeBranchDto(b));
  }

  async createBranch(
    companyId: number,
    input: CreateBranchInput,
    currentUser: User,
  ): Promise<SafeBranchDto> {
    await this.resolveAuthorizedCompany(companyId, currentUser);

    if (input.authType === BranchAuthType.LOGIN_TOKEN && !input.authLoginUrl) {
      throw new BadRequestException(
        'Para autenticación LOGIN_TOKEN debe indicar authLoginUrl',
      );
    }

    const encrypted = this.cryptoService.encrypt(input.credentials || {});
    const branch = this.branchRepository.create({
      companyId,
      name: input.name.trim(),
      code: input.code?.trim() || null,
      companyCode: input.companyCode?.trim() || null,
      serviceUrl: input.serviceUrl.trim(),
      authType: input.authType,
      authLoginUrl: input.authLoginUrl?.trim() || null,
      credentialsEncrypted: encrypted,
      isActive: input.isActive ?? true,
    });

    const saved = await this.branchRepository.save(branch);
    return this.toSafeBranchDto(saved);
  }

  async updateBranch(
    companyId: number,
    branchId: number,
    input: UpdateBranchInput,
    currentUser: User,
  ): Promise<SafeBranchDto> {
    await this.resolveAuthorizedCompany(companyId, currentUser);
    const branch = await this.branchRepository.findOne({
      where: { id: branchId, companyId },
    });
    if (!branch) {
      throw new NotFoundException(`Sucursal ${branchId} no encontrada`);
    }

    if (input.name !== undefined) branch.name = input.name.trim();
    if (input.code !== undefined) branch.code = input.code ? input.code.trim() : null;
    if (input.companyCode !== undefined) {
      branch.companyCode = input.companyCode ? input.companyCode.trim() : null;
    }
    if (input.serviceUrl !== undefined) branch.serviceUrl = input.serviceUrl.trim();
    if (input.authType !== undefined) branch.authType = input.authType;
    if (input.authLoginUrl !== undefined) {
      branch.authLoginUrl = input.authLoginUrl ? input.authLoginUrl.trim() : null;
    }
    if (input.isActive !== undefined) branch.isActive = input.isActive;

    if (branch.authType === BranchAuthType.LOGIN_TOKEN && !branch.authLoginUrl) {
      throw new BadRequestException(
        'Para autenticación LOGIN_TOKEN debe indicar authLoginUrl',
      );
    }

    if (input.credentials) {
      const existing = this.cryptoService.decrypt(branch.credentialsEncrypted);
      const merged: BranchCredentialsPayload = {
        username: input.credentials.username?.trim() || existing.username,
        password: input.credentials.password?.trim() || existing.password,
        token: input.credentials.token?.trim() || existing.token,
        apiKey: input.credentials.apiKey?.trim() || existing.apiKey,
        headerName: input.credentials.headerName?.trim() || existing.headerName,
      };
      branch.credentialsEncrypted = this.cryptoService.encrypt(merged);
    }

    const saved = await this.branchRepository.save(branch);
    return this.toSafeBranchDto(saved);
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

    return this.branchClient.testConnection(
      branch,
      branch.companyCode?.trim() || undefined,
    );
  }
}
