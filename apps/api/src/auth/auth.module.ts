import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { createAuth } from './auth';
import { AUTH } from './auth.constants';
import { AuthGuard } from './auth.guard';
import { AuthPrismaService } from './auth-prisma.service';
import { MeController } from './me.controller';

@Global()
@Module({
  controllers: [MeController],
  providers: [
    // Ungefilterter Client nur für Better Auth – bewusst NICHT exportiert.
    AuthPrismaService,
    {
      // Eine Better-Auth-Instanz für die ganze App.
      provide: AUTH,
      inject: [AuthPrismaService, ConfigService],
      useFactory: (prisma: AuthPrismaService, config: ConfigService) =>
        createAuth({
          database: prismaAdapter(prisma, { provider: 'postgresql' }),
          secret: config.getOrThrow<string>('BETTER_AUTH_SECRET'),
          baseURL: config.getOrThrow<string>('BETTER_AUTH_URL'),
        }),
    },
    // Guard global registrieren: gilt für alle Controller der App.
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AUTH],
})
export class AuthModule {}
