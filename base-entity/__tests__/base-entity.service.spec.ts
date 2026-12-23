import { Test, TestingModule } from '@nestjs/testing';
import { BaseEntityService } from '../base-entity.service';
import { Repository, DataSource, SelectQueryBuilder } from 'typeorm';
import { MailSendService } from '@shared/utils/mail/mail-send.service';
import { CrudRequest } from '@dataui/crud';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { NO_DATA_FILTER } from '@shared/auth/crud-auth.filter';
import { TypeOrmCrudService } from '@dataui/crud-typeorm';
import { validateNotReadOnly } from '../base-entity.util';
import { ENTITY_EXPORTER, ENTITY_REPOSITORY } from '../interface';
import { fixTimezoneShift } from '@shared/utils/entity/fixTimezoneShift.util';

jest.mock('../base-entity.util', () => ({
  validateNotReadOnly: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@shared/utils/entity/fixTimezoneShift.util', () => ({
  fixTimezoneShift: jest.fn().mockResolvedValue('תוקנו 2 רשומות'),
}));

describe('BaseEntityService', () => {
  let service: BaseEntityService<any>;
  let repository: Repository<any>;
  let dataSource: DataSource;
  let entityColumns: string[];
  let mockDto: { name: string; userId?: number };

  const mockReq = {
    auth: { id: 123 },
    parsed: {
      fields: [] as string[],
      paramsFilter: [] as any[],
      authPersist: [] as any[],
      search: {} as any,
      filter: [] as any[],
      or: [] as any[],
      join: [] as any[],
      sort: [] as any[],
      limit: 0,
      offset: 0,
      page: 1,
      cache: 0,
      includeDeleted: 0,
      extra: {
        pivot: '?PivotName',
      }
    },
    options: {
      route: {
        path: '',
        paramNames: [] as string[]
      },
      params: {},
      query: {},
      routes: {}
    }
  } as unknown as CrudRequest<any, any>;

  beforeEach(async () => {
    class TestEntity {
      id: number;
      name: string;
      userId?: number;
    }
    const mockRepository = {
      target: TestEntity,
      manager: {
        transaction: jest.fn((cb) => cb()),
      },
      metadata: {
        columns: [
          { propertyName: 'id' },
          { propertyName: 'name' },
          { propertyName: 'userId' }
        ],
        connection: { options: { type: 'mysql' } },
        targetName: 'TestEntity',
      },
      createQueryBuilder: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn(),
      save: jest.fn().mockImplementation(entity => Promise.resolve(entity))
    } as any;

    Object.defineProperty(mockRepository, 'entityColumns', {
      get: () => entityColumns
    });

    repository = mockRepository;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BaseEntityService,
        {
          provide: ENTITY_REPOSITORY,
          useValue: repository
        },
        {
          provide: ENTITY_EXPORTER,
          useValue: {}
        },
        {
          provide: DataSource,
          useValue: {
            transaction: jest.fn((cb) => cb()),
          }
        },
        {
          provide: MailSendService,
          useValue: {}
        }
      ]
    }).compile();

    service = module.get<BaseEntityService<any>>(BaseEntityService);
    repository = module.get(ENTITY_REPOSITORY);
    dataSource = module.get<DataSource>(DataSource);

    // Reset mockDto for each test
    mockDto = { name: 'test' };

    // Set default columns and configure getter
    entityColumns = ['id', 'name'];
    Object.defineProperty(service, 'entityColumns', {
      get: () => entityColumns,
      configurable: true
    });

    jest.clearAllMocks();
    // Reset validateNotReadOnly mock
    (validateNotReadOnly as jest.Mock).mockResolvedValue(undefined);
    // Mock super.createOne by default
    jest.spyOn(TypeOrmCrudService.prototype, 'createOne').mockResolvedValue({ id: 1, ...mockDto });
    // Mock super.createMany by default
    jest.spyOn(TypeOrmCrudService.prototype, 'createMany').mockResolvedValue([{ id: 1, ...mockDto }]);
  });

  describe('Core Functionality', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });

    it('should get snake case name', () => {
      const entityName = 'TestEntity';
      Object.defineProperty(service, 'entityType', {
        get: () => ({ name: entityName })
      });

      const result = service.getName();

      expect(result).toBe('test_entity');
    });

    it('should get entity manager', () => {
      const result = service.getEntityManager();
      expect(result).toBeDefined();
      expect(result).toBe(repository.manager);
    });
  });

  describe('getSort', () => {
    it('should delegate to super.getSort for a valid column', () => {
      const superSpy = jest.spyOn(TypeOrmCrudService.prototype as any, 'getSort').mockReturnValue({ name: 'ASC' });
      const query = { sort: [{ field: 'name', order: 'ASC' }] } as any;

      const result = (service as any).getSort(query, {});

      expect(superSpy).toHaveBeenCalledWith(query, {});
      expect(result).toEqual({ name: 'ASC' });
    });

    it('should allow a dotted field for an allowed relation with a real column', () => {
      const relationSpy = jest.spyOn(service as any, 'getRelationMetadata').mockReturnValue({ allowedColumns: ['name'] });
      const superSpy = jest.spyOn(TypeOrmCrudService.prototype as any, 'getSort').mockReturnValue({ 'node.name': 'ASC' });
      const query = { sort: [{ field: 'node.name', order: 'ASC' }] } as any;
      const options = { join: { node: { eager: true } } } as any;

      const result = (service as any).getSort(query, options);

      expect(relationSpy).toHaveBeenCalledWith('node', options.join.node);
      expect(superSpy).toHaveBeenCalledWith(query, options);
      expect(result).toEqual({ 'node.name': 'ASC' });
    });

    it('should allow a dotted field that is itself a real column, e.g. an embedded column, without consulting relations', () => {
      entityColumns = ['id', 'name', 'file.src'];
      const relationSpy = jest.spyOn(service as any, 'getRelationMetadata');
      const superSpy = jest.spyOn(TypeOrmCrudService.prototype as any, 'getSort').mockReturnValue({ 'file.src': 'ASC' });
      const query = { sort: [{ field: 'file.src', order: 'ASC' }] } as any;

      const result = (service as any).getSort(query, {});

      expect(relationSpy).not.toHaveBeenCalled();
      expect(superSpy).toHaveBeenCalledWith(query, {});
      expect(result).toEqual({ 'file.src': 'ASC' });
    });

    it('should throw BadRequestException for a field that is not a real column', () => {
      const query = { sort: [{ field: 'nonExistentField', order: 'ASC' }] } as any;

      expect(() => (service as any).getSort(query, {})).toThrow(BadRequestException);
    });

    it('should throw BadRequestException for a dotted field whose relation is not allowed', () => {
      jest.spyOn(service as any, 'getRelationMetadata').mockReturnValue(null);
      const query = { sort: [{ field: 'node.name', order: 'ASC' }] } as any;

      expect(() => (service as any).getSort(query, {})).toThrow(BadRequestException);
    });

    it('should throw BadRequestException for a dotted field whose column does not exist on the related entity', () => {
      jest.spyOn(service as any, 'getRelationMetadata').mockReturnValue({ allowedColumns: ['name'] });
      const query = { sort: [{ field: 'node.nonExistentColumn', order: 'ASC' }] } as any;
      const options = { join: { node: {} } } as any;

      expect(() => (service as any).getSort(query, options)).toThrow(BadRequestException);
    });
  });

  describe('createBuilder', () => {
    it('should delegate to super.createBuilder for valid filter/or fields', async () => {
      const mockBuilder = {} as any;
      const superSpy = jest.spyOn(TypeOrmCrudService.prototype, 'createBuilder').mockResolvedValue(mockBuilder);
      const parsed = {
        filter: [{ field: 'name', operator: '$eq', value: 'x' }],
        or: [{ field: 'id', operator: '$eq', value: 1 }],
      } as any;
      const options = { query: {} } as any;

      const result = await service.createBuilder(parsed, options);

      expect(superSpy).toHaveBeenCalledWith(parsed, options, true, false);
      expect(result).toBe(mockBuilder);
    });

    it('should allow a dotted field for an allowed relation with a real column', async () => {
      jest.spyOn(service as any, 'getRelationMetadata').mockReturnValue({ allowedColumns: ['name'] });
      const superSpy = jest.spyOn(TypeOrmCrudService.prototype, 'createBuilder').mockResolvedValue({} as any);
      const parsed = { filter: [{ field: 'node.name', operator: '$eq', value: 'x' }], or: [] } as any;
      const options = { query: { join: { node: {} } } } as any;

      await service.createBuilder(parsed, options);

      expect(superSpy).toHaveBeenCalled();
    });

    it('should throw BadRequestException for a filter field that is not a real column', async () => {
      const parsed = { filter: [{ field: 'nonExistentField', operator: '$eq', value: 'x' }], or: [] } as any;

      await expect(service.createBuilder(parsed, { query: {} } as any)).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for an or field that is not a real column', async () => {
      const parsed = { filter: [], or: [{ field: 'nonExistentField', operator: '$eq', value: 'x' }] } as any;

      await expect(service.createBuilder(parsed, { query: {} } as any)).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for a dotted filter field whose relation is not allowed', async () => {
      jest.spyOn(service as any, 'getRelationMetadata').mockReturnValue(null);
      const parsed = { filter: [{ field: 'node.name', operator: '$eq', value: 'x' }], or: [] } as any;

      await expect(service.createBuilder(parsed, { query: {} } as any)).rejects.toThrow(BadRequestException);
    });
  });

  describe('getManyByIds', () => {
    it('merges an $in id condition into the already auth-filtered search', async () => {
      const mockBuilder = { getMany: jest.fn().mockResolvedValue([{ id: 1 }, { id: 2 }]) } as any;
      const builderSpy = jest.spyOn(service, 'createBuilder').mockResolvedValue(mockBuilder);
      const authFilteredSearch = { $and: [{ userId: 38 }] }; // as CrudRequestInterceptor would set it
      const req = { ...mockReq, parsed: { ...mockReq.parsed, search: authFilteredSearch } } as unknown as CrudRequest;

      const result = await service.getManyByIds(req, [1, 2]);

      expect(builderSpy).toHaveBeenCalledWith(
        expect.objectContaining({ search: { $and: [authFilteredSearch, { id: { $in: [1, 2] } }] } }),
        req.options,
      );
      expect(result).toEqual([{ id: 1 }, { id: 2 }]);
    });

    it('returns [] without querying when given no ids', async () => {
      const builderSpy = jest.spyOn(service, 'createBuilder');

      const result = await service.getManyByIds(mockReq, []);

      expect(builderSpy).not.toHaveBeenCalled();
      expect(result).toEqual([]);
    });
  });

  describe('getSelectedIds', () => {
    const reqWithIds = (ids: string | undefined, search: any = {}) =>
      ({ ...mockReq, parsed: { ...mockReq.parsed, search, extra: { ids } } }) as unknown as CrudRequest;

    it('selects only the id column of the auth-filtered, id-restricted rows', async () => {
      const mockBuilder = { alias: 'TestEntity', select: jest.fn(), getRawMany: jest.fn().mockResolvedValue([{ id: 1 }, { id: '2' }]) } as any;
      mockBuilder.select.mockReturnValue(mockBuilder);
      const builderSpy = jest.spyOn(service, 'createBuilder').mockResolvedValue(mockBuilder);
      const authFilteredSearch = { $and: [{ userId: 38 }] };
      const req = reqWithIds('1,2,99', authFilteredSearch);

      const result = await service.getSelectedIds(req);

      expect(builderSpy).toHaveBeenCalledWith(
        expect.objectContaining({ search: { $and: [authFilteredSearch, { id: { $in: [1, 2, 99] } }] } }),
        req.options,
      );
      expect(mockBuilder.select).toHaveBeenCalledWith('TestEntity.id', 'id');
      expect(result).toEqual([1, 2]);
    });

    it('dedupes ids repeated by joins', async () => {
      const mockBuilder = { alias: 'T', select: jest.fn(), getRawMany: jest.fn().mockResolvedValue([{ id: 1 }, { id: 1 }]) } as any;
      mockBuilder.select.mockReturnValue(mockBuilder);
      jest.spyOn(service, 'createBuilder').mockResolvedValue(mockBuilder);

      expect(await service.getSelectedIds(reqWithIds('1'))).toEqual([1]);
    });

    it('returns [] without querying when no ids are given', async () => {
      const builderSpy = jest.spyOn(service, 'createBuilder');

      expect(await service.getSelectedIds(reqWithIds(undefined))).toEqual([]);
      expect(builderSpy).not.toHaveBeenCalled();
    });
  });

  describe('CRUD Operations', () => {
    describe('super class interactions', () => {
      it('should call super createOne', async () => {
        const superSpy = jest.spyOn(TypeOrmCrudService.prototype, 'createOne');
        await service.createOne(mockReq, mockDto);
        expect(superSpy).toHaveBeenCalledWith(mockReq, mockDto);
      });

      it('should call super createMany', async () => {
        const mockItems = [{ name: 'test1' }, { name: 'test2' }];
        const mockCreateManyDto = { bulk: mockItems };
        const superSpy = jest.spyOn(TypeOrmCrudService.prototype, 'createMany')
          .mockResolvedValue([
            { id: 1, ...mockItems[0] },
            { id: 2, ...mockItems[1] }
          ]);

        await service.createMany(mockReq, mockCreateManyDto);
        expect(superSpy).toHaveBeenCalledWith(mockReq, mockCreateManyDto);
      });

      it('should handle createOne failure', async () => {
        const error = new Error('Database error');
        jest.spyOn(TypeOrmCrudService.prototype, 'createOne').mockRejectedValue(error);
        
        await expect(service.createOne(mockReq, mockDto)).rejects.toThrow('Database error');
      });

      it('should handle createMany failure', async () => {
        const error = new Error('Bulk insert failed');
        jest.spyOn(TypeOrmCrudService.prototype, 'createMany').mockRejectedValue(error);
        
        await expect(service.createMany(mockReq, { bulk: [mockDto] })).rejects.toThrow('Bulk insert failed');
      });
    });

    describe('getCount', () => {
      it('should return count from query builder', async () => {
        const mockCount = 5;
        const mockBuilder = {
          getCount: jest.fn().mockResolvedValue(mockCount),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis()
        } as unknown as SelectQueryBuilder<any>;

        const createBuilderSpy = jest.spyOn(service as any, 'createBuilder')
          .mockResolvedValue(mockBuilder);

        const result = await service.getCount(mockReq);

        expect(createBuilderSpy).toHaveBeenCalledWith(
          mockReq.parsed,
          mockReq.options
        );
        expect(mockBuilder.getCount).toHaveBeenCalled();
        expect(result).toEqual({ count: mockCount });
      });

      it('should handle getCount failure', async () => {
        const mockBuilder = {
          getCount: jest.fn().mockRejectedValue(new Error('Count failed')),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis()
        } as unknown as SelectQueryBuilder<any>;

        jest.spyOn(service as any, 'createBuilder').mockResolvedValue(mockBuilder);

        await expect(service.getCount(mockReq)).rejects.toThrow('Count failed');
      });
    });
  });

  describe('User Data Injection', () => {
    describe('with userId column', () => {
      beforeEach(() => {
        entityColumns = ['id', 'userId', 'name'];
        Object.defineProperty(service, 'entityColumns', {
          get: () => entityColumns,
          configurable: true
        });
      });

      it('should have correct entity columns', () => {
        expect(service['entityColumns']).toEqual(entityColumns);
      });

      it('should validate the user is not read-only', async () => {
        await service.createOne(mockReq, mockDto);
        expect(validateNotReadOnly).toHaveBeenCalledWith(mockReq.auth, dataSource);
      });

      it('should handle read-only validation failure', async () => {
        (validateNotReadOnly as jest.Mock).mockRejectedValue(new Error('read only'));
        await expect(service.createOne(mockReq, mockDto)).rejects.toThrow('read only');
      });

      it('blocks every write of a read-only user', async () => {
        (validateNotReadOnly as jest.Mock).mockRejectedValue(new Error('read only'));
        await expect(service.createMany(mockReq, { bulk: [mockDto] })).rejects.toThrow('read only');
        await expect(service.updateOne(mockReq, mockDto)).rejects.toThrow('read only');
        await expect(service.replaceOne(mockReq, mockDto)).rejects.toThrow('read only');
        await expect(service.deleteOne(mockReq)).rejects.toThrow('read only');
      });

      it('should inject user data for single item', async () => {
        const dtoCopy = { ...mockDto };
        await service.createOne(mockReq, dtoCopy);
        expect(dtoCopy).toHaveProperty('userId', 123);
      });

      it('should inject user data for multiple items', async () => {
        const mockItems = [{ name: 'test1' }, { name: 'test2' }];
        const dtoCopy = {
          bulk: mockItems.map(item => ({ ...item }))
        };
        await service.createMany(mockReq, dtoCopy);
        dtoCopy.bulk.forEach(item => {
          expect(item).toHaveProperty('userId', 123);
        });
      });

      it('should force the caller userId for a non-admin', async () => {
        const dtoCopy = { ...mockDto, userId: 456 };
        await service.createOne(mockReq, dtoCopy);
        expect(dtoCopy.userId).toBe(123);
      });

      it('should force the caller userId on every bulk item for a non-admin', async () => {
        const dtoCopy = { bulk: [{ name: 'a', userId: 456 }, { name: 'b', userId: 789 }] };
        await service.createMany(mockReq, dtoCopy);
        dtoCopy.bulk.forEach(item => expect(item.userId).toBe(123));
      });

      it('should drop a client-supplied id on create', async () => {
        const dtoCopy: any = { ...mockDto, id: 99 };
        await service.createOne(mockReq, dtoCopy);
        expect(dtoCopy).not.toHaveProperty('id');
      });

      it('should keep an explicit userId but drop the id for an admin', async () => {
        const adminReq = { ...mockReq, auth: { id: 1, permissions: { admin: true } } } as any;
        const dtoCopy: any = { ...mockDto, userId: 456, id: 99 };
        await service.createOne(adminReq, dtoCopy);
        expect(dtoCopy.userId).toBe(456);
        expect(dtoCopy).not.toHaveProperty('id');
      });

      it('should keep an explicit userId when there is no auth (internal call)', () => {
        const dtoCopy: any = { ...mockDto, userId: 456 };
        service.insertUserDataBeforeCreate(dtoCopy, undefined);
        expect(dtoCopy.userId).toBe(456);
      });

      it('should pin userId on updateOne for a non-admin', async () => {
        const superSpy = jest.spyOn(TypeOrmCrudService.prototype, 'updateOne').mockResolvedValue({} as any);
        const dtoCopy: any = { name: 'x', userId: 456 };
        await service.updateOne(mockReq, dtoCopy);
        expect(dtoCopy.userId).toBe(123);
        expect(superSpy).toHaveBeenCalledWith(mockReq, dtoCopy);
      });

      it('should not touch userId on updateOne for an admin', async () => {
        jest.spyOn(TypeOrmCrudService.prototype, 'updateOne').mockResolvedValue({} as any);
        const adminReq = { ...mockReq, auth: { id: 1, permissions: { admin: true } } } as any;
        const dtoCopy: any = { name: 'x', userId: 456 };
        await service.updateOne(adminReq, dtoCopy);
        expect(dtoCopy.userId).toBe(456);
      });

      it('should require the row to be visible before replaceOne', async () => {
        const getOneSpy = jest.spyOn(service as any, 'getOneOrFail').mockResolvedValue({ id: 5 });
        const superSpy = jest.spyOn(TypeOrmCrudService.prototype, 'replaceOne').mockResolvedValue({} as any);
        const dtoCopy: any = { name: 'x', userId: 456 };
        await service.replaceOne(mockReq, dtoCopy);
        expect(getOneSpy).toHaveBeenCalledWith(mockReq);
        expect(dtoCopy.userId).toBe(123);
        expect(superSpy).toHaveBeenCalled();
      });

      it('should reject replaceOne of a row the non-admin cannot see', async () => {
        jest.spyOn(service as any, 'getOneOrFail').mockRejectedValue(new Error('not found'));
        const superSpy = jest.spyOn(TypeOrmCrudService.prototype, 'replaceOne').mockResolvedValue({} as any);
        await expect(service.replaceOne(mockReq, { name: 'x' } as any)).rejects.toThrow('not found');
        expect(superSpy).not.toHaveBeenCalled();
      });

      it('should reject creates when the auth filter is NO_DATA_FILTER', async () => {
        const noDataReq = { ...mockReq, parsed: { ...mockReq.parsed, search: { $and: [NO_DATA_FILTER] } } } as any;
        await expect(service.createOne(noDataReq, { name: 'x' } as any)).rejects.toThrow(ForbiddenException);
        await expect(service.createMany(noDataReq, { bulk: [{ name: 'x' }] } as any)).rejects.toThrow(ForbiddenException);
      });

      it('should allow writes when the auth filter is a tenant filter', async () => {
        const tenantReq = { ...mockReq, parsed: { ...mockReq.parsed, search: { $and: [{ userId: 123 }] } } } as any;
        await expect(service.createOne(tenantReq, { name: 'x' } as any)).resolves.toBeDefined();
      });

      it('should run the visibility check on replaceOne for an admin too', async () => {
        const getOneSpy = jest.spyOn(service as any, 'getOneOrFail').mockResolvedValue({ id: 5 });
        jest.spyOn(TypeOrmCrudService.prototype, 'replaceOne').mockResolvedValue({} as any);
        const adminReq = { ...mockReq, auth: { id: 1, permissions: { admin: true } } } as any;
        const dtoCopy: any = { name: 'x', userId: 456 };
        await service.replaceOne(adminReq, dtoCopy);
        expect(getOneSpy).toHaveBeenCalledWith(adminReq);
        expect(dtoCopy.userId).toBe(456);
      });
    });

    describe('without userId column', () => {
      beforeEach(() => {
        entityColumns = ['id', 'name'];
        Object.defineProperty(service, 'entityColumns', {
          get: () => entityColumns,
          configurable: true
        });
      });

      it('should have correct entity columns', () => {
        expect(service['entityColumns']).toEqual(entityColumns);
      });

      it('should validate the user is not read-only', async () => {
        await service.createOne(mockReq, mockDto);
        expect(validateNotReadOnly).toHaveBeenCalledWith(mockReq.auth, dataSource);
      });

      it('should not inject userId for single item', async () => {
        const dtoCopy = { ...mockDto };
        await service.createOne(mockReq, dtoCopy);
        expect(dtoCopy).not.toHaveProperty('userId');
      });

      it('should not inject userId for multiple items', async () => {
        const mockItems = [{ name: 'test1' }, { name: 'test2' }];
        const dtoCopy = {
          bulk: mockItems.map(item => ({ ...item }))
        };
        await service.createMany(mockReq, dtoCopy);
        dtoCopy.bulk.forEach(item => {
          expect(item).not.toHaveProperty('userId');
        });
      });
    
      describe('Export/Import Operations', () => {
        describe('getDataForExport', () => {
          it('should call processReqForExport when defined', async () => {
            const mockProcessReqForExport = jest.fn();
            const mockExportDefinition = {
              processReqForExport: mockProcessReqForExport
            };
            Object.defineProperty(service, 'exportDefinition', {
              get: () => mockExportDefinition
            });
    
            await service.getDataForExport(mockReq);
            expect(mockProcessReqForExport).toHaveBeenCalled();
          });
    
          it('should not leak processReqForExport query changes to the shared route options', async () => {
            const query = { join: { student: { eager: false } } };
            const routeOptions = { ...mockReq.options, query };
            const req = { ...mockReq, options: routeOptions } as any;
            const processReqForExport = jest.fn((exportReq: any) => {
              exportReq.options.query.join = { student: { eager: true } };
              return Promise.resolve([exportReq.options.query.join]);
            });
            Object.defineProperty(service, 'exportDefinition', {
              get: () => ({ processReqForExport })
            });

            expect(await service.getDataForExport(req)).toEqual([{ student: { eager: true } }]);
            expect(routeOptions.query).toBe(query);
            expect(query).toEqual({ join: { student: { eager: false } } });
          });

          it('should call getDataForExportInner directly when processReqForExport not defined', async () => {
            const mockData = [{ id: 1, name: 'test' }];
            jest.spyOn(service as any, 'getDataForExportInner').mockResolvedValue(mockData);
            
            const result = await service.getDataForExport(mockReq);
            expect(result).toEqual(mockData);
          });
        });
    
        describe('getExportHeaders', () => {
          it('should use custom headers when defined', () => {
            const customHeaders = [{ key: 'name', label: 'Name' }];
            const mockExportDefinition = {
              getExportHeaders: jest.fn().mockReturnValue(customHeaders)
            };
            Object.defineProperty(service, 'exportDefinition', {
              get: () => mockExportDefinition
            });
    
            const result = service.getExportHeaders(mockReq, []);
            expect(result).toEqual(customHeaders);
          });
    
          it('should use entity columns when custom headers not defined', () => {
            const result = service.getExportHeaders(mockReq, []);
            expect(result).toEqual(entityColumns);
          });
    
          it('should include pivot headers when pivot data present', () => {
            const pivotData = [{
              headers: [{ key: 'pivotCol', label: 'Pivot Column' }]
            }];
            const reqWithPivot = {
              ...mockReq,
              parsed: {
                ...mockReq.parsed,
                extra: { pivot: 'TestPivot' }
              }
            };
    
            const result = service.getExportHeaders(reqWithPivot, pivotData);
            expect(result).toEqual([
              ...entityColumns,
              { key: 'pivotCol', label: 'Pivot Column' }
            ]);
          });
        });
    
        describe('getImportDefinition', () => {
          it('should use custom import definition when defined', () => {
            const customImportDef = { importFields: ['name'] };
            const mockExportDefinition = {
              getImportDefinition: jest.fn().mockReturnValue(customImportDef)
            };
            Object.defineProperty(service, 'exportDefinition', {
              get: () => mockExportDefinition
            });
    
            const result = service.getImportDefinition();
            expect(result).toEqual(customImportDef);
          });
    
          it('should generate default import definition when custom not defined', () => {
            entityColumns = ['id', 'name', 'userId', 'createdAt', 'updatedAt', 'description'];
            const result = service.getImportDefinition();
            expect(result.importFields).toEqual(['name', 'description']);
          });
        });
      });
    
      describe('Report and Action Operations', () => {
        describe('getReportData', () => {
          it('should return report data with generator and params', async () => {
            const result = await service.getReportData(mockReq);
            expect(result).toHaveProperty('generator');
            expect(result).toHaveProperty('params', mockReq.parsed.extra);
            expect(result.generator.constructor.name).toBe('ParamsToJsonReportGenerator');
          });
        });
    
        describe('doAction', () => {
          it('should return default response', async () => {
            const result = await service.doAction(mockReq, {});
            expect(result).toBe('done nothing');
          });

          describe('fixTimezoneShift action', () => {
            const fixTimezoneShiftReq = {
              ...mockReq,
              parsed: { ...mockReq.parsed, extra: { action: 'fixTimezoneShift', ids: '1,2' } },
            } as unknown as CrudRequest;

            it('should reject non-admin callers', async () => {
              await expect(service.doAction({ ...fixTimezoneShiftReq, auth: { permissions: {} } }, {}))
                .rejects.toThrow();
            });

            it('should return a message and skip work when no ids are given', async () => {
              const adminReq = {
                ...fixTimezoneShiftReq,
                auth: { permissions: { admin: true } },
                parsed: { ...fixTimezoneShiftReq.parsed, extra: { action: 'fixTimezoneShift' } },
              } as unknown as CrudRequest;

              const result = await service.doAction(adminReq, {});

              expect(result).toBe('לא נבחרו רשומות');
              expect(fixTimezoneShift).not.toHaveBeenCalled();
            });

            it('should resolve ids via getSelectedIds (respecting crudAuth) and delegate to fixTimezoneShift', async () => {
              const adminReq = { ...fixTimezoneShiftReq, auth: { permissions: { admin: true } } } as unknown as CrudRequest;
              jest.spyOn(service, 'getSelectedIds').mockResolvedValue([1, 2]);

              const result = await service.doAction(adminReq, {});

              expect(service.getSelectedIds).toHaveBeenCalledWith(adminReq);
              expect(fixTimezoneShift).toHaveBeenCalledWith(repository, [1, 2]);
              expect(result).toBe('תוקנו 2 רשומות');
            });
          });

          describe('bulkEdit action', () => {
            const bulkEditReq = {
              ...mockReq,
              parsed: { ...mockReq.parsed, extra: { action: 'bulkEdit', ids: '1,2,99', count: '3', date: '2026-10-11', comment: '', active: 'false' } },
            } as unknown as CrudRequest;
            const columnTypes: Record<string, any> = { count: 'int', date: 'date', comment: 'varchar', active: Boolean, name: String };

            beforeEach(() => {
              (repository as any).metadata.name = 'TestEntity';
              (repository as any).metadata.findColumnWithPropertyName = (name: string) =>
                name in columnTypes ? { propertyName: name, type: columnTypes[name] } : undefined;
              (repository as any).update = jest.fn().mockResolvedValue({ affected: 2 });
              jest.spyOn(service, 'getSelectedIds').mockResolvedValue([1, 2]);
            });

            it('should do nothing when bulkEditFields is not configured', async () => {
              const result = await service.doAction(bulkEditReq, {});

              expect(result).toBe('done nothing');
              expect((repository as any).update).not.toHaveBeenCalled();
            });

            it('should update only the filled allowed fields on the rows the caller can see', async () => {
              (service as any).bulkEditFields = ['count', 'date', 'comment', 'active'];

              const result = await service.doAction(bulkEditReq, {});

              expect(service.getSelectedIds).toHaveBeenCalledWith(bulkEditReq);
              const [where, update] = (repository as any).update.mock.calls[0];
              expect(where.id.value).toEqual([1, 2]);
              expect(update).toEqual({ count: 3, date: new Date('2026-10-11'), active: false });
              expect(result).toBe('עודכנו 2 רשומות');
            });

            it('should reject a value the entity validation rejects, without updating', async () => {
              (service as any).bulkEditFields = ['count'];
              const bulkEditUtil = require('../../utils/entity/bulkEdit.util');
              const spy = jest.spyOn(bulkEditUtil, 'validateBulkEditUpdate').mockRejectedValue(new Error('count must be a positive number'));

              await expect(service.doAction(bulkEditReq, {})).rejects.toThrow('count must be a positive number');
              expect((repository as any).update).not.toHaveBeenCalled();
              spy.mockRestore();
            });

            it('should check references of the bulk update before updating', async () => {
              (service as any).bulkEditFields = ['count'];
              const spy = jest.spyOn(service as any, 'assertReferencesOwned').mockRejectedValue(new BadRequestException('Invalid reference: count'));

              await expect(service.doAction(bulkEditReq, {})).rejects.toThrow('Invalid reference');
              expect(spy).toHaveBeenCalledWith([{ count: 3 }], 123, undefined, (repository as any).metadata);
              expect((repository as any).update).not.toHaveBeenCalled();
              spy.mockRestore();
            });

            it('should ignore fields that are not in bulkEditFields', async () => {
              (service as any).bulkEditFields = ['count'];
              const req = { ...bulkEditReq, parsed: { ...bulkEditReq.parsed, extra: { action: 'bulkEdit', ids: '1', name: 'x' } } } as unknown as CrudRequest;

              const result = await service.doAction(req, {});

              expect((repository as any).update).not.toHaveBeenCalled();
              expect(result).toBe('לא נבחרו שדות לעדכון');
            });

            it('should do nothing when no selected row is accessible', async () => {
              (service as any).bulkEditFields = ['count'];
              (service.getSelectedIds as jest.Mock).mockResolvedValue([]);

              const result = await service.doAction(bulkEditReq, {});

              expect((repository as any).update).not.toHaveBeenCalled();
              expect(result).toBe('לא נבחרו רשומות');
            });
          });
        });
      });
    
      describe('Pivot Operations', () => {
        describe('getPivotData', () => {
          it('should get and populate pivot data when records exist', async () => {
            const mockData = {
              data: [{ id: 1, name: 'test' }],
              count: 1,
              total: 1,
              page: 1,
              pageCount: 1
            };
            jest.spyOn(service, 'getMany').mockResolvedValue(mockData);
            jest.spyOn(service as any, 'populatePivotData').mockResolvedValue(undefined);
    
            const reqWithPivot = {
              ...mockReq,
              parsed: {
                ...mockReq.parsed,
                extra: { pivot: '?TestPivot' }
              }
            };
    
            await service.getPivotData(reqWithPivot);
            expect(service['populatePivotData']).toHaveBeenCalledWith(
              'TestPivot',
              mockData.data,
              reqWithPivot.parsed.extra,
              reqWithPivot.parsed.filter,
              reqWithPivot.auth
            );
          });
    
          it('should handle empty results', async () => {
            const mockData = {
              data: [],
              count: 0,
              total: 0,
              page: 1,
              pageCount: 0
            };
            jest.spyOn(service, 'getMany').mockResolvedValue(mockData);
            const populateSpy = jest.spyOn(service as any, 'populatePivotData');
    
            const reqWithPivot = {
              ...mockReq,
              parsed: {
                ...mockReq.parsed,
                extra: { pivot: '?TestPivot' }
              }
            };
    
            const result = await service.getPivotData(reqWithPivot);
            expect(populateSpy).not.toHaveBeenCalled();
            expect(result).toEqual(mockData);
          });
    
          it('should handle array response from getMany', async () => {
            const mockData = [{ id: 1, name: 'test' }];
            jest.spyOn(service, 'getMany').mockResolvedValue(mockData);
            jest.spyOn(service as any, 'populatePivotData').mockResolvedValue(undefined);
    
            const reqWithPivot = {
              ...mockReq,
              parsed: {
                ...mockReq.parsed,
                extra: { pivot: '?TestPivot' }
              }
            };
    
            const result = await service.getPivotData(reqWithPivot);
            expect(service['populatePivotData']).toHaveBeenCalled();
            expect(result).toEqual(mockData);
          });
        });
    
        describe('populatePivotData', () => {
          it('should do nothing by default', async () => {
            const result = await service['populatePivotData']('test', [], {}, [], {});
            expect(result).toBeUndefined();
          });
        });
      });
    });
  });

  describe('tenant reference check', () => {
    class Student { }
    let count: jest.Mock;

    beforeEach(() => {
      entityColumns = ['id', 'userId', 'name', 'studentReferenceId'];
      Object.defineProperty(service, 'entityColumns', { get: () => entityColumns, configurable: true });
      const joinColumn = { databaseName: 'studentReferenceId', referencedColumn: { propertyName: 'id' } };
      (repository.metadata as any).columns = [
        { propertyName: 'id', databaseName: 'id' },
        { propertyName: 'userId', databaseName: 'user_id' },
        { propertyName: 'studentReferenceId', databaseName: 'studentReferenceId' },
        { propertyName: 'student', databaseName: 'studentReferenceId', relationMetadata: {} },
      ];
      (repository.metadata as any).relations = [{
        isManyToOne: true,
        propertyName: 'student',
        joinColumns: [joinColumn],
        inverseEntityMetadata: { target: Student, findColumnWithPropertyName: (name: string) => name === 'userId' ? {} : undefined },
      }];
      count = jest.fn().mockResolvedValue(1);
      (dataSource as any).getRepository = jest.fn().mockReturnValue({ count });
      jest.spyOn(TypeOrmCrudService.prototype, 'updateOne').mockResolvedValue({ id: 1 } as any);
      jest.spyOn(TypeOrmCrudService.prototype, 'replaceOne').mockResolvedValue({ id: 1 } as any);
    });

    afterEach(() => {
      delete (repository.metadata as any).relations;
    });

    it('accepts a reference owned by the caller', async () => {
      await service.createOne(mockReq, { name: 'x', studentReferenceId: 5 } as any);
      expect(dataSource.getRepository).toHaveBeenCalledWith(Student);
      expect(count.mock.calls[0][0].where.userId).toBe(123);
    });

    it('rejects a reference owned by another tenant on create', async () => {
      count.mockResolvedValue(0);
      await expect(service.createOne(mockReq, { name: 'x', studentReferenceId: 5 } as any)).rejects.toThrow(BadRequestException);
    });

    it('rejects when any bulk item points at another tenant', async () => {
      count.mockResolvedValue(1);
      const bulk = { bulk: [{ name: 'a', studentReferenceId: 5 }, { name: 'b', studentReferenceId: 6 }] };
      await expect(service.createMany(mockReq, bulk as any)).rejects.toThrow(BadRequestException);
    });

    it('skips the check for an admin', async () => {
      const adminReq = { ...mockReq, auth: { id: 1, permissions: { admin: true } } } as any;
      count.mockResolvedValue(0);
      await expect(service.createOne(adminReq, { name: 'x', studentReferenceId: 5 } as any)).resolves.toBeDefined();
      expect(count).not.toHaveBeenCalled();
    });

    it('does not query when no reference is sent', async () => {
      await service.createOne(mockReq, { name: 'x' } as any);
      expect(count).not.toHaveBeenCalled();
    });

    it('saves a 0 reference as empty instead of checking it', async () => {
      count.mockResolvedValue(0);
      const bulk = { bulk: [{ name: 'a', studentReferenceId: 0 }, { name: 'b', studentReferenceId: '0' }] };
      await expect(service.createMany(mockReq, bulk as any)).resolves.toBeDefined();
      expect(count).not.toHaveBeenCalled();
      expect(bulk.bulk.map(item => item.studentReferenceId)).toEqual([null, null]);
    });

    it('allows an update that keeps the stored reference', async () => {
      jest.spyOn(service as any, 'getOneOrFail').mockResolvedValue({ id: 1, studentReferenceId: 5 } as any);
      count.mockResolvedValue(0);
      await expect(service.updateOne(mockReq, { name: 'y', studentReferenceId: '5' } as any)).resolves.toBeDefined();
      expect(count).not.toHaveBeenCalled();
    });

    it('rejects an update that changes the reference to another tenant', async () => {
      jest.spyOn(service as any, 'getOneOrFail').mockResolvedValue({ id: 1, studentReferenceId: 5 } as any);
      count.mockResolvedValue(0);
      await expect(service.updateOne(mockReq, { studentReferenceId: 7 } as any)).rejects.toThrow(BadRequestException);
    });

    it('checks a reference sent as a relation object', async () => {
      count.mockResolvedValue(0);
      await expect(service.createOne(mockReq, { name: 'x', student: { id: 9 } } as any)).rejects.toThrow('Invalid reference: student');
    });

    it('allows an update that sends the unchanged relation object', async () => {
      jest.spyOn(service as any, 'getOneOrFail').mockResolvedValue({ id: 1, studentReferenceId: 5 } as any);
      count.mockResolvedValue(0);
      await expect(service.updateOne(mockReq, { studentReferenceId: 5, student: { id: 5, name: 'a' } } as any)).resolves.toBeDefined();
      expect(count).not.toHaveBeenCalled();
    });

    it('drops nested child collections from a tenant dto', async () => {
      (repository.metadata as any).relations.push({ isOneToMany: true, propertyName: 'notes', joinColumns: [] });
      const dto: any = { name: 'x', notes: [{ userId: 999, text: 'n' }] };
      await service.createOne(mockReq, dto);
      expect(dto).not.toHaveProperty('notes');
    });

    it('keeps nested child collections for an admin', async () => {
      (repository.metadata as any).relations.push({ isOneToMany: true, propertyName: 'notes', joinColumns: [] });
      const adminReq = { ...mockReq, auth: { id: 1, permissions: { admin: true } } } as any;
      const dto: any = { name: 'x', notes: [{ text: 'n' }] };
      await service.createOne(adminReq, dto);
      expect(dto.notes).toHaveLength(1);
    });

    it('rejects a replace that changes the reference to another tenant', async () => {
      jest.spyOn(service as any, 'getOneOrFail').mockResolvedValue({ id: 1, studentReferenceId: 5 } as any);
      count.mockResolvedValue(0);
      await expect(service.replaceOne(mockReq, { studentReferenceId: 7 } as any)).rejects.toThrow(BadRequestException);
    });
  });
});
