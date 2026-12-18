import { CanActivate, ExecutionContext, ForbiddenException } from "@nestjs/common";
import type { SystemRole } from "./auth.types.js";

export function requireRoles(...allowedRoles: readonly SystemRole[]): CanActivate {
  const allowed = new Set<string>(allowedRoles);
  return {
    canActivate(context: ExecutionContext) {
      const request = context.switchToHttp().getRequest();
      const role = request.currentUser?.systemRole;
      if (!role || !allowed.has(role)) {
        throw new ForbiddenException({
          code: "ACTION_NOT_GRANTED",
          message: "Không có quyền thực hiện thao tác này."
        });
      }
      return true;
    }
  };
}
