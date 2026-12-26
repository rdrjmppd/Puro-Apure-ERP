# Puro Apure ERP

Sistema ERP agropecuario construido con React 19, TypeScript, Express (`server.ts`), Vite, Tailwind CSS y Firebase (Firestore, Auth y Storage).

---

## 1. Requisitos previos

- **Node.js** 22 o superior
- **npm** (incluido con Node.js)

---

## 2. Instalación y ejecución en local

1. **Instalación limpia y reproducible de dependencias:**
   ```bash
   npm ci
   ```
2. **Configuración de variables de entorno:**
   - Crea un archivo `.env` (o `.env.local`, ignorados por `.gitignore`) tomando como referencia `.env.example`.
   - Define los valores correspondientes en tu entorno local sin subir ningún archivo `.env` al repositorio.
3. **Levantar el servidor de desarrollo (Express + Vite middleware en puerto 3000):**
   ```bash
   npm run dev
   ```
   La aplicación y las rutas `/api/*` quedarán disponibles en `http://localhost:3000`.
4. **Compilar y ejecutar en modo producción (`dist/` + `/api/*` en Express):**
   ```bash
   npm run build
   npm start
   ```

---

## 3. Variables de entorno (solo por nombre)

> **Seguridad:** Ninguna clave o secreto debe colocarse en código fuente, documentos ni repositorios. Las claves sensibles residen exclusivamente en el servidor.

| Variable | Ámbito | Requerida | Uso |
| :--- | :--- | :---: | :--- |
| `GEMINI_API_KEY` | Solo servidor | Sí (para IA/OCR multimodal) | Autentica el proxy del servidor para el Asistente FABI y la capa Gemini Vision del motor OCR (soporta claves formato `AIzaSy...` y `AQ....`). |
| `WHATSAPP_SESSION_SECRET` | Solo servidor | Sí (para cifrar sesiones WhatsApp) | Clave (>= 16 caracteres) para cifrado AES-256-GCM de sesiones WhatsApp en Firestore. Sin ella el servidor se niega a cifrar sesiones (cero fallback fijo). |
| `PORT` | Servidor | No (default `3000`) | Puerto de escucha del servidor Express (`server.ts`). |
| `NODE_ENV` | Servidor | No (`development` / `production`) | En `production`, `server.ts` sirve `dist/` estático y fallback SPA; en `development`, monta `vite.middlewares`. |
| `ALLOWED_ORIGINS` | Solo servidor | No (recomendada en producción) | Lista separada por comas de orígenes autorizados para CORS estricto (nunca `*`). |
| `GOOGLE_APPLICATION_CREDENTIALS` | Solo servidor | No | Ruta local al JSON de cuenta de servicio para habilitar Firebase Admin SDK en servidor. |
| `DISABLE_HMR` | Desarrollo | No | Si es `true`, desactiva Hot Module Replacement de Vite. |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Cliente (override opcional) | No | Sobrescribe `apiKey` definido en `firebase-applet-config.json`. |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | Cliente (override opcional) | No | Sobrescribe `authDomain` definido en `firebase-applet-config.json`. |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Cliente (override opcional) | No | Sobrescribe `projectId` definido en `firebase-applet-config.json`. |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | Cliente (override opcional) | No | Sobrescribe `storageBucket` definido en `firebase-applet-config.json`. |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | Cliente (override opcional) | No | Sobrescribe `messagingSenderId` definido en `firebase-applet-config.json`. |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | Cliente (override opcional) | No | Sobrescribe `appId` definido en `firebase-applet-config.json`. |
| `NEXT_PUBLIC_FIREBASE_FIRESTORE_DATABASE_ID` | Cliente (override opcional) | No | Sobrescribe `firestoreDatabaseId` definido en `firebase-applet-config.json`. |

---

## 4. Cómo correr pruebas y verificaciones

- **Red de seguridad completa (6 suites automatizadas):**
  ```bash
  npm test
  ```
  Ejecuta en secuencia:
  1. `tests/test-biological-dynamic-variables.ts`
  2. `tests/test-purchasing-alerts.ts`
  3. `tests/e2e-offline-resilience.ts`
  4. `tests/test-security-secrets.ts`
  5. `tests/test-security-rules-and-api.ts`
  6. `tests/test-phase03-regressions.ts`
- **Verificación de tipos TypeScript (`tsc --noEmit`):**
  ```bash
  npm run lint
  ```
- **Compilación de producción (Vite + PWA):**
  ```bash
  npm run build
  ```
- **Suite E2E offline individual:**
  ```bash
  npm run test:e2e
  ```

---

## 5. Seguridad de API y reglas de datos

- **Servidor Express (`server.ts` + `server/apiRouter.ts` + `server/authMiddleware.ts`):**
  - Verificación criptográfica obligatoria de Firebase Bearer ID Tokens (sin bypass en desarrollo) y control por rol (`SUPERADMIN`, `ADMIN`, `OBRERO`, `USUARIO`).
  - CORS estricto por lista de orígenes autorizados (`ALLOWED_ORIGINS` + origen local propio; nunca `*`).
  - Únicamente `/api/getBranding`, `/api/fetchBCVRate` y `/api/sync-bcv` son públicos justificados; todas las rutas administrativas, IA, OCR y WhatsApp exigen autenticación y rol.
- **`firestore.rules`**:
  - Política global de denegación por defecto (`allow read, write: if false`).
  - Bypass root restringido a correo verificado (`email_verified == true`).
  - Colección inmutable `audit_trail` (`read`/`create` solo `ADMIN`/`SUPERADMIN`; `update`/`delete` denegados) para conciliación OCR atómica.
  - Colecciones `whatsapp_*`, `pagos_reportados_ocr` y `gastos_operativos` restringidas a `ADMIN`/`SUPERADMIN`.
  - Lectura pública acotada únicamente a `system_config/branding` (logotipo y favicon previos al inicio de sesión; sin PII ni credenciales).
- **`storage.rules`**:
  - Lectura pública acotada únicamente a `/system_branding/{imageId}`; escritura exclusiva `SUPERADMIN` (con `email_verified == true`); resto `default-deny`.

---

## 6. Despliegue

1. **Validación previa obligatoria antes de publicar:**
   ```bash
   npm ci
   npm run lint
   npm run build
   npm test
   ```
   Los artefactos estáticos de producción y el Service Worker PWA se generan en `dist/`, listos para servirse junto a `/api/*` mediante `npm start`.
2. **Despliegue de reglas e índices de Firebase:**
   - `firebase.json` declara `firestore.rules`, `firestore.indexes.json` y `storage.rules`.
   - Desde Firebase CLI (con sesión autenticada en el proyecto correspondiente):
     ```bash
     firebase deploy --only firestore:rules,firestore:indexes,storage
     ```
3. **Elementos pendientes de confirmar:**
   - **Hosting / servidor productivo externo fuera de AI Studio**: pendiente de confirmar destino definitivo (por ejemplo, Cloud Run o VPS con Node 22 ejecutando `npm start`).
   - **Publicación activa de reglas en el proyecto Firebase**: pendiente de confirmar hasta concluir y aprobar la re-auditoría final.
