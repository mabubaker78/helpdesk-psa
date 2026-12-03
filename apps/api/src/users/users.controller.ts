import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { UserListItem } from '@helpdesk/shared';
import {
  CurrentSession,
  type AuthSession,
} from '../auth/current-session.decorator';
import { Roles } from '../auth/roles.decorator';
import { UpdateUserDto, UserListItemDto } from './users.dto';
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
