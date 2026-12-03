import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { runWithTenantContext, setTenantContext, TenantContextError } from './tenant-context';
import { scopeArgs, tenantExtension } from './tenant-extension';

const T = 'tenant-a';

describe('Prisma-Erweiterung tenantExtension', () => {
  // Echter Client, aber ohne erreichbare Datenbank: Die Tests beweisen, dass
  // ohne Tenant schon VOR dem Verbindungsaufbau abgebrochen wird.
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: 'postgresql://nobody@127.0.0.1:1/none' }),
  }).$extends(tenantExtension);

  it('wirft ohne tenantId im Kontext – es wird keine Abfrage abgeschickt', async () => {
    await expect(client.user.findMany()).rejects.toBeInstanceOf(TenantContextError);
  });

  it('wirft auch in einem offenen, aber leeren Kontext (anonyme Route)', async () => {
    await runWithTenantContext(async () => {
      await expect(client.user.count()).rejects.toBeInstanceOf(TenantContextError);
    });
  });

  describe('Raw-SQL wird blockiert – auch MIT gesetztem Tenant', () => {
    const imKontext = (fn: () => Promise<unknown>) =>
      runWithTenantContext(async () => {
        setTenantContext(T, 'user-1');
        await expect(fn()).rejects.toBeInstanceOf(TenantContextError);
      });

    it('$queryRaw', () => imKontext(() => client.$queryRaw`SELECT * FROM "User"`));
    it('$executeRaw', () => imKontext(() => client.$executeRaw`DELETE FROM "User"`));
    it('$queryRawUnsafe', () => imKontext(() => client.$queryRawUnsafe('SELECT * FROM "User"')));
    it('$executeRawUnsafe', () => imKontext(() => client.$executeRawUnsafe('DELETE FROM "User"')));
  });
});

describe('scopeArgs', () => {
  describe('Lesen und Löschen: where bekommt den Tenant', () => {
    it.each([
      'findUnique',
      'findUniqueOrThrow',
      'findFirst',
      'findFirstOrThrow',
      'findMany',
      'count',
      'aggregate',
      'groupBy',
      'delete',
      'deleteMany',
    ])('%s', (operation) => {
      expect(scopeArgs('User', operation, { where: { email: 'a@b.de' } }, T)).toEqual({
        where: { email: 'a@b.de', tenantId: T },
      });
    });

    it('ergänzt where auch, wenn keins angegeben ist', () => {
      expect(scopeArgs('User', 'findMany', undefined, T)).toEqual({ where: { tenantId: T } });
    });

    it('lässt select/orderBy unverändert', () => {
      expect(
        scopeArgs('User', 'findMany', { select: { email: true }, orderBy: { email: 'asc' } }, T),
      ).toEqual({ select: { email: true }, orderBy: { email: 'asc' }, where: { tenantId: T } });
    });

    it('Tenant wird über seine id gefiltert', () => {
      expect(scopeArgs('Tenant', 'findUnique', { where: { id: T } }, T)).toEqual({
        where: { id: T },
      });
    });

    it('fremde tenantId im where ist ein Fehler', () => {
      expect(() => scopeArgs('User', 'findMany', { where: { tenantId: 'tenant-b' } }, T)).toThrow(
        TenantContextError,
      );
    });

    it('Filter-Objekt statt Wert für tenantId ist ein Fehler', () => {
      expect(() =>
        scopeArgs('User', 'findMany', { where: { tenantId: { in: [T, 'tenant-b'] } } }, T),
      ).toThrow(TenantContextError);
    });

    it('fremder Tenant per id ist ein Fehler', () => {
      expect(() => scopeArgs('Tenant', 'findUnique', { where: { id: 'tenant-b' } }, T)).toThrow(
        TenantContextError,
      );
    });
  });

  describe('Ändern', () => {
    it.each(['update', 'updateMany', 'updateManyAndReturn'])('%s: where bekommt den Tenant', (op) => {
      expect(scopeArgs('User', op, { where: { id: 'u1' }, data: { name: 'Neu' } }, T)).toEqual({
        where: { id: 'u1', tenantId: T },
        data: { name: 'Neu' },
      });
    });

    it('tenantId ändern ist ein Fehler – auch auf denselben Wert', () => {
      expect(() =>
        scopeArgs('User', 'update', { where: { id: 'u1' }, data: { tenantId: T } }, T),
      ).toThrow(TenantContextError);
    });

    it('Beziehung tenant schreiben ist ein Fehler', () => {
      expect(() =>
        scopeArgs(
          'User',
          'update',
          { where: { id: 'u1' }, data: { tenant: { connect: { id: 'tenant-b' } } } },
          T,
        ),
      ).toThrow(TenantContextError);
    });

    it.each([
      ['supervisor', { supervisor: { connect: { id: 'u2' } } }],
      ['reports', { reports: { connect: [{ id: 'u3' }] } }],
    ])('Beziehung %s schreiben ist ein Fehler', (_name, data) => {
      expect(() => scopeArgs('User', 'update', { where: { id: 'u1' }, data }, T)).toThrow(
        TenantContextError,
      );
    });

    it('supervisorId als Feld ist erlaubt', () => {
      expect(
        scopeArgs('User', 'update', { where: { id: 'u1' }, data: { supervisorId: 'u2' } }, T),
      ).toEqual({ where: { id: 'u1', tenantId: T }, data: { supervisorId: 'u2' } });
    });
  });

  describe('Anlegen: tenantId wird gesetzt', () => {
    it('create', () => {
      expect(scopeArgs('User', 'create', { data: { email: 'a@b.de' } }, T)).toEqual({
        data: { email: 'a@b.de', tenantId: T },
      });
    });

    it.each(['createMany', 'createManyAndReturn'])('%s mit Liste', (op) => {
      expect(scopeArgs('User', op, { data: [{ email: 'a@b.de' }, { email: 'c@d.de' }] }, T)).toEqual(
        { data: [{ email: 'a@b.de', tenantId: T }, { email: 'c@d.de', tenantId: T }] },
      );
    });

    it('fremde tenantId beim Anlegen ist ein Fehler', () => {
      expect(() =>
        scopeArgs('User', 'create', { data: { email: 'a@b.de', tenantId: 'tenant-b' } }, T),
      ).toThrow(TenantContextError);
    });

    it('Beziehung tenant beim Anlegen ist ein Fehler', () => {
      expect(() =>
        scopeArgs(
          'User',
          'create',
          { data: { email: 'a@b.de', tenant: { connect: { id: 'tenant-b' } } } },
          T,
        ),
      ).toThrow(TenantContextError);
    });

    it('upsert: where gefiltert, create gesetzt, update ohne tenantId', () => {
      expect(
        scopeArgs(
          'User',
          'upsert',
          { where: { email: 'a@b.de' }, create: { email: 'a@b.de' }, update: { name: 'X' } },
          T,
        ),
      ).toEqual({
        where: { email: 'a@b.de', tenantId: T },
        create: { email: 'a@b.de', tenantId: T },
        update: { name: 'X' },
      });
      expect(() =>
        scopeArgs(
          'User',
          'upsert',
          { where: { email: 'a@b.de' }, create: {}, update: { tenantId: 'tenant-b' } },
          T,
        ),
      ).toThrow(TenantContextError);
    });
  });

  describe('fail closed', () => {
    it.each(['create', 'update', 'delete', 'upsert'])('Tenant ist nur lesbar: %s', (op) => {
      expect(() => scopeArgs('Tenant', op, { where: { id: T }, data: {} }, T)).toThrow(
        TenantContextError,
      );
    });

    it.each(['Session', 'Account', 'Verification', 'RateLimit', 'Unbekannt'])(
      'Modell %s ist nicht freigegeben',
      (model) => {
        expect(() => scopeArgs(model, 'findMany', {}, T)).toThrow(TenantContextError);
      },
    );

    it('unbekannte Operation ist ein Fehler', () => {
      expect(() => scopeArgs('User', 'findRaw', {}, T)).toThrow(TenantContextError);
    });

    it('Raw-SQL (kein Modell) ist ein Fehler', () => {
      expect(() => scopeArgs(undefined, 'queryRaw', {}, T)).toThrow(TenantContextError);
    });
  });
});
