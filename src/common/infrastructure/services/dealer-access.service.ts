import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '@/auth/domain/entities/user.entity';
import { UserDian } from '@/auth/domain/entities/userDian.entity';
import { Role } from '@/auth/domain/enums/role.enum';
import { Company } from '@/company/domain/entities/company.entity';

@Injectable()
export class DealerAccessService {
  constructor(
    @InjectRepository(Company)
    private readonly companyRepository: Repository<Company>,
    @InjectRepository(UserDian)
    private readonly userDianRepository: Repository<UserDian>,
  ) {}

  isAdmin(user: User): boolean {
    return user?.role === Role.ADMIN;
  }

  isDealer(user: User): boolean {
    return user?.role === Role.DEALER;
  }

  assertAdmin(user: User): void {
    if (!this.isAdmin(user)) {
      throw new ForbiddenException(
        'Solo los administradores tienen acceso a este recurso',
      );
    }
  }

  assertDealerOrAdmin(user: User): void {
    if (!this.isAdmin(user) && !this.isDealer(user)) {
      throw new ForbiddenException(
        'No tiene permisos para realizar esta operación',
      );
    }
  }

  async getAssignedCompanyNits(dealerId: string): Promise<string[]> {
    const companies = await this.companyRepository.find({
      select: ['identificationNumber'],
      where: { soltecUserId: dealerId },
    });
    return companies.map((c) => c.identificationNumber).filter(Boolean);
  }

  async countAssignedCompanies(dealerId: string): Promise<number> {
    return this.companyRepository.count({
      where: { soltecUserId: dealerId },
    });
  }

  async getAssignedCompaniesCountMap(): Promise<Map<string, number>> {
    const rows = await this.companyRepository
      .createQueryBuilder('company')
      .select('company.soltec_user_id', 'soltecUserId')
      .addSelect('COUNT(*)', 'count')
      .where('company.soltec_user_id IS NOT NULL')
      .groupBy('company.soltec_user_id')
      .getRawMany<{ soltecUserId: string; count: string }>();

    const map = new Map<string, number>();
    for (const row of rows) {
      if (row.soltecUserId) {
        map.set(row.soltecUserId, Number(row.count) || 0);
      }
    }
    return map;
  }

  assertCanAccessCompany(user: User, company: Company | null): void {
    if (!company) {
      throw new NotFoundException('Empresa no encontrada');
    }

    if (this.isAdmin(user)) {
      return;
    }

    if (this.isDealer(user)) {
      if (company.soltecUserId !== user.id) {
        throw new ForbiddenException(
          'No tiene permisos para acceder a esta empresa',
        );
      }
      return;
    }

    if (
      !user.company_document ||
      company.identificationNumber !== user.company_document
    ) {
      throw new ForbiddenException(
        'No tiene permisos para acceder a esta empresa',
      );
    }
  }

  async assertCanAccessCompanyById(
    user: User,
    companyId: number,
  ): Promise<Company> {
    const company = await this.companyRepository.findOne({
      where: { id: companyId },
      relations: ['user', 'soltecUser'],
    });

    this.assertCanAccessCompany(user, company);
    return company;
  }

  async assertCanAccessCompanyByNit(
    user: User,
    nit: string,
  ): Promise<Company> {
    const cleanNit = nit?.trim();
    const company = await this.companyRepository.findOne({
      where: { identificationNumber: cleanNit },
      relations: ['user', 'soltecUser'],
    });

    this.assertCanAccessCompany(user, company);
    return company;
  }

  async assertCanAccessCompanyByApiToken(
    user: User,
    apiToken: string,
  ): Promise<Company> {
    const cleanToken = apiToken?.trim();
    if (!cleanToken) {
      throw new ForbiddenException('Token de empresa requerido');
    }

    const userDian = await this.userDianRepository.findOne({
      where: { apiToken: cleanToken },
    });

    if (!userDian) {
      if (this.isAdmin(user)) {
        throw new NotFoundException(
          'No se encontró una empresa asociada al token proporcionado',
        );
      }
      throw new ForbiddenException(
        'No tiene permisos para acceder a la empresa asociada a este token',
      );
    }

    const company = await this.companyRepository.findOne({
      where: { userId: userDian.id },
      relations: ['user', 'soltecUser'],
    });

    this.assertCanAccessCompany(user, company);
    return company;
  }
}
