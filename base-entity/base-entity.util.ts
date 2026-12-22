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

// The access date alone decides (isPaid is only a record of payment): from the day after
// additionalData.trialEndDate (last day of access, inclusive) the user is read-only - sees,
// exports and reports on everything but changes nothing. No date = no limit.
export function isAccessEnded(user: { additionalData?: any }): boolean {
    const trialEndDate = user?.additionalData?.trialEndDate;
    if (!trialEndDate) return false;
    return Date.now() >= new Date(trialEndDate).getTime() + DAY_MS;
}

// The same rule as an SQL condition, for filtering users. Bind :today to getToday().
export function getAccessEndedSql(additionalDataColumn: string): string {
    const json = `IF(JSON_VALID(${additionalDataColumn}), ${additionalDataColumn}, '{}')`;
    const date = `LEFT(JSON_UNQUOTE(JSON_EXTRACT(${json}, '$.trialEndDate')), 10)`;
    return `COALESCE(${date} REGEXP '^[0-9]{4}-' AND ${date} < :today, 0)`;
}

export const getToday = (now = new Date()): string => now.toISOString().slice(0, 10);

// New users get a month of regular use (last day of access, YYYY-MM-DD)
export const NEW_USER_ACCESS_DAYS = 30;
export function getNewUserAccessEndDate(now = new Date()): string {
    return getToday(new Date(now.getTime() + NEW_USER_ACCESS_DAYS * DAY_MS));
}

// Why the user is read-only, or null.
export function getReadOnlyMessage(user: { additionalData?: any }): string | null {
    return isAccessEnded(user) ? ACCESS_ENDED_MESSAGE : null;
}

export async function getReadOnlyMessageByAuth(auth: any, userRepository: Repository<User>): Promise<string | null> {
    const userId = getUserIdFromUser(auth);
    if (!userId) return null;

    return getReadOnlyMessage(await userRepository.findOne({ where: { id: userId }, select: { additionalData: true } }));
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
