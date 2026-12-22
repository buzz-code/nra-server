import { Body, Controller, DynamicModule, Get, HttpException, HttpStatus, Module, Post, UseGuards, UseInterceptors, ValidationPipeOptions } from '@nestjs/common';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { Crud, CrudAuth, CrudRequest, CrudRequestInterceptor, ParsedRequest } from '@dataui/crud';
import { CrudAuthFilter } from '@shared/auth/crud-auth.filter';
import { JwtAuthGuard } from '@shared/auth/jwt-auth.guard';
import { snakeCase } from 'change-case';
import { BaseEntityController } from './base-entity.controller';
import { BaseEntityService } from './base-entity.service';
import { BaseEntityModuleOptions, Entity, ENTITY_BULK_EDIT_FIELDS, ENTITY_EXPORTER, ENTITY_REPOSITORY, ENTITY_SERVICE, InjectEntityService } from './interface';
import { Public } from '@shared/auth/public.decorator';
import { MailWebhookGuard } from '@shared/guards/mail-webhook.guard';
import { HttpModule } from '@nestjs/axios';
import { HandleEmailBody } from '@shared/utils/mail/interface';
import { ImportFileSource } from '@shared/entities/ImportFile.entity';
import { isExcelFileExtension } from '@shared/utils/importer/importer.util';

export const validationPipeOptions: ValidationPipeOptions = {
    exceptionFactory(errors) {
        if (errors[0]?.children?.flatMap(i => i.children)?.length) {
            errors = errors[0].children.flatMap(i => i.children);
        }
        const errorMessages = errors.flatMap(item => item.constraints ? Object.values(item.constraints) : []);
        const uniqueErrors = [...new Set(errorMessages)];
        return new HttpException({ message: uniqueErrors.join(', ') }, HttpStatus.BAD_REQUEST);
    }
};

@Module({})
export class BaseEntityModule {
    static register(options: BaseEntityModuleOptions): DynamicModule {
        const entityName = 'name' in options.entity ? options.entity.name : options.entity.options.name;

        @Crud({
            model: {
                type: options.entity,
            },
            query: options.query,
            routes: options.routes,
            validation: validationPipeOptions,
        })
        @UseGuards(JwtAuthGuard)
        @CrudAuth(options.crudAuth ?? CrudAuthFilter)
        @Controller(snakeCase(entityName))
        class EntityController extends BaseEntityController<Entity> {
            constructor(@InjectEntityService public service: BaseEntityService<Entity>) {
                super(service, options.entity, options.readOnlyActions);
            }

            @Get('/get-count')
            @UseInterceptors(CrudRequestInterceptor)
            getCount(@ParsedRequest() req: CrudRequest) {
                return super.getCount(req);
            }

            @Get('/export')
            @UseInterceptors(CrudRequestInterceptor)
            exportFile(@ParsedRequest() req: CrudRequest) {
                return super.exportFile(req);
            }

            @Get('/report')
            @UseInterceptors(CrudRequestInterceptor)
            getReportData(@ParsedRequest() req: CrudRequest) {
                return super.getReportData(req);
            }

            @Post('/action')
            @UseInterceptors(CrudRequestInterceptor)
            doAction(@ParsedRequest() req: CrudRequest, @Body() body: any) {
                return super.doAction(req, body);
            }

            @Get('/pivot')
            @UseInterceptors(CrudRequestInterceptor)
            getPivotData(@ParsedRequest() req: CrudRequest) {
                return super.getPivotData(req);
            }

            @Post('/handle-email')
            @Public()
            @UseGuards(MailWebhookGuard)
            async handleEmail(@Body() body: HandleEmailBody) {
                if (!body?.mail_data) {
                    throw new HttpException({ message: 'mail_data is required' }, HttpStatus.BAD_REQUEST);
                }
                const userId = await this.getUserIdFromMailAddress(body.mail_data.rcpt_to ?? body.mail_data.to);
                const importedFiles = [];
                for (const attachment of body.mail_data.attachments) {
                    if (isExcelFileExtension(attachment.filename)) {
                        importedFiles.push(await this.importExcelFile(userId, attachment.data, attachment.filename, ImportFileSource.Email));
                    }
                }
                await this.saveEmailData(userId, body.mail_data, importedFiles);
                const bccAddress = await this.getBccAddressFromUserId(userId);
                await this.service.mailSendService.sendEmailImportResponse(body.mail_data, importedFiles, bccAddress);
            }
        }


        return {
            module: BaseEntityModule,
            imports: [
                TypeOrmModule.forFeature([options.entity]),
                HttpModule,
            ],
            providers: [
                { provide: ENTITY_REPOSITORY, useExisting: getRepositoryToken(options.entity) },
                { provide: ENTITY_EXPORTER, useValue: options.exporter || null },
                { provide: ENTITY_BULK_EDIT_FIELDS, useValue: options.bulkEditFields || null },
                { provide: ENTITY_SERVICE, useClass: options.service ?? BaseEntityService },
                ...(options.providers ?? []),
            ],
            controllers: [EntityController],
        };
    }
}
