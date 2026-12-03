import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID, ValidateIf } from 'class-validator';
import type { UserListItem } from '@helpdesk/shared';
import { ROLES, type Role } from '../auth/auth';

/** Body von PATCH /api/users/:id. Felder, die hier fehlen, führen zu 400. */
export class UpdateUserDto {
  // Darf fehlen, aber nicht null sein (@IsOptional ließe null durch).
  @ApiPropertyOptional({ enum: ROLES, description: 'Neue Rolle' })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsIn(ROLES)
  role?: Role;

  // null entfernt den Vorgesetzten.
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Neuer Vorgesetzter (ADMIN oder TEAMLEAD derselben Firma), null entfernt ihn',
  })
  @IsOptional()
  @IsUUID()
  supervisorId?: string | null;
}

class SupervisorDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
}

/** Eintrag in der Antwort von GET /api/users (und von PATCH). */
export class UserListItemDto implements UserListItem {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty() email: string;
  @ApiProperty({ enum: ROLES }) role: Role;
  @ApiProperty({ type: SupervisorDto, nullable: true })
  supervisor: SupervisorDto | null;
}
