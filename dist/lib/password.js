import bcrypt from 'bcryptjs';
export function normalizeEmail(email) {
    return email.trim().toLowerCase();
}
export async function hashPassword(password) {
    return bcrypt.hash(password, 12);
}
export async function verifyPassword(password, passwordHash) {
    return bcrypt.compare(password, passwordHash);
}
//# sourceMappingURL=password.js.map