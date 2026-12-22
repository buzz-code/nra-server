import { BadRequestException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { validateBulk, validateUserHasPaid, validateNotTrialEnded, validateAccessNotEnded, validateNotReadOnly, getReadOnlyMessage, READ_ONLY_MESSAGE, ACCESS_ENDED_MESSAGE, getUserAdditionalData, getUserMailAddressFrom } from '../base-entity.util';
import { User } from '@shared/entities/User.entity';
import { IsString, IsNumber, IsNotEmpty } from 'class-validator';
import { CrudValidationGroups } from '@dataui/crud';
import { Expose } from 'class-transformer';

// Create a proper entity class for testing
class TestEntity {
  @Expose()
  @IsNumber({}, { 
    always: true,
    groups: [CrudValidationGroups.CREATE]
  })
  @IsNotEmpty({ 
    always: true,
    groups: [CrudValidationGroups.CREATE] 
  })
  id: number;

  @Expose()
  @IsNumber({}, { 
    always: true,
    groups: [CrudValidationGroups.CREATE]
  })
  @IsNotEmpty({ 
    always: true,
    groups: [CrudValidationGroups.CREATE] 
  })
  userId: number;

  @Expose()
  @IsString({ 
    always: true,
    groups: [CrudValidationGroups.CREATE]
  })
  @IsNotEmpty({ 
    always: true,
    groups: [CrudValidationGroups.CREATE] 
  })
  name: string;
}

describe('base-entity.util', () => {
  let mockDataSource: Partial<DataSource>;
  let mockUserRepository: Partial<Repository<User>>;

  beforeEach(() => {
    mockUserRepository = {
      findOne: jest.fn(),
    };

    mockDataSource = {
      getRepository: jest.fn().mockReturnValue(mockUserRepository),
    };
  });

  describe('validateBulk', () => {
    it('should validate valid bulk data', async () => {
      const bulk = [
        { id: 1, userId: 1, name: 'Test 1' },
        { id: 2, userId: 2, name: 'Test 2' },
      ];

      await expect(validateBulk(bulk, TestEntity)).resolves.not.toThrow();
    });

    it('should throw error for invalid bulk data', async () => {
      const bulk = [
        { id: 'not-a-number', userId: 'not-a-number', name: 123 }, // All types are wrong
      ];

      await expect(validateBulk(bulk, TestEntity))
        .rejects
        .toThrow();
    });

    it('should throw error for empty bulk array', async () => {
      const bulk: any[] = [];

      await expect(validateBulk(bulk, TestEntity))
        .rejects
        .toThrow('bulk should not be empty');
    });
  });

  describe('access end date (additionalData.trialEndDate)', () => {
    const daysFromNow = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    const validators = { validateNotReadOnly, validateAccessNotEnded, validateUserHasPaid, validateNotTrialEnded };

    for (const [name, validate] of Object.entries(validators)) {
      describe(name, () => {
        it('blocks a paid user after the last day', async () => {
          mockUserRepository.findOne = jest.fn().mockResolvedValue({ isPaid: true, additionalData: { trialEndDate: daysFromNow(-2) } });
          await expect(validate({ id: 1 }, mockDataSource as DataSource)).rejects.toThrow(BadRequestException);
        });

        it('allows an active user on the last day itself', async () => {
          mockUserRepository.findOne = jest.fn().mockResolvedValue({ isPaid: true, additionalData: { trialEndDate: daysFromNow(-0.5) } });
          await expect(validate({ id: 1 }, mockDataSource as DataSource)).resolves.not.toThrow();
        });

        it('allows an active user with no date', async () => {
          mockUserRepository.findOne = jest.fn().mockResolvedValue({ isPaid: true, additionalData: null });
          await expect(validate({ id: 1 }, mockDataSource as DataSource)).resolves.not.toThrow();
        });

        it('blocks a not-active user even with a future date', async () => {
          mockUserRepository.findOne = jest.fn().mockResolvedValue({ isPaid: false, additionalData: { trialEndDate: daysFromNow(30) } });
          await expect(validate({ id: 1 }, mockDataSource as DataSource)).rejects.toThrow(BadRequestException);
        });

        it('never blocks an admin', async () => {
          mockUserRepository.findOne = jest.fn().mockResolvedValue({ additionalData: { trialEndDate: daysFromNow(-2) } });
          await expect(validate({ id: 1, permissions: { admin: true } }, mockDataSource as DataSource)).resolves.not.toThrow();
        });

        it('returns early if no userId', async () => {
          mockUserRepository.findOne = jest.fn();
          await expect(validate({}, mockDataSource as DataSource)).resolves.not.toThrow();
          expect(mockUserRepository.findOne).not.toHaveBeenCalled();
        });
      });
    }
  });

  describe('read-only mark (additionalData.readOnly)', () => {
    it('explains why the user is read-only', () => {
      expect(getReadOnlyMessage({ isPaid: true, additionalData: { readOnly: true } })).toBe(READ_ONLY_MESSAGE);
      expect(getReadOnlyMessage({ isPaid: false, additionalData: { readOnly: true } })).toBe(READ_ONLY_MESSAGE);
      expect(getReadOnlyMessage({ isPaid: false })).toBe(ACCESS_ENDED_MESSAGE);
      expect(getReadOnlyMessage({ isPaid: true, additionalData: { readOnly: false } })).toBeNull();
    });

    it('blocks a marked active user', async () => {
      mockUserRepository.findOne = jest.fn().mockResolvedValue({ isPaid: true, additionalData: { readOnly: true } });
      await expect(validateNotReadOnly({ id: 1 }, mockDataSource as DataSource)).rejects.toThrow(READ_ONLY_MESSAGE);
    });

    describe('with an effective user', () => {
      const mockUsers = (users: Record<number, any>) => {
        mockUserRepository.findOne = jest.fn().mockImplementation(async ({ where }) => users[where.id]);
      };
      const auth = { id: 2, effective_id: 1 };

      it('blocks when only the login user is marked', async () => {
        mockUsers({ 1: { isPaid: true }, 2: { isPaid: true, additionalData: { readOnly: true } } });
        await expect(validateNotReadOnly(auth, mockDataSource as DataSource)).rejects.toThrow(READ_ONLY_MESSAGE);
      });

      it('blocks when the effective user is read-only', async () => {
        mockUsers({ 1: { isPaid: false }, 2: { isPaid: true } });
        await expect(validateNotReadOnly(auth, mockDataSource as DataSource)).rejects.toThrow(ACCESS_ENDED_MESSAGE);
      });

      it('takes the access rule from the effective user only', async () => {
        mockUsers({ 1: { isPaid: true }, 2: { isPaid: false } });
        await expect(validateNotReadOnly(auth, mockDataSource as DataSource)).resolves.not.toThrow();
      });
    });
  });

  describe('getUserAdditionalData', () => {
    it('returns the user\'s additionalData', async () => {
      mockUserRepository.findOne = jest.fn().mockResolvedValue({ additionalData: { someKey: 'someValue' } });

      await expect(getUserAdditionalData(1, mockDataSource as DataSource))
        .resolves.toEqual({ someKey: 'someValue' });
    });

    it('returns an empty object when additionalData is null', async () => {
      mockUserRepository.findOne = jest.fn().mockResolvedValue({ additionalData: null });

      await expect(getUserAdditionalData(1, mockDataSource as DataSource))
        .resolves.toEqual({});
    });

    it('returns an empty object without a userId, and skips the query', async () => {
      await expect(getUserAdditionalData(undefined, mockDataSource as DataSource))
        .resolves.toEqual({});
      expect(mockUserRepository.findOne).not.toHaveBeenCalled();
    });
  });

  describe('getUserMailAddressFrom', () => {
    const mockDomain = 'test.com';

    it('should return admin mail address for admin user', async () => {
      const result = await getUserMailAddressFrom(
        { permissions: { admin: true } },
        mockDataSource as DataSource,
        mockDomain
      );

      expect(result).toEqual({
        name: 'מערכת יומן',
        address: 'test@' + mockDomain
      });
      expect(mockUserRepository.findOne).not.toHaveBeenCalled();
    });

    it('should return default address if user has no mail config', async () => {
      mockUserRepository.findOne = jest.fn().mockResolvedValue({
        mailAddressAlias: null,
        mailAddressTitle: null
      });

      const result = await getUserMailAddressFrom(
        { id: 1, permissions: {} },
        mockDataSource as DataSource,
        mockDomain
      );

      expect(result).toEqual({
        name: 'יש להגדיר שם',
        address: 'test@' + mockDomain
      });
    });

    it('should use title with default address if user has no alias', async () => {
      mockUserRepository.findOne = jest.fn().mockResolvedValue({
        mailAddressAlias: null,
        mailAddressTitle: 'Test User'
      });

      const result = await getUserMailAddressFrom(
        { id: 1, permissions: {} },
        mockDataSource as DataSource,
        mockDomain
      );

      expect(result).toEqual({
        name: 'Test User',
        address: 'test@' + mockDomain
      });
    });

    it('should return user mail address for configured user', async () => {
      mockUserRepository.findOne = jest.fn().mockResolvedValue({
        mailAddressAlias: 'user1',
        mailAddressTitle: 'Test User'
      });

      const result = await getUserMailAddressFrom(
        { id: 1, permissions: {} },
        mockDataSource as DataSource,
        mockDomain
      );

      expect(result).toEqual({
        name: 'Test User',
        address: 'user1@' + mockDomain
      });
    });
  });
});