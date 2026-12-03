import { ConfigService } from '@nestjs/config';
import { AuthPrismaService } from './auth-prisma.service';

describe('AuthPrismaService', () => {
  it('erstellt den Client mit AUTH_DATABASE_URL, ohne sofort zu verbinden', () => {
    const config = new ConfigService({
      AUTH_DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
    });

    const service = new AuthPrismaService(config);

    expect(service.user).toBeDefined();
    expect(typeof service.$connect).toBe('function');
    expect(typeof service.$disconnect).toBe('function');
  });

  it('nutzt nicht den Owner-Zugang: ohne AUTH_DATABASE_URL gibt es einen Fehler', () => {
    const config = new ConfigService({
      DATABASE_URL: 'postgresql://owner:pass@localhost:5432/db',
    });

    expect(() => new AuthPrismaService(config)).toThrow(/AUTH_DATABASE_URL/);
  });
});
