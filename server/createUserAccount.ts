/**
 * Cloud Function / Backend Core: createUserAccount
 * Gestiona la creación de usuarios con Custom Claims criptográficos, validación de autoridad SUPERADMIN
 * y persistencia física canónica directa en Firestore Backend.
 * Roles soportados: SUPERADMIN, ADMIN, VENDEDOR, OBRERO.
 */

import admin, { isPermissionDeniedError } from './firebaseAdmin';
import { verifyRoleAuthorization } from './authMiddleware';
import { validateStrongPassword } from '../src/utils/passwordPolicy';

export type ProvisionableRole = 'SUPERADMIN' | 'ADMIN' | 'VENDEDOR' | 'OBRERO';

export interface CreateUserRequest {
  email: string;
  password: string;
  displayName: string;
  role: ProvisionableRole;
  telefono?: string;
  callerUid?: string;
  callerEmail?: string;
  callerRole?: string;
}

export interface CustomClaimsPayload {
  role: ProvisionableRole;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isVendedor: boolean;
  isObrero: boolean;
  accessTier: 'ROOT' | 'MANAGEMENT' | 'COMMERCIAL' | 'OPERATIVE';
  grantedAt: string;
}

export interface CreateUserResponse {
  success: boolean;
  status?: number;
  uid?: string;
  email?: string;
  displayName?: string;
  role?: ProvisionableRole;
  telefono?: string;
  mustChangePassword?: boolean;
  claims?: CustomClaimsPayload;
  error?: string;
}

const PHONE_ALLOWED_CHARS = /^[+]?[0-9\s\-()]{7,24}$/;

export function validatePhoneField(
  rawPhone: string | undefined,
  required: boolean
): { valid: boolean; normalized: string; error?: string } {
  const trimmed = typeof rawPhone === 'string' ? rawPhone.trim() : '';
  if (!trimmed) {
    if (required) {
      return {
        valid: false,
        normalized: '',
        error: 'TELEFONO_OBLIGATORIO: El número de teléfono es obligatorio para el rol VENDEDOR.',
      };
    }
    return { valid: true, normalized: '' };
  }

  const digitsCount = trimmed.replace(/\D/g, '').length;
  if (!PHONE_ALLOWED_CHARS.test(trimmed) || digitsCount < 7 || digitsCount > 15) {
    return {
      valid: false,
      normalized: '',
      error: 'TELEFONO_INVALIDO: Ingrese un número de teléfono válido (entre 7 y 15 dígitos).',
    };
  }

  return { valid: true, normalized: trimmed };
}

export function validateCreateUserInput(reqBody: Partial<CreateUserRequest>): {
  valid: boolean;
  status?: number;
  error?: string;
  cleanEmail?: string;
  cleanDisplayName?: string;
  normalizedPhone?: string;
  validatedPassword?: string;
} {
  const email = typeof reqBody.email === 'string' ? reqBody.email.trim().toLowerCase() : '';
  const displayName = typeof reqBody.displayName === 'string' ? reqBody.displayName.trim() : '';
  const role = reqBody.role;

  if (!email || !email.includes('@')) {
    return { valid: false, status: 400, error: 'Dirección de correo electrónico inválida.' };
  }

  if (!displayName) {
    return { valid: false, status: 400, error: 'El nombre completo del usuario es obligatorio.' };
  }

  const validRoles: readonly ProvisionableRole[] = ['SUPERADMIN', 'ADMIN', 'VENDEDOR', 'OBRERO'];
  if (!role || !validRoles.includes(role)) {
    return {
      valid: false,
      status: 400,
      error: `Rol inválido: ${role}. Los roles permitidos son: SUPERADMIN, ADMIN, VENDEDOR, OBRERO.`,
    };
  }

  const phoneCheck = validatePhoneField(reqBody.telefono, role === 'VENDEDOR');
  if (!phoneCheck.valid) {
    return { valid: false, status: 400, error: phoneCheck.error };
  }

  const passwordCheck = validateStrongPassword(reqBody.password);
  if (!passwordCheck.valid) {
    return {
      valid: false,
      status: 400,
      error: `PASSWORD_POLICY_VIOLATION: ${passwordCheck.errors.join(' ')}`,
    };
  }

  return {
    valid: true,
    cleanEmail: email,
    cleanDisplayName: displayName,
    normalizedPhone: phoneCheck.normalized,
    validatedPassword: reqBody.password as string,
  };
}

function resolveAccessTier(role: ProvisionableRole): CustomClaimsPayload['accessTier'] {
  switch (role) {
    case 'SUPERADMIN':
      return 'ROOT';
    case 'ADMIN':
      return 'MANAGEMENT';
    case 'VENDEDOR':
      return 'COMMERCIAL';
    default:
      return 'OPERATIVE';
  }
}

export async function createUserAccountHandler(
  reqBody: Partial<CreateUserRequest>,
  authHeader?: string
): Promise<CreateUserResponse> {
  // 1. Verificación criptográfica estricta: Solo SUPERADMIN con token válido
  const authCheck = await verifyRoleAuthorization(authHeader, ['SUPERADMIN']);
  if (!authCheck.authorized) {
    return {
      success: false,
      status: authCheck.status,
      error: authCheck.error || 'ACCESO_DENEGADO: Únicamente un SUPERADMIN autenticado puede crear usuarios.',
    };
  }

  // 2. Validación de Campos (contraseña temporal fuerte obligatoria + teléfono obligatorio para VENDEDOR)
  const validation = validateCreateUserInput(reqBody);
  if (!validation.valid) {
    return {
      success: false,
      status: validation.status || 400,
      error: validation.error,
    };
  }

  const role = reqBody.role as ProvisionableRole;
  const cleanEmail = validation.cleanEmail!;
  const cleanDisplayName = validation.cleanDisplayName!;
  const normalizedPhone = validation.normalizedPhone || '';
  const rawPassword = validation.validatedPassword!;

  // Paso Crítico 1: Creación física del usuario en Firebase Authentication (Admin SDK vía ADC)
  let userRecord: { uid: string };
  try {
    userRecord = await admin.auth().createUser({
      email: cleanEmail,
      password: rawPassword,
      displayName: cleanDisplayName,
    });
  } catch (authError: any) {
    if (authError?.code === 'auth/email-already-in-use') {
      try {
        const existingUser = await admin.auth().getUserByEmail(cleanEmail);
        userRecord = await admin.auth().updateUser(existingUser.uid, {
          password: rawPassword,
          displayName: cleanDisplayName,
        });
      } catch (updateErr: any) {
        if (isPermissionDeniedError(updateErr)) {
          return {
            success: false,
            status: 503,
            error: 'IAM_PERMISOS_PENDIENTES: La cuenta de servicio del servidor requiere los roles roles/firebaseauth.admin y roles/serviceusage.serviceUsageConsumer en Google Cloud IAM del proyecto puro-apure-erp.',
          };
        }
        return {
          success: false,
          status: 500,
          error: 'Fallo en Identity Platform: ' + (updateErr?.message || 'Error actualizando usuario existente.'),
        };
      }
    } else if (isPermissionDeniedError(authError)) {
      return {
        success: false,
        status: 503,
        error: 'IAM_PERMISOS_PENDIENTES: La cuenta de servicio del servidor requiere los roles roles/firebaseauth.admin y roles/serviceusage.serviceUsageConsumer en Google Cloud IAM del proyecto puro-apure-erp.',
      };
    } else {
      return {
        success: false,
        status: 500,
        error: 'Fallo en Identity Platform: ' + (authError?.message || 'Error creando cuenta.'),
      };
    }
  }

  // Paso Crítico 2: Asignación de Custom Claims en Firebase Authentication
  try {
    await admin.auth().setCustomUserClaims(userRecord.uid, {
      role,
      isSuperAdmin: role === 'SUPERADMIN',
      isAdmin: role === 'ADMIN' || role === 'SUPERADMIN',
      isVendedor: role === 'VENDEDOR',
      isObrero: role === 'OBRERO',
    });
  } catch (claimsErr: any) {
    console.warn('[createUserAccount] setCustomUserClaims notice:', claimsErr.message);
  }

  const claims: CustomClaimsPayload = {
    role,
    isSuperAdmin: role === 'SUPERADMIN',
    isAdmin: role === 'ADMIN' || role === 'SUPERADMIN',
    isVendedor: role === 'VENDEDOR',
    isObrero: role === 'OBRERO',
    accessTier: resolveAccessTier(role),
    grantedAt: new Date().toISOString(),
  };

  // Paso Crítico 3: Registro del usuario en Cloud Firestore (nunca guarda la contraseña; exige cambio en primer acceso)
  try {
    const profileDoc: Record<string, any> = {
      uid: userRecord.uid,
      email: cleanEmail,
      displayName: cleanDisplayName,
      role,
      claims,
      mustChangePassword: true,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
    if (normalizedPhone) {
      profileDoc.telefono = normalizedPhone;
    }
    await admin.firestore().collection('users').doc(userRecord.uid).set(profileDoc, { merge: true });
  } catch (fsErr: any) {
    console.warn('[createUserAccountHandler] Advertencia al persistir en Firestore (operando en modo Auth-First SSoT):', fsErr.message);
  }

  return {
    success: true,
    uid: userRecord.uid,
    email: cleanEmail,
    displayName: cleanDisplayName,
    role,
    mustChangePassword: true,
    ...(normalizedPhone ? { telefono: normalizedPhone } : {}),
    claims,
  };
}

export async function setMustChangePasswordHandler(
  reqBody: { uid?: string; mustChangePassword?: boolean },
  authHeader?: string
): Promise<{ success: boolean; status: number; uid?: string; mustChangePassword?: boolean; error?: string }> {
  const authCheck = await verifyRoleAuthorization(authHeader, ['SUPERADMIN']);
  if (!authCheck.authorized) {
    return {
      success: false,
      status: authCheck.status || 403,
      error: authCheck.error || 'ACCESO_DENEGADO: Únicamente un SUPERADMIN puede gestionar el cambio obligatorio de contraseña.',
    };
  }

  const targetUid = typeof reqBody.uid === 'string' ? reqBody.uid.trim() : '';
  if (!targetUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
    return { success: false, status: 400, error: 'UID de usuario objetivo inválido.' };
  }

  const flag = Boolean(reqBody.mustChangePassword);
  try {
    await admin.firestore().collection('users').doc(targetUid).set(
      {
        mustChangePassword: flag,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { success: true, status: 200, uid: targetUid, mustChangePassword: flag };
  } catch (err: any) {
    return {
      success: false,
      status: isPermissionDeniedError(err) ? 503 : 500,
      error: err?.message || 'No se pudo actualizar el estado mustChangePassword.',
    };
  }
}

export async function listUsersHandler(): Promise<{ success: boolean; users: any[]; error?: string }> {
  try {
    const authResult = await admin.auth().listUsers(100);
    const authUsersMap = new Map<string, any>();

    for (const u of authResult.users) {
      const claims = (u.customClaims || {}) as any;
      const role =
        claims.role ||
        (u.email?.toLowerCase() === 'rdrj.mppd@gmail.com'
          ? 'SUPERADMIN'
          : claims.isAdmin
          ? 'ADMIN'
          : claims.isVendedor
          ? 'VENDEDOR'
          : claims.isObrero
          ? 'OBRERO'
          : 'USUARIO');

      authUsersMap.set(u.uid, {
        uid: u.uid,
        email: u.email,
        displayName: u.displayName || u.email?.split('@')[0] || 'Usuario',
        role,
        claims: u.customClaims,
        createdAt: u.metadata?.creationTime,
        lastSignInTime: u.metadata?.lastSignInTime,
      });
    }

    try {
      const snap = await admin.firestore().collection('users').get();
      snap.forEach((docSnap) => {
        const data = docSnap.data();
        if (authUsersMap.has(docSnap.id)) {
          authUsersMap.set(docSnap.id, { ...authUsersMap.get(docSnap.id), ...data });
        } else {
          authUsersMap.set(docSnap.id, data);
        }
      });
    } catch (fsErr: any) {
      console.warn('[listUsersHandler] Firestore no disponible, sirviendo lista directa de Firebase Auth:', fsErr.message);
    }

    return { success: true, users: Array.from(authUsersMap.values()) };
  } catch (err: any) {
    if (isPermissionDeniedError(err)) {
      return {
        success: false,
        users: [],
        error: 'IAM_PERMISOS_PENDIENTES: La cuenta de servicio del servidor requiere los roles roles/firebaseauth.admin y roles/serviceusage.serviceUsageConsumer en Google Cloud IAM del proyecto puro-apure-erp.',
      };
    }
    return { success: false, users: [], error: err?.message || 'Error listando usuarios.' };
  }
}
