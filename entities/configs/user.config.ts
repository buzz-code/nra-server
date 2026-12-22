import { CrudAuthWithPermissionsFilter } from "@shared/auth/crud-auth.filter";
import { BaseEntityModuleOptions, Entity } from "@shared/base-entity/interface";
import { User } from "src/db/entities/User.entity";
import { BaseEntityService } from "@shared/base-entity/base-entity.service";
import { getAccessEndedSql, getNewUserAccessEndDate, getToday } from "@shared/base-entity/base-entity.util";
import { CreateManyDto, CrudRequest, CrudRequestOptions } from "@dataui/crud";
import { ParsedRequestParams } from "@dataui/crud-request";
import { DeepPartial, In } from "typeorm";
import { getAsArray, getAsBoolean } from "@shared/utils/queryParam.util";
import { hasPermission, isAdmin, permissionKeys } from "@shared/utils/permissionsUtil";
import { ForbiddenException } from "@nestjs/common";

function getConfig(): BaseEntityModuleOptions {
    return {
        entity: User,
        crudAuth: CrudAuthWithPermissionsFilter(permissions => permissions.showUsersData),
        service: UserService,
    }
}

// Reads are already limited by CrudAuthWithPermissionsFilter, but the CRUD
// write routes are not: any logged-in user could POST /user (even with
// permissions.admin) or replace any row via PUT /user/:id.
function assertCanWriteUsers(auth: any, dtos: any[] = []) {
    if (isAdmin(auth)) return;
    if (!hasPermission(auth, permissionKeys.showUsersData)) {
        throw new ForbiddenException();
    }
    // Only admins manage permissions. The field is dropped, not rejected,
    // because edit forms send the whole record back.
    dtos.forEach(dto => { if (dto) delete dto.permissions; });
}

// A user created without an access date gets the same month as a self-registered one.
function setDefaultAccessEndDate(dto: any) {
    if (!dto.additionalData?.trialEndDate) {
        dto.additionalData = { ...(dto.additionalData ?? {}), trialEndDate: getNewUserAccessEndDate() };
    }
}

class UserService<T extends Entity | User> extends BaseEntityService<T> {
    // extra.hasAccess=true/false: users whose access date has not passed / has passed
    async createBuilder(parsed: ParsedRequestParams, options: CrudRequestOptions, many = true, withDeleted = false) {
        const builder = await super.createBuilder(parsed, options, many, withDeleted);
        const hasAccess = getAsBoolean((parsed.extra as any)?.hasAccess);
        if (typeof hasAccess === 'boolean') {
            const ended = getAccessEndedSql(`${builder.alias}.additionalData`);
            builder.andWhere(`${ended} = ${hasAccess ? 0 : 1}`, { today: getToday() });
        }
        return builder;
    }

    async createOne(req: CrudRequest<any>, dto: DeepPartial<T>): Promise<T> {
        assertCanWriteUsers(req.auth, [dto]);
        setDefaultAccessEndDate(dto);
        return super.createOne(req, dto);
    }

    async createMany(req: CrudRequest<any>, dto: CreateManyDto<DeepPartial<T>>): Promise<T[]> {
        assertCanWriteUsers(req.auth, dto?.bulk);
        dto?.bulk?.forEach(setDefaultAccessEndDate);
        return super.createMany(req, dto);
    }

    async updateOne(req: CrudRequest<any>, dto: DeepPartial<T>): Promise<T> {
        assertCanWriteUsers(req.auth, [dto]);
        return super.updateOne(req, dto);
    }

    async replaceOne(req: CrudRequest<any>, dto: DeepPartial<T>): Promise<T> {
        assertCanWriteUsers(req.auth, [dto]);
        return super.replaceOne(req, dto);
    }

    async deleteOne(req: CrudRequest<any>): Promise<void | T> {
        assertCanWriteUsers(req.auth);
        return super.deleteOne(req);
    }

    async doAction(req: CrudRequest<any, any>, body: any): Promise<any> {
        switch (req.parsed.extra.action) {
            case 'bulkUpdatePaid': {
                if (!isAdmin(req.auth)) {
                    throw new ForbiddenException();
                }
                const ids = getAsArray(req.parsed.extra.ids);
                const isPaid = getAsBoolean(req.parsed.extra.isPaid) ?? false;
                if (!ids) return 'לא נבחרו רשומות';

                const result = await this.dataSource.getRepository(User).update(
                    { id: In(ids) },
                    { isPaid }
                );

                return `עודכנו ${result.affected} משתמשים`;
            }
            case 'bulkUpdateAccessEndDate': {
                if (!isAdmin(req.auth)) {
                    throw new ForbiddenException();
                }
                const ids = getAsArray(req.parsed.extra.ids);
                if (!ids) return 'לא נבחרו רשומות';
                // Empty date clears the limit (query params turn an empty input into 'null'/'undefined')
                const rawDate = req.parsed.extra.trialEndDate;
                const trialEndDate = rawDate && rawDate !== 'null' && rawDate !== 'undefined' ? String(rawDate) : null;

                const repo = this.dataSource.getRepository(User);
                const users = await repo.find({ where: { id: In(ids) }, select: { id: true, additionalData: true } });
                for (const user of users) {
                    await repo.update({ id: user.id }, { additionalData: { ...(user.additionalData ?? {}), trialEndDate } });
                }

                return `עודכנו ${users.length} משתמשים`;
            }
        }
        return super.doAction(req, body);
    }
}

export default getConfig();