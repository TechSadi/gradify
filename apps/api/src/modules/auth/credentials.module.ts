import { Module } from '@nestjs/common';
import { CredentialsService } from './credentials';
import { LockoutService } from './lockout';
import { PasswordService } from './password';

/** Passwords and the sign-in lockout, shared by the auth and users modules. */
@Module({
  providers: [PasswordService, LockoutService, CredentialsService],
  exports: [PasswordService, LockoutService, CredentialsService],
})
export class CredentialsModule {}
