import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { randomBytes } from 'crypto';
import { Company } from '../../domain/entities/company.entity';
import { Certificate } from '@/certificates/domain/entities/certificate.entity';
import { User } from '@/auth/domain/entities/user.entity';
import { UserDian } from '@/auth/domain/entities/userDian.entity';
import { PaginatedResponseDto } from '@/common/presentation/dtos/paginated-response.dto';
import { CreateCompanyExternalDto } from '@/company/presentation/dtos/create-company-external.dto';
import { CompanyWithCertificateDto } from '@/company/presentation/dtos/company-with-certificate.dto';
import { ExternalCompanyResponseDto } from '@/company/presentation/dtos/external-company-response.dto';
import { ExternalValidationException } from '@/common/application/exceptions/external-validation.exception';
import { CompanyFilterQueryDto } from '@/company/presentation/dtos/company-filter-query.dto';
import { UpdateCompanyManagementDto } from '@/company/presentation/dtos/update-company-management.dto';
import { Role } from '@/auth/domain/enums/role.enum';
import { DealerAccessService } from '@/common/infrastructure/services/dealer-access.service';

export interface DealerQuotaResponse {
  assignedCount: number;
  maxCompanies: number | null;
  remainingSlots: number | null;
  canCreateMore: boolean;
}

@Injectable()
export class CompanyService {
  constructor(
    @InjectRepository(Company)
    private readonly companyRepository: Repository<Company>,
    @InjectRepository(Certificate)
    private readonly certificateRepository: Repository<Certificate>,
    @InjectRepository(UserDian)
    private readonly userDianRepository: Repository<UserDian>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly dealerAccessService: DealerAccessService,
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  async getDealerQuota(currentUser: User): Promise<DealerQuotaResponse> {
    const assignedCount = await this.dealerAccessService.countAssignedCompanies(
      currentUser.id,
    );

    if (currentUser.role !== Role.DEALER) {
      return {
        assignedCount,
        maxCompanies: null,
        remainingSlots: null,
        canCreateMore: true,
      };
    }

    const dbUser = await this.userRepository.findOne({
      where: { id: currentUser.id },
    });
    const maxCompanies = dbUser?.maxCompanies ?? currentUser.maxCompanies ?? null;
    const remainingSlots =
      maxCompanies !== null && maxCompanies !== undefined
        ? Math.max(0, maxCompanies - assignedCount)
        : null;
    const canCreateMore =
      maxCompanies === null ||
      maxCompanies === undefined ||
      assignedCount < maxCompanies;

    return {
      assignedCount,
      maxCompanies,
      remainingSlots,
      canCreateMore,
    };
  }

  async createCompanyInExternalService(
    companyData: CreateCompanyExternalDto,
    currentUser: User,
  ): Promise<CompanyWithCertificateDto> {
    if (currentUser.role !== Role.ADMIN && currentUser.role !== Role.DEALER) {
      throw new ForbiddenException(
        'No tiene permisos para dar de alta empresas',
      );
    }

    const { nit, digito, expiration_date, soltec_user_id, ...dataToSend } =
      companyData;

    const existingBefore = await this.companyRepository.findOne({
      where: { identificationNumber: nit.trim() },
    });

    if (existingBefore) {
      if (
        currentUser.role === Role.DEALER &&
        existingBefore.soltecUserId !== currentUser.id
      ) {
        throw new ForbiddenException(
          'Ya existe una empresa registrada con este NIT y no pertenece a su cuenta',
        );
      }
    } else if (currentUser.role === Role.DEALER) {
      const quota = await this.getDealerQuota(currentUser);
      if (!quota.canCreateMore) {
        throw new ForbiddenException(
          `Has alcanzado el límite máximo de clientes permitidos (${quota.assignedCount}/${quota.maxCompanies}). Contacta al administrador para ampliar tu cupo.`,
        );
      }
    }

    if (currentUser.role === Role.ADMIN && soltec_user_id) {
      const targetDealer = await this.userRepository.findOne({
        where: { id: soltec_user_id },
      });
      if (!targetDealer) {
        throw new BadRequestException(
          'El distribuidor o usuario asignado no existe',
        );
      }
    }

    try {
      const externalServerUrl = this.configService.get<string>(
        'EXTERNAL_SERVER_URL',
      );

      if (!externalServerUrl) {
        throw new Error(
          'EXTERNAL_SERVER_URL no está configurada en las variables de entorno',
        );
      }

      // Asignar valores por defecto para los campos de correo si no están presentes
      dataToSend.mail_host = dataToSend.mail_host || 'smtp.zeptomail.com';
      dataToSend.mail_port = dataToSend.mail_port || '587';
      dataToSend.mail_username = dataToSend.mail_username || 'emailapikey';
      dataToSend.mail_password =
        dataToSend.mail_password ||
        'wSsVR60irxX3Xax6zTKpIug9nQlQVlnyQBkr31WhuXT/HKzHpcc/xRGbAQ6vT6UaETZvQGNBo+h7yh8I0Dpb3d0lnFsJWSiF9mqRe1U4J3x17qnvhDzIXmtYmxSMLYgNwQRsm2ZpE8wm+g==';
      dataToSend.mail_encryption = dataToSend.mail_encryption || 'tls';
      dataToSend.mail_from_address =
        dataToSend.mail_from_address || 'facturador@tecnologiaydesarrollo.net';
      dataToSend.mail_from_name =
        dataToSend.mail_from_name || 'Facturacion Electronica';

      const url = `${externalServerUrl}/config/${nit}/${digito}`;

      const response = await firstValueFrom(
        this.httpService.post<ExternalCompanyResponseDto>(url, dataToSend, {
          headers: {
            'Content-Type': 'application/json',
          },
        }),
      );

      // Verificar que la respuesta sea exitosa
      if (!('success' in response.data) || !response.data.success) {
        throw new Error('Respuesta del servicio externo no fue exitosa');
      }

      const externalCompany = response.data.company;

      // Buscar la empresa existente por identification_number
      const existingCompany = await this.companyRepository.findOne({
        where: { identificationNumber: externalCompany.identification_number },
      });

      if (!existingCompany) {
        throw new Error(
          `No se encontró una empresa con NIT ${externalCompany.identification_number} en la base de datos local`,
        );
      }

      // Asignar propietario / distribuidor según rol
      if (currentUser.role === Role.DEALER) {
        existingCompany.soltecUserId = currentUser.id;
      } else if (currentUser.role === Role.ADMIN) {
        if (soltec_user_id !== undefined) {
          existingCompany.soltecUserId = soltec_user_id || null;
        } else if (!existingCompany.soltecUserId) {
          existingCompany.soltecUserId = currentUser.id;
        }
      }

      if (expiration_date !== undefined) {
        const normalizedExp = expiration_date || null;
        if (
          this.normalizeDateOnly(existingCompany.expirationDate) !==
          normalizedExp
        ) {
          existingCompany.clientExpirationNotifiedAt = null;
          existingCompany.clientExpirationNotifiedFor = null;
        }
        existingCompany.expirationDate = normalizedExp;
      }

      if (existingCompany.tokenEmpresa === null) {
        existingCompany.tokenEmpresa = randomBytes(10).toString('hex');
        existingCompany.tokenPassword = randomBytes(10).toString('hex');
      }

      const savedCompany = await this.companyRepository.save(existingCompany);
      const reloadedCompany = await this.companyRepository.findOne({
        where: { id: savedCompany.id },
        relations: ['soltecUser'],
      });

      const certificate = await this.findLatestCertificate(savedCompany.id);

      return this.mapToCompanyWithCertificateDto(
        reloadedCompany || savedCompany,
        certificate,
      );
    } catch (error: any) {
      if (error instanceof HttpException) {
        throw error;
      }

      // Si la respuesta del servidor externo tiene datos de error estructurados
      if (error.response?.data) {
        const errorData = error.response.data;

        if (errorData.message && errorData.errors) {
          throw new ExternalValidationException(
            errorData.message,
            errorData.errors,
          );
        }
      }

      throw new Error(
        `Error al crear compañía en servicio externo: ${error.response?.data?.message || error.message}`,
      );
    }
  }

  async updateCompanyManagement(
    companyId: number,
    dto: UpdateCompanyManagementDto,
    currentUser: User,
  ): Promise<CompanyWithCertificateDto> {
    this.dealerAccessService.assertDealerOrAdmin(currentUser);
    const company = await this.dealerAccessService.assertCanAccessCompanyById(
      currentUser,
      companyId,
    );

    if (dto.soltec_user_id !== undefined) {
      if (currentUser.role !== Role.ADMIN) {
        throw new ForbiddenException(
          'Solo los administradores pueden asignar o reasignar distribuidores',
        );
      }

      if (dto.soltec_user_id) {
        const targetUser = await this.userRepository.findOne({
          where: { id: dto.soltec_user_id },
        });
        if (!targetUser) {
          throw new BadRequestException(
            'El distribuidor o usuario seleccionado no existe',
          );
        }
        company.soltecUserId = targetUser.id;
      } else {
        company.soltecUserId = null;
      }
    }

    if (dto.expiration_date !== undefined) {
      const normalizedExp = dto.expiration_date || null;
      if (this.normalizeDateOnly(company.expirationDate) !== normalizedExp) {
        company.clientExpirationNotifiedAt = null;
        company.clientExpirationNotifiedFor = null;
      }
      company.expirationDate = normalizedExp;
    }

    await this.companyRepository.save(company);

    const reloaded = await this.companyRepository.findOne({
      where: { id: company.id },
      relations: ['soltecUser'],
    });
    const certificate = await this.findLatestCertificate(company.id);

    return this.mapToCompanyWithCertificateDto(
      reloaded || company,
      certificate,
    );
  }

  async getCompaniesByUserPaginated(
    currentUser: User,
    filterQuery: CompanyFilterQueryDto,
  ): Promise<PaginatedResponseDto<CompanyWithCertificateDto>> {
    const {
      page = 1,
      limit = 10,
      sortBy = 'createdAt',
      sortOrder = 'DESC',
      dato,
      expirationStatus,
      dealerId,
    } = filterQuery;

    const offset = (page - 1) * limit;

    const allowedSortFields = [
      'createdAt',
      'updatedAt',
      'identificationNumber',
      'expirationDate',
      'id',
    ];
    const safeSortBy = allowedSortFields.includes(sortBy)
      ? sortBy
      : 'createdAt';
    const safeSortOrder = sortOrder === 'ASC' ? 'ASC' : 'DESC';

    const queryBuilder = this.companyRepository
      .createQueryBuilder('company')
      .leftJoinAndSelect('company.soltecUser', 'soltecUser')
      .leftJoin('company.user', 'user')
      .where('1 = 1');

    // Filtro estricto por rol de usuario
    if (currentUser.role === Role.DEALER) {
      queryBuilder.andWhere('company.soltec_user_id = :userId', {
        userId: currentUser.id,
      });
    } else if (currentUser.role === Role.USER) {
      if (currentUser.company_document) {
        queryBuilder.andWhere('company.identification_number = :companyDoc', {
          companyDoc: currentUser.company_document,
        });
      } else {
        queryBuilder.andWhere('1 = 0');
      }
    } else if (currentUser.role === Role.ADMIN && dealerId) {
      queryBuilder.andWhere('company.soltec_user_id = :dealerId', {
        dealerId,
      });
    }

    // Aplicar filtros de búsqueda
    if (dato) {
      const cleanDato = dato.replace(/\*/g, '%');
      const searchTerm = cleanDato.includes('%') ? cleanDato : `%${cleanDato}%`;

      queryBuilder.andWhere(
        '(company.identification_number LIKE :searchTerm OR company.merchant_registration LIKE :searchTerm OR user.name LIKE :searchTerm OR user.email LIKE :searchTerm)',
        { searchTerm },
      );
    }

    // Aplicar filtro de vencimiento del cliente
    if (expirationStatus === 'expired') {
      queryBuilder.andWhere(
        'company.expiration_date IS NOT NULL AND company.expiration_date < CURDATE()',
      );
    } else if (expirationStatus === 'expiring_soon') {
      queryBuilder.andWhere(
        'company.expiration_date IS NOT NULL AND company.expiration_date >= CURDATE() AND company.expiration_date <= DATE_ADD(CURDATE(), INTERVAL 7 DAY)',
      );
    } else if (expirationStatus === 'valid') {
      queryBuilder.andWhere(
        'company.expiration_date IS NOT NULL AND company.expiration_date > DATE_ADD(CURDATE(), INTERVAL 7 DAY)',
      );
    } else if (expirationStatus === 'no_date') {
      queryBuilder.andWhere('company.expiration_date IS NULL');
    }

    queryBuilder
      .orderBy(`company.${safeSortBy}`, safeSortOrder)
      .skip(offset)
      .take(limit);

    const [companies, totalItems] = await queryBuilder.getManyAndCount();

    const companiesWithCertificates: CompanyWithCertificateDto[] = [];

    for (const company of companies) {
      const certificate = await this.findLatestCertificate(company.id);

      const companyDto = await this.mapToCompanyWithCertificateDto(
        company,
        certificate,
      );
      companiesWithCertificates.push(companyDto);
    }

    return PaginatedResponseDto.create(
      companiesWithCertificates,
      totalItems,
      page,
      limit,
    );
  }

  async getCompanyWithCertificateById(
    companyId: number,
    currentUser: User,
  ): Promise<CompanyWithCertificateDto | null> {
    let company: Company | null;

    if (currentUser.role === Role.ADMIN) {
      company = await this.companyRepository
        .createQueryBuilder('company')
        .leftJoinAndSelect('company.soltecUser', 'soltecUser')
        .where('company.id = :companyId', { companyId })
        .getOne();
    } else if (currentUser.role === Role.DEALER) {
      company = await this.companyRepository
        .createQueryBuilder('company')
        .leftJoinAndSelect('company.soltecUser', 'soltecUser')
        .where('company.id = :companyId AND company.soltec_user_id = :userId', {
          companyId,
          userId: currentUser.id,
        })
        .getOne();
    } else {
      company = await this.companyRepository
        .createQueryBuilder('company')
        .leftJoinAndSelect('company.soltecUser', 'soltecUser')
        .where(
          'company.id = :companyId AND company.identification_number = :companyDoc',
          {
            companyId,
            companyDoc: currentUser.company_document || '',
          },
        )
        .getOne();
    }

    if (!company) {
      return null;
    }

    const certificate = await this.findLatestCertificate(company.id);

    return this.mapToCompanyWithCertificateDto(company, certificate);
  }

  /**
   * Obtiene la lista de NITs de empresas asignadas a un usuario
   */
  async getAssignedCompanyNits(userId: string): Promise<string[]> {
    return this.dealerAccessService.getAssignedCompanyNits(userId);
  }

  /**
   * Busca una compañía por su NIT con control de acceso por roles
   */
  async getCompanyByNit(
    nit: string,
    currentUser?: User,
  ): Promise<CompanyWithCertificateDto | null> {
    if (!nit || nit.trim() === '') {
      throw new Error('El NIT es requerido');
    }

    const company = await this.companyRepository
      .createQueryBuilder('company')
      .leftJoinAndSelect('company.soltecUser', 'soltecUser')
      .where('company.identification_number = :nit', { nit: nit.trim() })
      .getOne();

    if (!company) {
      return null;
    }

    if (currentUser) {
      if (
        currentUser.role === Role.DEALER &&
        company.soltecUserId !== currentUser.id
      ) {
        throw new ForbiddenException(
          'No tiene permisos para acceder a esta empresa',
        );
      }
      if (
        currentUser.role === Role.USER &&
        company.identificationNumber !== currentUser.company_document
      ) {
        throw new ForbiddenException(
          'No tiene permisos para acceder a esta empresa',
        );
      }
    }

    const certificate = await this.findLatestCertificate(company.id);

    return this.mapToCompanyWithCertificateDto(company, certificate);
  }

  private async findLatestCertificate(
    companyId: number,
  ): Promise<Certificate | null> {
    return this.certificateRepository
      .createQueryBuilder('certificate')
      .where('certificate.company_id = :companyId', { companyId })
      .orderBy('certificate.id', 'DESC')
      .getOne();
  }

  private normalizeDateOnly(value: Date | string | null | undefined): string | null {
    if (!value) {
      return null;
    }
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) {
        return null;
      }
      const year = value.getUTCFullYear();
      const month = String(value.getUTCMonth() + 1).padStart(2, '0');
      const day = String(value.getUTCDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
    const str = String(value).trim();
    const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : null;
  }

  private async mapToCompanyWithCertificateDto(
    company: Company,
    certificate?: Certificate | null,
  ): Promise<CompanyWithCertificateDto> {
    const user = await this.userDianRepository.findOne({
      where: { id: company.userId },
    });

    const tokenDian = user?.apiToken || null;
    const usuarioDian = user?.name || null;
    const userEmail = user?.email || null;

    return {
      id: company.id,
      identificationNumber: company.identificationNumber,
      dv: company.dv,
      typeDocumentIdentificationId: company.typeDocumentIdentificationId,
      typeOrganizationId: company.typeOrganizationId,
      languageId: company.languageId,
      taxId: company.taxId,
      typeOperationId: company.typeOperationId,
      typeRegimeId: company.typeRegimeId,
      typeLiabilityId: company.typeLiabilityId,
      municipalityId: company.municipalityId,
      typeEnvironmentId: company.typeEnvironmentId,
      payrollTypeEnvironmentId: company.payrollTypeEnvironmentId,
      eqdocsTypeEnvironmentId: company.eqdocsTypeEnvironmentId,
      address: company.address,
      phone: company.phone,
      merchantRegistration: company.merchantRegistration,
      state: company.state,
      allowSellerLogin: company.allowSellerLogin,
      imapServer: company.imapServer,
      imapPort: company.imapPort,
      imapUser: company.imapUser,
      imapEncryption: company.imapEncryption,
      imapPassword: company.imapPassword,
      soltecUserId: company.soltecUserId,
      createdAt: company.createdAt,
      updatedAt: company.updatedAt,
      certificateExpirationDate: certificate?.expirationDate || null,
      certificateId: certificate?.id || null,
      certificateName: certificate?.name || null,
      tokenDian,
      usuarioDian,
      userEmail,
      mailHost: user?.mailHost,
      mailPort: user?.mailPort,
      mailUsername: user?.mailUsername,
      mailPassword: user?.mailPassword,
      mailEncryption: user?.mailEncryption,
      mailFromAddress: user?.mailFromAddress,
      mailFromName: user?.mailFromName,
      tokenEmpresa: company.tokenEmpresa,
      tokenPassword: company.tokenPassword,
      expirationDate: this.normalizeDateOnly(company.expirationDate),
      clientExpirationNotifiedAt: company.clientExpirationNotifiedAt || null,
      certificateExpirationNotifiedAt:
        company.certificateExpirationNotifiedAt || null,
      soltecUserName: company.soltecUser?.name || null,
      soltecUserEmail: company.soltecUser?.email || null,
    };
  }

  async getCompanyByTokenEmpresa(
    tokenEmpresa: string,
  ): Promise<CompanyWithCertificateDto | null> {
    const company = await this.companyRepository
      .createQueryBuilder('company')
      .leftJoinAndSelect('company.soltecUser', 'soltecUser')
      .where('company.tokenEmpresa = :tokenEmpresa', { tokenEmpresa })
      .getOne();

    if (!company) {
      return null;
    }

    const certificate = await this.findLatestCertificate(company.id);

    return this.mapToCompanyWithCertificateDto(company, certificate);
  }

  /**
   * Actualiza el icono de la compañía
   * @param companyId ID de la compañía
   * @param iconBase64 Imagen en base64
   */
  async updateCompanyIcon(
    companyId: number,
    iconBase64: string,
  ): Promise<{ success: boolean; message: string }> {
    const company = await this.companyRepository
      .createQueryBuilder('company')
      .leftJoinAndSelect('company.user', 'user')
      .where('company.id = :companyId', { companyId })
      .getOne();

    const externalServerUrl = this.configService.get<string>(
      'EXTERNAL_SERVER_URL',
    );
    if (!company) {
      throw new Error('Compñia no encontrada');
    }

    try {
      const response = await firstValueFrom(
        this.httpService.put<any>(
          `${externalServerUrl}/config/logo`,
          {
            logo: iconBase64.split(',')[1],
          },
          {
            headers: {
              Authorization: `Bearer ${company.user.apiToken}`,
              Accept: 'application/json',
              Connection: 'keep-alive',
              'Accept-Encoding': 'gzip, deflate',
            },
          },
        ),
      );

      if (response?.data?.success === false) {
        throw new Error('Error al actualizar el icono de la compañía');
      }
      return response.data;
    } catch (error) {
      console.log(error);
      throw new Error('Error al actualizar el icono de la compañía');
    }
  }

  /**
   * Obtiene el logo de la compañía desde el servicio apidian
   * @param companyId ID de la compañía
   * @returns Buffer de la imagen del logo
   */
  async getCompanyLogo(companyId: number): Promise<Buffer> {
    const company = await this.companyRepository
      .createQueryBuilder('company')
      .leftJoinAndSelect('company.user', 'user')
      .where('company.id = :companyId', { companyId })
      .getOne();

    if (!company) {
      throw new Error('Compañía no encontrada');
    }

    if (!company.identificationNumber) {
      throw new Error('La compañía no tiene número de identificación (NIT)');
    }

    const externalServerUrl = this.configService.get<string>(
      'EXTERNAL_SERVER_URL',
    );
    if (!externalServerUrl) {
      throw new Error(
        'EXTERNAL_SERVER_URL no está configurada en las variables de entorno',
      );
    }

    const nit = company.identificationNumber;
    const dv = company.dv || '';

    // Construir la URL: /api/invoice/{nit}/{nit}{dv}.jpg
    const logoUrl = `${externalServerUrl.replace('/ubl2.1', '')}/invoice/${nit}/${nit}${dv}.jpg`;

    try {
      const response = await firstValueFrom(
        this.httpService.get(logoUrl, {
          responseType: 'arraybuffer',
          headers: {
            Authorization: `Bearer ${company.user.apiToken}`,
          },
        }),
      );

      return Buffer.from(response.data);
    } catch (error: any) {
      console.log('Error al obtener el logo:', error);
      throw new Error(
        `Error al obtener el logo de la compañía: ${error.message}`,
      );
    }
  }
}
