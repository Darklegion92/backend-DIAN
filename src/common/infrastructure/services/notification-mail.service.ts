import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserDian } from '@/auth/domain/entities/userDian.entity';
import { EmailBlackList } from '@/system/domain/entities/email-black-list.entity';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const nodemailer = require('nodemailer');

export interface ExpirationReminderEmailParams {
  to: string;
  cc?: string;
  subject: string;
  html: string;
  companyMailConfig?: Partial<UserDian> | null;
}

export interface ExpirationReminderEmailResult {
  sent: boolean;
  messageId?: string;
  to: string;
  cc?: string;
}

@Injectable()
export class NotificationMailService {
  private readonly logger = new Logger(NotificationMailService.name);

  constructor(
    private readonly configService: ConfigService,
    @InjectRepository(EmailBlackList)
    private readonly emailBlackListRepository: Repository<EmailBlackList>,
  ) {}

  async isEmailBlacklisted(email: string): Promise<boolean> {
    if (!email) {
      return false;
    }
    const entry = await this.emailBlackListRepository.findOne({
      where: { email: email.trim().toLowerCase(), banned: true },
    });
    return !!entry;
  }

  async sendExpirationReminderEmail(
    params: ExpirationReminderEmailParams,
  ): Promise<ExpirationReminderEmailResult> {
    const to = params.to?.trim();
    if (!to) {
      throw new BadRequestException(
        'No se especificó un correo destinatario válido',
      );
    }

    if (await this.isEmailBlacklisted(to)) {
      throw new BadRequestException(
        `El correo destinatario (${to}) se encuentra en la lista negra`,
      );
    }

    let cc = params.cc?.trim();
    if (cc) {
      if (cc.toLowerCase() === to.toLowerCase() || (await this.isEmailBlacklisted(cc))) {
        cc = undefined;
      }
    }

    const host =
      this.configService.get<string>('MAIL_HOST') ||
      params.companyMailConfig?.mailHost ||
      'smtp.zeptomail.com';
    const port = Number(
      this.configService.get<string>('MAIL_PORT') ||
        params.companyMailConfig?.mailPort ||
        '587',
    );
    const user =
      this.configService.get<string>('MAIL_USERNAME') ||
      params.companyMailConfig?.mailUsername ||
      'emailapikey';
    const pass =
      this.configService.get<string>('MAIL_PASSWORD') ||
      params.companyMailConfig?.mailPassword ||
      'wSsVR60irxX3Xax6zTKpIug9nQlQVlnyQBkr31WhuXT/HKzHpcc/xRGbAQ6vT6UaETZvQGNBo+h7yh8I0Dpb3d0lnFsJWSiF9mqRe1U4J3x17qnvhDzIXmtYmxSMLYgNwQRsm2ZpE8wm+g==';
    const encryption = (
      this.configService.get<string>('MAIL_ENCRYPTION') ||
      params.companyMailConfig?.mailEncryption ||
      'tls'
    ).toLowerCase();
    const fromAddress =
      this.configService.get<string>('MAIL_FROM_ADDRESS') ||
      params.companyMailConfig?.mailFromAddress ||
      'facturador@tecnologiaydesarrollo.net';
    const fromName =
      this.configService.get<string>('MAIL_FROM_NAME') ||
      params.companyMailConfig?.mailFromName ||
      'Facturacion Electronica';

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465 || encryption === 'ssl',
      auth: {
        user,
        pass,
      },
      tls: {
        rejectUnauthorized: false,
      },
    });

    const info = await transporter.sendMail({
      from: `"${fromName}" <${fromAddress}>`,
      to,
      ...(cc ? { cc } : {}),
      subject: params.subject,
      html: params.html,
    });

    this.logger.log(
      `Recordatorio enviado a ${to}${cc ? ` (CC: ${cc})` : ''} - MessageId: ${info?.messageId || 'N/A'}`,
    );

    return {
      sent: true,
      messageId: info?.messageId,
      to,
      cc,
    };
  }
}
