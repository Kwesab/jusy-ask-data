/**
 * Minimum length for NEW passwords (signup, change, admin reset).
 * Login deliberately does not enforce it: accounts created under the old
 * 6-character rule must still be able to sign in.
 */
export const MIN_PASSWORD_LENGTH = 8;

export const PASSWORD_LENGTH_ERROR = `Password must be at least ${MIN_PASSWORD_LENGTH} characters long`;
