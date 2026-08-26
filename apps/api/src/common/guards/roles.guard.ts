import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { ROLES_KEY } from '../decorators';

/** Staff role ladder — a SUPER_ADMIN satisfies every lesser staff requirement. */
const STAFF_RANK: Record<string, number> = {
  DISPATCHER: 1,
  ADMIN: 2,
  SUPER_ADMIN: 3,
};

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required?.length) return true;

    const user = ctx.switchToHttp().getRequest().user;
    if (!user) throw new ForbiddenException('Not authenticated');

    // CUSTOMER and CLEANER are peers, not rungs on a ladder, so those need an
    // exact match. Staff roles inherit downwards.
    if (required.includes(user.role)) return true;

    const userRank = STAFF_RANK[user.role];
    const lowestRequired = Math.min(
      ...required.map((r) => STAFF_RANK[r] ?? Number.POSITIVE_INFINITY),
    );
    if (userRank !== undefined && Number.isFinite(lowestRequired) && userRank >= lowestRequired) {
      return true;
    }

    throw new ForbiddenException('Insufficient role');
  }
}
