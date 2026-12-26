/**
 * ============================================================================
 * PURO APURE ERP — MOTOR DE INTELIGENCIA LOCAL OFFLINE: Fabi (Frontend & Fallback)
 * ============================================================================
 * Proporciona asistencia inmediata, personalizada y segura sin depender de
 * llamadas de red o cuotas de API. Usa el Vault de 10 módulos y sanitiza el
 * contexto operativo en vivo según el rol antes de generar cada respuesta.
 * ============================================================================
 */

import {
  OUT_OF_SCOPE_CANONICAL_REPLY,
  SECURITY_CANONICAL_REPLY,
  queryFabiKnowledgeMatrix,
} from './fabiKnowledgeMatrix';
import {
  FabiLiveOperationalSnapshot,
  buildScreenContext,
  buildUserContext,
  normalizeFabiRole,
  sanitizeLiveContextByRole,
} from './fabiContextBuilder';

export { OUT_OF_SCOPE_CANONICAL_REPLY, SECURITY_CANONICAL_REPLY };

export interface FabiLocalContext {
  userMessage: string;
  currentModule?: string;
  pantalla_actual?: string;
  userRole?: string;
  userName?: string;
  userUid?: string;
  currentActivity?: string;
  liveContext?: Partial<FabiLiveOperationalSnapshot> | null;
  offlineLimited?: boolean;
}

/**
 * Genera una respuesta personalizada y verificada para Fabi cuando el equipo
 * está sin internet, se supera el timeout o el servicio Gemini no está disponible.
 */
export function generateFabiLocalResponse(context: FabiLocalContext): string {
  const {
    userMessage,
    currentModule = 'PANEL_CONTROL',
    pantalla_actual = '',
    userRole = 'USUARIO',
    userName,
    userUid,
    currentActivity,
    liveContext,
    offlineLimited = false,
  } = context;

  const safeRole = normalizeFabiRole(userRole);
  const userContext = buildUserContext(safeRole, userName, userUid);
  const screenContext = buildScreenContext(currentModule, pantalla_actual, currentActivity);
  const safeLive = sanitizeLiveContextByRole(safeRole, liveContext);

  return queryFabiKnowledgeMatrix(
    userMessage,
    safeRole,
    currentModule,
    pantalla_actual,
    {
      userContext,
      screenContext,
      liveContext: safeLive,
      offlineLimited,
    }
  );
}
