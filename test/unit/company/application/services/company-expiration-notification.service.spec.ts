import { BadRequestException } from '@nestjs/common';
import { CompanyExpirationNotificationService } from '@/company/application/services/company-expiration-notification.service';
import { ExpirationReminderType } from '@/company/presentation/dtos/send-expiration-reminder.dto';
import { Role } from '@/auth/domain/enums/role.enum';
import { User } from '@/auth/domain/entities/user.entity';

describe('CompanyExpirationNotificationService', () => {
  let service: CompanyExpirationNotificationService;
  let companyRepo: any;
  let certificateRepo: any;
  let dealerAccessService: any;
  let notificationMailService: any;
  let configService: any;

  const addDaysYmd = (baseYmd: string, days: number): string => {
    const [y, m, d] = baseYmd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  };

  beforeEach(() => {
    companyRepo = {
      find: jest.fn(),
      save: jest.fn().mockImplementation((c) => Promise.resolve(c)),
    };
    certificateRepo = {
      findOne: jest.fn(),
    };
    dealerAccessService = {
      assertDealerOrAdmin: jest.fn(),
      assertCanAccessCompanyById: jest.fn(),
    };
    notificationMailService = {
      sendExpirationReminderEmail: jest.fn().mockResolvedValue({
        sent: true,
        messageId: 'msg-1',
        to: 'cliente@empresa.com',
        cc: 'dealer@soltec.com',
      }),
    };
    configService = {
      get: jest.fn().mockReturnValue('false'),
    };

    service = new CompanyExpirationNotificationService(
      companyRepo,
      certificateRepo,
      dealerAccessService,
      notificationMailService,
      configService,
    );
  });

  it('envía un correo consolidado cuando cliente y certificado vencen dentro de 7 días', async () => {
    jest.spyOn(service, 'getTodayYmdBogota').mockReturnValue('2026-12-04');
    const clientExp = addDaysYmd('2026-12-04', 7);
    const certExp = addDaysYmd('2026-12-04', 5);

    const company: any = {
      id: 1,
      identificationNumber: '900123456',
      dv: '7',
      merchantRegistration: 'EMPRESA DEMO',
      state: true,
      expirationDate: clientExp,
      clientExpirationNotifiedAt: null,
      clientExpirationNotifiedFor: null,
      certificateExpirationNotifiedAt: null,
      certificateExpirationNotifiedFor: null,
      user: {
        name: 'EMPRESA DEMO SAS',
        email: 'cliente@empresa.com',
      },
      soltecUser: {
        name: 'Dealer Uno',
        email: 'dealer@soltec.com',
      },
    };

    companyRepo.find.mockResolvedValue([company]);
    certificateRepo.findOne.mockResolvedValue({
      id: 10,
      companyId: 1,
      name: '900123456.p12',
      expirationDate: `${certExp}T23:59:59Z`,
    });

    const result = await service.checkAndSendUpcomingExpirationReminders(7);

    expect(result.sent).toBe(1);
    expect(result.details[0].reasons).toEqual([
      `client_expiring_${clientExp}`,
      `certificate_expiring_${certExp}`,
    ]);
    expect(
      notificationMailService.sendExpirationReminderEmail,
    ).toHaveBeenCalledTimes(1);
    const mailCall =
      notificationMailService.sendExpirationReminderEmail.mock.calls[0][0];
    expect(mailCall.to).toBe('cliente@empresa.com');
    expect(mailCall.cc).toBe('dealer@soltec.com');
    expect(mailCall.html).toContain('Vencimiento de Servicio / Cliente');
    expect(mailCall.html).toContain('Vencimiento de Certificado Digital');
    expect(company.clientExpirationNotifiedFor).toBe(clientExp);
    expect(company.certificateExpirationNotifiedFor).toBe(certExp);
  });

  it('no reenvía correo si ya fue notificado para la misma fecha de vencimiento', async () => {
    jest.spyOn(service, 'getTodayYmdBogota').mockReturnValue('2026-12-04');
    const clientExp = '2026-12-10';

    companyRepo.find.mockResolvedValue([
      {
        id: 2,
        identificationNumber: '900999888',
        state: true,
        expirationDate: clientExp,
        clientExpirationNotifiedFor: clientExp,
        certificateExpirationNotifiedFor: null,
        user: { name: 'YA NOTIFICADA', email: 'ya@empresa.com' },
        soltecUser: null,
      },
    ]);
    certificateRepo.findOne.mockResolvedValue(null);

    const result = await service.checkAndSendUpcomingExpirationReminders(7);
    expect(result.sent).toBe(0);
    expect(
      notificationMailService.sendExpirationReminderEmail,
    ).not.toHaveBeenCalled();
  });

  it('no notifica fechas que vencen en más de 7 días', async () => {
    jest.spyOn(service, 'getTodayYmdBogota').mockReturnValue('2026-12-04');

    companyRepo.find.mockResolvedValue([
      {
        id: 3,
        identificationNumber: '900555444',
        state: true,
        expirationDate: '2026-12-15', // 11 días
        clientExpirationNotifiedFor: null,
        certificateExpirationNotifiedFor: null,
        user: { name: 'LEJANA', email: 'lejana@empresa.com' },
        soltecUser: null,
      },
    ]);
    certificateRepo.findOne.mockResolvedValue(null);

    const result = await service.checkAndSendUpcomingExpirationReminders(7);
    expect(result.sent).toBe(0);
  });

  it('permite envío manual de recordatorio y actualiza marcas de notificación', async () => {
    jest.spyOn(service, 'getTodayYmdBogota').mockReturnValue('2026-12-04');
    const dealer = { id: 'dealer-1', role: Role.DEALER } as User;
    const company: any = {
      id: 4,
      identificationNumber: '900111222',
      dv: '1',
      merchantRegistration: 'MANUAL SAS',
      expirationDate: '2026-12-11',
      user: { name: 'MANUAL SAS', email: 'cliente@manual.com' },
      soltecUser: { name: 'Dealer', email: 'dealer@soltec.com' },
    };

    dealerAccessService.assertCanAccessCompanyById.mockResolvedValue(company);
    certificateRepo.findOne.mockResolvedValue({
      id: 22,
      companyId: 4,
      name: 'cert.p12',
      expirationDate: '2026-12-10',
    });

    const res = await service.sendManualExpirationReminder(
      4,
      {
        type: ExpirationReminderType.BOTH,
        includeDealerCopy: true,
        customMessage: 'Renovar antes del viernes.',
      },
      dealer,
    );

    expect(res.success).toBe(true);
    expect(company.clientExpirationNotifiedFor).toBe('2026-12-11');
    expect(company.certificateExpirationNotifiedFor).toBe('2026-12-10');
    expect(
      notificationMailService.sendExpirationReminderEmail,
    ).toHaveBeenCalledTimes(1);
  });

  it('lanza BadRequestException en envío manual si no hay fecha configurada para el tipo solicitado', async () => {
    const dealer = { id: 'dealer-1', role: Role.DEALER } as User;
    dealerAccessService.assertCanAccessCompanyById.mockResolvedValue({
      id: 5,
      identificationNumber: '900000111',
      expirationDate: null,
      user: { email: 'a@b.com' },
    });
    certificateRepo.findOne.mockResolvedValue(null);

    await expect(
      service.sendManualExpirationReminder(
        5,
        { type: ExpirationReminderType.CLIENT },
        dealer,
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
