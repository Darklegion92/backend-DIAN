import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DealerAccessService } from '@/common/infrastructure/services/dealer-access.service';
import { Role } from '@/auth/domain/enums/role.enum';
import { User } from '@/auth/domain/entities/user.entity';
import { Company } from '@/company/domain/entities/company.entity';
import { UserDian } from '@/auth/domain/entities/userDian.entity';

describe('DealerAccessService', () => {
  let service: DealerAccessService;
  let companyRepo: {
    find: jest.Mock;
    findOne: jest.Mock;
    count: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let userDianRepo: {
    findOne: jest.Mock;
  };

  const makeUser = (overrides: Partial<User> = {}): User =>
    ({
      id: 'dealer-1',
      username: 'dealer1',
      email: 'dealer1@example.com',
      password: 'hash',
      name: 'Dealer One',
      role: Role.DEALER,
      company_document: '',
      first_name_person_responsible: '',
      last_name_person_responsible: '',
      job_title_person_responsible: '',
      organization_department_person_responsible: '',
      document_person_responsible: '',
      maxCompanies: 5,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    }) as User;

  const makeCompany = (overrides: Partial<Company> = {}): Company =>
    ({
      id: 10,
      userId: 100,
      identificationNumber: '900123456',
      dv: '7',
      soltecUserId: 'dealer-1',
      ...overrides,
    }) as Company;

  beforeEach(() => {
    companyRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      count: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    userDianRepo = {
      findOne: jest.fn(),
    };
    service = new DealerAccessService(
      companyRepo as any,
      userDianRepo as any,
    );
  });

  it('permite acceso completo al rol ADMIN', async () => {
    const admin = makeUser({ id: 'admin-1', role: Role.ADMIN });
    const company = makeCompany({ soltecUserId: 'other-dealer' });
    companyRepo.findOne.mockResolvedValue(company);

    await expect(
      service.assertCanAccessCompanyById(admin, 10),
    ).resolves.toEqual(company);
  });

  it('permite acceso al DEALER si es dueño de la empresa', async () => {
    const dealer = makeUser({ id: 'dealer-1', role: Role.DEALER });
    const company = makeCompany({ soltecUserId: 'dealer-1' });
    companyRepo.findOne.mockResolvedValue(company);

    await expect(
      service.assertCanAccessCompanyByNit(dealer, '900123456'),
    ).resolves.toEqual(company);
  });

  it('rechaza con ForbiddenException cuando el DEALER intenta acceder a empresa de otro', async () => {
    const dealer = makeUser({ id: 'dealer-1', role: Role.DEALER });
    const company = makeCompany({ soltecUserId: 'dealer-2' });
    companyRepo.findOne.mockResolvedValue(company);

    await expect(
      service.assertCanAccessCompanyById(dealer, 10),
    ).rejects.toThrow(ForbiddenException);
  });

  it('valida acceso por API token contra la empresa asignada al DEALER', async () => {
    const dealer = makeUser({ id: 'dealer-1', role: Role.DEALER });
    const userDian = { id: 100, apiToken: 'tok-abc' } as UserDian;
    const ownedCompany = makeCompany({ userId: 100, soltecUserId: 'dealer-1' });
    const otherCompany = makeCompany({ userId: 100, soltecUserId: 'dealer-2' });

    userDianRepo.findOne.mockResolvedValue(userDian);
    companyRepo.findOne.mockResolvedValue(ownedCompany);

    await expect(
      service.assertCanAccessCompanyByApiToken(dealer, 'tok-abc'),
    ).resolves.toEqual(ownedCompany);

    companyRepo.findOne.mockResolvedValue(otherCompany);
    await expect(
      service.assertCanAccessCompanyByApiToken(dealer, 'tok-abc'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('lanza NotFoundException cuando ADMIN busca una empresa inexistente', async () => {
    const admin = makeUser({ id: 'admin-1', role: Role.ADMIN });
    companyRepo.findOne.mockResolvedValue(null);

    await expect(
      service.assertCanAccessCompanyById(admin, 999),
    ).rejects.toThrow(NotFoundException);
  });

  it('restringe el acceso de USER solo a su company_document', () => {
    const user = makeUser({
      id: 'user-1',
      role: Role.USER,
      company_document: '900123456',
    });
    const own = makeCompany({ identificationNumber: '900123456' });
    const other = makeCompany({ identificationNumber: '800999888' });

    expect(() => service.assertCanAccessCompany(user, own)).not.toThrow();
    expect(() => service.assertCanAccessCompany(user, other)).toThrow(
      ForbiddenException,
    );
  });
});
