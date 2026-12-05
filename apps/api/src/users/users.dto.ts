import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import type { CreatedUser, Invite, UserListItem } from '@helpdesk/shared';
import { ROLES, type Role } from '../auth/auth';

/**
 * Body von POST /api/users. Felder, die hier fehlen (z. B. tenantId), führen
 * zu 400 – die Firma kommt aus der Session.
 */
export class CreateUserDto {
  @ApiProperty({ maxLength: 100, example: 'Erika Mustermann' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @ApiProperty({ format: 'email', maxLength: 254 })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({ enum: ROLES })
  @IsIn(ROLES)
  role: Role;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Vorgesetzter (ADMIN oder TEAMLEAD derselben Firma)',
  })
  @IsOptional()
  @IsUUID()
  supervisorId?: string | null;
}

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

/** Einladungslink – nur einmal in der Antwort, nirgends gespeichert oder geloggt. */
export class InviteDto implements Invite {
  @ApiProperty({
    description:
      'Link zum Setzen des ersten Passworts. Token im Fragment (#token=…), einmal gültig.',
  })
  inviteLink: string;

  @ApiProperty({ format: 'date-time', description: 'Ablauf (72 Stunden)' })
  inviteExpiresAt: string;
}

/** Antwort von POST /api/users. */
export class CreatedUserDto extends InviteDto implements CreatedUser {
  @ApiProperty({ type: UserListItemDto }) user: UserListItemDto;
}
