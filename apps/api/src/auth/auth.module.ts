import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { createAuth } from './auth';
import { AUTH } from './auth.constants';
import { AuthGuard } from './auth.guard';
import { MeController } from './me.controller';

@Global()
@Module({
  controllers: [MeController],
  providers: [
    {
      // Eine Better-Auth-Instanz für die ganze App, gebaut aus unserem
      // PrismaService (eine Verbindung, ein Pool) und der .env.
      provide: AUTH,
      inject: [PrismaService, ConfigService],
      useFactory: (prisma: PrismaService, config: ConfigService) =>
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
