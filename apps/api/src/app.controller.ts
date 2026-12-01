import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service';
import { AllowAnonymous } from './auth/allow-anonymous.decorator';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  /** GET /api – öffentlich, z. B. zum Prüfen, ob die API läuft. */
  @Get()
  @AllowAnonymous()
  getHello(): string {
    return this.appService.getHello();
  }
}
