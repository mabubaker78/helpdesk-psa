import { Controller, Get } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  /** GET /api/users – Nutzer der eigenen Firma. Nur ADMIN und TEAMLEAD. */
  @Get()
  @Roles('ADMIN', 'TEAMLEAD')
  list() {
    return this.users.list();
  }
}
