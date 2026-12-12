import { Module } from '@nestjs/common';
import { Db, httpProviders } from '@ew/platform';
import { AuthController } from './auth';
import { CompanyController, DepartmentsController, OWNS_TEMPLATES, UsersController, type OwnsTemplates } from './people';

@Module({})
export class IdentityModule {}

export const identityModule = (deps: { db: Db; ownsTemplates: OwnsTemplates }) => ({
  module: IdentityModule,
  controllers: [AuthController, UsersController, DepartmentsController, CompanyController],
  providers: [{ provide: Db, useValue: deps.db }, { provide: OWNS_TEMPLATES, useValue: deps.ownsTemplates }, ...httpProviders],
});
