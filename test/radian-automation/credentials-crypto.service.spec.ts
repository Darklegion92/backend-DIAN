import { ConfigService } from '@nestjs/config';
import { CredentialsCryptoService } from '@/radian-automation/infrastructure/services/credentials-crypto.service';

describe('CredentialsCryptoService', () => {
  let service: CredentialsCryptoService;

  beforeEach(() => {
    const configService = {
      get: jest.fn((key: string) =>
        key === 'RADIAN_CREDENTIALS_SECRET' ? 'super-secret-radian-key-32chars' : undefined,
      ),
    } as unknown as ConfigService;
    service = new CredentialsCryptoService(configService);
  });

  it('should encrypt and decrypt branch credentials using AES-256-GCM with unique IVs', () => {
    const payload = {
      username: 'sucursal_campina',
      password: 'PasswordSegura123!',
    };

    const encrypted1 = service.encrypt(payload);
    const encrypted2 = service.encrypt(payload);

    expect(encrypted1).not.toEqual(encrypted2);
    expect(encrypted1.split(':')).toHaveLength(3);
    expect(encrypted1).not.toContain('PasswordSegura123!');

    const decrypted = service.decrypt(encrypted1);
    expect(decrypted).toEqual(payload);
  });

  it('should mask sensitive credentials without exposing secrets', () => {
    const masked = service.maskCredentials({
      username: 'sucursal_campina',
      password: 'PasswordSegura123!',
      token: 'jwt-secret-token',
      apiKey: 'api-key-123',
      headerName: 'X-API-Key',
    });

    expect(masked).toEqual({
      username: 'suc***',
      hasPassword: true,
      hasToken: true,
      hasApiKey: true,
      headerName: 'X-API-Key',
    });
  });
});
