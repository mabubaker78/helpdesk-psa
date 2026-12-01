import { Controller, Get } from '@nestjs/common';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  /** GET /api/users – Nutzer der eigenen Firma (E-Mail, Rolle). Rollen-Guard folgt in S1.3. */
  @Get()
  list() {
    return this.users.list();
  }
}
