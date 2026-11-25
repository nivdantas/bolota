import jwt from "jsonwebtoken";
import type { RequestHandler } from "express";
import { cleanText, InputError, record } from "../database/catalogue.js";
import { staffRoles, type StaffRole, type StaffUser, type Store } from "../database/databaseInit.js";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const issuer = "bolota";
const audience = "bolota-staff";
const bcryptCost = { algorithm: "bcrypt", cost: 10 } as const;
const placeholderHash = Bun.password.hashSync("invalid-account", bcryptCost);

export async function createStaffAccount(store: Store, source: unknown, actor?: StaffUser) {
  const value = record(source);
  const email = cleanText(value.email, 254).toLowerCase();
  const name = cleanText(value.name, 80);
  const role = value.role as StaffRole;
  if (!name || !emailPattern.test(email) || !staffRoles.includes(role)) throw new InputError("invalid_account");
  const password = value.password;
  if (typeof password !== "string" || password.length < 12 || Buffer.byteLength(password) > 72 || password.includes("\0")) {
    throw new InputError("invalid_password");
  }
  const passwordHash = await Bun.password.hash(password, bcryptCost);
  return store.createStaff({ email, name, role, passwordHash }, actor);
}

export async function signIn(store: Store, source: unknown, secret: string) {
  const value = record(source);
  const email = cleanText(value.email, 254).toLowerCase();
  const password = value.password;
  if (!emailPattern.test(email) || typeof password !== "string" || !password || Buffer.byteLength(password) > 72 || password.includes("\0")) {
    throw new InputError("invalid_credentials", 401);
  }
  const credentials = store.staffByEmail(email);
  const matches = await Bun.password.verify(password, credentials?.passwordHash ?? placeholderHash, "bcrypt");
  if (!credentials || !matches) throw new InputError("invalid_credentials", 401);
  const { passwordHash, tokenVersion, ...user } = credentials;
  const token = jwt.sign({ version: tokenVersion }, secret, {
    expiresIn: "7d", issuer, audience, subject: String(user.id), algorithm: "HS256",
  });
  return { token, user };
}

export function requireStaff(store: Store, secret: string): RequestHandler {
  return (req, res, next) => {
    const authorization = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9._-]+)$/i);
    if (!authorization) throw new InputError("unauthorized", 401);
    try {
      const payload = jwt.verify(authorization[1], secret, { audience, issuer, algorithms: ["HS256"] });
      if (typeof payload === "string") throw new InputError("unauthorized", 401);
      const id = Number(payload.sub);
      const user = Number.isSafeInteger(id) && id > 0 ? store.staffById(id) : null;
      if (!user || user.tokenVersion !== payload.version) throw new InputError("unauthorized", 401);
      const { tokenVersion, ...staff } = user;
      res.locals.staff = staff;
    } catch (error) {
      if (error instanceof jwt.JsonWebTokenError) throw new InputError("unauthorized", 401);
      throw error;
    }
    next();
  };
}

export function permit(...roles: StaffRole[]): RequestHandler {
  return (_req, res, next) => {
    const staff = res.locals.staff as StaffUser;
    if (!roles.includes(staff.role)) throw new InputError("forbidden", 403);
    next();
  };
}
