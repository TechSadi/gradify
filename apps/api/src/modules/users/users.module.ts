import { Module } from '@nestjs/common';
import { StorageModule } from '../../lib/storage/storage.module';
import { AuditModule } from '../audit/audit.module';
import { CredentialsModule } from '../auth/credentials.module';
import { StorageCleanup } from './storageCleanup';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [AuditModule, CredentialsModule, StorageModule],
  controllers: [UsersController],
  providers: [UsersService, StorageCleanup],
  exports: [UsersService, StorageCleanup],
})
export class UsersModule {}
