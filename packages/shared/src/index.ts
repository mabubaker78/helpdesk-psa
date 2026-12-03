export type Role = 'ADMIN' | 'TEAMLEAD' | 'EMPLOYEE' | 'CUSTOMER';

/** Eintrag in GET /api/users (S1.3). */
export interface UserListItem {
  id: string;
  name: string;
  email: string;
  role: Role;
  supervisor: { id: string; name: string } | null;
}
