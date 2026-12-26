import { Injectable, NotFoundException } from '@nestjs/common';
import { AccountStatus, UserRole } from '@prisma/client';
import { PrismaService } from '@infrastructure/database/prisma.service';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async listUsers(page = 1, limit = 25) {
    const skip = (Math.max(1, page) - 1) * limit;
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where: { deletedAt: null },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          status: true,
          emailVerified: true,
          lastLoginAt: true,
          createdAt: true,
        },
      }),
      this.prisma.user.count({ where: { deletedAt: null } }),
    ]);

    return { items, total, page, limit };
  }

  async updateUserRoleAndStatus(
    userId: string,
    payload: { role?: UserRole; status?: AccountStatus },
  ) {
    const existing = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!existing || existing.deletedAt) {
      throw new NotFoundException('User not found.');
    }

    let roleId = existing.roleId;
    if (payload.role) {
      const roleRow = await this.prisma.role.findUnique({ where: { name: payload.role } });
      roleId = roleRow?.id ?? null;
    }

    return this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(payload.role ? { role: payload.role, roleId } : {}),
        ...(payload.status ? { status: payload.status } : {}),
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        status: true,
        emailVerified: true,
      },
    });
  }
}
