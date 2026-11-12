import { Injectable, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, UpdateDateColumn } from 'typeorm';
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
import { Role } from '@/auth/domain/enums/role.enum';

@Injectable()
export class CompanyService {
  constructor(
    @InjectRepository(Company)
    private readonly companyRepository: Repository<Company>,
    @InjectRepository(Certificate)
    private readonly certificateRepository: Repository<Certificate>,
    @InjectRepository(UserDian)
    private readonly userDianRepository: Repository<UserDian>,
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  async createCompanyInExternalService(
    companyData: CreateCompanyExternalDto,
    currentUser: User,
  ): Promise<CompanyWithCertificateDto> {
    try {
      const externalServerUrl = this.configService.get<string>(
        'EXTERNAL_SERVER_URL',
      );

      if (!externalServerUrl) {
        throw new Error(
          'EXTERNAL_SERVER_URL no está configurada en las variables de entorno',
        );
      }

      // Extraer nit y digito del body
      const { nit, digito, ...dataToSend } = companyData;

      // Asignar valores por defecto para los campos de correo si no están presentes
      dataToSend.mail_host = dataToSend.mail_host || 'smtp.zeptomail.com';
      dataToSend.mail_port = dataToSend.mail_port || '587';
      dataToSend.mail_username = dataToSend.mail_username || 'emailapikey';
      dataToSend.mail_password = dataToSend.mail_password || 'wSsVR60irxX3Xax6zTKpIug9nQlQVlnyQBkr31WhuXT/HKzHpcc/xRGbAQ6vT6UaETZvQGNBo+h7yh8I0Dpb3d0lnFsJWSiF9mqRe1U4J3x17qnvhDzIXmtYmxSMLYgNwQRsm2ZpE8wm+g==';
      dataToSend.mail_encryption = dataToSend.mail_encryption || 'tls';
      dataToSend.mail_from_address = dataToSend.mail_from_address || 'facturador@tecnologiaydesarrollo.net';
      dataToSend.mail_from_name = dataToSend.mail_from_name || 'Facturacion Electronica';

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

      // Actualizar solo el soltec_user_id
      existingCompany.soltecUserId = currentUser.id;

      if (existingCompany.tokenEmpresa === null) {
        existingCompany.tokenEmpresa = randomBytes(10).toString('hex');
        existingCompany.tokenPassword = randomBytes(10).toString('hex');
      }

      const updatedCompany = await this.companyRepository.save(existingCompany);

      // Buscar el certificado asociado (si existe)
      const certificate = await this.certificateRepository
        .createQueryBuilder('certificate')
        .where('certificate.company_id = :companyId', {
          companyId: updatedCompany.id,
        })
        .getOne();

      return this.mapToCompanyWithCertificateDto(updatedCompany, certificate);
    } catch (error) {
      console.log(error);

      // Si la respuesta del servidor externo tiene datos de error estructurados
      if (error.response?.data) {
        const errorData = error.response.data;

        console.log('Error data', errorData);
        // Si la respuesta tiene el formato de error de validación esperado
        if (errorData.message && errorData.errors) {
          throw new ExternalValidationException(
            errorData.message,
            errorData.errors,
          );
        }
      }

      // Error genérico si no tiene la estructura esperada
      throw new Error(
        `Error al crear compañía en servicio externo: ${error.response?.data?.message || error.message}`,
      );
    }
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
    } = filterQuery;

    const offset = (page - 1) * limit;

    let queryBuilder = this.companyRepository
      .createQueryBuilder('company')
      .leftJoinAndSelect('company.soltecUser', 'soltecUser')
      .leftJoin('company.user', 'user');

    // Filtro por rol de usuario
    if (currentUser.role !== Role.ADMIN) {
      queryBuilder = queryBuilder.where('company.soltec_user_id = :userId', {
        userId: currentUser.id,
      });
    }

    // Aplicar filtros de búsqueda
    if (dato) {
      const cleanDato = dato.replace(/\*/g, '%');
      const searchTerm = cleanDato.includes('%') ? cleanDato : `%${cleanDato}%`;

      const searchCondition =
        '(company.identification_number LIKE :searchTerm OR company.merchant_registration LIKE :searchTerm OR user.name LIKE :searchTerm OR user.email LIKE :searchTerm)';

      if (currentUser.role !== Role.ADMIN) {
        // Ya hay una condición WHERE para el usuario, agregar AND
        queryBuilder = queryBuilder.andWhere(searchCondition, {
          searchTerm,
        });
      } else {
        // No hay condición WHERE previa, usar WHERE
        queryBuilder = queryBuilder.where(searchCondition, {
          searchTerm,
        });
      }
    }

    queryBuilder = queryBuilder
      .orderBy(`company.${sortBy}`, sortOrder)
      .skip(offset)
      .take(limit);

    const [companies, totalItems] = await queryBuilder.getManyAndCount();

    const companiesWithCertificates: CompanyWithCertificateDto[] = [];

    for (const company of companies) {
      const certificate = await this.certificateRepository
        .createQueryBuilder('certificate')
        .where('certificate.company_id = :companyId', { companyId: company.id })
        .getOne();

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
    // Verificar permisos
    let company: Company;

    if (currentUser.role === Role.ADMIN) {
      company = await this.companyRepository
        .createQueryBuilder('company')
        .leftJoinAndSelect('company.soltecUser', 'soltecUser')
        .where('company.id = :companyId', { companyId })
        .getOne();
    } else {
      company = await this.companyRepository
        .createQueryBuilder('company')
        .leftJoinAndSelect('company.soltecUser', 'soltecUser')
        .where('company.id = :companyId AND company.soltec_user_id = :userId', {
          companyId,
          userId: currentUser.id,
        })
        .getOne();
    }

    if (!company) {
      return null;
    }

    // Buscar el certificado asociado
    const certificate = await this.certificateRepository
      .createQueryBuilder('certificate')
      .where('certificate.company_id = :companyId', { companyId: company.id })
      .getOne();

    return this.mapToCompanyWithCertificateDto(company, certificate);
  }

  /**
   * Obtiene la lista de NITs de empresas asignadas a un usuario
   */
  async getAssignedCompanyNits(userId: string): Promise<string[]> {
    const companies = await this.companyRepository.find({
      select: ['identificationNumber'],
      where: { soltecUserId: userId },
    });
    return companies.map((c) => c.identificationNumber).filter(Boolean);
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

    // Verificar permisos según el rol del usuario
    let company: Company;

    company = await this.companyRepository
      .createQueryBuilder('company')
      .leftJoinAndSelect('company.soltecUser', 'soltecUser')
      .where('company.identification_number = :nit', { nit: nit.trim() })
      .getOne();

    if (!company) {
      return null;
    }

    // Si el usuario es DEALER, solo puede acceder a las empresas asignadas bajo su soltec_user_id
    if (currentUser && currentUser.role === Role.DEALER) {
      if (company.soltecUserId !== currentUser.id) {
        throw new ForbiddenException('No tiene permisos para acceder a esta empresa');
      }
    }

    // Buscar el certificado asociado
    const certificate = await this.certificateRepository
      .createQueryBuilder('certificate')
      .where('certificate.company_id = :companyId', { companyId: company.id })
      .getOne();

    return this.mapToCompanyWithCertificateDto(company, certificate);
  }

  private async mapToCompanyWithCertificateDto(
    company: Company,
    certificate?: Certificate,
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

    const certificate = await this.certificateRepository
      .createQueryBuilder('certificate')
      .where('certificate.company_id = :companyId', { companyId: company.id })
      .getOne();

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
    } catch (error) {
      console.log('Error al obtener el logo:', error);
      throw new Error(
        `Error al obtener el logo de la compañía: ${error.message}`,
      );
    }
  }
}
