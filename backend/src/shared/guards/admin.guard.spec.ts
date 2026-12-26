import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { AdminGuard } from './admin.guard';

describe('AdminGuard', () => {
  const guard = new AdminGuard();

  const mockContext = (user?: { role: UserRole }) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    }) as unknown as ExecutionContext;

  it('allows ADMIN and SUPER_ADMIN', () => {
    expect(guard.canActivate(mockContext({ role: UserRole.ADMIN }))).toBe(true);
    expect(guard.canActivate(mockContext({ role: UserRole.SUPER_ADMIN }))).toBe(true);
  });

  it('blocks regular USER and unauthenticated requests', () => {
    expect(() => guard.canActivate(mockContext({ role: UserRole.USER }))).toThrow(
      ForbiddenException,
    );
    expect(() => guard.canActivate(mockContext(undefined))).toThrow(
      ForbiddenException,
    );
  });
});
