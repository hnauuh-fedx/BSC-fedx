import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { WorkGroupsController } from './work-groups.controller';

@Module({ imports: [AuthModule], controllers: [WorkGroupsController] })
export class WorkGroupsModule {}
