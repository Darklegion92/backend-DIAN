import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import {
  BranchCredentialsPayload,
  MaskedBranchCredentials,
} from '../../domain/interfaces/branch-service-contract.interface';

@Injectable()
export class CredentialsCryptoService {
  private readonly key: Buffer;
  private readonly algorithm = 'aes-256-gcm';

  constructor(private readonly configService: ConfigService) {
    const secret =
      this.configService.get<string>('RADIAN_CREDENTIALS_SECRET') ||
      this.configService.get<string>('JWT_SECRET') ||
      'radian-automation-default-secret-key';
    this.key = createHash('sha256').update(secret).digest();
  }

  encrypt(payload: BranchCredentialsPayload): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv(this.algorithm, this.key, iv);
    const json = JSON.stringify(payload || {});
    const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  decrypt(cipherText: string): BranchCredentialsPayload {
    if (!cipherText) {
      return {};
    }

    const parts = cipherText.split(':');
    if (parts.length !== 3) {
      throw new Error('Formato de credenciales cifradas inválido');
    }

    const [ivHex, authTagHex, encryptedHex] = parts;
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    const encrypted = Buffer.from(encryptedHex, 'hex');

    const decipher = createDecipheriv(this.algorithm, this.key, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8')) as BranchCredentialsPayload;
  }

  maskCredentials(payload: BranchCredentialsPayload): MaskedBranchCredentials {
    const username = payload.username
      ? payload.username.length > 3
        ? `${payload.username.slice(0, 3)}***`
        : '***'
      : undefined;

    return {
      username,
      hasPassword: Boolean(payload.password && payload.password.length > 0),
      hasToken: Boolean(payload.token && payload.token.length > 0),
      hasApiKey: Boolean(payload.apiKey && payload.apiKey.length > 0),
      headerName: payload.headerName,
    };
  }
}
