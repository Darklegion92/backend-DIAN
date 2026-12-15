import { Injectable, Logger, Optional } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { CompanyBranch } from '../../domain/entities/company-branch.entity';
import {
  BranchAuthType,
  BranchConnectionMode,
} from '../../domain/enums/radian-automation.enums';
import {
  BranchCredentialsPayload,
  BranchDocumentItem,
  BranchDocumentsResponse,
  BranchHealthResponse,
  BranchQueryParams,
  TaxesBreakdown,
} from '../../domain/interfaces/branch-service-contract.interface';
import { BranchTunnelService } from './branch-tunnel.service';
import { CredentialsCryptoService } from './credentials-crypto.service';

@Injectable()
export class BranchDocumentClientService {
  private readonly logger = new Logger(BranchDocumentClientService.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly cryptoService: CredentialsCryptoService,
    @Optional()
    private readonly tunnelService?: BranchTunnelService,
  ) {}

  private trimTrailingSlash(url: string): string {
    return (url || '').trim().replace(/\/+$/, '');
  }

  private async resolveAuthHeaders(branch: CompanyBranch): Promise<Record<string, string>> {
    const creds: BranchCredentialsPayload = this.cryptoService.decrypt(
      branch.credentialsEncrypted,
    );

    switch (branch.authType) {
      case BranchAuthType.BEARER:
        if (!creds.token) {
          throw new Error(`La sucursal ${branch.name} no tiene Bearer token configurado`);
        }
        return { Authorization: `Bearer ${creds.token}` };

      case BranchAuthType.BASIC: {
        if (!creds.username || !creds.password) {
          throw new Error(`La sucursal ${branch.name} no tiene usuario/contraseña Basic`);
        }
        const encoded = Buffer.from(`${creds.username}:${creds.password}`).toString('base64');
        return { Authorization: `Basic ${encoded}` };
      }

      case BranchAuthType.API_KEY: {
        if (!creds.apiKey) {
          throw new Error(`La sucursal ${branch.name} no tiene API Key configurada`);
        }
        const headerName = creds.headerName?.trim() || 'X-API-Key';
        return { [headerName]: creds.apiKey };
      }

      case BranchAuthType.LOGIN_TOKEN:
      default: {
        if (!branch.authLoginUrl) {
          throw new Error(`La sucursal ${branch.name} requiere authLoginUrl para LOGIN_TOKEN`);
        }
        const response = await firstValueFrom(
          this.httpService.post<any>(
            branch.authLoginUrl,
            {
              username: creds.username,
              password: creds.password,
            },
            {
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              timeout: 15000,
            },
          ),
        );

        const body = response.data || {};
        const token =
          body.access_token ||
          body.token ||
          body.data?.access_token ||
          body.data?.token;

        if (!token) {
          throw new Error(
            `El endpoint de login de la sucursal ${branch.name} no retornó access_token/token`,
          );
        }
        return { Authorization: `Bearer ${token}` };
      }
    }
  }

  async testConnection(
    branch: CompanyBranch,
    companyCode?: string | null,
  ): Promise<{
    success: boolean;
    status: string;
    message: string;
    branchCode?: string;
    branchName?: string;
    latencyMs: number;
  }> {
    const start = Date.now();
    try {
      const trimmedCode = companyCode?.trim();
      let data: BranchHealthResponse;

      if (branch.connectionMode === BranchConnectionMode.TUNNEL) {
        if (!this.tunnelService) {
          throw new Error('Servicio de túnel WebSocket no disponible en el backend');
        }
        data = await this.tunnelService.sendRequest<BranchHealthResponse>(
          Number(branch.id),
          'health',
          trimmedCode ? { companyCode: trimmedCode } : {},
          15000,
        );
      } else {
        const headers = await this.resolveAuthHeaders(branch);
        const baseUrl = this.trimTrailingSlash(branch.serviceUrl);
        const response = await firstValueFrom(
          this.httpService.get<BranchHealthResponse>(`${baseUrl}/health`, {
            headers: { ...headers, Accept: 'application/json' },
            ...(trimmedCode ? { params: { companyCode: trimmedCode } } : {}),
            timeout: 15000,
          }),
        );
        data = response.data;
      }

      return {
        success: Boolean(data?.success ?? true),
        status: data?.status || 'ok',
        message:
          branch.connectionMode === BranchConnectionMode.TUNNEL
            ? 'Conexión exitosa vía túnel seguro con la sucursal'
            : 'Conexión exitosa con el servicio de la sucursal',
        branchCode: data?.branchCode,
        branchName: data?.branchName,
        latencyMs: Date.now() - start,
      };
    } catch (error: any) {
      const msg =
        error?.response?.data?.detail ||
        error?.response?.data?.message ||
        error?.message ||
        'No fue posible conectar con la sucursal';
      this.logger.warn(`Fallo testConnection en sucursal ${branch.name}: ${msg}`);
      return {
        success: false,
        status: 'error',
        message: typeof msg === 'string' ? msg : JSON.stringify(msg),
        latencyMs: Date.now() - start,
      };
    }
  }

  static computeOtherTaxesAmount(
    otherTaxesAmount?: number,
    taxesBreakdown?: Partial<TaxesBreakdown> | null,
  ): number {
    const keys: Array<keyof TaxesBreakdown> = [
      'ica',
      'ic',
      'inc',
      'timbre',
      'incBolsas',
      'inCarbono',
      'inCombustibles',
      'icDatos',
      'icl',
      'inpp',
      'ibua',
      'icui',
    ];
    const breakdownSum = taxesBreakdown
      ? Number(
          keys
            .reduce((acc, k) => acc + (Number(taxesBreakdown[k]) || 0), 0)
            .toFixed(2),
        )
      : 0;

    if (
      otherTaxesAmount !== undefined &&
      otherTaxesAmount !== null &&
      !Number.isNaN(Number(otherTaxesAmount))
    ) {
      const explicit = Number(Number(otherTaxesAmount).toFixed(2));
      if (explicit === 0 && breakdownSum > 0) {
        return breakdownSum;
      }
      return explicit;
    }

    return breakdownSum;
  }

  static normalizeIssueDate(raw?: string | null): string | null {
    if (!raw) {
      return null;
    }
    const str = String(raw).trim();
    const ddmmyyyy = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[T\s].*)?$/);
    if (ddmmyyyy) {
      return `${ddmmyyyy[3]}-${ddmmyyyy[2].padStart(2, '0')}-${ddmmyyyy[1].padStart(2, '0')}`;
    }
    const yyyymmdd = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
    if (yyyymmdd) {
      return `${yyyymmdd[1]}-${yyyymmdd[2].padStart(2, '0')}-${yyyymmdd[3].padStart(2, '0')}`;
    }
    return null;
  }

  async fetchAllDocuments(
    branch: CompanyBranch,
    params: BranchQueryParams,
  ): Promise<BranchDocumentItem[]> {
    const isTunnel = branch.connectionMode === BranchConnectionMode.TUNNEL;
    if (isTunnel && !this.tunnelService) {
      throw new Error('Servicio de túnel WebSocket no disponible en el backend');
    }

    const headers = isTunnel ? {} : await this.resolveAuthHeaders(branch);
    const baseUrl = isTunnel ? '' : this.trimTrailingSlash(branch.serviceUrl);
    const allItems: BranchDocumentItem[] = [];
    let page = 1;
    let totalPages = 1;
    const limit = 500;

    const trimmedCode = params.companyCode?.trim();

    do {
      let body: BranchDocumentsResponse;
      if (isTunnel) {
        body = await this.tunnelService!.sendRequest<BranchDocumentsResponse>(
          Number(branch.id),
          'documents',
          {
            companyNit: params.companyNit,
            ...(trimmedCode ? { companyCode: trimmedCode } : {}),
            dateFrom: params.dateFrom,
            dateTo: params.dateTo,
            page,
            limit,
          },
          60000,
        );
      } else {
        const response = await firstValueFrom(
          this.httpService.get<BranchDocumentsResponse>(`${baseUrl}/documents`, {
            headers: { ...headers, Accept: 'application/json' },
            params: {
              companyNit: params.companyNit,
              ...(trimmedCode ? { companyCode: trimmedCode } : {}),
              dateFrom: params.dateFrom,
              dateTo: params.dateTo,
              page,
              limit,
            },
            timeout: 60000,
          }),
        );
        body = response.data;
      }

      if (!body || body.success === false) {
        throw new Error(
          `Respuesta inválida de sucursal ${branch.name} en página ${page}`,
        );
      }

      const items = Array.isArray(body.data) ? body.data : [];
      allItems.push(...items);

      if (body.pagination?.totalPages) {
        totalPages = body.pagination.totalPages;
      } else if (items.length < limit) {
        totalPages = page;
      } else {
        totalPages = page + 1;
      }

      page++;
    } while (page <= totalPages && page <= 200);

    return allItems;
  }
}
