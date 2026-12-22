import { ForbiddenException } from '@nestjs/common';
import { In } from 'typeorm';
import userConfig from '../user.config';

describe('userConfig bulkUpdatePaid', () => {
  function makeService() {
    const ServiceClass = userConfig.service as any;
    const repo = { metadata: { columns: [], relations: [], connection: { options: {} } } };
    const service = new ServiceClass(repo, {});
    const update = jest.fn().mockResolvedValue({ affected: 2 });
    service.dataSource = { getRepository: jest.fn().mockReturnValue({ update }) };
    return { service, update };
  }

  const makeReq = (auth: any) => ({ auth, parsed: { extra: { action: 'bulkUpdatePaid', ids: '1,2', isPaid: 'true' } } });

  it('rejects a non-admin caller without updating', async () => {
    const { service, update } = makeService();
    await expect(service.doAction(makeReq({ id: 5, permissions: {} }), {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });

  it('lets an admin update the requested ids', async () => {
    const { service, update } = makeService();
    const result = await service.doAction(makeReq({ id: 1, permissions: { admin: true } }), {});
    expect(update).toHaveBeenCalledWith({ id: In(['1', '2']) }, { isPaid: true });
    expect(result).toBe('עודכנו 2 משתמשים');
  });
});

describe('userConfig bulkUpdateAccessEndDate', () => {
  function makeService() {
    const ServiceClass = userConfig.service as any;
    const repo = { metadata: { columns: [], relations: [], connection: { options: {} } } };
    const service = new ServiceClass(repo, {});
    const find = jest.fn().mockResolvedValue([
      { id: 1, additionalData: { lateValue: 1, trialEndDate: '2025-01-01' } },
      { id: 2, additionalData: null },
    ]);
    const update = jest.fn().mockResolvedValue({ affected: 1 });
    service.dataSource = { getRepository: jest.fn().mockReturnValue({ find, update }) };
    return { service, update };
  }

  const makeReq = (auth: any, trialEndDate?: string) => ({ auth, parsed: { extra: { action: 'bulkUpdateAccessEndDate', ids: '1,2', trialEndDate } } });

  it('rejects a non-admin caller without updating', async () => {
    const { service, update } = makeService();
    await expect(service.doAction(makeReq({ id: 5, permissions: {} }, '2027-08-31'), {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });

  it('sets the date and keeps other additionalData keys', async () => {
    const { service, update } = makeService();
    const result = await service.doAction(makeReq({ id: 1, permissions: { admin: true } }, '2027-08-31'), {});
    expect(update).toHaveBeenCalledWith({ id: 1 }, { additionalData: { lateValue: 1, trialEndDate: '2027-08-31' } });
    expect(update).toHaveBeenCalledWith({ id: 2 }, { additionalData: { trialEndDate: '2027-08-31' } });
    expect(result).toBe('עודכנו 2 משתמשים');
  });

  it('clears the date when empty', async () => {
    const { service, update } = makeService();
    await service.doAction(makeReq({ id: 1, permissions: { admin: true } }, 'null'), {});
    expect(update).toHaveBeenCalledWith({ id: 1 }, { additionalData: { lateValue: 1, trialEndDate: null } });
  });
});

describe('userConfig write guards', () => {
  const ServiceClass = userConfig.service as any;
  const proto = Object.getPrototypeOf(ServiceClass.prototype);
  const service = new ServiceClass({ metadata: { columns: [], relations: [], connection: { options: {} } } }, {});
  const spies: jest.SpyInstance[] = [];

  beforeEach(() => {
    for (const m of ['createOne', 'createMany', 'updateOne', 'replaceOne', 'deleteOne']) {
      spies.push(jest.spyOn(proto, m).mockResolvedValue('ok'));
    }
  });
  afterEach(() => {
    spies.splice(0).forEach(s => s.mockRestore());
  });

  const user = { id: 5, permissions: {} };
  const manager = { id: 6, permissions: { showUsersData: true } };
  const admin = { id: 1, permissions: { admin: true } };

  it.each(['createOne', 'updateOne', 'replaceOne'])('%s rejects a regular user', async (m) => {
    await expect(service[m]({ auth: user }, { email: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('createMany and deleteOne reject a regular user', async () => {
    await expect(service.createMany({ auth: user }, { bulk: [{}] })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.deleteOne({ auth: user })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('drops permissions sent by a non-admin', async () => {
    const one: any = { name: 'n', permissions: { admin: true } };
    const bulk: any = { bulk: [{ permissions: { showUsersData: true } }] };
    const upd: any = { permissions: { admin: true } };
    await service.createOne({ auth: manager }, one);
    await service.createMany({ auth: manager }, bulk);
    await service.updateOne({ auth: manager }, upd);
    expect(one).toEqual({ name: 'n', additionalData: { trialEndDate: expect.any(String) } });
    expect(bulk.bulk[0]).not.toHaveProperty('permissions');
    expect(upd).not.toHaveProperty('permissions');
  });

  it('gives new users a month of access, unless a date was sent', async () => {
    const one: any = { name: 'n' };
    const bulk: any = { bulk: [{ additionalData: { trialEndDate: '2027-08-31' } }, { additionalData: { trialEndDate: null, a: 1 } }] };
    await service.createOne({ auth: admin }, one);
    await service.createMany({ auth: admin }, bulk);
    const month = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    expect(one.additionalData).toEqual({ trialEndDate: month });
    expect(one).not.toHaveProperty('isPaid');
    expect(bulk.bulk.map(u => u.additionalData)).toEqual([{ trialEndDate: '2027-08-31' }, { trialEndDate: month, a: 1 }]);
  });

  it.each([['true', '= 0'], ['false', '= 1'], [undefined, null]])('filters by access date: hasAccess=%s', async (hasAccess, expected) => {
    const andWhere = jest.fn();
    spies.push(jest.spyOn(proto, 'createBuilder').mockResolvedValue({ alias: 'User', andWhere }));
    await service.createBuilder({ extra: { hasAccess } }, {});
    if (expected) {
      expect(andWhere).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`${expected}$`)), { today: expect.any(String) });
    } else {
      expect(andWhere).not.toHaveBeenCalled();
    }
  });

  it('lets showUsersData users and admins write', async () => {
    await expect(service.updateOne({ auth: manager }, { name: 'n' })).resolves.toBe('ok');
    const adminDto: any = { permissions: { admin: true } };
    await expect(service.createOne({ auth: admin }, adminDto)).resolves.toBe('ok');
    expect(adminDto.permissions).toEqual({ admin: true });
    await expect(service.deleteOne({ auth: admin })).resolves.toBe('ok');
  });
});
