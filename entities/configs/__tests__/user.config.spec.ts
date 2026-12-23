import { ForbiddenException } from '@nestjs/common';
import { RequestQueryParser } from '@dataui/crud-request';
import { In } from 'typeorm';
import userConfig from '../user.config';

describe('userConfig bulkUpdateAccessEndDate', () => {
  function makeService() {
    const ServiceClass = userConfig.service as any;
    const repo = { metadata: { columns: [], relations: [], connection: { options: {} } } };
    const service = new ServiceClass(repo, {});
    const update = jest.fn().mockResolvedValue({ affected: 2 });
    service.dataSource = { getRepository: jest.fn().mockReturnValue({ update }) };
    return { service, update };
  }

  // Parsed by the real query parser, as in a request: it turns date strings into Date objects
  const makeReq = (auth: any, accessEndDate: string) => ({
    auth,
    parsed: RequestQueryParser.create().parseQuery({ 'extra.action': 'bulkUpdateAccessEndDate', 'extra.ids': '1,2', 'extra.accessEndDate': accessEndDate }),
  });

  it('rejects a non-admin caller without updating', async () => {
    const { service, update } = makeService();
    await expect(service.doAction(makeReq({ id: 5, permissions: {} }, '2027-08-31'), {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });

  it.each([['2027-08-31', '2027-08-31'], ['null', null], ['undefined', null], ['', null]])('sets the date: %s', async (sent, accessEndDate) => {
    const { service, update } = makeService();
    const result = await service.doAction(makeReq({ id: 1, permissions: { admin: true } }, sent), {});
    expect(update).toHaveBeenCalledWith({ id: In(['1', '2']) }, { accessEndDate });
    expect(result).toBe('עודכנו 2 משתמשים');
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
    expect(one).toEqual({ name: 'n', accessEndDate: expect.any(String) });
    expect(bulk.bulk[0]).not.toHaveProperty('permissions');
    expect(upd).not.toHaveProperty('permissions');
  });

  it('gives new users a month of access, unless a date was sent', async () => {
    const one: any = { name: 'n' };
    const bulk: any = { bulk: [{ accessEndDate: '2027-08-31' }, { accessEndDate: null }] };
    await service.createOne({ auth: admin }, one);
    await service.createMany({ auth: admin }, bulk);
    const month = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    expect(one.accessEndDate).toBe(month);
    expect(bulk.bulk.map(u => u.accessEndDate)).toEqual(['2027-08-31', month]);
  });

  it('filters by access status', async () => {
    const andWhere = jest.fn();
    spies.push(jest.spyOn(proto, 'createBuilder').mockResolvedValue({ alias: 'User', andWhere }));
    await service.createBuilder({ extra: {} }, {});
    expect(andWhere).not.toHaveBeenCalled();
    await service.createBuilder({ extra: { access: 'ended' } }, {});
    expect(andWhere).toHaveBeenCalledWith('User.accessEndDate < :today', { today: expect.any(String) });
  });

  it('lets showUsersData users and admins write', async () => {
    await expect(service.updateOne({ auth: manager }, { name: 'n' })).resolves.toBe('ok');
    const adminDto: any = { permissions: { admin: true } };
    await expect(service.createOne({ auth: admin }, adminDto)).resolves.toBe('ok');
    expect(adminDto.permissions).toEqual({ admin: true });
    await expect(service.deleteOne({ auth: admin })).resolves.toBe('ok');
  });
});
