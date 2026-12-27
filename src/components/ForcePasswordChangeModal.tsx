/**
 * Puro Apure ERP — Escudo Obligatorio de Cambio de Contraseña (Primer Inicio / Rotación Forzada)
 * Bloquea el acceso a todos los módulos mientras userProfile.mustChangePassword === true.
 */

import React, { useState } from 'react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
} from 'firebase/auth';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { auth, db } from '../firebase/config';
import { useAuth } from '../context/AuthContext';
import { validateStrongPassword, PASSWORD_MIN_LENGTH } from '../utils/passwordPolicy';
import {
  KeyRound,
  ShieldAlert,
  CheckCircle2,
  Eye,
  EyeOff,
  LogOut,
  Loader2,
  Lock,
} from 'lucide-react';

export const ForcePasswordChangeModal: React.FC = () => {
  const { currentUser, userProfile, handleSignOut, markPasswordChanged } = useAuth();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const policy = validateStrongPassword(newPassword);
  const passwordsMatch = Boolean(newPassword) && newPassword === confirmPassword;
  const differsFromCurrent = !currentPassword || newPassword !== currentPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!currentUser || !auth?.currentUser) {
      setError('No hay una sesión activa válida. Cierre sesión e ingrese nuevamente.');
      return;
    }

    if (!currentPassword.trim()) {
      setError('Ingrese su contraseña temporal actual para confirmar su identidad.');
      return;
    }

    if (!policy.valid) {
      setError(policy.errors[0] || 'La nueva contraseña no cumple con los requisitos de seguridad.');
      return;
    }

    if (newPassword === currentPassword) {
      setError('La nueva contraseña debe ser diferente a la contraseña temporal actual.');
      return;
    }

    if (!passwordsMatch) {
      setError('La confirmación no coincide con la nueva contraseña.');
      return;
    }

    setIsSubmitting(true);
    try {
      const user = auth.currentUser;
      if (user.email) {
        const credential = EmailAuthProvider.credential(user.email, currentPassword);
        await reauthenticateWithCredential(user, credential);
      }

      await updatePassword(user, newPassword);

      if (db) {
        await updateDoc(doc(db, 'users', user.uid), {
          mustChangePassword: false,
          passwordChangedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      markPasswordChanged();
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setError('La contraseña actual ingresada es incorrecta. Verifíquela e intente nuevamente.');
      } else if (code === 'auth/weak-password') {
        setError('Firebase rechazó la contraseña por ser débil. Use una clave más robusta.');
      } else if (code === 'auth/requires-recent-login') {
        setError('Por seguridad, cierre sesión, ingrese de nuevo y complete el cambio de contraseña.');
      } else if (code === 'auth/too-many-requests') {
        setError('Demasiados intentos seguidos. Espere unos minutos e intente nuevamente.');
      } else {
        setError(err?.message || 'No se pudo actualizar la contraseña. Intente nuevamente.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border-2 border-amber-500/40 rounded-3xl p-6 sm:p-7 shadow-2xl space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
            <KeyRound className="w-6 h-6" />
          </div>
          <div>
            <span className="inline-block text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-800">
              Cambio Obligatorio de Contraseña
            </span>
            <h2 className="text-lg font-bold text-white mt-1 leading-tight">
              Actualiza tu contraseña para continuar
            </h2>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Tu cuenta (<strong className="text-slate-200">{userProfile?.email}</strong>) tiene una clave temporal activa. Todos los módulos permanecerán bloqueados hasta definir una contraseña personal segura.
            </p>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-950/70 border border-red-500/40 text-red-200 text-xs flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 text-red-400 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-300">
              Contraseña temporal actual
            </label>
            <div className="relative">
              <input
                type={showCurrent ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Ingresa la contraseña con la que iniciaste sesión"
                className="w-full bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-xl pl-3 pr-10 py-2.5 text-xs text-white outline-none min-h-[44px]"
              />
              <button
                type="button"
                onClick={() => setShowCurrent((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-1 cursor-pointer"
                aria-label="Mostrar u ocultar contraseña actual"
              >
                {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-300">
              Nueva contraseña segura
            </label>
            <div className="relative">
              <input
                type={showNew ? 'text' : 'password'}
                required
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={`Mínimo ${PASSWORD_MIN_LENGTH} caracteres con símbolo y número`}
                className="w-full bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded-xl pl-3 pr-10 py-2.5 text-xs text-white outline-none min-h-[44px]"
              />
              <button
                type="button"
                onClick={() => setShowNew((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-1 cursor-pointer"
                aria-label="Mostrar u ocultar nueva contraseña"
              >
                {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-300">
              Confirmar nueva contraseña
            </label>
            <input
              type={showNew ? 'text' : 'password'}
              required
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repite tu nueva contraseña"
              className="w-full bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded-xl px-3 py-2.5 text-xs text-white outline-none min-h-[44px]"
            />
          </div>

          <div className="p-3 bg-slate-950 rounded-2xl border border-slate-800 space-y-1.5 text-[11px]">
            <div className="font-semibold text-slate-300 mb-1 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-emerald-400" />
              <span>Requisitos de seguridad</span>
            </div>
            <RequirementRow met={newPassword.length >= PASSWORD_MIN_LENGTH} text={`Al menos ${PASSWORD_MIN_LENGTH} caracteres`} />
            <RequirementRow met={/[A-Z]/.test(newPassword) && /[a-z]/.test(newPassword)} text="Mayúsculas y minúsculas" />
            <RequirementRow met={/[0-9]/.test(newPassword) && /[^A-Za-z0-9\s]/.test(newPassword)} text="Al menos un número y un símbolo especial" />
            <RequirementRow met={passwordsMatch && differsFromCurrent} text="Confirmación idéntica y distinta a la clave temporal" />
          </div>

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button
              type="button"
              onClick={handleSignOut}
              disabled={isSubmitting}
              className="sm:w-auto px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[44px] cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Salir</span>
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !policy.valid || !passwordsMatch || !differsFromCurrent}
              className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold shadow-lg shadow-emerald-950 flex items-center justify-center gap-2 min-h-[44px] cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Actualizando contraseña...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Guardar contraseña y desbloquear ERP</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

const RequirementRow: React.FC<{ met: boolean; text: string }> = ({ met, text }) => (
  <div className={`flex items-center gap-2 ${met ? 'text-emerald-400' : 'text-slate-500'}`}>
    <span className="font-mono font-bold">{met ? '✓' : '•'}</span>
    <span>{text}</span>
  </div>
);
