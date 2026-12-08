import { ADMINISTRATION_PERMISSIONS, hasWorkGroupManagementAccess, WORK_GROUPS_PATH } from '../organization/administration-navigation';
import type { AuthUser } from './types/auth.types';

type ScopedRole = AuthUser['roles'][number];

export const OWN_BSC_PERMISSIONS = [
  'bsc.view.own',
] as const;

export const MANAGEMENT_REPORT_PERMISSIONS = [
  'bsc.statistics.unit',
  'bsc.statistics.organization',
] as const;

export const REVIEW_QUEUE_PERMISSIONS = [
  'bsc.view.subordinate',
  'bsc.approve.subordinate',
  'bsc.return.subordinate',
  'bsc.plan.approve.subordinate',
  'bsc.plan.return.subordinate',
  'bsc.evaluation.approve.subordinate',
  'bsc.evaluation.return.subordinate',
] as const;

export const MANAGEMENT_SCOPE_VIEW_PERMISSIONS = [
  'bsc.view.unit',
  'bsc.view.organization',
] as const;

export const MANAGEMENT_QUEUE_PERMISSIONS = [
  ...REVIEW_QUEUE_PERMISSIONS,
] as const;

export const MANAGEMENT_OVERVIEW_PERMISSIONS = [
  ...MANAGEMENT_SCOPE_VIEW_PERMISSIONS,
  ...MANAGEMENT_REPORT_PERMISSIONS,
  ...MANAGEMENT_QUEUE_PERMISSIONS,
  'bsc.reopen.subordinate',
] as const;

export const REPORT_PERMISSIONS = [
  'bsc.statistics.personal',
  'bsc.statistics.unit',
  'bsc.statistics.organization',
] as const;

export const BSC_MINUTES_ACCESS_PERMISSIONS = ['bsc.minutes.create', 'bsc.minutes.view'] as const;
export const DEPARTMENT_BSC_VIEW_PERMISSIONS = ['bsc.department.view'] as const;
export const DEPARTMENT_BSC_REVIEW_PERMISSIONS = [
  'bsc.department.plan.approve', 'bsc.department.plan.return',
  'bsc.department.evaluation.approve', 'bsc.department.evaluation.return',
  'bsc.department.reopen.review',
] as const;

export const hasAnyWorkspacePermission = (
  permissions: readonly string[],
  required: readonly string[],
): boolean => required.some((permission) => permissions.includes(permission));

const hasGlobalRolePermission = (roles: readonly ScopedRole[], required: readonly string[]) =>
  roles.some((role) => role.scopeType === 'GLOBAL' && role.permissions?.some((permission) => required.includes(permission)));

/** Chooses the default workspace solely from permissions; role labels never grant access. */
export function resolveLandingPath(permissions: readonly string[], roles: readonly ScopedRole[] = []): string {
  if (hasAnyWorkspacePermission(permissions, OWN_BSC_PERMISSIONS)) return '/employee-bsc';
  if (hasAnyWorkspacePermission(permissions, DEPARTMENT_BSC_VIEW_PERMISSIONS)) return '/department-bsc';
  if (hasAnyWorkspacePermission(permissions, MANAGEMENT_OVERVIEW_PERMISSIONS)) {
    return '/management/bsc-overview';
  }
  if (permissions.includes('bsc.statistics.personal')) return '/dashboard';
  if (hasGlobalRolePermission(roles, BSC_MINUTES_ACCESS_PERMISSIONS)) return '/management/bsc-minutes';
  if (hasAnyWorkspacePermission(permissions, ADMINISTRATION_PERMISSIONS)) return '/management';
  return '/forbidden';
}

const pathMatches = (pathname: string, prefix: string): boolean =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

/**
 * Frontend route eligibility for restoring a protected URL after login.
 * Backend authorization remains authoritative for ownership and data scope.
 */
export function canAccessWorkspacePath(pathname: string, permissions: readonly string[], roles: readonly ScopedRole[] = []): boolean {
  if (pathname === '/department-bsc/new') return permissions.includes('bsc.department.create');
  if (pathname === '/management/department-bsc-reviews') {
    return hasAnyWorkspacePermission(permissions, DEPARTMENT_BSC_REVIEW_PERMISSIONS);
  }
  if (pathname === '/department-bsc' || /^\/department-bsc\/[^/]+$/.test(pathname)) {
    return permissions.includes('bsc.department.view');
  }
  if (pathname === '/dashboard' || pathname === '/reports/bsc') {
    return hasAnyWorkspacePermission(permissions, REPORT_PERMISSIONS);
  }
  if (pathname === '/management/bsc-overview') {
    return hasAnyWorkspacePermission(permissions, MANAGEMENT_OVERVIEW_PERMISSIONS);
  }
  if (pathname === '/management/bsc-reviews') {
    return hasAnyWorkspacePermission(permissions, REVIEW_QUEUE_PERMISSIONS);
  }
  if (pathname === '/management/bsc-reopen-requests') {
    return permissions.includes('bsc.reopen.subordinate');
  }
  if (pathname === '/management/bsc-minutes') {
    return hasGlobalRolePermission(roles, BSC_MINUTES_ACCESS_PERMISSIONS);
  }
  if (pathname === '/employee-bsc/new') return permissions.includes('bsc.create.own');
  if (/^\/employee-bsc\/[^/]+\/edit$/.test(pathname)) return permissions.includes('bsc.edit.own');
  if (/^\/employee-bsc\/[^/]+$/.test(pathname)) {
    return hasAnyWorkspacePermission(permissions, [
      'bsc.view.own',
      'bsc.view.subordinate',
      'bsc.view.unit',
      'bsc.view.organization',
    ]);
  }
  if (pathname === '/employee-bsc') return permissions.includes('bsc.view.own');
  if (pathname === WORK_GROUPS_PATH) return hasWorkGroupManagementAccess(permissions, roles);
  if (pathname === '/management/organization') {
    return hasAnyWorkspacePermission(permissions, ['user.view', 'department.view', 'position.view']);
  }
  if (pathname === '/management/users/new') {
    return permissions.includes('user.create') && permissions.includes('permission.assign');
  }
  if (/^\/management\/users\/[^/]+\/edit$/.test(pathname)) {
    return permissions.includes('user.update');
  }
  if (pathMatches(pathname, '/management/users')) return permissions.includes('user.view');
  if (/^\/management\/departments\/[^/]+\/edit$/.test(pathname)) {
    return permissions.includes('department.manage');
  }
  if (pathMatches(pathname, '/management/departments')) return permissions.includes('department.view');
  if (/^\/management\/positions\/[^/]+\/edit$/.test(pathname)) {
    return permissions.includes('position.manage');
  }
  if (pathMatches(pathname, '/management/positions')) return permissions.includes('position.view');
  if (pathname === '/management/bsc-cycles/new') {
    return permissions.includes('bsc.period.manage');
  }
  if (/^\/management\/bsc-cycles\/[^/]+\/edit$/.test(pathname)) {
    return permissions.includes('bsc.period.manage');
  }
  if (pathMatches(pathname, '/management/bsc-cycles')) {
    return hasAnyWorkspacePermission(permissions, ['bsc.period.view', 'bsc.period.manage']);
  }
  if (pathMatches(pathname, '/management/roles')) return permissions.includes('role.view');
  if (pathname === '/management/audit-logs') return permissions.includes('audit.view');
  if (pathname === '/management') {
    return hasAnyWorkspacePermission(permissions, ADMINISTRATION_PERMISSIONS);
  }
  return false;
}

export function resolvePostLoginPath(
  permissions: readonly string[],
  requestedPath?: string,
  roles: readonly ScopedRole[] = [],
): string {
  const requestedPathname = requestedPath?.split(/[?#]/, 1)[0];
  if (
    requestedPath
    && requestedPathname
    && canAccessWorkspacePath(requestedPathname, permissions, roles)
  ) return requestedPath;
  return resolveLandingPath(permissions, roles);
}
