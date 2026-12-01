import {
  getTenantContext,
  requireTenantId,
  runWithTenantContext,
  setTenantContext,
  TenantContextError,
} from './tenant-context';

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

describe('Tenant-Kontext', () => {
  it('requireTenantId wirft ohne offenen Kontext', () => {
    expect(() => requireTenantId()).toThrow(TenantContextError);
  });

  it('requireTenantId wirft in einem leeren Kontext (z. B. anonyme Route)', () => {
    runWithTenantContext(() => {
      expect(() => requireTenantId()).toThrow(TenantContextError);
    });
  });

  it('liefert die gesetzte tenantId – auch nach mehreren await', async () => {
    await runWithTenantContext(async () => {
      setTenantContext('tenant-a', 'user-1');
      await tick();
      await tick();
      expect(requireTenantId()).toBe('tenant-a');
      expect(getTenantContext()).toEqual({ tenantId: 'tenant-a', userId: 'user-1' });
    });
  });

  it('parallele Anfragen sehen nur ihren eigenen Tenant', async () => {
    const anfrage = (tenantId: string) =>
      runWithTenantContext(async () => {
        await tick();
        setTenantContext(tenantId, `user-${tenantId}`);
        await tick();
        return requireTenantId();
      });

    await expect(Promise.all([anfrage('a'), anfrage('b'), anfrage('c')])).resolves.toEqual([
      'a',
      'b',
      'c',
    ]);
    // Außerhalb bleibt nichts zurück.
    expect(getTenantContext()).toBeUndefined();
  });

  it('setTenantContext wirft ohne offenen Kontext', () => {
    expect(() => setTenantContext('tenant-a', 'user-1')).toThrow(TenantContextError);
  });

  it('setTenantContext wirft bei leerer tenantId', () => {
    runWithTenantContext(() => {
      expect(() => setTenantContext('', 'user-1')).toThrow(TenantContextError);
    });
  });

  it('der Tenant darf innerhalb einer Anfrage nicht wechseln', () => {
    runWithTenantContext(() => {
      setTenantContext('tenant-a', 'user-1');
      expect(() => setTenantContext('tenant-b', 'user-1')).toThrow(TenantContextError);
      expect(requireTenantId()).toBe('tenant-a');
      // Dieselben Werte erneut setzen ist erlaubt.
      expect(() => setTenantContext('tenant-a', 'user-1')).not.toThrow();
    });
  });
});
