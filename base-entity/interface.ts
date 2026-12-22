import { AuthOptions, CrudRequest, QueryOptions, RoutesOptions } from "@dataui/crud";
import { Inject, Provider } from "@nestjs/common";
import { EntityClassOrSchema } from "@nestjs/typeorm/dist/interfaces/entity-class-or-schema.type";
import { User } from "@shared/entities/User.entity";
import { IContent, IHeader } from "@shared/utils/exporter/types";
import { Entity } from "typeorm";
import { BaseEntityService } from "./base-entity.service";
import { IHardCodedField, ISpecialField } from "@shared/utils/importer/types";

export interface IHasUserId {
    userId: number;
}

export type EntityType = EntityClassOrSchema;
export type Entity = IHasUserId | User;

export interface BaseEntityModuleOptions {
    entity: EntityType;
    query?: QueryOptions;
    routes?: RoutesOptions;
    crudAuth?: AuthOptions;
    exporter?: ExportDefinition;
    service?: typeof BaseEntityService<any> | (new (...args: any[]) => BaseEntityService<any>);
    /** Additional providers to register in the entity module (e.g. custom services). */
    providers?: Provider[];
    /** Columns the "bulkEdit" action may update; the action is enabled only when set. */
    bulkEditFields?: string[];
    /** Actions that change no data (downloads, previews), so a read-only user may run them too. */
    readOnlyActions?: string[];
}

export interface ImportDefinition {
    importFields?: string[];
    specialFields?: ISpecialField[];
    hardCodedFields?: IHardCodedField[];
    beforeSave?: (row: any, user: User) => void;
}

export interface ExportDefinition<T = IContent> {
    processReqForExport?(req: CrudRequest, innerFunc: (req: CrudRequest) => Promise<any>): Promise<any[]>;
    getExportHeaders?(entityColumns: string[], req?: CrudRequest, data?: any[]): IHeader<T>[];
    getImportDefinition?(importFields: string[]): ImportDefinition;
}

export const ENTITY_REPOSITORY = 'entity_repository';
export const ENTITY_EXPORTER = 'entity_exporter';
export const ENTITY_SERVICE = 'entity_service';
export const ENTITY_BULK_EDIT_FIELDS = 'entity_bulk_edit_fields';

export const InjectEntityRepository = Inject(ENTITY_REPOSITORY);
export const InjectEntityExporter = Inject(ENTITY_EXPORTER);
export const InjectEntityService = Inject(ENTITY_SERVICE);
export const InjectEntityBulkEditFields = Inject(ENTITY_BULK_EDIT_FIELDS);
