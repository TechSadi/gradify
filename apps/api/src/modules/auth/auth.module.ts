import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthGuard } from '../../common/guards/auth.guard';
import { OriginGuard } from '../../common/guards/origin.guard';
import { ProxyGuard } from '../../common/guards/proxy.guard';
import { RateLimitGuard } from '../../common/guards/rateLimit.guard';
import { VerifiedEmailGuard } from '../../common/guards/verifiedEmail.guard';
import { AuditModule } from '../audit/audit.module';
import { EmailModule } from '../email/email.module';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { BreachedPasswords } from './breached';
import { CredentialsModule } from './credentials.module';
import { GoogleClient, googleJwksProvider } from './google/google.client';
import { GoogleAuthController, GoogleLinkController } from './google/google.controller';
import { GoogleAuthService } from './google/google.service';
import { RefreshTokenService } from './refresh';
import { PasswordResetService } from './reset';
import { TokensService } from './tokens';
import { EmailVerificationService } from './verify';

@Module({
  imports: [AuditModule, EmailModule, UsersModule, CredentialsModule],
  controllers: [AuthController, GoogleAuthController, GoogleLinkController],
  providers: [
    AuthService,
    // The bundled list; the constructor argument is for tests.
    { provide: BreachedPasswords, useFactory: () => new BreachedPasswords() },
    RefreshTokenService,
    TokensService,
    EmailVerificationService,
    PasswordResetService,
    GoogleClient,
    googleJwksProvider,
    GoogleAuthService,
    // Global guards, in this order: did it come through the web app (the limits trust the IP
    // address it passes on), limit, where the request comes from, who you are, whether you're
    // verified.
    { provide: APP_GUARD, useClass: ProxyGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: VerifiedEmailGuard },
  ],
  exports: [TokensService],
})
export class AuthModule {}
