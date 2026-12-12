import { Module } from '@nestjs/common';
import { Db, httpProviders } from '@ew/platform';
import { FilesController } from './files';
import { STORAGE, type Storage } from './storage';
import { TemplatesController } from './templates';
import { TicketsController } from './tickets';

@Module({})
export class WorkflowModule {}

export const workflowModule = (deps: { db: Db; storage: Storage }) => ({
  module: WorkflowModule,
  controllers: [TemplatesController, TicketsController, FilesController],
  providers: [{ provide: Db, useValue: deps.db }, { provide: STORAGE, useValue: deps.storage }, ...httpProviders],
});
