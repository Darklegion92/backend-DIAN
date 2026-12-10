import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Company } from '@/company/domain/entities/company.entity';
import { Certificate } from '@/certificates/domain/entities/certificate.entity';
import { User } from '@/auth/domain/entities/user.entity';
import { DealerAccessService } from '@/common/infrastructure/services/dealer-access.service';
import { NotificationMailService } from '@/common/infrastructure/services/notification-mail.service';
import {
  ExpirationReminderType,
  SendExpirationReminderDto,
} from '@/company/presentation/dtos/send-expiration-reminder.dto';

export interface BatchExpirationCheckDetail {
  companyId: number;
  nit: string;
  companyName: string;
  status: 'sent' | 'skipped' | 'failed';
  reasons: string[];
  recipient?: string;
  error?: string;
}

export interface BatchExpirationCheckResult {
  checked: number;
  sent: number;
  skipped: number;
  failed: number;
  details: BatchExpirationCheckDetail[];
}

export interface ManualExpirationReminderResult {
  success: boolean;
  message: string;
  sentTo: string;
  cc: string | null;
  type: ExpirationReminderType;
  sentAt: string;
}

@Injectable()
export class CompanyExpirationNotificationService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    CompanyExpirationNotificationService.name,
  );
  private initialTimer: NodeJS.Timeout | null = null;
  private intervalTimer: NodeJS.Timeout | null = null;

  constructor(
    @InjectRepository(Company)
    private readonly companyRepository: Repository<Company>,
    @InjectRepository(Certificate)
    private readonly certificateRepository: Repository<Certificate>,
    private readonly dealerAccessService: DealerAccessService,
    private readonly notificationMailService: NotificationMailService,
    private readonly configService: ConfigService,
  ) {}

  onModuleInit(): void {
    const enabled =
      this.configService.get<string>('EXPIRATION_REMINDERS_ENABLED') !==
      'false';
    if (!enabled || process.env.NODE_ENV === 'test') {
      return;
    }

    // Ejecutar una revisión inicial 60 segundos después del arranque y luego cada 6 horas
    this.initialTimer = setTimeout(() => {
      this.checkAndSendUpcomingExpirationReminders(7).catch((err) => {
        this.logger.error(
          `Error en revisión inicial de vencimientos: ${err?.message || err}`,
        );
      });
    }, 60 * 1000);
    this.initialTimer.unref();

    const sixHoursMs = 6 * 60 * 60 * 1000;
    this.intervalTimer = setInterval(() => {
      this.checkAndSendUpcomingExpirationReminders(7).catch((err) => {
        this.logger.error(
          `Error en revisión periódica de vencimientos: ${err?.message || err}`,
        );
      });
    }, sixHoursMs);
    this.intervalTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }

  getTodayYmdBogota(): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
    }).format(new Date());
  }

  toYmd(value: Date | string | null | undefined): string | null {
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

  diffCalendarDays(targetYmd: string, baseYmd: string): number {
    const [ty, tm, td] = targetYmd.split('-').map(Number);
    const [by, bm, bd] = baseYmd.split('-').map(Number);
    const targetUtc = Date.UTC(ty, tm - 1, td);
    const baseUtc = Date.UTC(by, bm - 1, bd);
    return Math.round((targetUtc - baseUtc) / (1000 * 60 * 60 * 24));
  }

  private formatSpanishDate(ymd: string): string {
    const [year, month, day] = ymd.split('-').map(Number);
    const utcDate = new Date(Date.UTC(year, month - 1, day));
    return new Intl.DateTimeFormat('es-CO', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(utcDate);
  }

  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private buildReminderHtml(params: {
    companyName: string;
    nit: string;
    dv?: string | null;
    clientExpirationYmd?: string | null;
    clientDaysLeft?: number | null;
    certificateExpirationYmd?: string | null;
    certificateDaysLeft?: number | null;
    certificateName?: string | null;
    customMessage?: string;
    dealerName?: string | null;
  }): { subject: string; html: string } {
    const nitFormatted = params.dv
      ? `${params.nit}-${params.dv}`
      : params.nit;
    const hasClient = !!params.clientExpirationYmd;
    const hasCert = !!params.certificateExpirationYmd;

    let subject = `Recordatorio de vencimiento - ${params.companyName} (${nitFormatted})`;
    if (hasClient && hasCert) {
      subject = `Recordatorio: Vencimiento de servicio y certificado digital - ${params.companyName}`;
    } else if (hasClient) {
      subject = `Recordatorio: Próximo vencimiento de servicio - ${params.companyName}`;
    } else if (hasCert) {
      subject = `Recordatorio: Próximo vencimiento de certificado digital - ${params.companyName}`;
    }

    const formatRemaining = (days: number | null | undefined): string => {
      if (days === null || days === undefined) return '';
      if (days < 0) return `Vencido hace ${Math.abs(days)} día(s)`;
      if (days === 0) return 'Vence hoy';
      if (days === 1) return 'Vence en 1 día';
      return `Vence en ${days} días`;
    };

    const blocks: string[] = [];

    if (params.clientExpirationYmd) {
      const remainingText = formatRemaining(params.clientDaysLeft);
      blocks.push(`
        <div style="background-color: #ffffff; padding: 16px; border-left: 5px solid #f67615; margin: 16px 0;">
          <h3 style="margin: 0 0 8px 0; color: #f67615;">Vencimiento de Servicio / Cliente</h3>
          <p style="margin: 4px 0;"><strong>Fecha de vencimiento:</strong> ${this.formatSpanishDate(params.clientExpirationYmd)} (${params.clientExpirationYmd})</p>
          ${remainingText ? `<p style="margin: 4px 0;"><strong>Estado:</strong> ${remainingText}</p>` : ''}
        </div>
      `);
    }

    if (params.certificateExpirationYmd) {
      const remainingText = formatRemaining(params.certificateDaysLeft);
      blocks.push(`
        <div style="background-color: #ffffff; padding: 16px; border-left: 5px solid #2563eb; margin: 16px 0;">
          <h3 style="margin: 0 0 8px 0; color: #2563eb;">Vencimiento de Certificado Digital</h3>
          ${params.certificateName ? `<p style="margin: 4px 0;"><strong>Certificado:</strong> ${this.escapeHtml(params.certificateName)}</p>` : ''}
          <p style="margin: 4px 0;"><strong>Fecha de vencimiento:</strong> ${this.formatSpanishDate(params.certificateExpirationYmd)} (${params.certificateExpirationYmd})</p>
          ${remainingText ? `<p style="margin: 4px 0;"><strong>Estado:</strong> ${remainingText}</p>` : ''}
        </div>
      `);
    }

    const customHtml = params.customMessage?.trim()
      ? `<div style="background-color: #fff7ed; border: 1px solid #fed7aa; padding: 14px; border-radius: 6px; margin: 16px 0;">
           <p style="margin: 0; white-space: pre-line;">${this.escapeHtml(params.customMessage.trim())}</p>
         </div>`
      : '';

    const html = `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 620px; margin: 20px auto; border: 1px solid #ddd; border-radius: 10px; overflow: hidden;">
        <div style="background-color: #e75c0b; color: white; padding: 20px; text-align: center;">
          <h1 style="margin: 0; font-size: 20px;">Recordatorio de Vencimiento</h1>
        </div>
        <div style="padding: 25px; background-color: #f9f9f9;">
          <p>Estimado(a) <strong>${this.escapeHtml(params.companyName)}</strong> (NIT: ${this.escapeHtml(nitFormatted)}),</p>
          <p>Le recordamos con anticipación las próximas fechas de vencimiento registradas para su cuenta de facturación electrónica:</p>
          ${blocks.join('')}
          ${customHtml}
          <p>Por favor gestione la renovación oportuna para evitar interrupciones en la emisión de sus documentos electrónicos.</p>
          ${params.dealerName ? `<p style="font-size: 13px; color: #555;">Distribuidor asignado: <strong>${this.escapeHtml(params.dealerName)}</strong></p>` : ''}
          <p>Atentamente,<br/><strong>SOLTEC - Tecnología y Desarrollo</strong></p>
        </div>
        <div style="background-color: #f2f2f2; color: #666; padding: 15px; text-align: center; font-size: 12px;">
          <p style="margin: 0;">Este es un correo electrónico de notificación preventiva.</p>
          <p style="margin: 4px 0 0 0;">&copy; ${new Date().getFullYear()} SOLTEC - Tecnología y Desarrollo. Todos los derechos reservados.</p>
        </div>
      </div>
    `;

    return { subject, html };
  }

  async checkAndSendUpcomingExpirationReminders(
    daysAhead: number = 7,
  ): Promise<BatchExpirationCheckResult> {
    const todayYmd = this.getTodayYmdBogota();
    const companies = await this.companyRepository.find({
      where: { state: true },
      relations: ['user', 'soltecUser'],
    });

    const result: BatchExpirationCheckResult = {
      checked: companies.length,
      sent: 0,
      skipped: 0,
      failed: 0,
      details: [],
    };

    for (const company of companies) {
      const latestCertificate = await this.certificateRepository.findOne({
        where: { companyId: company.id },
        order: { id: 'DESC' },
      });

      const clientExpYmd = this.toYmd(company.expirationDate);
      const clientDaysLeft = clientExpYmd
        ? this.diffCalendarDays(clientExpYmd, todayYmd)
        : null;
      const clientNotifiedForYmd = this.toYmd(
        company.clientExpirationNotifiedFor,
      );
      const shouldNotifyClient =
        clientExpYmd !== null &&
        clientDaysLeft !== null &&
        clientDaysLeft >= 0 &&
        clientDaysLeft <= daysAhead &&
        clientNotifiedForYmd !== clientExpYmd;

      const certExpYmd = this.toYmd(latestCertificate?.expirationDate);
      const certDaysLeft = certExpYmd
        ? this.diffCalendarDays(certExpYmd, todayYmd)
        : null;
      const certNotifiedForYmd = this.toYmd(
        company.certificateExpirationNotifiedFor,
      );
      const shouldNotifyCert =
        certExpYmd !== null &&
        certDaysLeft !== null &&
        certDaysLeft >= 0 &&
        certDaysLeft <= daysAhead &&
        certNotifiedForYmd !== certExpYmd;

      if (!shouldNotifyClient && !shouldNotifyCert) {
        continue;
      }

      const reasons: string[] = [];
      if (shouldNotifyClient) {
        reasons.push(`client_expiring_${clientExpYmd}`);
      }
      if (shouldNotifyCert) {
        reasons.push(`certificate_expiring_${certExpYmd}`);
      }

      const companyName =
        company.user?.name ||
        company.merchantRegistration ||
        company.identificationNumber;
      const recipient = company.user?.email || company.soltecUser?.email;

      if (!recipient) {
        result.skipped++;
        result.details.push({
          companyId: company.id,
          nit: company.identificationNumber,
          companyName,
          status: 'skipped',
          reasons,
          error: 'Sin correo electrónico registrado',
        });
        continue;
      }

      const cc =
        company.soltecUser?.email &&
        company.soltecUser.email.toLowerCase() !== recipient.toLowerCase()
          ? company.soltecUser.email
          : undefined;

      const { subject, html } = this.buildReminderHtml({
        companyName,
        nit: company.identificationNumber,
        dv: company.dv,
        clientExpirationYmd: shouldNotifyClient ? clientExpYmd : null,
        clientDaysLeft: shouldNotifyClient ? clientDaysLeft : null,
        certificateExpirationYmd: shouldNotifyCert ? certExpYmd : null,
        certificateDaysLeft: shouldNotifyCert ? certDaysLeft : null,
        certificateName: latestCertificate?.name || null,
        dealerName: company.soltecUser?.name || null,
      });

      try {
        await this.notificationMailService.sendExpirationReminderEmail({
          to: recipient,
          cc,
          subject,
          html,
          companyMailConfig: company.user,
        });

        const now = new Date();
        if (shouldNotifyClient && clientExpYmd) {
          company.clientExpirationNotifiedAt = now;
          company.clientExpirationNotifiedFor = clientExpYmd;
        }
        if (shouldNotifyCert && certExpYmd) {
          company.certificateExpirationNotifiedAt = now;
          company.certificateExpirationNotifiedFor = certExpYmd;
        }
        await this.companyRepository.save(company);

        result.sent++;
        result.details.push({
          companyId: company.id,
          nit: company.identificationNumber,
          companyName,
          status: 'sent',
          reasons,
          recipient,
        });
      } catch (err: any) {
        result.failed++;
        result.details.push({
          companyId: company.id,
          nit: company.identificationNumber,
          companyName,
          status: 'failed',
          reasons,
          recipient,
          error: err?.message || 'Error al enviar correo',
        });
      }
    }

    return result;
  }

  async sendManualExpirationReminder(
    companyId: number,
    dto: SendExpirationReminderDto,
    currentUser: User,
  ): Promise<ManualExpirationReminderResult> {
    this.dealerAccessService.assertDealerOrAdmin(currentUser);
    const company = await this.dealerAccessService.assertCanAccessCompanyById(
      currentUser,
      companyId,
    );

    const latestCertificate = await this.certificateRepository.findOne({
      where: { companyId: company.id },
      order: { id: 'DESC' },
    });

    const todayYmd = this.getTodayYmdBogota();
    const clientExpYmd = this.toYmd(company.expirationDate);
    const certExpYmd = this.toYmd(latestCertificate?.expirationDate);

    const includeClient =
      dto.type === ExpirationReminderType.CLIENT ||
      dto.type === ExpirationReminderType.BOTH;
    const includeCert =
      dto.type === ExpirationReminderType.CERTIFICATE ||
      dto.type === ExpirationReminderType.BOTH;

    if (dto.type === ExpirationReminderType.CLIENT && !clientExpYmd) {
      throw new BadRequestException(
        'La empresa no tiene una fecha de vencimiento de cliente asignada',
      );
    }

    if (dto.type === ExpirationReminderType.CERTIFICATE && !certExpYmd) {
      throw new BadRequestException(
        'La empresa no tiene un certificado con fecha de vencimiento registrada',
      );
    }

    if (
      dto.type === ExpirationReminderType.BOTH &&
      !clientExpYmd &&
      !certExpYmd
    ) {
      throw new BadRequestException(
        'La empresa no tiene fechas de vencimiento registradas para cliente ni certificado',
      );
    }

    const to =
      dto.recipientEmail?.trim() ||
      company.user?.email ||
      company.soltecUser?.email;

    if (!to) {
      throw new BadRequestException(
        'No se encontró un correo electrónico destinatario para esta empresa',
      );
    }

    let cc = dto.ccEmail?.trim();
    if (!cc && dto.includeDealerCopy && company.soltecUser?.email) {
      cc = company.soltecUser.email;
    }
    if (cc && cc.toLowerCase() === to.toLowerCase()) {
      cc = undefined;
    }

    const companyName =
      company.user?.name ||
      company.merchantRegistration ||
      company.identificationNumber;

    const sendClientYmd = includeClient ? clientExpYmd : null;
    const sendCertYmd = includeCert ? certExpYmd : null;

    const { subject, html } = this.buildReminderHtml({
      companyName,
      nit: company.identificationNumber,
      dv: company.dv,
      clientExpirationYmd: sendClientYmd,
      clientDaysLeft: sendClientYmd
        ? this.diffCalendarDays(sendClientYmd, todayYmd)
        : null,
      certificateExpirationYmd: sendCertYmd,
      certificateDaysLeft: sendCertYmd
        ? this.diffCalendarDays(sendCertYmd, todayYmd)
        : null,
      certificateName: latestCertificate?.name || null,
      customMessage: dto.customMessage,
      dealerName: company.soltecUser?.name || null,
    });

    const mailResult =
      await this.notificationMailService.sendExpirationReminderEmail({
        to,
        cc,
        subject,
        html,
        companyMailConfig: company.user,
      });

    const now = new Date();
    if (sendClientYmd) {
      company.clientExpirationNotifiedAt = now;
      company.clientExpirationNotifiedFor = sendClientYmd;
    }
    if (sendCertYmd) {
      company.certificateExpirationNotifiedAt = now;
      company.certificateExpirationNotifiedFor = sendCertYmd;
    }
    await this.companyRepository.save(company);

    return {
      success: true,
      message: 'Recordatorio de vencimiento enviado exitosamente',
      sentTo: mailResult.to,
      cc: mailResult.cc || null,
      type: dto.type,
      sentAt: now.toISOString(),
    };
  }
}
