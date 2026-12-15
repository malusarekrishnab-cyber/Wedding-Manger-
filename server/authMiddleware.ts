import type { Request, Response, NextFunction } from 'express';
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';

export interface AuthenticatedAdminRequest extends Request {
  adminUser?: {
    uid: string;
    email: string;
  };
}

function getFirebaseProjectId(): string | undefined {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: string };
      if (cfg.projectId && cfg.projectId !== 'remixed-project-id') {
        return cfg.projectId;
      }
    }
  } catch {
    // Ignore read error
  }
  return process.env.GOOGLE_CLOUD_PROJECT || undefined;
}

function getAdminAuth() {
  const projectId = getFirebaseProjectId();
  const app = getApps().length
    ? getApp()
    : initializeApp(projectId ? { projectId } : undefined);
  return getAuth(app);
}

export function getAllowedAdminEmail(): string {
  return (process.env.ADMIN_EMAIL || 'malusarekrishnab@gmail.com').trim().toLowerCase();
}

export async function verifyAdminToken(token: string): Promise<{ uid: string; email: string } | null> {
  const decoded = await getAdminAuth().verifyIdToken(token);
  const email = (decoded.email || '').trim().toLowerCase();
  const allowedEmail = getAllowedAdminEmail();
  if (!decoded.email_verified || !email || email !== allowedEmail) {
    return null;
  }
  return { uid: decoded.uid, email };
}

export async function requireAdminAuth(
  req: AuthenticatedAdminRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';

    if (!token) {
      res.status(401).json({ error: 'Authentication required. Missing Bearer token.' });
      return;
    }

    const admin = await verifyAdminToken(token);
    if (!admin) {
      res.status(403).json({ error: 'Access denied. Verified administrator account required.' });
      return;
    }

    req.adminUser = admin;
    next();
  } catch (err) {
    res.status(401).json({
      error: 'Invalid or expired administrator authentication token.',
      details: err instanceof Error ? err.message : undefined,
    });
  }
}
