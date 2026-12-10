import { ForbiddenException } from '@nestjs/common';
import { of } from 'rxjs';
import { CompanyService } from '@/company/application/services/company.service';
import { Role } from '@/auth/domain/enums/role.enum';
import { User } from '@/auth/domain/entities/user.entity';
import { Company } from '@/company/domain/entities/company.entity';

describe('CompanyService - Dealer Quota & Management', () => {
  let service: CompanyService;
  let companyRepo: any;
  let certificateRepo: any;
  let userDianRepo: any;
  let userRepo: any;
  let dealerAccessService: any;
  let httpService: any;
  let configService: any;

  const makeDealer = (maxCompanies: number | null): User =>
    ({
      id: 'dealer-1',
      username: 'dealer1',
      email: 'dealer1@example.com',
      role: Role.DEALER,
      name: 'Dealer One',
      maxCompanies,
    }) as User;

  const sampleDto: any = {
    nit: '900123456',
    digito: '7',
    type_document_identification_id: 6,
    type_organization_id: 1,
    type_regime_id: 1,
    type_liability_id: 14,
    business_name: 'EMPRESA PRUEBA SAS',
    merchant_registration: '123456',
    municipality_id: 149,
    address: 'Calle 123 # 45-67',
    phone: '3001234567',
    email: 'empresa@prueba.com',
    expiration_date: '2026-12-31',
  };

  beforeEach(() => {
    const certQb = {
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(null),
    };

    companyRepo = {
      findOne: jest.fn(),
      save: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    certificateRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(certQb),
    };
    userDianRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 10,
        apiToken: 'dian-tok',
        name: 'EMPRESA PRUEBA SAS',
        email: 'empresa@prueba.com',
      }),
    };
    userRepo = {
      findOne: jest.fn(),
    };
    dealerAccessService = {
      countAssignedCompanies: jest.fn(),
      assertDealerOrAdmin: jest.fn(),
      assertCanAccessCompanyById: jest.fn(),
      getAssignedCompanyNits: jest.fn(),
    };
    httpService = {
      post: jest.fn().mockReturnValue(
        of({
          data: {
            success: true,
            company: { identification_number: '900123456' },
          },
        }),
      ),
    };
    configService = {
      get: jest.fn().mockReturnValue('http://apidian.local/api/ubl2.1'),
    };

    service = new CompanyService(
      companyRepo,
      certificateRepo,
      userDianRepo,
      userRepo,
      dealerAccessService,
      httpService,
      configService,
    );
  });

  it('bloquea creación de nueva empresa cuando el DEALER alcanzó su límite', async () => {
    const dealer = makeDealer(2);
    companyRepo.findOne.mockResolvedValue(null);
    userRepo.findOne.mockResolvedValue(dealer);
    dealerAccessService.countAssignedCompanies.mockResolvedValue(2);

    await expect(
      service.createCompanyInExternalService(sampleDto, dealer),
    ).rejects.toThrow(ForbiddenException);
    expect(httpService.post).not.toHaveBeenCalled();
  });

  it('permite crear empresa cuando el DEALER está por debajo del límite y guarda expirationDate', async () => {
    const dealer = makeDealer(3);
    const savedCompany = {
      id: 55,
      userId: 10,
      identificationNumber: '900123456',
      dv: '7',
      soltecUserId: 'dealer-1',
      tokenEmpresa: 'abc',
      tokenPassword: 'xyz',
      expirationDate: '2026-12-31',
      soltecUser: dealer,
    } as Company;

    companyRepo.findOne
      .mockResolvedValueOnce(null) // existingBefore
      .mockResolvedValueOnce({
        id: 55,
        userId: 10,
        identificationNumber: '900123456',
        dv: '7',
        soltecUserId: null,
        tokenEmpresa: null,
        tokenPassword: null,
        expirationDate: null,
      }) // after external call
      .mockResolvedValueOnce(savedCompany); // reloaded
    userRepo.findOne.mockResolvedValue(dealer);
    dealerAccessService.countAssignedCompanies.mockResolvedValue(1);
    companyRepo.save.mockResolvedValue(savedCompany);

    const res = await service.createCompanyInExternalService(sampleDto, dealer);

    expect(httpService.post).toHaveBeenCalledTimes(1);
    const sentBody = httpService.post.mock.calls[0][1];
    expect(sentBody.expiration_date).toBeUndefined();
    expect(sentBody.soltec_user_id).toBeUndefined();
    expect(res.soltecUserId).toBe('dealer-1');
    expect(res.expirationDate).toBe('2026-12-31');
  });

  it('permite crear empresa cuando maxCompanies es null (ilimitado)', async () => {
    const dealer = makeDealer(null);
    const savedCompany = {
      id: 56,
      userId: 10,
      identificationNumber: '900123456',
      dv: '7',
      soltecUserId: 'dealer-1',
      tokenEmpresa: 'abc',
      tokenPassword: 'xyz',
      expirationDate: '2026-12-31',
      soltecUser: dealer,
    } as Company;

    companyRepo.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 56,
        userId: 10,
        identificationNumber: '900123456',
        dv: '7',
        soltecUserId: null,
        tokenEmpresa: null,
        tokenPassword: null,
        expirationDate: null,
      })
      .mockResolvedValueOnce(savedCompany);
    userRepo.findOne.mockResolvedValue(dealer);
    dealerAccessService.countAssignedCompanies.mockResolvedValue(10);
    companyRepo.save.mockResolvedValue(savedCompany);

    const res = await service.createCompanyInExternalService(sampleDto, dealer);
    expect(res.id).toBe(56);
  });

  it('bloquea al DEALER si intenta actualizar por NIT una empresa que pertenece a otro usuario', async () => {
    const dealer = makeDealer(5);
    companyRepo.findOne.mockResolvedValue({
      id: 99,
      identificationNumber: '900123456',
      soltecUserId: 'other-dealer',
    });

    await expect(
      service.createCompanyInExternalService(sampleDto, dealer),
    ).rejects.toThrow(ForbiddenException);
    expect(httpService.post).not.toHaveBeenCalled();
  });

  it('permite al DEALER actualizar su propia empresa aunque ya haya alcanzado su límite', async () => {
    const dealer = makeDealer(1);
    const ownCompany = {
      id: 55,
      userId: 10,
      identificationNumber: '900123456',
      dv: '7',
      soltecUserId: 'dealer-1',
      tokenEmpresa: 'abc',
      tokenPassword: 'xyz',
      expirationDate: '2026-12-31',
      soltecUser: dealer,
    } as Company;

    companyRepo.findOne
      .mockResolvedValueOnce(ownCompany) // existingBefore
      .mockResolvedValueOnce(ownCompany) // after external call
      .mockResolvedValueOnce(ownCompany); // reloaded
    companyRepo.save.mockResolvedValue(ownCompany);

    const res = await service.createCompanyInExternalService(sampleDto, dealer);
    expect(res.id).toBe(55);
  });

  it('impide que un DEALER reasigne soltec_user_id en updateCompanyManagement', async () => {
    const dealer = makeDealer(5);
    const ownCompany = {
      id: 55,
      soltecUserId: 'dealer-1',
    } as Company;
    dealerAccessService.assertCanAccessCompanyById.mockResolvedValue(
      ownCompany,
    );

    await expect(
      service.updateCompanyManagement(
        55,
        { soltec_user_id: 'other-dealer' },
        dealer,
      ),
    ).rejects.toThrow(ForbiddenException);
  });
});
