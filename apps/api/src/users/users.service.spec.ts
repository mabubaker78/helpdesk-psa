import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { UserProvisioningService } from '../auth/user-provisioning.service';
import type { TenantPrismaClient } from '../prisma/tenant-prisma';
import { MESSAGES, translateDbError, UsersService } from './users.service';

/** Prisma-Fehler in der Form, die adapter-pg liefert (ermittelt gegen die echte DB). */
function dbError(prismaCode: string, sqlstate: string) {
  return new Prisma.PrismaClientKnownRequestError('DB-Fehler', {
    code: prismaCode,
    clientVersion: 'test',
    meta: {
      driverAdapterError: {
        cause: {
          originalCode: sqlstate,
          originalMessage: 'enthält Zeilendaten',
        },
      },
    },
  });
}

describe('UsersService.update', () => {
  const findUnique = jest.fn();
  const count = jest.fn();
  const update = jest.fn();
  const prisma = {
    user: { findUnique, count, update },
  } as unknown as TenantPrismaClient;
  const service = new UsersService(prisma, {} as UserProvisioningService);

  const ACTOR = 'actor';
  const TARGET = 'target';

  beforeEach(() => {
    jest.resetAllMocks();
    update.mockResolvedValue({ id: TARGET });
  });

  /** findUnique: Ziel-Nutzer und ggf. Vorgesetzter nach id. */
  function users(byId: Record<string, { role: string } | null>) {
    findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve(byId[where.id] ?? null),
    );
  }

  /** count: andere Admins (where.role) bzw. zugeordnete Mitarbeiter (where.supervisorId). */
  function counts({
    admins = 1,
    reports = 0,
  }: {
    admins?: number;
    reports?: number;
  }) {
    count.mockImplementation(({ where }: { where: { role?: string } }) =>
      Promise.resolve(where.role === 'ADMIN' ? admins : reports),
    );
  }

  it('leerer Body: 400', async () => {
    await expect(service.update(ACTOR, TARGET, {})).rejects.toThrow(
      new BadRequestException(MESSAGES.noChange),
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('Nutzer nicht gefunden (auch andere Firma): 404', async () => {
    users({});
    await expect(
      service.update(ACTOR, TARGET, { role: 'TEAMLEAD' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(update).not.toHaveBeenCalled();
  });

  it('Admin entzieht sich selbst die Admin-Rolle: 403', async () => {
    users({ [ACTOR]: { role: 'ADMIN' } });
    await expect(
      service.update(ACTOR, ACTOR, { role: 'EMPLOYEE' }),
    ).rejects.toThrow(new ForbiddenException(MESSAGES.selfDemotion));
    expect(update).not.toHaveBeenCalled();
  });

  it('Admin ändert eigenen Vorgesetzten: erlaubt', async () => {
    users({ [ACTOR]: { role: 'ADMIN' }, boss: { role: 'ADMIN' } });
    await service.update(ACTOR, ACTOR, { supervisorId: 'boss' });
    expect(update).toHaveBeenCalled();
  });

  it('letzter Admin: 409', async () => {
    users({ [TARGET]: { role: 'ADMIN' } });
    counts({ admins: 0 });
    await expect(
      service.update(ACTOR, TARGET, { role: 'TEAMLEAD' }),
    ).rejects.toThrow(new ConflictException(MESSAGES.lastAdmin));
    expect(update).not.toHaveBeenCalled();
  });

  it('einen von mehreren Admins herabstufen: erlaubt', async () => {
    users({ [TARGET]: { role: 'ADMIN' } });
    counts({ admins: 1 });
    await service.update(ACTOR, TARGET, { role: 'TEAMLEAD' });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: TARGET },
        data: { role: 'TEAMLEAD' },
      }),
    );
  });

  describe('Herabstufen mit zugeordneten Mitarbeitern', () => {
    it.each([
      ['ADMIN', 'EMPLOYEE'],
      ['ADMIN', 'CUSTOMER'],
      ['TEAMLEAD', 'EMPLOYEE'],
      ['TEAMLEAD', 'CUSTOMER'],
    ])('%s → %s mit Mitarbeitern: 409', async (from, to) => {
      users({ [TARGET]: { role: from } });
      counts({ admins: 1, reports: 2 });
      await expect(
        service.update(ACTOR, TARGET, { role: to as 'EMPLOYEE' }),
      ).rejects.toThrow(new ConflictException(MESSAGES.hasReports));
      expect(update).not.toHaveBeenCalled();
    });

    it.each([
      ['ADMIN', 'TEAMLEAD'],
      ['TEAMLEAD', 'ADMIN'],
    ])('%s → %s mit Mitarbeitern: erlaubt', async (from, to) => {
      users({ [TARGET]: { role: from } });
      counts({ admins: 1, reports: 2 });
      await service.update(ACTOR, TARGET, { role: to as 'ADMIN' });
      expect(update).toHaveBeenCalled();
    });

    it('TEAMLEAD ohne Mitarbeiter → EMPLOYEE: erlaubt', async () => {
      users({ [TARGET]: { role: 'TEAMLEAD' } });
      counts({ reports: 0 });
      await service.update(ACTOR, TARGET, { role: 'EMPLOYEE' });
      expect(update).toHaveBeenCalled();
    });
  });

  describe('Vorgesetzter', () => {
    it('nicht gefunden (auch andere Firma): 400 mit neutraler Meldung', async () => {
      users({ [TARGET]: { role: 'EMPLOYEE' } });
      await expect(
        service.update(ACTOR, TARGET, { supervisorId: 'fremd' }),
      ).rejects.toThrow(new BadRequestException(MESSAGES.supervisorNotFound));
    });

    it.each(['EMPLOYEE', 'CUSTOMER'])('mit Rolle %s: 400', async (role) => {
      users({ [TARGET]: { role: 'EMPLOYEE' }, boss: { role } });
      await expect(
        service.update(ACTOR, TARGET, { supervisorId: 'boss' }),
      ).rejects.toThrow(new BadRequestException(MESSAGES.supervisorRole));
    });

    it('sich selbst: 400', async () => {
      users({ [TARGET]: { role: 'TEAMLEAD' } });
      await expect(
        service.update(ACTOR, TARGET, { supervisorId: TARGET }),
      ).rejects.toThrow(new BadRequestException(MESSAGES.supervisorSelf));
    });

    it('null entfernt den Vorgesetzten', async () => {
      users({ [TARGET]: { role: 'EMPLOYEE' } });
      await service.update(ACTOR, TARGET, { supervisorId: null });
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { role: undefined, supervisorId: null },
        }),
      );
    });
  });

  it('Trigger meldet letzten Admin (gleichzeitige Anfragen): 409', async () => {
    users({ [TARGET]: { role: 'ADMIN' } });
    counts({ admins: 1 });
    update.mockRejectedValue(dbError('P2039', 'HD001'));
    await expect(
      service.update(ACTOR, TARGET, { role: 'EMPLOYEE' }),
    ).rejects.toThrow(new ConflictException(MESSAGES.lastAdmin));
  });
});

describe('UsersService.create / reissueInvite', () => {
  const findUnique = jest.fn();
  const findUniqueOrThrow = jest.fn();
  const prisma = {
    user: { findUnique, findUniqueOrThrow },
  } as unknown as TenantPrismaClient;
  const createWithInvite = jest.fn();
  const reissueInvite = jest.fn();
  const provisioning = {
    createWithInvite,
    reissueInvite,
  } as unknown as UserProvisioningService;
  const service = new UsersService(prisma, provisioning);

  const invite = {
    inviteLink: 'http://x/passwort-setzen#token=t',
    inviteExpiresAt: '2026-12-06T00:00:00.000Z',
  };
  const dto = {
    name: 'Neu',
    email: 'neu@example.com',
    role: 'EMPLOYEE' as const,
  };

  beforeEach(() => jest.resetAllMocks());

  it('legt an und liefert Nutzer (über den Tenant-Client gelesen) mit Link', async () => {
    createWithInvite.mockResolvedValue({ userId: 'u1', ...invite });
    findUniqueOrThrow.mockResolvedValue({ id: 'u1', name: 'Neu' });

    await expect(service.create(dto)).resolves.toEqual({
      user: { id: 'u1', name: 'Neu' },
      ...invite,
    });
    expect(findUniqueOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'u1' } }),
    );
  });

  it('Vorgesetzter nicht in der eigenen Firma: 400, es wird nichts angelegt', async () => {
    findUnique.mockResolvedValue(null);
    await expect(
      service.create({ ...dto, supervisorId: 'fremd' }),
    ).rejects.toThrow(new BadRequestException(MESSAGES.supervisorNotFound));
    expect(createWithInvite).not.toHaveBeenCalled();
  });

  it('Vorgesetzter mit Rolle EMPLOYEE: 400, es wird nichts angelegt', async () => {
    findUnique.mockResolvedValue({ role: 'EMPLOYEE' });
    await expect(
      service.create({ ...dto, supervisorId: 'boss' }),
    ).rejects.toThrow(new BadRequestException(MESSAGES.supervisorRole));
    expect(createWithInvite).not.toHaveBeenCalled();
  });

  it('neuer Link für Nutzer einer anderen Firma: 404, Better Auth wird nicht gefragt', async () => {
    findUnique.mockResolvedValue(null);
    await expect(service.reissueInvite('fremd')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(reissueInvite).not.toHaveBeenCalled();
  });

  it('neuer Link für Nutzer der eigenen Firma', async () => {
    findUnique.mockResolvedValue({ id: 'u1' });
    reissueInvite.mockResolvedValue(invite);
    await expect(service.reissueInvite('u1')).resolves.toEqual(invite);
  });
});

describe('translateDbError', () => {
  it.each([
    ['P2039', 'HD001', ConflictException, MESSAGES.lastAdmin],
    ['P2003', '23503', BadRequestException, MESSAGES.supervisorNotFound],
    ['P2039', '23514', BadRequestException, MESSAGES.supervisorSelf],
  ])('%s/%s → feste Meldung ohne DB-Text', (code, sqlstate, type, message) => {
    const result = translateDbError(dbError(code, sqlstate));
    expect(result).toBeInstanceOf(type);
    expect((result as Error).message).toBe(message);
  });

  it('unbekannte Fehler bleiben unverändert (→ 500)', () => {
    const unknownDb = dbError('P2039', '40001');
    const other = new Error('irgendwas');
    expect(translateDbError(unknownDb)).toBe(unknownDb);
    expect(translateDbError(other)).toBe(other);
  });
});
