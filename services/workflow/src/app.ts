import { Module } from '@nestjs/common';
import { Db, httpProviders } from '@ew/platform';
import { DelegationsController } from './delegations';
import { FilesController } from './files';
import { ReportsController } from './reports';
import { STORAGE, type Storage } from './storage';
import { SignaturesController } from './signatures';
import { StatsController } from './stats';
import { TemplatesController } from './templates';
import { TicketsController } from './tickets';
import { WorkReportsController } from './work-reports';

@Module({})
export class WorkflowModule {}

export const workflowModule = (deps: { db: Db; storage: Storage }) => ({
  module: WorkflowModule,
  controllers: [ReportsController, StatsController, WorkReportsController, DelegationsController, SignaturesController, TemplatesController, TicketsController, FilesController],
  providers: [{ provide: Db, useValue: deps.db }, { provide: STORAGE, useValue: deps.storage }, ...httpProviders],
});
