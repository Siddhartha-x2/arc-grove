/// <reference types="vite/client" />
import { betterAuth } from 'better-auth/minimal';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { drizzle } from 'drizzle-orm/d1';
import { env } from 'cloudflare:workers';
import { plannerDb } from '@/db/raw';
import * as schema from '@/db/schema';

export function groveAuth() {
  const secret = (env as unknown as Record<string, string>).GROVE_AUTH_SECRET;
  if (!secret || secret.length < 32)
    throw new Error('Grove account service is not configured.');
  const baseURL = import.meta.env.DEV
    ? 'http://localhost:3000'
    : (env as unknown as Record<string, string>).GROVE_PUBLIC_URL;
  if (
    !baseURL ||
    (!import.meta.env.DEV &&
      (!baseURL.startsWith('https://') ||
        new URL(baseURL).hostname.endsWith('.invalid')))
  )
    throw new Error('Grove public address is not configured.');
  return betterAuth({
    appName: 'Grove',
    secret,
    baseURL,
    database: drizzleAdapter(drizzle(plannerDb(), { schema }), {
      provider: 'sqlite',
      schema,
      transaction: false,
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 14,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    advanced: {
      cookiePrefix: 'grove',
      useSecureCookies: !import.meta.env.DEV,
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', path: '/' },
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 8 },
        '/sign-up/email': { window: 60, max: 4 },
        '/change-password': { window: 60, max: 5 },
      },
    },
  });
}
