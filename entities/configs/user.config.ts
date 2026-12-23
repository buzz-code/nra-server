import { CrudAuthWithPermissionsFilter } from "@shared/auth/crud-auth.filter";
import { BaseEntityModuleOptions, Entity } from "@shared/base-entity/interface";
import { User } from "src/db/entities/User.entity";
import { BaseEntityService } from "@shared/base-entity/base-entity.service";
import { getAccessFilter, getNewUserAccessEndDate } from "@shared/base-entity/base-entity.util";
import { CreateManyDto, CrudRequest, CrudRequestOptions } from "@dataui/crud";
import { ParsedRequestParams } from "@dataui/crud-request";
import { DeepPartial, In } from "typeorm";
import { getAsArray } from "@shared/utils/queryParam.util";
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
    dto.accessEndDate ||= getNewUserAccessEndDate();
}

class UserService<T extends Entity | User> extends BaseEntityService<T> {
    // extra.access: active / endingSoon / yearEnd / ended
    async createBuilder(parsed: ParsedRequestParams, options: CrudRequestOptions, many = true, withDeleted = false) {
        const builder = await super.createBuilder(parsed, options, many, withDeleted);
        const condition = getAccessFilter((parsed.extra as any)?.access, `${builder.alias}.accessEndDate`);
        return condition ? builder.andWhere(...condition) : builder;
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
            case 'bulkUpdateAccessEndDate': {
                if (!isAdmin(req.auth)) {
                    throw new ForbiddenException();
                }
                const ids = getAsArray(req.parsed.extra.ids);
                if (!ids) return 'לא נבחרו רשומות';
                // Empty date clears the limit (query params turn an empty input into 'null'/'undefined').
                // The query parser turns YYYY-MM-DD into a Date at UTC midnight.
                const date = req.parsed.extra.accessEndDate;
                const accessEndDate = date && date !== 'null' && date !== 'undefined' ? new Date(date).toISOString().slice(0, 10) : null;

                const result = await this.dataSource.getRepository(User).update({ id: In(ids) }, { accessEndDate });

                return `עודכנו ${result.affected} משתמשים`;
            }
        }
        return super.doAction(req, body);
    }
}

export default getConfig();