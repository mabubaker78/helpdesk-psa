import { ConfigService } from '@nestjs/config';
import { PrismaService } from './prisma.service';

describe('PrismaService', () => {
  it('erstellt den Client mit DATABASE_URL, ohne sofort zu verbinden', () => {
    const config = new ConfigService({
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
    });

    const service = new PrismaService(config);

    expect(service.tenant).toBeDefined();
    expect(typeof service.$connect).toBe('function');
    expect(typeof service.$disconnect).toBe('function');
  });

  it('wirft einen Fehler, wenn DATABASE_URL fehlt', () => {
    const config = new ConfigService({});

    expect(() => new PrismaService(config)).toThrow(/DATABASE_URL/);
  });
});
