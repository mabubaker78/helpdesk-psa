import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Header,
  HttpCode,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CreatedUser, Invite, UserListItem } from '@helpdesk/shared';
import {
  CurrentSession,
  type AuthSession,
} from '../auth/current-session.decorator';
import { Roles } from '../auth/roles.decorator';
import {
  CreatedUserDto,
  CreateUserDto,
  InviteDto,
  UpdateUserDto,
  UserListItemDto,
} from './users.dto';
import { UsersService } from './users.service';

@ApiTags('Mitarbeiter')
@ApiCookieAuth()
@ApiUnauthorizedResponse({ description: 'Nicht angemeldet' })
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  /** GET /api/users – Nutzer der eigenen Firma. Nur ADMIN und TEAMLEAD. */
  @Get()
  @Roles('ADMIN', 'TEAMLEAD')
  @ApiOperation({
    summary: 'Mitarbeiter der eigenen Firma auflisten (ADMIN, TEAMLEAD)',
  })
  @ApiOkResponse({ type: [UserListItemDto] })
  @ApiForbiddenResponse({ description: 'Rolle EMPLOYEE oder CUSTOMER' })
  list(): Promise<UserListItem[]> {
    return this.users.list();
  }

  /**
   * POST /api/users – Mitarbeiter in der EIGENEN Firma anlegen. Nur ADMIN.
   * Die Antwort enthält einmalig den Einladungslink: nicht zwischenspeichern.
   */
  @Post()
  @Roles('ADMIN')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Mitarbeiter anlegen, liefert einmalig einen Einladungslink (nur ADMIN)',
  })
  @ApiCreatedResponse({ type: CreatedUserDto })
  @ApiBadRequestResponse({
    description:
      'Ungültiger Body (auch unbekannte Felder wie tenantId) oder Vorgesetzter ungültig',
  })
  @ApiForbiddenResponse({ description: 'Keine ADMIN-Rolle' })
  @ApiConflictResponse({ description: 'E-Mail-Adresse bereits vergeben' })
  create(@Body() dto: CreateUserDto): Promise<CreatedUser> {
    return this.users.create(dto);
  }

  /**
   * POST /api/users/:id/invite-link – neuer Einladungslink, der alte wird
   * ungültig. Nur ADMIN, nur für Nutzer ohne Passwort.
   */
  @Post(':id/invite-link')
  @Roles('ADMIN')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Einladungslink neu erzeugen, der alte wird ungültig (nur ADMIN)',
  })
  @ApiOkResponse({ type: InviteDto })
  @ApiForbiddenResponse({ description: 'Keine ADMIN-Rolle' })
  @ApiNotFoundResponse({
    description: 'Nutzer nicht gefunden (auch: Nutzer anderer Firmen)',
  })
  @ApiConflictResponse({ description: 'Nutzer hat bereits ein Passwort' })
  reissueInvite(@Param('id', new ParseUUIDPipe()) id: string): Promise<Invite> {
    return this.users.reissueInvite(id);
  }

  /** PATCH /api/users/:id – Rolle und Vorgesetzten ändern. Nur ADMIN. */
  @Patch(':id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Rolle und/oder Vorgesetzten ändern (nur ADMIN)' })
  @ApiOkResponse({ type: UserListItemDto })
  @ApiBadRequestResponse({
    description:
      'Ungültiger Body (auch unbekannte Felder wie tenantId) oder Vorgesetzter ungültig',
  })
  @ApiForbiddenResponse({
    description: 'Keine ADMIN-Rolle oder eigene Admin-Rolle entziehen',
  })
  @ApiNotFoundResponse({
    description: 'Nutzer nicht gefunden (auch: Nutzer anderer Firmen)',
  })
  @ApiConflictResponse({
    description:
      'Letzte Admin-Rolle der Firma, oder Herabstufung zu EMPLOYEE/CUSTOMER, solange noch Mitarbeiter zugeordnet sind',
  })
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateUserDto,
    @CurrentSession() session: AuthSession,
  ): Promise<UserListItem> {
    return this.users.update(session.user.id, id, dto);
  }
}
