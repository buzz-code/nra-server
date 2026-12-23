import { CreateManyDto, CrudRequest, CrudRequestOptions, GetManyDefaultResponse, JoinOptions, Override, QueryOptions } from "@dataui/crud";
import { ParsedRequestParams } from "@dataui/crud-request";
import { TypeOrmCrudService } from "@dataui/crud-typeorm";
import { DataSource, DeepPartial, EntityManager, EntityTarget, In, ObjectLiteral, Repository, SelectQueryBuilder } from "typeorm";
import { snakeCase } from "change-case";
import { IHeader } from "@shared/utils/exporter/types";
import { Entity, ExportDefinition, ImportDefinition, IHasUserId, InjectEntityBulkEditFields, InjectEntityExporter, InjectEntityRepository } from "./interface";
import { ParamsToJsonReportGenerator } from "@shared/utils/report/params-to-json.generator";
import { CommonReportData } from "@shared/utils/report/types";
import { InjectDataSource } from "@nestjs/typeorm";
import { BadRequestException, ForbiddenException, Optional } from "@nestjs/common";
import { MailSendService } from "@shared/utils/mail/mail-send.service";
import { getUserIdFromUser } from "@shared/auth/auth.util";
import { isAdmin } from "@shared/utils/permissionsUtil";
import { getAsNumberArray } from "@shared/utils/queryParam.util";
import { fixTimezoneShift } from "@shared/utils/entity/fixTimezoneShift.util";
import { getBulkEditFieldsByColumnType, getBulkEditUpdate, validateBulkEditUpdate } from "@shared/utils/entity/bulkEdit.util";
import { validateNotReadOnly } from "./base-entity.util";
import { NO_DATA_FILTER } from "@shared/auth/crud-auth.filter";

export class BaseEntityService<T extends Entity> extends TypeOrmCrudService<T> {
    @InjectEntityExporter private exportDefinition: ExportDefinition;
    @Optional() @InjectEntityBulkEditFields protected bulkEditFields: string[] | null;
    @InjectDataSource() public dataSource: DataSource;

    constructor(@InjectEntityRepository repo: Repository<T>,
        public mailSendService: MailSendService) {
        super(repo);
    }

    getEntityManager(): EntityManager {
        return this.repo.manager;
    }

    getName(): string {
        return snakeCase(this.entityType.name);
    }

    getExportName(req?: CrudRequest, data?: any[]): string {
        return this.getName();
    }

    @Override()
    async createOne(req: CrudRequest<any>, dto: DeepPartial<T>): Promise<T> {
        this.assertCanCreate(req);
        await validateNotReadOnly(req.auth, this.dataSource);
        const userId = getUserIdFromUser(req.auth);
        this.insertUserDataBeforeCreate(dto, userId);
        this.dropNestedCollections(dto, userId);
        await this.assertReferencesOwned([dto], userId);
        return super.createOne(req, dto);
    }

    @Override()
    async createMany(req: CrudRequest<any>, dto: CreateManyDto<DeepPartial<T>>): Promise<T[]> {
        this.assertCanCreate(req);
        await validateNotReadOnly(req.auth, this.dataSource);
        const userId = getUserIdFromUser(req.auth);
        dto.bulk.forEach(item => {
            this.insertUserDataBeforeCreate(item, userId);
            this.dropNestedCollections(item, userId);
        });
        await this.assertReferencesOwned(dto.bulk, userId);
        return super.createMany(req, dto);
    }

    // The library's updateOne loads the row through the auth filter first, so only
    // the userId in the payload needs pinning.
    @Override()
    async updateOne(req: CrudRequest<any>, dto: DeepPartial<T>): Promise<T> {
        await validateNotReadOnly(req.auth, this.dataSource);
        const userId = getUserIdFromUser(req.auth);
        this.applyUserId(dto, userId);
        this.dropNestedCollections(dto, userId);
        await this.assertReferencesOwned([dto], userId, req);
        return super.updateOne(req, dto);
    }

    // The library's replaceOne ignores a "not found" from the auth-filtered lookup
    // and saves by id anyway, so it could overwrite another tenant's row (or create one).
    // Require the row to exist and be visible first.
    @Override()
    async replaceOne(req: CrudRequest<any>, dto: DeepPartial<T>): Promise<T> {
        await validateNotReadOnly(req.auth, this.dataSource);
        const current = await this.getOneOrFail(req);
        const userId = getUserIdFromUser(req.auth);
        this.applyUserId(dto, userId);
        this.dropNestedCollections(dto, userId);
        await this.assertReferencesOwned([dto], userId, current);
        return super.replaceOne(req, dto);
    }

    @Override()
    async deleteOne(req: CrudRequest<any>): Promise<void | T> {
        await validateNotReadOnly(req.auth, this.dataSource);
        return super.deleteOne(req);
    }

    private isValidField(field: string, joinOptions: JoinOptions): boolean {
        if (this.entityColumns.includes(field)) {
            return true;
        }
        const lastDot = field.lastIndexOf('.');
        if (lastDot === -1) {
            return false;
        }
        const relationPath = field.slice(0, lastDot);
        const column = field.slice(lastDot + 1);
        return !!this.getRelationMetadata(relationPath, joinOptions[relationPath])?.allowedColumns.includes(column);
    }

    private assertValidFields(fields: string[], joinOptions: JoinOptions = {}): void {
        const invalidField = fields.find((field) => !this.isValidField(field, joinOptions));
        if (invalidField) {
            throw new BadRequestException(`Invalid field: ${invalidField}`);
        }
    }

    protected getSort(query: ParsedRequestParams, options: QueryOptions): ObjectLiteral {
        this.assertValidFields((query.sort ?? []).map((s) => s.field), options.join);
        return super.getSort(query, options);
    }

    async createBuilder(parsed: ParsedRequestParams, options: CrudRequestOptions, many = true, withDeleted = false): Promise<SelectQueryBuilder<T>> {
        this.assertValidFields([...(parsed.filter ?? []), ...(parsed.or ?? [])].map((f) => f.field), options.query.join);
        return super.createBuilder(parsed, options, many, withDeleted);
    }

    async getCount(req: CrudRequest): Promise<{ count: number }> {
        const { parsed, options } = req;
        const builder = await this.createBuilder(parsed, options);
        const count = await builder.getCount();
        return { count };
    }

    /**
     * Resolves ids to the entities this caller is actually allowed to see - crudAuth's
     * filter (already merged into req.parsed.search by CrudRequestInterceptor) still
     * applies, so an id the caller doesn't own simply isn't returned. For use in custom
     * doAction handlers, which take ids from the request and would otherwise have to
     * re-derive and merge the auth filter themselves to avoid trusting caller-supplied
     * ids across tenants.
     */
    async getManyByIds(req: CrudRequest, ids: any[]): Promise<T[]> {
        if (!ids?.length) {
            return [];
        }
        const builder = await this.createBuilderByIds(req, ids);
        return builder.getMany();
    }

    /**
     * Like getManyByIds, for the ids in `req.parsed.extra.ids`, but selects only the
     * id column - no entity hydration. Same crudAuth filtering.
     */
    async getSelectedIds(req: CrudRequest<any, any>): Promise<number[]> {
        const ids = getAsNumberArray(req.parsed.extra.ids);
        if (!ids?.length) {
            return [];
        }
        const builder = await this.createBuilderByIds(req, ids);
        const rows = await builder.select(`${builder.alias}.id`, 'id').getRawMany<{ id: number }>();
        return [...new Set(rows.map(row => Number(row.id)))];
    }

    private async createBuilderByIds(req: CrudRequest, ids: any[]) {
        const idCondition = { id: { $in: ids } };
        const search = req.parsed.search && Object.keys(req.parsed.search).length
            ? { $and: [req.parsed.search, idCondition] }
            : idCondition;
        return this.createBuilder({ ...req.parsed, search }, req.options);
    }

    insertUserDataBeforeCreate(dto: DeepPartial<T>, userId: number) {
        // A client-supplied id would turn the insert into an update of that row.
        delete (dto as any).id;
        this.applyUserId(dto, userId);
    }

    // A row always belongs to the caller's tenant. Admins and internal calls have
    // no tenant (userId is undefined), so they keep the userId they sent.
    protected applyUserId(dto: DeepPartial<T>, userId: number | undefined) {
        if (!this.entityColumns.includes('userId') || userId === undefined) {
            return;
        }
        (dto as IHasUserId).userId = userId;
    }

    // Child rows sent inside the dto (one-to-many / many-to-many, e.g. event.eventGifts)
    // would be saved by cascade without the userId pinning or the reference check.
    // Tenants edit children through their own resources, so ignore them here.
    protected dropNestedCollections(dto: DeepPartial<T>, userId: number | undefined) {
        if (userId === undefined) {
            return;
        }
        for (const relation of this.repo.metadata.relations ?? []) {
            if (relation.isOneToMany || relation.isManyToMany) {
                delete (dto as any)[relation.propertyName];
            }
        }
    }

    // A reference column (e.g. studentReferenceId) sent by a tenant must point at a row
    // of the same tenant, otherwise reads that join the relation would show another
    // tenant's data. Only values that change are checked, so existing rows stay editable.
    // `current` is the stored row, or the update request to load it from.
    protected async assertReferencesOwned(dtos: DeepPartial<T>[], userId: number | undefined, current?: T | CrudRequest<any>, metadata = this.repo.metadata) {
        const references = this.getTenantReferences(metadata);
        // A reference of 0 means "none" (e.g. an absence with no lesson): store it empty, not as 0.
        for (const dto of dtos) {
            for (const ref of references) {
                if (dto && String((dto as any)[ref.property]) === '0') {
                    (dto as any)[ref.property] = null;
                }
            }
        }
        if (userId === undefined) {
            return;
        }
        const idsByRef = new Map<(typeof references)[number], Set<string>>();
        for (const dto of dtos) {
            for (const ref of references) {
                const value = (dto as any)?.[ref.property];
                const id = value && typeof value === 'object' ? value.id : value;
                if (id !== undefined && id !== null && id !== '') {
                    idsByRef.set(ref, (idsByRef.get(ref) ?? new Set()).add(String(id)));
                }
            }
        }
        if (!idsByRef.size) {
            return;
        }
        if (current) {
            const row = 'parsed' in current ? await this.getOneOrFail(current as CrudRequest<any>) : current;
            for (const [ref, ids] of idsByRef) {
                const stored = (row as any)?.[ref.storedProperty];
                const storedId = stored && typeof stored === 'object' ? stored.id : stored;
                ids.delete(String(storedId));
                if (!ids.size) {
                    idsByRef.delete(ref);
                }
            }
        }
        for (const [ref, ids] of idsByRef) {
            const owned = await this.dataSource.getRepository(ref.target).count({
                where: { id: In([...ids]), userId } as any,
            });
            if (owned !== ids.size) {
                throw new BadRequestException(`Invalid reference: ${ref.property}`);
            }
        }
    }

    // Single-column many-to-one / one-to-one references to an entity that has a userId,
    // both as the id column (studentReferenceId) and as the relation object (student: { id }).
    private getTenantReferences(metadata: Repository<any>['metadata']): { property: string; storedProperty: string; target: EntityTarget<ObjectLiteral> }[] {
        return (metadata.relations ?? [])
            .filter(relation => (relation.isManyToOne || relation.isOneToOneOwner) && relation.joinColumns.length === 1)
            .filter(relation => relation.joinColumns[0].referencedColumn?.propertyName === 'id')
            .filter(relation => relation.inverseEntityMetadata.findColumnWithPropertyName('userId'))
            .map(relation => {
                const joinColumn = relation.joinColumns[0];
                const column = metadata.columns.find(c => c.databaseName === joinColumn.databaseName && c.propertyName !== relation.propertyName);
                return { column, relation };
            })
            // A relation joined on the row's own id is not a client-chosen reference.
            .filter(({ column }) => !column?.isPrimary)
            .flatMap(({ column, relation }) => [column?.propertyName, relation.propertyName]
                .filter(Boolean)
                .map(property => ({ property, storedProperty: column?.propertyName ?? property, target: relation.inverseEntityMetadata.target })));
    }

    // The auth filter only limits reads, and a create has no lookup to filter.
    // A caller whose filter is NO_DATA_FILTER (no permission for this resource)
    // must not be able to create rows in it. Update/replace/delete are covered
    // by the auth-filtered lookup that runs before them.
    protected assertCanCreate(req: CrudRequest<any>) {
        if ((req.parsed?.search as any)?.$and?.[0] === NO_DATA_FILTER) {
            throw new ForbiddenException();
        }
    }

    async getDataForExport(req: CrudRequest): Promise<any[]> {
        if (this.exportDefinition?.processReqForExport) {
            // req.options is the route's own object, shared by every request. processReqForExport
            // edits its query, so give it a copy, or later reads and updates keep the export joins.
            req.options = { ...req.options, query: { ...req.options?.query } };
            return this.exportDefinition.processReqForExport(req, this.getDataForExportInner.bind(this));
        } else {
            return this.getDataForExportInner(req);
        }
    }

    private async getDataForExportInner(req: CrudRequest<any, any>): Promise<T[]> {
        let data;
        if (req.parsed.extra?.pivot) {
            data = await this.getPivotData(req);
        } else {
            data = await this.getMany(req);
        }
        return Array.isArray(data) ? data : data.data;
    }

    getExportHeaders(req: CrudRequest<any, any>, data: any[]): IHeader[] {
        let headers: IHeader[];
        if (this.exportDefinition?.getExportHeaders) {
            headers = this.exportDefinition.getExportHeaders(this.entityColumns, req, data);
        } else {
            headers = this.entityColumns;
        }

        if (req.parsed.extra?.pivot && data.length) {
            headers = [
                ...headers,
                ...(data[0].headers ?? []),
            ];
        }

        return headers;
    }

    getImportDefinition(): ImportDefinition {
        const importFields = this.entityColumns.filter(item => !['id', 'userId', 'createdAt', 'updatedAt'].includes(item));
        return this.exportDefinition?.getImportDefinition?.(importFields) ?? { importFields };
    }

    async getReportData(req: CrudRequest): Promise<CommonReportData> {
        const name = this.getName() + '-extra';
        const generator = new ParamsToJsonReportGenerator(() => name);
        return {
            generator,
            params: req.parsed.extra,
        }
    }

    async doAction(req: CrudRequest<any, any>, body: any): Promise<any> {
        if (req.parsed.extra?.action === 'fixTimezoneShift') {
            return this.handleFixTimezoneShiftAction(req);
        }
        if (req.parsed.extra?.action === 'bulkEdit' && this.bulkEditFields?.length) {
            return this.handleBulkEditAction(req, this.repo);
        }
        return 'done nothing';
    }

    /**
     * Sets the filled bulkEditFields on the selected rows the caller can see (crudAuth);
     * an empty field is left unchanged. `repo` is the table to update, for a service
     * whose own entity is a view over that table.
     */
    protected async handleBulkEditAction(req: CrudRequest<any, any>, repo: Repository<any>): Promise<string> {
        const selectedIds = await this.getSelectedIds(req);
        if (!selectedIds.length) {
            return 'לא נבחרו רשומות';
        }
        const fields = getBulkEditFieldsByColumnType(repo.metadata, this.bulkEditFields ?? []);
        const update = getBulkEditUpdate(req.parsed.extra, fields);
        if (Object.keys(update).length === 0) {
            return 'לא נבחרו שדות לעדכון';
        }
        await validateBulkEditUpdate(repo.metadata.target, update);
        await this.assertReferencesOwned([update as DeepPartial<T>], getUserIdFromUser(req.auth), undefined, repo.metadata);
        const result = await repo.update({ id: In(selectedIds) }, update);
        return `עודכנו ${result.affected} רשומות`;
    }

    /**
     * Admin-only bulk action: corrects createdAt/updatedAt on the selected
     * rows for entities written before the mysql connection was pinned to
     * UTC (nra-server#44). See fixTimezoneShift.util.ts for the mechanism.
     * getSelectedIds both resolves the ids to rows the caller can see (crudAuth)
     * and validates the caller-supplied ids without re-deriving the auth filter.
     */
    private async handleFixTimezoneShiftAction(req: CrudRequest<any, any>): Promise<string> {
        if (!isAdmin(req.auth)) {
            throw new ForbiddenException();
        }
        const selectedIds = await this.getSelectedIds(req);
        if (!selectedIds.length) {
            return 'לא נבחרו רשומות';
        }
        return fixTimezoneShift(this.repo, selectedIds);
    }

    async getPivotData(req: CrudRequest<any, any>): Promise<GetManyDefaultResponse<T> | T[]> {
        const res = await this.getMany(req);
        const list = Array.isArray(res) ? res : res.data;
        if (list.length > 0) {
            const pivotName = req.parsed.extra?.pivot?.replace('?', '');
            await this.populatePivotData(pivotName, list, req.parsed.extra, req.parsed.filter, req.auth);
        }
        return res;
    }

    protected async populatePivotData(pivotName: string, data: T[], extra: any, filter: CrudRequest<any, any>['parsed']['filter'], auth: any) {
        //override this
    }
}