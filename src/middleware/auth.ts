import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import type { UserPermissions, UserRole } from '../db/schema.ts';
import { DEFAULT_PERMISSIONS_BY_ROLE } from '../shared/constants.ts';

export interface DbUser {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string | null;
  role: UserRole;
  employeeId: number | null;
  permissionsJson: UserPermissions;
  isActive: boolean;
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  dbUser?: DbUser;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'غير مصرح: يرجى تسجيل الدخول أولاً.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'غير مصرح: رمز الدخول فارغ.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    req.dbUser = {
      id: 0,
      uid: decoded.uid,
      email: decoded.email ?? '',
      displayName: decoded.name ?? decoded.email?.split('@')[0] ?? 'مستخدم',
      photoUrl: decoded.picture ?? null,
      role: 'owner',
      employeeId: null,
      permissionsJson: DEFAULT_PERMISSIONS_BY_ROLE.owner,
      isActive: true,
    };
    next();
  } catch (error) {
    console.error('Auth verification failed:', error);
    res.status(401).json({ error: 'جلسة الدخول غير صالحة أو منتهية، يرجى إعادة تسجيل الدخول.' });
  }
};

export const requirePermission = (perm: keyof UserPermissions) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const user = req.dbUser;
    if (!user) {
      res.status(401).json({ error: 'غير مصرح.' });
      return;
    }
    if (user.role === 'owner' || user.permissionsJson?.[perm]) {
      next();
      return;
    }
    res.status(403).json({ error: 'ليس لديك صلاحية للقيام بهذه العملية.' });
  };
};
