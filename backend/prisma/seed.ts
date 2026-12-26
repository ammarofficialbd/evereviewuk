import 'dotenv/config';
import { PrismaClient, UserRole, AccountStatus } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

async function main() {
  if (!process.env.SEED_ADMIN_EMAIL?.trim() || !process.env.SEED_ADMIN_PASSWORD ||
      !['localhost','127.0.0.1'].includes(new URL(process.env.DATABASE_URL!).hostname)) throw Error('Local DB and admin credentials required');
  const roles: Array<{ name: UserRole; description: string; permissions: string[] }> = [
    {
      name: UserRole.USER,
      description: 'Standard community member who can submit businesses and post reviews.',
      permissions: ['submissions:create', 'submissions:read_own', 'reviews:create'],
    },
    {
      name: UserRole.ADMIN,
      description: 'Administrator who can review submissions, run scraper scans, verify fields, and publish businesses.',
      permissions: [
        'submissions:review',
        'scraper:execute',
        'verification:manage',
        'businesses:publish',
        'audit:read',
      ],
    },
    {
      name: UserRole.SUPER_ADMIN,
      description: 'Full platform administrator with role, user, and system settings control.',
      permissions: ['*'],
    },
  ];

  for (const r of roles) {
    await prisma.role.upsert({
      where: { name: r.name },
      update: { description: r.description, permissions: r.permissions },
      create: { name: r.name, description: r.description, permissions: r.permissions },
    });
  }

  const superAdminRole = await prisma.role.findUnique({ where: { name: UserRole.SUPER_ADMIN } });

  const adminEmail = process.env.SEED_ADMIN_EMAIL!.trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD!;
  const adminName = process.env.SEED_ADMIN_NAME || 'EveryView Admin';
  const passwordHash = await argon2.hash(adminPassword);

  await prisma.user.upsert({
    where: { email: adminEmail },
    update: {
      passwordHash, name: adminName, deletedAt: null,
      role: UserRole.SUPER_ADMIN,
      roleId: superAdminRole?.id,
      status: AccountStatus.ACTIVE,
      emailVerified: true,
    },
    create: {
      email: adminEmail,
      name: adminName,
      passwordHash,
      role: UserRole.SUPER_ADMIN,
      roleId: superAdminRole?.id,
      status: AccountStatus.ACTIVE,
      emailVerified: true,
    },
  });

  const defaultSettings = [
    {
      key: 'scraper.limits',
      value: {
        maxPages: Number(process.env.SCRAPER_MAX_PAGES || 20),
        maxDepth: Number(process.env.SCRAPER_MAX_DEPTH || 2),
        timeoutMs: Number(process.env.SCRAPER_TIMEOUT_MS || 25000),
        concurrency: Number(process.env.SCRAPER_CONCURRENCY || 2),
        respectRobotsTxt: true,
      },
      description: 'Default crawl policy and resource limits',
    },
    {
      key: 'business.categories',
      value: [
        'Retail & E-commerce',
        'Restaurant & Cafe',
        'Retail & Shopping',
        'Healthcare & Clinic',
        'Education & Training',
        'Software & IT',
        'Real Estate & Construction',
        'Travel & Hospitality',
        'Finance & Legal',
        'Beauty & Wellness',
        'Automotive',
        'Logistics & Delivery',
        'Other Service',
      ],
      description: 'Supported EveryView business directory categories',
    },
  ];

  for (const setting of defaultSettings) {
    await prisma.systemSetting.upsert({
      where: { key: setting.key },
      update: {},
      create: setting,
    });
  }

  console.log('Local admin configured');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
