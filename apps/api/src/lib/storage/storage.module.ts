import { Module } from '@nestjs/common';
import { ENV } from '../../config/env';
import { type StorageEnv, storageConfigFrom } from './client';
import { S3StorageService, STORAGE_TOKEN } from './storage.service';

@Module({
  providers: [
    {
      provide: STORAGE_TOKEN,
      useFactory: (env: StorageEnv) => new S3StorageService(storageConfigFrom(env)),
      inject: [ENV],
    },
  ],
  exports: [STORAGE_TOKEN],
})
export class StorageModule {}
