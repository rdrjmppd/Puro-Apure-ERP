/**
 * Puro Apure ERP - SuperAdminDashboard
 * Módulo de Gestión de Identidad (IAM) y Creación de Cuentas con Custom Claims
 * Jerarquía de roles: SUPERADMIN > ADMIN > VENDEDOR > OBRERO
 */

import React, { useState, useEffect, useCallback } from 'react';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  getAuth,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut as firebaseSignOut,
  setPersistence,
  inMemoryPersistence,
} from 'firebase/auth';
import {
  doc,
  deleteDoc,
  getDocs,
  setDoc,
  updateDoc,
  serverTimestamp,
  collection,
  onSnapshot,
} from 'firebase/firestore';
import { db, firebaseConfig, isFirebaseConfigValid } from '../firebase/config';
import { useAuth } from '../context/AuthContext';
import {
  validateStrongPassword,
  generateSecureTemporaryPassword,
  PASSWORD_MIN_LENGTH,
} from '../utils/passwordPolicy';
import {
  ShieldCheck,
  UserPlus,
  KeyRound,
  Users,
  CheckCircle2,
  Terminal,
  RefreshCw,
  HardHat,
  Briefcase,
  Crown,
  Trash2,
  ShoppingBag,
  Phone,
  Pencil,
  Check,
  X,
  Download,
  Sparkles,
  Copy,
  Eye,
  EyeOff,
  ShieldAlert,
} from 'lucide-react';

type ProvisionableRole = 'SUPERADMIN' | 'ADMIN' | 'VENDEDOR' | 'OBRERO';

interface ProvisionedUser {
  uid: string;
  email: string;
  displayName: string;
  role: ProvisionableRole;
  telefono?: string;
  mustChangePassword?: boolean;
  claims: {
    role: string;
    isSuperAdmin: boolean;
    isAdmin: boolean;
    isVendedor: boolean;
    isObrero: boolean;
    accessTier: string;
    grantedAt: string;
  };
}

const PHONE_REGEX = /^[+]?[0-9\s\-()]{7,24}$/;

function validatePhoneInput(raw: string, required: boolean): { valid: boolean; normalized: string; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (required) {
      return {
        valid: false,
        normalized: '',
        error: 'El número de teléfono es obligatorio para cuentas con rol VENDEDOR.',
      };
    }
    return { valid: true, normalized: '' };
  }
  const digits = trimmed.replace(/\D/g, '').length;
  if (!PHONE_REGEX.test(trimmed) || digits < 7 || digits > 15) {
    return {
      valid: false,
      normalized: '',
      error: 'Ingrese un número de teléfono válido (7 a 15 dígitos, ej. +58 414-0000000).',
    };
  }
  return { valid: true, normalized: trimmed };
}

function resolveAccessTier(targetRole: ProvisionableRole): string {
  switch (targetRole) {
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

export const SuperAdminDashboard: React.FC = () => {
  const { isSuperAdmin, isAdmin, userProfile } = useAuth();

  // Form State
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [telefono, setTelefono] = useState('');
  const [password, setPassword] = useState('');
  const [showPasswordInput, setShowPasswordInput] = useState(false);
  const [role, setRole] = useState<ProvisionableRole>('OBRERO');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDownloadingBackup, setIsDownloadingBackup] = useState(false);
  const [notification, setNotification] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [userToDelete, setUserToDelete] = useState<{ uid: string; name: string } | null>(null);
  const [oneTimeCredentials, setOneTimeCredentials] = useState<{
    displayName: string;
    email: string;
    role: ProvisionableRole;
    temporaryPassword: string;
  } | null>(null);
  const [copiedOneTime, setCopiedOneTime] = useState(false);
  const [togglingPwdUid, setTogglingPwdUid] = useState<string | null>(null);

  // Edición inline de teléfono (ADMIN y SUPERADMIN)
  const [editingPhoneUid, setEditingPhoneUid] = useState<string | null>(null);
  const [editingPhoneValue, setEditingPhoneValue] = useState('');
  const [savingPhoneUid, setSavingPhoneUid] = useState<string | null>(null);

  // Lista reactiva de cuentas aprovisionadas (SSoT en Firestore)
  const [usersList, setUsersList] = useState<ProvisionedUser[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const notify = (text: string, type: 'success' | 'error' = 'success') => {
    setNotification({ text, type });
    setTimeout(() => setNotification(null), 4500);
  };

  const mapDocToProvisionedUser = (docId: string, data: Record<string, any>): ProvisionedUser => {
    const resolvedRole = (data.role as ProvisionableRole) || 'OBRERO';
    return {
      uid: docId,
      email: data.email || '',
      displayName: data.displayName || 'Usuario sin nombre',
      role: resolvedRole,
      telefono: typeof data.telefono === 'string' ? data.telefono : '',
      mustChangePassword: data.mustChangePassword === true,
      claims: data.claims || {
        role: resolvedRole,
        isSuperAdmin: resolvedRole === 'SUPERADMIN',
        isAdmin: resolvedRole === 'ADMIN' || resolvedRole === 'SUPERADMIN',
        isVendedor: resolvedRole === 'VENDEDOR',
        isObrero: resolvedRole === 'OBRERO',
        accessTier: resolveAccessTier(resolvedRole),
        grantedAt: data.createdAt?.toDate?.() ? data.createdAt.toDate().toISOString() : new Date().toISOString(),
      },
    };
  };

  // Función de sincronización bidireccional inmediata
  const syncUsers = useCallback(async () => {
    setIsRefreshing(true);
    try {
      if (db) {
        const snap = await getDocs(collection(db, 'users'));
        if (!snap.empty) {
          const list: ProvisionedUser[] = [];
          snap.forEach((docSnap) => {
            list.push(mapDocToProvisionedUser(docSnap.id, docSnap.data()));
          });
          setUsersList(list);
          setIsRefreshing(false);
          return;
        }
      }

      const { getAuthHeaders } = await import('../utils/authHeaders');
      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/listUsers', { headers: authHeaders });
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.users)) {
          setUsersList(
            data.users.map((u: any) => mapDocToProvisionedUser(u.uid, u))
          );
        }
      }
    } catch (e) {
      console.warn('Error sincronizando usuarios:', e);
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  // Suscripción reactiva en tiempo real (Firestore onSnapshot)
  useEffect(() => {
    if (!db) {
      syncUsers();
      return;
    }

    const unsub = onSnapshot(
      collection(db, 'users'),
      (snapshot) => {
        const fetchedUsers: ProvisionedUser[] = [];
        snapshot.forEach((docSnap) => {
          fetchedUsers.push(mapDocToProvisionedUser(docSnap.id, docSnap.data()));
        });
        setUsersList(fetchedUsers);
      },
      (error) => {
        console.warn('Error en el observador en tiempo real de usuarios:', error);
        syncUsers();
      }
    );

    return () => unsub();
  }, [syncUsers]);

  const handleDownloadBackupZip = async () => {
    if (!isSuperAdmin) return;
    setIsDownloadingBackup(true);
    try {
      const { getAuthHeaders } = await import('../utils/authHeaders');
      const headers = await getAuthHeaders();
      const res = await fetch('/api/backup-zip', { headers });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `Error HTTP ${res.status} al descargar el respaldo ZIP.`);
      }
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const nameMatch = /filename="?([^"]+)"?/i.exec(disposition);
      const filename = nameMatch?.[1] || 'puro-apure-pre-vendedor-2026-12-26.zip';

      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(`Respaldo descargado: ${filename}`);
    } catch (err: any) {
      notify(err?.message || 'No se pudo descargar el respaldo ZIP.', 'error');
    } finally {
      setIsDownloadingBackup(false);
    }
  };

  const handleDeleteUser = (userUid: string, userDisplayName: string) => {
    setUserToDelete({ uid: userUid, name: userDisplayName });
  };

  const confirmDeleteUser = async () => {
    if (!userToDelete) return;
    const { uid, name } = userToDelete;
    setUserToDelete(null);
    try {
      if (db) {
        await deleteDoc(doc(db, 'users', uid));
        notify(`Cuenta de "${name}" revocada y eliminada con éxito.`);
      }
    } catch (err: any) {
      notify(`Error al eliminar usuario: ${err.message}`, 'error');
    }
  };

  const handleStartEditPhone = (usr: ProvisionedUser) => {
    setEditingPhoneUid(usr.uid);
    setEditingPhoneValue(usr.telefono || '');
  };

  const handleSavePhone = async (usr: ProvisionedUser) => {
    if (!db || !isAdmin) return;
    const check = validatePhoneInput(editingPhoneValue, usr.role === 'VENDEDOR');
    if (!check.valid) {
      notify(check.error || 'Teléfono inválido.', 'error');
      return;
    }
    setSavingPhoneUid(usr.uid);
    try {
      await updateDoc(doc(db, 'users', usr.uid), {
        telefono: check.normalized,
        updatedAt: serverTimestamp(),
      });
      setUsersList((prev) =>
        prev.map((u) => (u.uid === usr.uid ? { ...u, telefono: check.normalized } : u))
      );
      setEditingPhoneUid(null);
      notify(`Teléfono actualizado para ${usr.displayName}.`);
    } catch (err: any) {
      notify(`No se pudo actualizar el teléfono: ${err?.message || 'Error'}`, 'error');
    } finally {
      setSavingPhoneUid(null);
    }
  };

  const handleToggleMustChangePassword = async (usr: ProvisionedUser) => {
    if (!isSuperAdmin) return;
    const nextValue = !usr.mustChangePassword;
    setTogglingPwdUid(usr.uid);
    try {
      if (db) {
        await updateDoc(doc(db, 'users', usr.uid), {
          mustChangePassword: nextValue,
          updatedAt: serverTimestamp(),
        });
      } else {
        const { getAuthHeaders } = await import('../utils/authHeaders');
        const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
        const resp = await fetch('/api/admin/setMustChangePassword', {
          method: 'POST',
          headers,
          body: JSON.stringify({ uid: usr.uid, mustChangePassword: nextValue }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.success) {
          throw new Error(data.error || 'No se pudo actualizar mustChangePassword.');
        }
      }
      setUsersList((prev) =>
        prev.map((u) => (u.uid === usr.uid ? { ...u, mustChangePassword: nextValue } : u))
      );
      notify(
        nextValue
          ? `Se exigirá cambio obligatorio de contraseña a ${usr.displayName} en su próximo inicio de sesión.`
          : `Se desactivó el cambio obligatorio de contraseña para ${usr.displayName}.`
      );
    } catch (err: any) {
      notify(err?.message || 'Error actualizando política de cambio de contraseña.', 'error');
    } finally {
      setTogglingPwdUid(null);
    }
  };

  const handleGeneratePassword = () => {
    const generated = generateSecureTemporaryPassword(14);
    setPassword(generated);
    setShowPasswordInput(true);
  };

  const provisionUserViaClientSdk = async (
    cleanEmail: string,
    rawPassword: string,
    cleanDisplayName: string,
    targetRole: ProvisionableRole,
    normalizedPhone: string
  ): Promise<{ user: ProvisionedUser; updatedExisting: boolean }> => {
    if (!isFirebaseConfigValid || !db) {
      throw new Error('Firebase no está configurado correctamente en el navegador.');
    }
    if (!isSuperAdmin) {
      throw new Error('ACCESO_DENEGADO: Únicamente un SUPERADMIN puede aprovisionar cuentas.');
    }

    const claims = {
      role: targetRole,
      isSuperAdmin: targetRole === 'SUPERADMIN',
      isAdmin: targetRole === 'ADMIN' || targetRole === 'SUPERADMIN',
      isVendedor: targetRole === 'VENDEDOR',
      isObrero: targetRole === 'OBRERO',
      accessTier: resolveAccessTier(targetRole),
      grantedAt: new Date().toISOString(),
    };

    const tempAppName = `puro-apure-provisioner-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const secondaryApp = initializeApp(firebaseConfig, tempAppName);
    const secondaryAuth = getAuth(secondaryApp);

    let createdUid = '';
    let updatedExisting = false;

    try {
      await setPersistence(secondaryAuth, inMemoryPersistence);
      const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, rawPassword);
      createdUid = cred.user.uid;
      try {
        await updateProfile(cred.user, { displayName: cleanDisplayName });
      } catch {
        // El nombre también queda persistido en Firestore /users/{uid}
      }
    } catch (authErr: any) {
      const code = String(authErr?.code || '');
      if (code === 'auth/email-already-in-use') {
        const existingInList = usersList.find((u) => u.email.toLowerCase() === cleanEmail);
        if (existingInList) {
          createdUid = existingInList.uid;
          updatedExisting = true;
        } else {
          throw new Error(
            'Este correo ya está registrado en Firebase Authentication. Si ya inició sesión antes, sincronice la lista para actualizar su rol.'
          );
        }
      } else if (code === 'auth/weak-password') {
        throw new Error('La contraseña temporal debe tener al menos 6 caracteres.');
      } else if (code === 'auth/operation-not-allowed') {
        throw new Error(
          'Habilite el proveedor Correo electrónico/Contraseña en Firebase Console → Authentication → Sign-in method.'
        );
      } else {
        throw new Error(authErr?.message || 'No se pudo registrar la cuenta en Firebase Authentication.');
      }
    } finally {
      await firebaseSignOut(secondaryAuth).catch(() => {});
      await deleteApp(secondaryApp).catch(() => {});
    }

    const profilePayload: Record<string, any> = {
      uid: createdUid,
      email: cleanEmail,
      displayName: cleanDisplayName,
      role: targetRole,
      claims,
      mustChangePassword: true,
      ...(normalizedPhone ? { telefono: normalizedPhone } : {}),
      ...(updatedExisting ? {} : { createdAt: serverTimestamp() }),
      updatedAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'users', createdUid), profilePayload, { merge: true });

    return {
      user: {
        uid: createdUid,
        email: cleanEmail,
        displayName: cleanDisplayName,
        role: targetRole,
        telefono: normalizedPhone,
        mustChangePassword: true,
        claims,
      },
      updatedExisting,
    };
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !displayName.trim()) {
      notify('Por favor complete el nombre y correo del usuario.', 'error');
      return;
    }

    const phoneValidation = validatePhoneInput(telefono, role === 'VENDEDOR');
    if (!phoneValidation.valid) {
      notify(phoneValidation.error || 'Teléfono obligatorio para VENDEDOR.', 'error');
      return;
    }

    const passwordValidation = validateStrongPassword(password);
    if (!passwordValidation.valid) {
      notify(passwordValidation.errors[0] || 'La contraseña temporal no cumple la política de seguridad.', 'error');
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanDisplayName = displayName.trim();
    const normalizedPhone = phoneValidation.normalized;
    const rawPassword = password;

    setIsSubmitting(true);

    try {
      const { getAuthHeaders } = await import('../utils/authHeaders');
      const createHeaders = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const response = await fetch('/api/createUserAccount', {
        method: 'POST',
        headers: createHeaders,
        body: JSON.stringify({
          email: cleanEmail,
          password: rawPassword,
          displayName: cleanDisplayName,
          role,
          telefono: normalizedPhone || undefined,
        }),
      });

      const data = await response.json();

      let newUser: ProvisionedUser;
      let successMessage: string;

      if (response.ok && data.success) {
        newUser = {
          uid: data.uid,
          email: data.email || cleanEmail,
          displayName: data.displayName || cleanDisplayName,
          role: data.role || role,
          telefono: data.telefono || normalizedPhone,
          mustChangePassword: true,
          claims: data.claims || {
            role,
            isSuperAdmin: role === 'SUPERADMIN',
            isAdmin: role === 'ADMIN' || role === 'SUPERADMIN',
            isVendedor: role === 'VENDEDOR',
            isObrero: role === 'OBRERO',
            accessTier: resolveAccessTier(role),
            grantedAt: new Date().toISOString(),
          },
        };
        successMessage = `Usuario "${cleanDisplayName}" aprovisionado con éxito con rol ${role}.`;
      } else if (
        response.status === 503 ||
        String(data?.error || '').includes('IAM_PERMISOS_PENDIENTES')
      ) {
        const provisioned = await provisionUserViaClientSdk(
          cleanEmail,
          rawPassword,
          cleanDisplayName,
          role,
          normalizedPhone
        );
        newUser = provisioned.user;
        successMessage = provisioned.updatedExisting
          ? `Rol de "${cleanDisplayName}" actualizado a ${role} en Firestore con éxito.`
          : `Usuario "${cleanDisplayName}" creado con éxito con rol ${role} (autenticación Firebase + RBAC Firestore).`;
      } else {
        throw new Error(data.error || 'Error al procesar la creación física del usuario en el servidor.');
      }

      setUsersList((prev) => {
        const filtered = prev.filter((u) => u.uid !== newUser.uid);
        return [newUser, ...filtered];
      });

      setOneTimeCredentials({
        displayName: cleanDisplayName,
        email: cleanEmail,
        role: newUser.role,
        temporaryPassword: rawPassword,
      });
      setCopiedOneTime(false);

      notify(successMessage);

      setEmail('');
      setDisplayName('');
      setTelefono('');
      setPassword('');
      setShowPasswordInput(false);
      setRole('OBRERO');
    } catch (err: any) {
      notify(err.message || 'Error al aprovisionar la cuenta.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const getRoleBadge = (userRole: ProvisionableRole) => {
    switch (userRole) {
      case 'SUPERADMIN':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-purple-950 text-purple-300 border border-purple-800 font-bold">
            <Crown className="w-3 h-3 text-purple-400" /> SUPERADMIN
          </span>
        );
      case 'ADMIN':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-blue-950 text-blue-300 border border-blue-800 font-bold">
            <Briefcase className="w-3 h-3 text-blue-400" /> ADMIN
          </span>
        );
      case 'VENDEDOR':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800 font-bold">
            <ShoppingBag className="w-3 h-3 text-emerald-400" /> VENDEDOR
          </span>
        );
      case 'OBRERO':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-800 font-bold">
            <HardHat className="w-3 h-3 text-amber-400" /> OBRERO
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {notification && (
        <div className="fixed top-5 right-5 z-50 animate-fadeIn">
          <div
            className={`px-4 py-3 rounded-2xl shadow-xl flex items-center gap-2 text-xs font-semibold border ${
              notification.type === 'success'
                ? 'bg-purple-950 border-purple-500 text-purple-200'
                : 'bg-red-950 border-red-500 text-red-200'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notification.text}</span>
          </div>
        </div>
      )}

      {/* Header IAM */}
      <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 pb-3 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="w-9 h-9 rounded-2xl bg-purple-950/80 border border-purple-700/60 flex items-center justify-center text-purple-400">
              <KeyRound className="w-5 h-5" />
            </div>
            <h2 className="text-xl font-bold text-white tracking-tight">
              SuperAdmin IAM Dashboard (Gestión de Roles &amp; Custom Claims)
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Aprovisionamiento centralizado con Custom Claims y RBAC jerárquico: SUPERADMIN &gt; ADMIN &gt; VENDEDOR &gt; OBRERO.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {isSuperAdmin && (
            <button
              type="button"
              onClick={handleDownloadBackupZip}
              disabled={isDownloadingBackup}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-emerald-700/60 text-emerald-300 text-xs font-semibold transition min-h-[44px] cursor-pointer disabled:opacity-50"
              title="Descargar archivo ZIP de respaldo pre-cambio (Exclusivo SUPERADMIN)"
            >
              <Download className={`w-4 h-4 ${isDownloadingBackup ? 'animate-bounce' : ''}`} />
              <span>{isDownloadingBackup ? 'Descargando ZIP...' : 'Descargar Respaldo ZIP'}</span>
            </button>
          )}
          <div className="flex items-center gap-2 bg-slate-900 border border-slate-800 px-3 py-2 rounded-xl font-mono text-xs text-slate-300 min-h-[44px]">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Autoridad: <strong>{userProfile?.displayName || 'Ruben Rojas'}</strong></span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* ==================================================== */}
        {/* PANEL DE CREACIÓN DE USUARIO (4 ROLES EXPLÍCITOS) */}
        {/* ==================================================== */}
        <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-purple-400" />
              <h3 className="text-sm font-bold uppercase tracking-wider text-white">
                Crear Cuenta de Usuario
              </h3>
            </div>
            <span className="text-[10px] font-mono bg-purple-950 text-purple-300 px-2 py-0.5 rounded">
              createUserAccount
            </span>
          </div>

          <form onSubmit={handleCreateUser} className="space-y-4">
            <div className="space-y-1">
              <label className="text-xs text-slate-300 font-semibold">
                Nombre Completo / Cargo Operativo
              </label>
              <input
                type="text"
                required
                value={displayName}
                placeholder="Ej. Carlos Méndez - Vendedor Zona Apure"
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-purple-500 min-h-[44px]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-slate-300 font-semibold">
                Correo Electrónico de Acceso
              </label>
              <input
                type="email"
                required
                value={email}
                placeholder="vendedor@puroapure.com"
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-purple-500 min-h-[44px]"
              />
            </div>

            {/* Teléfono (Obligatorio para VENDEDOR, opcional para otros roles) */}
            <div className="space-y-1">
              <label className="text-xs text-slate-300 font-semibold flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-emerald-400" />
                  Teléfono de Contacto
                </span>
                {role === 'VENDEDOR' ? (
                  <span className="text-[10px] font-mono text-emerald-400 font-bold">OBLIGATORIO</span>
                ) : (
                  <span className="text-[10px] font-mono text-slate-500">Opcional</span>
                )}
              </label>
              <input
                type="tel"
                required={role === 'VENDEDOR'}
                value={telefono}
                placeholder="Ej. +58 414-5551234"
                onChange={(e) => setTelefono(e.target.value)}
                className={`w-full bg-slate-950 border rounded-xl px-3 py-2.5 text-xs text-white outline-none min-h-[44px] ${
                  role === 'VENDEDOR'
                    ? 'border-emerald-700/80 focus:border-emerald-400'
                    : 'border-slate-700 focus:border-purple-500'
                }`}
              />
              {role === 'VENDEDOR' && (
                <p className="text-[10px] text-emerald-400/90">
                  Requerido para seguimiento de evolución de cobranza desde CRM. Editable luego por ADMIN y SUPERADMIN.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs text-slate-300 font-semibold">
                  Contraseña Temporal (Obligatoria)
                </label>
                <button
                  type="button"
                  onClick={handleGeneratePassword}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-950/80 hover:bg-purple-900 border border-purple-700/70 text-purple-200 text-[10px] font-semibold transition cursor-pointer"
                >
                  <Sparkles className="w-3 h-3 text-purple-400" />
                  <span>Generar clave segura</span>
                </button>
              </div>
              <div className="relative">
                <input
                  type={showPasswordInput ? 'text' : 'password'}
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  value={password}
                  placeholder={`Mín. ${PASSWORD_MIN_LENGTH} caracteres (mayús., minús., número y símbolo)`}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-3 pr-10 py-2.5 text-xs text-white font-mono outline-none focus:border-purple-500 min-h-[44px]"
                />
                <button
                  type="button"
                  onClick={() => setShowPasswordInput((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-1 cursor-pointer"
                  aria-label="Mostrar u ocultar contraseña temporal"
                >
                  {showPasswordInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {(() => {
                const pwdCheck = validateStrongPassword(password);
                return (
                  <p className={`text-[10px] ${password ? (pwdCheck.valid ? 'text-emerald-400' : 'text-amber-400') : 'text-slate-500'}`}>
                    {!password
                      ? 'Sin clave predeterminada. Escriba una contraseña fuerte o genere una aleatoria segura; el usuario deberá cambiarla al iniciar sesión.'
                      : pwdCheck.valid
                      ? '✓ Contraseña robusta válida. Se mostrará una sola vez al finalizar y exigirá cambio obligatorio en el primer inicio.'
                      : pwdCheck.errors[0]}
                  </p>
                );
              })()}
            </div>

            {/* SELECTOR EXPLÍCITO DE LOS 4 ROLES */}
            <div className="space-y-2 pt-2 border-t border-slate-800">
              <label className="text-xs text-slate-200 font-bold flex items-center justify-between">
                <span>Jerarquía de Permisos (Rol Asignado)</span>
                <span className="text-[10px] text-purple-400 font-mono">Custom Claim</span>
              </label>

              <div className="grid grid-cols-2 gap-2">
                {/* 1. SUPERADMIN */}
                <button
                  type="button"
                  onClick={() => setRole('SUPERADMIN')}
                  className={`p-3 rounded-2xl border text-center transition flex flex-col items-center gap-1 min-h-[76px] cursor-pointer ${
                    role === 'SUPERADMIN'
                      ? 'bg-purple-950 border-purple-500 text-purple-200 ring-2 ring-purple-500/50'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  <Crown className="w-5 h-5 text-purple-400" />
                  <span className="text-[11px] font-bold">SUPERADMIN</span>
                  <span className="text-[9px] text-slate-400 leading-tight">Acceso Total + Schemas</span>
                </button>

                {/* 2. ADMIN */}
                <button
                  type="button"
                  onClick={() => setRole('ADMIN')}
                  className={`p-3 rounded-2xl border text-center transition flex flex-col items-center gap-1 min-h-[76px] cursor-pointer ${
                    role === 'ADMIN'
                      ? 'bg-blue-950 border-blue-500 text-blue-200 ring-2 ring-blue-500/50'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  <Briefcase className="w-5 h-5 text-blue-400" />
                  <span className="text-[11px] font-bold">ADMIN</span>
                  <span className="text-[9px] text-slate-400 leading-tight">Finanzas, CRM &amp; Inventario</span>
                </button>

                {/* 3. VENDEDOR (entre OBRERO y ADMIN) */}
                <button
                  type="button"
                  onClick={() => setRole('VENDEDOR')}
                  className={`p-3 rounded-2xl border text-center transition flex flex-col items-center gap-1 min-h-[76px] cursor-pointer ${
                    role === 'VENDEDOR'
                      ? 'bg-emerald-950 border-emerald-500 text-emerald-200 ring-2 ring-emerald-500/50'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  <ShoppingBag className="w-5 h-5 text-emerald-400" />
                  <span className="text-[11px] font-bold">VENDEDOR</span>
                  <span className="text-[9px] text-slate-400 leading-tight">Ventas y Cobranza Propia</span>
                </button>

                {/* 4. OBRERO */}
                <button
                  type="button"
                  onClick={() => setRole('OBRERO')}
                  className={`p-3 rounded-2xl border text-center transition flex flex-col items-center gap-1 min-h-[76px] cursor-pointer ${
                    role === 'OBRERO'
                      ? 'bg-amber-950 border-amber-500 text-amber-200 ring-2 ring-amber-500/50'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  <HardHat className="w-5 h-5 text-amber-400" />
                  <span className="text-[11px] font-bold">OBRERO</span>
                  <span className="text-[9px] text-slate-400 leading-tight">Solo Operativa Campo</span>
                </button>
              </div>

              {/* Explicación del Rol Seleccionado */}
              <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 text-[11px] text-slate-300 leading-relaxed">
                {role === 'SUPERADMIN' && (
                  <div>
                    <strong className="text-purple-400">SUPERADMIN:</strong> Acceso ilimitado (CRUD global) en todas las colecciones, motor de esquemas dinámicos (`system_schemas`), gobernanza IAM y respaldos.
                  </div>
                )}
                {role === 'ADMIN' && (
                  <div>
                    <strong className="text-blue-400">ADMIN:</strong> Gestión completa de inventarios, lotes, finanzas bimonetarias BCV, compras CxP, Talento Humano y seguimiento de vendedores desde CRM. Sin acceso a esquemas dinámicos.
                  </div>
                )}
                {role === 'VENDEDOR' && (
                  <div>
                    <strong className="text-emerald-400">VENDEDOR:</strong> Ubicado entre OBRERO y ADMIN. Acceso exclusivo a su Panel Principal y al módulo <strong>Ventas y Cobranza</strong> para registrar sus propias ventas, clientes básicos, cobros y agenda. <strong>Bloqueo total a Finanzas BCV, Biomasa y Lotes, Compras CxP, Talento Humano, Gobernanza IAM y registros de otros vendedores.</strong>
                  </div>
                )}
                {role === 'OBRERO' && (
                  <div>
                    <strong className="text-amber-400">OBRERO:</strong> Lectura de existencias, registro de pesajes/consumos diarios e ingreso de materia prima. <strong>Bloqueo total a paneles financieros, balances y módulos comerciales.</strong>
                  </div>
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3 bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold rounded-2xl transition shadow-lg shadow-purple-950 flex items-center justify-center gap-2 active:scale-95 disabled:opacity-50 min-h-[44px] cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Aprovisionando cuenta...</span>
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" />
                  <span>Aprovisionar Usuario con Custom Claims</span>
                </>
              )}
            </button>
          </form>
        </div>

        {/* ==================================================== */}
        {/* CATÁLOGO DE USUARIOS Y CLAIMS ACTIVOS */}
        {/* ==================================================== */}
        <div className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-3xl p-6 space-y-4 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-purple-400" />
                <h3 className="text-sm font-bold uppercase tracking-wider text-white">
                  Cuentas Aprovisionadas &amp; Tokens con Custom Claims
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={syncUsers}
                  disabled={isRefreshing}
                  className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-[10px] font-mono flex items-center gap-1 transition cursor-pointer"
                  title="Forzar sincronización inmediata con Firestore y Backend"
                >
                  <RefreshCw className={`w-3 h-3 ${isRefreshing ? 'animate-spin text-purple-400' : ''}`} />
                  <span>Sincronizar</span>
                </button>
                <span className="text-[10px] font-mono bg-purple-950 text-purple-300 border border-purple-800 px-2 py-1 rounded-lg">
                  Total: {usersList.length}
                </span>
              </div>
            </div>

            <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
              {usersList.length === 0 ? (
                <div className="p-8 text-center bg-slate-950/60 rounded-2xl border border-dashed border-slate-800 space-y-2">
                  <Users className="w-8 h-8 text-slate-600 mx-auto" />
                  <p className="text-xs text-slate-400">No hay cuentas adicionales aprovisionadas.</p>
                  <p className="text-[10px] text-slate-500 font-mono">
                    Utilice el formulario contiguo para aprovisionar un nuevo ADMIN, VENDEDOR u OBRERO.
                  </p>
                </div>
              ) : (
                usersList.map((usr) => (
                  <div
                    key={usr.uid}
                    className="p-4 bg-slate-950 border border-slate-800 hover:border-purple-800/60 rounded-2xl space-y-2.5 transition"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-xs font-bold text-white tracking-tight flex items-center gap-2 flex-wrap">
                          <span>{usr.displayName}</span>
                          {getRoleBadge(usr.role)}
                        </h4>
                        <p className="text-[11px] text-slate-400 font-mono mt-0.5 truncate">{usr.email}</p>

                        {/* Teléfono editable por ADMIN y SUPERADMIN */}
                        <div className="mt-1.5 flex items-center gap-2 text-[11px]">
                          <Phone className="w-3 h-3 text-emerald-400 shrink-0" />
                          {editingPhoneUid === usr.uid ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="tel"
                                value={editingPhoneValue}
                                onChange={(e) => setEditingPhoneValue(e.target.value)}
                                placeholder="+58 414-0000000"
                                className="bg-slate-900 border border-emerald-600 rounded-lg px-2 py-1 text-[11px] text-white font-mono outline-none w-40"
                              />
                              <button
                                type="button"
                                disabled={savingPhoneUid === usr.uid}
                                onClick={() => handleSavePhone(usr)}
                                className="p-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition cursor-pointer"
                                title="Guardar teléfono"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingPhoneUid(null)}
                                className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
                                title="Cancelar"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span className={`font-mono ${usr.telefono ? 'text-slate-200' : 'text-slate-500 italic'}`}>
                                {usr.telefono || (usr.role === 'VENDEDOR' ? 'Pendiente de registrar' : 'Sin teléfono')}
                              </span>
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => handleStartEditPhone(usr)}
                                  className="inline-flex items-center gap-1 text-[10px] text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
                                  title="Editar teléfono"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>Editar</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                        {usr.mustChangePassword && (
                          <span className="text-[9px] font-mono px-2 py-1 rounded bg-amber-950 text-amber-300 border border-amber-700/70 font-bold">
                            Cambio clave pendiente
                          </span>
                        )}
                        <span className="text-[9px] font-mono px-2 py-1 rounded bg-slate-900 text-slate-400 border border-slate-800">
                          Tier: {usr.claims?.accessTier || resolveAccessTier(usr.role)}
                        </span>
                        {usr.email !== 'rdrj.mppd@gmail.com' && isSuperAdmin && (
                          <button
                            type="button"
                            disabled={togglingPwdUid === usr.uid}
                            onClick={() => handleToggleMustChangePassword(usr)}
                            className={`px-2 py-1 rounded-lg text-[10px] font-semibold border transition cursor-pointer disabled:opacity-50 ${
                              usr.mustChangePassword
                                ? 'bg-amber-950/60 hover:bg-amber-900/60 text-amber-300 border-amber-800'
                                : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
                            }`}
                            title="Exigir o desactivar cambio obligatorio de contraseña en el próximo inicio de sesión"
                          >
                            {usr.mustChangePassword ? 'Quitar rotación' : 'Exigir cambio clave'}
                          </button>
                        )}
                        {usr.email !== 'rdrj.mppd@gmail.com' && isSuperAdmin && (
                          <button
                            type="button"
                            onClick={() => handleDeleteUser(usr.uid, usr.displayName)}
                            className="p-1.5 rounded-lg bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-900/40 transition cursor-pointer"
                            title="Revocar y eliminar usuario"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Claims Inyectados */}
                    <div className="pt-2 border-t border-slate-900 flex flex-wrap gap-1 font-mono text-[9px]">
                      <span className="px-1.5 py-0.5 rounded bg-purple-950 text-purple-300 border border-purple-800">
                        role: &quot;{usr.claims?.role || usr.role}&quot;
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-800">
                        isSuperAdmin: {String(usr.claims?.isSuperAdmin ?? (usr.role === 'SUPERADMIN'))}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-800">
                        isAdmin: {String(usr.claims?.isAdmin ?? (usr.role === 'ADMIN' || usr.role === 'SUPERADMIN'))}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-800">
                        isVendedor: {String(usr.claims?.isVendedor ?? (usr.role === 'VENDEDOR'))}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-800">
                        isObrero: {String(usr.claims?.isObrero ?? (usr.role === 'OBRERO'))}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="p-3.5 bg-purple-950/20 border border-purple-900/40 rounded-2xl text-[11px] text-purple-300 flex items-start gap-2">
            <Terminal className="w-4 h-4 shrink-0 text-purple-400 mt-0.5" />
            <span>
              <strong>Validación Estricta en Backend:</strong> Cualquier invocación a <code>/api/createUserAccount</code> o <code>/api/backup-zip</code> sin un token de nivel <code>SUPERADMIN</code> es rechazada inmediatamente con HTTP 401/403. Las cuentas <code>VENDEDOR</code> exigen teléfono obligatorio.
            </span>
          </div>
        </div>
      </div>

      {/* Modal de Visualización Única de Contraseña Temporal */}
      {oneTimeCredentials && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-xs">
          <div className="bg-slate-900 border-2 border-emerald-500/40 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Credencial Temporal — Única Visualización</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Entregue esta clave de forma privada a <strong className="text-slate-200">{oneTimeCredentials.displayName}</strong>. No se almacena en base de datos ni podrá volver a consultarse al cerrar.
                </p>
              </div>
            </div>

            <div className="p-4 bg-slate-950 border border-slate-800 rounded-2xl space-y-2 font-mono text-xs">
              <div className="flex justify-between gap-2 text-slate-400">
                <span>Correo:</span>
                <span className="text-slate-200">{oneTimeCredentials.email}</span>
              </div>
              <div className="flex justify-between gap-2 text-slate-400">
                <span>Rol:</span>
                <span className="text-emerald-400 font-bold">{oneTimeCredentials.role}</span>
              </div>
              <div className="pt-2 border-t border-slate-800 space-y-1">
                <span className="text-[10px] uppercase text-slate-500">Contraseña temporal (cambio obligatorio al iniciar sesión):</span>
                <div className="flex items-center justify-between gap-2 bg-slate-900 border border-emerald-700/50 rounded-xl px-3 py-2">
                  <span className="text-sm text-emerald-300 font-bold select-all break-all">
                    {oneTimeCredentials.temporaryPassword}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(oneTimeCredentials.temporaryPassword);
                        setCopiedOneTime(true);
                      } catch {
                        notify('Seleccione y copie la contraseña manualmente.', 'error');
                      }
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-sans font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedOneTime ? 'Copiada' : 'Copiar'}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-700/50 text-amber-200 text-[11px] flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
              <span>Al iniciar sesión por primera vez, el sistema bloqueará todos los módulos hasta que el usuario defina su propia contraseña.</span>
            </div>

            <button
              type="button"
              onClick={() => {
                setOneTimeCredentials(null);
                setCopiedOneTime(false);
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold min-h-[44px] cursor-pointer"
            >
              Ya copié la clave — Cerrar esta ventana
            </button>
          </div>
        </div>
      )}

      {/* Modal Nativo de Confirmación de Eliminación */}
      {userToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-xs">
          <div className="bg-slate-900 border border-red-500/30 rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-red-400">
              <div className="w-10 h-10 rounded-xl bg-red-500/10 border border-red-500/20 flex items-center justify-center">
                <Trash2 className="w-5 h-5 text-red-400" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Revocar y Eliminar Cuenta</h3>
                <p className="text-xs text-slate-400">Acción permanente e irreversible</p>
              </div>
            </div>
            <p className="text-sm text-slate-300">
              ¿Está seguro de revocar permanentemente los accesos y eliminar la cuenta de <strong className="text-white">{userToDelete.name}</strong>?
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setUserToDelete(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800 transition text-sm font-semibold min-h-[44px] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmDeleteUser}
                className="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white transition text-sm font-semibold shadow-lg shadow-red-900/40 min-h-[44px] cursor-pointer flex items-center gap-2"
              >
                <Trash2 className="w-4 h-4" />
                Eliminar Cuenta
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
