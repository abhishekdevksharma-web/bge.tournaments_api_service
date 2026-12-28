import { UserRole } from '@prisma/client';
import { env } from '../config/env.js';
import { hashPassword, normalizeEmail } from '../lib/password.js';
import { prisma } from '../lib/prisma.js';
async function seedAdmin() {
    if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
        throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD in backend/.env before creating the admin account.');
    }
    const email = normalizeEmail(env.ADMIN_EMAIL);
    const passwordHash = await hashPassword(env.ADMIN_PASSWORD);
    const user = await prisma.user.upsert({
        where: { email },
        create: {
            email,
            displayName: env.ADMIN_DISPLAY_NAME,
            passwordHash,
            role: UserRole.ADMIN,
            wallet: { create: { balance: 0 } },
        },
        update: {
            displayName: env.ADMIN_DISPLAY_NAME,
            passwordHash,
            role: UserRole.ADMIN,
        },
        select: { email: true, role: true },
    });
    console.log(`Admin account provisioned for ${user.email} (${user.role}).`);
}
seedAdmin()
    .catch((error) => {
    console.error('Unable to provision the admin account.', error);
    process.exitCode = 1;
})
    .finally(async () => {
    await prisma.$disconnect();
});
//# sourceMappingURL=seed-admin.js.map