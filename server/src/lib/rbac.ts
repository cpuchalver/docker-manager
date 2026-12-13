export const ROLES = ['admin', 'operator', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

/**
 * Every action the API can perform. Routes declare the permission they need;
 * roles map to a fixed set of permissions.
 */
export const PERMISSIONS = [
  'server:read',
  'server:manage',
  'user:manage',
  'audit:read',
  'container:read',
  'container:logs',
  'container:operate', // start / stop / restart
  'container:delete',
  'container:exec',
  'image:read',
  'image:pull',
  'image:delete', // remove + prune
  'volume:read',
  'volume:create',
  'volume:delete', // remove + prune
  'stack:read',
  'stack:deploy',
  'stack:delete',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const VIEWER: Permission[] = ['server:read', 'container:read', 'container:logs', 'image:read', 'volume:read', 'stack:read'];

const OPERATOR: Permission[] = [...VIEWER, 'container:operate', 'image:pull', 'volume:create', 'stack:deploy'];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  viewer: new Set(VIEWER),
  operator: new Set(OPERATOR),
  admin: new Set(PERMISSIONS),
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export function permissionsOf(role: Role): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}
