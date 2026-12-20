import { Address } from "@nestjs-modules/mailer/dist/interfaces/send-mail-options.interface";
import { BadRequestException } from "@nestjs/common";
import { getUserIdFromUser } from "@shared/auth/auth.util";
import { isAdmin } from "@shared/utils/permissionsUtil";
import { User } from "@shared/entities/User.entity";
import { plainToInstance, Type } from "class-transformer";
import { ArrayNotEmpty, IsArray, validate, ValidateNested } from "class-validator";
import { DataSource } from "typeorm";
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

export const ACCESS_ENDED_MESSAGE = 'הגישה למערכת הסתיימה. לחידוש הגישה יש להסדיר את התשלום';

// A user that is not active (isPaid = false) is always blocked. An active user is blocked from
// the day after additionalData.trialEndDate (last day of access, inclusive). No date = no limit.
export function isAccessEnded(user: { isPaid?: boolean, additionalData?: any }): boolean {
    if (!user?.isPaid) return true;
    if (!user.additionalData?.trialEndDate) return false;
    const DAY_MS = 24 * 60 * 60 * 1000;
    return Date.now() >= new Date(user.additionalData.trialEndDate).getTime() + DAY_MS;
}

export async function validateAccessNotEnded(auth: any, dataSource: DataSource) {
    const userId = getUserIdFromUser(auth);
    if (!userId || isAdmin(auth)) return;

    const userInfo = await dataSource.getRepository(User)
        .findOne({ where: { id: userId }, select: { isPaid: true, additionalData: true } });
    if (isAccessEnded(userInfo)) {
        throw new BadRequestException(ACCESS_ENDED_MESSAGE);
    }
}

// Kept for existing callers: same check as validateAccessNotEnded.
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
