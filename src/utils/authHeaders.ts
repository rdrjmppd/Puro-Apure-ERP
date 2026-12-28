import { auth } from '../firebase/config';

/**
 * Construye cabeceras HTTP autenticadas con el Firebase ID Token de la sesión activa.
 */
export async function getAuthHeaders(
  extra: Record<string, string> = {},
  options?: { forceRefresh?: boolean }
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...extra };
  try {
    const currentUser = auth?.currentUser;
    if (currentUser) {
      const token = await currentUser.getIdToken(Boolean(options?.forceRefresh));
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
    }
  } catch {
    // Si no hay sesión activa, el servidor devolverá 401 de forma explícita
  }
  return headers;
}
