import { Address } from "@nestjs-modules/mailer/dist/interfaces/send-mail-options.interface";
import { BadRequestException } from "@nestjs/common";
import { getUserIdFromUser } from "@shared/auth/auth.util";
import { isAdmin } from "@shared/utils/permissionsUtil";
import { User } from "@shared/entities/User.entity";
import { plainToInstance, Type } from "class-transformer";
import { ArrayNotEmpty, IsArray, validate, ValidateNested } from "class-validator";
import { DataSource, Repository } from "typeorm";
import { Entity } from "./interface";

export async function validateBulk<T extends Entity>(bulk: any[], model: any) {
    class BulkDtoImpl {
        @IsArray({ always: true })
        @ArrayNotEmpty({ 
            always: true, 
            message: 'bulk should not be empty' 
        })
        @ValidateNested({ 
            each: true, 
            always: true,
        })
        @Type(() => model)
        bulk: T[];
    }

    const myDtoObject = plainToInstance(BulkDtoImpl, { bulk });
    const errors = await validate(myDtoObject, { 
        forbidUnknownValues: true,
        validationError: { target: false },
        whitelist: true
    });

    if (errors.length > 0) {
        const firstError = errors[0];
        if (firstError.constraints) {
            throw new Error(Object.values(firstError.constraints)[0]);
        }
        
        const nestedErrors = firstError.children
            ?.flatMap(child => child.children)
            ?.flatMap(child => child?.constraints ? Object.values(child.constraints) : [])
            ?.filter(Boolean);

        if (nestedErrors?.length > 0) {
            throw new Error(nestedErrors[0]);
        }

        throw new Error('Validation failed');
    }
}

export const ACCESS_ENDED_MESSAGE = 'הגישה לעריכה הסתיימה והמערכת פתוחה לצפייה בלבד. לחידוש הגישה יש להסדיר את התשלום';

const DAY_MS = 24 * 60 * 60 * 1000;
const getDay = (daysFromToday = 0): string => new Date(Date.now() + daysFromToday * DAY_MS).toISOString().slice(0, 10);

// User.accessEndDate (last day of access, YYYY-MM-DD) alone decides: from the day after it the user
// is read-only - sees, exports and reports on everything but changes nothing. No date = no limit.
export function getReadOnlyMessage(user: { accessEndDate?: string | null }): string | null {
    return user?.accessEndDate && user.accessEndDate < getDay() ? ACCESS_ENDED_MESSAGE : null;
}

// New users get a month of regular use
export const getNewUserAccessEndDate = (): string => getDay(30);

// SQL conditions for the user list, by access status
export function getAccessFilter(status: string, column: string): [string, Record<string, string>] | undefined {
    const today = getDay();
    const soon = getDay(30);
    const [year, month] = today.split('-').map(Number);
    const yearEnd = `${month > 8 ? year + 1 : year}-08-31`;
    switch (status) {
        case 'active': return [`(${column} IS NULL OR ${column} >= :today)`, { today }];
        case 'endingSoon': return [`${column} BETWEEN :today AND :soon`, { today, soon }];
        case 'yearEnd': return [`${column} >= :yearEnd`, { yearEnd }];
        case 'ended': return [`${column} < :today`, { today }];
    }
}

export async function getReadOnlyMessageByAuth(auth: any, userRepository: Repository<User>): Promise<string | null> {
    const userId = getUserIdFromUser(auth);
    if (!userId) return null;

    return getReadOnlyMessage(await userRepository.findOne({ where: { id: userId }, select: { accessEndDate: true } }));
}

export async function validateNotReadOnly(auth: any, dataSource: DataSource) {
    const message = await getReadOnlyMessageByAuth(auth, dataSource.getRepository(User));
    if (message) {
        // Not a 403: the client logs the user out on 401/403
        throw new BadRequestException(message);
    }
}

// Kept for existing callers: same check as validateNotReadOnly.
export async function validateAccessNotEnded(auth: any, dataSource: DataSource) {
    await validateNotReadOnly(auth, dataSource);
}

export async function validateUserHasPaid(auth: any, dataSource: DataSource, _message?: string) {
    await validateAccessNotEnded(auth, dataSource);
}

export async function validateNotTrialEnded(auth: any, dataSource: DataSource, _message?: string) {
    await validateAccessNotEnded(auth, dataSource);
}

export async function getUserAdditionalData(userId: number, dataSource: DataSource): Promise<Record<string, any>> {
    if (!userId) return {};

    const userInfo = await dataSource.getRepository(User)
        .findOne({ where: { id: userId }, select: { additionalData: true } });
    return userInfo?.additionalData ?? {};
}

export async function getUserMailAddressFrom(auth: any, dataSource: DataSource, domain = 'mail.yoman.online'): Promise<Address> {
    if (isAdmin(auth)) {
        return {
            name: 'מערכת יומן',
            address: 'test@' + domain,
        };
    }

    const userData = await dataSource.getRepository(User)
        .findOne({ where: { id: getUserIdFromUser(auth) }, select: { mailAddressAlias: true, mailAddressTitle: true } });
    if (!userData?.mailAddressTitle) {
        return {
            name: 'יש להגדיר שם',
            address: 'test@' + domain,
        };
    }

    return {
        name: userData.mailAddressTitle,
        address: (userData.mailAddressAlias || 'test') + '@' + domain,
    };
}
